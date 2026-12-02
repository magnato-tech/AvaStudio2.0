import {
  BasePose,
  BlendshapeValues,
  BrowRig,
  CharacterProject,
  EyeKeyformSet,
  EyeRig,
  KeyformPoint,
  MouthRig,
  ParameterRetargetConfig,
  PosePostureConfig,
  PoseTransition,
  ProtectedZone,
  SceneElement,
  TargetExpressionDef,
  TriangleDef,
  Vec2,
} from '../types/studio';
import { triangulateElementContour } from './elementMesh';
import {
  buildBaselineFromRetargeting,
  createDefaultEmotionExpressions,
} from './emotionEngine';
import {
  buildCalibratedPoseB,
  buildCalibratedPoseC,
  buildCalibratedPoseD,
  buildCalibratedPoseE,
  buildCalibratedPoseF,
} from './posePresets';

export const DEFAULT_REFERENCE_IMAGE = '/assets/aistudio/jente_normal_1da5796e.png';
export const DEFAULT_TARGET_SHEET = '/assets/aistudio/1.grunnposisjon_mimikk_2ab7fe0d.png';
export const DEFAULT_POSE_B_IMAGE = '/assets/poses/pose_b_board.png';
export const DEFAULT_POSE_C_IMAGE = '/assets/poses/pose_c_thinking.png';

export const SCHEMA_VERSION = '2.8.0';

export const DEFAULT_POSE_POSTURE: PosePostureConfig = {
  headTiltDeg: 0,
  headOffsetX: 0,
  headOffsetY: 0,
  shoulderTiltDeg: 0,
};

/**
 * Builds quad-strip triangle topology between creaseIds[0..n-1] and upperLidIds[0..n-1].
 * Winding order is consistent clockwise in screen space (positive signed area).
 */
export function buildLidStripTriangles(creaseIds: string[], upperLidIds: string[]): TriangleDef[] {
  const triangles: TriangleDef[] = [];
  const count = Math.min(creaseIds.length, upperLidIds.length);
  for (let i = 0; i < count - 1; i++) {
    const c0 = creaseIds[i];
    const c1 = creaseIds[i + 1];
    const u0 = upperLidIds[i];
    const u1 = upperLidIds[i + 1];
    triangles.push({ a: c0, b: c1, c: u1 });
    triangles.push({ a: c0, b: u1, c: u0 });
  }
  return triangles;
}

function createViewerLeftEye(): EyeRig {
  // Anatomical RIGHT eye (appears on viewer's LEFT in Pose A)
  // Measured directly on jente_normal_1da5796e.png (1254x1254)
  const creaseIds = ['r_c0', 'r_c1', 'r_c2', 'r_c3', 'r_c4'];
  const upperLidIds = ['r_u0', 'r_u1', 'r_u2', 'r_u3', 'r_u4'];
  const lowerLidIds = ['r_l1', 'r_l2', 'r_l3'];

  const blinkPoints: KeyformPoint[] = [
    // Crease / upper eyelid socket boundary (moves subtly down as eye closes)
    { id: 'r_c0', label: 'Øvre fold ytre', role: 'crease', locked: false, start: { x: 0.391, y: 0.398 }, target: { x: 0.392, y: 0.402 } },
    { id: 'r_c1', label: 'Øvre fold ytre-midt', role: 'crease', locked: false, start: { x: 0.414, y: 0.386 }, target: { x: 0.415, y: 0.393 } },
    { id: 'r_c2', label: 'Øvre fold topp', role: 'crease', locked: false, start: { x: 0.440, y: 0.382 }, target: { x: 0.441, y: 0.391 } },
    { id: 'r_c3', label: 'Øvre fold indre-midt', role: 'crease', locked: false, start: { x: 0.466, y: 0.388 }, target: { x: 0.467, y: 0.395 } },
    { id: 'r_c4', label: 'Øvre fold indre', role: 'crease', locked: false, start: { x: 0.486, y: 0.404 }, target: { x: 0.486, y: 0.408 } },

    // Upper eyelid lash curve (open arch -> closed downward smile arc matching cell 1,0)
    { id: 'r_u0', label: 'Ytre øyekrok', role: 'cornerOuter', locked: false, start: { x: 0.399, y: 0.440 }, target: { x: 0.399, y: 0.448 } },
    { id: 'r_u1', label: 'Øvre lokk ytre', role: 'upperLid', locked: false, start: { x: 0.416, y: 0.412 }, mid: { x: 0.417, y: 0.439 }, target: { x: 0.418, y: 0.462 } },
    { id: 'r_u2', label: 'Øvre lokk topp', role: 'upperLid', locked: false, start: { x: 0.441, y: 0.405 }, mid: { x: 0.441, y: 0.438 }, target: { x: 0.442, y: 0.469 } },
    { id: 'r_u3', label: 'Øvre lokk indre', role: 'upperLid', locked: false, start: { x: 0.465, y: 0.413 }, mid: { x: 0.466, y: 0.441 }, target: { x: 0.466, y: 0.465 } },
    { id: 'r_u4', label: 'Indre øyekrok', role: 'cornerInner', locked: false, start: { x: 0.483, y: 0.452 }, target: { x: 0.483, y: 0.456 } },

    // Lower eyelid rim (subtle natural rise at 100% blink)
    { id: 'r_l1', label: 'Nedre lokk ytre', role: 'lowerLid', locked: false, start: { x: 0.418, y: 0.463 }, target: { x: 0.418, y: 0.462 } },
    { id: 'r_l2', label: 'Nedre lokk bunn', role: 'lowerLid', locked: false, start: { x: 0.443, y: 0.471 }, target: { x: 0.442, y: 0.469 } },
    { id: 'r_l3', label: 'Nedre lokk indre', role: 'lowerLid', locked: false, start: { x: 0.467, y: 0.467 }, target: { x: 0.466, y: 0.465 } },
  ];

  const heavyPoints: KeyformPoint[] = blinkPoints.map((pt) => {
    // Heavy / bored lid (matching 3x3 cell 2,2): flatter, half-lowered upper lid cutting top of iris
    if (pt.id === 'r_u0') return { ...pt, target: { x: 0.399, y: 0.442 } };
    if (pt.id === 'r_u1') return { ...pt, mid: { x: 0.416, y: 0.425 }, target: { x: 0.417, y: 0.437 } };
    if (pt.id === 'r_u2') return { ...pt, mid: { x: 0.441, y: 0.422 }, target: { x: 0.441, y: 0.437 } };
    if (pt.id === 'r_u3') return { ...pt, mid: { x: 0.465, y: 0.427 }, target: { x: 0.465, y: 0.440 } };
    if (pt.id === 'r_u4') return { ...pt, target: { x: 0.483, y: 0.453 } };
    if (pt.id === 'r_c1') return { ...pt, target: { x: 0.414, y: 0.391 } };
    if (pt.id === 'r_c2') return { ...pt, target: { x: 0.440, y: 0.388 } };
    if (pt.id === 'r_c3') return { ...pt, target: { x: 0.466, y: 0.393 } };
    if (pt.id === 'r_l2') return { ...pt, target: { x: 0.443, y: 0.468 } };
    return { ...pt, target: { ...pt.start } };
  });

  const triangles = buildLidStripTriangles(creaseIds, upperLidIds);

  const blink: EyeKeyformSet = {
    upperLidIds,
    creaseIds,
    lowerLidIds,
    points: blinkPoints,
    triangles,
    useMidKeyform: false,
  };

  const heavyLid: EyeKeyformSet = {
    upperLidIds,
    creaseIds,
    lowerLidIds,
    points: heavyPoints,
    triangles: triangles.map((t) => ({ ...t })),
    useMidKeyform: false,
  };

  return {
    side: 'right',
    label: 'Høyre øye (venstre i bilde)',
    irisCenter: { x: 0.449, y: 0.445 },
    irisRadius: 0.0265,
    maxGazeX: 0.017,
    maxGazeY: 0.012,
    lashThickness: 0.0068,
    blink,
    heavyLid,
  };
}

