import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Columns2,
  Eye,
  FlipHorizontal2,
  Focus,
  Hand,
  Layers,
  Maximize2,
  MousePointer2,
  Move,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BasePose,
  BlendshapeValues,
  EmotionElementGroup,
  EmotionExpression,
  ExpressionMeshOffsets,
  ExpressionRenderOverlay,
  SceneElement,
  Vec2,
} from '../types/studio';
import { LoadedPoseAssets } from '../engine/sheetSlicer';
import { renderAvaFrame } from '../engine/avaRenderer';
import {
  countExpressionOffsetInversions,
  evaluateRigPoints,
  getElementGroup,
  getExpressionTargetOverlay,
  RigPointSnapshot,
} from '../engine/rigEvaluator';
import { contourToSvgPath, isOpenVectorElement } from '../engine/elementMesh';
import { clamp, lerp } from '../engine/mathMesh';
import {
  EMOTION_ELEMENT_GROUPS,
  evaluateEmotionPlayback,
  getComposedTargetValues,
  getEffectiveStartValues,
  getPoseEmotionExpressions,
  getPoseNeutralBaseline,
} from '../engine/emotionEngine';
import { ExpressionTargetView, useExpressionImage } from './ExpressionTargetView';

export interface ExpressionMeshEditorProps {
  pose: BasePose;
  assets: LoadedPoseAssets | null;
  onUpdatePose: (updater: (prev: BasePose) => BasePose, recordHistory?: boolean) => void;
  onNotify: (msg: string) => void;
  expressionRequest?: { expressionId: string; nonce: number };
}

type FilterGroup = 'all' | 'brows' | 'eyelids' | 'gaze' | 'mouth';
type EditorTool = 'point' | 'region' | 'pan';

type ControlPointRef =
  | { kind: 'element'; elementId: string; pointId: string; group: EmotionElementGroup; label: string }
  | { kind: 'eye'; side: 'right' | 'left'; pointId: string; group: 'eyelids'; label: string }
  | { kind: 'iris'; side: 'right' | 'left'; group: 'gaze'; label: string }
  | { kind: 'mouth'; pointId: string; group: 'mouth'; label: string };

interface DraggableEntry {
  ref: ControlPointRef;
  key: string;
  pos: Vec2;
  basePos: Vec2;
  modified: boolean;
}

const FILTER_OPTIONS: { id: FilterGroup; label: string }[] = [
  { id: 'all', label: 'Alle' },
  { id: 'brows', label: 'Øyebryn' },
  { id: 'eyelids', label: 'Øyelokk & vipper' },
  { id: 'gaze', label: 'Iris' },
  { id: 'mouth', label: 'Munn' },
];

const MOUTH_MIRROR_PAIRS: Record<string, string> = {
  m_tl: 'm_tr',
  m_tr: 'm_tl',
  m_cl: 'm_cr',
  m_cr: 'm_cl',
  m_bl: 'm_br',
  m_br: 'm_bl',
};

const MOUTH_OUTER_LOOP_IDS = ['m_cl', 'm_tl', 'm_tc', 'm_tr', 'm_cr', 'm_br', 'm_bc', 'm_bl'];
const MOUTH_CENTER_LINE_IDS = ['m_cl', 'm_cc', 'm_cr'];

const GROUP_COLORS: Record<EmotionElementGroup, string> = {
  brows: '#38BDF8',
  eyelids: '#E59A3C',
  gaze: '#A78BFA',
  mouth: '#FB7185',
  cheeks: '#34D399',
};

function pointRefKey(ref: ControlPointRef): string {
  if (ref.kind === 'element') return `el:${ref.elementId}:${ref.pointId}`;
  if (ref.kind === 'eye') return `eye:${ref.side}:${ref.pointId}`;
  if (ref.kind === 'iris') return `iris:${ref.side}`;
  return `mouth:${ref.pointId}`;
}

function cloneOffsets(offsets?: ExpressionMeshOffsets): ExpressionMeshOffsets {
  const out: ExpressionMeshOffsets = {};
  if (offsets?.elements) {
    out.elements = {};
    for (const [elId, map] of Object.entries(offsets.elements)) {
      const inner: Record<string, Vec2> = {};
      for (const [ptId, v] of Object.entries(map)) {
        inner[ptId] = { x: v.x, y: v.y };
      }
      out.elements[elId] = inner;
    }
  }
  if (offsets?.eyes) {
    out.eyes = {};
    if (offsets.eyes.right) {
      out.eyes.right = {};
      for (const [ptId, v] of Object.entries(offsets.eyes.right)) {
        out.eyes.right[ptId] = { x: v.x, y: v.y };
      }
    }
    if (offsets.eyes.left) {
      out.eyes.left = {};
      for (const [ptId, v] of Object.entries(offsets.eyes.left)) {
        out.eyes.left[ptId] = { x: v.x, y: v.y };
      }
    }
  }
  if (offsets?.iris) {
    out.iris = {};
    if (offsets.iris.right) out.iris.right = { x: offsets.iris.right.x, y: offsets.iris.right.y };
    if (offsets.iris.left) out.iris.left = { x: offsets.iris.left.x, y: offsets.iris.left.y };
  }
  if (offsets?.mouth) {
    out.mouth = {};
    for (const [ptId, v] of Object.entries(offsets.mouth)) {
      out.mouth[ptId] = { x: v.x, y: v.y };
    }
  }
  return out;
}

function isNonZeroVec(v?: Vec2): boolean {
  return Boolean(v && (Math.abs(v.x) >= 1e-5 || Math.abs(v.y) >= 1e-5));
}

function pruneOffsets(offsets?: ExpressionMeshOffsets): ExpressionMeshOffsets | undefined {
  if (!offsets) return undefined;
  const out: ExpressionMeshOffsets = {};
  let hasAny = false;

  if (offsets.elements) {
    const els: Record<string, Record<string, Vec2>> = {};
    for (const [elId, map] of Object.entries(offsets.elements)) {
      const inner: Record<string, Vec2> = {};
      for (const [ptId, v] of Object.entries(map)) {
        if (isNonZeroVec(v)) {
          inner[ptId] = { x: Number(v.x.toFixed(6)), y: Number(v.y.toFixed(6)) };
        }
      }
      if (Object.keys(inner).length > 0) {
        els[elId] = inner;
        hasAny = true;
      }
    }
    if (Object.keys(els).length > 0) out.elements = els;
  }

  if (offsets.eyes) {
    const eyes: { right?: Record<string, Vec2>; left?: Record<string, Vec2> } = {};
    for (const side of ['right', 'left'] as const) {
      const map = offsets.eyes[side];
      if (!map) continue;
      const inner: Record<string, Vec2> = {};
      for (const [ptId, v] of Object.entries(map)) {
        if (isNonZeroVec(v)) {
          inner[ptId] = { x: Number(v.x.toFixed(6)), y: Number(v.y.toFixed(6)) };
        }
      }
      if (Object.keys(inner).length > 0) {
        eyes[side] = inner;
        hasAny = true;
      }
    }
    if (eyes.right || eyes.left) out.eyes = eyes;
  }

  if (offsets.iris) {
    const iris: { right?: Vec2; left?: Vec2 } = {};
    if (isNonZeroVec(offsets.iris.right)) {
      iris.right = {
        x: Number(offsets.iris.right!.x.toFixed(6)),
        y: Number(offsets.iris.right!.y.toFixed(6)),
      };
      hasAny = true;
    }
    if (isNonZeroVec(offsets.iris.left)) {
      iris.left = {
        x: Number(offsets.iris.left!.x.toFixed(6)),
        y: Number(offsets.iris.left!.y.toFixed(6)),
      };
      hasAny = true;
    }
    if (iris.right || iris.left) out.iris = iris;
  }

  if (offsets.mouth) {
    const mouth: Record<string, Vec2> = {};
    for (const [ptId, v] of Object.entries(offsets.mouth)) {
      if (isNonZeroVec(v)) {
        mouth[ptId] = { x: Number(v.x.toFixed(6)), y: Number(v.y.toFixed(6)) };
      }
    }
    if (Object.keys(mouth).length > 0) {
      out.mouth = mouth;
      hasAny = true;
    }
  }

  return hasAny ? out : undefined;
}

function getOffsetForRef(offsets: ExpressionMeshOffsets | undefined, ref: ControlPointRef): Vec2 {
  if (!offsets) return { x: 0, y: 0 };
  if (ref.kind === 'element') {
    return offsets.elements?.[ref.elementId]?.[ref.pointId] ?? { x: 0, y: 0 };
  }
  if (ref.kind === 'eye') {
    return offsets.eyes?.[ref.side]?.[ref.pointId] ?? { x: 0, y: 0 };
  }
  if (ref.kind === 'iris') {
    return offsets.iris?.[ref.side] ?? { x: 0, y: 0 };
  }
  return offsets.mouth?.[ref.pointId] ?? { x: 0, y: 0 };
}

