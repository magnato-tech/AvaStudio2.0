import {
  BasePose,
  BlendshapeKey,
  BlendshapeValues,
  EmotionElementGroup,
  EmotionExpression,
  ExpressionMeshOffsets,
  ExpressionRenderOverlay,
  EyeKeyformSet,
  EyeRig,
  SceneElement,
  Vec2,
} from '../types/studio';
import { clamp, evaluatePointMap, signedTriangleArea } from './mathMesh';
import { evaluateElementPointMap } from './elementMesh';
import { computeElementStatesFromBlendshapes } from './elementRenderer';

export interface RigPointSnapshot {
  elements: Record<string, Record<string, Vec2>>;
  eyes: {
    right: Record<string, Vec2>;
    left: Record<string, Vec2>;
  };
  iris: {
    right: Vec2;
    left: Vec2;
  };
  mouth: Record<string, Vec2>;
}

export function getRetargetGain(pose: BasePose, key: BlendshapeKey): number {
  const cfg = pose.retargeting.find((r) => r.key === key);
  return cfg ? cfg.gain : 1;
}

export function getRetargetBaseline(pose: BasePose, key: BlendshapeKey): number {
  const cfg = pose.retargeting.find((r) => r.key === key);
  return cfg ? cfg.baseline : 0;
}

/**
 * Maps a SceneElement to its anatomical EmotionElementGroup so expression mesh offsets
 * and per-group timing apply consistently in both the editor and renderer.
 */
export function getElementGroup(el: SceneElement): EmotionElementGroup {
  const idLower = el.id.toLowerCase();
  const nameLower = el.name.toLowerCase();

  // Eyelids / Lash Booster / lid layers
  if (
    el.textureSource === 'vectorLash' ||
    el.zLockedAboveEyelid ||
    el.parentBinding?.target === 'eyelidRight' ||
    el.parentBinding?.target === 'eyelidLeft' ||
    (el.driver.type === 'blendshape' &&
      (el.driver.blendshapeKey?.startsWith('eyeBlink') ||
        el.driver.blendshapeKey?.startsWith('eyeSquint') ||
        el.driver.blendshapeKey?.startsWith('eyeWide'))) ||
    idLower.includes('lash') ||
    idLower.includes('lid') ||
    nameLower.includes('lash') ||
    nameLower.includes('vippe') ||
    nameLower.includes('lokk')
  ) {
    return 'eyelids';
  }

  // Brows + brow skin reconstruction layers
  if (
    el.driver.type === 'browRight' ||
    el.driver.type === 'browLeft' ||
    (el.driver.type === 'blendshape' && el.driver.blendshapeKey?.startsWith('brow')) ||
    idLower.includes('brow') ||
    idLower.includes('bryn') ||
    nameLower.includes('brow') ||
    nameLower.includes('bryn') ||
    el.revealWhenElementIds.some(
      (rid) => rid.toLowerCase().includes('brow') || rid.toLowerCase().includes('bryn')
    )
  ) {
    return 'brows';
  }

  // Gaze / iris-bound layers
  if (
    el.parentBinding?.target === 'irisRight' ||
    el.parentBinding?.target === 'irisLeft' ||
    (el.driver.type === 'blendshape' && el.driver.blendshapeKey?.startsWith('eyeLook')) ||
    idLower.includes('iris') ||
    nameLower.includes('iris')
  ) {
    return 'gaze';
  }

  // Mouth layers
  if (
    (el.driver.type === 'blendshape' &&
      (el.driver.blendshapeKey?.startsWith('mouth') || el.driver.blendshapeKey === 'jawOpen')) ||
    idLower.includes('mouth') ||
    idLower.includes('munn') ||
    idLower.includes('lip') ||
    nameLower.includes('mouth') ||
    nameLower.includes('munn') ||
    nameLower.includes('leppe')
  ) {
    return 'mouth';
  }

  return 'cheeks';
}