function createViewerRightEye(): EyeRig {
  // Anatomical LEFT eye (appears on viewer's RIGHT in Pose A)
  // Measured directly on jente_normal_1da5796e.png (1254x1254)
  const creaseIds = ['l_c0', 'l_c1', 'l_c2', 'l_c3', 'l_c4'];
  const upperLidIds = ['l_u0', 'l_u1', 'l_u2', 'l_u3', 'l_u4'];
  const lowerLidIds = ['l_l1', 'l_l2', 'l_l3'];

  const blinkPoints: KeyformPoint[] = [
    // Ordered left-to-right in screen space (inner -> outer) for consistent clockwise triangle winding
    { id: 'l_c0', label: 'Øvre fold indre', role: 'crease', locked: false, start: { x: 0.560, y: 0.404 }, target: { x: 0.560, y: 0.408 } },
    { id: 'l_c1', label: 'Øvre fold indre-midt', role: 'crease', locked: false, start: { x: 0.580, y: 0.388 }, target: { x: 0.579, y: 0.395 } },
    { id: 'l_c2', label: 'Øvre fold topp', role: 'crease', locked: false, start: { x: 0.606, y: 0.382 }, target: { x: 0.605, y: 0.391 } },
    { id: 'l_c3', label: 'Øvre fold ytre-midt', role: 'crease', locked: false, start: { x: 0.632, y: 0.386 }, target: { x: 0.631, y: 0.393 } },
    { id: 'l_c4', label: 'Øvre fold ytre', role: 'crease', locked: false, start: { x: 0.655, y: 0.397 }, target: { x: 0.654, y: 0.401 } },

    // Upper eyelid lash curve (inner -> outer)
    { id: 'l_u0', label: 'Indre øyekrok', role: 'cornerInner', locked: false, start: { x: 0.564, y: 0.452 }, target: { x: 0.564, y: 0.456 } },
    { id: 'l_u1', label: 'Øvre lokk indre', role: 'upperLid', locked: false, start: { x: 0.582, y: 0.413 }, mid: { x: 0.581, y: 0.440 }, target: { x: 0.581, y: 0.464 } },
    { id: 'l_u2', label: 'Øvre lokk topp', role: 'upperLid', locked: false, start: { x: 0.606, y: 0.404 }, mid: { x: 0.605, y: 0.437 }, target: { x: 0.605, y: 0.468 } },
    { id: 'l_u3', label: 'Øvre lokk ytre', role: 'upperLid', locked: false, start: { x: 0.630, y: 0.411 }, mid: { x: 0.629, y: 0.438 }, target: { x: 0.629, y: 0.461 } },
    { id: 'l_u4', label: 'Ytre øyekrok', role: 'cornerOuter', locked: false, start: { x: 0.648, y: 0.439 }, target: { x: 0.648, y: 0.447 } },

    // Lower eyelid rim (inner -> outer)
    { id: 'l_l1', label: 'Nedre lokk indre', role: 'lowerLid', locked: false, start: { x: 0.580, y: 0.466 }, target: { x: 0.581, y: 0.464 } },
    { id: 'l_l2', label: 'Nedre lokk bunn', role: 'lowerLid', locked: false, start: { x: 0.604, y: 0.470 }, target: { x: 0.605, y: 0.468 } },
    { id: 'l_l3', label: 'Nedre lokk ytre', role: 'lowerLid', locked: false, start: { x: 0.629, y: 0.462 }, target: { x: 0.629, y: 0.461 } },
  ];

  const heavyPoints: KeyformPoint[] = blinkPoints.map((pt) => {
    if (pt.id === 'l_u0') return { ...pt, target: { x: 0.564, y: 0.453 } };
    if (pt.id === 'l_u1') return { ...pt, mid: { x: 0.582, y: 0.427 }, target: { x: 0.582, y: 0.440 } };
    if (pt.id === 'l_u2') return { ...pt, mid: { x: 0.606, y: 0.421 }, target: { x: 0.606, y: 0.436 } };
    if (pt.id === 'l_u3') return { ...pt, mid: { x: 0.630, y: 0.424 }, target: { x: 0.630, y: 0.436 } };
    if (pt.id === 'l_u4') return { ...pt, target: { x: 0.648, y: 0.441 } };
    if (pt.id === 'l_c1') return { ...pt, target: { x: 0.580, y: 0.393 } };
    if (pt.id === 'l_c2') return { ...pt, target: { x: 0.606, y: 0.388 } };
    if (pt.id === 'l_c3') return { ...pt, target: { x: 0.632, y: 0.391 } };
    if (pt.id === 'l_l2') return { ...pt, target: { x: 0.604, y: 0.467 } };
    return { ...pt, target: { ...pt.start } };
  });

  const triangles = buildLidStripTriangles(creaseIds, upperLidIds);

  return {
    side: 'left',
    label: 'Venstre øye (høyre i bilde)',
    irisCenter: { x: 0.594, y: 0.444 },
    irisRadius: 0.0265,
    maxGazeX: 0.017,
    maxGazeY: 0.012,
    lashThickness: 0.0068,
    blink: {
      upperLidIds,
      creaseIds,
      lowerLidIds,
      points: blinkPoints,
      triangles,
      useMidKeyform: false,
    },
    heavyLid: {
      upperLidIds,
      creaseIds,
      lowerLidIds,
      points: heavyPoints,
      triangles: triangles.map((t) => ({ ...t })),
      useMidKeyform: false,
    },
  };
}

