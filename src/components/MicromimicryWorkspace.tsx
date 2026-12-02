import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Layers,
  Link2,
  Pause,
  Play,
  Radio,
  Repeat,
  RotateCcw,
  Save,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BasePose,
  BlendshapeKey,
  BlendshapeValues,
  EmotionElementGroup,
  EmotionExpression,
  EmotionTimingConfig,
  ExpressionRenderOverlay,
  GroupTiming,
  PlayerSignal,
} from '../types/studio';
import { LoadedPoseAssets } from '../engine/sheetSlicer';
import { renderAvaFrame } from '../engine/avaRenderer';
import { subscribeMouthShapeTextures } from '../engine/mouthShape';
import { featuresEqual, featuresToValues, sanitizeFeatures } from '../engine/autoTuneMapping';
import { getExpressionTargetOverlay } from '../engine/rigEvaluator';
import {
  applyPlayerSignal,
  evaluateTestSequence,
  getPhaseForTime,
  TEST_SEQUENCE_DURATION_MS,
  TEST_SEQUENCE_PHASES,
} from '../engine/sequenceEvaluator';
import {
  allGroupsEnabled,
  applyUniversalBaselineToPose,
  copyElementGroupValues,
  createRawZeroBaseline,
  EMOTION_ELEMENT_GROUPS,
  evaluateEmotionPlayback,
  formatTenthsSeconds,
  getComposedTargetValues,
  getEffectiveStartValues,
  getPoseEmotionExpressions,
  getPoseNeutralBaseline,
  hasAnyEnabledDelta,
  hasElementGroupDelta,
} from '../engine/emotionEngine';
import { clamp, lerp } from '../engine/mathMesh';
import {
  EmotionEditStage,
  EmotionExpressionsPanel,
} from './EmotionExpressionsPanel';
import { ExpressionTargetView, useExpressionImage } from './ExpressionTargetView';

interface MicromimicryWorkspaceProps {
  projectId?: string;
  pose: BasePose;
  assets: LoadedPoseAssets | null;
  onUpdatePose: (updater: (prev: BasePose) => BasePose, recordHistory?: boolean) => void;
  onOpenExpressionMesh?: (expressionId: string) => void;
  onNotify: (msg: string) => void;
}

type InspectorSubTab = 'parameters' | 'signals';

const GROUP_LABELS: Record<EmotionElementGroup, string> = {
  eyelids: 'Øyelokk',
  gaze: 'Blikkretning (under øyelokk)',
  brows: 'Øyebryn',
  mouth: 'Munn (posespesifikt nullpunkt)',
  cheeks: 'Kinn og kjeve',
};

const PHASE_LABELS: Record<'in' | 'hold' | 'return' | 'done', string> = {
  in: 'Inn',
  hold: 'Holder',
  return: 'Retur',
  done: 'Ferdig',
};

