import {
  BasePose,
  BasePoseRole,
  BlendshapeKey,
  BlendshapeValues,
  EmotionEasingCurve,
  EmotionElementGroup,
  EmotionExpression,
  ParameterRetargetConfig,
} from '../types/studio';
import { clamp, lerp } from './mathMesh';

export interface ElementGroupMeta {
  id: EmotionElementGroup;
  label: string;
  shortLabel: string;
  keys: BlendshapeKey[];
}

export const EMOTION_ELEMENT_GROUPS: ElementGroupMeta[] = [
  {
    id: 'eyelids',
    label: 'Øyelokk',
    shortLabel: 'Lokk',
    keys: [
      'eyeBlinkLeft',
      'eyeBlinkRight',
      'eyeSquintLeft',
      'eyeSquintRight',
      'eyeWideLeft',
      'eyeWideRight',
      'eyeLidFlat',
      'eyeLidTilt',
      'eyeLowerLidUp',
    ],
  },
  {
    id: 'gaze',
    label: 'Iris / Blikk',
    shortLabel: 'Iris',
    keys: [
      'eyeLookInLeft',
      'eyeLookOutLeft',
      'eyeLookUpLeft',
      'eyeLookDownLeft',
      'eyeLookInRight',
      'eyeLookOutRight',
      'eyeLookUpRight',
      'eyeLookDownRight',
    ],
  },
  {
    id: 'brows',
    label: 'Øyebryn',
    shortLabel: 'Bryn',
    keys: [
      'browDownLeft',
      'browDownRight',
      'browInnerUp',
      'browOuterUpLeft',
      'browOuterUpRight',
      'browCurve',
    ],
  },
  {
    id: 'mouth',
    label: 'Munn',
    shortLabel: 'Munn',
    keys: [
      'mouthSmileLeft',
      'mouthSmileRight',
      'mouthFrownLeft',
      'mouthFrownRight',
      'mouthPressLeft',
      'mouthPressRight',
      'mouthFunnel',
      'jawOpen',
    ],
  },
  {
    id: 'cheeks',
    label: 'Kinn',
    shortLabel: 'Kinn',
    keys: ['cheekSquintLeft', 'cheekSquintRight'],
  },
];

export const EASING_CURVE_OPTIONS: { id: EmotionEasingCurve; label: string; hint: string }[] = [
  { id: 'easeInOut', label: 'Myk', hint: 'Rolig start og myk landing' },
  { id: 'easeOut', label: 'Rask start', hint: 'Rask reaksjon, bremser mykt inn (f.eks. Overrasket)' },
  { id: 'easeIn', label: 'Gradvis', hint: 'Langsom oppbygning (f.eks. Kjeder seg)' },
  { id: 'linear', label: 'Lineær', hint: 'Konstant hastighet hele veien' },
];

export function getEasingLabel(curve: EmotionEasingCurve): string {
  return EASING_CURVE_OPTIONS.find((c) => c.id === curve)?.label ?? 'Myk';
}

/** Formats integer tenths of a second cleanly with Norwegian decimal comma (e.g. 5 -> "0,5 s", 50 -> "5,0 s") */
export function formatTenthsSeconds(tenths: number): string {
  const safe = Math.max(0, Math.round(tenths));
  const whole = Math.floor(safe / 10);
  const frac = safe % 10;
  return `${whole},${frac} s`;
}

export function applyEmotionEasing(u: number, curve: EmotionEasingCurve): number {
  const t = clamp(u, 0, 1);
  if (curve === 'linear') return t;
  if (curve === 'easeOut') return 1 - Math.pow(1 - t, 2.4);
  if (curve === 'easeIn') return Math.pow(t, 2.1);
  // easeInOut (smoothstep)
  return t * t * (3 - 2 * t);
}

export function buildBaselineFromRetargeting(retargeting: ParameterRetargetConfig[]): BlendshapeValues {
  const out = {} as BlendshapeValues;
  for (const cfg of retargeting) {
    out[cfg.key] = cfg.baseline;
  }
  return out;
}

export function createRawZeroBaseline(retargeting?: ParameterRetargetConfig[]): BlendshapeValues {
  const out = {} as BlendshapeValues;
  for (const grp of EMOTION_ELEMENT_GROUPS) {
    for (const k of grp.keys) {
      out[k] = 0;
    }
  }
  if (retargeting) {
    for (const cfg of retargeting) {
      out[cfg.key] = 0;
    }
  }
  return out;
}

export function allGroupsEnabled(): Record<EmotionElementGroup, boolean> {
  return {
    eyelids: true,
    gaze: true,
    brows: true,
    mouth: true,
    cheeks: true,
  };
}