function createBrowRig(side: 'right' | 'left'): BrowRig {
  const isViewerLeft = side === 'right';
  const p = isViewerLeft
    ? [
        { id: 'rb_t0', label: 'Øvre bryn ytre', x: 0.382, y: 0.347, dy: 0.008 },
        { id: 'rb_t1', label: 'Øvre bryn midt', x: 0.436, y: 0.340, dy: 0.013 },
        { id: 'rb_t2', label: 'Øvre bryn indre', x: 0.490, y: 0.349, dy: 0.016 },
        { id: 'rb_b0', label: 'Nedre bryn ytre', x: 0.386, y: 0.376, dy: 0.008 },
        { id: 'rb_b1', label: 'Nedre bryn midt', x: 0.438, y: 0.371, dy: 0.014 },
        { id: 'rb_b2', label: 'Nedre bryn indre', x: 0.488, y: 0.377, dy: 0.018 },
      ]
    : [
        { id: 'lb_t0', label: 'Øvre bryn indre', x: 0.556, y: 0.349, dy: 0.016 },
        { id: 'lb_t1', label: 'Øvre bryn midt', x: 0.608, y: 0.340, dy: 0.013 },
        { id: 'lb_t2', label: 'Øvre bryn ytre', x: 0.662, y: 0.347, dy: 0.008 },
        { id: 'lb_b0', label: 'Nedre bryn indre', x: 0.558, y: 0.377, dy: 0.018 },
        { id: 'lb_b1', label: 'Nedre bryn midt', x: 0.608, y: 0.370, dy: 0.014 },
        { id: 'lb_b2', label: 'Nedre bryn ytre', x: 0.658, y: 0.375, dy: 0.008 },
      ];

  const points: KeyformPoint[] = p.map((pt) => ({
    id: pt.id,
    label: pt.label,
    role: 'brow',
    locked: false,
    start: { x: pt.x, y: pt.y },
    target: { x: pt.x, y: pt.y + pt.dy },
  }));

  const [t0, t1, t2, b0, b1, b2] = points.map((pt) => pt.id);
  const triangles: TriangleDef[] = [
    { a: t0, b: t1, c: b1 },
    { a: t0, b: b1, c: b0 },
    { a: t1, b: t2, c: b2 },
    { a: t1, b: b2, c: b1 },
  ];

  return {
    side,
    label: isViewerLeft ? 'Høyre bryn (venstre i bilde)' : 'Venstre bryn (høyre i bilde)',
    points,
    triangles,
    useMidKeyform: false,
  };
}

