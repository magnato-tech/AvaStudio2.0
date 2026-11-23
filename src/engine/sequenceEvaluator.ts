import {
  BlendshapeValues,
  ParameterRetargetConfig,
  PlayerSignal,
} from '../types/studio';
import { createBaselineBlendshapes } from './defaultProject';
import { clamp, lerp } from './mathMesh';

export const TEST_SEQUENCE_DURATION_MS = 16000;

export interface SequencePhaseInfo {
  id: 'engaged' | 'waiting' | 'bored';
  label: string;
  startMs: number;
  endMs: number;
  description: string;
}

export const TEST_SEQUENCE_PHASES: SequencePhaseInfo[] = [
  {
    id: 'engaged',
    label: 'Åpent / engasjert',
    startMs: 0,
    endMs: 4500,
    description: 'Levende kontaktblikk mot bruker, åpent smil og naturlig blunk.',
  },
  {
    id: 'waiting',
    label: 'Rolig ventende',
    startMs: 4500,
    endMs: 10000,
    description: 'Smilet dempes til rolig hvile, korte blikk-skift og avslappede øyelokk.',
  },
  {
    id: 'bored',
    label: 'Mild kjedsomhet',
    startMs: 10000,
    endMs: 16000,
    description: 'Halvtunge øyelokk, lett senkede bryn, blikk litt til siden og mykt nedovervendt munn.',
  },
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic single blink envelope peaking sharply around centerMs (fast close, slightly slower open).
 */
function blinkPulse(timeMs: number, centerMs: number, durationMs = 260): number {
  const closeDur = durationMs * 0.42;
  const openDur = durationMs * 0.58;
  const dt = timeMs - centerMs;
  if (dt < -closeDur || dt > openDur) return 0;
  if (dt < 0) {
    const u = (dt + closeDur) / closeDur;
    return u * u * (3 - 2 * u);
  }
  const u = 1 - dt / openDur;
  return u * u * (3 - 2 * u);
}

/**
 * Deterministic seeded pseudo-noise for optional "Naturlig variasjon" mode (strictly off during debugging).
 */
function seededDrift(timeMs: number, seed: number): number {
  const s = timeMs * 0.001;
  return (
    0.55 * Math.sin(s * 0.73 + seed * 1.9) +
    0.3 * Math.sin(s * 1.41 + seed * 3.7) +
    0.15 * Math.cos(s * 0.37 + seed * 5.3)
  );
}

export function getPhaseForTime(timeMs: number): SequencePhaseInfo {
  const t = ((timeMs % TEST_SEQUENCE_DURATION_MS) + TEST_SEQUENCE_DURATION_MS) % TEST_SEQUENCE_DURATION_MS;
  return (
    TEST_SEQUENCE_PHASES.find((p) => t >= p.startMs && t < p.endMs) ??
    TEST_SEQUENCE_PHASES[TEST_SEQUENCE_PHASES.length - 1]
  );
}

/**
 * Evaluates the deterministic 16-second MVP 1 test sequence in Pose A:
 * Åpent/engasjert (0–4.5s) -> Rolig ventende (4.5–10s) -> Mild kjedsomhet (10–16s).
 * Head, shoulders, hair, and arms remain completely stationary.
 */
export function evaluateTestSequence(
  timeMs: number,
  retargeting: ParameterRetargetConfig[],
  naturalVariation = false,
  variationSeed = 1,
  neutralBaseline?: BlendshapeValues
): BlendshapeValues {
  const t = clamp(timeMs, 0, TEST_SEQUENCE_DURATION_MS);
  const base = neutralBaseline ? { ...neutralBaseline } : createBaselineBlendshapes(retargeting);
  const v = { ...base };

  // Separate phase envelopes (with rest periods so motion is never constant mechanical drift)
  const waitingBlend = smoothstep(4200, 6200, t);
  const boredomBlend = smoothstep(9800, 12200, t);

  // 1. Independent blink track (natural pauses between blinks, slight heaviness during boredom)
  const b1 = blinkPulse(t, 2100, 240);
  const b2 = blinkPulse(t, 6800, 270);
  const b3 = blinkPulse(t, 11400, 340);
  const b4 = blinkPulse(t, 14700, 380);
  let blinkVal = Math.max(b1, b2, b3, b4);

  // 2. Heavy eyelid track anchored to the universal resting eyelid baseline (base.eyeSquintLeft/Right)
  const baseSquintL = base.eyeSquintLeft ?? 0;
  const baseSquintR = base.eyeSquintRight ?? 0;
  const extraHeavy = 0.08 * waitingBlend;
  let heavyLidL = lerp(clamp(baseSquintL + extraHeavy, 0, 0.92), Math.max(baseSquintL, 0.78), boredomBlend);
  let heavyLidR = lerp(clamp(baseSquintR + extraHeavy, 0, 0.92), Math.max(baseSquintR, 0.78), boredomBlend);
  const wideEye = clamp(
    (base.eyeWideLeft ?? 0) * (1 - boredomBlend) + 0.25 * (1 - waitingBlend) * smoothstep(300, 1300, t),
    0,
    1
  );

  // 3. Attention / gaze track (target-driven holds, NO random pupil jitter!)
  const baseGazeX = (base.eyeLookOutLeft ?? 0) - (base.eyeLookInLeft ?? 0);
  const baseGazeY = (base.eyeLookDownLeft ?? 0) - (base.eyeLookUpLeft ?? 0);
  const glance1 = smoothstep(6100, 6500, t) * (1 - smoothstep(8000, 8450, t));
  const glance2 = smoothstep(11800, 12350, t) * (1 - smoothstep(15300, 15800, t));

  let gazeX = clamp(baseGazeX + 0.42 * glance1 - 0.55 * glance2, -1, 1);
  let gazeY = clamp(baseGazeY + 0.28 * glance1 + 0.34 * glance2, -1, 1);

  // 4. Brows track anchored to universal brow baseline
  const baseBrowDownL = base.browDownLeft ?? 0;
  const baseBrowDownR = base.browDownRight ?? 0;
  const baseBrowInnerUp = base.browInnerUp ?? 0;
  const baseBrowOuterUpL = base.browOuterUpLeft ?? 0;
  const baseBrowOuterUpR = base.browOuterUpRight ?? 0;

  let browInnerUp = clamp(
    lerp(baseBrowInnerUp + 0.24 * (1 - waitingBlend) + 0.08 * glance1, 0, boredomBlend * 0.75),
    0,
    1
  );
  let browDownL = clamp(
    lerp(baseBrowDownL + 0.1 * waitingBlend, Math.max(baseBrowDownL, 0.48), boredomBlend),
    0,
    1
  );
  let browDownR = clamp(
    lerp(baseBrowDownR + 0.1 * waitingBlend, Math.max(baseBrowDownR, 0.48), boredomBlend),
    0,
    1
  );
  let browOuterUpL = clamp(lerp(baseBrowOuterUpL + 0.18 * (1 - waitingBlend), 0, boredomBlend * 0.8), 0, 1);
  let browOuterUpR = clamp(lerp(baseBrowOuterUpR + 0.18 * (1 - waitingBlend), 0, boredomBlend * 0.8), 0, 1);

  // 5. Mouth track anchored to universal mouth baseline during waiting phase
  const baseSmile = ((base.mouthSmileLeft ?? 0) + (base.mouthSmileRight ?? 0)) * 0.5;
  const baseFrown = ((base.mouthFrownLeft ?? 0) + (base.mouthFrownRight ?? 0)) * 0.5;
  const baseJaw = base.jawOpen ?? 0;

  let smile = lerp(Math.max(0.88, baseSmile), Math.max(0.12, baseSmile), waitingBlend);
  smile = lerp(smile, 0.0, boredomBlend);
  let frown = lerp(baseFrown, Math.max(0.56, baseFrown), boredomBlend);
  const press = 0.18 * waitingBlend * (1 - boredomBlend * 0.5);
  const jawOpen = lerp(Math.max(0.28, baseJaw), baseJaw * (1 - boredomBlend), smoothstep(3800, 5400, t));
  const cheek = lerp(0.3, 0.0, waitingBlend);

  if (naturalVariation) {
    const d1 = seededDrift(t, variationSeed);
    const d2 = seededDrift(t, variationSeed + 7);
    heavyLidL = clamp(heavyLidL + d1 * 0.06, 0, 0.95);
    heavyLidR = clamp(heavyLidR + d1 * 0.06, 0, 0.95);
    gazeX = clamp(gazeX + d2 * 0.12, -1, 1);
    gazeY = clamp(gazeY + d1 * 0.08, -1, 1);
    browDownL = clamp(browDownL + d2 * 0.06, 0, 1);
    browDownR = clamp(browDownR + d2 * 0.06, 0, 1);
    browInnerUp = clamp(browInnerUp + Math.max(0, d1 * 0.07), 0, 1);
    smile = clamp(smile + d1 * 0.05, 0, 1);
    frown = clamp(frown + Math.max(0, -d2 * 0.07), 0, 1);
    // Subtle micro-asymmetry in blink/lid
    v.eyeBlinkLeft = clamp(blinkVal, 0, 1);
    v.eyeBlinkRight = clamp(blinkVal * 0.97, 0, 1);
    v.eyeSquintLeft = clamp(heavyLidL + 0.03 * d2, 0, 1);
    v.eyeSquintRight = clamp(heavyLidR - 0.03 * d2, 0, 1);
  } else {
    blinkVal = clamp(blinkVal, 0, 1);
    v.eyeBlinkLeft = blinkVal;
    v.eyeBlinkRight = blinkVal;
    v.eyeSquintLeft = clamp(heavyLidL, 0, 1);
    v.eyeSquintRight = clamp(heavyLidR, 0, 1);
  }

  v.eyeWideLeft = clamp(wideEye, 0, 1);
  v.eyeWideRight = clamp(wideEye, 0, 1);

  // Map gazeX (+viewer right, -viewer left) to MediaPipe anatomical Left (viewer right) and Right (viewer left)
  v.eyeLookOutLeft = clamp(gazeX, 0, 1);
  v.eyeLookInRight = clamp(gazeX, 0, 1);
  v.eyeLookInLeft = clamp(-gazeX, 0, 1);
  v.eyeLookOutRight = clamp(-gazeX, 0, 1);

  v.eyeLookDownLeft = clamp(gazeY, 0, 1);
  v.eyeLookDownRight = clamp(gazeY, 0, 1);
  v.eyeLookUpLeft = clamp(-gazeY, 0, 1);
  v.eyeLookUpRight = clamp(-gazeY, 0, 1);

  v.browDownLeft = clamp(browDownL, 0, 1);
  v.browDownRight = clamp(browDownR, 0, 1);
  v.browInnerUp = clamp(browInnerUp, 0, 1);
  v.browOuterUpLeft = clamp(browOuterUpL, 0, 1);
  v.browOuterUpRight = clamp(browOuterUpR, 0, 1);

  v.mouthSmileLeft = clamp(smile, 0, 1);
  v.mouthSmileRight = clamp(smile, 0, 1);
  v.mouthFrownLeft = clamp(frown, 0, 1);
  v.mouthFrownRight = clamp(frown, 0, 1);
  v.mouthPressLeft = clamp(press, 0, 1);
  v.mouthPressRight = clamp(press, 0, 1);

  v.cheekSquintLeft = clamp(cheek, 0, 1);
  v.cheekSquintRight = clamp(cheek, 0, 1);
  v.jawOpen = clamp(jawOpen, 0, 1);

  return v;
}

/**
 * Domain-agnostic behavior mapper (PRD Section 7):
 * Translates universal player.send(...) signals into target blendshapes without any chess logic,
 * anchored to the saved universal neutralBaseline.
 */
export function applyPlayerSignal(
  current: BlendshapeValues,
  signal: PlayerSignal,
  neutralBaseline?: BlendshapeValues
): BlendshapeValues {
  const next: BlendshapeValues = { ...current };
  const baseSquintL = neutralBaseline?.eyeSquintLeft ?? 0;
  const baseSquintR = neutralBaseline?.eyeSquintRight ?? 0;
  const baseBrowDownL = neutralBaseline?.browDownLeft ?? 0;
  const baseBrowDownR = neutralBaseline?.browDownRight ?? 0;
  const baseSmileL = neutralBaseline?.mouthSmileLeft ?? 0;
  const baseSmileR = neutralBaseline?.mouthSmileRight ?? 0;
  const baseJaw = neutralBaseline?.jawOpen ?? 0;

  if (signal.type === 'attention') {
    let gx = 0;
    let gy = 0;
    if (signal.target === 'user') {
      gx = (neutralBaseline?.eyeLookOutLeft ?? 0) - (neutralBaseline?.eyeLookInLeft ?? 0);
      gy = (neutralBaseline?.eyeLookDownLeft ?? 0) - (neutralBaseline?.eyeLookUpLeft ?? 0);
    } else if (signal.target === 'board') {
      gx = 0;
      gy = 0.72;
    } else if (signal.target === 'away') {
      gx = -0.68;
      gy = -0.18;
    } else if (signal.target === 'custom') {
      gx = clamp(signal.x ?? 0, -1, 1);
      gy = clamp(signal.y ?? 0, -1, 1);
    }

    next.eyeLookOutLeft = clamp(gx, 0, 1);
    next.eyeLookInRight = clamp(gx, 0, 1);
    next.eyeLookInLeft = clamp(-gx, 0, 1);
    next.eyeLookOutRight = clamp(-gx, 0, 1);
    next.eyeLookDownLeft = clamp(gy, 0, 1);
    next.eyeLookDownRight = clamp(gy, 0, 1);
    next.eyeLookUpLeft = clamp(-gy, 0, 1);
    next.eyeLookUpRight = clamp(-gy, 0, 1);
    return next;
  }

  if (signal.type === 'activity') {
    if (signal.state === 'engaged') {
      next.eyeSquintLeft = clamp(baseSquintL * 0.65, 0, 1);
      next.eyeSquintRight = clamp(baseSquintR * 0.65, 0, 1);
      next.eyeWideLeft = 0.25;
      next.eyeWideRight = 0.25;
      next.browDownLeft = 0;
      next.browDownRight = 0;
      next.browInnerUp = 0.22;
      next.mouthSmileLeft = Math.max(0.72, baseSmileL);
      next.mouthSmileRight = Math.max(0.72, baseSmileR);
      next.mouthFrownLeft = 0;
      next.mouthFrownRight = 0;
      next.jawOpen = Math.max(0.22, baseJaw);
    } else if (signal.state === 'waiting') {
      next.eyeSquintLeft = clamp(Math.max(baseSquintL, 0.14), 0, 1);
      next.eyeSquintRight = clamp(Math.max(baseSquintR, 0.14), 0, 1);
      next.eyeWideLeft = neutralBaseline?.eyeWideLeft ?? 0;
      next.eyeWideRight = neutralBaseline?.eyeWideRight ?? 0;
      next.browDownLeft = clamp(Math.max(baseBrowDownL, 0.12), 0, 1);
      next.browDownRight = clamp(Math.max(baseBrowDownR, 0.12), 0, 1);
      next.browInnerUp = neutralBaseline?.browInnerUp ?? 0;
      next.mouthSmileLeft = Math.max(0.22, baseSmileL);
      next.mouthSmileRight = Math.max(0.22, baseSmileR);
      next.mouthFrownLeft = neutralBaseline?.mouthFrownLeft ?? 0;
      next.mouthFrownRight = neutralBaseline?.mouthFrownRight ?? 0;
      next.mouthPressLeft = 0.2;
      next.mouthPressRight = 0.2;
      next.jawOpen = baseJaw;
    } else if (signal.state === 'thinking') {
      next.eyeSquintLeft = clamp(Math.max(baseSquintL + 0.15, 0.32), 0, 1);
      next.eyeSquintRight = clamp(Math.max(baseSquintR + 0.08, 0.22), 0, 1);
      next.eyeWideLeft = 0;
      next.eyeWideRight = 0;
      next.browDownLeft = Math.max(baseBrowDownL, 0.45);
      next.browDownRight = Math.max(baseBrowDownR, 0.2);
      next.browInnerUp = 0.18;
      next.mouthSmileLeft = 0.05;
      next.mouthSmileRight = 0.05;
      next.mouthFrownLeft = 0.15;
      next.mouthFrownRight = 0.1;
      next.mouthPressLeft = 0.35;
      next.mouthPressRight = 0.35;
      next.jawOpen = 0;
    } else if (signal.state === 'listening') {
      next.eyeSquintLeft = clamp(baseSquintL * 0.85, 0, 1);
      next.eyeSquintRight = clamp(baseSquintR * 0.85, 0, 1);
      next.eyeWideLeft = 0.18;
      next.eyeWideRight = 0.18;
      next.browDownLeft = 0;
      next.browDownRight = 0;
      next.browInnerUp = 0.18;
      next.browOuterUpLeft = 0.15;
      next.browOuterUpRight = 0.15;
      next.mouthSmileLeft = Math.max(0.45, baseSmileL);
      next.mouthSmileRight = Math.max(0.45, baseSmileR);
      next.mouthFrownLeft = 0;
      next.mouthFrownRight = 0;
      next.jawOpen = Math.max(0.05, baseJaw);
    }
    return next;
  }

  if (signal.type === 'emotion') {
    const k = clamp(signal.intensity, 0, 1);
    if (signal.name === 'curiosity') {
      // Wide-eye / curiosity opens past lowered resting eyelids
      next.eyeWideLeft = 0.55 * k;
      next.eyeWideRight = 0.55 * k;
      next.eyeSquintLeft = lerp(baseSquintL, 0, k);
      next.eyeSquintRight = lerp(baseSquintR, 0, k);
      next.browInnerUp = 0.65 * k;
      next.browOuterUpLeft = 0.45 * k;
      next.browOuterUpRight = 0.25 * k;
      next.browDownLeft = 0;
      next.browDownRight = 0;
      next.mouthSmileLeft = 0.35 * k;
      next.mouthSmileRight = 0.35 * k;
      next.mouthFrownLeft = 0;
      next.mouthFrownRight = 0;
      next.jawOpen = 0.16 * k;
    } else if (signal.name === 'calm') {
      next.eyeSquintLeft = lerp(baseSquintL, Math.max(baseSquintL, 0.18), k);
      next.eyeSquintRight = lerp(baseSquintR, Math.max(baseSquintR, 0.18), k);
      next.eyeWideLeft = neutralBaseline?.eyeWideLeft ?? 0;
      next.eyeWideRight = neutralBaseline?.eyeWideRight ?? 0;
      next.browDownLeft = lerp(baseBrowDownL, Math.max(baseBrowDownL, 0.05), k);
      next.browDownRight = lerp(baseBrowDownR, Math.max(baseBrowDownR, 0.05), k);
      next.browInnerUp = neutralBaseline?.browInnerUp ?? 0;
      next.mouthSmileLeft = lerp(baseSmileL, 0.32, k);
      next.mouthSmileRight = lerp(baseSmileR, 0.32, k);
      next.mouthFrownLeft = 0;
      next.mouthFrownRight = 0;
      next.jawOpen = baseJaw;
    } else if (signal.name === 'boredom') {
      next.eyeSquintLeft = lerp(baseSquintL, Math.max(baseSquintL, 0.88), k);
      next.eyeSquintRight = lerp(baseSquintR, Math.max(baseSquintR, 0.88), k);
      next.eyeWideLeft = 0;
      next.eyeWideRight = 0;
      next.browDownLeft = lerp(baseBrowDownL, 0.55, k);
      next.browDownRight = lerp(baseBrowDownR, 0.55, k);
      next.browInnerUp = 0;
      next.mouthSmileLeft = lerp(Math.max(0.25, baseSmileL), 0, k);
      next.mouthSmileRight = lerp(Math.max(0.25, baseSmileR), 0, k);
      next.mouthFrownLeft = 0.68 * k;
      next.mouthFrownRight = 0.68 * k;
      next.jawOpen = 0;
    } else if (signal.name === 'joy') {
      next.eyeSquintLeft = lerp(baseSquintL, Math.max(0.15, baseSquintL * 0.7), k);
      next.eyeSquintRight = lerp(baseSquintR, Math.max(0.15, baseSquintR * 0.7), k);
      next.eyeWideLeft = 0.2 * k;
      next.eyeWideRight = 0.2 * k;
      next.browOuterUpLeft = 0.35 * k;
      next.browOuterUpRight = 0.35 * k;
      next.mouthSmileLeft = clamp(0.65 + 0.35 * k, 0, 1);
      next.mouthSmileRight = clamp(0.65 + 0.35 * k, 0, 1);
      next.mouthFrownLeft = 0;
      next.mouthFrownRight = 0;
      next.cheekSquintLeft = 0.55 * k;
      next.cheekSquintRight = 0.55 * k;
      next.jawOpen = 0.28 * k;
    } else if (signal.name === 'focus') {
      next.eyeSquintLeft = lerp(baseSquintL, Math.max(baseSquintL, 0.34), k);
      next.eyeSquintRight = lerp(baseSquintR, Math.max(baseSquintR, 0.34), k);
      next.browDownLeft = 0.82 * k;
      next.browDownRight = 0.82 * k;
      next.browInnerUp = 0;
      next.mouthSmileLeft = 0;
      next.mouthSmileRight = 0;
      next.mouthPressLeft = 0.5 * k;
      next.mouthPressRight = 0.5 * k;
      next.mouthFrownLeft = 0.18 * k;
      next.mouthFrownRight = 0.18 * k;
      next.jawOpen = 0;
    }
  }

  return next;
}