export function hasAnyMeshOffsets(offsets?: ExpressionMeshOffsets): boolean {
  if (!offsets) return false;
  if (offsets.elements) {
    for (const pts of Object.values(offsets.elements)) {
      if (!pts) continue;
      for (const d of Object.values(pts)) {
        if (d && (Math.abs(d.x) > 1e-6 || Math.abs(d.y) > 1e-6)) return true;
      }
    }
  }
  if (offsets.eyes) {
    for (const sidePts of [offsets.eyes.right, offsets.eyes.left]) {
      if (!sidePts) continue;
      for (const d of Object.values(sidePts)) {
        if (d && (Math.abs(d.x) > 1e-6 || Math.abs(d.y) > 1e-6)) return true;
      }
    }
  }
  if (offsets.iris) {
    for (const d of [offsets.iris.right, offsets.iris.left]) {
      if (d && (Math.abs(d.x) > 1e-6 || Math.abs(d.y) > 1e-6)) return true;
    }
  }
  if (offsets.mouth) {
    for (const d of Object.values(offsets.mouth)) {
      if (d && (Math.abs(d.x) > 1e-6 || Math.abs(d.y) > 1e-6)) return true;
    }
  }
  return false;
}

/**
 * Builds an ExpressionRenderOverlay with uniform weight across all element groups.
 * Returns undefined if the expression has no meshOffsets.
 */
export function getExpressionTargetOverlay(
  expr: EmotionExpression,
  weight = 1
): ExpressionRenderOverlay | undefined {
  if (!expr.meshOffsets || !hasAnyMeshOffsets(expr.meshOffsets)) {
    return undefined;
  }
  const w = clamp(weight, 0, 1);
  return {
    meshOffsets: expr.meshOffsets,
    groupWeights: {
      eyelids: w,
      gaze: w,
      brows: w,
      mouth: w,
      cheeks: w,
    },
  };
}

/**
 * Evaluates retargeted eye parameters (blink, squint, wide, gaze) identically to renderAvaFrame.
 */
export function evaluateEyeParams(pose: BasePose, values: BlendshapeValues) {
  const blinkL = clamp((values.eyeBlinkLeft ?? 0) * getRetargetGain(pose, 'eyeBlinkLeft'), 0, 1);
  const blinkR = clamp((values.eyeBlinkRight ?? 0) * getRetargetGain(pose, 'eyeBlinkRight'), 0, 1);
  const squintL = clamp((values.eyeSquintLeft ?? 0) * getRetargetGain(pose, 'eyeSquintLeft'), 0, 1);
  const squintR = clamp((values.eyeSquintRight ?? 0) * getRetargetGain(pose, 'eyeSquintRight'), 0, 1);
  const wideL = clamp((values.eyeWideLeft ?? 0) * getRetargetGain(pose, 'eyeWideLeft'), 0, 1);
  const wideR = clamp((values.eyeWideRight ?? 0) * getRetargetGain(pose, 'eyeWideRight'), 0, 1);

  const gazeXL = clamp((values.eyeLookOutLeft ?? 0) - (values.eyeLookInLeft ?? 0), -1, 1);
  const gazeYL = clamp((values.eyeLookDownLeft ?? 0) - (values.eyeLookUpLeft ?? 0), -1, 1);
  const gazeXR = clamp((values.eyeLookInRight ?? 0) - (values.eyeLookOutRight ?? 0), -1, 1);
  const gazeYR = clamp((values.eyeLookDownRight ?? 0) - (values.eyeLookUpRight ?? 0), -1, 1);

  return { blinkL, blinkR, squintL, squintR, wideL, wideR, gazeXL, gazeYL, gazeXR, gazeYR };
}

/**
 * Evaluates a single eye's active keyform set and all point positions,
 * matching renderEyeLayer / computeEyeCurves exactly.
 */