function createMouthRig(): MouthRig {
  const points: KeyformPoint[] = [
    { id: 'm_tl', label: 'Overleppe venstre', role: 'mouthUpper', locked: false, start: { x: 0.460, y: 0.522 }, target: { x: 0.465, y: 0.532 } },
    { id: 'm_tc', label: 'Overleppe midt', role: 'mouthUpper', locked: false, start: { x: 0.524, y: 0.520 }, target: { x: 0.524, y: 0.528 } },
    { id: 'm_tr', label: 'Overleppe høyre', role: 'mouthUpper', locked: false, start: { x: 0.588, y: 0.521 }, target: { x: 0.583, y: 0.531 } },
    { id: 'm_cl', label: 'Munnvik venstre', role: 'mouthCorner', locked: false, start: { x: 0.462, y: 0.537 }, target: { x: 0.474, y: 0.553 } },
    { id: 'm_cc', label: 'Munnsenter', role: 'mouthUpper', locked: false, start: { x: 0.524, y: 0.546 }, target: { x: 0.524, y: 0.547 } },
    { id: 'm_cr', label: 'Munnvik høyre', role: 'mouthCorner', locked: false, start: { x: 0.586, y: 0.536 }, target: { x: 0.574, y: 0.552 } },
    { id: 'm_bl', label: 'Underleppe venstre', role: 'mouthLower', locked: false, start: { x: 0.464, y: 0.566 }, target: { x: 0.472, y: 0.569 } },
    { id: 'm_bc', label: 'Underleppe midt', role: 'mouthLower', locked: false, start: { x: 0.524, y: 0.574 }, target: { x: 0.524, y: 0.567 } },
    { id: 'm_br', label: 'Underleppe høyre', role: 'mouthLower', locked: false, start: { x: 0.584, y: 0.565 }, target: { x: 0.576, y: 0.568 } },
  ];

  const triangles: TriangleDef[] = [
    { a: 'm_tl', b: 'm_tc', c: 'm_cc' },
    { a: 'm_tl', b: 'm_cc', c: 'm_cl' },
    { a: 'm_tc', b: 'm_tr', c: 'm_cr' },
    { a: 'm_tc', b: 'm_cr', c: 'm_cc' },
    { a: 'm_cl', b: 'm_cc', c: 'm_bc' },
    { a: 'm_cl', b: 'm_bc', c: 'm_bl' },
    { a: 'm_cc', b: 'm_cr', c: 'm_br' },
    { a: 'm_cc', b: 'm_br', c: 'm_bc' },
  ];

  return {
    label: 'Munn og munnviker',
    center: { x: 0.524, y: 0.546 },
    radiusX: 0.082,
    radiusY: 0.042,
    points,
    triangles,
    useMidKeyform: false,
  };
}

function createProtectedZones(): ProtectedZone[] {
  return [
    {
      id: 'zone_hairline',
      label: 'Hårkant og lugg (beskyttet)',
      polygon: [
        { x: 0.30, y: 0.39 },
        { x: 0.34, y: 0.25 },
        { x: 0.53, y: 0.21 },
        { x: 0.71, y: 0.27 },
        { x: 0.74, y: 0.40 },
        { x: 0.67, y: 0.35 },
        { x: 0.52, y: 0.33 },
        { x: 0.37, y: 0.35 },
      ],
    },
    {
      id: 'zone_shoulders',
      label: 'Skuldre og hettegenser (beskyttet)',
      polygon: [
        { x: 0.16, y: 0.99 },
        { x: 0.24, y: 0.70 },
        { x: 0.40, y: 0.64 },
        { x: 0.64, y: 0.64 },
        { x: 0.77, y: 0.71 },
        { x: 0.84, y: 0.99 },
      ],
    },
  ];
}

export const DEFAULT_TARGET_EXPRESSIONS: TargetExpressionDef[] = [
  {
    id: 'exp_happy',
    label: 'Åpen og glad',
    description: 'Høyoppløst åpent smil og levende blikk (målbilde for glede / engasjement)',
    gridRow: 0,
    gridCol: 0,
    customImageUrl: DEFAULT_REFERENCE_IMAGE,
  },
  {
    id: 'exp_neutral',
    label: 'Nøytral / rolig',
    description: 'Avslappet lukket munn og rolig blikk – aktiv grunnposisjon (rute 1,2)',
    gridRow: 0,
    gridCol: 1,
  },
  { id: 'exp_mild_smile', label: 'Mildt smil', description: 'Varmt lukket smil og myke kinn (rute 1,3)', gridRow: 0, gridCol: 2 },
  { id: 'exp_closed', label: 'Lukkede øyne / blunk', description: 'Helt lukket øyelokk og disokklusjonshud (rute 2,1)', gridRow: 1, gridCol: 0 },
  { id: 'exp_wonder', label: 'Undring / overraskelse', description: 'Løftede bryn og åpent nysgjerrig uttrykk (rute 2,2)', gridRow: 1, gridCol: 1 },
  { id: 'exp_focused', label: 'Konsentrert', description: 'Senkede bryn og bestemt munn (rute 2,3)', gridRow: 1, gridCol: 2 },
  { id: 'exp_uncertain', label: 'Usikker / skeptisk', description: 'Asymmetriske bryn og skrå munn (rute 3,1)', gridRow: 2, gridCol: 0 },
  { id: 'exp_sad', label: 'Skuffet / trist', description: 'Nedoverbøyde munnviker og myke øyne (rute 3,2)', gridRow: 2, gridCol: 1 },
  { id: 'exp_heavy_bored', label: 'Tungt øyelokk / kjedsomhet', description: 'Halvsenkede øyelokk og mild kjedsomhet (rute 3,3)', gridRow: 2, gridCol: 2 },
];

