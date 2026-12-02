import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Columns2,
  Eye,
  FlipHorizontal2,
  Hand,
  Lock,
  Maximize2,
  Move,
  MousePointer2,
  Pause,
  PenTool,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  Unlock,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BasePose,
  CalibrationTargetKind,
  DebugOverlayOptions,
  EyeKeyformSet,
  EyeSelection,
  EyeSide,
  KeyformPoint,
  KeyformStage,
  BlendshapeValues,
  SceneElement,
  Vec2,
} from '../types/studio';
import { LoadedPoseAssets } from '../engine/sheetSlicer';
import { renderArtMeshEditorFrame } from '../engine/avaRenderer';
import {
  clamp,
  getPointAtStage,
  insertLidPointPair,
  mirrorEyeKeyformSet,
  removeLidPointById,
  transformEyeRig,
  transformPoints,
  validateMeshTopology,
} from '../engine/mathMesh';
import {
  addElementIntermediateKeyform,
  getElementBounds,
  getSortedKeyforms,
  insertElementPointOnEdge,
  LASH_BOOSTER_MIN_Z,
  removeElementIntermediateKeyform,
  removeElementPoint,
  transformSceneElement,
  triangulateElementContour,
  validateElementTopology,
} from '../engine/elementMesh';
import { createDefaultPoseA } from '../engine/defaultProject';
import {
  createDefaultMouthShapeLibrary,
  describeShapeSource,
  getMouthShapeLibrary,
  getShapeKeyformPoints,
  MOUTH_DRIVER_LABELS,
  subscribeMouthShapeTextures,
} from '../engine/mouthShape';
import { MouthDriverKey, MouthShapeDef, MouthShapeLibrary } from '../types/studio';

/** Apply `fn` to one point set of the mouth-shape library (rest / shape mid / shape max / source). */
function editMouthLibrary(
  prev: BasePose,
  shapeId: string,
  stage: KeyformStage | 'source',
  fn: (pts: Record<string, Vec2>) => Record<string, Vec2>
): MouthShapeLibrary {
  const lib = getMouthShapeLibrary(prev);
  if (stage === 'start') return { ...lib, restPoints: fn({ ...lib.restPoints }) };
  return {
    ...lib,
    shapes: lib.shapes.map((sh) => {
      if (sh.id !== shapeId) return sh;
      if (stage === 'source') return { ...sh, texturePoints: fn({ ...sh.texturePoints }) };
      if (stage === 'target') return { ...sh, maxPoints: fn({ ...sh.maxPoints }) };
      const mid =
        sh.midPoints ??
        Object.fromEntries(
          Object.entries(sh.maxPoints).map(([id, m]) => {
            const r = lib.restPoints[id] ?? m;
            return [id, { x: (r.x + m.x) / 2, y: (r.y + m.y) / 2 }];
          })
        );
      return { ...sh, midPoints: fn({ ...mid }) };
    }),
  };
}

function transformPointRecord(pts: Record<string, Vec2>, dx: number, dy: number, sx = 1, sy = 1): Record<string, Vec2> {
  const vals = Object.values(pts);
  const cx = vals.reduce((a, v) => a + v.x, 0) / Math.max(1, vals.length);
  const cy = vals.reduce((a, v) => a + v.y, 0) / Math.max(1, vals.length);
  return Object.fromEntries(
    Object.entries(pts).map(([id, v]) => [id, { x: cx + (v.x - cx) * sx + dx, y: cy + (v.y - cy) * sy + dy }])
  );
}
import {
  applyUniversalBaselineToPose,
  createRawZeroBaseline,
  getCustomizedBaseGroups,
  getPoseNeutralBaseline,
} from '../engine/emotionEngine';
import { BlendshapeKey } from '../types/studio';
import { ElementEditor } from './ElementEditor';
import { ElementInspectorPanel } from './ElementInspectorPanel';
import { ExpressionMeshEditor } from './ExpressionMeshEditor';

interface ArtMeshEditorProps {
  pose: BasePose;
  assets: LoadedPoseAssets | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onUpdatePose: (updater: (prev: BasePose) => BasePose, recordHistory?: boolean) => void;
  onNotify: (msg: string) => void;
  expressionRequest?: { expressionId: string; nonce: number };
}

type EditorTool = 'point' | 'draw' | 'region' | 'pan';
type ViewLayout = 'single' | 'quad';

const QUALITY_STOPS = [0, 0.25, 0.5, 0.75, 1];