export function evaluateEyeRigPoints(
  eye: EyeRig,
  blinkT: number,
  heavyT: number,
  wideT: number,
  eyeOffsets?: Record<string, Vec2>,
  eyelidWeight = 0
): {
  activeSet: EyeKeyformSet;
  activeT: number;
  points: Record<string, Vec2>;
} {
  const wideRelease = clamp(wideT * 1.15, 0, 1);
  const effectiveHeavy = clamp(heavyT * (1 - wideRelease), 0, 1);
  const effectiveBlink = clamp(blinkT * (1 - wideRelease * 0.85), 0, 1);

  const useHeavy = effectiveHeavy > effectiveBlink * 1.05 && effectiveBlink < 0.35;
  const activeSet = useHeavy ? eye.heavyLid : eye.blink;
  const activeT = useHeavy
    ? clamp(effectiveHeavy, 0, 1)
    : clamp(Math.max(effectiveBlink, effectiveHeavy * 0.56), 0, 1);

  const ptMap = evaluatePointMap(activeSet.points, activeT, activeSet.useMidKeyform);
  const points: Record<string, Vec2> = {};

  for (const pt of activeSet.points) {
    const p = ptMap.get(pt.id) ?? { ...pt.start };
    points[pt.id] = { x: p.x, y: p.y };
  }

  // Apply subtle eyeWide upward lift on interior upper lid points when open
  activeSet.upperLidIds.forEach((id, idx, arr) => {
    const p = points[id];
    if (!p) return;
    if (wideT > 0.01 && activeT < 0.45 && idx > 0 && idx < arr.length - 1) {
      const archFactor = Math.sin((idx / (arr.length - 1)) * Math.PI);
      const lift = wideT * (1 - activeT * 2.1) * 0.0082 * archFactor;
      points[id] = { x: p.x, y: p.y - lift };
    }
  });

  // Slight lower lid squint rise when heavy/smiling
  if (heavyT > 0.1 && wideT < 0.25) {
    const rise = heavyT * (1 - wideT * 3) * 0.003;
    for (const id of activeSet.lowerLidIds) {
      const p = points[id];
      if (p) {
        points[id] = { x: p.x, y: p.y - rise };
      }
    }
  }

  // Apply per-expression eye offsets scaled by eyelids group weight
  if (eyeOffsets && eyelidWeight > 0) {
    for (const [id, pt] of Object.entries(points)) {
      const d = eyeOffsets[id];
      if (d) {
        points[id] = {
          x: pt.x + d.x * eyelidWeight,
          y: pt.y + d.y * eyelidWeight,
        };
      }
    }
  }

  return { activeSet, activeT, points };
}

/**
 * Evaluates procedural mouth ArtMesh point positions (matching renderMouthLayer)
 * plus optional per-expression mouth offsets scaled by mouth group weight.
 */
export function evaluateMouthPointMap(
  pose: BasePose,
  values: BlendshapeValues,
  overlay?: ExpressionRenderOverlay,
  overrideT?: number
): Record<string, Vec2> {
  const mouth = pose.rig.mouth;
  const smileAvg = ((values.mouthSmileLeft ?? 0) + (values.mouthSmileRight ?? 0)) * 0.5;
  const frownAvg = ((values.mouthFrownLeft ?? 0) + (values.mouthFrownRight ?? 0)) * 0.5;
  const jawOpen = values.jawOpen ?? 0;
  const pressAvg = ((values.mouthPressLeft ?? 0) + (values.mouthPressRight ?? 0)) * 0.5;

  const effSmile = overrideT !== undefined ? overrideT : clamp(smileAvg - frownAvg * 0.85, -1, 1);
  const effJaw = overrideT !== undefined ? overrideT * 0.35 : jawOpen;
  const rx = mouth.radiusX;
  const ry = mouth.radiusY;

  const clStart = mouth.points.find((p) => p.id === 'm_cl')?.start;
  const crStart = mouth.points.find((p) => p.id === 'm_cr')?.start;
  const vx = crStart && clStart ? crStart.x - clStart.x : rx * 2;
  const vy = crStart && clStart ? crStart.y - clStart.y : 0;
  const vLen = Math.hypot(vx, vy) || 1;
  const tx = vx / vLen;
  const ty = vy / vLen;
  const nx = -ty;
  const ny = tx;

  const mouthOffsets = overlay?.meshOffsets.mouth;
  const mouthWeight = overlay?.groupWeights.mouth ?? 0;

  const result: Record<string, Vec2> = {};
  for (const pt of mouth.points) {
    let dx = 0;
    let dy = 0;
    if (pt.id === 'm_cl') {
      dx = -tx * rx * 0.14 * effSmile - nx * ry * 0.48 * effSmile;
      dy = -ty * rx * 0.14 * effSmile - ny * ry * 0.48 * effSmile;
    } else if (pt.id === 'm_cr') {
      dx = tx * rx * 0.14 * effSmile - nx * ry * 0.48 * effSmile;
      dy = ty * rx * 0.14 * effSmile - ny * ry * 0.48 * effSmile;
    } else if (pt.id === 'm_tc') {
      const d = -ry * 0.1 * effJaw + ry * 0.12 * pressAvg;
      dx = nx * d;
      dy = ny * d;
    } else if (pt.id === 'm_bc') {
      const d = ry * 0.62 * effJaw - ry * 0.16 * pressAvg + ry * 0.14 * Math.max(0, effSmile);
      dx = nx * d;
      dy = ny * d;
    } else if (pt.id === 'm_bl' || pt.id === 'm_br') {
      const d = ry * 0.38 * effJaw - ry * 0.1 * pressAvg;
      dx = nx * d;
      dy = ny * d;
    }

    const off = mouthOffsets?.[pt.id];
    const ox = off && mouthWeight > 0 ? off.x * mouthWeight : 0;
    const oy = off && mouthWeight > 0 ? off.y * mouthWeight : 0;

    result[pt.id] = {
      x: pt.start.x + dx + ox,
      y: pt.start.y + dy + oy,
    };
  }

  return result;
}