function makeTarget(
  base: BlendshapeValues,
  overrides: Partial<BlendshapeValues>
): BlendshapeValues {
  return { ...base, ...overrides };
}

export function createDefaultEmotionExpressions(
  retargeting: ParameterRetargetConfig[],
  customNeutral?: BlendshapeValues
): EmotionExpression[] {
  const neutral = customNeutral ?? buildBaselineFromRetargeting(retargeting);

  return [
    {
      id: 'emo_bored',
      name: 'Kjeder seg',
      description: 'Tunge øyelokk, avslappede bryn og slakt blikk som synker sakte inn.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeBlinkLeft: 0.24,
        eyeBlinkRight: 0.24,
        eyeSquintLeft: 0.72,
        eyeSquintRight: 0.72,
        eyeWideLeft: 0,
        eyeWideRight: 0,
        eyeLookDownLeft: 0.42,
        eyeLookDownRight: 0.42,
        eyeLookOutRight: 0.34,
        eyeLookInLeft: 0.34,
        browDownLeft: 0.28,
        browDownRight: 0.28,
        browInnerUp: 0,
        mouthSmileLeft: 0,
        mouthSmileRight: 0,
        mouthFrownLeft: 0.56,
        mouthFrownRight: 0.56,
        mouthPressLeft: 0.24,
        mouthPressRight: 0.24,
        jawOpen: 0,
        cheekSquintLeft: 0,
        cheekSquintRight: 0,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: {
        inDurationTenths: 50, // 5,0 s
        holdDurationTenths: 15,
        returnEnabled: false,
        returnDurationTenths: 20,
        curve: 'easeIn',
      },
    },
    {
      id: 'emo_surprised',
      name: 'Overrasket',
      description: 'Rask reaksjon når hun oppdager noe uventet på brettet (åpner øynene utover hvileposisjon).',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeBlinkLeft: 0,
        eyeBlinkRight: 0,
        eyeSquintLeft: 0,
        eyeSquintRight: 0,
        eyeWideLeft: 0.88,
        eyeWideRight: 0.88,
        eyeLookDownLeft: 0.26,
        eyeLookDownRight: 0.26,
        browDownLeft: 0,
        browDownRight: 0,
        browInnerUp: 0.72,
        browOuterUpLeft: 0.78,
        browOuterUpRight: 0.78,
        mouthSmileLeft: 0.1,
        mouthSmileRight: 0.1,
        mouthFrownLeft: 0,
        mouthFrownRight: 0,
        jawOpen: 0.62,
        cheekSquintLeft: 0.08,
        cheekSquintRight: 0.08,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: {
        inDurationTenths: 5, // 0,5 s
        holdDurationTenths: 15, // 1,5 s
        returnEnabled: true,
        returnDurationTenths: 18, // 1,8 s
        curve: 'easeOut',
      },
    },
    {
      id: 'emo_happy',
      name: 'Glad / Smil',
      description: 'Varmt, åpent smil med myke kinn og vennlige øyne.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeSquintLeft: Math.max(neutral.eyeSquintLeft ?? 0.2, 0.22),
        eyeSquintRight: Math.max(neutral.eyeSquintRight ?? 0.2, 0.22),
        browInnerUp: 0.18,
        browOuterUpLeft: 0.28,
        browOuterUpRight: 0.28,
        mouthSmileLeft: 0.85,
        mouthSmileRight: 0.85,
        mouthFrownLeft: 0,
        mouthFrownRight: 0,
        jawOpen: 0.24,
        cheekSquintLeft: 0.48,
        cheekSquintRight: 0.48,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: {
        inDurationTenths: 12, // 1,2 s
        holdDurationTenths: 20,
        returnEnabled: false,
        returnDurationTenths: 15,
        curve: 'easeInOut',
      },
    },
    {
      id: 'emo_focused',
      name: 'Fokusert / Tenker',
      description: 'Konsentrerte bryn, lett mysing og blikk ned mot oppgaven.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeSquintLeft: Math.max(neutral.eyeSquintLeft ?? 0.2, 0.3),
        eyeSquintRight: Math.max(neutral.eyeSquintRight ?? 0.2, 0.3),
        eyeLookDownLeft: 0.56,
        eyeLookDownRight: 0.56,
        browDownLeft: 0.72,
        browDownRight: 0.72,
        mouthSmileLeft: 0,
        mouthSmileRight: 0,
        mouthPressLeft: 0.34,
        mouthPressRight: 0.34,
        jawOpen: 0,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: {
        inDurationTenths: 22, // 2,2 s
        holdDurationTenths: 20,
        returnEnabled: false,
        returnDurationTenths: 14,
        curve: 'easeInOut',
      },
    },
    {
      id: 'emo_curious',
      name: 'Undrende',
      description: 'Nysgjerrig, lett asymmetrisk bryn og åpen undrende munn.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeSquintLeft: 0.06,
        eyeSquintRight: 0.08,
        eyeWideLeft: 0.36,
        eyeWideRight: 0.32,
        browInnerUp: 0.44,
        browOuterUpLeft: 0.64,
        browOuterUpRight: 0.22,
        mouthSmileLeft: 0.16,
        mouthSmileRight: 0.16,
        jawOpen: 0.34,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: {
        inDurationTenths: 14, // 1,4 s
        holdDurationTenths: 18,
        returnEnabled: false,
        returnDurationTenths: 14,
        curve: 'easeOut',
      },
    },
  ];
}