function setOffsetOnClone(target: ExpressionMeshOffsets, ref: ControlPointRef, delta: Vec2): void {
  if (ref.kind === 'element') {
    if (!target.elements) target.elements = {};
    if (!target.elements[ref.elementId]) target.elements[ref.elementId] = {};
    target.elements[ref.elementId][ref.pointId] = { x: delta.x, y: delta.y };
  } else if (ref.kind === 'eye') {
    if (!target.eyes) target.eyes = {};
    if (!target.eyes[ref.side]) target.eyes[ref.side] = {};
    target.eyes[ref.side]![ref.pointId] = { x: delta.x, y: delta.y };
  } else if (ref.kind === 'iris') {
    if (!target.iris) target.iris = {};
    target.iris[ref.side] = { x: delta.x, y: delta.y };
  } else {
    if (!target.mouth) target.mouth = {};
    target.mouth[ref.pointId] = { x: delta.x, y: delta.y };
  }
}

function countModifiedPoints(offsets?: ExpressionMeshOffsets): number {
  if (!offsets) return 0;
  let count = 0;
  if (offsets.elements) {
    for (const map of Object.values(offsets.elements)) {
      for (const v of Object.values(map)) {
        if (isNonZeroVec(v)) count++;
      }
    }
  }
  if (offsets.eyes?.right) {
    for (const v of Object.values(offsets.eyes.right)) {
      if (isNonZeroVec(v)) count++;
    }
  }
  if (offsets.eyes?.left) {
    for (const v of Object.values(offsets.eyes.left)) {
      if (isNonZeroVec(v)) count++;
    }
  }
  if (isNonZeroVec(offsets.iris?.right)) count++;
  if (isNonZeroVec(offsets.iris?.left)) count++;
  if (offsets.mouth) {
    for (const v of Object.values(offsets.mouth)) {
      if (isNonZeroVec(v)) count++;
    }
  }
  return count;
}

function matchesFilter(group: EmotionElementGroup, filter: FilterGroup): boolean {
  if (filter === 'all') return true;
  return group === filter;
}

function findMirroredRef(
  ref: ControlPointRef,
  pose: BasePose,
  basePoints: RigPointSnapshot
): ControlPointRef | null {
  const axisX = pose.symmetryAxisX;

  if (ref.kind === 'iris') {
    const otherSide: 'right' | 'left' = ref.side === 'right' ? 'left' : 'right';
    return {
      kind: 'iris',
      side: otherSide,
      group: 'gaze',
      label: otherSide === 'right' ? 'Iris venstre (bilde)' : 'Iris høyre (bilde)',
    };
  }

  if (ref.kind === 'mouth') {
    const partnerId = MOUTH_MIRROR_PAIRS[ref.pointId];
    if (!partnerId) return null;
    const pt = pose.rig.mouth.points.find((p) => p.id === partnerId);
    if (!pt) return null;
    return { kind: 'mouth', pointId: partnerId, group: 'mouth', label: pt.label };
  }

  if (ref.kind === 'eye') {
    const otherSide: 'right' | 'left' = ref.side === 'right' ? 'left' : 'right';
    const srcSet = pose.rig[ref.side === 'right' ? 'rightEye' : 'leftEye'].blink;
    const dstSet = pose.rig[otherSide === 'right' ? 'rightEye' : 'leftEye'].blink;

    const findReversed = (srcIds: string[], dstIds: string[]): string | null => {
      const idx = srcIds.indexOf(ref.pointId);
      if (idx < 0) return null;
      const mirrorIdx = dstIds.length - 1 - idx;
      return dstIds[mirrorIdx] ?? null;
    };

    let partnerId =
      findReversed(srcSet.upperLidIds, dstSet.upperLidIds) ??
      findReversed(srcSet.creaseIds, dstSet.creaseIds) ??
      findReversed(srcSet.lowerLidIds, dstSet.lowerLidIds);

    if (!partnerId) {
      const srcPos = basePoints.eyes[ref.side][ref.pointId];
      if (srcPos) {
        const targetX = 2 * axisX - srcPos.x;
        let bestDist = Infinity;
        for (const [id, p] of Object.entries(basePoints.eyes[otherSide])) {
          const d = Math.hypot(p.x - targetX, p.y - srcPos.y);
          if (d < bestDist) {
            bestDist = d;
            partnerId = id;
          }
        }
      }
    }
    if (!partnerId) return null;
    const pt = dstSet.points.find((p) => p.id === partnerId);
    return {
      kind: 'eye',
      side: otherSide,
      pointId: partnerId,
      group: 'eyelids',
      label: pt?.label ?? partnerId,
    };
  }

  // SceneElement mirroring
  const elements = pose.rig.elements ?? [];
  const srcEl = elements.find((e) => e.id === ref.elementId);
  if (!srcEl) return null;
  const srcMap = basePoints.elements[srcEl.id];
  const srcPos = srcMap?.[ref.pointId];
  if (!srcPos) return null;

  const swapIdCandidates = [
    srcEl.id.replace(/_r$/, '_l'),
    srcEl.id.replace(/_l$/, '_r'),
    srcEl.id.replace(/_right$/, '_left'),
    srcEl.id.replace(/_left$/, '_right'),
    srcEl.id.replace(/Right$/, 'Left'),
    srcEl.id.replace(/Left$/, 'Right'),
  ].filter((id) => id !== srcEl.id);

  let partnerEl: SceneElement | undefined = elements.find((e) =>
    swapIdCandidates.includes(e.id)
  );

  if (!partnerEl && (srcEl.driver.type === 'browRight' || srcEl.driver.type === 'browLeft')) {
    const wanted = srcEl.driver.type === 'browRight' ? 'browLeft' : 'browRight';
    partnerEl = elements.find(
      (e) =>
        e.id !== srcEl.id &&
        e.driver.type === wanted &&
        e.textureSource === srcEl.textureSource
    );
  }

  if (!partnerEl && srcEl.parentBinding) {
    const swapTarget: Record<string, string> = {
      eyelidRight: 'eyelidLeft',
      eyelidLeft: 'eyelidRight',
      irisRight: 'irisLeft',
      irisLeft: 'irisRight',
    };
    const wantedTarget = swapTarget[srcEl.parentBinding.target];
    if (wantedTarget) {
      partnerEl = elements.find(
        (e) =>
          e.id !== srcEl.id &&
          e.parentBinding?.target === wantedTarget &&
          e.textureSource === srcEl.textureSource
      );
    }
  }

  if (!partnerEl) {
    const srcPts = Object.values(srcMap);
    if (srcPts.length > 0) {
      const srcCx = srcPts.reduce((s, p) => s + p.x, 0) / srcPts.length;
      const srcCy = srcPts.reduce((s, p) => s + p.y, 0) / srcPts.length;
      const mirrorCx = 2 * axisX - srcCx;
      const srcGroup = getElementGroup(srcEl);
      let bestDist = 0.14;
      for (const cand of elements) {
        if (cand.id === srcEl.id || getElementGroup(cand) !== srcGroup) continue;
        const candPts = Object.values(basePoints.elements[cand.id] ?? {});
        if (candPts.length === 0) continue;
        const cx = candPts.reduce((s, p) => s + p.x, 0) / candPts.length;
        const cy = candPts.reduce((s, p) => s + p.y, 0) / candPts.length;
        const dist = Math.hypot(cx - mirrorCx, cy - srcCy);
        if (dist < bestDist) {
          bestDist = dist;
          partnerEl = cand;
        }
      }
    }
  }

  if (!partnerEl) return null;
  const partnerMap = basePoints.elements[partnerEl.id];
  if (!partnerMap) return null;

  const targetX = 2 * axisX - srcPos.x;
  let bestPtId: string | null = null;
  let bestPtDist = Infinity;
  for (const [ptId, p] of Object.entries(partnerMap)) {
    const d = Math.hypot(p.x - targetX, p.y - srcPos.y);
    if (d < bestPtDist) {
      bestPtDist = d;
      bestPtId = ptId;
    }
  }
  if (!bestPtId) return null;

  return {
    kind: 'element',
    elementId: partnerEl.id,
    pointId: bestPtId,
    group: getElementGroup(partnerEl),
    label: `${partnerEl.name} (${bestPtId})`,
  };
}

function uniformGroupWeights(weight: number): Record<EmotionElementGroup, number> {
  return {
    eyelids: weight,
    gaze: weight,
    brows: weight,
    mouth: weight,
    cheeks: weight,
  };
}