export const DEFAULT_RETARGETING: ParameterRetargetConfig[] = [
  { key: 'eyeBlinkLeft', label: 'Blunk venstre', group: 'eyelids', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeBlinkRight', label: 'Blunk høyre', group: 'eyelids', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeSquintLeft', label: 'Tungt lokk venstre', group: 'eyelids', baseline: 0.22, min: 0, max: 1, gain: 1 },
  { key: 'eyeSquintRight', label: 'Tungt lokk høyre', group: 'eyelids', baseline: 0.22, min: 0, max: 1, gain: 1 },
  { key: 'eyeWideLeft', label: 'Åpent blikk venstre', group: 'eyelids', baseline: 0, min: 0, max: 1, gain: 0.75 },
  { key: 'eyeWideRight', label: 'Åpent blikk høyre', group: 'eyelids', baseline: 0, min: 0, max: 1, gain: 0.75 },

  { key: 'eyeLookInLeft', label: 'Blikk inn venstre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeLookOutLeft', label: 'Blikk ut venstre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeLookUpLeft', label: 'Blikk opp venstre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeLookDownLeft', label: 'Blikk ned venstre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeLookInRight', label: 'Blikk inn høyre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeLookOutRight', label: 'Blikk ut høyre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeLookUpRight', label: 'Blikk opp høyre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'eyeLookDownRight', label: 'Blikk ned høyre', group: 'gaze', baseline: 0, min: 0, max: 1, gain: 1 },

  { key: 'browDownLeft', label: 'Bryn ned venstre', group: 'brows', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'browDownRight', label: 'Bryn ned høyre', group: 'brows', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'browInnerUp', label: 'Indre bryn opp', group: 'brows', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'browOuterUpLeft', label: 'Ytre bryn opp venstre', group: 'brows', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'browOuterUpRight', label: 'Ytre bryn opp høyre', group: 'brows', baseline: 0, min: 0, max: 1, gain: 1 },

  // Pose A base is now Nøytral / rolig (true 0.0 neutral baseline; Åpen og glad is a target expression)
  { key: 'mouthSmileLeft', label: 'Smil venstre', group: 'mouth', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'mouthSmileRight', label: 'Smil høyre', group: 'mouth', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'mouthFrownLeft', label: 'Munnvik ned venstre', group: 'mouth', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'mouthFrownRight', label: 'Munnvik ned høyre', group: 'mouth', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'mouthPressLeft', label: 'Leppepress venstre', group: 'mouth', baseline: 0, min: 0, max: 1, gain: 1 },
  { key: 'mouthPressRight', label: 'Leppepress høyre', group: 'mouth', baseline: 0, min: 0, max: 1, gain: 1 },

  { key: 'cheekSquintLeft', label: 'Kinnløft venstre', group: 'cheeks', baseline: 0, min: 0, max: 1, gain: 0.85 },
  { key: 'cheekSquintRight', label: 'Kinnløft høyre', group: 'cheeks', baseline: 0, min: 0, max: 1, gain: 0.85 },
  { key: 'jawOpen', label: 'Kjeve åpen', group: 'cheeks', baseline: 0, min: 0, max: 1, gain: 1 },
];

export function createBaselineBlendshapes(retargeting: ParameterRetargetConfig[]): BlendshapeValues {
  const out = {} as BlendshapeValues;
  for (const cfg of retargeting) {
    out[cfg.key] = cfg.baseline;
  }
  return out;
}

function makeElement(config: {
  id: string;
  name: string;
  zIndex: number;
  startContour: Vec2[];
  targetContour?: Vec2[];
  textureSource: SceneElement['textureSource'];
  excludeElementIds?: string[];
  revealWhenElementIds?: string[];
  protected?: boolean;
  locked?: boolean;
  opacity?: number;
  featherPx?: number;
  driver?: SceneElement['driver'];
}): SceneElement {
  const points = config.startContour.map((_, i) => ({
    id: `${config.id}_p${i}`,
    locked: false,
  }));
  const startPos: Record<string, Vec2> = {};
  const targetPos: Record<string, Vec2> = {};
  config.startContour.forEach((pt, i) => {
    const id = points[i].id;
    startPos[id] = { x: pt.x, y: pt.y };
    const tgt = config.targetContour?.[i] ?? pt;
    targetPos[id] = { x: tgt.x, y: tgt.y };
  });

  const triangles = triangulateElementContour(
    points.map((p) => p.id),
    startPos
  );

  return {
    id: config.id,
    name: config.name,
    zIndex: config.zIndex,
    visible: true,
    locked: config.locked ?? false,
    protected: config.protected ?? false,
    opacity: config.opacity ?? 1,
    featherPx: config.featherPx ?? 1.4,
    textureSource: config.textureSource,
    excludeElementIds: config.excludeElementIds ?? [],
    revealWhenElementIds: config.revealWhenElementIds ?? [],
    points,
    keyforms: [
      { id: `${config.id}_start`, label: 'Start 0 %', t: 0, positions: startPos },
      { id: `${config.id}_target`, label: 'Mål 100 %', t: 1, positions: targetPos },
    ],
    triangles,
    driver: config.driver ?? { type: 'none' },
    origin: 'preset',
  };
}

function expandContour(pts: Vec2[], expandX: number, expandY: number): Vec2[] {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= Math.max(1, pts.length);
  cy /= Math.max(1, pts.length);
  return pts.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return {
      x: Number((p.x + (dx / len) * expandX).toFixed(4)),
      y: Number((p.y + (dy / len) * expandY).toFixed(4)),
    };
  });
}

/**
 * First practical test of the Universal Element Editor:
 * True Z-ordered separation where eyebrows deform cleanly BEHIND foreground red hair locks,
 * backed by separate non-destructive local skin reconstruction layers (original Pose A untouched).
 */