/**
 * Generates a pose-tailored library of emotional expressions where eyebrows, eyeballs/gaze,
 * eyelids, and mouth all cooperate cleanly for each base pose role (A, B, C, D, E).
 */
export function createExpressionsForPoseRole(
  role: BasePoseRole,
  retargeting: ParameterRetargetConfig[],
  customNeutral?: BlendshapeValues
): EmotionExpression[] {
  if (role === 'contact') {
    return createDefaultEmotionExpressions(retargeting, customNeutral);
  }
  const neutral = customNeutral ?? buildBaselineFromRetargeting(retargeting);

  if (role === 'board') {
    return [
      {
        id: 'emo_board_study',
        name: 'Studerer brettet',
        description: 'Rolig, konsentrert blikk nedover, lett senkede bryn og avslappet munn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.28,
          eyeSquintRight: 0.28,
          eyeLookDownLeft: 0.45,
          eyeLookDownRight: 0.45,
          browDownLeft: 0.35,
          browDownRight: 0.35,
          mouthPressLeft: 0.28,
          mouthPressRight: 0.28,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 12, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 10, curve: 'easeInOut' },
      },
      {
        id: 'emo_board_aha',
        name: 'Oppdager taktikk (Aha!)',
        description: 'Rask reaksjon når hun ser et sterkt trekk: øyne åpnes, bryn løftes, varmt smil.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0,
          eyeSquintRight: 0,
          eyeWideLeft: 0.72,
          eyeWideRight: 0.72,
          browInnerUp: 0.75,
          browOuterUpLeft: 0.55,
          browOuterUpRight: 0.55,
          mouthSmileLeft: 0.78,
          mouthSmileRight: 0.78,
          jawOpen: 0.24,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 5, holdDurationTenths: 14, returnEnabled: true, returnDurationTenths: 10, curve: 'easeOut' },
      },
      {
        id: 'emo_board_doubt',
        name: 'Usikker på trekk',
        description: 'Asymmetriske bryn, blikk skrått mot siden og lett stram munn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.34,
          eyeSquintRight: 0.16,
          eyeLookInLeft: 0.48,
          eyeLookOutRight: 0.48,
          browDownLeft: 0.55,
          browOuterUpRight: 0.42,
          mouthFrownLeft: 0.44,
          mouthFrownRight: 0.32,
          mouthPressLeft: 0.35,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 14, holdDurationTenths: 18, returnEnabled: false, returnDurationTenths: 12, curve: 'easeInOut' },
      },
      {
        id: 'emo_board_bored',
        name: 'Kjeder seg / venter',
        description: 'Tunge øyelokk, avslappede bryn og slakt blikk som synker sakte inn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.72,
          eyeSquintRight: 0.72,
          eyeLookOutLeft: 0.35,
          eyeLookInRight: 0.35,
          browDownLeft: 0.42,
          browDownRight: 0.42,
          mouthFrownLeft: 0.55,
          mouthFrownRight: 0.55,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 45, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 15, curve: 'easeIn' },
      },
      {
        id: 'emo_board_pleased',
        name: 'Fornøyd med stilling',
        description: 'Mykt smil, avslappede øyelokk og åpne bryn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.16,
          eyeSquintRight: 0.16,
          browOuterUpLeft: 0.25,
          browOuterUpRight: 0.25,
          mouthSmileLeft: 0.85,
          mouthSmileRight: 0.85,
          jawOpen: 0.12,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 9, holdDurationTenths: 18, returnEnabled: false, returnDurationTenths: 12, curve: 'easeInOut' },
      },
    ];
  }

  if (role === 'thinking') {
    return [
      {
        id: 'emo_think_deep',
        name: 'Funderer dypt',
        description: 'Blikket vandrer lett opp/ut, bryn samles forsiktig og munnen strammes lett.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.26,
          eyeSquintRight: 0.26,
          eyeLookUpLeft: 0.45,
          eyeLookUpRight: 0.45,
          eyeLookOutLeft: 0.35,
          eyeLookInRight: 0.35,
          browDownLeft: 0.38,
          browDownRight: 0.28,
          browInnerUp: 0.22,
          mouthPressLeft: 0.36,
          mouthPressRight: 0.36,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 20, holdDurationTenths: 22, returnEnabled: false, returnDurationTenths: 14, curve: 'easeInOut' },
      },
      {
        id: 'emo_think_idea',
        name: 'Får en idé!',
        description: 'Rask lysning i ansiktet: bryn opp, åpne øyne og begeistret smil.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0,
          eyeSquintRight: 0,
          eyeWideLeft: 0.82,
          eyeWideRight: 0.82,
          browInnerUp: 0.82,
          browOuterUpLeft: 0.65,
          browOuterUpRight: 0.65,
          mouthSmileLeft: 0.82,
          mouthSmileRight: 0.82,
          jawOpen: 0.32,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 5, holdDurationTenths: 15, returnEnabled: true, returnDurationTenths: 10, curve: 'easeOut' },
      },
      {
        id: 'emo_think_skeptical',
        name: 'Skeptisk til variant',
        description: 'Ett senket bryn, smalere øyne og nedovervendte munnviker.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.42,
          eyeSquintRight: 0.22,
          eyeLookInLeft: 0.4,
          eyeLookOutRight: 0.4,
          browDownLeft: 0.65,
          browOuterUpRight: 0.45,
          mouthFrownLeft: 0.56,
          mouthFrownRight: 0.44,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 14, holdDurationTenths: 18, returnEnabled: false, returnDurationTenths: 12, curve: 'easeInOut' },
      },
      {
        id: 'emo_think_drift',
        name: 'Drømmer seg bort',
        description: 'Langsom senking av øyelokk og rolig pustende uttrykk over 4 sekunder.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.65,
          eyeSquintRight: 0.65,
          eyeLookUpLeft: 0.5,
          eyeLookUpRight: 0.5,
          browInnerUp: 0.15,
          mouthSmileLeft: 0.25,
          mouthSmileRight: 0.25,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 40, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 15, curve: 'easeIn' },
      },
      {
        id: 'emo_think_warm',
        name: 'Avslappet smil',
        description: 'Mykt, vennlig smil mens hun ser tilbake mot spilleren.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeLookInLeft: 0.25,
          eyeLookOutRight: 0.25,
          eyeLookDownLeft: 0.2,
          eyeLookDownRight: 0.2,
          browOuterUpLeft: 0.25,
          browOuterUpRight: 0.25,
          mouthSmileLeft: 0.88,
          mouthSmileRight: 0.88,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 10, holdDurationTenths: 16, returnEnabled: false, returnDurationTenths: 12, curve: 'easeInOut' },
      },
    ];
  }

  if (role === 'celebration') {
    return [
      {
        id: 'emo_cel_victory',
        name: 'Strålende seier',
        description: 'Bredt smil, løftede kinn, glade bryn og energisk uttrykk.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.35,
          eyeSquintRight: 0.35,
          browInnerUp: 0.55,
          browOuterUpLeft: 0.62,
          browOuterUpRight: 0.62,
          mouthSmileLeft: 0.95,
          mouthSmileRight: 0.95,
          jawOpen: 0.52,
          cheekSquintLeft: 0.65,
          cheekSquintRight: 0.65,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 5, holdDurationTenths: 18, returnEnabled: false, returnDurationTenths: 12, curve: 'easeOut' },
      },
      {
        id: 'emo_cel_laugh',
        name: 'Glad latter',
        description: 'Åpen latter med livlige kinn og myke bryn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeBlinkLeft: 0.45,
          eyeBlinkRight: 0.45,
          browOuterUpLeft: 0.48,
          browOuterUpRight: 0.48,
          mouthSmileLeft: 0.9,
          mouthSmileRight: 0.9,
          jawOpen: 0.68,
          cheekSquintLeft: 0.72,
          cheekSquintRight: 0.72,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 6, holdDurationTenths: 14, returnEnabled: true, returnDurationTenths: 10, curve: 'easeOut' },
      },
      {
        id: 'emo_cel_proud',
        name: 'Stolt smil',
        description: 'Roligere, stolt smil med åpnere øyne mot spilleren.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeWideLeft: 0.45,
          eyeWideRight: 0.45,
          browOuterUpLeft: 0.4,
          browOuterUpRight: 0.4,
          mouthSmileLeft: 0.85,
          mouthSmileRight: 0.85,
          jawOpen: 0.14,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 10, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 12, curve: 'easeInOut' },
      },
      {
        id: 'emo_cel_surprised_win',
        name: 'Overrasket over seier',
        description: 'Vide øyne, høye bryn og begeistret gisp.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeWideLeft: 0.88,
          eyeWideRight: 0.88,
          browInnerUp: 0.86,
          browOuterUpLeft: 0.72,
          browOuterUpRight: 0.72,
          mouthSmileLeft: 0.6,
          mouthSmileRight: 0.6,
          jawOpen: 0.62,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 4, holdDurationTenths: 12, returnEnabled: true, returnDurationTenths: 10, curve: 'easeOut' },
      },
      {
        id: 'emo_cel_calm_down',
        name: 'Lander i rolig glede',
        description: 'Mykt smil etter jubel, avslappede bryn og blikk mot brettet.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeLookDownLeft: 0.28,
          eyeLookDownRight: 0.28,
          mouthSmileLeft: 0.68,
          mouthSmileRight: 0.68,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 15, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 14, curve: 'easeInOut' },
      },
    ];
  }

  if (role === 'losing') {
    return [
      {
        id: 'emo_f_realize_loss',
        name: 'Innser tapet',
        description: 'Tunge øyelokk, blikk synker ned mot brettet, bekymrede bryn og nedovervendt munn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.45,
          eyeSquintRight: 0.45,
          eyeLookDownLeft: 0.55,
          eyeLookDownRight: 0.55,
          browInnerUp: 0.72,
          browDownLeft: 0.25,
          browDownRight: 0.25,
          mouthFrownLeft: 0.78,
          mouthFrownRight: 0.78,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 22, holdDurationTenths: 24, returnEnabled: false, returnDurationTenths: 14, curve: 'easeInOut' },
      },
      {
        id: 'emo_f_sigh',
        name: 'Skuffet sukk',
        description: 'Øyelokkene synker nesten igjen mens munnen åpnes lett i et stille sukk.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeBlinkLeft: 0.68,
          eyeBlinkRight: 0.68,
          eyeSquintLeft: 0.55,
          eyeSquintRight: 0.55,
          browInnerUp: 0.58,
          mouthFrownLeft: 0.62,
          mouthFrownRight: 0.62,
          jawOpen: 0.28,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 18, holdDurationTenths: 10, returnEnabled: true, returnDurationTenths: 16, curve: 'easeInOut' },
      },
      {
        id: 'emo_f_hope',
        name: 'Håper på redning',
        description: 'Blikket løftes raskt mot en mulig utvei, øynene åpnes og brynene løftes.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0,
          eyeSquintRight: 0,
          eyeWideLeft: 0.68,
          eyeWideRight: 0.68,
          eyeLookUpLeft: 0.42,
          eyeLookUpRight: 0.42,
          eyeLookOutLeft: 0.32,
          eyeLookInRight: 0.32,
          browInnerUp: 0.75,
          browOuterUpLeft: 0.52,
          browOuterUpRight: 0.52,
          mouthPressLeft: 0.32,
          mouthPressRight: 0.32,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 8, holdDurationTenths: 18, returnEnabled: false, returnDurationTenths: 12, curve: 'easeOut' },
      },
      {
        id: 'emo_f_blunder_shock',
        name: 'Sjokkert over tabbe',
        description: 'Rask reaksjon med vide øyne, høye bryn og åpen munn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0,
          eyeSquintRight: 0,
          eyeWideLeft: 0.92,
          eyeWideRight: 0.92,
          browInnerUp: 0.92,
          browOuterUpLeft: 0.76,
          browOuterUpRight: 0.76,
          mouthFrownLeft: 0.35,
          mouthFrownRight: 0.35,
          jawOpen: 0.58,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 4, holdDurationTenths: 12, returnEnabled: true, returnDurationTenths: 12, curve: 'easeOut' },
      },
      {
        id: 'emo_f_accept',
        name: 'Aksepterer rolig',
        description: 'Ser opp mot motspilleren med et lite, sportsånd-smil og mykere bryn.',
        usePoseNeutralAsStart: true,
        startValues: { ...neutral },
        targetValues: makeTarget(neutral, {
          eyeSquintLeft: 0.16,
          eyeSquintRight: 0.16,
          eyeLookUpLeft: 0.3,
          eyeLookUpRight: 0.3,
          browInnerUp: 0.25,
          browOuterUpLeft: 0.28,
          browOuterUpRight: 0.28,
          mouthSmileLeft: 0.64,
          mouthSmileRight: 0.64,
        }),
        enabledGroups: allGroupsEnabled(),
        timing: { inDurationTenths: 14, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 14, curve: 'easeInOut' },
      },
    ];
  }

  const isTwoHands = role === 'thinking_two_hands';
  return [
    {
      id: isTwoHands ? 'emo_e_max_focus' : 'emo_d_hard_think',
      name: isTwoHands ? 'Maksimal konsentrasjon' : 'Tenker hardt',
      description: 'Sammentrukne bryn, smalere øyne rettet mot brettet og bestemt munn.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeSquintLeft: 0.36,
        eyeSquintRight: 0.36,
        eyeLookDownLeft: 0.38,
        eyeLookDownRight: 0.38,
        browDownLeft: 0.72,
        browDownRight: 0.72,
        mouthFrownLeft: 0.42,
        mouthFrownRight: 0.42,
        mouthPressLeft: 0.45,
        mouthPressRight: 0.45,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: { inDurationTenths: 15, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 12, curve: 'easeInOut' },
    },
    {
      id: isTwoHands ? 'emo_e_breakthrough' : 'emo_d_aha',
      name: isTwoHands ? 'Gjennombrudd (Aha!)' : 'Skjønner sammenhengen',
      description: 'Øynene sperres opp, brynene løftes ut av rynken og et smil bryter frem.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeSquintLeft: 0,
        eyeSquintRight: 0,
        eyeWideLeft: 0.85,
        eyeWideRight: 0.85,
        browDownLeft: 0,
        browDownRight: 0,
        browInnerUp: 0.82,
        browOuterUpLeft: 0.62,
        browOuterUpRight: 0.62,
        mouthSmileLeft: 0.82,
        mouthSmileRight: 0.82,
        jawOpen: 0.28,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: { inDurationTenths: 5, holdDurationTenths: 15, returnEnabled: true, returnDurationTenths: 10, curve: 'easeOut' },
    },
    {
      id: isTwoHands ? 'emo_e_hesitant' : 'emo_d_stuck',
      name: isTwoHands ? 'Tvilende / nølende' : 'Fastlåst / grublende',
      description: 'Blikket skifter til siden, dyp rynke i bryn og stram nedovervendt munn.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeSquintLeft: 0.48,
        eyeSquintRight: 0.34,
        eyeLookOutLeft: 0.55,
        eyeLookInRight: 0.55,
        browDownLeft: 0.85,
        browDownRight: 0.62,
        mouthFrownLeft: 0.72,
        mouthFrownRight: 0.68,
        mouthPressLeft: 0.4,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: { inDurationTenths: 18, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 14, curve: 'easeInOut' },
    },
    {
      id: isTwoHands ? 'emo_e_tired' : 'emo_d_surprised',
      name: isTwoHands ? 'Sliten i øynene' : 'Overrasket over trekk',
      description: isTwoHands
        ? 'Tunge øyelokk som synker rolig ned etter lang tenkepause.'
        : 'Rask reaksjon med vide øyne, høye bryn og lett åpen munn.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: isTwoHands
        ? makeTarget(neutral, {
            eyeSquintLeft: 0.76,
            eyeSquintRight: 0.76,
            eyeLookDownLeft: 0.42,
            eyeLookDownRight: 0.42,
            browDownLeft: 0.35,
            browDownRight: 0.35,
            mouthFrownLeft: 0.45,
            mouthFrownRight: 0.45,
          })
        : makeTarget(neutral, {
            eyeSquintLeft: 0,
            eyeSquintRight: 0,
            eyeWideLeft: 0.9,
            eyeWideRight: 0.9,
            browInnerUp: 0.88,
            browOuterUpLeft: 0.72,
            browOuterUpRight: 0.72,
            jawOpen: 0.52,
          }),
      enabledGroups: allGroupsEnabled(),
      timing: isTwoHands
        ? { inDurationTenths: 40, holdDurationTenths: 20, returnEnabled: false, returnDurationTenths: 15, curve: 'easeIn' }
        : { inDurationTenths: 5, holdDurationTenths: 12, returnEnabled: true, returnDurationTenths: 10, curve: 'easeOut' },
    },
    {
      id: isTwoHands ? 'emo_e_relieved' : 'emo_d_soften',
      name: isTwoHands ? 'Lettet smil' : 'Mykner opp',
      description: 'Brynene løftes lett, øynene mykner og hun får et lite fornøyd smil.',
      usePoseNeutralAsStart: true,
      startValues: { ...neutral },
      targetValues: makeTarget(neutral, {
        eyeSquintLeft: 0.14,
        eyeSquintRight: 0.14,
        browInnerUp: 0.35,
        browOuterUpLeft: 0.3,
        browOuterUpRight: 0.3,
        mouthSmileLeft: 0.76,
        mouthSmileRight: 0.76,
        jawOpen: 0.1,
      }),
      enabledGroups: allGroupsEnabled(),
      timing: { inDurationTenths: 11, holdDurationTenths: 18, returnEnabled: false, returnDurationTenths: 12, curve: 'easeInOut' },
    },
  ];
}