export function MicromimicryWorkspace({
  projectId,
  pose,
  assets,
  onUpdatePose,
  onOpenExpressionMesh,
  onNotify,
}: MicromimicryWorkspaceProps) {
  const [rightTab, setRightTab] = useState<InspectorSubTab>('parameters');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loop, setLoop] = useState<boolean>(true);
  const [timeMs, setTimeMs] = useState<number>(0);
  const [naturalVariation, setNaturalVariation] = useState<boolean>(false);
  const [manualMode, setManualMode] = useState<boolean>(true);

  // Side-by-side overlay & synced zoom state
  const [showOverlay, setShowOverlay] = useState<boolean>(false);
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.45);
  const [syncZoom, setSyncZoom] = useState<boolean>(true);
  const [stageZoom, setStageZoom] = useState<number>(1);
  const [stagePan, setStagePan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const figureViewportRef = useRef<HTMLDivElement | null>(null);
  const panDragRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(null);

  // Responsive stage: the two square preview cards grow to fill the middle area.
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const [stageSide, setStageSide] = useState<number | null>(null);
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const STAGE_PADDING = 28; // p-3.5 on both sides
    const CARD_GAP = 14; // gap-3.5
    const CARD_CHROME = 46; // card header + borders above/below the square image
    const MIN_SIDE = 240;
    const measure = () => {
      const availW = el.clientWidth - STAGE_PADDING;
      const availH = el.clientHeight - STAGE_PADDING;
      if (availW <= 0 || availH <= 0) return;
      const sideBySide = (availW - CARD_GAP) / 2;
      const next = Math.floor(
        sideBySide >= MIN_SIDE
          ? Math.max(MIN_SIDE, Math.min(sideBySide, availH - CARD_CHROME))
          : Math.max(MIN_SIDE, Math.min(availW, availH - CARD_CHROME))
      );
      setStageSide((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const neutralBaseline = useMemo(() => getPoseNeutralBaseline(pose), [pose]);
  const expressions = useMemo(() => getPoseEmotionExpressions(pose), [pose]);

  const [selectedEmotionId, setSelectedEmotionId] = useState<string>(
    () => expressions[0]?.id ?? 'emo_bored'
  );
  const [emotionEditStage, setEmotionEditStage] = useState<EmotionEditStage>('target');

  const selectedExpression = useMemo(
    () => expressions.find((e) => e.id === selectedEmotionId) ?? expressions[0] ?? null,
    [expressions, selectedEmotionId]
  );

  const selectedTargetImageUrl = useExpressionImage(
    selectedExpression?.targetImage?.imageId,
    projectId
  );

  // Start in neutral resting pose so user immediately sees Ava calm & ready to test emotions
  const [values, setValues] = useState<BlendshapeValues>(() => ({ ...neutralBaseline }));
  const [fps, setFps] = useState<number>(0);

  // Active timed emotion playback state
  const [playingExpressionId, setPlayingExpressionId] = useState<string | null>(null);
  const [playbackOverlay, setPlaybackOverlay] = useState<ExpressionRenderOverlay | null>(null);
  const [playbackProgress, setPlaybackProgress] = useState<{
    phase: 'in' | 'hold' | 'return' | 'done';
    elapsedMs: number;
    totalMs: number;
  } | null>(null);

  const emotionPlaybackRef = useRef<{
    expr: EmotionExpression;
    startTs: number;
    neutralSnapshot: BlendshapeValues;
  } | null>(null);

  // Universal signal simulator state
  const [emotionIntensity, setEmotionIntensity] = useState<number>(0.75);
  const [signalLog, setSignalLog] = useState<string[]>([
    "player.send({ type: 'attention', target: 'user' })",
    "player.send({ type: 'activity', state: 'engaged' })",
  ]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetValuesRef = useRef<BlendshapeValues | null>(null);
  const currentValuesRef = useRef<BlendshapeValues>(values);
  currentValuesRef.current = values;

  const activePhase = useMemo(() => getPhaseForTime(timeMs), [timeMs]);

  const stopEmotionPlayback = useCallback(() => {
    emotionPlaybackRef.current = null;
    setPlayingExpressionId(null);
    setPlaybackOverlay(null);
    setPlaybackProgress(null);
  }, []);

  // When switching Base Pose (e.g. Pose A -> Pose B -> Pose C), bind mimicry & expressions strictly to the active pose
  const prevPoseIdRef = useRef<string>(pose.id);
  useEffect(() => {
    if (prevPoseIdRef.current !== pose.id) {
      prevPoseIdRef.current = pose.id;
      stopEmotionPlayback();
      targetValuesRef.current = null;
      setIsPlaying(false);
      setManualMode(true);
      setValues({ ...getPoseNeutralBaseline(pose) });
      const nextExprs = getPoseEmotionExpressions(pose);
      setSelectedEmotionId(nextExprs[0]?.id ?? '');
    }
  }, [pose, stopEmotionPlayback]);

  // Helper to ensure pose.emotionExpressions is materialized before mutating
  const updateExpressions = useCallback(
    (updater: (list: EmotionExpression[]) => EmotionExpression[], recordHistory = true) => {
      onUpdatePose((prev) => {
        const baseList = getPoseEmotionExpressions(prev);
        const nextList = updater(baseList);
        return {
          ...prev,
          neutralBaseline: getPoseNeutralBaseline(prev),
          emotionExpressions: nextList,
        };
      }, recordHistory);
    },
    [onUpdatePose]
  );

  // Playback loop: timed Emotion Expression OR deterministic test sequence OR smooth signal transition
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let frames = 0;
    let fpsWindowStart = lastTs;

    const step = (now: number) => {
      const dt = Math.min(64, now - lastTs);
      lastTs = now;
      frames++;
      if (now - fpsWindowStart >= 500) {
        setFps(Math.round((frames * 1000) / (now - fpsWindowStart)));
        frames = 0;
        fpsWindowStart = now;
      }

      if (emotionPlaybackRef.current) {
        const pb = emotionPlaybackRef.current;
        const elapsed = now - pb.startTs;
        const res = evaluateEmotionPlayback(pb.expr, pb.neutralSnapshot, elapsed);
        setValues(res.values);
        if (pb.expr.meshOffsets && res.groupWeights) {
          setPlaybackOverlay({
            meshOffsets: pb.expr.meshOffsets,
            groupWeights: res.groupWeights,
          });
        } else {
          setPlaybackOverlay(null);
        }
        setPlaybackProgress({
          phase: res.phase,
          elapsedMs: Math.min(elapsed, res.totalDurationMs),
          totalMs: res.totalDurationMs,
        });
        if (res.done) {
          emotionPlaybackRef.current = null;
          setPlayingExpressionId(null);
          setPlaybackOverlay(null);
          setPlaybackProgress(null);
          return;
        }
      } else if (isPlaying && !manualMode) {
        setTimeMs((prev) => {
          const next = prev + dt;
          if (next >= TEST_SEQUENCE_DURATION_MS) {
            if (loop) return next % TEST_SEQUENCE_DURATION_MS;
            setIsPlaying(false);
            return TEST_SEQUENCE_DURATION_MS;
          }
          return next;
        });
      } else if (targetValuesRef.current) {
        // Smoothly ease toward signal target without jitter
        const target = targetValuesRef.current;
        const cur = currentValuesRef.current;
        const alpha = 1 - Math.exp(-dt / 140);
        let maxDiff = 0;
        const blended = { ...cur };
        for (const k of Object.keys(target) as BlendshapeKey[]) {
          const nv = lerp(cur[k], target[k], alpha);
          maxDiff = Math.max(maxDiff, Math.abs(target[k] - nv));
          blended[k] = nv;
        }
        setValues(blended);
        if (maxDiff < 0.002) {
          setValues(target);
          targetValuesRef.current = null;
        }
      }

      rafId = requestAnimationFrame(step);
    };

    if (isPlaying || targetValuesRef.current || playingExpressionId !== null) {
      rafId = requestAnimationFrame(step);
    } else {
      setFps(0);
    }

    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, manualMode, loop, playingExpressionId]);

  // Deterministic evaluation when timeMs or naturalVariation changes (in sequence mode)
  useEffect(() => {
    if (!manualMode && !emotionPlaybackRef.current) {
      setValues(evaluateTestSequence(timeMs, pose.retargeting, naturalVariation, 1, neutralBaseline));
    }
  }, [timeMs, naturalVariation, manualMode, pose.retargeting, neutralBaseline]);

  // Active render overlay: during timed playback use groupWeights; at Mål stage use full expression overlay
  const activeOverlay = useMemo<ExpressionRenderOverlay | undefined>(() => {
    if (playingExpressionId) {
      return playbackOverlay ?? undefined;
    }
    if (manualMode && emotionEditStage === 'target' && selectedExpression) {
      return getExpressionTargetOverlay(selectedExpression);
    }
    return undefined;
  }, [playingExpressionId, playbackOverlay, manualMode, emotionEditStage, selectedExpression]);

  // Re-render once the O-munn target image (real mouth pixels) has decoded
  const [mouthTexTick, setMouthTexTick] = useState<number>(0);
  useEffect(() => subscribeMouthShapeTextures(() => setMouthTexTick((n) => n + 1)), []);

  // Render Ava Engine Frame
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !assets) return;
    if (canvas.width !== assets.width || canvas.height !== assets.height) {
      canvas.width = assets.width;
      canvas.height = assets.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderAvaFrame(ctx, pose, assets, values, activeOverlay);
  }, [assets, pose, values, activeOverlay, mouthTexTick]);

  // --- Autojuster mot målbilde (Gemini via dev-server /api/auto-tune) ---
  const [isAutoTuning, setIsAutoTuning] = useState<boolean>(false);

  const handleAutoTune = useCallback(async () => {
    if (!assets || !selectedExpression || !selectedTargetImageUrl || isAutoTuning) return;
    setIsAutoTuning(true);
    stopEmotionPlayback();
    targetValuesRef.current = null;
    setIsPlaying(false);
    setManualMode(true);
    setEmotionEditStage('target');
    try {
      const targetImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Kunne ikke laste målbildet'));
        img.src = selectedTargetImageUrl;
      });
      // Face region (fractions of the square image) sent to Gemini at 512 px
      const cropFace = (src: CanvasImageSource, w: number, h: number): string => {
        const c = document.createElement('canvas');
        c.width = 512;
        c.height = 512;
        const cx = c.getContext('2d')!;
        cx.drawImage(src, 0.27 * w, 0.26 * h, 0.46 * w, 0.46 * h, 0, 0, 512, 512);
        return c.toDataURL('image/jpeg', 0.9);
      };
      const targetCrop = cropFace(targetImg, targetImg.naturalWidth, targetImg.naturalHeight);
      const overlay = getExpressionTargetOverlay(selectedExpression);
      const off = document.createElement('canvas');
      off.width = assets.width;
      off.height = assets.height;
      const offCtx = off.getContext('2d')!;

      const callApi = async (payload: Record<string, unknown>) => {
        const res = await fetch('/api/auto-tune', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expressionName: selectedExpression.name, targetImage: targetCrop, ...payload }),
        });
        const data = (await res.json()) as { features?: Record<string, unknown>; notes?: string; error?: string };
        if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      };

      // 1) Gemini classifies the TARGET into fixed categories -> calibrated slider values
      const MAX_CHECKS = 3;
      onNotify(`Autojusterer «${selectedExpression.name}» … analyserer målbildet`);
      const first = await callApi({ mode: 'analyze' });
      let features = sanitizeFeatures(first.features);
      let current = featuresToValues(features, values);
      setValues({ ...current });
      let lastNotes = first.notes ?? '';

      // 2) Verification rounds: render vs target, step each differing feature one category
      for (let check = 1; check <= MAX_CHECKS; check++) {
        onNotify(`Autojusterer «${selectedExpression.name}» … kontrollrunde ${check} av ${MAX_CHECKS}`);
        offCtx.clearRect(0, 0, off.width, off.height);
        renderAvaFrame(offCtx, pose, assets, current, overlay);
        const cmp = await callApi({
          mode: 'compare',
          renderImage: cropFace(off, off.width, off.height),
          currentFeatures: features,
        });
        const next = sanitizeFeatures(cmp.features, features);
        lastNotes = cmp.notes ?? lastNotes;
        if (featuresEqual(next, features)) break;
        features = next;
        current = featuresToValues(features, values);
        setValues({ ...current });
      }
      onNotify(`Autojustert «${selectedExpression.name}». Trykk Lagre hvis du er fornøyd. ${lastNotes}`.trim());
    } catch (err) {
      onNotify(`Autojustering feilet: ${err instanceof Error ? err.message : 'ukjent feil'}`);
    } finally {
      setIsAutoTuning(false);
    }
  }, [assets, selectedExpression, selectedTargetImageUrl, isAutoTuning, stopEmotionPlayback, values, pose, onNotify]);

  // --- Emotion Expressions Panel Handlers ---
  const handleLoadExpressionStage = useCallback(
    (expr: EmotionExpression, stage: EmotionEditStage) => {
      stopEmotionPlayback();
      targetValuesRef.current = null;
      setIsPlaying(false);
      setManualMode(true);
      const next =
        stage === 'start'
          ? getEffectiveStartValues(expr, neutralBaseline)
          : getComposedTargetValues(expr, neutralBaseline);
      setValues(next);
    },
    [neutralBaseline, stopEmotionPlayback]
  );

  const handleSelectExpression = useCallback(
    (id: string, loadStage?: EmotionEditStage) => {
      const expr = expressions.find((e) => e.id === id);
      if (!expr) return;
      const stage = loadStage ?? emotionEditStage;
      setSelectedEmotionId(id);
      if (loadStage) setEmotionEditStage(loadStage);
      handleLoadExpressionStage(expr, stage);
    },
    [emotionEditStage, expressions, handleLoadExpressionStage]
  );

  const handleChangeEditStage = useCallback(
    (stage: EmotionEditStage) => {
      setEmotionEditStage(stage);
      if (selectedExpression) {
        handleLoadExpressionStage(selectedExpression, stage);
      }
    },
    [handleLoadExpressionStage, selectedExpression]
  );

  const handleSaveNeutralFromMotor = useCallback(() => {
    const snapshot = {
      ...currentValuesRef.current,
      eyeBlinkLeft: 0,
      eyeBlinkRight: 0,
    };
    onUpdatePose((prev) => applyUniversalBaselineToPose(prev, snapshot), true);
    onNotify('Lagret nåværende posisjon som universell grunnposisjon i hele løsningen.');
  }, [onNotify, onUpdatePose]);

  const handleLoadNeutralToMotor = useCallback(() => {
    stopEmotionPlayback();
    targetValuesRef.current = null;
    setIsPlaying(false);
    setManualMode(true);
    setValues({ ...neutralBaseline });
  }, [neutralBaseline, stopEmotionPlayback]);

  const handleChangeRestingEyelids = useCallback(
    (val: number) => {
      stopEmotionPlayback();
      targetValuesRef.current = null;
      setIsPlaying(false);
      setManualMode(true);
      const clamped = clamp(val, 0, 0.8);
      onUpdatePose((prev) => {
        const cur = getPoseNeutralBaseline(prev);
        return applyUniversalBaselineToPose(prev, {
          ...cur,
          eyeSquintLeft: clamped,
          eyeSquintRight: clamped,
        });
      }, false);
      setValues((prev) => ({
        ...prev,
        eyeSquintLeft: clamped,
        eyeSquintRight: clamped,
        eyeWideLeft: 0,
        eyeWideRight: 0,
      }));
    },
    [onUpdatePose, stopEmotionPlayback]
  );

  const handleResetNeutralToRaw = useCallback(() => {
    stopEmotionPlayback();
    targetValuesRef.current = null;
    setIsPlaying(false);
    setManualMode(true);
    const rawZero = createRawZeroBaseline();
    onUpdatePose((prev) => applyUniversalBaselineToPose(prev, rawZero), true);
    setValues(rawZero);
    onNotify('Tilbakestilt universell grunnposisjon til rå originalillustrasjon (0 %).');
  }, [onNotify, onUpdatePose, stopEmotionPlayback]);

  const handleSaveAllToStage = useCallback(
    (id: string, stage: EmotionEditStage) => {
      const expr = expressions.find((e) => e.id === id);
      if (!expr) return;
      const live = { ...currentValuesRef.current };

      if (stage === 'start' && expr.usePoseNeutralAsStart) {
        handleSaveNeutralFromMotor();
        return;
      }

      updateExpressions(
        (list) =>
          list.map((item) => {
            if (item.id !== id) return item;
            if (stage === 'start') {
              return { ...item, startValues: { ...live } };
            }
            let nextTarget = { ...item.targetValues };
            for (const grp of EMOTION_ELEMENT_GROUPS) {
              if (item.enabledGroups[grp.id]) {
                nextTarget = copyElementGroupValues(nextTarget, live, grp.id);
              }
            }
            return { ...item, targetValues: nextTarget };
          }),
        true
      );
      onNotify(
        stage === 'start'
          ? `Lagret startposisjon for «${expr.name}».`
          : `Lagret målposisjon for alle aktive elementer i «${expr.name}».`
      );
    },
    [expressions, handleSaveNeutralFromMotor, onNotify, updateExpressions]
  );

  const handleSaveElementToStage = useCallback(
    (id: string, stage: EmotionEditStage, group: EmotionElementGroup) => {
      const expr = expressions.find((e) => e.id === id);
      if (!expr) return;
      const live = { ...currentValuesRef.current };
      const groupLabel =
        EMOTION_ELEMENT_GROUPS.find((g) => g.id === group)?.label.toLowerCase() ?? group;

      if (stage === 'start' && expr.usePoseNeutralAsStart) {
        onUpdatePose((prev) => {
          const nextNeutral = copyElementGroupValues(getPoseNeutralBaseline(prev), live, group);
          return applyUniversalBaselineToPose(prev, nextNeutral);
        }, true);
        onNotify(`Lagret ${groupLabel} i universell grunnposisjon (Start 0 %).`);
        return;
      }

      updateExpressions(
        (list) =>
          list.map((item) => {
            if (item.id !== id) return item;
            if (stage === 'start') {
              return {
                ...item,
                startValues: copyElementGroupValues(item.startValues, live, group),
              };
            }
            return {
              ...item,
              targetValues: copyElementGroupValues(item.targetValues, live, group),
            };
          }),
        true
      );
      onNotify(
        `Lagret ${groupLabel} for «${expr.name}» (${stage === 'start' ? 'start' : 'mål'}).`
      );
    },
    [expressions, onNotify, onUpdatePose, updateExpressions]
  );

  const handleResetMotorToStage = useCallback(
    (id: string, stage: EmotionEditStage) => {
      const expr = expressions.find((e) => e.id === id);
      if (!expr) return;
      handleLoadExpressionStage(expr, stage);
    },
    [expressions, handleLoadExpressionStage]
  );

  const handleCreateExpression = useCallback(() => {
    stopEmotionPlayback();
    const id = `emo_custom_${Date.now().toString(36)}`;
    const nextNum = expressions.length + 1;
    const created: EmotionExpression = {
      id,
      name: `Nytt uttrykk ${nextNum}`,
      description: 'Egendefinert følelsesuttrykk',
      usePoseNeutralAsStart: true,
      startValues: { ...neutralBaseline },
      targetValues: { ...currentValuesRef.current },
      enabledGroups: allGroupsEnabled(),
      timing: {
        inDurationTenths: 10, // 1,0 s
        holdDurationTenths: 15,
        returnEnabled: false,
        returnDurationTenths: 15,
        curve: 'easeInOut',
      },
    };
    updateExpressions((list) => [...list, created], true);
    setSelectedEmotionId(id);
    setEmotionEditStage('target');
    setManualMode(true);
    setIsPlaying(false);
    onNotify(`Opprettet «${created.name}» med målposisjon fra motoren.`);
  }, [expressions.length, neutralBaseline, onNotify, stopEmotionPlayback, updateExpressions]);

  const handleDuplicateExpression = useCallback(
    (id: string) => {
      const src = expressions.find((e) => e.id === id);
      if (!src) return;
      const copy: EmotionExpression = {
        ...structuredClone(src),
        id: `emo_copy_${Date.now().toString(36)}`,
        name: `${src.name} (kopi)`,
      };
      updateExpressions((list) => [...list, copy], true);
      setSelectedEmotionId(copy.id);
      onNotify(`Dupliserte «${src.name}».`);
    },
    [expressions, onNotify, updateExpressions]
  );

  const handleDeleteExpression = useCallback(
    (id: string) => {
      if (expressions.length <= 1) return;
      const target = expressions.find((e) => e.id === id);
      if (!target) return;
      if (playingExpressionId === id) stopEmotionPlayback();
      const remaining = expressions.filter((e) => e.id !== id);
      updateExpressions(() => remaining, true);
      if (selectedEmotionId === id && remaining[0]) {
        setSelectedEmotionId(remaining[0].id);
      }
      onNotify(`Slettet uttrykket «${target.name}».`);
    },
    [
      expressions,
      onNotify,
      playingExpressionId,
      selectedEmotionId,
      stopEmotionPlayback,
      updateExpressions,
    ]
  );

  const handleRenameExpression = useCallback(
    (id: string, name: string) => {
      updateExpressions(
        (list) => list.map((item) => (item.id === id ? { ...item, name } : item)),
        false
      );
    },
    [updateExpressions]
  );

  const handleToggleUsePoseNeutral = useCallback(
    (id: string, useNeutral: boolean) => {
      updateExpressions(
        (list) =>
          list.map((item) =>
            item.id === id
              ? {
                  ...item,
                  usePoseNeutralAsStart: useNeutral,
                  startValues: useNeutral ? { ...neutralBaseline } : { ...neutralBaseline, ...item.startValues },
                }
              : item
          ),
        true
      );
    },
    [neutralBaseline, updateExpressions]
  );

  const handleToggleElementGroup = useCallback(
    (id: string, group: EmotionElementGroup) => {
      updateExpressions(
        (list) =>
          list.map((item) =>
            item.id === id
              ? {
                  ...item,
                  enabledGroups: {
                    ...item.enabledGroups,
                    [group]: !item.enabledGroups[group],
                  },
                }
              : item
          ),
        true
      );
    },
    [updateExpressions]
  );

  const handleUpdateTiming = useCallback(
    (id: string, patch: Partial<EmotionTimingConfig>) => {
      updateExpressions(
        (list) =>
          list.map((item) =>
            item.id === id ? { ...item, timing: { ...item.timing, ...patch } } : item
          ),
        false
      );
    },
    [updateExpressions]
  );

  const handleUpdateGroupTiming = useCallback(
    (id: string, group: EmotionElementGroup, timing: GroupTiming | undefined) => {
      updateExpressions(
        (list) =>
          list.map((item) => {
            if (item.id !== id) return item;
            const nextGroupTiming = { ...(item.groupTiming ?? {}) };
            if (timing === undefined) {
              delete nextGroupTiming[group];
            } else {
              nextGroupTiming[group] = timing;
            }
            const hasAny = Object.keys(nextGroupTiming).length > 0;
            return {
              ...item,
              groupTiming: hasAny ? nextGroupTiming : undefined,
            };
          }),
        false
      );
    },
    [updateExpressions]
  );

  const handlePatchSelectedExpression = useCallback(
    (patch: Partial<EmotionExpression>) => {
      if (!selectedExpression) return;
      updateExpressions(
        (list) =>
          list.map((item) => (item.id === selectedExpression.id ? { ...item, ...patch } : item)),
        true
      );
    },
    [selectedExpression, updateExpressions]
  );

  const handlePlayExpression = useCallback(
    (id: string) => {
      const expr = expressions.find((e) => e.id === id);
      if (!expr) return;
      targetValuesRef.current = null;
      setIsPlaying(false);
      setManualMode(true);
      setSelectedEmotionId(expr.id);

      const neutralSnap = { ...neutralBaseline };
      const startPose = getEffectiveStartValues(expr, neutralSnap);
      setValues(startPose);

      const totalMs =
        Math.max(100, expr.timing.inDurationTenths * 100) +
        (expr.timing.returnEnabled
          ? expr.timing.holdDurationTenths * 100 + Math.max(100, expr.timing.returnDurationTenths * 100)
          : 0);

      emotionPlaybackRef.current = {
        expr,
        startTs: performance.now(),
        neutralSnapshot: neutralSnap,
      };
      setPlayingExpressionId(expr.id);
      setPlaybackProgress({ phase: 'in', elapsedMs: 0, totalMs });

      const cmd = `player.send({ type: 'expression', id: '${expr.id}', duration: ${(expr.timing.inDurationTenths / 10).toFixed(1)}, curve: '${expr.timing.curve}' })`;
      setSignalLog((prev) => [cmd, ...prev].slice(0, 6));
    },
    [expressions, neutralBaseline]
  );

  // --- Existing Timeline / Motor / Signal Handlers ---
  const handleScrub = (nextMs: number) => {
    stopEmotionPlayback();
    targetValuesRef.current = null;
    setManualMode(false);
    setIsPlaying(false);
    setTimeMs(clamp(nextMs, 0, TEST_SEQUENCE_DURATION_MS));
  };

  const handleSliderChange = (key: BlendshapeKey, val: number) => {
    stopEmotionPlayback();
    targetValuesRef.current = null;
    setIsPlaying(false);
    setManualMode(true);
    setValues((prev) => ({ ...prev, [key]: val }));
  };

  // --- Simplified bipolar gaze sliders (map onto the 8 underlying eyeLook* blendshapes) ---
  // Horizontal: negative = toward the viewer's LEFT, positive = toward the viewer's RIGHT.
  // Vertical: negative = down, positive = up.
  const [gazeLinked, setGazeLinked] = useState<boolean>(false);
  // Mouth: the renderer only uses the LEFT/RIGHT average, so each pair is one slider.
  // Munnviker: negative = corners down (mouthFrown*), positive = smile (mouthSmile*).
  const getMouthAxis = (axis: 'smile' | 'press' | 'funnel'): number =>
    axis === 'funnel'
      ? values.mouthFunnel ?? 0
      : axis === 'smile'
      ? ((values.mouthSmileLeft ?? 0) + (values.mouthSmileRight ?? 0)) / 2 -
        ((values.mouthFrownLeft ?? 0) + (values.mouthFrownRight ?? 0)) / 2
      : ((values.mouthPressLeft ?? 0) + (values.mouthPressRight ?? 0)) / 2;
  const handleMouthAxisChange = (axis: 'smile' | 'press' | 'funnel', val: number) => {
    if (axis === 'funnel') {
      handleSliderChange('mouthFunnel', val);
      return;
    }
    stopEmotionPlayback();
    targetValuesRef.current = null;
    setIsPlaying(false);
    setManualMode(true);
    setValues((prev) =>
      axis === 'smile'
        ? {
            ...prev,
            mouthSmileLeft: Math.max(0, val),
            mouthSmileRight: Math.max(0, val),
            mouthFrownLeft: Math.max(0, -val),
            mouthFrownRight: Math.max(0, -val),
          }
        : { ...prev, mouthPressLeft: val, mouthPressRight: val }
    );
  };

  // Lid: negative = wide open (eyeWide*), positive = closed (eyeBlink*).
  const [lidsLinked, setLidsLinked] = useState<boolean>(true);
  const GAZE_KEYS = {
    Left: { viewerLeft: 'eyeLookInLeft', viewerRight: 'eyeLookOutLeft', up: 'eyeLookUpLeft', down: 'eyeLookDownLeft', close: 'eyeBlinkLeft', wide: 'eyeWideLeft' },
    Right: { viewerLeft: 'eyeLookOutRight', viewerRight: 'eyeLookInRight', up: 'eyeLookUpRight', down: 'eyeLookDownRight', close: 'eyeBlinkRight', wide: 'eyeWideRight' },
  } as const;
  const getGazeAxis = (eye: 'Left' | 'Right', axis: 'h' | 'v' | 'lid'): number => {
    const k = GAZE_KEYS[eye];
    if (axis === 'lid') return (values[k.close] ?? 0) - (values[k.wide] ?? 0);
    return axis === 'h'
      ? (values[k.viewerRight] ?? 0) - (values[k.viewerLeft] ?? 0)
      : (values[k.up] ?? 0) - (values[k.down] ?? 0);
  };
  const handleGazeAxisChange = (eyes: ('Left' | 'Right')[], axis: 'h' | 'v' | 'lid', val: number) => {
    stopEmotionPlayback();
    targetValuesRef.current = null;
    setIsPlaying(false);
    setManualMode(true);
    const pos = Math.max(0, val);
    const neg = Math.max(0, -val);
    setValues((prev) => {
      const next = { ...prev };
      for (const eye of eyes) {
        const k = GAZE_KEYS[eye];
        if (axis === 'lid') {
          next[k.close] = pos;
          next[k.wide] = neg;
          // Hidden "Tungt lokk" would otherwise keep a minimum lid height; the lid slider owns it now
          next[eye === 'Left' ? 'eyeSquintLeft' : 'eyeSquintRight'] = 0;
        } else if (axis === 'h') {
          next[k.viewerRight] = pos;
          next[k.viewerLeft] = neg;
        } else {
          next[k.up] = pos;
          next[k.down] = neg;
        }
      }
      return next;
    });
  };

  const handleResetToBaseline = () => {
    handleLoadNeutralToMotor();
  };

  const handleTriggerBlinkNow = () => {
    stopEmotionPlayback();
    setIsPlaying(false);
    setManualMode(true);
    const start = performance.now();
    const dur = 260;
    const base = { ...currentValuesRef.current };
    const anim = (now: number) => {
      const dt = now - start;
      if (dt >= dur) {
        setValues({ ...base, eyeBlinkLeft: 0, eyeBlinkRight: 0 });
        return;
      }
      const half = dur * 0.42;
      const u = dt < half ? dt / half : 1 - (dt - half) / (dur - half);
      const b = u * u * (3 - 2 * u);
      setValues({ ...base, eyeBlinkLeft: b, eyeBlinkRight: b });
      requestAnimationFrame(anim);
    };
    requestAnimationFrame(anim);
  };

  const handleSendSignal = (signal: PlayerSignal) => {
    stopEmotionPlayback();
    setIsPlaying(false);
    setManualMode(true);
    const nextTarget = applyPlayerSignal(currentValuesRef.current, signal, neutralBaseline);
    targetValuesRef.current = nextTarget;
    setValues((v) => ({ ...v }));
    const formatted = `player.send(${JSON.stringify(signal)})`;
    setSignalLog((prev) => [formatted, ...prev].slice(0, 6));
  };

  // Interactive Click/Drag on portrait to direct Ava's gaze
  const gazeDraggingRef = useRef(false);
  const updateGazeFromPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const gx = clamp((nx - pose.symmetryAxisX) * 3.2, -1, 1);
    const gy = clamp((ny - 0.445) * 3.2, -1, 1);
    handleSendSignal({
      type: 'attention',
      target: 'custom',
      x: Number(gx.toFixed(2)),
      y: Number(gy.toFixed(2)),
    });
  };

  const groupedParams = useMemo(() => {
    const groups = new Map<EmotionElementGroup, typeof pose.retargeting>();
    // Hidden from the panel: "Tungt lokk" (eyeSquint*) has almost no visible effect on this rig;
    // eyelid height is controlled with Blunk. Stored values are kept untouched for compatibility.
    const HIDDEN_KEYS = new Set<BlendshapeKey>([
      'eyeSquintLeft',
      'eyeSquintRight',
      // Kinnløft has no visual effect in the renderer
      'cheekSquintLeft',
      'cheekSquintRight',
    ]);
    // Blink + Wide are shown as one bipolar lid slider per eye (see eyelids section below).
    for (const cfg of pose.retargeting) {
      if (HIDDEN_KEYS.has(cfg.key)) continue;
      const arr = groups.get(cfg.group) ?? [];
      arr.push(cfg);
      groups.set(cfg.group, arr);
    }
    // Extra brow control not present in older pose retargeting data
    const brows = groups.get('brows');
    if (brows && !brows.some((c) => c.key === 'browCurve')) {
      brows.push({ key: 'browCurve', label: 'Brynkurve (S-form)', group: 'brows', baseline: 0, min: 0, max: 1, gain: 1 });
    }
    return Array.from(groups.entries());
  }, [pose.retargeting]);

  const savedStageValues = useMemo(() => {
    if (!selectedExpression) return neutralBaseline;
    return emotionEditStage === 'start'
      ? getEffectiveStartValues(selectedExpression, neutralBaseline)
      : getComposedTargetValues(selectedExpression, neutralBaseline);
  }, [emotionEditStage, neutralBaseline, selectedExpression]);

  const hasUnsavedMotorChanges = useMemo(() => {
    if (!selectedExpression) return false;
    return hasAnyEnabledDelta(values, savedStageValues, selectedExpression.enabledGroups);
  }, [savedStageValues, selectedExpression, values]);

  const playingExpr = useMemo(
    () => (playingExpressionId ? expressions.find((e) => e.id === playingExpressionId) ?? null : null),
    [expressions, playingExpressionId]
  );

  const stageStatusText = playingExpr && playbackProgress
    ? `${playingExpr.name} · ${PHASE_LABELS[playbackProgress.phase]} ${(playbackProgress.elapsedMs / 1000).toFixed(1).replace('.', ',')} s / ${(playbackProgress.totalMs / 1000).toFixed(1).replace('.', ',')} s`
    : manualMode
      ? selectedExpression
        ? `${selectedExpression.name} · ${emotionEditStage === 'start' ? 'Start 0 %' : 'Mål 100 %'}`
        : 'Manuell / signalstyrt'
      : activePhase.label;

  return (
    <div className="h-full flex bg-[#0B0D11] overflow-hidden">
      {/* Left Panel (312px): Dedicated Følelsesuttrykk Menu & Timing Panel */}
      <EmotionExpressionsPanel
        expressions={expressions}
        neutralBaseline={neutralBaseline}
        selectedId={selectedExpression?.id ?? ''}
        editStage={emotionEditStage}
        liveValues={values}
        playingExpressionId={playingExpressionId}
        playbackProgress={playbackProgress}
        onSelectExpression={handleSelectExpression}
        onChangeEditStage={handleChangeEditStage}
        onCreateExpression={handleCreateExpression}
        onDuplicateExpression={handleDuplicateExpression}
        onDeleteExpression={handleDeleteExpression}
        onRenameExpression={handleRenameExpression}
        onToggleUsePoseNeutral={handleToggleUsePoseNeutral}
        onToggleElementGroup={handleToggleElementGroup}
        onSaveNeutralFromMotor={handleSaveNeutralFromMotor}
        onLoadNeutralToMotor={handleLoadNeutralToMotor}
        onChangeRestingEyelids={handleChangeRestingEyelids}
        onResetNeutralToRaw={handleResetNeutralToRaw}
        onSaveAllToStage={handleSaveAllToStage}
        onSaveElementToStage={handleSaveElementToStage}
        onResetMotorToStage={handleResetMotorToStage}
        onUpdateTiming={handleUpdateTiming}
        onUpdateGroupTiming={handleUpdateGroupTiming}
        onPlayExpression={handlePlayExpression}
        onStopPlayback={stopEmotionPlayback}
      />

      {/* Center Column: Live Portrait Stage (Side-by-side with Target Image) & Deterministic Timeline */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Stage Header: Start / Mål Tabs + Quick Actions */}
        <div className="shrink-0 relative px-4 py-2.5 border-b border-white/[0.08] bg-[#12151C] flex flex-wrap items-center justify-between gap-2.5">
          {/* Prominent Start / Mål Tabs above the stage */}
          <div className="flex items-center gap-2 min-w-0">
            <div className="inline-flex p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
              <button
                type="button"
                onClick={() => handleChangeEditStage('start')}
                className={`px-3 py-1 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                  emotionEditStage === 'start'
                    ? 'bg-[#191D26] text-[#F1F4F8]'
                    : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                }`}
              >
                Start ({pose.label})
              </button>
              <button
                type="button"
                onClick={() => handleChangeEditStage('target')}
                className={`px-3 py-1 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                  emotionEditStage === 'target'
                    ? 'bg-[#E59A3C] text-[#0B0D11]'
                    : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                }`}
              >
                Mål ({selectedExpression?.name ?? 'Uttrykk'})
              </button>
            </div>

            <span className="hidden xl:inline text-[11.5px] text-[#8E97A8] font-mono tabular-nums truncate">
              {stageStatusText}
              {fps > 0 ? ` · ${fps} fps` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTriggerBlinkNow}
              className="px-2.5 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
            >
              Test blunk
            </button>
            <button
              type="button"
              onClick={handleResetToBaseline}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] text-[#8E97A8] hover:text-[#F1F4F8] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Nøytral start
            </button>
          </div>

          {/* Crisp bottom progress bar during timed emotion playback */}
          {playbackProgress && playbackProgress.totalMs > 0 && (
            <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.06] overflow-hidden">
              <div
                className="h-full bg-[#E59A3C] transition-none"
                style={{
                  width: `${clamp((playbackProgress.elapsedMs / playbackProgress.totalMs) * 100, 0, 100)}%`,
                }}
              />
            </div>
          )}
        </div>

        {/* Side-by-Side Stage: Left = Live Figure Canvas, Right = ExpressionTargetView */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div
            ref={stageAreaRef}
            className="flex-1 min-h-0 overflow-auto p-3.5 flex items-center justify-center"
          >
            {!assets ? (
              <div className="text-[13px] text-[#8E97A8]">Laster Ava Engine…</div>
            ) : (
              <div
                className={
                  stageSide
                    ? 'flex flex-wrap justify-center gap-3.5 items-start m-auto'
                    : 'w-full max-w-[1040px] grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start'
                }
              >
                {/* Left Card: Live Figure Canvas */}
                <div
                  className="flex flex-col rounded-2xl border border-slate-800 bg-slate-950/90 overflow-hidden shadow-xl shrink-0"
                  style={stageSide ? { width: stageSide } : undefined}
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/80 bg-slate-900/70">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#22C55E] shrink-0" />
                      <span className="text-[11px] font-semibold text-slate-200 truncate">
                        {`«${pose.label} · ${
                          playingExpr
                            ? playingExpr.name
                            : emotionEditStage === 'start'
                              ? 'Start'
                              : 'Mål'
                        }»`}
                      </span>
                    </div>
                    {stageZoom > 1.01 && (
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">
                        {Math.round(stageZoom * 100)} %
                      </span>
                    )}
                  </div>

                  <div
                    ref={figureViewportRef}
                    onWheel={(e) => {
                      e.preventDefault();
                      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
                      const nextZoom = clamp(Number((stageZoom * factor).toFixed(3)), 1, 4);
                      setStageZoom(nextZoom);
                      if (nextZoom <= 1.001) setStagePan({ x: 0, y: 0 });
                    }}
                    className="relative w-full aspect-square bg-[#0B0F17] overflow-hidden select-none"
                  >
                    <div
                      className="w-full h-full relative origin-center transition-transform duration-75"
                      style={{
                        transform: `scale(${stageZoom.toFixed(4)}) translate(${(stagePan.x * 100).toFixed(2)}%, ${(stagePan.y * 100).toFixed(2)}%)`,
                      }}
                    >
                      <canvas
                        ref={canvasRef}
                        onPointerDown={(e) => {
                          if (stageZoom > 1.01) {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            panDragRef.current = {
                              clientX: e.clientX,
                              clientY: e.clientY,
                              panX: stagePan.x,
                              panY: stagePan.y,
                            };
                            return;
                          }
                          gazeDraggingRef.current = true;
                          e.currentTarget.setPointerCapture(e.pointerId);
                          updateGazeFromPointer(e);
                        }}
                        onPointerMove={(e) => {
                          if (panDragRef.current && figureViewportRef.current) {
                            const rect = figureViewportRef.current.getBoundingClientRect();
                            if (rect.width > 0 && rect.height > 0) {
                              const dx = (e.clientX - panDragRef.current.clientX) / (rect.width * stageZoom);
                              const dy = (e.clientY - panDragRef.current.clientY) / (rect.height * stageZoom);
                              const maxPan = Math.max(0, (stageZoom - 1) / (2 * stageZoom));
                              setStagePan({
                                x: clamp(panDragRef.current.panX + dx, -maxPan, maxPan),
                                y: clamp(panDragRef.current.panY + dy, -maxPan, maxPan),
                              });
                            }
                            return;
                          }
                          if (gazeDraggingRef.current) updateGazeFromPointer(e);
                        }}
                        onPointerUp={(e) => {
                          gazeDraggingRef.current = false;
                          panDragRef.current = null;
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                        }}
                        className={`w-full h-full object-contain block select-none touch-none ${
                          stageZoom > 1.01 ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
                        }`}
                        aria-label="Live figurvisning. Klikk/dra for å styre blikk eller panorere ved zoom."
                      />

                      {/* Semi-transparent Target Image Overlay */}
                      {showOverlay && selectedTargetImageUrl && (
                        <img
                          src={selectedTargetImageUrl}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 w-full h-full object-contain origin-center pointer-events-none"
                          style={{
                            opacity: overlayOpacity,
                            transform: `translate(${((selectedExpression?.targetImage?.registration.offsetX ?? 0) * 100).toFixed(2)}%, ${((selectedExpression?.targetImage?.registration.offsetY ?? 0) * 100).toFixed(2)}%) scale(${(selectedExpression?.targetImage?.registration.scale ?? 1).toFixed(4)})`,
                          }}
                        />
                      )}
                    </div>

                    <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-[#0B0D11]/80 border border-white/[0.08] text-[10.5px] text-[#8E97A8] pointer-events-none">
                      {stageZoom > 1.01
                        ? 'Dra for å panorere · Scroll for å zoome'
                        : 'Klikk/dra for blikkmål · Scroll for å zoome'}
                    </div>
                  </div>
                </div>

                {/* Right Card: Target Image View */}
                <ExpressionTargetView
                  pose={pose}
                  expression={selectedExpression}
                  onUpdateExpression={handlePatchSelectedExpression}
                  showRegistration={true}
                  size={stageSide ?? undefined}
                  viewZoom={syncZoom ? stageZoom : 1}
                  viewPan={syncZoom ? stagePan : { x: 0, y: 0 }}
                  onViewZoomChange={syncZoom ? setStageZoom : undefined}
                  onViewPanChange={syncZoom ? setStagePan : undefined}
                  projectId={projectId}
                  onNotify={onNotify}
                />
              </div>
            )}
          </div>

          {/* Stage View Controls Bar: Overlegg + Opacity + Synkronisert zoom */}
          <div className="shrink-0 px-4 py-2 border-t border-white/[0.06] bg-[#0F1218] flex flex-wrap items-center justify-between gap-3 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-[#F1F4F8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showOverlay}
                  disabled={!selectedTargetImageUrl}
                  onChange={(e) => setShowOverlay(e.target.checked)}
                  className="accent-[#E59A3C] w-3.5 h-3.5 rounded disabled:opacity-40"
                />
                <Layers className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                <span className={!selectedTargetImageUrl ? 'text-[#8E97A8]' : ''}>Overlegg</span>
              </label>

              {showOverlay && selectedTargetImageUrl && (
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={overlayOpacity}
                    onChange={(e) => setOverlayOpacity(parseFloat(e.target.value))}
                    className="studio-slider w-24"
                    aria-label="Gjennomsiktighet på målbildeoverlegg"
                  />
                  <span className="font-mono tabular-nums text-[11px] text-[#8E97A8] w-9">
                    {Math.round(overlayOpacity * 100)} %
                  </span>
                </div>
              )}

              <label className="inline-flex items-center gap-1.5 text-[#F1F4F8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncZoom}
                  onChange={(e) => setSyncZoom(e.target.checked)}
                  className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                />
                <Link2 className="w-3.5 h-3.5 text-[#8E97A8]" aria-hidden="true" />
                <span>Synkronisert zoom</span>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = clamp(Number((stageZoom / 1.25).toFixed(2)), 1, 4);
                  setStageZoom(next);
                  if (next <= 1.001) setStagePan({ x: 0, y: 0 });
                }}
                disabled={stageZoom <= 1.01}
                aria-label="Zoom ut"
                className="p-1 bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.08] rounded"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setStageZoom(1);
                  setStagePan({ x: 0, y: 0 });
                }}
                title="Tilbakestill zoom til 100 %"
                className="px-2 py-0.5 font-mono tabular-nums text-[11px] text-[#F1F4F8] bg-[#191D26] hover:bg-[#212633] border border-white/[0.08] rounded"
              >
                {Math.round(stageZoom * 100)} %
              </button>
              <button
                type="button"
                onClick={() => setStageZoom((z) => clamp(Number((z * 1.25).toFixed(2)), 1, 4))}
                disabled={stageZoom >= 3.99}
                aria-label="Zoom inn"
                className="p-1 bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.08] rounded"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Deterministic First Test Sequence Timeline (MVP 1) */}
        <div className="shrink-0 border-t border-white/[0.08] bg-[#12151C] px-5 py-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[13px] font-semibold text-[#F1F4F8]">
                Første testforløp i Pose A (deterministisk)
              </h2>
              <p className="text-[11.5px] text-[#8E97A8]">
                {manualMode
                  ? 'Trykk Spill for å kjøre testforløpet, eller bruk Følelsesuttrykk-panelet til venstre.'
                  : activePhase.description}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleScrub(timeMs - 100)}
                title="Gå 100 ms bakover"
                aria-label="Gå 100 ms bakover"
                className="p-1.5 text-[#8E97A8] hover:text-[#F1F4F8] bg-[#191D26] border border-white/[0.08] rounded-md"
              >
                <SkipBack className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  stopEmotionPlayback();
                  targetValuesRef.current = null;
                  setManualMode(false);
                  if (!isPlaying && timeMs >= TEST_SEQUENCE_DURATION_MS - 20) {
                    setTimeMs(0);
                  }
                  setIsPlaying((p) => !p);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.1] rounded-md transition-colors whitespace-nowrap"
              >
                {isPlaying && !manualMode ? (
                  <>
                    <Pause className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                    Spill testforløp
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleScrub(timeMs + 100)}
                title="Gå 100 ms fremover"
                aria-label="Gå 100 ms fremover"
                className="p-1.5 text-[#8E97A8] hover:text-[#F1F4F8] bg-[#191D26] border border-white/[0.08] rounded-md"
              >
                <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setLoop((l) => !l)}
                title="Gjenta sekvens"
                className={`p-1.5 rounded-md border transition-colors ${
                  loop
                    ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/40'
                    : 'bg-[#191D26] text-[#8E97A8] border-white/[0.08]'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <label className="ml-1 flex items-center gap-1.5 text-[11.5px] text-[#F1F4F8] cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={naturalVariation}
                  onChange={(e) => setNaturalVariation(e.target.checked)}
                  className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                />
                Variasjon
              </label>
            </div>
          </div>

          {/* 3-Phase Bar + Scrubber */}
          <div className="space-y-1.5">
            <div className="flex w-full gap-1">
              {TEST_SEQUENCE_PHASES.map((phase) => {
                const flexGrow = phase.endMs - phase.startMs;
                const isCur = !manualMode && activePhase.id === phase.id;
                return (
                  <button
                    key={phase.id}
                    type="button"
                    style={{ flexGrow }}
                    onClick={() => handleScrub(phase.startMs + 300)}
                    className={`px-2 py-1 text-left rounded text-[11px] border transition-colors truncate ${
                      isCur
                        ? 'bg-[#E59A3C]/15 border-[#E59A3C]/50 text-[#F1F4F8] font-medium'
                        : 'bg-[#0B0D11] border-white/[0.07] text-[#8E97A8] hover:text-[#F1F4F8]'
                    }`}
                  >
                    {phase.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono tabular-nums text-[11.5px] text-[#F1F4F8] w-12">
                {(timeMs / 1000).toFixed(2)} s
              </span>
              <input
                type="range"
                min={0}
                max={TEST_SEQUENCE_DURATION_MS}
                step={20}
                value={timeMs}
                onChange={(e) => handleScrub(parseFloat(e.target.value))}
                className="studio-slider flex-1"
                aria-label="Skrubb tidslinje for testforløp"
              />
              <span className="font-mono tabular-nums text-[11.5px] text-[#8E97A8] w-12 text-right">
                {(TEST_SEQUENCE_DURATION_MS / 1000).toFixed(2)} s
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Control Panel (344px): Mikromimikk Parameter Motor & Signal Simulator */}
      <aside className="w-[344px] shrink-0 border-l border-white/[0.08] bg-[#12151C] flex flex-col overflow-hidden">
        <div className="shrink-0 p-3 border-b border-white/[0.08]">
          <div className="grid grid-cols-2 p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
            <button
              type="button"
              onClick={() => setRightTab('parameters')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                rightTab === 'parameters'
                  ? 'bg-[#191D26] text-[#F1F4F8]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
              Parametere (motor)
            </button>
            <button
              type="button"
              onClick={() => setRightTab('signals')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                rightTab === 'signals'
                  ? 'bg-[#191D26] text-[#F1F4F8]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              Signaler og API
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {rightTab === 'parameters' ? (
            <>
              {/* Active Motor Context Strip + Finjuster i ArtMesh button */}
              {selectedExpression && (
                <div className="pb-3 border-b border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-[#F1F4F8] truncate">
                        {selectedExpression.name}
                      </div>
                      <div className="text-[11px] text-[#8E97A8]">
                        Redigerer {emotionEditStage === 'start' ? 'Start (0 %)' : 'Mål (100 %)'}
                      </div>
                    </div>
                    {hasUnsavedMotorChanges && (
                      <button
                        type="button"
                        onClick={() => handleSaveAllToStage(selectedExpression.id, emotionEditStage)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium bg-[#E59A3C] text-[#0B0D11] hover:bg-[#EEA94F] rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        <Save className="w-3 h-3" aria-hidden="true" />
                        Lagre
                      </button>
                    )}
                  </div>

                  {onOpenExpressionMesh && (
                    <button
                      type="button"
                      onClick={() => onOpenExpressionMesh(selectedExpression.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-[#E59A3C]/40 rounded-md transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                      Finjuster i ArtMesh (dette uttrykket)
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleAutoTune()}
                    disabled={!selectedTargetImageUrl || isAutoTuning || !assets}
                    title={selectedTargetImageUrl ? 'La Gemini sammenligne figuren med målbildet og stille spakene' : 'Last opp et målbilde først'}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#E59A3C] hover:bg-[#EEA94F] text-[#0B0D11] rounded-md transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAutoTuning ? 'Autojusterer …' : 'Autojuster mot målbilde'}
                  </button>
                </div>
              )}

              {groupedParams.map(([group, items]) => {
                const isGroupEnabled = selectedExpression
                  ? selectedExpression.enabledGroups[group]
                  : true;
                const isGroupModified =
                  selectedExpression && isGroupEnabled
                    ? hasElementGroupDelta(values, savedStageValues, group)
                    : false;

                return (
                  <section
                    key={group}
                    className={`space-y-2.5 pb-4 border-b border-white/[0.06] last:border-b-0 ${
                      !isGroupEnabled ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[12.5px] font-semibold text-[#F1F4F8] truncate">
                        {GROUP_LABELS[group] ?? group}
                      </h3>
                      {selectedExpression && isGroupModified ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleSaveElementToStage(
                              selectedExpression.id,
                              emotionEditStage,
                              group
                            )
                          }
                          className="text-[11px] font-medium text-[#E59A3C] hover:underline whitespace-nowrap shrink-0"
                        >
                          Lagre gruppe
                        </button>
                      ) : !isGroupEnabled ? (
                        <span className="text-[11px] text-[#8E97A8] whitespace-nowrap shrink-0">
                          Ekskludert
                        </span>
                      ) : null}
                    </div>
                    {group === 'mouth' ? (
                      <div className="space-y-2.5">
                        {(
                          [
                            { axis: 'smile', label: 'Munnviker', hint: 'ned ← → smil', min: -1 },
                            { axis: 'funnel', label: 'O-munn', hint: 'rund «oh»-munn', min: 0 },
                          ] as const
                        ).map((row) => {
                          const val = getMouthAxis(row.axis);
                          return (
                            <label key={row.axis} className="block space-y-1">
                              <div className="flex items-center justify-between text-[11.5px]">
                                <span className="text-[#F1F4F8]/90 truncate pr-2">
                                  {row.label}
                                  <span className="ml-1.5 text-[10.5px] text-[#8E97A8]">{row.hint}</span>
                                </span>
                                <span className="font-mono tabular-nums text-[#F1F4F8] shrink-0">
                                  {row.min < 0 && val >= 0 ? '+' : ''}
                                  {val.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={row.min}
                                max={1}
                                step={0.01}
                                value={val}
                                onChange={(e) => handleMouthAxisChange(row.axis, parseFloat(e.target.value))}
                                onDoubleClick={() => handleMouthAxisChange(row.axis, 0)}
                                className="studio-slider w-full"
                              />
                            </label>
                          );
                        })}
                      </div>
                    ) : group === 'eyelids' ? (
                      <div className="space-y-2.5">
                        <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#8E97A8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={lidsLinked}
                            onChange={(e) => setLidsLinked(e.target.checked)}
                          />
                          Begge øyne likt
                        </label>
                        {(lidsLinked
                          ? ([{ eyes: ['Left', 'Right'], label: 'Øyelokk' }] as const)
                          : ([
                              { eyes: ['Left'], label: 'Venstre øyelokk' },
                              { eyes: ['Right'], label: 'Høyre øyelokk' },
                            ] as const)
                        ).map((row) => {
                          const val = getGazeAxis(row.eyes[0], 'lid');
                          return (
                            <label key={row.label} className="block space-y-1">
                              <div className="flex items-center justify-between text-[11.5px]">
                                <span className="text-[#F1F4F8]/90 truncate pr-2">
                                  {row.label}
                                  <span className="ml-1.5 text-[10.5px] text-[#8E97A8]">vidåpent ← → lukket</span>
                                </span>
                                <span className="font-mono tabular-nums text-[#F1F4F8] shrink-0">
                                  {val >= 0 ? '+' : ''}
                                  {val.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={-1}
                                max={1}
                                step={0.01}
                                value={val}
                                onChange={(e) =>
                                  handleGazeAxisChange([...row.eyes], 'lid', parseFloat(e.target.value))
                                }
                                onDoubleClick={() => handleGazeAxisChange([...row.eyes], 'lid', 0)}
                                className="studio-slider w-full"
                              />
                            </label>
                          );
                        })}
                        <div className="pt-1 text-[11px] font-medium text-[#8E97A8]">Øyeform (begge øyne)</div>
                        {(
                          [
                            { key: 'eyeLidFlat', label: 'Øvre lokk flatt', hint: 'buet ← → rett', min: 0 },
                            { key: 'eyeLidTilt', label: 'Lokk skrått', hint: 'indre ned ← → ytre ned', min: -1 },
                            { key: 'eyeLowerLidUp', label: 'Nedre lokk', hint: 'ned ← → opp', min: -1 },
                          ] as const
                        ).map((row) => {
                          const val = values[row.key] ?? 0;
                          return (
                            <label key={row.key} className="block space-y-1">
                              <div className="flex items-center justify-between text-[11.5px]">
                                <span className="text-[#F1F4F8]/90 truncate pr-2">
                                  {row.label}
                                  <span className="ml-1.5 text-[10.5px] text-[#8E97A8]">{row.hint}</span>
                                </span>
                                <span className="font-mono tabular-nums text-[#F1F4F8] shrink-0">
                                  {row.min < 0 && val >= 0 ? '+' : ''}
                                  {val.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={row.min}
                                max={1}
                                step={0.01}
                                value={val}
                                onChange={(e) => handleSliderChange(row.key, parseFloat(e.target.value))}
                                onDoubleClick={() => handleSliderChange(row.key, 0)}
                                className="studio-slider w-full"
                              />
                            </label>
                          );
                        })}
                      </div>
                    ) : group === 'gaze' ? (
                      <div className="space-y-2.5">
                        <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#8E97A8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={gazeLinked}
                            onChange={(e) => setGazeLinked(e.target.checked)}
                          />
                          Begge øyne likt horisontalt
                        </label>
                        {(gazeLinked
                          ? ([
                              { eyes: ['Left', 'Right'], axis: 'h', label: 'Blikk horisontalt', hint: 'venstre ← → høyre (i bildet)' },
                              { eyes: ['Left', 'Right'], axis: 'v', label: 'Blikk vertikalt', hint: 'ned ← → opp' },
                            ] as const)
                          : ([
                              // Per-eye horizontal (allows cross-eyed / looking at own nose), shared vertical
                              { eyes: ['Right'], axis: 'h', label: 'Øye til venstre i bildet', hint: 'horisontalt' },
                              { eyes: ['Left'], axis: 'h', label: 'Øye til høyre i bildet', hint: 'horisontalt' },
                              { eyes: ['Left', 'Right'], axis: 'v', label: 'Blikk vertikalt', hint: 'ned ← → opp' },
                            ] as const)
                        ).map((row) => {
                          const val = getGazeAxis(row.eyes[0], row.axis);
                          return (
                            <label key={row.label} className="block space-y-1">
                              <div className="flex items-center justify-between text-[11.5px]">
                                <span className="text-[#F1F4F8]/90 truncate pr-2">
                                  {row.label}
                                  <span className="ml-1.5 text-[10.5px] text-[#8E97A8]">{row.hint}</span>
                                </span>
                                <span className="font-mono tabular-nums text-[#F1F4F8] shrink-0">
                                  {val >= 0 ? '+' : ''}
                                  {val.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={-1}
                                max={1}
                                step={0.01}
                                value={val}
                                onChange={(e) =>
                                  handleGazeAxisChange([...row.eyes], row.axis, parseFloat(e.target.value))
                                }
                                onDoubleClick={() => handleGazeAxisChange([...row.eyes], row.axis, 0)}
                                className="studio-slider w-full"
                              />
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                    <div className="space-y-2.5">
                      {items.map((cfg) => {
                        const val = values[cfg.key] ?? 0;
                        return (
                          <label key={cfg.key} className="block space-y-1">
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="text-[#F1F4F8]/90 truncate pr-2">
                                {cfg.label}
                                <span className="ml-1.5 font-mono text-[10.5px] text-[#8E97A8]">
                                  {cfg.key}
                                </span>
                              </span>
                              <span className="font-mono tabular-nums text-[#F1F4F8] shrink-0">
                                {val.toFixed(2)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={cfg.min}
                              max={cfg.max}
                              step={0.01}
                              value={val}
                              onChange={(e) =>
                                handleSliderChange(cfg.key, parseFloat(e.target.value))
                              }
                              className="studio-slider w-full"
                            />
                          </label>
                        );
                      })}
                    </div>
                    )}
                  </section>
                );
              })}
            </>
          ) : (
            /* Universal Behavior Model Signal Simulator + Saved Timed Expressions */
            <div className="space-y-5">
              <p className="text-[12px] text-[#8E97A8] leading-relaxed">
                Ava Engine mottar generelle intensjoner og spiller av dine kalibrerte følelsesuttrykk med lagret tid i tidels sekunder.
              </p>

              {/* Saved Timed Expressions Quick Triggers */}
              <section className="space-y-2 pb-4 border-b border-white/[0.08]">
                <h3 className="text-[12.5px] font-semibold text-[#F1F4F8]">
                  Lagrede følelsesuttrykk (med tid)
                </h3>
                <div className="grid grid-cols-1 gap-1.5">
                  {expressions.map((expr) => (
                    <button
                      key={expr.id}
                      type="button"
                      onClick={() => handlePlayExpression(expr.id)}
                      className={`px-3 py-2 text-left rounded-md border transition-colors flex items-center justify-between gap-2 ${
                        playingExpressionId === expr.id
                          ? 'bg-[#E59A3C]/15 border-[#E59A3C]/50 text-[#F1F4F8]'
                          : 'bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border-white/[0.08]'
                      }`}
                    >
                      <span className="text-[12px] font-medium truncate">{expr.name}</span>
                      <span className="font-mono tabular-nums text-[11px] text-[#E59A3C] shrink-0">
                        {formatTenthsSeconds(expr.timing.inDurationTenths)}
                      </span>
                    </button>
                  ))}
                </div>
              </section>

              {/* Attention */}
              <section className="space-y-2 pb-4 border-b border-white/[0.08]">
                <h3 className="text-[12.5px] font-semibold text-[#F1F4F8]">
                  Oppmerksomhet (attention)
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { target: 'user', label: 'Mot bruker' },
                      { target: 'board', label: 'Ned / oppgave' },
                      { target: 'away', label: 'Se bort' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.target}
                      type="button"
                      onClick={() => handleSendSignal({ type: 'attention', target: item.target })}
                      className="px-2.5 py-2 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </section>

              {/* Activity */}
              <section className="space-y-2 pb-4 border-b border-white/[0.08]">
                <h3 className="text-[12.5px] font-semibold text-[#F1F4F8]">
                  Aktivitet (activity)
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { state: 'engaged', label: 'Engasjert' },
                      { state: 'listening', label: 'Lytter' },
                      { state: 'waiting', label: 'Venter' },
                      { state: 'thinking', label: 'Tenker' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.state}
                      type="button"
                      onClick={() => handleSendSignal({ type: 'activity', state: item.state })}
                      className="px-3 py-2 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </section>

              {/* Emotion + Intensity */}
              <section className="space-y-3 pb-4 border-b border-white/[0.08]">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12.5px] font-semibold text-[#F1F4F8]">
                    Følelse (emotion)
                  </h3>
                  <span className="font-mono tabular-nums text-[11.5px] text-[#8E97A8]">
                    Intensitet {emotionIntensity.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={emotionIntensity}
                  onChange={(e) => setEmotionIntensity(parseFloat(e.target.value))}
                  className="studio-slider w-full"
                  aria-label="Følelsesintensitet"
                />
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { name: 'curiosity', label: 'Undring' },
                      { name: 'calm', label: 'Rolig' },
                      { name: 'boredom', label: 'Mild kjedsomhet' },
                      { name: 'focus', label: 'Konsentrasjon' },
                      { name: 'joy', label: 'Glede' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() =>
                        handleSendSignal({
                          type: 'emotion',
                          name: item.name,
                          intensity: emotionIntensity,
                        })
                      }
                      className="px-3 py-2 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </section>

              {/* Live API Command Preview */}
              <section className="space-y-2">
                <h3 className="text-[12.5px] font-semibold text-[#F1F4F8]">
                  Siste sendte Ava Player-signaler
                </h3>
                <div className="bg-[#0B0D11] border border-white/[0.08] rounded-md p-3 space-y-1.5 font-mono text-[11px] text-[#8E97A8] overflow-x-auto">
                  {signalLog.map((line, i) => (
                    <div
                      key={`${line}-${i}`}
                      className={i === 0 ? 'text-[#E59A3C]' : 'text-[#8E97A8]'}
                    >
                      {line}
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