export function ExpressionMeshEditor({
  pose,
  assets,
  onUpdatePose,
  onNotify,
  expressionRequest,
}: ExpressionMeshEditorProps) {
  const expressions = useMemo(() => getPoseEmotionExpressions(pose), [pose]);
  const [selectedExprId, setSelectedExprId] = useState<string>(
    () => expressionRequest?.expressionId || expressions[0]?.id || ''
  );

  // Sync expression selection when external request arrives
  useEffect(() => {
    if (!expressionRequest?.expressionId) return;
    if (expressions.some((e) => e.id === expressionRequest.expressionId)) {
      setSelectedExprId(expressionRequest.expressionId);
      setIsPlaying(false);
      setTestProgress(1);
    }
  }, [expressionRequest?.expressionId, expressionRequest?.nonce, expressions]);

  // Keep valid selection when pose changes
  useEffect(() => {
    if (!expressions.some((e) => e.id === selectedExprId)) {
      setSelectedExprId(expressions[0]?.id ?? '');
    }
  }, [expressions, selectedExprId]);

  const selectedExpr: EmotionExpression | null = useMemo(
    () => expressions.find((e) => e.id === selectedExprId) ?? expressions[0] ?? null,
    [expressions, selectedExprId]
  );

  // Tools, filter, view state
  const [filterGroup, setFilterGroup] = useState<FilterGroup>('all');
  const [tool, setTool] = useState<EditorTool>('point');
  const [mirrorEnabled, setMirrorEnabled] = useState<boolean>(false);
  const [showSideBySide, setShowSideBySide] = useState<boolean>(true);
  const [showOverlay, setShowOverlay] = useState<boolean>(false);
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.4);
  const [showControlOverlay, setShowControlOverlay] = useState<boolean>(true);

  // Zoom / pan state (normalized coordinates)
  const [zoom, setZoom] = useState<number>(1.65);
  const [pan, setPan] = useState<Vec2>({ x: pose.symmetryAxisX || 0.5, y: 0.46 });

  // Selection & hover
  const [selectedPointKey, setSelectedPointKey] = useState<string | null>(null);
  const [hoveredPointKey, setHoveredPointKey] = useState<string | null>(null);

  // Playback / test slider (default 1 = 100% Mål)
  const [testProgress, setTestProgress] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackState, setPlaybackState] = useState<{
    values: BlendshapeValues;
    groupWeights: Record<EmotionElementGroup, number>;
  } | null>(null);

  // Local undo/redo stack for this expression editing session
  const [history, setHistory] = useState<{
    past: (ExpressionMeshOffsets | undefined)[];
    future: (ExpressionMeshOffsets | undefined)[];
  }>({ past: [], future: [] });

  useEffect(() => {
    setHistory({ past: [], future: [] });
    setSelectedPointKey(null);
    setHoveredPointKey(null);
    setIsPlaying(false);
    setPlaybackState(null);
    setTestProgress(1);
  }, [pose.id, selectedExpr?.id]);

  const neutralBaseline = useMemo(() => getPoseNeutralBaseline(pose), [pose]);

  const startValues = useMemo(
    () => (selectedExpr ? getEffectiveStartValues(selectedExpr, neutralBaseline) : neutralBaseline),
    [selectedExpr, neutralBaseline]
  );

  const targetValues = useMemo(
    () => (selectedExpr ? getComposedTargetValues(selectedExpr, neutralBaseline) : neutralBaseline),
    [selectedExpr, neutralBaseline]
  );

  // Active values + overlay for rendering (either live playback or manual testProgress slider)
  const { activeValues, activeOverlay } = useMemo<{
    activeValues: BlendshapeValues;
    activeOverlay: ExpressionRenderOverlay | undefined;
  }>(() => {
    if (!selectedExpr) {
      return { activeValues: neutralBaseline, activeOverlay: undefined };
    }
    if (isPlaying && playbackState) {
      return {
        activeValues: playbackState.values,
        activeOverlay: selectedExpr.meshOffsets
          ? { meshOffsets: selectedExpr.meshOffsets, groupWeights: playbackState.groupWeights }
          : undefined,
      };
    }
    const vals: BlendshapeValues = { ...startValues };
    for (const grp of EMOTION_ELEMENT_GROUPS) {
      if (!selectedExpr.enabledGroups[grp.id]) continue;
      for (const k of grp.keys) {
        vals[k] = lerp(startValues[k] ?? 0, targetValues[k] ?? 0, testProgress);
      }
    }
    return {
      activeValues: vals,
      activeOverlay: getExpressionTargetOverlay(selectedExpr, testProgress),
    };
  }, [selectedExpr, neutralBaseline, isPlaying, playbackState, startValues, targetValues, testProgress]);

  // Playback animation loop (Start -> Mål with per-group timing)
  useEffect(() => {
    if (!isPlaying || !selectedExpr) {
      setPlaybackState(null);
      return;
    }
    let rafId = 0;
    const startedAt = performance.now();

    const step = (now: number) => {
      const elapsed = now - startedAt;
      const evalRes = evaluateEmotionPlayback(selectedExpr, neutralBaseline, elapsed);
      const weights =
        (evalRes as { groupWeights?: Record<EmotionElementGroup, number> }).groupWeights ??
        uniformGroupWeights(evalRes.weight);
      setPlaybackState({ values: evalRes.values, groupWeights: weights });
      setTestProgress(evalRes.weight);

      if (evalRes.done) {
        setIsPlaying(false);
        setPlaybackState(null);
        setTestProgress(evalRes.weight);
        return;
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, selectedExpr, neutralBaseline]);

  // Rig point snapshots:
  // - targetBasePoints: evaluated at Mål (100%) WITHOUT meshOffsets (for delta computation)
  // - displayPoints: evaluated at activeValues WITH activeOverlay (for drawing handles & contours)
  const targetBasePoints = useMemo<RigPointSnapshot>(
    () => evaluateRigPoints(pose, targetValues, undefined),
    [pose, targetValues]
  );

  const displayPoints = useMemo<RigPointSnapshot>(
    () => evaluateRigPoints(pose, activeValues, activeOverlay),
    [pose, activeValues, activeOverlay]
  );

  // Live inversion count at Mål
  const inversionCount = useMemo(() => {
    if (!selectedExpr?.meshOffsets) return 0;
    return countExpressionOffsetInversions(pose, targetValues, selectedExpr.meshOffsets);
  }, [pose, targetValues, selectedExpr?.meshOffsets]);

  const modifiedPointCount = useMemo(
    () => countModifiedPoints(selectedExpr?.meshOffsets),
    [selectedExpr?.meshOffsets]
  );

  // Load target image for Overlegg mode
  const targetImageUrl = useExpressionImage(selectedExpr?.targetImage?.imageId);
  const [overlayImgEl, setOverlayImgEl] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!targetImageUrl) {
      setOverlayImgEl(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!cancelled) setOverlayImgEl(img);
    };
    img.onerror = () => {
      if (!cancelled) setOverlayImgEl(null);
    };
    img.src = targetImageUrl;
    return () => {
      cancelled = true;
    };
  }, [targetImageUrl]);

  // Write offsets to selected expression ONLY (never touches pose.rig)
  const writeExpressionOffsets = useCallback(
    (nextOffsets: ExpressionMeshOffsets | undefined, recordHistory: boolean) => {
      if (!selectedExpr) return;
      const pruned = pruneOffsets(nextOffsets);
      onUpdatePose((prev) => {
        const list = getPoseEmotionExpressions(prev);
        const updated = list.map((e) =>
          e.id === selectedExpr.id ? { ...e, meshOffsets: pruned } : e
        );
        return { ...prev, emotionExpressions: updated };
      }, recordHistory);
    },
    [onUpdatePose, selectedExpr]
  );

  const commitOffsetsWithUndo = useCallback(
    (nextOffsets: ExpressionMeshOffsets | undefined) => {
      if (!selectedExpr) return;
      const prevSnapshot = selectedExpr.meshOffsets
        ? cloneOffsets(selectedExpr.meshOffsets)
        : undefined;
      setHistory((h) => ({
        past: [...h.past.slice(-49), prevSnapshot],
        future: [],
      }));
      writeExpressionOffsets(nextOffsets, true);
    },
    [selectedExpr, writeExpressionOffsets]
  );

  const handleLocalUndo = useCallback(() => {
    if (!selectedExpr || history.past.length === 0) return;
    const prev = history.past[history.past.length - 1];
    const current = selectedExpr.meshOffsets ? cloneOffsets(selectedExpr.meshOffsets) : undefined;
    setHistory((h) => ({
      past: h.past.slice(0, -1),
      future: [current, ...h.future.slice(0, 49)],
    }));
    writeExpressionOffsets(prev, true);
  }, [history.past, selectedExpr, writeExpressionOffsets]);

  const handleLocalRedo = useCallback(() => {
    if (!selectedExpr || history.future.length === 0) return;
    const next = history.future[0];
    const current = selectedExpr.meshOffsets ? cloneOffsets(selectedExpr.meshOffsets) : undefined;
    setHistory((h) => ({
      past: [...h.past.slice(-49), current],
      future: h.future.slice(1),
    }));
    writeExpressionOffsets(next, true);
  }, [history.future, selectedExpr, writeExpressionOffsets]);

  // Keyboard shortcuts for local Undo / Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() !== 'z') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        handleLocalRedo();
      } else {
        handleLocalUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleLocalUndo, handleLocalRedo]);

  // Collect visible draggable entries matching filterGroup
  const visibleEntries = useMemo<DraggableEntry[]>(() => {
    const list: DraggableEntry[] = [];
    const offsets = selectedExpr?.meshOffsets;

    // 1. Scene elements
    for (const el of pose.rig.elements ?? []) {
      if (!el.visible) continue;
      const group = getElementGroup(el);
      if (!matchesFilter(group, filterGroup)) continue;
      const dispMap = displayPoints.elements[el.id] ?? {};
      const baseMap = targetBasePoints.elements[el.id] ?? {};
      for (const pt of el.points) {
        const pos = dispMap[pt.id];
        const basePos = baseMap[pt.id];
        if (!pos || !basePos) continue;
        const ref: ControlPointRef = {
          kind: 'element',
          elementId: el.id,
          pointId: pt.id,
          group,
          label: `${el.name} · ${pt.id}`,
        };
        list.push({
          ref,
          key: pointRefKey(ref),
          pos,
          basePos,
          modified: isNonZeroVec(getOffsetForRef(offsets, ref)),
        });
      }
    }

    // 2. Eyelids (right & left)
    if (matchesFilter('eyelids', filterGroup)) {
      for (const side of ['right', 'left'] as const) {
        const eye = side === 'right' ? pose.rig.rightEye : pose.rig.leftEye;
        const dispMap = displayPoints.eyes[side] ?? {};
        const baseMap = targetBasePoints.eyes[side] ?? {};
        for (const pt of eye.blink.points) {
          const pos = dispMap[pt.id];
          const basePos = baseMap[pt.id];
          if (!pos || !basePos) continue;
          const ref: ControlPointRef = {
            kind: 'eye',
            side,
            pointId: pt.id,
            group: 'eyelids',
            label: `${side === 'right' ? 'V. øye' : 'H. øye'} · ${pt.label}`,
          };
          list.push({
            ref,
            key: pointRefKey(ref),
            pos,
            basePos,
            modified: isNonZeroVec(getOffsetForRef(offsets, ref)),
          });
        }
      }
    }

    // 3. Iris (right & left)
    if (matchesFilter('gaze', filterGroup)) {
      for (const side of ['right', 'left'] as const) {
        const pos = displayPoints.iris[side];
        const basePos = targetBasePoints.iris[side];
        if (!pos || !basePos) continue;
        const ref: ControlPointRef = {
          kind: 'iris',
          side,
          group: 'gaze',
          label: side === 'right' ? 'Iris venstre (bilde)' : 'Iris høyre (bilde)',
        };
        list.push({
          ref,
          key: pointRefKey(ref),
          pos,
          basePos,
          modified: isNonZeroVec(getOffsetForRef(offsets, ref)),
        });
      }
    }

    // 4. Mouth
    if (matchesFilter('mouth', filterGroup)) {
      for (const pt of pose.rig.mouth.points) {
        const pos = displayPoints.mouth[pt.id];
        const basePos = targetBasePoints.mouth[pt.id];
        if (!pos || !basePos) continue;
        const ref: ControlPointRef = {
          kind: 'mouth',
          pointId: pt.id,
          group: 'mouth',
          label: `Munn · ${pt.label}`,
        };
        list.push({
          ref,
          key: pointRefKey(ref),
          pos,
          basePos,
          modified: isNonZeroVec(getOffsetForRef(offsets, ref)),
        });
      }
    }

    return list;
  }, [pose, filterGroup, displayPoints, targetBasePoints, selectedExpr?.meshOffsets]);

  const selectedEntry = useMemo(
    () => visibleEntries.find((e) => e.key === selectedPointKey) ?? null,
    [visibleEntries, selectedPointKey]
  );

  // Active region entries for Region tool (drag/scale group together)
  const regionEntries = useMemo(() => {
    if (filterGroup !== 'all') return visibleEntries;
    if (selectedEntry) {
      return visibleEntries.filter((e) => e.ref.group === selectedEntry.ref.group);
    }
    return visibleEntries;
  }, [filterGroup, visibleEntries, selectedEntry]);

  // Canvas & Crop helpers
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const ensureOffscreen = useCallback((w: number, h: number) => {
    if (!offscreenRef.current) {
      offscreenRef.current = document.createElement('canvas');
    }
    if (offscreenRef.current.width !== w || offscreenRef.current.height !== h) {
      offscreenRef.current.width = w;
      offscreenRef.current.height = h;
    }
    return offscreenRef.current;
  }, []);

  const getCropRect = useCallback(
    (imgW: number, imgH: number, targetZoom: number, targetPan: Vec2) => {
      const viewW = imgW / targetZoom;
      const viewH = imgH / targetZoom;
      const sx = clamp(targetPan.x * imgW - viewW * 0.5, 0, Math.max(0, imgW - viewW));
      const sy = clamp(targetPan.y * imgH - viewH * 0.5, 0, Math.max(0, imgH - viewH));
      return { sx, sy, sw: viewW, sh: viewH };
    },
    []
  );

  const cropRect = useMemo(() => {
    const w = assets?.width ?? 1024;
    const h = assets?.height ?? 1024;
    return getCropRect(w, h, zoom, pan);
  }, [assets?.width, assets?.height, getCropRect, zoom, pan]);

  const focusOnGroup = useCallback(
    (grp: FilterGroup) => {
      const pts: Vec2[] = [];
      if (grp === 'all') {
        setZoom(1.65);
        setPan({ x: pose.symmetryAxisX || 0.5, y: 0.46 });
        return;
      }
      for (const el of pose.rig.elements ?? []) {
        if (!el.visible || getElementGroup(el) !== grp) continue;
        for (const p of Object.values(targetBasePoints.elements[el.id] ?? {})) {
          pts.push(p);
        }
      }
      if (grp === 'eyelids') {
        pts.push(...Object.values(targetBasePoints.eyes.right));
        pts.push(...Object.values(targetBasePoints.eyes.left));
      } else if (grp === 'gaze') {
        pts.push(targetBasePoints.iris.right, targetBasePoints.iris.left);
      } else if (grp === 'mouth') {
        pts.push(...Object.values(targetBasePoints.mouth));
      }
      if (pts.length === 0) {
        setZoom(1.65);
        setPan({ x: pose.symmetryAxisX || 0.5, y: 0.46 });
        return;
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const span = Math.max(maxX - minX, maxY - minY, 0.12);
      setZoom(clamp(0.56 / span, 1.4, 4.8));
      setPan({ x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 });
    },
    [pose.rig.elements, pose.symmetryAxisX, targetBasePoints]
  );

  // Render live figure + optional Overlegg target image
  useEffect(() => {
    if (!assets || !mainCanvasRef.current) return;
    const off = ensureOffscreen(assets.width, assets.height);
    const offCtx = off.getContext('2d')!;
    offCtx.clearRect(0, 0, assets.width, assets.height);

    renderAvaFrame(offCtx, pose, assets, activeValues, activeOverlay);

    // Optional target image overlay in exact image space
    if (showOverlay && overlayImgEl && overlayOpacity > 0.005) {
      const reg = selectedExpr?.targetImage?.registration ?? { scale: 1, offsetX: 0, offsetY: 0 };
      const scale = reg.scale || 1;
      const drawW = assets.width * scale;
      const drawH = assets.height * scale;
      const dx = (assets.width - drawW) * 0.5 + (reg.offsetX || 0) * assets.width;
      const dy = (assets.height - drawH) * 0.5 + (reg.offsetY || 0) * assets.height;

      offCtx.save();
      offCtx.globalAlpha = clamp(overlayOpacity, 0, 1);
      offCtx.drawImage(overlayImgEl, dx, dy, drawW, drawH);
      offCtx.restore();
    }

    const canvas = mainCanvasRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayW = canvas.clientWidth || 560;
    const displayH = canvas.clientHeight || 560;
    const side = Math.min(displayW, displayH);
    const pxSize = Math.max(320, Math.round(side * dpr));
    if (canvas.width !== pxSize || canvas.height !== pxSize) {
      canvas.width = pxSize;
      canvas.height = pxSize;
    }

    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, pxSize, pxSize);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      off,
      cropRect.sx,
      cropRect.sy,
      cropRect.sw,
      cropRect.sh,
      0,
      0,
      pxSize,
      pxSize
    );
  }, [
    assets,
    pose,
    activeValues,
    activeOverlay,
    showOverlay,
    overlayImgEl,
    overlayOpacity,
    selectedExpr?.targetImage?.registration,
    cropRect,
    ensureOffscreen,
  ]);

  // Coordinate helper: client -> normalized [0..1]
  const clientToImageNorm = useCallback(
    (clientX: number, clientY: number): Vec2 | null => {
      const canvas = mainCanvasRef.current;
      if (!canvas || !assets) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const u = (clientX - rect.left) / rect.width;
      const v = (clientY - rect.top) / rect.height;
      return {
        x: clamp((cropRect.sx + u * cropRect.sw) / assets.width, 0.01, 0.99),
        y: clamp((cropRect.sy + v * cropRect.sh) / assets.height, 0.01, 0.99),
      };
    },
    [assets, cropRect]
  );

  // Pointer drag state
  const dragRef = useRef<{
    kind: 'none' | 'point' | 'region' | 'pan';
    entry?: DraggableEntry;
    regionSnapshot?: DraggableEntry[];
    startNorm?: Vec2;
    startClientX: number;
    startClientY: number;
    startPan: Vec2;
    startOffsets?: ExpressionMeshOffsets;
    latestOffsets?: ExpressionMeshOffsets;
    dirty: boolean;
  }>({
    kind: 'none',
    startClientX: 0,
    startClientY: 0,
    startPan: { x: 0.5, y: 0.5 },
    dirty: false,
  });

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!assets || !selectedExpr) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    // Middle click or Pan tool -> pan
    if (e.button === 1 || tool === 'pan') {
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPan: { ...pan },
        dirty: false,
      };
      return;
    }

    const norm = clientToImageNorm(e.clientX, e.clientY);
    if (!norm) return;

    if (tool === 'region') {
      if (isPlaying || testProgress < 0.99) {
        setIsPlaying(false);
        setTestProgress(1);
      }
      dragRef.current = {
        kind: 'region',
        regionSnapshot: regionEntries,
        startNorm: norm,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPan: { ...pan },
        startOffsets: cloneOffsets(selectedExpr.meshOffsets),
        latestOffsets: cloneOffsets(selectedExpr.meshOffsets),
        dirty: false,
      };
      return;
    }

    // Point tool: hit-test nearest visible control point
    const hitRadiusNorm = (14 / Math.max(300, mainCanvasRef.current?.clientWidth || 500)) / zoom;
    let best: DraggableEntry | null = null;
    let bestDist = hitRadiusNorm;
    for (const entry of visibleEntries) {
      const d = Math.hypot(entry.pos.x - norm.x, entry.pos.y - norm.y);
      if (d < bestDist) {
        bestDist = d;
        best = entry;
      }
    }

    if (best) {
      if (isPlaying || testProgress < 0.99) {
        setIsPlaying(false);
        setTestProgress(1);
      }
      setSelectedPointKey(best.key);
      dragRef.current = {
        kind: 'point',
        entry: best,
        startNorm: norm,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPan: { ...pan },
        startOffsets: cloneOffsets(selectedExpr.meshOffsets),
        latestOffsets: cloneOffsets(selectedExpr.meshOffsets),
        dirty: false,
      };
    } else {
      setSelectedPointKey(null);
      // Allow dragging empty space to pan smoothly
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPan: { ...pan },
        dirty: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!assets) return;

    if (drag.kind === 'none') {
      if (tool === 'point') {
        const norm = clientToImageNorm(e.clientX, e.clientY);
        if (!norm) return;
        const hitRadiusNorm = (14 / Math.max(300, mainCanvasRef.current?.clientWidth || 500)) / zoom;
        let bestKey: string | null = null;
        let bestDist = hitRadiusNorm;
        for (const entry of visibleEntries) {
          const d = Math.hypot(entry.pos.x - norm.x, entry.pos.y - norm.y);
          if (d < bestDist) {
            bestDist = d;
            bestKey = entry.key;
          }
        }
        setHoveredPointKey(bestKey);
      }
      return;
    }

    if (drag.kind === 'pan') {
      const rect = mainCanvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const dxNorm = ((e.clientX - drag.startClientX) / rect.width) / zoom;
      const dyNorm = ((e.clientY - drag.startClientY) / rect.height) / zoom;
      setPan({
        x: clamp(drag.startPan.x - dxNorm, 0.05, 0.95),
        y: clamp(drag.startPan.y - dyNorm, 0.05, 0.95),
      });
      return;
    }

    const norm = clientToImageNorm(e.clientX, e.clientY);
    if (!norm || !drag.startOffsets) return;

    if (drag.kind === 'point' && drag.entry) {
      const next = cloneOffsets(drag.startOffsets);
      const delta: Vec2 = {
        x: norm.x - drag.entry.basePos.x,
        y: norm.y - drag.entry.basePos.y,
      };
      setOffsetOnClone(next, drag.entry.ref, delta);

      if (mirrorEnabled) {
        const partner = findMirroredRef(drag.entry.ref, pose, targetBasePoints);
        if (partner) {
          setOffsetOnClone(next, partner, { x: -delta.x, y: delta.y });
        }
      }

      drag.latestOffsets = next;
      drag.dirty = true;
      writeExpressionOffsets(next, false);
      return;
    }

    if (drag.kind === 'region' && drag.startNorm && drag.regionSnapshot) {
      const dx = norm.x - drag.startNorm.x;
      const dy = norm.y - drag.startNorm.y;
      const next = cloneOffsets(drag.startOffsets);
      for (const entry of drag.regionSnapshot) {
        const cur = getOffsetForRef(drag.startOffsets, entry.ref);
        setOffsetOnClone(next, entry.ref, { x: cur.x + dx, y: cur.y + dy });
      }
      drag.latestOffsets = next;
      drag.dirty = true;
      writeExpressionOffsets(next, false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const drag = dragRef.current;
    if ((drag.kind === 'point' || drag.kind === 'region') && drag.dirty && drag.latestOffsets) {
      setHistory((h) => ({
        past: [...h.past.slice(-49), pruneOffsets(drag.startOffsets)],
        future: [],
      }));
      writeExpressionOffsets(drag.latestOffsets, true);
    }
    dragRef.current.kind = 'none';
    dragRef.current.dirty = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    setZoom((z) => clamp(z * factor, 1, 7));
  };

  // Region scale action
  const handleScaleRegion = (sx: number, sy: number) => {
    if (!selectedExpr || regionEntries.length === 0) return;
    if (isPlaying || testProgress < 0.99) {
      setIsPlaying(false);
      setTestProgress(1);
    }
    const cx = regionEntries.reduce((s, e) => s + e.pos.x, 0) / regionEntries.length;
    const cy = regionEntries.reduce((s, e) => s + e.pos.y, 0) / regionEntries.length;
    const next = cloneOffsets(selectedExpr.meshOffsets);
    for (const entry of regionEntries) {
      const targetPos: Vec2 = {
        x: clamp(cx + (entry.pos.x - cx) * sx, 0.01, 0.99),
        y: clamp(cy + (entry.pos.y - cy) * sy, 0.01, 0.99),
      };
      setOffsetOnClone(next, entry.ref, {
        x: targetPos.x - entry.basePos.x,
        y: targetPos.y - entry.basePos.y,
      });
    }
    commitOffsetsWithUndo(next);
  };

  // Reset actions
  const handleResetPoint = () => {
    if (!selectedExpr || !selectedEntry) return;
    const next = cloneOffsets(selectedExpr.meshOffsets);
    setOffsetOnClone(next, selectedEntry.ref, { x: 0, y: 0 });
    if (mirrorEnabled) {
      const partner = findMirroredRef(selectedEntry.ref, pose, targetBasePoints);
      if (partner) setOffsetOnClone(next, partner, { x: 0, y: 0 });
    }
    commitOffsetsWithUndo(next);
    onNotify(`Nullstilte punkt «${selectedEntry.ref.label}».`);
  };

  const handleResetGroup = () => {
    if (!selectedExpr) return;
    if (filterGroup === 'all') {
      handleResetAll();
      return;
    }
    const next = cloneOffsets(selectedExpr.meshOffsets);
    for (const entry of visibleEntries) {
      setOffsetOnClone(next, entry.ref, { x: 0, y: 0 });
    }
    commitOffsetsWithUndo(next);
    const label = FILTER_OPTIONS.find((f) => f.id === filterGroup)?.label ?? filterGroup;
    onNotify(`Nullstilte forskyvninger for gruppen «${label}».`);
  };

  const handleResetAll = () => {
    if (!selectedExpr || !selectedExpr.meshOffsets) return;
    commitOffsetsWithUndo(undefined);
    onNotify(`Nullstilte alle ArtMesh-forskyvninger for «${selectedExpr.name}».`);
  };

  // Helper to update selected expression via ExpressionTargetView
  const handleUpdateExpressionPatch = useCallback(
    (patch: Partial<EmotionExpression>) => {
      if (!selectedExpr) return;
      onUpdatePose((prev) => ({
        ...prev,
        emotionExpressions: getPoseEmotionExpressions(prev).map((e) =>
          e.id === selectedExpr.id ? { ...e, ...patch } : e
        ),
      }), true);
    },
    [onUpdatePose, selectedExpr]
  );

  // SVG stroke width scaled inversely by zoom so lines stay crisp
  const invZoom = 1 / Math.max(1, zoom);
  const w = assets?.width ?? 1024;
  const h = assets?.height ?? 1024;
  const baseStroke = (w / 620) * invZoom;
  const pointRadius = (w / 145) * invZoom;

  if (!selectedExpr) {
    return (
      <div className="flex-1 flex items-center justify-center text-[13px] text-[#8E97A8]">
        Ingen uttrykk funnet for denne posen.
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0B0D11] overflow-hidden">
      {/* Expression Mesh Toolbar */}
      <div className="shrink-0 border-b border-white/[0.08] bg-[#12151C] px-4 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Expression picker */}
          <div className="flex items-center gap-2">
            <label htmlFor="expr-mesh-picker" className="text-[11.5px] font-medium text-[#8E97A8] whitespace-nowrap">
              Uttrykk:
            </label>
            <select
              id="expr-mesh-picker"
              value={selectedExpr.id}
              onChange={(e) => {
                setSelectedExprId(e.target.value);
                setIsPlaying(false);
                setTestProgress(1);
              }}
              className="bg-[#0B0D11] border border-white/[0.1] rounded-md px-2.5 py-1 text-[12px] font-medium text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
            >
              {expressions.map((expr) => {
                const modCount = countModifiedPoints(expr.meshOffsets);
                return (
                  <option key={expr.id} value={expr.id}>
                    {expr.name}
                    {modCount > 0 ? ` (${modCount} pkt)` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Group filter */}
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilterGroup(opt.id)}
                className={`px-2 py-1 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                  filterGroup === opt.id
                    ? 'bg-[#191D26] text-[#F1F4F8]'
                    : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Tools: Punkt, Region, Panorer */}
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
            <button
              type="button"
              onClick={() => setTool('point')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                tool === 'point'
                  ? 'bg-[#E59A3C] text-[#0B0D11]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <MousePointer2 className="w-3.5 h-3.5" aria-hidden="true" />
              Punkt
            </button>
            <button
              type="button"
              onClick={() => setTool('region')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                tool === 'region'
                  ? 'bg-[#E59A3C] text-[#0B0D11]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <Move className="w-3.5 h-3.5" aria-hidden="true" />
              Region
            </button>
            <button
              type="button"
              onClick={() => setTool('pan')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                tool === 'pan'
                  ? 'bg-[#E59A3C] text-[#0B0D11]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <Hand className="w-3.5 h-3.5" aria-hidden="true" />
              Panorer
            </button>
          </div>

          {/* Mirror toggle (off by default) */}
          <button
            type="button"
            onClick={() => setMirrorEnabled((m) => !m)}
            title="Speil punktforskyvninger over symmetriaksen (av som standard)"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium rounded-md border transition-colors whitespace-nowrap ${
              mirrorEnabled
                ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/50'
                : 'bg-[#191D26] text-[#8E97A8] border-white/[0.08] hover:text-[#F1F4F8]'
            }`}
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" aria-hidden="true" />
            Speil {mirrorEnabled ? 'på' : 'av'}
          </button>
        </div>

        {/* Right toolbar: Overlegg, Side ved side, Undo/Redo, Reset */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowControlOverlay((v) => !v)}
            title="Vis/skjul kontrollpunkter og konturer"
            className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11.5px] font-medium rounded-md border transition-colors whitespace-nowrap ${
              showControlOverlay
                ? 'bg-[#191D26] text-[#F1F4F8] border-white/[0.12]'
                : 'bg-[#0B0D11] text-[#8E97A8] border-white/[0.08]'
            }`}
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            Punkter
          </button>

          <button
            type="button"
            onClick={() => setShowOverlay((v) => !v)}
            disabled={!targetImageUrl}
            title={
              targetImageUrl
                ? 'Legg målbildet halvgjennomsiktig oppå figuren'
                : 'Last opp et målbilde først for å bruke Overlegg'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium rounded-md border transition-colors whitespace-nowrap disabled:opacity-40 ${
              showOverlay && targetImageUrl
                ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/50'
                : 'bg-[#191D26] text-[#F1F4F8] border-white/[0.08] hover:bg-[#212633]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            Overlegg
          </button>

          {showOverlay && targetImageUrl && (
            <div className="flex items-center gap-1.5 bg-[#0B0D11] border border-white/[0.08] rounded-md px-2 py-1">
              <input
                type="range"
                min={0.05}
                max={0.9}
                step={0.05}
                value={overlayOpacity}
                onChange={(e) => setOverlayOpacity(parseFloat(e.target.value))}
                className="studio-slider w-16"
                aria-label="Opasitet for overlegg"
              />
              <span className="text-[11px] font-mono tabular-nums text-[#8E97A8] w-8 text-right">
                {Math.round(overlayOpacity * 100)}%
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowSideBySide((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium rounded-md border transition-colors whitespace-nowrap ${
              showSideBySide
                ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/50'
                : 'bg-[#191D26] text-[#F1F4F8] border-white/[0.08] hover:bg-[#212633]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
            Målbilde
          </button>

          {/* Undo / Redo */}
          <div className="flex items-center gap-0.5 pl-1.5 border-l border-white/[0.08]">
            <button
              type="button"
              onClick={handleLocalUndo}
              disabled={history.past.length === 0}
              title="Angre (Ctrl+Z)"
              aria-label="Angre"
              className="p-1.5 text-[#F1F4F8] disabled:text-[#8E97A8]/35 hover:bg-white/[0.06] rounded-md transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleLocalRedo}
              disabled={history.future.length === 0}
              title="Gjør om (Ctrl+Shift+Z)"
              aria-label="Gjør om"
              className="p-1.5 text-[#F1F4F8] disabled:text-[#8E97A8]/35 hover:bg-white/[0.06] rounded-md transition-colors"
            >
              <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Workspace: Interactive Figure Canvas (+ optional Side-by-Side Target View) + Right Inspector */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Center area: Canvas + Side-by-side Target */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 flex gap-3 p-3 overflow-hidden">
            {/* Interactive Figure Viewport */}
            <div
              ref={stageRef}
              onWheel={handleWheel}
              className="flex-1 min-w-0 min-h-0 relative bg-[#0F1218] border border-white/[0.08] rounded-lg flex flex-col overflow-hidden"
            >
              {/* Header badge */}
              <div className="shrink-0 px-3 py-1.5 border-b border-white/[0.06] bg-[#12151C]/90 flex items-center justify-between gap-2 text-[11.5px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-medium text-[#F1F4F8] truncate">
                    {pose.label} · {selectedExpr.name}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#E59A3C]/15 text-[#E59A3C] font-mono text-[10.5px] shrink-0">
                    {Math.round(testProgress * 100)} %
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {inversionCount > 0 ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30 font-medium text-[11px]">
                      <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                      {inversionCount} trekantinversjoner
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 text-[11px]">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      0 trekantinversjoner
                    </span>
                  )}
                </div>
              </div>

              {/* Canvas + SVG overlay container */}
              <div className="flex-1 min-h-0 relative flex items-center justify-center p-2 overflow-hidden">
                {!assets ? (
                  <div className="text-[13px] text-[#8E97A8]">Laster pose-ressurser …</div>
                ) : (
                  <div className="relative aspect-square max-h-full max-w-full h-full flex items-center justify-center">
                    <canvas
                      ref={mainCanvasRef}
                      className="w-full h-full rounded-md border border-white/[0.08] bg-[#0B0D11]"
                    />

                    {/* Crisp Vector SVG Overlay */}
                    <svg
                      viewBox={`${cropRect.sx} ${cropRect.sy} ${cropRect.sw} ${cropRect.sh}`}
                      onPointerDown={handlePointerDown}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerUp}
                      onPointerCancel={handlePointerUp}
                      onPointerLeave={() => setHoveredPointKey(null)}
                      className={`absolute inset-0 w-full h-full touch-none select-none ${
                        tool === 'pan'
                          ? 'cursor-grab active:cursor-grabbing'
                          : tool === 'region'
                          ? 'cursor-move'
                          : hoveredPointKey
                          ? 'cursor-pointer'
                          : 'cursor-crosshair'
                      }`}
                    >
                      {showControlOverlay && (
                        <>
                          {/* Symmetry axis guide when Mirror is enabled */}
                          {mirrorEnabled && (
                            <line
                              x1={pose.symmetryAxisX * w}
                              y1={0}
                              x2={pose.symmetryAxisX * w}
                              y2={h}
                              stroke="#E59A3C"
                              strokeOpacity={0.35}
                              strokeWidth={baseStroke * 0.9}
                              strokeDasharray={`${baseStroke * 4} ${baseStroke * 4}`}
                              pointerEvents="none"
                            />
                          )}

                          {/* 1. Scene Elements contours & Lash Booster polylines */}
                          {(pose.rig.elements ?? []).map((el) => {
                            if (!el.visible) return null;
                            const grp = getElementGroup(el);
                            if (!matchesFilter(grp, filterGroup)) return null;
                            const ptMap = displayPoints.elements[el.id];
                            if (!ptMap) return null;
                            const orderedPts = el.points
                              .map((p) => ptMap[p.id])
                              .filter((p): p is Vec2 => Boolean(p));
                            if (orderedPts.length < 2) return null;

                            const color = GROUP_COLORS[grp] ?? '#38BDF8';
                            if (isOpenVectorElement(el)) {
                              const polyStr = orderedPts
                                .map((p) => `${(p.x * w).toFixed(2)},${(p.y * h).toFixed(2)}`)
                                .join(' ');
                              return (
                                <polyline
                                  key={`el-line-${el.id}`}
                                  points={polyStr}
                                  fill="none"
                                  stroke={color}
                                  strokeWidth={baseStroke * 1.6}
                                  strokeOpacity={0.85}
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  pointerEvents="none"
                                />
                              );
                            }

                            const d = contourToSvgPath(orderedPts, w, h, true);
                            return (
                              <path
                                key={`el-path-${el.id}`}
                                d={d}
                                fill={color}
                                fillOpacity={0.07}
                                stroke={color}
                                strokeWidth={baseStroke * 1.15}
                                strokeOpacity={0.75}
                                pointerEvents="none"
                              />
                            );
                          })}

                          {/* 2. Eyelid upper/lower/crease splines */}
                          {matchesFilter('eyelids', filterGroup) &&
                            (['right', 'left'] as const).map((side) => {
                              const eye = side === 'right' ? pose.rig.rightEye : pose.rig.leftEye;
                              const ptMap = displayPoints.eyes[side];
                              if (!ptMap) return null;
                              const toPts = (ids: string[]) =>
                                ids.map((id) => ptMap[id]).filter((p): p is Vec2 => Boolean(p));
                              const upperPts = toPts(eye.blink.upperLidIds);
                              const creasePts = toPts(eye.blink.creaseIds);
                              const lowerPts = toPts(eye.blink.lowerLidIds);
                              return (
                                <g key={`eye-splines-${side}`} pointerEvents="none">
                                  {creasePts.length >= 2 && (
                                    <path
                                      d={contourToSvgPath(creasePts, w, h, false)}
                                      fill="none"
                                      stroke="#F59E0B"
                                      strokeWidth={baseStroke * 1.0}
                                      strokeOpacity={0.55}
                                      strokeDasharray={`${baseStroke * 3} ${baseStroke * 2.5}`}
                                    />
                                  )}
                                  {upperPts.length >= 2 && (
                                    <path
                                      d={contourToSvgPath(upperPts, w, h, false)}
                                      fill="none"
                                      stroke="#E59A3C"
                                      strokeWidth={baseStroke * 1.4}
                                      strokeOpacity={0.9}
                                    />
                                  )}
                                  {lowerPts.length >= 2 && (
                                    <path
                                      d={contourToSvgPath(lowerPts, w, h, false)}
                                      fill="none"
                                      stroke="#E59A3C"
                                      strokeWidth={baseStroke * 1.0}
                                      strokeOpacity={0.65}
                                    />
                                  )}
                                </g>
                              );
                            })}

                          {/* 3. Iris circles */}
                          {matchesFilter('gaze', filterGroup) &&
                            (['right', 'left'] as const).map((side) => {
                              const eye = side === 'right' ? pose.rig.rightEye : pose.rig.leftEye;
                              const center = displayPoints.iris[side];
                              if (!center) return null;
                              return (
                                <circle
                                  key={`iris-circle-${side}`}
                                  cx={center.x * w}
                                  cy={center.y * h}
                                  r={eye.irisRadius * w}
                                  fill="#A78BFA"
                                  fillOpacity={0.08}
                                  stroke="#A78BFA"
                                  strokeWidth={baseStroke * 1.25}
                                  strokeOpacity={0.85}
                                  pointerEvents="none"
                                />
                              );
                            })}

                          {/* 4. Mouth contour */}
                          {matchesFilter('mouth', filterGroup) && (() => {
                            const mMap = displayPoints.mouth;
                            const outerPts = MOUTH_OUTER_LOOP_IDS.map((id) => mMap[id]).filter(
                              (p): p is Vec2 => Boolean(p)
                            );
                            const midPts = MOUTH_CENTER_LINE_IDS.map((id) => mMap[id]).filter(
                              (p): p is Vec2 => Boolean(p)
                            );
                            return (
                              <g pointerEvents="none">
                                {outerPts.length >= 3 && (
                                  <path
                                    d={contourToSvgPath(outerPts, w, h, true)}
                                    fill="#FB7185"
                                    fillOpacity={0.07}
                                    stroke="#FB7185"
                                    strokeWidth={baseStroke * 1.25}
                                    strokeOpacity={0.85}
                                  />
                                )}
                                {midPts.length >= 2 && (
                                  <path
                                    d={contourToSvgPath(midPts, w, h, false)}
                                    fill="none"
                                    stroke="#FB7185"
                                    strokeWidth={baseStroke * 0.95}
                                    strokeOpacity={0.6}
                                    strokeDasharray={`${baseStroke * 2.5} ${baseStroke * 2}`}
                                  />
                                )}
                              </g>
                            );
                          })()}

                          {/* 5. Control Point Handles */}
                          {visibleEntries.map((entry) => {
                            const isSelected = entry.key === selectedPointKey;
                            const isHovered = entry.key === hoveredPointKey;
                            const color = GROUP_COLORS[entry.ref.group] ?? '#F1F4F8';
                            const r = isSelected
                              ? pointRadius * 1.35
                              : isHovered
                              ? pointRadius * 1.2
                              : pointRadius;
                            return (
                              <g key={entry.key} pointerEvents="none">
                                {entry.modified && (
                                  <line
                                    x1={entry.basePos.x * w}
                                    y1={entry.basePos.y * h}
                                    x2={entry.pos.x * w}
                                    y2={entry.pos.y * h}
                                    stroke="#E59A3C"
                                    strokeWidth={baseStroke * 0.9}
                                    strokeOpacity={0.7}
                                  />
                                )}
                                <circle
                                  cx={entry.pos.x * w}
                                  cy={entry.pos.y * h}
                                  r={r}
                                  fill={isSelected ? '#E59A3C' : entry.modified ? '#F59E0B' : '#0B0D11'}
                                  stroke={isSelected ? '#FFFFFF' : color}
                                  strokeWidth={baseStroke * (isSelected ? 1.5 : 1.15)}
                                />
                              </g>
                            );
                          })}
                        </>
                      )}
                    </svg>
                  </div>
                )}

                {/* Zoom & Focus Controls */}
                <div className="absolute bottom-3 right-3 bg-[#12151C]/95 border border-white/[0.1] rounded-md flex items-center text-[11px] shadow-lg">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => clamp(z * 0.82, 1, 7))}
                    aria-label="Zoom ut"
                    className="p-1.5 text-[#8E97A8] hover:text-[#F1F4F8] rounded"
                  >
                    <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <span className="px-1.5 font-mono tabular-nums text-[#F1F4F8]">
                    {Math.round(zoom * 100)} %
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => clamp(z * 1.22, 1, 7))}
                    aria-label="Zoom inn"
                    className="p-1.5 text-[#8E97A8] hover:text-[#F1F4F8] rounded"
                  >
                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0.5, y: 0.5 });
                    }}
                    title="Hele bildet (100 %)"
                    className="px-1.5 py-1 text-[#8E97A8] hover:text-[#F1F4F8] border-l border-white/[0.08]"
                  >
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => focusOnGroup(filterGroup)}
                    title="Fokus på valgt gruppe"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[#E59A3C] hover:text-[#EEA94F] border-l border-white/[0.08] whitespace-nowrap"
                  >
                    <Focus className="w-3 h-3" aria-hidden="true" />
                    Fokus
                  </button>
                </div>

                {/* Region transform helper bar when in Region tool */}
                {tool === 'region' && (
                  <div className="absolute top-3 left-3 bg-[#12151C]/95 border border-white/[0.1] rounded-md px-2.5 py-1.5 flex flex-wrap items-center gap-2 text-[11.5px] shadow-lg">
                    <span className="text-[#8E97A8]">Dra gruppe · Skaler:</span>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(0.96, 0.96)}
                      className="px-1.5 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      -4 %
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(1.04, 1.04)}
                      className="px-1.5 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      +4 %
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(1.04, 1)}
                      className="px-1.5 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      Bredde +
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(0.96, 1)}
                      className="px-1.5 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      Bredde -
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(1, 1.04)}
                      className="px-1.5 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      Høyde +
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(1, 0.96)}
                      className="px-1.5 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      Høyde -
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Side-by-Side Target Image View */}
            {showSideBySide && (
              <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0F1218] border border-white/[0.08] rounded-lg overflow-hidden p-2 overflow-y-auto">
                <ExpressionTargetView
                  pose={pose}
                  expression={selectedExpr}
                  onUpdateExpression={handleUpdateExpressionPatch}
                  showRegistration={true}
                  viewZoom={zoom}
                  viewPan={(() => {
                    const maxPan = Math.max(0, (zoom - 1) / (2 * Math.max(1, zoom)));
                    return {
                      x: clamp(0.5 - pan.x, -maxPan, maxPan),
                      y: clamp(0.5 - pan.y, -maxPan, maxPan),
                    };
                  })()}
                  onViewZoomChange={setZoom}
                  onViewPanChange={(nextViewPan) =>
                    setPan({
                      x: clamp(0.5 - nextViewPan.x, 0.05, 0.95),
                      y: clamp(0.5 - nextViewPan.y, 0.05, 0.95),
                    })
                  }
                  onNotify={onNotify}
                />
              </div>
            )}
          </div>

          {/* Bottom Test Strip: Spill (Start -> Mål) + 0-100% Slider */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#12151C] px-4 py-2.5 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => {
                if (isPlaying) {
                  setIsPlaying(false);
                } else {
                  setTestProgress(0);
                  setIsPlaying(true);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Stopp
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Spill (start → mål)
                </>
              )}
            </button>

            <div className="flex-1 min-w-[200px] flex items-center gap-3">
              <span className="text-[11.5px] text-[#8E97A8] whitespace-nowrap">Start 0 %</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={testProgress}
                onChange={(e) => {
                  setIsPlaying(false);
                  setTestProgress(parseFloat(e.target.value));
                }}
                className="studio-slider flex-1"
                aria-label="Test uttrykk fra start til mål"
              />
              <span className="text-[11.5px] text-[#8E97A8] whitespace-nowrap">Mål 100 %</span>
              <span className="text-[12px] font-mono tabular-nums text-[#E59A3C] w-11 text-right">
                {Math.round(testProgress * 100)} %
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setTestProgress(0);
                }}
                className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                  testProgress <= 0.01
                    ? 'bg-[#191D26] text-[#F1F4F8] border-white/[0.15]'
                    : 'bg-[#0B0D11] text-[#8E97A8] border-white/[0.08] hover:text-[#F1F4F8]'
                }`}
              >
                Start
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setTestProgress(1);
                }}
                className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                  testProgress >= 0.99
                    ? 'bg-[#E59A3C] text-[#0B0D11] border-[#E59A3C] font-medium'
                    : 'bg-[#0B0D11] text-[#8E97A8] border-white/[0.08] hover:text-[#F1F4F8]'
                }`}
              >
                Mål
              </button>
            </div>
          </div>
        </div>

        {/* Right Inspector Sidebar */}
        <aside className="w-[270px] shrink-0 border-l border-white/[0.08] bg-[#12151C] p-3.5 overflow-y-auto space-y-4">
          {/* Summary */}
          <section className="space-y-1.5">
            <h2 className="text-[12.5px] font-semibold text-[#F1F4F8]">Uttrykk: {selectedExpr.name}</h2>
            <p className="text-[11.5px] text-[#8E97A8] leading-snug">
              Justeringer lagres kun som punktforskyvninger for dette uttrykket. Grunnposisjonens rig forblir urørt.
            </p>
            <div className="pt-1 flex items-center justify-between text-[11.5px]">
              <span className="text-[#8E97A8]">Justerte punkter</span>
              <span className="font-mono tabular-nums text-[#F1F4F8]">{modifiedPointCount}</span>
            </div>
          </section>

          {/* Selected Point Details */}
          <section className="border-t border-white/[0.08] pt-3 space-y-2">
            <h3 className="text-[12px] font-semibold text-[#F1F4F8]">Valgt punkt</h3>
            {selectedEntry ? (
              <div className="space-y-2">
                <div className="text-[11.5px] text-[#F1F4F8] font-medium truncate" title={selectedEntry.ref.label}>
                  {selectedEntry.ref.label}
                </div>
                {(() => {
                  const delta = getOffsetForRef(selectedExpr.meshOffsets, selectedEntry.ref);
                  return (
                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums bg-[#0B0D11] border border-white/[0.08] rounded p-2">
                      <div>
                        <span className="text-[#8E97A8]">ΔX: </span>
                        <span className="text-[#F1F4F8]">
                          {delta.x >= 0 ? '+' : ''}
                          {(delta.x * 100).toFixed(2)} %
                        </span>
                      </div>
                      <div>
                        <span className="text-[#8E97A8]">ΔY: </span>
                        <span className="text-[#F1F4F8]">
                          {delta.y >= 0 ? '+' : ''}
                          {(delta.y * 100).toFixed(2)} %
                        </span>
                      </div>
                    </div>
                  );
                })()}
                <button
                  type="button"
                  onClick={handleResetPoint}
                  disabled={!selectedEntry.modified}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Nullstill punkt
                </button>
              </div>
            ) : (
              <p className="text-[11.5px] text-[#8E97A8]">
                Klikk og dra et kontrollpunkt i figuren for å finjustere.
              </p>
            )}
          </section>

          {/* Reset Group / All */}
          <section className="border-t border-white/[0.08] pt-3 space-y-2">
            <h3 className="text-[12px] font-semibold text-[#F1F4F8]">Nullstilling</h3>
            <button
              type="button"
              onClick={handleResetGroup}
              disabled={modifiedPointCount === 0}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Nullstill gruppe ({FILTER_OPTIONS.find((f) => f.id === filterGroup)?.label})
            </button>
            <button
              type="button"
              onClick={handleResetAll}
              disabled={modifiedPointCount === 0}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 text-red-300 border border-red-500/25 rounded-md transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Nullstill alt for uttrykket
            </button>
          </section>

          {/* Topology Status */}
          <section className="border-t border-white/[0.08] pt-3 space-y-1.5">
            <h3 className="text-[12px] font-semibold text-[#F1F4F8]">Topologisjekk</h3>
            {inversionCount > 0 ? (
              <div className="p-2.5 rounded-md bg-red-500/10 border border-red-500/30 text-[11.5px] text-red-300 space-y-1">
                <div className="font-medium flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {inversionCount} trekantinversjoner
                </div>
                <p className="text-[11px] text-red-200/80 leading-snug">
                  Et eller flere punkter krysser nabo-trekanter på vei fra start til mål. Flytt punktet litt tilbake.
                </p>
              </div>
            ) : (
              <div className="p-2.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11.5px] text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Ingen trekantinversjoner (0–100 %)
              </div>
            )}
          </section>

          {/* Legend */}
          <section className="border-t border-white/[0.08] pt-3 space-y-1.5">
            <h3 className="text-[12px] font-semibold text-[#F1F4F8]">Fargekoder</h3>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] text-[#8E97A8]">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8]" />
                Øyebryn
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#E59A3C]" />
                Øyelokk / vipper
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#A78BFA]" />
                Iris
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#FB7185]" />
                Munn
              </div>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