export function getPoseNeutralBaseline(pose: BasePose): BlendshapeValues {
  if (pose.neutralBaseline) {
    return { ...buildBaselineFromRetargeting(pose.retargeting), ...pose.neutralBaseline };
  }
  return buildBaselineFromRetargeting(pose.retargeting);
}

export function getPoseEmotionExpressions(pose: BasePose): EmotionExpression[] {
  if (pose.emotionExpressions && pose.emotionExpressions.length > 0) {
    return pose.emotionExpressions;
  }
  return createDefaultEmotionExpressions(pose.retargeting, pose.neutralBaseline);
}

/**
 * Universally updates the pose's saved neutralBaseline, syncs retargeting baselines,
 * and updates all emotion expressions that inherit the pose neutral as Start (0%).
 */
export function applyUniversalBaselineToPose(
  pose: BasePose,
  nextBaseline: BlendshapeValues
): BasePose {
  const prevNeutral = getPoseNeutralBaseline(pose);
  const nextRetargeting = pose.retargeting.map((cfg) => ({
    ...cfg,
    baseline: Number((nextBaseline[cfg.key] ?? 0).toFixed(4)),
  }));

  const nextExpressions = getPoseEmotionExpressions(pose).map((expr) => {
    if (!expr.usePoseNeutralAsStart) return expr;
    // Also update any target values on untouched groups (EXCEPT intentional opening like Overrasket)
    const updatedTarget = { ...expr.targetValues };
    for (const grp of EMOTION_ELEMENT_GROUPS) {
      const wasAtPrevNeutral = !hasElementGroupDelta(expr.targetValues, prevNeutral, grp.id);
      if (wasAtPrevNeutral && expr.id !== 'emo_surprised') {
        for (const k of grp.keys) {
          updatedTarget[k] = nextBaseline[k] ?? 0;
        }
      }
    }
    return {
      ...expr,
      startValues: { ...nextBaseline },
      targetValues: updatedTarget,
    };
  });

  return {
    ...pose,
    retargeting: nextRetargeting,
    neutralBaseline: { ...nextBaseline },
    emotionExpressions: nextExpressions,
  };
}

