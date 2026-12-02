import { BlendshapeValues } from '../types/studio';

/**
 * Maps categorical facial features (from Gemini, see server/autoTunePlugin.ts) to slider
 * values calibrated against the Sofie / Pose A rig.
 *
 * Rig notes that drive these numbers:
 * - Mouth is a crossfade between a few clean mouth textures; in-between values show a
 *   ghosted double mouth, so each mouth shape snaps to a value that gives weight 1.
 * - Brows break (texture fades) above ~0.7 raise; browDown tolerates up to ~0.9.
 * - Gaze: eyeLookInLeft + eyeLookOutRight move both irises to the viewer's LEFT.
 */

export const FEATURE_ORDER = {
  eyeOpenness: ['wide', 'normal', 'slightly_heavy', 'half_closed', 'mostly_closed', 'closed'],
  gazeHorizontal: ['viewer_left_strong', 'viewer_left', 'center', 'viewer_right', 'viewer_right_strong'],
  gazeVertical: ['up', 'center', 'down', 'down_strong'],
  brows: [
    'neutral',
    'raised',
    'raised_high',
    'sad_inner_up',
    'furrowed',
    'furrowed_strong',
    'raised_viewer_right_side',
    'raised_viewer_left_side',
  ],
  mouthShape: ['neutral', 'mild_smile', 'happy_open', 'open', 'frown'],
  cheeks: ['none', 'lifted'],
} as const;

export type FeatureKey = keyof typeof FEATURE_ORDER;
export type FaceFeatures = { [K in FeatureKey]: (typeof FEATURE_ORDER)[K][number] };

const EYES: Record<FaceFeatures['eyeOpenness'], Partial<BlendshapeValues>> = {
  wide: { eyeBlinkLeft: 0, eyeBlinkRight: 0, eyeSquintLeft: 0, eyeSquintRight: 0, eyeWideLeft: 0.9, eyeWideRight: 0.9 },
  normal: { eyeBlinkLeft: 0, eyeBlinkRight: 0, eyeSquintLeft: 0.22, eyeSquintRight: 0.22, eyeWideLeft: 0, eyeWideRight: 0 },
  slightly_heavy: { eyeBlinkLeft: 0.25, eyeBlinkRight: 0.25, eyeSquintLeft: 0.6, eyeSquintRight: 0.6, eyeWideLeft: 0, eyeWideRight: 0 },
  half_closed: { eyeBlinkLeft: 0.58, eyeBlinkRight: 0.58, eyeSquintLeft: 0.8, eyeSquintRight: 0.8, eyeWideLeft: 0, eyeWideRight: 0 },
  mostly_closed: { eyeBlinkLeft: 0.75, eyeBlinkRight: 0.75, eyeSquintLeft: 0.85, eyeSquintRight: 0.85, eyeWideLeft: 0, eyeWideRight: 0 },
  closed: { eyeBlinkLeft: 1, eyeBlinkRight: 1, eyeSquintLeft: 0.3, eyeSquintRight: 0.3, eyeWideLeft: 0, eyeWideRight: 0 },
};

const GAZE_H: Record<FaceFeatures['gazeHorizontal'], Partial<BlendshapeValues>> = {
  viewer_left_strong: { eyeLookInLeft: 0.65, eyeLookOutRight: 0.65, eyeLookOutLeft: 0, eyeLookInRight: 0 },
  viewer_left: { eyeLookInLeft: 0.38, eyeLookOutRight: 0.38, eyeLookOutLeft: 0, eyeLookInRight: 0 },
  center: { eyeLookInLeft: 0, eyeLookOutRight: 0, eyeLookOutLeft: 0, eyeLookInRight: 0 },
  viewer_right: { eyeLookInLeft: 0, eyeLookOutRight: 0, eyeLookOutLeft: 0.38, eyeLookInRight: 0.38 },
  viewer_right_strong: { eyeLookInLeft: 0, eyeLookOutRight: 0, eyeLookOutLeft: 0.65, eyeLookInRight: 0.65 },
};