/**
 * Evaluates SceneElement states (tMap + extraOffsets including parent bindings) identically to renderAvaFrame.
 */
export function evaluatePoseElementStates(
  pose: BasePose,
  values: BlendshapeValues
): {
  tMap: Map<string, number>;
  extraOffsets: Map<string, (ptId: string, pt: Vec2, el: SceneElement) => Vec2>;
} {
  const { blinkL, blinkR, squintL, squintR, gazeXL, gazeYL, gazeXR, gazeYR } = evaluateEyeParams(
    pose,
    values
  );
  const retargetedValues: BlendshapeValues = {
    ...values,
    browDownLeft: (values.browDownLeft ?? 0) * getRetargetGain(pose, 'browDownLeft'),
    browDownRight: (values.browDownRight ?? 0) * getRetargetGain(pose, 'browDownRight'),
    browInnerUp: (values.browInnerUp ?? 0) * getRetargetGain(pose, 'browInnerUp'),
    browOuterUpLeft: (values.browOuterUpLeft ?? 0) * getRetargetGain(pose, 'browOuterUpLeft'),
    browOuterUpRight: (values.browOuterUpRight ?? 0) * getRetargetGain(pose, 'browOuterUpRight'),
  };

  const { tMap, extraOffsets } = computeElementStatesFromBlendshapes(
    pose.rig.elements ?? [],
    retargetedValues
  );

  for (const el of pose.rig.elements ?? []) {
    const binding = el.parentBinding;
    if (!binding || binding.target === 'none' || !binding.followPosition) continue;
    if (binding.target === 'eyelidRight') {
      tMap.set(el.id, Math.max(blinkR, squintR * 0.56));
    } else if (binding.target === 'eyelidLeft') {
      tMap.set(el.id, Math.max(blinkL, squintL * 0.56));
    } else if (binding.target === 'irisRight') {
      const prevFn = extraOffsets.get(el.id);
      const dx = gazeXR * pose.rig.rightEye.maxGazeX;
      const dy = gazeYR * pose.rig.rightEye.maxGazeY;
      extraOffsets.set(el.id, (ptId, pt, elem) => {
        const baseOff = prevFn ? prevFn(ptId, pt, elem) : { x: 0, y: 0 };
        return { x: baseOff.x + dx, y: baseOff.y + dy };
      });
    } else if (binding.target === 'irisLeft') {
      const prevFn = extraOffsets.get(el.id);
      const dx = gazeXL * pose.rig.leftEye.maxGazeX;
      const dy = gazeYL * pose.rig.leftEye.maxGazeY;
      extraOffsets.set(el.id, (ptId, pt, elem) => {
        const baseOff = prevFn ? prevFn(ptId, pt, elem) : { x: 0, y: 0 };
        return { x: baseOff.x + dx, y: baseOff.y + dy };
      });
    } else if (binding.target === 'element' && binding.parentElementId) {
      const parentFn = extraOffsets.get(binding.parentElementId);
      if (parentFn) {
        const prevFn = extraOffsets.get(el.id);
        extraOffsets.set(el.id, (ptId, pt, elem) => {
          const baseOff = prevFn ? prevFn(ptId, pt, elem) : { x: 0, y: 0 };
          const pOff = parentFn(ptId, pt, elem);
          return { x: baseOff.x + pOff.x, y: baseOff.y + pOff.y };
        });
      }
    }
  }

  return { tMap, extraOffsets };
}