/** Returns labels of element groups whose universal base position differs from raw 0.0 */
export function getCustomizedBaseGroups(pose: BasePose): string[] {
  const neutral = getPoseNeutralBaseline(pose);
  const zero = createRawZeroBaseline(pose.retargeting);
  const labels: string[] = [];
  for (const grp of EMOTION_ELEMENT_GROUPS) {
    if (hasElementGroupDelta(neutral, zero, grp.id, 0.008)) {
      labels.push(grp.label);
    }
  }
  return labels;
}

export function getEffectiveStartValues(
  expr: EmotionExpression,
  neutralBaseline: BlendshapeValues
): BlendshapeValues {
  return expr.usePoseNeutralAsStart ? { ...neutralBaseline } : { ...expr.startValues };
}

/** Composes full BlendshapeValues for the target state, applying only enabled element groups on top of start */
export function getComposedTargetValues(
  expr: EmotionExpression,
  neutralBaseline: BlendshapeValues
): BlendshapeValues {
  const start = getEffectiveStartValues(expr, neutralBaseline);
  const out: BlendshapeValues = { ...start };
  for (const group of EMOTION_ELEMENT_GROUPS) {
    if (!expr.enabledGroups[group.id]) continue;
    for (const key of group.keys) {
      out[key] = expr.targetValues[key] ?? start[key] ?? 0;
    }
  }
  return out;
}