export function ArtMeshEditor({
  pose,
  assets,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onUpdatePose,
  onNotify,
  expressionRequest,
}: ArtMeshEditorProps) {
  const [calibrationKind, setCalibrationKind] = useState<CalibrationTargetKind>('elements');
  const [expressionMode, setExpressionMode] = useState<boolean>(false);
  const [activeEye, setActiveEye] = useState<EyeSelection>('both');
  // Side scope for the mouth (corners) and for paired scene elements (e.g. brows)
  const [mouthSide, setMouthSide] = useState<EyeSelection>('both');
  const [elementSidesLinked, setElementSidesLinked] = useState<boolean>(true);
  const [editStage, setEditStage] = useState<KeyformStage>('target');
  const [t, setT] = useState<number>(1);
  const [isPlayingPreview, setIsPlayingPreview] = useState<boolean>(false);

  // Switch to Uttrykk (mål) tab when requested externally (e.g. from Micromimicry)
  useEffect(() => {
    if (!expressionRequest?.expressionId) return;
    setExpressionMode(true);
    setIsPlayingPreview(false);
  }, [expressionRequest?.expressionId, expressionRequest?.nonce]);
  const [tool, setTool] = useState<EditorTool>('point');
  const [viewLayout, setViewLayout] = useState<ViewLayout>('single');

  // Universal Element Editor state (defaults to first practical test: viewer-left eyebrow behind red hair lock)
  const [selectedElementId, setSelectedElementId] = useState<string | null>('el_brow_r');
  const [activeKeyformId, setActiveKeyformId] = useState<string | null>('el_brow_r_target');
  const [regionScope, setRegionScope] = useState<'keyform' | 'all'>('keyform');

  // Zoom/pan state in normalized viewport space (starts zoomed cleanly onto Ava's eyebrow + red hair lock)
  const [zoom, setZoom] = useState<number>(3.6);
  const [pan, setPan] = useState<Vec2>({ x: 0.445, y: 0.368 });

  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [hoveredPointId, setHoveredPointId] = useState<string | null>(null);
  const [previewGaze, setPreviewGaze] = useState<Vec2>({ x: 0, y: 0 });
  // Brow max-range test (Elementlag panel): brow values previewed exactly like Mikromimikk at 100 %
  const [previewBrowValues, setPreviewBrowValuesRaw] = useState<Partial<BlendshapeValues> | null>(null);
  // 'anim' = pendulum normal (0 %) <-> max (100 %); 'max' = hold at max (while dragging a max-range slider)
  const [previewBrowMode, setPreviewBrowMode] = useState<'anim' | 'max'>('anim');
  const [browPhase, setBrowPhase] = useState(1);
  const setPreviewBrowValues = useCallback(
    (v: Partial<BlendshapeValues> | null, mode: 'anim' | 'max' = 'anim') => {
      setPreviewBrowValuesRaw(v);
      setPreviewBrowMode(mode);
    },
    []
  );
  useEffect(() => {
    if (!previewBrowValues || previewBrowMode !== 'anim') {
      setBrowPhase(1);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      // 2.4 s cycle: hold normal, ease to max, hold max, ease back
      const u = ((now - start) / 2400) % 1;
      const tri = u < 0.15 ? 0 : u < 0.45 ? (u - 0.15) / 0.3 : u < 0.65 ? 1 : u < 0.95 ? 1 - (u - 0.65) / 0.3 : 0;
      setBrowPhase(0.5 - 0.5 * Math.cos(Math.PI * tri));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [previewBrowValues, previewBrowMode]);
  const effectiveBrowPreview = useMemo(
    () =>
      previewBrowValues
        ? (Object.fromEntries(
            Object.entries(previewBrowValues).map(([k, v]) => [k, (v ?? 0) * browPhase])
          ) as Partial<BlendshapeValues>)
        : null,
    [previewBrowValues, browPhase]
  );
  // Leaving the brow tab or switching element stops the test
  useEffect(() => {
    setPreviewBrowValuesRaw(null);
  }, [calibrationKind, selectedElementId]);
  const [showUniversalBasePose, setShowUniversalBasePose] = useState<boolean>(true);
  // O-munn: edit the lip points on the target image (pixel source) instead of on the figure
  const [mouthShapeSource, setMouthShapeSource] = useState<boolean>(false);
  // Re-render when the O-munn target image finishes decoding
  const [mouthTexTick, setMouthTexTick] = useState<number>(0);
  useEffect(() => subscribeMouthShapeTextures(() => setMouthTexTick((n) => n + 1)), []);
  const [selectedMouthShapeId, setSelectedMouthShapeId] = useState<string>('ms_o');
  const mouthLib = useMemo(() => getMouthShapeLibrary(pose), [pose]);
  const selectedMouthShape = mouthLib.shapes.find((s) => s.id === selectedMouthShapeId) ?? mouthLib.shapes[0];
  const activeMouthShapeId = selectedMouthShape?.id ?? '';
  // View of the selected shape as ArtMesh keyform points (start = shared rest, target = shape max)
  const mouthShapeRig = useMemo(
    () => ({
      points: selectedMouthShape ? getShapeKeyformPoints(mouthLib, selectedMouthShape) : [],
      texturePoints: selectedMouthShape?.texturePoints ?? {},
      triangles: mouthLib.triangles,
      useMidKeyform: Boolean(selectedMouthShape?.midPoints),
    }),
    [mouthLib, selectedMouthShape]
  );

  const neutralBaseline = useMemo(() => getPoseNeutralBaseline(pose), [pose]);

  // Brow rest slider: in the element tab the brows are drawn at the edit stage, so while the
  // slider moves (and a moment after) the canvas shows the brows at their rest position instead.
  const [browRestPreview, setBrowRestPreview] = useState(false);
  const browRestTimerRef = useRef<number | null>(null);
  const pulseBrowRestPreview = useCallback(() => {
    setBrowRestPreview(true);
    if (browRestTimerRef.current !== null) window.clearTimeout(browRestTimerRef.current);
    browRestTimerRef.current = window.setTimeout(() => {
      browRestTimerRef.current = null;
      setBrowRestPreview(false);
    }, 1600);
  }, []);
  useEffect(
    () => () => {
      if (browRestTimerRef.current !== null) window.clearTimeout(browRestTimerRef.current);
    },
    []
  );
  const browRestValues = useMemo<Partial<BlendshapeValues> | null>(
    () =>
      browRestPreview
        ? {
            browDownLeft: neutralBaseline.browDownLeft ?? 0,
            browDownRight: neutralBaseline.browDownRight ?? 0,
            browInnerUp: neutralBaseline.browInnerUp ?? 0,
            browOuterUpLeft: neutralBaseline.browOuterUpLeft ?? 0,
            browOuterUpRight: neutralBaseline.browOuterUpRight ?? 0,
            browCurve: neutralBaseline.browCurve ?? 0,
          }
        : null,
    [browRestPreview, neutralBaseline]
  );
  const customizedBaseGroups = useMemo(() => getCustomizedBaseGroups(pose), [pose]);

  const updateUniversalBaselinePatch = useCallback(
    (patch: Partial<Record<BlendshapeKey, number>>, recordHistory = false) => {
      onUpdatePose((prev) => {
        const cur = getPoseNeutralBaseline(prev);
        const next = { ...cur };
        for (const [k, val] of Object.entries(patch)) {
          if (typeof val === 'number') {
            next[k as BlendshapeKey] = clamp(val, 0, 1);
          }
        }
        return applyUniversalBaselineToPose(prev, next);
      }, recordHistory);
      if (!showUniversalBasePose) {
        setShowUniversalBasePose(true);
      }
    },
    [onUpdatePose, showUniversalBasePose]
  );

  // Bake current resting eyelid lowering percentage into Start 0% ArtMesh upper eyelid points
  const handleBakeRestingLidIntoStartPoints = useCallback(() => {
    const restHeavyL = neutralBaseline.eyeSquintLeft ?? 0;
    const restHeavyR = neutralBaseline.eyeSquintRight ?? 0;
    const avgHeavy = (restHeavyL + restHeavyR) * 0.5;
    if (avgHeavy <= 0.01) {
      onNotify('Sett først ønsket senking på «Øyelokk i grunnposisjon»-spaken eller dra Start 0 %-punktene direkte.');
      return;
    }
    const def = createDefaultPoseA();
    const bakeEye = (
      curEye: BasePose['rig']['rightEye'],
      defEye: BasePose['rig']['rightEye'],
      heavyAmount: number
    ): BasePose['rig']['rightEye'] => {
      const bakeSet = (curSet: EyeKeyformSet, defHeavySet: EyeKeyformSet): EyeKeyformSet => {
        const upperSet = new Set(curSet.upperLidIds);
        return {
          ...curSet,
          points: curSet.points.map((pt, idx) => {
            if (!upperSet.has(pt.id) || pt.role !== 'upperLid') return pt;
            const refPt = defHeavySet.points[idx] ?? pt;
            const bakedStart = {
              x: refPt.start.x + (refPt.target.x - refPt.start.x) * heavyAmount,
              y: refPt.start.y + (refPt.target.y - refPt.start.y) * heavyAmount,
            };
            return {
              ...pt,
              start: bakedStart,
              mid: pt.mid
                ? {
                    x: (bakedStart.x + pt.target.x) * 0.5,
                    y: (bakedStart.y + pt.target.y) * 0.5,
                  }
                : undefined,
            };
          }),
        };
      };
      return {
        ...curEye,
        blink: bakeSet(curEye.blink, defEye.heavyLid),
        heavyLid: bakeSet(curEye.heavyLid, defEye.heavyLid),
      };
    };

    onUpdatePose((prev) => ({
      ...prev,
      rig: {
        ...prev.rig,
        rightEye: bakeEye(prev.rig.rightEye, def.rig.rightEye, restHeavyR),
        leftEye: bakeEye(prev.rig.leftEye, def.rig.leftEye, restHeavyL),
      },
    }), true);
    setEditStage('start');
    setT(0);
    setIsPlayingPreview(false);
    onNotify(`Overførte ${Math.round(avgHeavy * 100)} % hvile-lokk direkte til Start 0 %-kontrollpunktene.`);
  }, [neutralBaseline.eyeSquintLeft, neutralBaseline.eyeSquintRight, onNotify, onUpdatePose]);

  const [debug, setDebug] = useState<DebugOverlayOptions>({
    wireframe: true,
    controlPoints: true,
    eyelidMask: true,
    irisZone: true,
    protectedZones: false,
    elementsOverlay: true,
    topologyAlerts: true,
    onionSkinOpacity: 0,
    onionSkinTargetId: 'exp_focused',
  });

  const selectedElement: SceneElement | null = useMemo(() => {
    const list = pose.rig.elements ?? [];
    if (list.length === 0) return null;
    return list.find((e) => e.id === selectedElementId) ?? list[0];
  }, [pose.rig.elements, selectedElementId]);

  const activeElementKeyform = useMemo(() => {
    if (!selectedElement) return null;
    const sorted = getSortedKeyforms(selectedElement);
    return sorted.find((k) => k.id === activeKeyformId) ?? sorted[sorted.length - 1] ?? sorted[0] ?? null;
  }, [selectedElement, activeKeyformId]);

  // Keep activeKeyformId synced when selectedElement changes
  useEffect(() => {
    if (!selectedElement) return;
    const sorted = getSortedKeyforms(selectedElement);
    if (!sorted.some((k) => k.id === activeKeyformId)) {
      const nearest = sorted.reduce((best, cur) =>
        Math.abs(cur.t - t) < Math.abs(best.t - t) ? cur : best
      );
      setActiveKeyformId(nearest.id);
    }
  }, [selectedElement, activeKeyformId, t]);

  // Sync default onion skin target when calibrationKind changes
  useEffect(() => {
    if (calibrationKind === 'blink') {
      setDebug((d) => ({ ...d, onionSkinTargetId: pose.disocclusionTargetId }));
    } else if (calibrationKind === 'heavyLid') {
      setDebug((d) => ({ ...d, onionSkinTargetId: pose.heavyLidTargetId }));
    } else if (calibrationKind === 'gaze') {
      setDebug((d) => ({ ...d, irisZone: true }));
    } else if (calibrationKind === 'elements') {
      setDebug((d) => ({ ...d, onionSkinTargetId: 'exp_focused' }));
    } else if (calibrationKind === 'mouth') {
      setDebug((d) => ({ ...d, onionSkinTargetId: pose.happyMouthTargetId || 'exp_happy' }));
    }
  }, [calibrationKind, pose.disocclusionTargetId, pose.heavyLidTargetId, pose.happyMouthTargetId]);

  // Focus camera nicely when switching calibration kind / active eye / element
  const focusCamera = useCallback(
    (kind: CalibrationTargetKind, eyeSel: EyeSelection, targetEl?: SceneElement | null) => {
      if (kind === 'mouth' || kind === 'mouthShape') {
        setZoom(kind === 'mouthShape' ? 3.4 : 2.8);
        setPan({ x: pose.rig.mouth.center.x, y: pose.rig.mouth.center.y });
      } else if (kind === 'elements') {
        const el = targetEl ?? selectedElement;
        if (el) {
          const startPos = getSortedKeyforms(el)[0]?.positions ?? {};
          const b = getElementBounds(startPos);
          const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, 0.08);
          setZoom(clamp(0.42 / span, 2.2, 4.8));
          setPan({ x: b.cx, y: b.cy });
        } else {
          setZoom(2.6);
          setPan({ x: pose.symmetryAxisX, y: 0.365 });
        }
      } else if (eyeSel === 'right') {
        setZoom(3.8);
        setPan({ x: pose.rig.rightEye.irisCenter.x, y: pose.rig.rightEye.irisCenter.y - 0.01 });
      } else if (eyeSel === 'left') {
        setZoom(3.8);
        setPan({ x: pose.rig.leftEye.irisCenter.x, y: pose.rig.leftEye.irisCenter.y - 0.01 });
      } else {
        setZoom(2.5);
        setPan({ x: pose.symmetryAxisX, y: 0.432 });
      }
    },
    [
      pose.rig.leftEye.irisCenter,
      pose.rig.mouth.center,
      pose.rig.rightEye.irisCenter,
      pose.symmetryAxisX,
      selectedElement,
    ]
  );

  const lastPoseIdRef = useRef<string>(pose.id);
  useEffect(() => {
    if (lastPoseIdRef.current !== pose.id) {
      lastPoseIdRef.current = pose.id;
      focusCamera(calibrationKind, activeEye);
    }
  }, [pose.id, calibrationKind, activeEye, focusCamera]);

  // Smooth ping-pong preview animation (0 -> 1 -> 0)
  useEffect(() => {
    if (!isPlayingPreview) return;
    let rafId = 0;
    const startTs = performance.now();
    const cycleMs = 2400;
    const tick = (now: number) => {
      const elapsed = (now - startTs) % cycleMs;
      const half = cycleMs / 2;
      const raw = elapsed < half ? elapsed / half : 1 - (elapsed - half) / half;
      const eased = raw * raw * (3 - 2 * raw);
      setT(eased);
      if (calibrationKind === 'gaze') {
        setPreviewGaze((g) => ({ ...g, x: (eased - 0.5) * 2 }));
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlayingPreview, calibrationKind]);

  // Helper to get active EyeKeyformSet(s) and editable points (eyelid & mouth modes)
  const getActiveEditablePoints = useCallback((): {
    point: KeyformPoint;
    region: 'rightEye' | 'leftEye' | 'mouth' | 'mouthShape';
  }[] => {
    const list: {
      point: KeyformPoint;
      region: 'rightEye' | 'leftEye' | 'mouth' | 'mouthShape';
    }[] = [];

    if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
      const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
      if (activeEye === 'right' || activeEye === 'both') {
        for (const p of pose.rig.rightEye[field].points) list.push({ point: p, region: 'rightEye' });
      }
      if (activeEye === 'left' || activeEye === 'both') {
        for (const p of pose.rig.leftEye[field].points) list.push({ point: p, region: 'leftEye' });
      }
    } else if (calibrationKind === 'mouth') {
      const cx = pointsCenterX(pose.rig.mouth.points);
      for (const p of pose.rig.mouth.points) {
        if (pointOnSide(p, cx, mouthSide)) list.push({ point: p, region: 'mouth' });
      }
    } else if (calibrationKind === 'mouthShape') {
      const cx = pointsCenterX(mouthShapeRig.points);
      for (const p of mouthShapeRig.points) {
        if (!pointOnSide(p, cx, mouthSide)) continue;
        if (mouthShapeSource) {
          // Source mode: the point sits on the target image at the same place for every stage
          const tex = mouthShapeRig.texturePoints[p.id] ?? p.target;
          list.push({ point: { ...p, start: tex, mid: tex, target: tex }, region: 'mouthShape' });
        } else {
          list.push({ point: p, region: 'mouthShape' });
        }
      }
    }
    return list;
  }, [calibrationKind, activeEye, pose.rig, mouthShapeRig, mouthShapeSource, mouthSide]);

  // Mouth points outside the chosen side are drawn dimmed in the canvas
  const mouthEditablePointIds = useMemo(
    () =>
      (calibrationKind === 'mouth' || calibrationKind === 'mouthShape') && mouthSide !== 'both'
        ? getActiveEditablePoints().map((e) => e.point.id)
        : undefined,
    [calibrationKind, mouthSide, getActiveEditablePoints]
  );

  const selectedEntry = useMemo(() => {
    const all = getActiveEditablePoints();
    return all.find((e) => e.point.id === selectedPointId) ?? null;
  }, [getActiveEditablePoints, selectedPointId]);

  // Real-time topology health across 0/25/50/75/100%
  const topologySummary = useMemo(() => {
    if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
      const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
      const rRep = validateMeshTopology(
        pose.rig.rightEye[field].points,
        pose.rig.rightEye[field].triangles,
        pose.rig.rightEye[field].useMidKeyform
      );
      const lRep = validateMeshTopology(
        pose.rig.leftEye[field].points,
        pose.rig.leftEye[field].triangles,
        pose.rig.leftEye[field].useMidKeyform
      );
      const stopErrors = QUALITY_STOPS.map((stop, idx) => {
        const rInv = activeEye === 'left' ? 0 : (rRep.sampleResults[idx]?.invertedTriangles.length ?? 0);
        const lInv = activeEye === 'right' ? 0 : (lRep.sampleResults[idx]?.invertedTriangles.length ?? 0);
        return { t: stop, inverted: rInv + lInv };
      });
      const totalInverted = stopErrors.reduce((acc, s) => acc + s.inverted, 0);
      return { valid: totalInverted === 0, totalInverted, stopErrors };
    }

    if (calibrationKind === 'gaze') {
      return {
        valid: true,
        totalInverted: 0,
        stopErrors: QUALITY_STOPS.map((stop) => ({ t: stop, inverted: 0 })),
      };
    }

    if (calibrationKind === 'elements') {
      if (!selectedElement) {
        return {
          valid: true,
          totalInverted: 0,
          stopErrors: QUALITY_STOPS.map((stop) => ({ t: stop, inverted: 0 })),
        };
      }
      const rep = validateElementTopology(selectedElement);
      const stopErrors = QUALITY_STOPS.map((stop, idx) => ({
        t: stop,
        inverted: rep.sampleResults[idx]?.invertedTriangles.length ?? 0,
      }));
      const totalInverted = stopErrors.reduce((acc, s) => acc + s.inverted, 0);
      return { valid: totalInverted === 0, totalInverted, stopErrors };
    }

    const mRep =
      calibrationKind === 'mouthShape'
        ? validateMeshTopology(mouthShapeRig.points, mouthShapeRig.triangles, mouthShapeRig.useMidKeyform)
        : validateMeshTopology(
            pose.rig.mouth.points,
            pose.rig.mouth.triangles,
            pose.rig.mouth.useMidKeyform
          );
    const stopErrors = QUALITY_STOPS.map((stop, idx) => ({
      t: stop,
      inverted: mRep.sampleResults[idx]?.invertedTriangles.length ?? 0,
    }));
    const totalInverted = stopErrors.reduce((acc, s) => acc + s.inverted, 0);
    return { valid: totalInverted === 0, totalInverted, stopErrors };
  }, [calibrationKind, activeEye, pose.rig, selectedElement, mouthShapeRig]);

  // Check whether optional mid-keyform is active for eyelid/mouth modes
  const useMidKeyform = useMemo(() => {
    if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
      const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
      if (activeEye === 'left') return pose.rig.leftEye[field].useMidKeyform;
      return pose.rig.rightEye[field].useMidKeyform;
    }
    if (calibrationKind === 'mouthShape') return mouthShapeRig.useMidKeyform;
    return pose.rig.mouth.useMidKeyform;
  }, [calibrationKind, activeEye, pose.rig, mouthShapeRig]);

  // --- Main Canvas + Offscreen Buffer + Quad Canvases + 5-Stop Strip Canvases ---
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const stopCanvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const quadCanvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);

  // Dragging refs
  const dragStateRef = useRef<{
    kind: 'none' | 'point' | 'elementPoint' | 'irisCenter' | 'irisRadius' | 'pan' | 'region';
    pointId?: string;
    elementId?: string;
    keyformId?: string;
    region?: 'rightEye' | 'leftEye' | 'mouth' | 'mouthShape';
    eyeSide?: 'rightEye' | 'leftEye';
    lastClientX: number;
    lastClientY: number;
    recordedHistory: boolean;
  }>({ kind: 'none', lastClientX: 0, lastClientY: 0, recordedHistory: false });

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

  // Compute source crop rectangle in image pixels for a given zoom & pan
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

  // Convert pointer event on mainCanvas to normalized image coordinates [0..1]
  const clientToImageNorm = useCallback(
    (clientX: number, clientY: number): Vec2 | null => {
      const canvas = mainCanvasRef.current;
      if (!canvas || !assets) return null;
      const rect = canvas.getBoundingClientRect();
      const u = (clientX - rect.left) / rect.width;
      const v = (clientY - rect.top) / rect.height;
      const { sx, sy, sw, sh } = getCropRect(assets.width, assets.height, zoom, pan);
      return {
        x: clamp((sx + u * sw) / assets.width, 0.01, 0.99),
        y: clamp((sy + v * sh) / assets.height, 0.01, 0.99),
      };
    },
    [assets, getCropRect, pan, zoom]
  );

  // Draw Main Single Canvas
  useEffect(() => {
    if (viewLayout !== 'single' || !assets || !mainCanvasRef.current) return;
    const off = ensureOffscreen(assets.width, assets.height);
    const offCtx = off.getContext('2d')!;
    renderArtMeshEditorFrame(offCtx, pose, assets, {
      t,
      calibrationKind,
      activeEye,
      editStage,
      selectedPointId,
      hoveredPointId,
      debug,
      previewGaze,
      selectedElementId: selectedElement?.id ?? null,
      activeKeyformId: activeElementKeyform?.id ?? null,
      suppressElementVectorOverlay: calibrationKind === 'elements',
      applyUniversalBasePose: showUniversalBasePose,
      mouthShapeSource: calibrationKind === 'mouthShape' && mouthShapeSource,
      mouthShapeId: activeMouthShapeId,
      editablePointIds: mouthEditablePointIds,
      previewBrowValues: calibrationKind === 'elements' ? effectiveBrowPreview ?? browRestValues ?? undefined : undefined,
    });

    const canvas = mainCanvasRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayW = canvas.clientWidth || 640;
    const displayH = canvas.clientHeight || 540;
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

    const { sx, sy, sw, sh } = getCropRect(assets.width, assets.height, zoom, pan);
    ctx.drawImage(off, sx, sy, sw, sh, 0, 0, pxSize, pxSize);
  }, [
    viewLayout,
    assets,
    pose,
    t,
    calibrationKind,
    activeEye,
    editStage,
    selectedPointId,
    hoveredPointId,
    debug,
    previewGaze,
    selectedElement?.id,
    activeElementKeyform?.id,
    showUniversalBasePose,
    mouthShapeSource,
    activeMouthShapeId,
    mouthEditablePointIds,
    mouthTexTick,
    effectiveBrowPreview,
    browRestValues,
    zoom,
    pan,
    ensureOffscreen,
    getCropRect,
  ]);

  // Helper to compute clean crop focus for Quad view & 5-Stop strip
  const getRegionFocus = useCallback((): { z: number; p: Vec2 } => {
    if (calibrationKind === 'mouth' || calibrationKind === 'mouthShape') {
      return { z: calibrationKind === 'mouthShape' ? 3.6 : 3.0, p: pose.rig.mouth.center };
    }
    if (calibrationKind === 'elements') {
      if (selectedElement) {
        const b = getElementBounds(getSortedKeyforms(selectedElement)[0]?.positions ?? {});
        const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, 0.08);
        return { z: clamp(0.45 / span, 2.4, 4.4), p: { x: b.cx, y: b.cy } };
      }
      return { z: 2.6, p: { x: pose.symmetryAxisX, y: 0.365 } };
    }
    if (activeEye === 'right') {
      return { z: 3.8, p: { x: pose.rig.rightEye.irisCenter.x, y: pose.rig.rightEye.irisCenter.y - 0.008 } };
    }
    if (activeEye === 'left') {
      return { z: 3.8, p: { x: pose.rig.leftEye.irisCenter.x, y: pose.rig.leftEye.irisCenter.y - 0.008 } };
    }
    return { z: 2.45, p: { x: pose.symmetryAxisX, y: 0.432 } };
  }, [calibrationKind, activeEye, pose, selectedElement]);

  // Draw 4-Panel Side-by-Side Comparison View (Original · Start 0% · Target 100% · Interpolated t%)
  useEffect(() => {
    if (viewLayout !== 'quad' || !assets) return;
    const off = ensureOffscreen(assets.width, assets.height);
    const offCtx = off.getContext('2d')!;
    const cropFocus = getRegionFocus();

    const cleanDebug: DebugOverlayOptions = {
      ...debug,
      wireframe: false,
      controlPoints: false,
      eyelidMask: false,
      irisZone: false,
      protectedZones: false,
      elementsOverlay: false,
      onionSkinOpacity: 0,
    };

    const panelConfigs =
      calibrationKind === 'gaze'
        ? [
            { fullFrame: true, renderT: 0.5, rawTarget: false, overlays: cleanDebug, gaze: { x: 0, y: 0 } },
            { fullFrame: false, renderT: 0, rawTarget: false, overlays: cleanDebug, gaze: { x: -1, y: 0 } },
            { fullFrame: false, renderT: 1, rawTarget: false, overlays: cleanDebug, gaze: { x: 1, y: 0 } },
            {
              fullFrame: false,
              renderT: t,
              rawTarget: false,
              overlays: { ...cleanDebug, irisZone: debug.irisZone, eyelidMask: debug.eyelidMask },
              gaze: previewGaze,
            },
          ]
        : [
            { fullFrame: true, renderT: 0, rawTarget: false, overlays: cleanDebug, gaze: { x: 0, y: 0 } },
            { fullFrame: false, renderT: 0, rawTarget: false, overlays: { ...cleanDebug, eyelidMask: debug.eyelidMask }, gaze: previewGaze },
            { fullFrame: false, renderT: 1, rawTarget: true, overlays: cleanDebug, gaze: { x: 0, y: 0 } },
            { fullFrame: false, renderT: t, rawTarget: false, overlays: { ...cleanDebug, wireframe: debug.wireframe, topologyAlerts: debug.topologyAlerts }, gaze: previewGaze },
          ];

    panelConfigs.forEach((cfg, idx) => {
      const c = quadCanvasRefs.current[idx];
      if (!c) return;
      const size = 380;
      if (c.width !== size || c.height !== size) {
        c.width = size;
        c.height = size;
      }
      renderArtMeshEditorFrame(offCtx, pose, assets, {
        t: cfg.renderT,
        calibrationKind,
        activeEye,
        editStage,
        selectedPointId: null,
        hoveredPointId: null,
        debug: cfg.overlays,
        showRawTargetOnly: cfg.rawTarget,
        previewGaze: cfg.gaze,
        selectedElementId: cfg.overlays.wireframe ? selectedElement?.id ?? null : null,
        applyUniversalBasePose: showUniversalBasePose,
        mouthShapeId: activeMouthShapeId,
      });

      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (cfg.fullFrame) {
        ctx.drawImage(off, 0, 0, assets.width, assets.height, 0, 0, size, size);
      } else {
        const { sx, sy, sw, sh } = getCropRect(assets.width, assets.height, cropFocus.z, cropFocus.p);
        ctx.drawImage(off, sx, sy, sw, sh, 0, 0, size, size);
      }
    });
  }, [
    viewLayout,
    assets,
    pose,
    t,
    calibrationKind,
    activeEye,
    editStage,
    debug,
    previewGaze,
    selectedElement?.id,
    showUniversalBasePose,
    mouthTexTick,
    activeMouthShapeId,
    getRegionFocus,
    ensureOffscreen,
    getCropRect,
  ]);

  // Draw Synchronized 5-Stop Quality Gate Strip (0% · 25% · 50% · 75% · 100%)
  useEffect(() => {
    if (!assets) return;
    const off = ensureOffscreen(assets.width, assets.height);
    const offCtx = off.getContext('2d')!;
    const focus = getRegionFocus();
    const { sx, sw } = getCropRect(assets.width, assets.height, focus.z, focus.p);

    const stripDebug: DebugOverlayOptions = {
      wireframe: false,
      controlPoints: false,
      eyelidMask: false,
      irisZone: false,
      protectedZones: false,
      elementsOverlay: false,
      topologyAlerts: debug.topologyAlerts,
      onionSkinOpacity: 0,
      onionSkinTargetId: debug.onionSkinTargetId,
    };

    QUALITY_STOPS.forEach((stopT, idx) => {
      const c = stopCanvasRefs.current[idx];
      if (!c) return;
      const cw = 210;
      const ch = 128;
      if (c.width !== cw || c.height !== ch) {
        c.width = cw;
        c.height = ch;
      }
      renderArtMeshEditorFrame(offCtx, pose, assets, {
        t: stopT,
        calibrationKind,
        activeEye,
        editStage,
        selectedPointId: null,
        hoveredPointId: null,
        debug: stripDebug,
        previewGaze:
          calibrationKind === 'gaze'
            ? { x: (stopT - 0.5) * 2, y: previewGaze.y }
            : previewGaze,
        selectedElementId: selectedElement?.id ?? null,
        applyUniversalBasePose: showUniversalBasePose,
        mouthShapeId: activeMouthShapeId,
      });

      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, cw, ch);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const cropH = sw * (ch / cw);
      const cropY = clamp(focus.p.y * assets.height - cropH * 0.5, 0, Math.max(0, assets.height - cropH));
      ctx.drawImage(off, sx, cropY, sw, cropH, 0, 0, cw, ch);
    });
  }, [
    assets,
    pose,
    calibrationKind,
    activeEye,
    editStage,
    debug.topologyAlerts,
    debug.onionSkinTargetId,
    previewGaze,
    selectedElement?.id,
    showUniversalBasePose,
    mouthTexTick,
    activeMouthShapeId,
    getRegionFocus,
    ensureOffscreen,
    getCropRect,
  ]);

  // Helper to update a single SceneElement in pose.rig.elements
  const updateSceneElement = useCallback(
    (
      elementId: string,
      updater: (el: SceneElement) => SceneElement,
      recordHistory = false
    ) => {
      onUpdatePose((prev) => {
        const elements = (prev.rig.elements ?? []).map((el) =>
          el.id === elementId ? updater(el) : el
        );
        return { ...prev, rig: { ...prev.rig, elements } };
      }, recordHistory);
    },
    [onUpdatePose]
  );

  // Update a single vertex of a SceneElement in a specific keyform (syncs all keyforms for static layers & auto-retriangulates)
  const updateElementPointCoords = useCallback(
    (
      elementId: string,
      keyformId: string,
      pointId: string,
      nextPos: Vec2,
      recordHistory: boolean
    ) => {
      updateSceneElement(
        elementId,
        (el) => {
          if (el.locked) return el;
          const ptMeta = el.points.find((p) => p.id === pointId);
          if (!ptMeta || ptMeta.locked) return el;
          const syncAllKeyforms = el.driver.type === 'none';
          const nextKeyforms = el.keyforms.map((kf) =>
            syncAllKeyforms || kf.id === keyformId
              ? { ...kf, positions: { ...kf.positions, [pointId]: nextPos } }
              : kf
          );
          const startKf = nextKeyforms.find((k) => k.t <= 0.001) ?? nextKeyforms[0];
          const editedKf = nextKeyforms.find((k) => k.id === keyformId);
          const nextTriangles =
            syncAllKeyforms || (editedKf && editedKf.t <= 0.001)
              ? triangulateElementContour(
                  el.points.map((p) => p.id),
                  (startKf ?? editedKf)!.positions
                )
              : el.triangles;
          return { ...el, keyforms: nextKeyforms, triangles: nextTriangles };
        },
        recordHistory
      );
    },
    [updateSceneElement]
  );

  // Copy active keyform's contour across all keyforms of the selected element and re-triangulate
  const handleSyncElementKeyforms = useCallback(() => {
    if (!selectedElement || !activeElementKeyform) return;
    const sourcePositions = { ...activeElementKeyform.positions };
    updateSceneElement(
      selectedElement.id,
      (el) => {
        const nextKeyforms = el.keyforms.map((kf) => ({
          ...kf,
          positions: structuredClone(sourcePositions),
        }));
        const nextTriangles =
          el.textureSource === 'vectorLash'
            ? []
            : triangulateElementContour(
                el.points.map((p) => p.id),
                sourcePositions
              );
        return { ...el, keyforms: nextKeyforms, triangles: nextTriangles };
      },
      true
    );
    onNotify(`Oppdaterte «${selectedElement.name}» på alle nøkkelformer og bilder.`);
  }, [activeElementKeyform, onNotify, selectedElement, updateSceneElement]);

  // Register newly created SVG-contour SceneElement from ElementEditor
  const handleCreateElement = useCallback(
    (created: SceneElement) => {
      onUpdatePose(
        (prev) => ({
          ...prev,
          rig: {
            ...prev.rig,
            elements: [...(prev.rig.elements ?? []), created],
          },
        }),
        true
      );
      setSelectedElementId(created.id);
      setActiveKeyformId(created.keyforms[0].id);
      setSelectedPointId(created.points[0]?.id ?? null);
      setT(0);
    },
    [onUpdatePose]
  );

  // Helper to update a single eyelid/mouth point coordinate at active editStage
  const updatePointCoords = useCallback(
    (
      region: 'rightEye' | 'leftEye' | 'mouth' | 'mouthShape',
      pointId: string,
      nextPos: Vec2,
      recordHistory: boolean
    ) => {
      const mutateList = (pts: KeyformPoint[]): KeyformPoint[] =>
        pts.map((pt) => {
          if (pt.id !== pointId || pt.locked) return pt;
          if (editStage === 'start') return { ...pt, start: nextPos };
          if (editStage === 'target') return { ...pt, target: nextPos };
          return { ...pt, mid: nextPos };
        });

      onUpdatePose((prev) => {
        const rig = { ...prev.rig };
        if (region === 'rightEye' || region === 'leftEye') {
          const eye = rig[region];
          const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
          rig[region] = {
            ...eye,
            [field]: {
              ...eye[field],
              useMidKeyform: editStage === 'mid' ? true : eye[field].useMidKeyform,
              points: mutateList(eye[field].points),
            },
          };
        } else if (region === 'mouthShape') {
          const locked = getMouthShapeLibrary(prev).lockedIds?.includes(pointId);
          if (!locked) {
            rig.mouthShapes = editMouthLibrary(
              prev,
              activeMouthShapeId,
              mouthShapeSource ? 'source' : editStage,
              (pts) => ({ ...pts, [pointId]: nextPos })
            );
          }
        } else {
          rig.mouth = {
            ...rig.mouth,
            useMidKeyform: editStage === 'mid' ? true : rig.mouth.useMidKeyform,
            points: mutateList(rig.mouth.points),
          };
        }
        return { ...prev, rig };
      }, recordHistory);
    },
    [calibrationKind, editStage, onUpdatePose, mouthShapeSource, activeMouthShapeId]
  );

  // Pointer interaction on main canvas
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    if (!canvas || !assets) return;
    canvas.setPointerCapture(e.pointerId);

    if (tool === 'pan' || e.button === 1) {
      dragStateRef.current = {
        kind: 'pan',
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        recordedHistory: false,
      };
      return;
    }

    const pos = clientToImageNorm(e.clientX, e.clientY);
    if (!pos) return;

    if (tool === 'region') {
      dragStateRef.current = {
        kind: 'region',
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        recordedHistory: false,
      };
      return;
    }

    const hitRadius = 0.022 / Math.max(1, zoom * 0.65);

    // Elements mode interactions are handled directly by the crisp SVG ElementEditor overlay
    if (calibrationKind === 'elements') {
      return;
    }

    // Iris / Blikk mode: drag iris center or iris radius handle directly on canvas
    if (calibrationKind === 'gaze') {
      const targetEyes: ('rightEye' | 'leftEye')[] = [];
      if (activeEye === 'right' || activeEye === 'both') targetEyes.push('rightEye');
      if (activeEye === 'left' || activeEye === 'both') targetEyes.push('leftEye');

      let bestHandle: { kind: 'irisCenter' | 'irisRadius'; eyeSide: 'rightEye' | 'leftEye'; id: string; dist: number } | null = null;
      for (const eyeKey of targetEyes) {
        const eye = pose.rig[eyeKey];
        const dc = Math.hypot(eye.irisCenter.x - pos.x, eye.irisCenter.y - pos.y);
        if (dc < hitRadius && (!bestHandle || dc < bestHandle.dist)) {
          bestHandle = { kind: 'irisCenter', eyeSide: eyeKey, id: `iris_center_${eye.side}`, dist: dc };
        }
        const dr = Math.hypot(eye.irisCenter.x + eye.irisRadius - pos.x, eye.irisCenter.y - pos.y);
        if (dr < hitRadius && (!bestHandle || dr < bestHandle.dist)) {
          bestHandle = { kind: 'irisRadius', eyeSide: eyeKey, id: `iris_radius_${eye.side}`, dist: dr };
        }
      }

      if (bestHandle) {
        setSelectedPointId(bestHandle.id);
        setIsPlayingPreview(false);
        dragStateRef.current = {
          kind: bestHandle.kind,
          pointId: bestHandle.id,
          eyeSide: bestHandle.eyeSide,
          lastClientX: e.clientX,
          lastClientY: e.clientY,
          recordedHistory: false,
        };
      } else {
        dragStateRef.current = {
          kind: 'pan',
          lastClientX: e.clientX,
          lastClientY: e.clientY,
          recordedHistory: false,
        };
      }
      return;
    }

    // Eyelid / Mouth point hit-test
    let bestDist = hitRadius;
    let bestHit: {
      point: KeyformPoint;
      region: 'rightEye' | 'leftEye' | 'mouth' | 'mouthShape';
    } | null = null;

    for (const entry of getActiveEditablePoints()) {
      const ptPos = getPointAtStage(entry.point, editStage);
      const d = Math.hypot(ptPos.x - pos.x, ptPos.y - pos.y);
      if (d < bestDist) {
        bestDist = d;
        bestHit = entry;
      }
    }

    if (bestHit) {
      setSelectedPointId(bestHit.point.id);
      setIsPlayingPreview(false);
      setT(editStage === 'start' ? 0 : editStage === 'mid' ? 0.5 : 1);
      if (!bestHit.point.locked) {
        dragStateRef.current = {
          kind: 'point',
          pointId: bestHit.point.id,
          region: bestHit.region,
          lastClientX: e.clientX,
          lastClientY: e.clientY,
          recordedHistory: false,
        };
      }
    } else {
      dragStateRef.current = {
        kind: 'pan',
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        recordedHistory: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    const canvas = mainCanvasRef.current;
    if (!canvas || !assets) return;

    if (drag.kind === 'pan') {
      const rect = canvas.getBoundingClientRect();
      const dxNorm = (e.clientX - drag.lastClientX) / rect.width / zoom;
      const dyNorm = (e.clientY - drag.lastClientY) / rect.height / zoom;
      setPan((prev) => ({
        x: clamp(prev.x - dxNorm, 0.05, 0.95),
        y: clamp(prev.y - dyNorm, 0.05, 0.95),
      }));
      drag.lastClientX = e.clientX;
      drag.lastClientY = e.clientY;
      return;
    }

    if (drag.kind === 'region') {
      const rect = canvas.getBoundingClientRect();
      const dx = (e.clientX - drag.lastClientX) / rect.width / zoom;
      const dy = (e.clientY - drag.lastClientY) / rect.height / zoom;
      drag.lastClientX = e.clientX;
      drag.lastClientY = e.clientY;
      const shouldRecord = !drag.recordedHistory;
      drag.recordedHistory = true;

      if (calibrationKind === 'elements' && selectedElement && !selectedElement.locked) {
        const onlyKfId = regionScope === 'keyform' ? activeElementKeyform?.id : undefined;
        updateSceneElement(
          selectedElement.id,
          (el) => transformSceneElement(el, dx, dy, 1, 1, onlyKfId),
          shouldRecord
        );
        return;
      }

      onUpdatePose((prev) => {
        const rig = { ...prev.rig };
        if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
          if (activeEye === 'right' || activeEye === 'both') {
            rig.rightEye = transformEyeRig(rig.rightEye, dx, dy, 1, 1);
          }
          if (activeEye === 'left' || activeEye === 'both') {
            rig.leftEye = transformEyeRig(rig.leftEye, dx, dy, 1, 1);
          }
        } else if (calibrationKind === 'gaze') {
          if (activeEye === 'right' || activeEye === 'both') {
            rig.rightEye = {
              ...rig.rightEye,
              irisCenter: {
                x: clamp(rig.rightEye.irisCenter.x + dx, 0.05, 0.95),
                y: clamp(rig.rightEye.irisCenter.y + dy, 0.05, 0.95),
              },
            };
          }
          if (activeEye === 'left' || activeEye === 'both') {
            rig.leftEye = {
              ...rig.leftEye,
              irisCenter: {
                x: clamp(rig.leftEye.irisCenter.x + dx, 0.05, 0.95),
                y: clamp(rig.leftEye.irisCenter.y + dy, 0.05, 0.95),
              },
            };
          }
        } else if (calibrationKind === 'mouth') {
          rig.mouth = {
            ...rig.mouth,
            center: { x: clamp(rig.mouth.center.x + dx, 0.05, 0.95), y: clamp(rig.mouth.center.y + dy, 0.05, 0.95) },
            points: transformPoints(rig.mouth.points, dx, dy),
          };
        } else if (calibrationKind === 'mouthShape') {
          rig.mouthShapes = editMouthLibrary(prev, activeMouthShapeId, mouthShapeSource ? 'source' : editStage, (pts) =>
            transformPointRecord(pts, dx, dy)
          );
        }
        return { ...prev, rig };
      }, shouldRecord);
      return;
    }

    if (drag.kind === 'irisCenter' && drag.eyeSide) {
      const pos = clientToImageNorm(e.clientX, e.clientY);
      if (!pos) return;
      const shouldRecord = !drag.recordedHistory;
      drag.recordedHistory = true;
      const eyeSide = drag.eyeSide;
      onUpdatePose((prev) => {
        const rig = { ...prev.rig };
        rig[eyeSide] = {
          ...rig[eyeSide],
          irisCenter: { x: clamp(pos.x, 0.05, 0.95), y: clamp(pos.y, 0.05, 0.95) },
        };
        return { ...prev, rig };
      }, shouldRecord);
      return;
    }

    if (drag.kind === 'irisRadius' && drag.eyeSide) {
      const pos = clientToImageNorm(e.clientX, e.clientY);
      if (!pos) return;
      const shouldRecord = !drag.recordedHistory;
      drag.recordedHistory = true;
      const eyeSide = drag.eyeSide;
      onUpdatePose((prev) => {
        const rig = { ...prev.rig };
        const center = rig[eyeSide].irisCenter;
        const nextR = clamp(Math.hypot(pos.x - center.x, pos.y - center.y), 0.015, 0.075);
        rig[eyeSide] = { ...rig[eyeSide], irisRadius: nextR };
        return { ...prev, rig };
      }, shouldRecord);
      return;
    }

    if (drag.kind === 'elementPoint' && drag.elementId && drag.keyformId && drag.pointId) {
      const pos = clientToImageNorm(e.clientX, e.clientY);
      if (!pos) return;
      const shouldRecord = !drag.recordedHistory;
      drag.recordedHistory = true;
      updateElementPointCoords(drag.elementId, drag.keyformId, drag.pointId, pos, shouldRecord);
      return;
    }

    if (drag.kind === 'point' && drag.pointId && drag.region) {
      const pos = clientToImageNorm(e.clientX, e.clientY);
      if (!pos) return;
      const shouldRecord = !drag.recordedHistory;
      drag.recordedHistory = true;
      updatePointCoords(drag.region, drag.pointId, pos, shouldRecord);
      return;
    }

    // Hover hit test
    if (tool === 'point') {
      const pos = clientToImageNorm(e.clientX, e.clientY);
      if (!pos) return;
      const hitRadius = 0.02 / Math.max(1, zoom * 0.65);
      let bestId: string | null = null;
      let bestD = hitRadius;
      if (calibrationKind === 'gaze') {
        const targetEyes: ('rightEye' | 'leftEye')[] = [];
        if (activeEye === 'right' || activeEye === 'both') targetEyes.push('rightEye');
        if (activeEye === 'left' || activeEye === 'both') targetEyes.push('leftEye');
        for (const eyeKey of targetEyes) {
          const eye = pose.rig[eyeKey];
          const dc = Math.hypot(eye.irisCenter.x - pos.x, eye.irisCenter.y - pos.y);
          if (dc < bestD) {
            bestD = dc;
            bestId = `iris_center_${eye.side}`;
          }
          const dr = Math.hypot(eye.irisCenter.x + eye.irisRadius - pos.x, eye.irisCenter.y - pos.y);
          if (dr < bestD) {
            bestD = dr;
            bestId = `iris_radius_${eye.side}`;
          }
        }
      } else if (calibrationKind === 'elements' && selectedElement && activeElementKeyform) {
        for (const ptMeta of selectedElement.points) {
          const ptPos = activeElementKeyform.positions[ptMeta.id];
          if (!ptPos) continue;
          const d = Math.hypot(ptPos.x - pos.x, ptPos.y - pos.y);
          if (d < bestD) {
            bestD = d;
            bestId = ptMeta.id;
          }
        }
      } else {
        for (const entry of getActiveEditablePoints()) {
          const ptPos = getPointAtStage(entry.point, editStage);
          const d = Math.hypot(ptPos.x - pos.x, ptPos.y - pos.y);
          if (d < bestD) {
            bestD = d;
            bestId = entry.point.id;
          }
        }
      }
      setHoveredPointId(bestId);
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current.kind = 'none';
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => clamp(z * factor, 1, 7));
  };

  // Actions
  const handleSelectStage = (stage: KeyformStage) => {
    setEditStage(stage);
    setIsPlayingPreview(false);
    setT(stage === 'start' ? 0 : stage === 'mid' ? 0.5 : 1);
    if (stage === 'mid') {
      // Automatically activate optional mid-keyform when editing 50%
      onUpdatePose((prev) => {
        const rig = { ...prev.rig };
        if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
          const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
          const enableMid = (set: EyeKeyformSet): EyeKeyformSet => ({
            ...set,
            useMidKeyform: true,
            points: set.points.map((p) =>
              p.mid ? p : { ...p, mid: { x: (p.start.x + p.target.x) * 0.5, y: (p.start.y + p.target.y) * 0.5 } }
            ),
          });
          if (activeEye === 'right' || activeEye === 'both') {
            rig.rightEye = { ...rig.rightEye, [field]: enableMid(rig.rightEye[field]) };
          }
          if (activeEye === 'left' || activeEye === 'both') {
            rig.leftEye = { ...rig.leftEye, [field]: enableMid(rig.leftEye[field]) };
          }
        }
        return { ...prev, rig };
      }, true);
    }
  };

  const handleToggleMidKeyform = () => {
    onUpdatePose((prev) => {
      const rig = { ...prev.rig };
      if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
        const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
        const toggle = (set: EyeKeyformSet): EyeKeyformSet => ({
          ...set,
          useMidKeyform: !useMidKeyform,
          points: set.points.map((p) =>
            p.mid ? p : { ...p, mid: { x: (p.start.x + p.target.x) * 0.5, y: (p.start.y + p.target.y) * 0.5 } }
          ),
        });
        if (activeEye === 'right' || activeEye === 'both') {
          rig.rightEye = { ...rig.rightEye, [field]: toggle(rig.rightEye[field]) };
        }
        if (activeEye === 'left' || activeEye === 'both') {
          rig.leftEye = { ...rig.leftEye, [field]: toggle(rig.leftEye[field]) };
        }
      }
      return { ...prev, rig };
    }, true);
  };

  const handleMirrorEyes = () => {
    if (calibrationKind !== 'blink' && calibrationKind !== 'heavyLid' && calibrationKind !== 'gaze') return;
    const srcSide: 'rightEye' | 'leftEye' = activeEye === 'left' ? 'leftEye' : 'rightEye';
    const dstSide: 'rightEye' | 'leftEye' = srcSide === 'rightEye' ? 'leftEye' : 'rightEye';

    if (calibrationKind === 'gaze') {
      onUpdatePose((prev) => {
        const rig = { ...prev.rig };
        const src = rig[srcSide];
        rig[dstSide] = {
          ...rig[dstSide],
          irisCenter: {
            x: clamp(2 * prev.symmetryAxisX - src.irisCenter.x, 0.05, 0.95),
            y: src.irisCenter.y,
          },
          irisRadius: src.irisRadius,
          maxGazeX: src.maxGazeX,
          maxGazeY: src.maxGazeY,
        };
        return { ...prev, rig };
      }, true);
      onNotify(
        srcSide === 'rightEye'
          ? 'Speilet iris og blikkutslag fra venstre øye (bilde) til høyre øye (bilde).'
          : 'Speilet iris og blikkutslag fra høyre øye (bilde) til venstre øye (bilde).'
      );
      return;
    }

    const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
    onUpdatePose((prev) => {
      const rig = { ...prev.rig };
      rig[dstSide] = {
        ...rig[dstSide],
        [field]: mirrorEyeKeyformSet(rig[srcSide][field], rig[dstSide][field], prev.symmetryAxisX),
      };
      return { ...prev, rig };
    }, true);
    onNotify(
      srcSide === 'rightEye'
        ? 'Speilet nøkkelform fra venstre øye i bilde til høyre øye i bilde.'
        : 'Speilet nøkkelform fra høyre øye i bilde til venstre øye i bilde.'
    );
  };

  const handleInsertPoint = () => {
    if (calibrationKind !== 'blink' && calibrationKind !== 'heavyLid') return;
    const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
    const targetRegion: 'rightEye' | 'leftEye' =
      selectedEntry?.region === 'leftEye' || activeEye === 'left' ? 'leftEye' : 'rightEye';

    onUpdatePose((prev) => {
      const rig = { ...prev.rig };
      const eye = rig[targetRegion];
      const keySet = eye[field];
      const uIdx = selectedPointId ? keySet.upperLidIds.indexOf(selectedPointId) : -1;
      const segIdx = uIdx >= 0 ? Math.min(uIdx, keySet.upperLidIds.length - 2) : Math.floor(keySet.upperLidIds.length / 2) - 1;
      rig[targetRegion] = {
        ...eye,
        [field]: insertLidPointPair(keySet, Math.max(0, segIdx)),
      };
      return { ...prev, rig };
    }, true);
    onNotify('La til korresponderende kontrollpunkt på øyelokk-kurven.');
  };

  const handleDeleteSelectedPoint = () => {
    if (!selectedEntry || (calibrationKind !== 'blink' && calibrationKind !== 'heavyLid')) return;
    if (selectedEntry.region !== 'rightEye' && selectedEntry.region !== 'leftEye') return;
    const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
    const region = selectedEntry.region;
    const beforeCount = pose.rig[region][field].points.length;

    onUpdatePose((prev) => {
      const rig = { ...prev.rig };
      rig[region] = {
        ...rig[region],
        [field]: removeLidPointById(rig[region][field], selectedEntry.point.id),
      };
      return { ...prev, rig };
    }, true);

    if (beforeCount > 9) {
      setSelectedPointId(null);
      onNotify('Fjernet kontrollpunkt og oppdaterte trekanttopologi.');
    } else {
      onNotify('Hjørnepunkter eller minimumsoppløsning (3 punkter) kan ikke fjernes.');
    }
  };

  const handleToggleLockSelected = () => {
    if (!selectedEntry) return;
    const { region, point } = selectedEntry;
    const toggleLock = (pts: KeyformPoint[]) =>
      pts.map((p) => (p.id === point.id ? { ...p, locked: !p.locked } : p));

    onUpdatePose((prev) => {
      const rig = { ...prev.rig };
      if (region === 'rightEye' || region === 'leftEye') {
        const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
        rig[region] = {
          ...rig[region],
          [field]: { ...rig[region][field], points: toggleLock(rig[region][field].points) },
        };
      } else if (region === 'mouthShape') {
        const lib = getMouthShapeLibrary(prev);
        const locked = new Set(lib.lockedIds ?? []);
        if (locked.has(point.id)) locked.delete(point.id);
        else locked.add(point.id);
        rig.mouthShapes = { ...lib, lockedIds: [...locked] };
      } else {
        rig.mouth = { ...rig.mouth, points: toggleLock(rig.mouth.points) };
      }
      return { ...prev, rig };
    }, true);
  };

  // Universal Element Editor Actions
  const handleMoveElementZ = (elementId: string, direction: 'up' | 'down') => {
    onUpdatePose((prev) => {
      const sortedDesc = [...(prev.rig.elements ?? [])].sort((a, b) => b.zIndex - a.zIndex);
      const idx = sortedDesc.findIndex((e) => e.id === elementId);
      if (idx < 0) return prev;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= sortedDesc.length) return prev;

      const cur = sortedDesc[idx];
      const other = sortedDesc[swapIdx];

      // Enforce Z-index lock above eyelid ArtMesh (>= LASH_BOOSTER_MIN_Z)
      if (cur.zLockedAboveEyelid && other.zIndex < LASH_BOOSTER_MIN_Z) {
        onNotify(`«${cur.name}» er låst over øyelokket og må ligge øverst i elementlagene.`);
        return prev;
      }
      if (other.zLockedAboveEyelid && !cur.zLockedAboveEyelid && direction === 'up') {
        onNotify(`Kan ikke flytte over et Lash Booster-lag (låst øverst).`);
        return prev;
      }

      const nextElements = (prev.rig.elements ?? []).map((el) => {
        if (el.id === cur.id) return { ...el, zIndex: other.zIndex };
        if (el.id === other.id) return { ...el, zIndex: cur.zIndex };
        return el;
      });
      return { ...prev, rig: { ...prev.rig, elements: nextElements } };
    }, true);
  };

  // Layer list drag & drop: reassign the existing Z values (front-most first) in the new order, so stored
  // data stays compatible and every renderer (ArtMesh, Mikromimikk, Player) uses the same order.
  const handleReorderElements = (idsTopDown: string[]) => {
    const els = pose.rig.elements ?? [];
    const byId = new Map(els.map((e) => [e.id, e]));
    const ordered = idsTopDown.map((id) => byId.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e));
    if (ordered.length !== els.length) return;
    const firstUnlocked = ordered.findIndex((e) => !e.zLockedAboveEyelid);
    if (firstUnlocked >= 0 && ordered.slice(firstUnlocked).some((e) => e.zLockedAboveEyelid)) {
      onNotify('Lash Booster-lag er låst over øyelokket og må ligge øverst i elementlagene.');
      return;
    }
    const zs = els.map((e) => e.zIndex).sort((a, b) => b - a);
    for (let i = 1; i < zs.length; i++) if (zs[i] >= zs[i - 1]) zs[i] = zs[i - 1] - 1;
    const zById = new Map(ordered.map((e, i) => [e.id, zs[i]]));
    onUpdatePose((prev) => ({
      ...prev,
      rig: {
        ...prev.rig,
        elements: (prev.rig.elements ?? []).map((el) =>
          zById.has(el.id) ? { ...el, zIndex: zById.get(el.id)! } : el
        ),
      },
    }), true);
  };

  const handleDuplicateElement = (elementId: string) => {
    const src = (pose.rig.elements ?? []).find((e) => e.id === elementId);
    if (!src) return;
    const stamp = Date.now().toString(36).slice(-4);
    const copy: SceneElement = structuredClone(src);
    copy.id = `${src.id}_copy_${stamp}`;
    copy.name = `${src.name} (kopi)`;
    copy.zIndex = (pose.rig.elements ?? []).reduce((m, e) => Math.max(m, e.zIndex), 0) + 5;
    copy.protected = false;
    copy.origin = 'manual';
    onUpdatePose(
      (prev) => ({
        ...prev,
        rig: { ...prev.rig, elements: [...(prev.rig.elements ?? []), copy] },
      }),
      true
    );
    setSelectedElementId(copy.id);
    onNotify(`Dupliserte «${src.name}» som nytt elementlag øverst.`);
  };

  const handleDeleteElement = (elementId: string) => {
    const target = (pose.rig.elements ?? []).find((e) => e.id === elementId);
    if (!target || target.protected) return;
    onUpdatePose(
      (prev) => ({
        ...prev,
        rig: {
          ...prev.rig,
          elements: (prev.rig.elements ?? [])
            .filter((e) => e.id !== elementId)
            .map((e) => ({
              ...e,
              excludeElementIds: e.excludeElementIds.filter((id) => id !== elementId),
              revealWhenElementIds: e.revealWhenElementIds.filter((id) => id !== elementId),
            })),
        },
      }),
      true
    );
    setSelectedElementId(null);
    setSelectedPointId(null);
    onNotify(`Slettet elementet «${target.name}».`);
  };

  const handleAddElementIntermediateKeyform = () => {
    if (!selectedElement) return;
    const { element: nextEl, keyformId } = addElementIntermediateKeyform(selectedElement, t);
    updateSceneElement(selectedElement.id, () => nextEl, true);
    setActiveKeyformId(keyformId);
    onNotify(`La til kunstnerisk mellomform ved ${Math.round(t * 100)} %.`);
  };

  const handleRemoveElementIntermediateKeyform = (keyformId: string) => {
    if (!selectedElement) return;
    const nextEl = removeElementIntermediateKeyform(selectedElement, keyformId);
    updateSceneElement(selectedElement.id, () => nextEl, true);
    const fallback = getSortedKeyforms(nextEl)[0];
    if (fallback) {
      setActiveKeyformId(fallback.id);
      setT(fallback.t);
    }
    onNotify('Fjernet mellomform.');
  };

  const handleInsertElementPoint = () => {
    if (!selectedElement || selectedElement.locked) return;
    const ptIdx = selectedPointId
      ? selectedElement.points.findIndex((p) => p.id === selectedPointId)
      : -1;
    const edgeIdx = ptIdx >= 0 ? ptIdx : 0;
    const { element: nextEl, newPointId } = insertElementPointOnEdge(
      selectedElement,
      edgeIdx,
      activeElementKeyform?.id
    );
    updateSceneElement(selectedElement.id, () => nextEl, true);
    setSelectedPointId(newPointId);
    onNotify(`La til konturpunkt (${nextEl.points.length} punkter totalt).`);
  };

  const handleRemoveElementPoint = () => {
    if (!selectedElement || !selectedPointId || selectedElement.locked) return;
    const before = selectedElement.points.length;
    const nextEl = removeElementPoint(selectedElement, selectedPointId);
    if (nextEl.points.length === before) {
      onNotify('Punktet er låst eller elementet har minimum 3 punkter.');
      return;
    }
    updateSceneElement(selectedElement.id, () => nextEl, true);
    setSelectedPointId(null);
    onNotify(`Fjernet konturpunkt (${nextEl.points.length} punkter igjen).`);
  };

  const handleToggleLockElementPoint = () => {
    if (!selectedElement || !selectedPointId) return;
    updateSceneElement(
      selectedElement.id,
      (el) => ({
        ...el,
        points: el.points.map((p) =>
          p.id === selectedPointId ? { ...p, locked: !p.locked } : p
        ),
      }),
      true
    );
  };

  const handleScaleRegion = (sx: number, sy: number) => {
    if (calibrationKind === 'elements' && selectedElement && !selectedElement.locked) {
      const onlyKfId = regionScope === 'keyform' ? activeElementKeyform?.id : undefined;
      updateSceneElement(
        selectedElement.id,
        (el) => transformSceneElement(el, 0, 0, sx, sy, onlyKfId),
        true
      );
      return;
    }

    onUpdatePose((prev) => {
      const rig = { ...prev.rig };
      if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
        if (activeEye === 'right' || activeEye === 'both') {
          rig.rightEye = transformEyeRig(rig.rightEye, 0, 0, sx, sy);
        }
        if (activeEye === 'left' || activeEye === 'both') {
          rig.leftEye = transformEyeRig(rig.leftEye, 0, 0, sx, sy);
        }
      } else if (calibrationKind === 'gaze') {
        const avgS = (sx + sy) * 0.5;
        if (activeEye === 'right' || activeEye === 'both') {
          rig.rightEye = {
            ...rig.rightEye,
            irisRadius: clamp(rig.rightEye.irisRadius * avgS, 0.015, 0.075),
            maxGazeX: clamp(rig.rightEye.maxGazeX * sx, 0.004, 0.05),
            maxGazeY: clamp(rig.rightEye.maxGazeY * sy, 0.004, 0.036),
          };
        }
        if (activeEye === 'left' || activeEye === 'both') {
          rig.leftEye = {
            ...rig.leftEye,
            irisRadius: clamp(rig.leftEye.irisRadius * avgS, 0.015, 0.075),
            maxGazeX: clamp(rig.leftEye.maxGazeX * sx, 0.004, 0.05),
            maxGazeY: clamp(rig.leftEye.maxGazeY * sy, 0.004, 0.036),
          };
        }
      } else if (calibrationKind === 'mouthShape') {
        rig.mouthShapes = editMouthLibrary(prev, activeMouthShapeId, mouthShapeSource ? 'source' : editStage, (pts) =>
          transformPointRecord(pts, 0, 0, sx, sy)
        );
      } else {
        rig.mouth = {
          ...rig.mouth,
          radiusX: clamp(rig.mouth.radiusX * sx, 0.03, 0.2),
          radiusY: clamp(rig.mouth.radiusY * sy, 0.02, 0.12),
          points: transformPoints(rig.mouth.points, 0, 0, sx, sy),
        };
      }
      return { ...prev, rig };
    }, true);
  };

  const handleResetActiveRegion = () => {
    const def = createDefaultPoseA();
    onUpdatePose((prev) => {
      const rig = { ...prev.rig };
      if (calibrationKind === 'blink' || calibrationKind === 'heavyLid') {
        const field = calibrationKind === 'heavyLid' ? 'heavyLid' : 'blink';
        if (activeEye === 'right' || activeEye === 'both') {
          rig.rightEye = { ...rig.rightEye, [field]: def.rig.rightEye[field] };
        }
        if (activeEye === 'left' || activeEye === 'both') {
          rig.leftEye = { ...rig.leftEye, [field]: def.rig.leftEye[field] };
        }
      } else if (calibrationKind === 'gaze') {
        if (activeEye === 'right' || activeEye === 'both') {
          rig.rightEye = {
            ...rig.rightEye,
            irisCenter: def.rig.rightEye.irisCenter,
            irisRadius: def.rig.rightEye.irisRadius,
            maxGazeX: def.rig.rightEye.maxGazeX,
            maxGazeY: def.rig.rightEye.maxGazeY,
          };
        }
        if (activeEye === 'left' || activeEye === 'both') {
          rig.leftEye = {
            ...rig.leftEye,
            irisCenter: def.rig.leftEye.irisCenter,
            irisRadius: def.rig.leftEye.irisRadius,
            maxGazeX: def.rig.leftEye.maxGazeX,
            maxGazeY: def.rig.leftEye.maxGazeY,
          };
        }
      } else if (calibrationKind === 'elements') {
        rig.elements = def.rig.elements;
      } else if (calibrationKind === 'mouthShape') {
        // Reset the selected shape (and the shared rest mouth) to the measured defaults
        const def = createDefaultMouthShapeLibrary({ ...prev, rig: { ...prev.rig, mouthShape: undefined } });
        const lib = getMouthShapeLibrary(prev);
        const defShape = def.shapes.find((s) => s.id === activeMouthShapeId);
        rig.mouthShapes = {
          ...lib,
          restPoints: def.restPoints,
          shapes: lib.shapes.map((s) => (s.id === activeMouthShapeId && defShape ? defShape : s)),
        };
      } else {
        rig.mouth = def.rig.mouth;
      }
      return { ...prev, rig };
    }, true);
    if (calibrationKind === 'gaze') {
      setPreviewGaze({ x: 0, y: 0 });
      setT(0.5);
    } else if (calibrationKind === 'elements') {
      setSelectedElementId('el_brow_r');
      setActiveKeyformId('el_brow_r_target');
      setSelectedPointId(null);
    }
    onNotify('Aktiv region nullstilt til standardkalibrering.');
  };

  const activePointPos = selectedEntry ? getPointAtStage(selectedEntry.point, editStage) : null;

  const handleSelectElement = (id: string) => {
    const nextEl = (pose.rig.elements ?? []).find((e) => e.id === id) ?? null;
    setSelectedElementId(id);
    setSelectedPointId(null);
    if (nextEl) {
      const sorted = getSortedKeyforms(nextEl);
      const match = sorted.find((k) => Math.abs(k.t - t) < 0.05) ?? sorted[sorted.length - 1] ?? sorted[0];
      if (match) setActiveKeyformId(match.id);
      focusCamera('elements', activeEye, nextEl);
    }
  };

  // Baseline values for a left/right blendshape pair, read and written for the pressed side tag(s)
  const sidedBaseline = (rightKey: BlendshapeKey, leftKey: BlendshapeKey, side: EyeSelection) =>
    side === 'right'
      ? neutralBaseline[rightKey] ?? 0
      : side === 'left'
        ? neutralBaseline[leftKey] ?? 0
        : ((neutralBaseline[rightKey] ?? 0) + (neutralBaseline[leftKey] ?? 0)) * 0.5;
  const sidedPatch = (rightKey: BlendshapeKey, leftKey: BlendshapeKey, side: EyeSelection, val: number) => {
    const patch: Partial<Record<BlendshapeKey, number>> = {};
    if (side !== 'left') patch[rightKey] = val;
    if (side !== 'right') patch[leftKey] = val;
    return patch;
  };

  const selectedSide = getElementSide(selectedElement);
  const selectedIsBrow =
    !!selectedElement && (selectedElement.driver.type === 'browRight' || selectedElement.driver.type === 'browLeft');
  const counterpartElement = selectedElement ? findCounterpartElement(pose.rig.elements ?? [], selectedElement) : null;
  const browScope: EyeSelection =
    selectedIsBrow && selectedSide ? (elementSidesLinked && counterpartElement ? 'both' : selectedSide) : 'both';

  const sideScope: {
    title: string;
    value: EyeSelection | null;
    onChange?: (next: EyeSelection) => void;
    available?: { right: boolean; left: boolean };
    note: string;
  } = (() => {
    if (calibrationKind === 'blink' || calibrationKind === 'heavyLid' || calibrationKind === 'gaze') {
      const title =
        calibrationKind === 'blink' ? 'Øyelokk – blunk' : calibrationKind === 'heavyLid' ? 'Øyelokk – tungt lokk' : 'Iris og blikk';
      return {
        title,
        value: activeEye,
        onChange: (next) => {
          setActiveEye(next);
          setSelectedPointId(null);
          focusCamera(calibrationKind, next);
        },
        note:
          activeEye === 'both'
            ? 'Begge øyne er valgt: punkter, glidebrytere og nullstilling gjelder begge.'
            : `Bare ${activeEye === 'right' ? 'venstre' : 'høyre'} øye (i bildet) redigeres. Trykk den andre taggen for å ta med begge.`,
      };
    }
    if (calibrationKind === 'mouth' || calibrationKind === 'mouthShape') {
      return {
        title: calibrationKind === 'mouth' ? 'Munn (klassisk rigg)' : 'Munn',
        value: mouthSide,
        onChange: (next) => {
          setMouthSide(next);
          setSelectedPointId(null);
        },
        note:
          mouthSide === 'both'
            ? 'Munnen ligger midt i ansiktet. Begge sider er valgt: alle munnpunkter og smil i hvile kan endres.'
            : `Bare ${mouthSide === 'right' ? 'venstre' : 'høyre'} munnvik (i bildet): punktene på den siden og smil i hvile for den siden. Midtpunktene hører til begge.`,
      };
    }
    // Scene elements (brows and other layers)
    if (!selectedElement) {
      return { title: 'Ingen element valgt', value: null, note: 'Velg et element i lagslisten for å se verktøyene for det.' };
    }
    if (!selectedSide) {
      return {
        title: selectedElement.name,
        value: null,
        note: 'Elementet hører ikke til én side av ansiktet (midt eller hele bildet).',
      };
    }
    const other: EyeSide = selectedSide === 'right' ? 'left' : 'right';
    return {
      title: selectedElement.name,
      value: selectedIsBrow && elementSidesLinked && counterpartElement ? 'both' : selectedSide,
      available: { [selectedSide]: true, [other]: !!counterpartElement } as { right: boolean; left: boolean },
      onChange: (next) => {
        if (next === 'both' && selectedIsBrow) {
          setElementSidesLinked(true);
          return;
        }
        setElementSidesLinked(false);
        const target = next === 'both' ? other : next;
        if (target !== selectedSide && counterpartElement) handleSelectElement(counterpartElement.id);
      },
      note: selectedIsBrow
        ? elementSidesLinked && counterpartElement
          ? 'Begge bryn er valgt: maks utslag og bryn i hvile endres likt på begge.'
          : `Bare dette brynet (${selectedSide === 'right' ? 'venstre' : 'høyre'} i bildet). Trykk den andre taggen for å endre begge likt.`
        : counterpartElement
          ? `Elementet ligger på ${selectedSide === 'right' ? 'venstre' : 'høyre'} side. Trykk den andre taggen for å bytte til «${counterpartElement.name}».`
          : `Elementet ligger bare på ${selectedSide === 'right' ? 'venstre' : 'høyre'} side i bildet.`,
    };
  })();


  return (
    <div className="h-full flex flex-col bg-[#0B0D11] overflow-hidden">
      {/* Sub-Toolbar: Calibration Target · Eye · Keyform Stage · Tools · Undo/Redo */}
      <div className="shrink-0 border-b border-white/[0.08] bg-[#12151C] px-4 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Calibration target selector */}
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
            {(
              [
                { id: 'blink', label: 'Øyelokk: Blunk' },
                { id: 'heavyLid', label: 'Tungt lokk' },
                { id: 'gaze', label: 'Iris / Blikk' },
                { id: 'elements', label: 'Øyebryn & elementlag' },
                { id: 'mouthShape', label: 'Munn' },
              ] as { id: CalibrationTargetKind; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setExpressionMode(false);
                  setCalibrationKind(item.id);
                  setIsPlayingPreview(false);
                  if (item.id !== 'elements' && tool === 'draw') {
                    setTool('point');
                  }
                  if (item.id === 'gaze') {
                    setT(0.5);
                    setPreviewGaze({ x: 0, y: 0 });
                    setSelectedPointId(null);
                  }
                  focusCamera(item.id, activeEye);
                }}
                className={`px-2.5 py-1 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                  !expressionMode &&
                  (calibrationKind === item.id || (item.id === 'mouthShape' && calibrationKind === 'mouth'))
                    ? 'bg-[#191D26] text-[#F1F4F8]'
                    : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setExpressionMode(true);
                setIsPlayingPreview(false);
              }}
              className={`px-2.5 py-1 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                expressionMode
                  ? 'bg-[#E59A3C] text-[#0B0D11]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              Uttrykk (mål)
            </button>
          </div>

          {!expressionMode && (
            <>
          {/* Dynamic Stage / Preset Selector: Gaze presets | Arbitrary Element Keyforms | Start/Mid/Target */}
          {calibrationKind === 'gaze' ? (
            <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
              {(
                [
                  { label: 'Venstre', x: -1, y: 0 },
                  { label: 'Senter', x: 0, y: 0 },
                  { label: 'Høyre', x: 1, y: 0 },
                  { label: 'Opp', x: 0, y: -0.85 },
                  { label: 'Ned', x: 0, y: 0.85 },
                ] as { label: string; x: number; y: number }[]
              ).map((preset) => {
                const isActive =
                  Math.abs(previewGaze.x - preset.x) < 0.08 &&
                  Math.abs(previewGaze.y - preset.y) < 0.08;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setIsPlayingPreview(false);
                      setPreviewGaze({ x: preset.x, y: preset.y });
                      setT((preset.x + 1) * 0.5);
                    }}
                    className={`px-2.5 py-1 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#E59A3C] text-[#0B0D11]'
                        : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          ) : calibrationKind === 'elements' && selectedElement ? (
            <div className="flex items-center gap-1.5">
              <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
                {getSortedKeyforms(selectedElement).map((kf) => (
                  <button
                    key={kf.id}
                    type="button"
                    onClick={() => {
                      setActiveKeyformId(kf.id);
                      setIsPlayingPreview(false);
                      setT(kf.t);
                    }}
                    className={`px-2.5 py-1 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                      activeElementKeyform?.id === kf.id
                        ? 'bg-[#E59A3C] text-[#0B0D11]'
                        : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                    }`}
                  >
                    {kf.label}
                  </button>
                ))}
              </div>
              {t > 0.05 &&
                t < 0.95 &&
                !getSortedKeyforms(selectedElement).some((k) => Math.abs(k.t - t) < 0.03) && (
                  <button
                    type="button"
                    onClick={handleAddElementIntermediateKeyform}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#E59A3C] border border-[#E59A3C]/40 rounded-md whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                    Mellomform ({Math.round(t * 100)} %)
                  </button>
                )}
            </div>
          ) : (
            <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
              {(
                [
                  { id: 'start', label: 'Start 0 %' },
                  { id: 'mid', label: 'Mellom 50 %' },
                  { id: 'target', label: 'Mål 100 %' },
                ] as { id: KeyformStage; label: string }[]
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => handleSelectStage(st.id)}
                  className={`px-2.5 py-1 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                    editStage === st.id
                      ? 'bg-[#E59A3C] text-[#0B0D11]'
                      : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          )}
            </>
          )}
        </div>

        {/* Tools, Mirror, Layout, Undo/Redo */}
        {expressionMode ? (
          <div className="text-[11.5px] text-[#8E97A8]">
            Finjustering per uttrykk — lagres bare som forskyvninger på valgt uttrykk
          </div>
        ) : (
        <div className="flex items-center gap-2">
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
            <button
              type="button"
              onClick={() => setTool('point')}
              title="Punktredigering (klikk på kant for å sette inn punkt)"
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12px] rounded-[5px] transition-colors whitespace-nowrap ${
                tool === 'point' ? 'bg-[#191D26] text-[#F1F4F8]' : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <MousePointer2 className="w-3.5 h-3.5" aria-hidden="true" />
              Punkt
            </button>
            {calibrationKind === 'elements' && (
              <button
                type="button"
                onClick={() => {
                  setTool('draw');
                  setIsPlayingPreview(false);
                  setT(0);
                }}
                title="Tegn fri SVG-kontur for nytt element (bryn, hår, munn eller annen del)"
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12px] rounded-[5px] transition-colors whitespace-nowrap ${
                  tool === 'draw'
                    ? 'bg-[#E59A3C] text-[#0B0D11] font-medium'
                    : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                Tegn SVG-kontur
              </button>
            )}
            <button
              type="button"
              onClick={() => setTool('region')}
              title="Flytt eller skaler samlet"
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12px] rounded-[5px] transition-colors whitespace-nowrap ${
                tool === 'region' ? 'bg-[#191D26] text-[#F1F4F8]' : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <Move className="w-3.5 h-3.5" aria-hidden="true" />
              Region
            </button>
            <button
              type="button"
              onClick={() => setTool('pan')}
              title="Panorer lerret"
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12px] rounded-[5px] transition-colors whitespace-nowrap ${
                tool === 'pan' ? 'bg-[#191D26] text-[#F1F4F8]' : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              <Hand className="w-3.5 h-3.5" aria-hidden="true" />
              Panorer
            </button>
          </div>

          {(calibrationKind === 'blink' || calibrationKind === 'heavyLid' || calibrationKind === 'gaze') && (
            <button
              type="button"
              onClick={handleMirrorEyes}
              title="Speil kalibrering til motsatt øye (hjelpemiddel uten tvungen symmetri)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
              Speil
            </button>
          )}

          {/* Universal Base Pose vs Raw Original toggle */}
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
            <button
              type="button"
              onClick={() => setShowUniversalBasePose(true)}
              title="Vis lagret universell grunnposisjon i lerretet"
              className={`px-2 py-1 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                showUniversalBasePose
                  ? 'bg-[#E59A3C] text-[#0B0D11]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              Grunnposisjon
            </button>
            <button
              type="button"
              onClick={() => setShowUniversalBasePose(false)}
              title="Vis uendret rå originalillustrasjon (0 %)"
              className={`px-2 py-1 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                !showUniversalBasePose
                  ? 'bg-[#191D26] text-[#F1F4F8]'
                  : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              Rå original
            </button>
          </div>

          <button
            type="button"
            onClick={() => setViewLayout((v) => (v === 'single' ? 'quad' : 'single'))}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium rounded-md border transition-colors whitespace-nowrap ${
              viewLayout === 'quad'
                ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/50'
                : 'bg-[#191D26] text-[#F1F4F8] border-white/[0.08] hover:bg-[#212633]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
            {viewLayout === 'quad' ? 'Enkelt lerret' : '4-felts sammenligning'}
          </button>

          <div className="flex items-center gap-1 pl-1 border-l border-white/[0.08]">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title="Angre (Ctrl+Z)"
              aria-label="Angre"
              className="p-1.5 text-[#F1F4F8] disabled:text-[#8E97A8]/35 hover:bg-white/[0.06] rounded-md transition-colors"
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              title="Gjør om (Ctrl+Shift+Z)"
              aria-label="Gjør om"
              className="p-1.5 text-[#F1F4F8] disabled:text-[#8E97A8]/35 hover:bg-white/[0.06] rounded-md transition-colors"
            >
              <Redo2 className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleResetActiveRegion}
              title="Nullstill aktiv region"
              aria-label="Nullstill aktiv region"
              className="p-1.5 text-[#8E97A8] hover:text-[#F1F4F8] hover:bg-white/[0.06] rounded-md transition-colors"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        )}
      </div>

      {/* Main Content Area: Uttrykk (mål) mode OR normal Center Canvas + Bottom 5-Stop Strip | Right Inspector */}
      {expressionMode ? (
        <ExpressionMeshEditor
          pose={pose}
          assets={assets}
          onUpdatePose={onUpdatePose}
          onNotify={onNotify}
          expressionRequest={expressionRequest}
        />
      ) : (
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left/Center Column */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Viewport */}
          <div className="flex-1 min-h-0 relative bg-[#0B0D11] flex items-center justify-center p-4 overflow-hidden">
            {!assets ? (
              <div className="text-[13px] text-[#8E97A8]">Laster Pose A og 3×3 målbildeark…</div>
            ) : viewLayout === 'single' ? (
              <>
                <div className="relative h-full max-w-full aspect-square rounded-md border border-white/[0.08] bg-[#0F1218] overflow-hidden">
                  <canvas
                    ref={mainCanvasRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onWheel={handleWheel}
                    className={`w-full h-full block touch-none select-none ${
                      tool === 'pan'
                        ? 'cursor-grab active:cursor-grabbing'
                        : tool === 'region'
                          ? 'cursor-move'
                          : hoveredPointId
                            ? 'cursor-pointer'
                            : 'cursor-crosshair'
                    }`}
                  />

                  {/* Dedicated interactive SVG-path ElementEditor overlaid pixel-exact on the canvas */}
                  {calibrationKind === 'elements' && !previewBrowValues && !browRestValues && (
                    <ElementEditor
                      pose={pose}
                      assets={assets}
                      t={t}
                      zoom={zoom}
                      pan={pan}
                      cropRect={getCropRect(assets.width, assets.height, zoom, pan)}
                      tool={tool}
                      regionScope={regionScope}
                      selectedElement={selectedElement}
                      activeKeyformId={activeElementKeyform?.id ?? null}
                      selectedPointId={selectedPointId}
                      debug={debug}
                      onChangeTool={setTool}
                      onChangeRegionScope={setRegionScope}
                      onChangePan={setPan}
                      onChangeZoom={setZoom}
                      onChangeT={setT}
                      onStopPreview={() => setIsPlayingPreview(false)}
                      onSelectElement={(id, kfId) => {
                        setSelectedElementId(id);
                        if (kfId) setActiveKeyformId(kfId);
                        setSelectedPointId(null);
                      }}
                      onSelectPoint={setSelectedPointId}
                      onCreateElement={handleCreateElement}
                      onUpdateElement={updateSceneElement}
                      onScaleRegion={handleScaleRegion}
                      onNotify={onNotify}
                    />
                  )}
                </div>

                {/* Minimal Zoom Bar floating bottom-right of viewport */}
                <div className="absolute bottom-6 right-6 z-20 flex items-center gap-1 bg-[#12151C]/95 border border-white/[0.1] rounded-md p-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => clamp(z * 0.82, 1, 7))}
                    aria-label="Zoom ut"
                    className="p-1.5 text-[#8E97A8] hover:text-[#F1F4F8] rounded"
                  >
                    <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <span className="px-1.5 text-[11.5px] font-mono tabular-nums text-[#F1F4F8]">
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
                    className="px-2 py-1 text-[11px] text-[#8E97A8] hover:text-[#F1F4F8] border-l border-white/[0.08]"
                  >
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => focusCamera(calibrationKind, activeEye)}
                    className="px-2 py-1 text-[11px] text-[#E59A3C] hover:text-[#EEA94F] border-l border-white/[0.08] whitespace-nowrap"
                  >
                    Fokus
                  </button>
                </div>

                {/* Region transform helper bar when in Region tool for Eyelid / Mouth modes */}
                {calibrationKind !== 'elements' && tool === 'region' && (
                  <div className="absolute top-6 left-6 bg-[#12151C]/95 border border-white/[0.1] rounded-md px-3 py-2 flex flex-wrap items-center gap-3 text-[12px]">
                    <span className="text-[#8E97A8]">Dra for å flytte · Skaler:</span>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(0.96, 0.96)}
                      className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      -4 %
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(1.04, 1.04)}
                      className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      +4 %
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(1.04, 1)}
                      className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      Bredde +
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleRegion(1, 1.04)}
                      className="px-2 py-0.5 bg-[#191D26] hover:bg-[#212633] rounded text-[#F1F4F8] font-mono"
                    >
                      Høyde +
                    </button>
                  </div>
                )}
              </>
            ) : (
              /* 4-Panel Side-by-Side Quality Inspector */
              <div className="w-full h-full max-w-[920px] grid grid-cols-2 grid-rows-2 gap-3">
                {(calibrationKind === 'gaze'
                  ? [
                      { title: 'Original (Pose A)', sub: 'Hel figur' },
                      { title: 'Blikk venstre', sub: '-100 %' },
                      { title: 'Blikk høyre', sub: '+100 %' },
                      {
                        title: 'Aktivt blikk',
                        sub: `X ${Math.round(previewGaze.x * 100)} % · Y ${Math.round(previewGaze.y * 100)} %`,
                      },
                    ]
                  : [
                      { title: 'Original (Pose A)', sub: 'Hel figur' },
                      { title: 'Forstørret startform', sub: '0 %' },
                      {
                        title: 'Godkjent målbilde',
                        sub:
                          pose.targetExpressions.find((e) => e.id === debug.onionSkinTargetId)?.label ??
                          '100 %',
                      },
                      { title: 'Interpolert resultat', sub: `${Math.round(t * 100)} %` },
                    ]
                ).map((panel, idx) => (
                  <div
                    key={panel.title}
                    className="min-h-0 flex flex-col bg-[#12151C] border border-white/[0.08] rounded-md overflow-hidden"
                  >
                    <div className="px-3 py-1.5 border-b border-white/[0.06] flex items-center justify-between text-[11.5px]">
                      <span className="font-medium text-[#F1F4F8]">{panel.title}</span>
                      <span className="font-mono tabular-nums text-[#8E97A8]">{panel.sub}</span>
                    </div>
                    <div className="flex-1 min-h-0 flex items-center justify-center bg-[#0B0D11] p-1">
                      <canvas
                        ref={(el) => {
                          quadCanvasRefs.current[idx] = el;
                        }}
                        className="max-h-full max-w-full aspect-square object-contain"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Bottom 5-Stop Quality Gate Strip (0 / 25 / 50 / 75 / 100 %) */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#12151C] px-4 py-3 space-y-3">
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => setIsPlayingPreview((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {isPlayingPreview ? (
                  <>
                    <Pause className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                    Test overgang
                  </>
                )}
              </button>

              <div className="flex-1 min-w-[200px] flex items-center gap-3">
                <span className="text-[12px] text-[#8E97A8] whitespace-nowrap">
                  {calibrationKind === 'gaze' ? 'Blikksveip X' : 'Interpolering t'}
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={t}
                  onChange={(e) => {
                    const nextT = parseFloat(e.target.value);
                    setIsPlayingPreview(false);
                    setT(nextT);
                    if (calibrationKind === 'gaze') {
                      setPreviewGaze((g) => ({ ...g, x: (nextT - 0.5) * 2 }));
                    }
                  }}
                  className="studio-slider flex-1"
                  aria-label={
                    calibrationKind === 'gaze'
                      ? 'Horisontalt blikksveip venstre til høyre'
                      : 'Interpolering 0 til 100 prosent'
                  }
                />
                <span className="w-14 text-right font-mono tabular-nums text-[12.5px] font-medium text-[#F1F4F8]">
                  {calibrationKind === 'gaze'
                    ? `${previewGaze.x > 0.005 ? '+' : ''}${Math.round(previewGaze.x * 100)} %`
                    : `${Math.round(t * 100)} %`}
                </span>
              </div>

              {/* Mini Gaze Test under eyelid */}
              {(calibrationKind === 'blink' || calibrationKind === 'heavyLid') && (
                <div className="flex items-center gap-2 pl-3 border-l border-white/[0.08] text-[11.5px]">
                  <span className="text-[#8E97A8] whitespace-nowrap">Blikktest X</span>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={previewGaze.x}
                    onChange={(e) => setPreviewGaze((g) => ({ ...g, x: parseFloat(e.target.value) }))}
                    className="studio-slider w-20"
                    aria-label="Test horisontal irisbevegelse under øyelokket"
                  />
                  {(previewGaze.x !== 0 || previewGaze.y !== 0) && (
                    <button
                      type="button"
                      onClick={() => setPreviewGaze({ x: 0, y: 0 })}
                      className="text-[#E59A3C] hover:underline whitespace-nowrap"
                    >
                      Nullstill
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 5 synchronized inspection thumbnails */}
            <div className="grid grid-cols-5 gap-2.5">
              {QUALITY_STOPS.map((stopT, idx) => {
                const pct = Math.round(stopT * 100);
                const gazeLabels = ['Venstre', '-50 %', 'Senter', '+50 %', 'Høyre'];
                const isNear = Math.abs(t - stopT) < 0.03;
                const invCount = topologySummary.stopErrors[idx]?.inverted ?? 0;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      setIsPlayingPreview(false);
                      setT(stopT);
                      if (calibrationKind === 'gaze') {
                        setPreviewGaze((g) => ({ ...g, x: (stopT - 0.5) * 2 }));
                      } else if (calibrationKind === 'elements' && selectedElement) {
                        const match = getSortedKeyforms(selectedElement).find(
                          (k) => Math.abs(k.t - stopT) < 0.03
                        );
                        if (match) setActiveKeyformId(match.id);
                      } else {
                        if (stopT === 0) setEditStage('start');
                        else if (stopT === 0.5 && useMidKeyform) setEditStage('mid');
                        else if (stopT === 1) setEditStage('target');
                      }
                    }}
                    className={`group text-left bg-[#0B0D11] rounded-md overflow-hidden border transition-colors ${
                      invCount > 0
                        ? 'border-[#EF4444]'
                        : isNear
                          ? 'border-[#E59A3C]'
                          : 'border-white/[0.08] hover:border-white/[0.22]'
                    }`}
                  >
                    <div className="w-full h-[76px] overflow-hidden bg-[#0B0D11]">
                      <canvas
                        ref={(el) => {
                          stopCanvasRefs.current[idx] = el;
                        }}
                        className="w-full h-full object-cover block"
                      />
                    </div>
                    <div className="px-2 py-1 flex items-center justify-between text-[11px] border-t border-white/[0.06]">
                      <span className="font-mono tabular-nums font-medium text-[#F1F4F8]">
                        {calibrationKind === 'gaze' ? gazeLabels[idx] : `${pct} %`}
                      </span>
                      <span
                        className={
                          invCount > 0 ? 'text-[#EF4444] font-medium' : 'text-[#8E97A8]'
                        }
                      >
                        {invCount > 0 ? `${invCount} inv.` : 'OK'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Inspector Sidebar (292px) */}
        <aside className="w-[292px] shrink-0 border-l border-white/[0.08] bg-[#12151C] overflow-y-auto p-4 space-y-5">
          {/* Active element + side scope: everything below edits only this element on the pressed side(s) */}
          <section className="space-y-2 pb-4 border-b border-white/[0.08]">
            <div className="text-[10.5px] uppercase tracking-wide text-[#6B7385]">Aktivt element</div>
            <h2 className="text-[13px] font-semibold text-[#F1F4F8]">{sideScope.title}</h2>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#8E97A8]">Side i bildet</span>
              <SideTags value={sideScope.value} onChange={sideScope.onChange} available={sideScope.available} />
            </div>
            <p className="text-[11px] text-[#8E97A8] leading-snug">{sideScope.note}</p>
          </section>

          {/* Topology Health / Gaze Calibration Status */}
          <section className="space-y-2 pb-4 border-b border-white/[0.08]">
            <h2 className="text-[13px] font-semibold text-[#F1F4F8]">
              {calibrationKind === 'gaze' ? 'Iris og blikk-status' : 'Topologi og kvalitetsport'}
            </h2>
            {calibrationKind === 'gaze' ? (
              <div className="flex items-start gap-2 text-[12px] text-[#22C55E]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Uavhengig irislag klippet bak øyelokksåpningen. Dra grønt senterpunkt eller oransje radiuspunkt direkte i lerretet.
                </span>
              </div>
            ) : topologySummary.valid ? (
              <div className="flex items-start gap-2 text-[12px] text-[#22C55E]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Gyldig trekanttopologi på alle 5 kontrolltrinn (0–100 %). Ingen inverterte trekanter.
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-2 text-[12px] text-[#EF4444]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {topologySummary.totalInverted} trekantinversjon(er) oppdaget. Juster kryssende punkter i markert stadium.
                </span>
              </div>
            )}

            {(calibrationKind === 'blink' || calibrationKind === 'heavyLid') && (
              <div className="space-y-3 pt-2">
                <label className="flex items-center justify-between text-[12px] text-[#F1F4F8] cursor-pointer">
                  <span>Aktiver mellomform (50 %)</span>
                  <input
                    type="checkbox"
                    checked={useMidKeyform}
                    onChange={handleToggleMidKeyform}
                    className="accent-[#E59A3C] w-4 h-4 rounded"
                  />
                </label>

                <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#F1F4F8]">Øyevippe-styrke</span>
                    <span className="font-mono tabular-nums text-[11.5px] text-[#E59A3C]">
                      {Math.round(
                        ((activeEye === 'left'
                          ? pose.rig.leftEye.lashThickness
                          : pose.rig.rightEye.lashThickness) /
                          0.0068) *
                          100
                      )}{' '}
                      %
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.0036}
                    max={0.0115}
                    step={0.0002}
                    value={
                      activeEye === 'left'
                        ? pose.rig.leftEye.lashThickness
                        : pose.rig.rightEye.lashThickness
                    }
                    onChange={(e) => {
                      const nextThick = parseFloat(e.target.value);
                      onUpdatePose((prev) => {
                        const rig = { ...prev.rig };
                        if (activeEye === 'right' || activeEye === 'both') {
                          rig.rightEye = { ...rig.rightEye, lashThickness: nextThick };
                        }
                        if (activeEye === 'left' || activeEye === 'both') {
                          rig.leftEye = { ...rig.leftEye, lashThickness: nextThick };
                        }
                        return { ...prev, rig };
                      }, false);
                    }}
                    className="studio-slider w-full"
                    aria-label="Øyevippe-styrke gjennom hele blunket"
                  />
                </div>
              </div>
            )}
          </section>

          {/* Universal Resting Base Position Quick Calibration in ArtMesh Editor */}
          {(calibrationKind === 'mouthShape' || calibrationKind === 'mouth') && (
            <section className="space-y-3 pb-4 border-b border-white/[0.08]">
              <h2 className="text-[13px] font-semibold text-[#F1F4F8]">Munnformer</h2>
              <MouthShapePanel
                pose={pose}
                lib={mouthLib}
                selectedId={calibrationKind === 'mouth' ? '__classic' : activeMouthShapeId}
                onSelect={(id) => {
                  setSelectedPointId(null);
                  setIsPlayingPreview(false);
                  if (id === '__classic') {
                    setCalibrationKind('mouth');
                    return;
                  }
                  setCalibrationKind('mouthShape');
                  setSelectedMouthShapeId(id);
                }}
                sourceMode={mouthShapeSource}
                onSourceModeChange={(on) => {
                  setMouthShapeSource(on);
                  setIsPlayingPreview(false);
                  if (!on) return;
                  setT(1);
                  setEditStage('target');
                }}
                onChangeLibrary={(fn) =>
                  onUpdatePose((prev) => ({
                    ...prev,
                    rig: { ...prev.rig, mouthShapes: fn(getMouthShapeLibrary(prev)) },
                  }), true)
                }
              />
            </section>
          )}

          {(calibrationKind === 'blink' ||
            calibrationKind === 'heavyLid' ||
            calibrationKind === 'mouth' ||
            calibrationKind === 'mouthShape' ||
            (calibrationKind === 'elements' && selectedIsBrow)) && (
          <section className="space-y-3 pb-4 border-b border-white/[0.08]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[13px] font-semibold text-[#F1F4F8]">
                  Universell grunnposisjon (hvile)
                </h2>
                <p className="text-[11px] text-[#8E97A8]">
                  {customizedBaseGroups.length > 0
                    ? `Tilpasset: ${customizedBaseGroups.join(' · ')}`
                    : 'Rå original (0 %)'}
                </p>
              </div>
              {customizedBaseGroups.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onUpdatePose((prev) => applyUniversalBaselineToPose(prev, createRawZeroBaseline()), true);
                    onNotify('Tilbakestilt universell grunnposisjon til rå original (0 %).');
                  }}
                  className="text-[11px] text-[#8E97A8] hover:text-[#F1F4F8] whitespace-nowrap"
                >
                  Original (0 %)
                </button>
              )}
            </div>

            {/* Resting Eyelid Slider: only where the eyelids are the active element */}
            {(calibrationKind === 'blink' || calibrationKind === 'heavyLid') && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#F1F4F8]">Øyelokk i grunnposisjon (senk lokk)</span>
                <span className="font-mono tabular-nums text-[11.5px] text-[#E59A3C]">
                  {Math.round(sidedBaseline('eyeSquintRight', 'eyeSquintLeft', activeEye) * 100)}{' '}
                  %
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.8}
                step={0.01}
                value={sidedBaseline('eyeSquintRight', 'eyeSquintLeft', activeEye)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  updateUniversalBaselinePatch(sidedPatch('eyeSquintRight', 'eyeSquintLeft', activeEye, val));
                }}
                className="studio-slider w-full"
                aria-label="Øyelokk i grunnposisjon (senk øvre lokk)"
              />
            </div>
            )}

            {calibrationKind === 'elements' && selectedIsBrow && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#F1F4F8]">Øyebryn i grunnposisjon (senk bryn)</span>
                  <span className="font-mono tabular-nums text-[11.5px] text-[#E59A3C]">
                    {Math.round(sidedBaseline('browDownRight', 'browDownLeft', browScope) * 100)}{' '}
                    %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.75}
                  step={0.01}
                  value={sidedBaseline('browDownRight', 'browDownLeft', browScope)}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    updateUniversalBaselinePatch(sidedPatch('browDownRight', 'browDownLeft', browScope, val));
                    pulseBrowRestPreview();
                  }}
                  className="studio-slider w-full"
                  aria-label="Øyebryn i grunnposisjon"
                />
              </div>
            )}

            {(calibrationKind === 'mouth' || calibrationKind === 'mouthShape') && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#F1F4F8]">Munn / smil i grunnposisjon</span>
                  <span className="font-mono tabular-nums text-[11.5px] text-[#E59A3C]">
                    {Math.round(sidedBaseline('mouthSmileRight', 'mouthSmileLeft', mouthSide) * 100)}{' '}
                    %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={sidedBaseline('mouthSmileRight', 'mouthSmileLeft', mouthSide)}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    updateUniversalBaselinePatch(sidedPatch('mouthSmileRight', 'mouthSmileLeft', mouthSide, val));
                  }}
                  className="studio-slider w-full"
                  aria-label="Munn i grunnposisjon"
                />
              </div>
            )}


            {(calibrationKind === 'blink' || calibrationKind === 'heavyLid') && (
              <button
                type="button"
                onClick={handleBakeRestingLidIntoStartPoints}
                className="w-full px-2.5 py-1.5 text-[11.5px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
              >
                Overfør hvile-lokk til Start 0 %-punkter
              </button>
            )}
          </section>
          )}

          {/* Right Inspector Core: Gaze Inspector | Universal Element Editor | Eyelid/Mouth Control Point Inspector */}
          {calibrationKind === 'gaze' ? (
            <section className="space-y-4 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-[#F1F4F8]">Iris og øyebevegelse</h2>
                {(previewGaze.x !== 0 || previewGaze.y !== 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlayingPreview(false);
                      setPreviewGaze({ x: 0, y: 0 });
                      setT(0.5);
                    }}
                    className="text-[11.5px] text-[#E59A3C] hover:underline"
                  >
                    Sentrer blikk
                  </button>
                )}
              </div>

              {/* Live Gaze X & Y Sliders */}
              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#F1F4F8]">Blikkretning X (sideveis)</span>
                    <span className="font-mono tabular-nums text-[11.5px] text-[#E59A3C]">
                      {previewGaze.x > 0.005 ? '+' : ''}
                      {Math.round(previewGaze.x * 100)} %
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.02}
                    value={previewGaze.x}
                    onChange={(e) => {
                      const gx = parseFloat(e.target.value);
                      setIsPlayingPreview(false);
                      setPreviewGaze((g) => ({ ...g, x: gx }));
                      setT((gx + 1) * 0.5);
                    }}
                    className="studio-slider w-full"
                    aria-label="Horisontal blikkretning"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#F1F4F8]">Blikkretning Y (opp / ned)</span>
                    <span className="font-mono tabular-nums text-[11.5px] text-[#E59A3C]">
                      {previewGaze.y > 0.005 ? '+' : ''}
                      {Math.round(previewGaze.y * 100)} %
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.02}
                    value={previewGaze.y}
                    onChange={(e) => {
                      const gy = parseFloat(e.target.value);
                      setIsPlayingPreview(false);
                      setPreviewGaze((g) => ({ ...g, y: gy }));
                    }}
                    className="studio-slider w-full"
                    aria-label="Vertikal blikkretning"
                  />
                </div>
              </div>

              {/* Iris Geometry Calibration for Active Eye(s) */}
              {(() => {
                const primaryKey: 'rightEye' | 'leftEye' =
                  selectedPointId?.includes('_left') || activeEye === 'left' ? 'leftEye' : 'rightEye';
                const primaryEye = pose.rig[primaryKey];
                const eyeLabel =
                  activeEye === 'both'
                    ? primaryKey === 'rightEye'
                      ? 'Venstre øye i bilde (begge synkes for radius/utslag)'
                      : 'Høyre øye i bilde (begge synkes for radius/utslag)'
                    : primaryKey === 'rightEye'
                      ? 'Venstre øye (bilde)'
                      : 'Høyre øye (bilde)';

                const updateActiveIris = (
                  updater: (eye: BasePose['rig']['rightEye']) => BasePose['rig']['rightEye'],
                  record = false
                ) => {
                  onUpdatePose((prev) => {
                    const rig = { ...prev.rig };
                    if (activeEye === 'right' || activeEye === 'both') {
                      rig.rightEye = updater(rig.rightEye);
                    }
                    if (activeEye === 'left' || activeEye === 'both') {
                      rig.leftEye = updater(rig.leftEye);
                    }
                    return { ...prev, rig };
                  }, record);
                };

                return (
                  <div className="space-y-3 pt-3 border-t border-white/[0.06]">
                    <div className="text-[11.5px] text-[#8E97A8]">{eyeLabel}</div>

                    {/* Numeric Iris Center X / Y for primary eye */}
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[11px] text-[#8E97A8]">Iris-senter X</span>
                        <input
                          type="number"
                          step={0.001}
                          min={0.05}
                          max={0.95}
                          value={Number(primaryEye.irisCenter.x.toFixed(4))}
                          onChange={(e) => {
                            const nx = parseFloat(e.target.value);
                            if (!Number.isNaN(nx)) {
                              onUpdatePose((prev) => ({
                                ...prev,
                                rig: {
                                  ...prev.rig,
                                  [primaryKey]: {
                                    ...prev.rig[primaryKey],
                                    irisCenter: {
                                      x: clamp(nx, 0.05, 0.95),
                                      y: prev.rig[primaryKey].irisCenter.y,
                                    },
                                  },
                                },
                              }), true);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-[12px] font-mono tabular-nums bg-[#0B0D11] border border-white/[0.1] rounded text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-[#8E97A8]">Iris-senter Y</span>
                        <input
                          type="number"
                          step={0.001}
                          min={0.05}
                          max={0.95}
                          value={Number(primaryEye.irisCenter.y.toFixed(4))}
                          onChange={(e) => {
                            const ny = parseFloat(e.target.value);
                            if (!Number.isNaN(ny)) {
                              onUpdatePose((prev) => ({
                                ...prev,
                                rig: {
                                  ...prev.rig,
                                  [primaryKey]: {
                                    ...prev.rig[primaryKey],
                                    irisCenter: {
                                      x: prev.rig[primaryKey].irisCenter.x,
                                      y: clamp(ny, 0.05, 0.95),
                                    },
                                  },
                                },
                              }), true);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-[12px] font-mono tabular-nums bg-[#0B0D11] border border-white/[0.1] rounded text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                        />
                      </label>
                    </div>

                    {/* Iris Radius */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-[#F1F4F8]">Iris-radius</span>
                        <span className="font-mono tabular-nums text-[11.5px] text-[#8E97A8]">
                          {(primaryEye.irisRadius * 100).toFixed(2)} %
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.016}
                        max={0.068}
                        step={0.0005}
                        value={primaryEye.irisRadius}
                        onChange={(e) => {
                          const r = parseFloat(e.target.value);
                          updateActiveIris((eye) => ({ ...eye, irisRadius: r }), false);
                        }}
                        className="studio-slider w-full"
                        aria-label="Iris-radius"
                      />
                    </div>

                    {/* Max Gaze X */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-[#F1F4F8]">Maks blikkutslag X</span>
                        <span className="font-mono tabular-nums text-[11.5px] text-[#8E97A8]">
                          {(primaryEye.maxGazeX * 100).toFixed(2)} %
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.005}
                        max={0.045}
                        step={0.0005}
                        value={primaryEye.maxGazeX}
                        onChange={(e) => {
                          const mx = parseFloat(e.target.value);
                          updateActiveIris((eye) => ({ ...eye, maxGazeX: mx }), false);
                        }}
                        className="studio-slider w-full"
                        aria-label="Maksimalt horisontalt blikkutslag"
                      />
                    </div>

                    {/* Max Gaze Y */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-[#F1F4F8]">Maks blikkutslag Y</span>
                        <span className="font-mono tabular-nums text-[11.5px] text-[#8E97A8]">
                          {(primaryEye.maxGazeY * 100).toFixed(2)} %
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.004}
                        max={0.032}
                        step={0.0005}
                        value={primaryEye.maxGazeY}
                        onChange={(e) => {
                          const my = parseFloat(e.target.value);
                          updateActiveIris((eye) => ({ ...eye, maxGazeY: my }), false);
                        }}
                        className="studio-slider w-full"
                        aria-label="Maksimalt vertikalt blikkutslag"
                      />
                    </div>
                  </div>
                );
              })()}
            </section>
          ) : calibrationKind === 'elements' ? (
            <ElementInspectorPanel
              pose={pose}
              selectedElement={selectedElement}
              activeKeyformId={activeElementKeyform?.id ?? null}
              selectedPointId={selectedPointId}
              currentT={t}
              isDrawing={tool === 'draw'}
              onSelectElement={handleSelectElement}
              onStartDrawElement={() => {
                setTool('draw');
                setIsPlayingPreview(false);
                setT(0);
              }}
              onSelectKeyform={(kfId, kfT) => {
                setActiveKeyformId(kfId);
                setIsPlayingPreview(false);
                setT(kfT);
              }}
              onAddIntermediateKeyform={handleAddElementIntermediateKeyform}
              onRemoveIntermediateKeyform={handleRemoveElementIntermediateKeyform}
              onSyncKeyformsToAll={handleSyncElementKeyforms}
              onUpdateElement={updateSceneElement}
              onMoveElementZ={handleMoveElementZ}
              onReorderElements={handleReorderElements}
              previewBrowValues={previewBrowValues}
              previewBrowPhase={previewBrowMode === 'anim' ? browPhase : 1}
              onPreviewBrowValues={setPreviewBrowValues}
              browRangeLinked={elementSidesLinked}
              onDuplicateElement={handleDuplicateElement}
              onDeleteElement={handleDeleteElement}
              onInsertPointOnSelectedEdge={handleInsertElementPoint}
              onRemoveSelectedPoint={handleRemoveElementPoint}
              onToggleLockSelectedPoint={handleToggleLockElementPoint}
              onUpdateSelectedPointCoords={(pos) => {
                if (selectedElement && activeElementKeyform && selectedPointId) {
                  updateElementPointCoords(
                    selectedElement.id,
                    activeElementKeyform.id,
                    selectedPointId,
                    pos,
                    true
                  );
                }
              }}
            />
          ) : (
            <section className="space-y-3 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-[#F1F4F8]">Kontrollpunkt</h2>
                <span className="text-[11.5px] font-mono text-[#8E97A8]">
                  {editStage === 'start' ? 'Start 0 %' : editStage === 'mid' ? 'Midt 50 %' : 'Mål 100 %'}
                </span>
              </div>

              {selectedEntry && activePointPos ? (
                <div className="space-y-3">
                  <div>
                    <div className="text-[12.5px] font-medium text-[#F1F4F8]">
                      {selectedEntry.point.label}
                    </div>
                    <div className="text-[11.5px] text-[#8E97A8] font-mono">
                      ID: {selectedEntry.point.id} · {selectedEntry.point.role}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#8E97A8]">X (normalisert)</span>
                      <input
                        type="number"
                        step={0.001}
                        min={0.01}
                        max={0.99}
                        disabled={selectedEntry.point.locked}
                        value={Number(activePointPos.x.toFixed(4))}
                        onChange={(e) => {
                          const nx = parseFloat(e.target.value);
                          if (!Number.isNaN(nx)) {
                            updatePointCoords(
                              selectedEntry.region,
                              selectedEntry.point.id,
                              { x: clamp(nx, 0.01, 0.99), y: activePointPos.y },
                              true
                            );
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-[12px] font-mono tabular-nums bg-[#0B0D11] border border-white/[0.1] rounded text-[#F1F4F8] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#8E97A8]">Y (normalisert)</span>
                      <input
                        type="number"
                        step={0.001}
                        min={0.01}
                        max={0.99}
                        disabled={selectedEntry.point.locked}
                        value={Number(activePointPos.y.toFixed(4))}
                        onChange={(e) => {
                          const ny = parseFloat(e.target.value);
                          if (!Number.isNaN(ny)) {
                            updatePointCoords(
                              selectedEntry.region,
                              selectedEntry.point.id,
                              { x: activePointPos.x, y: clamp(ny, 0.01, 0.99) },
                              true
                            );
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-[12px] font-mono tabular-nums bg-[#0B0D11] border border-white/[0.1] rounded text-[#F1F4F8] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleToggleLockSelected}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                    >
                      {selectedEntry.point.locked ? (
                        <>
                          <Unlock className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                          Lås opp
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5 text-[#8E97A8]" aria-hidden="true" />
                          Lås punkt
                        </>
                      )}
                    </button>

                    {(calibrationKind === 'blink' || calibrationKind === 'heavyLid') && (
                      <button
                        type="button"
                        onClick={handleDeleteSelectedPoint}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-[#191D26] hover:bg-[#EF4444]/15 text-[#8E97A8] hover:text-[#EF4444] border border-white/[0.08] rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Fjern
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[12px] text-[#8E97A8]">
                  Klikk på et kontrollpunkt i lerretet for å inspisere, låse eller finjustere koordinater.
                </p>
              )}

              {(calibrationKind === 'blink' || calibrationKind === 'heavyLid') && (
                <button
                  type="button"
                  onClick={handleInsertPoint}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Legg til punkt på øyelokk-kurven
                </button>
              )}
            </section>
          )}

          {/* Onion Skin Target Alignment Overlay */}
          <section className="space-y-3 pb-4 border-b border-white/[0.08]">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-[#F1F4F8]">
                Mål-overlegg (Onion Skin)
              </h2>
              <span className="font-mono tabular-nums text-[11.5px] text-[#8E97A8]">
                {Math.round(debug.onionSkinOpacity * 100)} %
              </span>
            </div>

            {calibrationKind === 'mouthShape' ? (
              <p className="text-[11.5px] text-[#8E97A8] leading-snug">
                Viser kildebildet til valgt munnform: {selectedMouthShape ? describeShapeSource(pose, selectedMouthShape.source).label : '–'}
              </p>
            ) : (
            <select
              value={debug.onionSkinTargetId}
              onChange={(e) =>
                setDebug((d) => ({ ...d, onionSkinTargetId: e.target.value }))
              }
              aria-label="Velg målbilde for overlegg"
              className="w-full px-2.5 py-1.5 text-[12.5px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
            >
              {pose.targetExpressions.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {exp.label}
                </option>
              ))}
            </select>
            )}

            <input
              type="range"
              min={0}
              max={0.9}
              step={0.05}
              value={debug.onionSkinOpacity}
              onChange={(e) =>
                setDebug((d) => ({ ...d, onionSkinOpacity: parseFloat(e.target.value) }))
              }
              className="studio-slider w-full"
              aria-label="Opasitet for mål-overlegg"
            />
            <p className="text-[11.5px] text-[#8E97A8] leading-snug">
              Skru opp opasiteten for å legge Mål 100 %-punktene eksakt oppå det kunstnerisk godkjente målbildet.
            </p>
          </section>

          {/* Debug & Visualization Layers */}
          <section className="space-y-2.5">
            <h2 className="text-[13px] font-semibold text-[#F1F4F8] flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-[#8E97A8]" aria-hidden="true" />
              Feilsøkingslag
            </h2>
            {(
              [
                { key: 'wireframe', label: 'Trådnett (ArtMesh)' },
                { key: 'controlPoints', label: 'Kontrollpunkter og baner' },
                { key: 'elementsOverlay', label: 'Elementkonturer' },
                { key: 'eyelidMask', label: 'Aktiv øyelokksmaske' },
                { key: 'irisZone', label: 'Irissone (under lokk)' },
                { key: 'protectedZones', label: 'Beskyttede soner (hår/skuldre)' },
                { key: 'topologyAlerts', label: 'Trekantinversjonsvarsel' },
              ] as { key: keyof DebugOverlayOptions; label: string }[]
            )
              .filter((item) => {
                // Only layers that belong to the active element
                const eyes = calibrationKind === 'blink' || calibrationKind === 'heavyLid' || calibrationKind === 'gaze';
                if (item.key === 'eyelidMask') return eyes;
                if (item.key === 'irisZone') return calibrationKind === 'gaze';
                if (item.key === 'elementsOverlay' || item.key === 'protectedZones') return calibrationKind === 'elements';
                if (item.key === 'topologyAlerts') return calibrationKind !== 'gaze';
                return true;
              })
              .map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between text-[12.5px] text-[#F1F4F8]/90 cursor-pointer py-0.5"
              >
                <span>{item.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(debug[item.key])}
                  onChange={() =>
                    setDebug((d) => ({ ...d, [item.key]: !d[item.key] }))
                  }
                  className="accent-[#E59A3C] w-4 h-4 rounded"
                />
              </label>
            ))}
          </section>
        </aside>
      </div>
      )}
    </div>
  );
}

/** Average x of the rest positions: the vertical midline of a centred element such as the mouth. */
function pointsCenterX(points: KeyformPoint[]): number {
  if (points.length === 0) return 0.5;
  return points.reduce((acc, p) => acc + p.start.x, 0) / points.length;
}

/** Points on the midline belong to both sides. 'right' (anatomical) is the left half of the image. */
function pointOnSide(p: KeyformPoint, centerX: number, side: EyeSelection): boolean {
  if (side === 'both') return true;
  const dx = p.start.x - centerX;
  if (Math.abs(dx) < 0.004) return true;
  return side === 'right' ? dx < 0 : dx > 0;
}

/** Which side of the face a scene element belongs to, from its driver or parent binding. */
function getElementSide(el: SceneElement | null | undefined): EyeSide | null {
  if (!el) return null;
  if (el.driver.type === 'browRight') return 'right';
  if (el.driver.type === 'browLeft') return 'left';
  const key = el.driver.type === 'blendshape' ? el.driver.blendshapeKey ?? '' : '';
  if (/Right$/.test(key)) return 'right';
  if (/Left$/.test(key)) return 'left';
  const parent = el.parentBinding?.target ?? 'none';
  if (parent === 'eyelidRight' || parent === 'irisRight') return 'right';
  if (parent === 'eyelidLeft' || parent === 'irisLeft') return 'left';
  const blink = el.vectorStyle?.followEyeBlink;
  if (blink === 'right' || blink === 'left') return blink;
  return null;
}

/** Same kind of element on the other side (brow ↔ brow), if there is one. */
function findCounterpartElement(elements: SceneElement[], el: SceneElement): SceneElement | null {
  const side = getElementSide(el);
  if (!side) return null;
  const other: EyeSide = side === 'right' ? 'left' : 'right';
  const isBrow = el.driver.type === 'browRight' || el.driver.type === 'browLeft';
  if (isBrow) {
    return elements.find((x) => x.id !== el.id && x.driver.type === (other === 'right' ? 'browRight' : 'browLeft')) ?? null;
  }
  const key = el.driver.type === 'blendshape' ? el.driver.blendshapeKey ?? '' : '';
  if (key) {
    const otherKey = key.replace(/(Right|Left)$/, other === 'right' ? 'Right' : 'Left');
    const hit = elements.find((x) => x.id !== el.id && x.driver.type === 'blendshape' && x.driver.blendshapeKey === otherKey);
    if (hit) return hit;
  }
  return elements.find((x) => x.id !== el.id && getElementSide(x) === other && x.textureSource === el.textureSource) ?? null;
}

/**
 * Side tags in image orientation. A pressed (orange) tag is in scope for every edit in the panel;
 * both pressed means the edit applies to both sides. The last pressed tag cannot be released.
 */
function SideTags({
  value,
  onChange,
  available = { right: true, left: true },
}: {
  value: EyeSelection | null;
  onChange?: (next: EyeSelection) => void;
  available?: { right: boolean; left: boolean };
}) {
  const on = (side: EyeSide) => value === 'both' || value === side;
  const toggle = (side: EyeSide) => {
    if (!onChange || !available[side]) return;
    const other: EyeSide = side === 'right' ? 'left' : 'right';
    if (on(side)) {
      if (value === 'both') onChange(other);
      return;
    }
    onChange(on(other) && available[other] ? 'both' : side);
  };
  const tags: { side: EyeSide; label: string }[] = [
    { side: 'right', label: 'Venstre' },
    { side: 'left', label: 'Høyre' },
  ];
  return (
    <div className="flex items-center gap-1.5">
      {tags.map(({ side, label }) => {
        const active = value !== null && on(side);
        const enabled = Boolean(onChange) && available[side];
        return (
          <button
            key={side}
            type="button"
            aria-pressed={active}
            disabled={!enabled}
            onClick={() => toggle(side)}
            title={`${label} side i bildet`}
            className={`px-2.5 py-1 text-[11.5px] font-semibold rounded-full border transition-colors ${
              active
                ? 'bg-[#E59A3C] text-[#0B0D11] border-[#E59A3C]'
                : enabled
                  ? 'bg-transparent text-[#8E97A8] border-white/[0.16] hover:text-[#F1F4F8] hover:border-[#E59A3C]/60'
                  : 'bg-transparent text-[#4B5263] border-white/[0.06] cursor-not-allowed'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Inspector block for Munnformer: pick a shape, its pixel source, driver range and blending. */
function MouthShapePanel({
  pose,
  lib,
  selectedId,
  onSelect,
  sourceMode,
  onSourceModeChange,
  onChangeLibrary,
}: {
  pose: BasePose;
  lib: MouthShapeLibrary;
  selectedId: string;
  onSelect: (id: string) => void;
  sourceMode: boolean;
  onSourceModeChange: (on: boolean) => void;
  onChangeLibrary: (fn: (lib: MouthShapeLibrary) => MouthShapeLibrary) => void;
}) {
  const shape = lib.shapes.find((s) => s.id === selectedId);
  const patchShape = (patch: Partial<MouthShapeDef>) =>
    onChangeLibrary((l) => ({ ...l, shapes: l.shapes.map((s) => (s.id === selectedId ? { ...s, ...patch } : s)) }));
  const exprSources = (pose.emotionExpressions ?? []).filter((e) => e.targetImage?.imageId);
  const sourceValue = shape ? (shape.source.kind === 'sheet' ? `sheet:${shape.source.targetId}` : `expr:${shape.source.expressionId}`) : '';
  const src = shape ? describeShapeSource(pose, shape.source) : null;
  const inputCls =
    'w-full bg-[#0B0D11] border border-white/[0.08] rounded-md px-2 py-1 text-[12px] text-[#F1F4F8]';
  const num = (v: number | undefined) => (v === undefined ? '' : String(Math.round(v * 100)));
  return (
    <div className="space-y-2.5">
      <label className="block space-y-1">
        <span className="text-[12px] text-[#F1F4F8]">Munnform</span>
        <select value={selectedId} onChange={(e) => onSelect(e.target.value)} className={inputCls}>
          {lib.shapes.map((s) => {
            const d = describeShapeSource(pose, s.source);
            return (
              <option key={s.id} value={s.id}>
                {s.label}
                {!s.enabled ? ' (av)' : !d.available ? ' (mangler bilde)' : ''}
              </option>
            );
          })}
          <option value="__classic">Klassisk munnrigg (gammel)</option>
        </select>
      </label>

      {!shape ? (
        <p className="text-[11.5px] leading-snug text-[#8E97A8]">
          Den gamle munnriggen (9 punkter) brukes bare når en munnform mangler bilde, og for poser uten målark.
        </p>
      ) : (
        <>
          <p className="text-[11.5px] leading-snug text-[#8E97A8]">
            Ekte munnpiksler fra et bilde av samme figur, lagt på med ArtMesh. Start 0 % = munnen i ro (felles for alle
            former), Mål 100 % = maks for denne formen.
          </p>
          <div className="grid grid-cols-[1fr_auto] gap-2 items-center">
            <input
              value={shape.label}
              onChange={(e) => patchShape({ label: e.target.value })}
              className={inputCls}
              aria-label="Navn på munnform"
            />
            <label className="flex items-center gap-1.5 text-[12px] text-[#F1F4F8]">
              <input
                type="checkbox"
                checked={shape.enabled}
                onChange={() => patchShape({ enabled: !shape.enabled })}
                className="accent-[#E59A3C] w-4 h-4"
              />
              På
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-[12px] text-[#F1F4F8]">Pikslene hentes fra</span>
            <select
              value={sourceValue}
              onChange={(e) => {
                const [kind, id] = e.target.value.split(':');
                patchShape({ source: kind === 'sheet' ? { kind: 'sheet', targetId: id } : { kind: 'expression', expressionId: id } });
              }}
              className={inputCls}
            >
              {src && !src.available && <option value={sourceValue}>{src.label} (mangler)</option>}
              <optgroup label="Målbilder (uttrykk)">
                {exprSources.map((e) => (
                  <option key={e.id} value={`expr:${e.id}`}>
                    {e.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Målark (justert)">
                {pose.targetExpressions.map((t) => (
                  <option key={t.id} value={`sheet:${t.id}`}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <div className="space-y-1">
            <span className="text-[12px] text-[#F1F4F8]">Styres av (Mikromimikk)</span>
            <div className="grid grid-cols-[1fr_52px_52px] gap-1.5 items-center">
              <select
                value={shape.driver.key}
                onChange={(e) => patchShape({ driver: { ...shape.driver, key: e.target.value as MouthDriverKey } })}
                className={inputCls}
              >
                {(Object.keys(MOUTH_DRIVER_LABELS) as MouthDriverKey[]).map((k) => (
                  <option key={k} value={k}>
                    {MOUTH_DRIVER_LABELS[k]}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                max={100}
                value={num(shape.driver.from)}
                onChange={(e) => patchShape({ driver: { ...shape.driver, from: Math.min(1, Math.max(0, Number(e.target.value) / 100)) } })}
                className={inputCls}
                aria-label="Starter ved (%)"
                title="Starter ved (%)"
              />
              <input
                type="number"
                min={0}
                max={100}
                value={num(shape.driver.to)}
                onChange={(e) => patchShape({ driver: { ...shape.driver, to: Math.min(1, Math.max(0, Number(e.target.value) / 100)) } })}
                className={inputCls}
                aria-label="Full ved (%)"
                title="Full ved (%)"
              />
            </div>
            <p className="text-[11px] text-[#8E97A8]">
              Formen starter ved {num(shape.driver.from)} % og er full ved {num(shape.driver.to)} %
              {shape.driver.fadeFrom !== undefined ? `, og viker for neste form fra ${num(shape.driver.fadeFrom)} %` : ''}.
              Sterkeste form vinner, så formene krysstoner raskt.
            </p>
          </div>
          <div className="flex items-center p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
            {[
              { on: false, label: 'Plassering på figuren' },
              { on: true, label: 'Kildepunkter i bildet' },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => onSourceModeChange(opt.on)}
                className={`flex-1 px-2 py-1 text-[11.5px] font-medium rounded-[5px] transition-colors ${
                  sourceMode === opt.on ? 'bg-[#191D26] text-[#F1F4F8]' : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {sourceMode && (
            <p className="text-[11px] leading-snug text-[#E59A3C]">
              Dra punktene til leppekanten i kildebildet: ytre kontur, munnviker og øvre/nedre kant av åpningen.
            </p>
          )}
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => {
                const id = `ms_${Math.random().toString(36).slice(2, 7)}`;
                onChangeLibrary((l) => ({
                  ...l,
                  shapes: [
                    ...l.shapes,
                    { ...shape, id, label: `${shape.label} (kopi)`, driver: { ...shape.driver } },
                  ],
                }));
                onSelect(id);
              }}
              className="flex-1 px-2 py-1 text-[11.5px] bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md"
            >
              Ny form (kopi)
            </button>
            <button
              type="button"
              disabled={lib.shapes.length <= 1}
              onClick={() => {
                const next = lib.shapes.find((s) => s.id !== selectedId);
                onChangeLibrary((l) => ({ ...l, shapes: l.shapes.filter((s) => s.id !== selectedId) }));
                if (next) onSelect(next.id);
              }}
              className="flex-1 px-2 py-1 text-[11.5px] bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md disabled:opacity-40"
            >
              Slett form
            </button>
          </div>
        </>
      )}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-[#F1F4F8]">Myk overgang (hudring)</span>
          <span className="font-mono tabular-nums text-[11.5px] text-[#E59A3C]">{lib.blendRing.toFixed(2)}×</span>
        </div>
        <input
          type="range"
          min={1.4}
          max={2.6}
          step={0.05}
          value={lib.blendRing}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            onChangeLibrary((l) => ({ ...l, blendRing: v }));
          }}
          className="studio-slider w-full"
          aria-label="Myk overgang rundt munnen"
        />
      </div>
    </div>
  );
}