/**
 * Evaluates the exact normalized point positions that `renderAvaFrame` draws for all
 * SceneElements, both eyes, both irises, and the mouth, optionally including an ExpressionRenderOverlay.
 */
export function evaluateRigPoints(
  pose: BasePose,
  values: BlendshapeValues,
  overlay?: ExpressionRenderOverlay
): RigPointSnapshot {
  const { blinkL, blinkR, squintL, squintR, wideL, wideR, gazeXL, gazeYL, gazeXR, gazeYR } =
    evaluateEyeParams(pose, values);

  const eyelidWeight = overlay?.groupWeights.eyelids ?? 0;
  const gazeWeight = overlay?.groupWeights.gaze ?? 0;

  const rightEyeEval = evaluateEyeRigPoints(
    pose.rig.rightEye,
    blinkR,
    squintR,
    wideR,
    overlay?.meshOffsets.eyes?.right,
    eyelidWeight
  );
  const leftEyeEval = evaluateEyeRigPoints(
    pose.rig.leftEye,
    blinkL,
    squintL,
    wideL,
    overlay?.meshOffsets.eyes?.left,
    eyelidWeight
  );

  const irisRightOff = overlay?.meshOffsets.iris?.right;
  const irisLeftOff = overlay?.meshOffsets.iris?.left;

  const iris: RigPointSnapshot['iris'] = {
    right: {
      x:
        pose.rig.rightEye.irisCenter.x +
        clamp(gazeXR, -1, 1) * pose.rig.rightEye.maxGazeX +
        (irisRightOff && gazeWeight > 0 ? irisRightOff.x * gazeWeight : 0),
      y:
        pose.rig.rightEye.irisCenter.y +
        clamp(gazeYR, -1, 1) * pose.rig.rightEye.maxGazeY +
        (irisRightOff && gazeWeight > 0 ? irisRightOff.y * gazeWeight : 0),
    },
    left: {
      x:
        pose.rig.leftEye.irisCenter.x +
        clamp(gazeXL, -1, 1) * pose.rig.leftEye.maxGazeX +
        (irisLeftOff && gazeWeight > 0 ? irisLeftOff.x * gazeWeight : 0),
      y:
        pose.rig.leftEye.irisCenter.y +
        clamp(gazeYL, -1, 1) * pose.rig.leftEye.maxGazeY +
        (irisLeftOff && gazeWeight > 0 ? irisLeftOff.y * gazeWeight : 0),
    },
  };

  // Elements
  const elements: Record<string, Record<string, Vec2>> = {};
  const rigElements = pose.rig.elements ?? [];
  if (rigElements.length > 0) {
    const { tMap, extraOffsets } = evaluatePoseElementStates(pose, values);
    for (const el of rigElements) {
      const t = clamp(tMap.get(el.id) ?? 0, 0, 1);
      const curMap = evaluateElementPointMap(el, t);
      const offsetFn = extraOffsets.get(el.id);
      if (offsetFn) {
        for (const [id, pt] of curMap.entries()) {
          curMap.set(id, offsetFn(id, pt, el));
        }
      }

      const elOffsets = overlay?.meshOffsets.elements?.[el.id];
      const grpWeight = overlay ? (overlay.groupWeights[getElementGroup(el)] ?? 0) : 0;

      const ptRecord: Record<string, Vec2> = {};
      for (const [id, pt] of curMap.entries()) {
        const d = elOffsets?.[id];
        if (d && grpWeight > 0) {
          ptRecord[id] = { x: pt.x + d.x * grpWeight, y: pt.y + d.y * grpWeight };
        } else {
          ptRecord[id] = { x: pt.x, y: pt.y };
        }
      }
      elements[el.id] = ptRecord;
    }
  }

  // Mouth
  const mouth = evaluateMouthPointMap(pose, values, overlay);

  return {
    elements,
    eyes: {
      right: rightEyeEval.points,
      left: leftEyeEval.points,
    },
    iris,
    mouth,
  };
}