export function copyElementGroupValues(
  dst: BlendshapeValues,
  src: BlendshapeValues,
  groupId: EmotionElementGroup
): BlendshapeValues {
  const group = EMOTION_ELEMENT_GROUPS.find((g) => g.id === groupId);
  if (!group) return dst;
  const next: BlendshapeValues = { ...dst };
  for (const key of group.keys) {
    next[key] = src[key] ?? 0;
  }
  return next;
}

export function hasElementGroupDelta(
  a: BlendshapeValues,
  b: BlendshapeValues,
  groupId: EmotionElementGroup,
  epsilon = 0.006
): boolean {
  const group = EMOTION_ELEMENT_GROUPS.find((g) => g.id === groupId);
  if (!group) return false;
  for (const key of group.keys) {
    if (Math.abs((a[key] ?? 0) - (b[key] ?? 0)) > epsilon) return true;
  }
  return false;
}

export function hasAnyEnabledDelta(
  live: BlendshapeValues,
  saved: BlendshapeValues,
  enabledGroups: Record<EmotionElementGroup, boolean>
): boolean {
  for (const group of EMOTION_ELEMENT_GROUPS) {
    if (!enabledGroups[group.id]) continue;
    if (hasElementGroupDelta(live, saved, group.id)) return true;
  }
  return false;
}