export function createDefaultSceneElements(): SceneElement[] {
  // Viewer-left eyebrow (anatomical RIGHT), exact contour measured on jente_normal_1da5796e.png
  const browRStart: Vec2[] = [
    { x: 0.389, y: 0.381 },
    { x: 0.405, y: 0.366 },
    { x: 0.427, y: 0.356 },
    { x: 0.450, y: 0.354 },
    { x: 0.473, y: 0.358 },
    { x: 0.487, y: 0.364 },
    { x: 0.484, y: 0.374 },
    { x: 0.468, y: 0.371 },
    { x: 0.448, y: 0.368 },
    { x: 0.427, y: 0.370 },
    { x: 0.410, y: 0.377 },
    { x: 0.395, y: 0.389 },
  ];
  // Furrowed/lowered target arch (gradual outer->inner downward tilt)
  const browRShifts: Vec2[] = [
    { x: 0.000, y: 0.008 },
    { x: 0.000, y: 0.010 },
    { x: 0.001, y: 0.013 },
    { x: 0.002, y: 0.015 },
    { x: 0.003, y: 0.017 },
    { x: 0.003, y: 0.018 },
    { x: 0.003, y: 0.018 },
    { x: 0.003, y: 0.017 },
    { x: 0.002, y: 0.015 },
    { x: 0.001, y: 0.013 },
    { x: 0.000, y: 0.010 },
    { x: 0.000, y: 0.008 },
  ];
  const browRTarget: Vec2[] = browRStart.map((p, i) => ({
    x: Number((p.x + browRShifts[i].x).toFixed(4)),
    y: Number((p.y + browRShifts[i].y).toFixed(4)),
  }));

  // Viewer-right eyebrow (anatomical LEFT), exact contour measured on jente_normal_1da5796e.png
  const browLStart: Vec2[] = [
    { x: 0.562, y: 0.358 },
    { x: 0.585, y: 0.353 },
    { x: 0.612, y: 0.353 },
    { x: 0.637, y: 0.360 },
    { x: 0.656, y: 0.377 },
    { x: 0.651, y: 0.387 },
    { x: 0.635, y: 0.373 },
    { x: 0.614, y: 0.367 },
    { x: 0.588, y: 0.367 },
    { x: 0.564, y: 0.370 },
  ];
  const browLShifts: Vec2[] = [
    { x: -0.003, y: 0.018 },
    { x: -0.002, y: 0.016 },
    { x: -0.001, y: 0.013 },
    { x: 0.000, y: 0.010 },
    { x: 0.000, y: 0.008 },
    { x: 0.000, y: 0.008 },
    { x: 0.000, y: 0.010 },
    { x: -0.001, y: 0.013 },
    { x: -0.002, y: 0.016 },
    { x: -0.003, y: 0.018 },
  ];
  const browLTarget: Vec2[] = browLStart.map((p, i) => ({
    x: Number((p.x + browLShifts[i].x).toFixed(4)),
    y: Number((p.y + browLShifts[i].y).toFixed(4)),
  }));

  // Legacy unadjusted hairLockRStart kept for auto-detecting user-edited keyform during local DB hydration
  const hairLockRStart: Vec2[] = [
    { x: 0.372, y: 0.354 },
    { x: 0.394, y: 0.338 },
    { x: 0.428, y: 0.340 },
    { x: 0.464, y: 0.340 },
    { x: 0.484, y: 0.320 },
    { x: 0.502, y: 0.336 },
    { x: 0.495, y: 0.358 },
    { x: 0.489, y: 0.359 },
    { x: 0.481, y: 0.359 },
    // Lower edge lifted off the skin above the brow so a raised brow is not hidden by static skin
    { x: 0.471, y: 0.352 },
    { x: 0.462, y: 0.343 },
    { x: 0.432, y: 0.343 },
    { x: 0.410, y: 0.355 },
    { x: 0.382, y: 0.373 },
  ];

  // Foreground outer red hair lock bordering viewer-right eyebrow
  const hairLockLStart: Vec2[] = [
    { x: 0.618, y: 0.334 },
    { x: 0.668, y: 0.345 },
    { x: 0.678, y: 0.376 },
    { x: 0.658, y: 0.384 },
    { x: 0.646, y: 0.366 },
    { x: 0.628, y: 0.357 },
    { x: 0.612, y: 0.349 },
  ];

  return [
    makeElement({
      id: 'el_skin_brow_r',
      name: 'Pannehud bak høyre bryn',
      zIndex: 10,
      startContour: expandContour(browRStart, 0.004, 0.0045),
      textureSource: 'localSkinReconstruction',
      excludeElementIds: ['el_hair_lock_r'],
      revealWhenElementIds: ['el_brow_r'],
      protected: true,
      featherPx: 2.5,
      driver: { type: 'none' },
    }),
    makeElement({
      id: 'el_skin_brow_l',
      name: 'Pannehud bak venstre bryn',
      zIndex: 15,
      startContour: expandContour(browLStart, 0.004, 0.0045),
      textureSource: 'localSkinReconstruction',
      excludeElementIds: ['el_hair_lock_l'],
      revealWhenElementIds: ['el_brow_l'],
      protected: true,
      featherPx: 2.5,
      driver: { type: 'none' },
    }),
    makeElement({
      id: 'el_brow_r',
      name: 'Høyre øyebryn (venstre i bilde)',
      zIndex: 20,
      startContour: browRStart,
      targetContour: browRTarget,
      textureSource: 'poseReference',
      excludeElementIds: ['el_hair_lock_r'],
      featherPx: 1.4,
      driver: { type: 'browRight' },
    }),
    makeElement({
      id: 'el_brow_l',
      name: 'Venstre øyebryn (høyre i bilde)',
      zIndex: 25,
      startContour: browLStart,
      targetContour: browLTarget,
      textureSource: 'poseReference',
      excludeElementIds: ['el_hair_lock_l'],
      featherPx: 1.4,
      driver: { type: 'browLeft' },
    }),
    makeElement({
      id: 'el_hair_lock_r',
      name: 'Hårlokk over høyre bryn (forgrunn)',
      zIndex: 30,
      startContour: hairLockRStart,
      textureSource: 'poseReference',
      protected: true,
      featherPx: 1.2,
      driver: { type: 'none' },
    }),
    makeElement({
      id: 'el_hair_lock_l',
      name: 'Hårlokk over venstre bryn (forgrunn)',
      zIndex: 35,
      startContour: hairLockLStart,
      textureSource: 'poseReference',
      protected: true,
      featherPx: 1.2,
      driver: { type: 'none' },
    }),
  ];
}