/**
 * Counts triangle inversions across element triangles, active eye keyform triangles,
 * and mouth triangles at offset weights 0.25, 0.5, 0.75, and 1.0.
 */
export function countExpressionOffsetInversions(
  pose: BasePose,
  values: BlendshapeValues,
  offsets: ExpressionMeshOffsets
): number {
  const weights = [0.25, 0.5, 0.75, 1];
  const rigElements = pose.rig.elements ?? [];

  // Precompute reference (rest/start) point maps once
  const elementStartMaps = new Map<string, Map<string, Vec2>>();
  for (const el of rigElements) {
    if (el.triangles.length > 0) {
      elementStartMaps.set(el.id, evaluateElementPointMap(el, 0));
    }
  }

  const { blinkL, blinkR, squintL, squintR, wideL, wideR } = evaluateEyeParams(pose, values);
  const rightSet = evaluateEyeRigPoints(pose.rig.rightEye, blinkR, squintR, wideR).activeSet;
  const leftSet = evaluateEyeRigPoints(pose.rig.leftEye, blinkL, squintL, wideL).activeSet;
  const rightStartMap = evaluatePointMap(rightSet.points, 0, false);
  const leftStartMap = evaluatePointMap(leftSet.points, 0, false);

  const mouthStartMap = new Map<string, Vec2>(
    pose.rig.mouth.points.map((pt) => [pt.id, pt.start])
  );

  let inversions = 0;

  for (const w of weights) {
    const overlay: ExpressionRenderOverlay = {
      meshOffsets: offsets,
      groupWeights: {
        eyelids: w,
        gaze: w,
        brows: w,
        mouth: w,
        cheeks: w,
      },
    };
    const snap = evaluateRigPoints(pose, values, overlay);

    // 1. SceneElement triangles
    for (const el of rigElements) {
      if (el.triangles.length === 0) continue;
      const startMap = elementStartMaps.get(el.id);
      const curPts = snap.elements[el.id];
      if (!startMap || !curPts) continue;

      for (const tri of el.triangles) {
        const sa = startMap.get(tri.a);
        const sb = startMap.get(tri.b);
        const sc = startMap.get(tri.c);
        const ca = curPts[tri.a];
        const cb = curPts[tri.b];
        const cc = curPts[tri.c];
        if (!sa || !sb || !sc || !ca || !cb || !cc) continue;
        const refArea = signedTriangleArea(sa, sb, sc);
        const curArea = signedTriangleArea(ca, cb, cc);
        if ((refArea > 0 && curArea <= 0) || (refArea < 0 && curArea >= 0)) {
          inversions++;
        }
      }
    }

    // 2. Eye keyform triangles (right + left)
    for (const [set, startMap, curPts] of [
      [rightSet, rightStartMap, snap.eyes.right],
      [leftSet, leftStartMap, snap.eyes.left],
    ] as const) {
      for (const tri of set.triangles) {
        const sa = startMap.get(tri.a);
        const sb = startMap.get(tri.b);
        const sc = startMap.get(tri.c);
        const ca = curPts[tri.a];
        const cb = curPts[tri.b];
        const cc = curPts[tri.c];
        if (!sa || !sb || !sc || !ca || !cb || !cc) continue;
        const refArea = signedTriangleArea(sa, sb, sc);
        const curArea = signedTriangleArea(ca, cb, cc);
        if ((refArea > 0 && curArea <= 0) || (refArea < 0 && curArea >= 0)) {
          inversions++;
        }
      }
    }

    // 3. Mouth triangles
    if (pose.rig.mouth.triangles.length > 0) {
      for (const tri of pose.rig.mouth.triangles) {
        const sa = mouthStartMap.get(tri.a);
        const sb = mouthStartMap.get(tri.b);
        const sc = mouthStartMap.get(tri.c);
        const ca = snap.mouth[tri.a];
        const cb = snap.mouth[tri.b];
        const cc = snap.mouth[tri.c];
        if (!sa || !sb || !sc || !ca || !cb || !cc) continue;
        const refArea = signedTriangleArea(sa, sb, sc);
        const curArea = signedTriangleArea(ca, cb, cc);
        if ((refArea > 0 && curArea <= 0) || (refArea < 0 && curArea >= 0)) {
          inversions++;
        }
      }
    }
  }

  return inversions;
}