const GAZE_V: Record<FaceFeatures['gazeVertical'], Partial<BlendshapeValues>> = {
  up: { eyeLookUpLeft: 0.4, eyeLookUpRight: 0.4, eyeLookDownLeft: 0, eyeLookDownRight: 0 },
  center: { eyeLookUpLeft: 0, eyeLookUpRight: 0, eyeLookDownLeft: 0, eyeLookDownRight: 0 },
  down: { eyeLookUpLeft: 0, eyeLookUpRight: 0, eyeLookDownLeft: 0.45, eyeLookDownRight: 0.45 },
  down_strong: { eyeLookUpLeft: 0, eyeLookUpRight: 0, eyeLookDownLeft: 0.7, eyeLookDownRight: 0.7 },
};

const BROW_ZERO = { browDownLeft: 0, browDownRight: 0, browInnerUp: 0, browOuterUpLeft: 0, browOuterUpRight: 0 };
const BROWS: Record<FaceFeatures['brows'], Partial<BlendshapeValues>> = {
  neutral: { ...BROW_ZERO },
  raised: { ...BROW_ZERO, browInnerUp: 0.4, browOuterUpLeft: 0.45, browOuterUpRight: 0.45 },
  raised_high: { ...BROW_ZERO, browInnerUp: 0.6, browOuterUpLeft: 0.65, browOuterUpRight: 0.65 },
  sad_inner_up: { ...BROW_ZERO, browInnerUp: 0.6, browDownLeft: 0.15, browDownRight: 0.15 },
  furrowed: { ...BROW_ZERO, browDownLeft: 0.6, browDownRight: 0.6 },
  furrowed_strong: { ...BROW_ZERO, browDownLeft: 0.9, browDownRight: 0.9 },
  // Character's left brow = viewer's right
  raised_viewer_right_side: { ...BROW_ZERO, browInnerUp: 0.3, browOuterUpLeft: 0.7, browOuterUpRight: 0.15 },
  raised_viewer_left_side: { ...BROW_ZERO, browInnerUp: 0.3, browOuterUpLeft: 0.15, browOuterUpRight: 0.7 },
};

const MOUTH_ZERO = {
  mouthSmileLeft: 0, mouthSmileRight: 0, mouthFrownLeft: 0, mouthFrownRight: 0,
  mouthPressLeft: 0, mouthPressRight: 0, jawOpen: 0,
};
const MOUTH: Record<FaceFeatures['mouthShape'], Partial<BlendshapeValues>> = {
  neutral: { ...MOUTH_ZERO },
  mild_smile: { ...MOUTH_ZERO, mouthSmileLeft: 0.45, mouthSmileRight: 0.45 },
  happy_open: { ...MOUTH_ZERO, mouthSmileLeft: 1, mouthSmileRight: 1, jawOpen: 0.3 },
  open: { ...MOUTH_ZERO, jawOpen: 0.8 },
  frown: { ...MOUTH_ZERO, mouthFrownLeft: 0.95, mouthFrownRight: 0.95 },
};

const CHEEKS: Record<FaceFeatures['cheeks'], Partial<BlendshapeValues>> = {
  none: { cheekSquintLeft: 0, cheekSquintRight: 0 },
  lifted: { cheekSquintLeft: 0.7, cheekSquintRight: 0.7 },
};

export function sanitizeFeatures(raw: Record<string, unknown> | undefined, fallback?: FaceFeatures): FaceFeatures {
  const out = { ...(fallback ?? DEFAULT_FEATURES) } as Record<FeatureKey, string>;
  for (const key of Object.keys(FEATURE_ORDER) as FeatureKey[]) {
    const v = raw?.[key];
    if (typeof v === 'string' && (FEATURE_ORDER[key] as readonly string[]).includes(v)) out[key] = v;
  }
  return out as FaceFeatures;
}

export const DEFAULT_FEATURES: FaceFeatures = {
  eyeOpenness: 'normal',
  gazeHorizontal: 'center',
  gazeVertical: 'center',
  brows: 'neutral',
  mouthShape: 'neutral',
  cheeks: 'none',
};

export function featuresToValues(f: FaceFeatures, base: BlendshapeValues): BlendshapeValues {
  return {
    ...base,
    ...EYES[f.eyeOpenness],
    ...GAZE_H[f.gazeHorizontal],
    ...GAZE_V[f.gazeVertical],
    ...BROWS[f.brows],
    ...MOUTH[f.mouthShape],
    ...CHEEKS[f.cheeks],
  } as BlendshapeValues;
}

export function featuresEqual(a: FaceFeatures, b: FaceFeatures): boolean {
  return (Object.keys(FEATURE_ORDER) as FeatureKey[]).every((k) => a[k] === b[k]);
}