export function createDefaultPoseA(): BasePose {
  return {
    id: 'pose_a_contact',
    code: 'A',
    label: 'Pose A — Ser på meg',
    description:
      'Hovedposisjon for landing, kontakt og sosial respons. Jenta ser rett mot spilleren med rolig, vennlig uttrykk.',
    role: 'contact',
    sortOrder: 0,
    previewImageUrl: DEFAULT_REFERENCE_IMAGE,
    defaultTransitionTenths: 4,
    posture: { ...DEFAULT_POSE_POSTURE },
    referenceImageUrl: DEFAULT_REFERENCE_IMAGE,
    targetSheetUrl: DEFAULT_TARGET_SHEET,
    // Measured registration aligning each 418x418 cell of 1.grunnposisjon_mimikk onto jente_normal (1254x1254)
    sheetRegistration: {
      scale: 0.863,
      offsetX: 0.0535,
      offsetY: -0.003,
    },
    targetExpressions: DEFAULT_TARGET_EXPRESSIONS.map((e) => ({ ...e })),
    baseExpressionId: 'exp_neutral',
    disocclusionTargetId: 'exp_closed',
    heavyLidTargetId: 'exp_heavy_bored',
    happyMouthTargetId: 'exp_happy',
    neutralMouthTargetId: 'exp_neutral',
    mildSmileMouthTargetId: 'exp_mild_smile',
    boredMouthTargetId: 'exp_heavy_bored',
    wonderMouthTargetId: 'exp_wonder',
    symmetryAxisX: 0.523,
    rig: {
      rightEye: createViewerLeftEye(),
      leftEye: createViewerRightEye(),
      rightBrow: createBrowRig('right'),
      leftBrow: createBrowRig('left'),
      mouth: createMouthRig(),
      protectedZones: createProtectedZones(),
      elements: createDefaultSceneElements(),
    },
    retargeting: DEFAULT_RETARGETING.map((r) => ({ ...r })),
    neutralBaseline: buildBaselineFromRetargeting(DEFAULT_RETARGETING),
    emotionExpressions: createDefaultEmotionExpressions(DEFAULT_RETARGETING),
  };
}

export function createDefaultPoseB(): BasePose {
  return buildCalibratedPoseB(
    DEFAULT_POSE_B_IMAGE,
    DEFAULT_RETARGETING,
    createProtectedZones(),
    DEFAULT_POSE_POSTURE
  );
}

export function createDefaultPoseC(): BasePose {
  return buildCalibratedPoseC(
    DEFAULT_POSE_C_IMAGE,
    DEFAULT_RETARGETING,
    createProtectedZones(),
    DEFAULT_POSE_POSTURE
  );
}

export function createDefaultPoseD(): BasePose {
  return buildCalibratedPoseD(
    DEFAULT_RETARGETING,
    createProtectedZones(),
    DEFAULT_POSE_POSTURE
  );
}

export function createDefaultPoseE(): BasePose {
  return buildCalibratedPoseE(
    DEFAULT_RETARGETING,
    createProtectedZones(),
    DEFAULT_POSE_POSTURE
  );
}

export function createDefaultPoseF(): BasePose {
  return buildCalibratedPoseF(
    DEFAULT_RETARGETING,
    createProtectedZones(),
    DEFAULT_POSE_POSTURE
  );
}