export interface EmotionPlaybackEval {
  values: BlendshapeValues;
  phase: 'in' | 'hold' | 'return' | 'done';
  /** 0..1 blend weight between start (0) and target (1) — max across enabled groups */
  weight: number;
  /** Per-element-group 0..1 playback weights (respecting expr.groupTiming delay + duration) */
  groupWeights: Record<EmotionElementGroup, number>;
  totalDurationMs: number;
  done: boolean;
}

export function evaluateEmotionPlayback(
  expr: EmotionExpression,
  neutralBaseline: BlendshapeValues,
  elapsedMs: number
): EmotionPlaybackEval {
  const start = getEffectiveStartValues(expr, neutralBaseline);
  const target = getComposedTargetValues(expr, neutralBaseline);

  const defaultInMs = Math.max(100, Math.round(expr.timing.inDurationTenths) * 100);
  const groupTimingMs = {} as Record<EmotionElementGroup, { delayMs: number; durMs: number }>;
  let maxEnabledInMs = 0;

  for (const group of EMOTION_ELEMENT_GROUPS) {
    const gt = expr.groupTiming?.[group.id];
    const delayMs = Math.max(0, Math.round(gt?.delayTenths ?? 0) * 100);
    const durMs = Math.max(100, Math.round(gt?.durationTenths ?? expr.timing.inDurationTenths) * 100);
    groupTimingMs[group.id] = { delayMs, durMs };
    if (expr.enabledGroups[group.id]) {
      maxEnabledInMs = Math.max(maxEnabledInMs, delayMs + durMs);
    }
  }

  const inMs = maxEnabledInMs > 0 ? maxEnabledInMs : defaultInMs;
  const holdMs = expr.timing.returnEnabled
    ? Math.max(0, Math.round(expr.timing.holdDurationTenths) * 100)
    : 0;
  const retMs = expr.timing.returnEnabled
    ? Math.max(100, Math.round(expr.timing.returnDurationTenths) * 100)
    : 0;
  const totalDurationMs = inMs + holdMs + retMs;

  let phase: EmotionPlaybackEval['phase'] = 'in';
  let done = false;
  const groupWeights: Record<EmotionElementGroup, number> = {
    eyelids: 0,
    gaze: 0,
    brows: 0,
    mouth: 0,
    cheeks: 0,
  };

  if (elapsedMs <= 0) {
    phase = 'in';
  } else if (elapsedMs < inMs) {
    phase = 'in';
    for (const group of EMOTION_ELEMENT_GROUPS) {
      if (!expr.enabledGroups[group.id]) continue;
      const { delayMs, durMs } = groupTimingMs[group.id];
      if (elapsedMs <= delayMs) {
        groupWeights[group.id] = 0;
      } else if (elapsedMs >= delayMs + durMs) {
        groupWeights[group.id] = 1;
      } else {
        groupWeights[group.id] = applyEmotionEasing(
          (elapsedMs - delayMs) / durMs,
          expr.timing.curve
        );
      }
    }
  } else if (!expr.timing.returnEnabled) {
    phase = 'done';
    done = true;
    for (const group of EMOTION_ELEMENT_GROUPS) {
      groupWeights[group.id] = expr.enabledGroups[group.id] ? 1 : 0;
    }
  } else if (elapsedMs < inMs + holdMs) {
    phase = 'hold';
    for (const group of EMOTION_ELEMENT_GROUPS) {
      groupWeights[group.id] = expr.enabledGroups[group.id] ? 1 : 0;
    }
  } else if (elapsedMs < totalDurationMs) {
    phase = 'return';
    const retProgress = (elapsedMs - inMs - holdMs) / retMs;
    const retW = 1 - applyEmotionEasing(retProgress, 'easeInOut');
    for (const group of EMOTION_ELEMENT_GROUPS) {
      groupWeights[group.id] = expr.enabledGroups[group.id] ? retW : 0;
    }
  } else {
    phase = 'done';
    done = true;
  }

  let weight = 0;
  for (const group of EMOTION_ELEMENT_GROUPS) {
    if (groupWeights[group.id] > weight) {
      weight = groupWeights[group.id];
    }
  }

  const out: BlendshapeValues = { ...start };
  for (const group of EMOTION_ELEMENT_GROUPS) {
    if (!expr.enabledGroups[group.id]) continue;
    const gw = groupWeights[group.id];
    for (const key of group.keys) {
      out[key] = lerp(start[key] ?? 0, target[key] ?? 0, gw);
    }
  }

  return { values: out, phase, weight, groupWeights, totalDurationMs, done };
}