export function createDefaultTransitions(): PoseTransition[] {
  return [
    {
      id: 'tr_a_to_b',
      fromPoseId: 'pose_a_contact',
      toPoseId: 'pose_b_board',
      mode: 'fade',
      durationTenths: 4,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_a_to_c',
      fromPoseId: 'pose_a_contact',
      toPoseId: 'pose_c_thinking',
      mode: 'fade',
      durationTenths: 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_a_to_d_v2',
      fromPoseId: 'pose_a_contact',
      toPoseId: 'pose_d_two_hands',
      mode: 'fade',
      durationTenths: 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_a_to_e_v2',
      fromPoseId: 'pose_a_contact',
      toPoseId: 'pose_e_hand_head',
      mode: 'fade',
      durationTenths: 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_a_to_f',
      fromPoseId: 'pose_a_contact',
      toPoseId: 'pose_f_losing',
      mode: 'fade',
      durationTenths: 6,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_b_to_c',
      fromPoseId: 'pose_b_board',
      toPoseId: 'pose_c_thinking',
      mode: 'fade',
      durationTenths: 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_b_to_d_v2',
      fromPoseId: 'pose_b_board',
      toPoseId: 'pose_d_two_hands',
      mode: 'fade',
      durationTenths: 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_b_to_e_v2',
      fromPoseId: 'pose_b_board',
      toPoseId: 'pose_e_hand_head',
      mode: 'fade',
      durationTenths: 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_b_to_f',
      fromPoseId: 'pose_b_board',
      toPoseId: 'pose_f_losing',
      mode: 'fade',
      durationTenths: 6,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_d_to_e_v2',
      fromPoseId: 'pose_d_two_hands',
      toPoseId: 'pose_e_hand_head',
      mode: 'fade',
      durationTenths: 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_d_to_f',
      fromPoseId: 'pose_d_two_hands',
      toPoseId: 'pose_f_losing',
      mode: 'fade',
      durationTenths: 6,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
    {
      id: 'tr_e_to_f',
      fromPoseId: 'pose_e_hand_head',
      toPoseId: 'pose_f_losing',
      mode: 'fade',
      durationTenths: 6,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    },
  ];
}

export function createNewPoseFromTemplate(
  existingPoses: BasePose[],
  template?: BasePose
): BasePose {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const usedCodes = new Set(existingPoses.map((p) => p.code.toUpperCase()));
  let nextCode = `P${existingPoses.length + 1}`;
  for (const ch of alphabet) {
    if (!usedCodes.has(ch)) {
      nextCode = ch;
      break;
    }
  }

  const base = template ? structuredClone(template) : createDefaultPoseB();
  const id = `pose_${nextCode.toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
  return {
    ...base,
    id,
    code: nextCode,
    label: `Pose ${nextCode} — Ny grunnposisjon`,
    description: 'Egendefinert grunnposisjon med eget referansebilde, lag og nøytral mimikk.',
    role: 'custom',
    sortOrder: existingPoses.length,
    posture: { ...DEFAULT_POSE_POSTURE },
    defaultTransitionTenths: 4,
  };
}

/**
 * Safely upgrades any older project (v2.3.0 / v2.4.0 / v2.5.0) into the 6-pose schema (v2.6.0):
 * - Preserves calibrated Pose A (and Pose B/C)
 * - Removes the 2 deprecated vignette poses (pose_d_hand_head, pose_e_two_hands)
 * - Inserts the 3 new clean full-frame poses D (to hender), E (hånd mot hodet), and F (mot tap / inntrukne skuldre)
 */
export function ensureMultiPoseProject(proj: CharacterProject): CharacterProject {
  const calB = createDefaultPoseB();
  const calC = createDefaultPoseC();
  const calD = createDefaultPoseD();
  const calE = createDefaultPoseE();
  const calF = createDefaultPoseF();

  const deprecatedPoseIds = new Set(['pose_d_hand_head', 'pose_e_two_hands']);

  const poses: BasePose[] = proj.poses
    .filter((p) => !deprecatedPoseIds.has(p.id))
    .map((p, idx) => {
      if (p.id === 'pose_b_board' && (!p.rig.elements || p.rig.elements.length < 6)) {
        return calB;
      }
      if (p.id === 'pose_c_thinking' && (!p.rig.elements || p.rig.elements.length < 6)) {
        return calC;
      }
      return {
        ...p,
        role: p.role ?? (p.id === 'pose_a_contact' ? 'contact' : 'custom'),
        sortOrder: p.sortOrder ?? idx,
        previewImageUrl: p.previewImageUrl ?? p.referenceImageUrl,
        defaultTransitionTenths: p.defaultTransitionTenths ?? 4,
        posture: p.posture ?? { ...DEFAULT_POSE_POSTURE },
      };
    });

  const existingIds = new Set(poses.map((p) => p.id));
  if (!existingIds.has('pose_b_board')) poses.push(calB);
  if (!existingIds.has('pose_c_thinking')) poses.push(calC);
  if (!existingIds.has('pose_d_two_hands')) poses.push(calD);
  if (!existingIds.has('pose_e_hand_head')) poses.push(calE);
  if (!existingIds.has('pose_f_losing')) poses.push(calF);

  const validPoseIds = new Set(poses.map((p) => p.id));

  const defaultPoseId =
    proj.defaultPoseId && validPoseIds.has(proj.defaultPoseId)
      ? proj.defaultPoseId
      : poses[0]?.id ?? 'pose_a_contact';

  const activePoseId =
    proj.activePoseId && validPoseIds.has(proj.activePoseId)
      ? proj.activePoseId
      : defaultPoseId;

  const existingTransitions = (Array.isArray(proj.transitions) ? proj.transitions : []).filter(
    (t) => validPoseIds.has(t.fromPoseId) && validPoseIds.has(t.toPoseId)
  );
  const existingTrIds = new Set(existingTransitions.map((t) => t.id));
  for (const defTr of createDefaultTransitions()) {
    if (!existingTrIds.has(defTr.id)) {
      existingTransitions.push(defTr);
    }
  }

  return {
    ...proj,
    schemaVersion: SCHEMA_VERSION,
    defaultPoseId,
    activePoseId,
    poses,
    transitions: existingTransitions,
  };
}

export function createDefaultProject(): CharacterProject {
  const poseA = createDefaultPoseA();
  const poseB = createDefaultPoseB();
  const poseC = createDefaultPoseC();
  const poseD = createDefaultPoseD();
  const poseE = createDefaultPoseE();
  const poseF = createDefaultPoseF();
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'ava-character-01',
    name: 'Sofie',
    updatedAt: now,
    defaultPoseId: poseA.id,
    activePoseId: poseA.id,
    poses: [poseA, poseB, poseC, poseD, poseE, poseF],
    transitions: createDefaultTransitions(),
    versions: [
      {
        id: 'ver_initial_pose_a',
        name: 'Grunnkalibrering 6 poser (A–F)',
        note: 'Pose A (Ser på meg), B (Brettet), C (Ut i lufta), D (To hender), E (Hånd mot hodet) og F (Mot tap).',
        createdAt: now,
        poseSnapshot: structuredClone(poseA),
      },
    ],
  };
}
