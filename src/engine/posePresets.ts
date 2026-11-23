import {
  BasePose,
  EyeKeyformSet,
  EyeRig,
  EyeSide,
  KeyformPoint,
  MouthRig,
  ParameterRetargetConfig,
  PosePostureConfig,
  ProtectedZone,
  SceneElement,
  TriangleDef,
  Vec2,
} from '../types/studio';
import { createLashBoosterElement, triangulateElementContour } from './elementMesh';
import { createExpressionsForPoseRole, createRawZeroBaseline } from './emotionEngine';

export const DEFAULT_POSE_D_IMAGE = '/assets/poses/pose_d_two_hands.jpg';
export const DEFAULT_POSE_E_IMAGE = '/assets/poses/pose_e_hand_head.jpg';
export const DEFAULT_POSE_F_IMAGE = '/assets/poses/pose_f_losing.jpg';

export interface EyeLandmarkSpec {
  side: EyeSide;
  label: string;
  outer: Vec2;
  inner: Vec2;
  upperArch: [Vec2, Vec2, Vec2]; // outer->inner (for rightEye) or inner->outer (for leftEye)
  lowerArch: [Vec2, Vec2, Vec2];
  crease: [Vec2, Vec2, Vec2, Vec2, Vec2];
  irisCenter: Vec2;
  irisRadius: number;
  lashThickness?: number;
}

function buildLidStripTriangles(creaseIds: string[], upperLidIds: string[]): TriangleDef[] {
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

function buildCalibratedEyeRig(spec: EyeLandmarkSpec): EyeRig {
  const pfx = spec.side === 'right' ? 'r' : 'l';
  const isViewerLeft = spec.side === 'right';
  const p0 = isViewerLeft ? spec.outer : spec.inner;
  const p4 = isViewerLeft ? spec.inner : spec.outer;
  const [u1, u2, u3] = spec.upperArch;
  const [l1, l2, l3] = spec.lowerArch;
  const [c0, c1, c2, c3, c4] = spec.crease;

  const makeKeyformSet = (mode: 'blink' | 'heavy'): EyeKeyformSet => {
    const factor = mode === 'blink' ? 0.94 : 0.52;
    const targetPos = (upper: Vec2, lower: Vec2): Vec2 => ({
      x: Number((upper.x + (lower.x - upper.x) * (factor * 0.25)).toFixed(4)),
      y: Number((upper.y + (lower.y - upper.y) * factor).toFixed(4)),
    });

    const points: KeyformPoint[] = [
      { id: `${pfx}_c0`, label: 'Fold 1', role: 'crease', locked: false, start: c0, target: c0 },
      { id: `${pfx}_c1`, label: 'Fold 2', role: 'crease', locked: false, start: c1, target: c1 },
      { id: `${pfx}_c2`, label: 'Fold midt', role: 'crease', locked: false, start: c2, target: c2 },
      { id: `${pfx}_c3`, label: 'Fold 4', role: 'crease', locked: false, start: c3, target: c3 },
      { id: `${pfx}_c4`, label: 'Fold 5', role: 'crease', locked: false, start: c4, target: c4 },

      {
        id: `${pfx}_u0`,
        label: isViewerLeft ? 'Ytre øyekrok' : 'Indre øyekrok',
        role: isViewerLeft ? 'cornerOuter' : 'cornerInner',
        locked: true,
        start: p0,
        target: { x: p0.x, y: Number((p0.y + 0.002).toFixed(4)) },
      },
      {
        id: `${pfx}_u1`,
        label: 'Øvre lokk 1',
        role: 'upperLid',
        locked: false,
        start: u1,
        target: targetPos(u1, l1),
      },
      {
        id: `${pfx}_u2`,
        label: 'Øvre lokk midt',
        role: 'upperLid',
        locked: false,
        start: u2,
        target: targetPos(u2, l2),
      },
      {
        id: `${pfx}_u3`,
        label: 'Øvre lokk 3',
        role: 'upperLid',
        locked: false,
        start: u3,
        target: targetPos(u3, l3),
      },
      {
        id: `${pfx}_u4`,
        label: isViewerLeft ? 'Indre øyekrok' : 'Ytre øyekrok',
        role: isViewerLeft ? 'cornerInner' : 'cornerOuter',
        locked: true,
        start: p4,
        target: { x: p4.x, y: Number((p4.y + 0.002).toFixed(4)) },
      },

      { id: `${pfx}_l1`, label: 'Nedre lokk 1', role: 'lowerLid', locked: false, start: l1, target: l1 },
      { id: `${pfx}_l2`, label: 'Nedre lokk midt', role: 'lowerLid', locked: false, start: l2, target: l2 },
      { id: `${pfx}_l3`, label: 'Nedre lokk 3', role: 'lowerLid', locked: false, start: l3, target: l3 },
    ];

    const creaseIds = [`${pfx}_c0`, `${pfx}_c1`, `${pfx}_c2`, `${pfx}_c3`, `${pfx}_c4`];
    const upperLidIds = [`${pfx}_u0`, `${pfx}_u1`, `${pfx}_u2`, `${pfx}_u3`, `${pfx}_u4`];
    const lowerLidIds = [`${pfx}_l1`, `${pfx}_l2`, `${pfx}_l3`];

    return {
      creaseIds,
      upperLidIds,
      lowerLidIds,
      points,
      triangles: buildLidStripTriangles(creaseIds, upperLidIds),
      useMidKeyform: false,
    };
  };

  return {
    side: spec.side,
    label: spec.label,
    irisCenter: spec.irisCenter,
    irisRadius: spec.irisRadius,
    maxGazeX: 0.018,
    maxGazeY: 0.012,
    lashThickness: spec.lashThickness ?? 0.0065,
    blink: makeKeyformSet('blink'),
    heavyLid: makeKeyformSet('heavy'),
  };
}

function buildCalibratedMouthRig(center: Vec2, radiusX: number, radiusY: number): MouthRig {
  const { x: cx, y: cy } = center;
  const rx = radiusX;
  const ry = radiusY;
  const r = (n: number) => Number(n.toFixed(4));

  const points: KeyformPoint[] = [
    {
      id: 'm_tl',
      label: 'Overleppe venstre',
      role: 'mouthUpper',
      locked: false,
      start: { x: r(cx - rx * 0.72), y: r(cy - ry * 0.65) },
      target: { x: r(cx - rx * 0.75), y: r(cy - ry * 0.75) },
    },
    {
      id: 'm_tc',
      label: 'Overleppe midt',
      role: 'mouthUpper',
      locked: false,
      start: { x: r(cx), y: r(cy - ry * 0.85) },
      target: { x: r(cx), y: r(cy - ry * 0.92) },
    },
    {
      id: 'm_tr',
      label: 'Overleppe høyre',
      role: 'mouthUpper',
      locked: false,
      start: { x: r(cx + rx * 0.72), y: r(cy - ry * 0.65) },
      target: { x: r(cx + rx * 0.75), y: r(cy - ry * 0.75) },
    },
    {
      id: 'm_cl',
      label: 'Munnvik venstre',
      role: 'mouthCorner',
      locked: false,
      start: { x: r(cx - rx), y: r(cy) },
      target: { x: r(cx - rx * 1.12), y: r(cy - ry * 0.45) },
    },
    {
      id: 'm_cc',
      label: 'Munn senter',
      role: 'anchor',
      locked: true,
      start: { x: r(cx), y: r(cy) },
      target: { x: r(cx), y: r(cy + ry * 0.08) },
    },
    {
      id: 'm_cr',
      label: 'Munnvik høyre',
      role: 'mouthCorner',
      locked: false,
      start: { x: r(cx + rx), y: r(cy) },
      target: { x: r(cx + rx * 1.12), y: r(cy - ry * 0.45) },
    },
    {
      id: 'm_bl',
      label: 'Underleppe venstre',
      role: 'mouthLower',
      locked: false,
      start: { x: r(cx - rx * 0.68), y: r(cy + ry * 0.72) },
      target: { x: r(cx - rx * 0.7), y: r(cy + ry * 1.05) },
    },
    {
      id: 'm_bc',
      label: 'Underleppe midt',
      role: 'mouthLower',
      locked: false,
      start: { x: r(cx), y: r(cy + ry * 0.9) },
      target: { x: r(cx), y: r(cy + ry * 1.35) },
    },
    {
      id: 'm_br',
      label: 'Underleppe høyre',
      role: 'mouthLower',
      locked: false,
      start: { x: r(cx + rx * 0.68), y: r(cy + ry * 0.72) },
      target: { x: r(cx + rx * 0.7), y: r(cy + ry * 1.05) },
    },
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
    center,
    radiusX,
    radiusY,
    points,
    triangles,
    useMidKeyform: false,
  };
}

function makeContourElement(
  id: string,
  name: string,
  zIndex: number,
  startContour: Vec2[],
  targetContour: Vec2[],
  textureSource: SceneElement['textureSource'],
  driver: SceneElement['driver'],
  opts?: {
    excludeElementIds?: string[];
    revealWhenElementIds?: string[];
    protected?: boolean;
    featherPx?: number;
  }
): SceneElement {
  const points = startContour.map((_, i) => ({ id: `${id}_p${i}`, locked: false }));
  const startPos: Record<string, Vec2> = {};
  const targetPos: Record<string, Vec2> = {};
  startContour.forEach((pt, i) => {
    const pid = points[i].id;
    startPos[pid] = { x: pt.x, y: pt.y };
    const tgt = targetContour[i] ?? pt;
    targetPos[pid] = { x: tgt.x, y: tgt.y };
  });

  return {
    id,
    name,
    zIndex,
    visible: true,
    locked: false,
    protected: opts?.protected ?? false,
    opacity: 1,
    featherPx: opts?.featherPx ?? 1.4,
    textureSource,
    excludeElementIds: opts?.excludeElementIds ?? [],
    revealWhenElementIds: opts?.revealWhenElementIds ?? [],
    points,
    keyforms: [
      { id: `${id}_start`, label: 'Start 0 %', t: 0, positions: startPos },
      { id: `${id}_target`, label: 'Mål 100 %', t: 1, positions: targetPos },
    ],
    triangles: triangulateElementContour(
      points.map((p) => p.id),
      startPos
    ),
    driver,
    origin: 'preset',
  };
}

function buildBrowPolygonFromArch(arch: Vec2[], thickness = 0.016): Vec2[] {
  const top = arch.map((p) => ({ x: p.x, y: Number((p.y - thickness * 0.45).toFixed(4)) }));
  const bot = [...arch]
    .reverse()
    .map((p) => ({ x: p.x, y: Number((p.y + thickness * 0.55).toFixed(4)) }));
  return [...top, ...bot];
}

function shiftContour(pts: Vec2[], dyOuter: number, dyInner: number, isViewerLeft: boolean): Vec2[] {
  const half = pts.length / 2;
  return pts.map((p, i) => {
    const idxAlong = i < half ? i : pts.length - 1 - i;
    const u = half > 1 ? idxAlong / (half - 1) : 0.5;
    const t = isViewerLeft ? u : 1 - u;
    const dy = dyOuter + (dyInner - dyOuter) * t;
    return { x: p.x, y: Number((p.y + dy).toFixed(4)) };
  });
}

function expandContourSimple(pts: Vec2[], ex: number, ey: number): Vec2[] {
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
      x: Number((p.x + (dx / len) * ex).toFixed(4)),
      y: Number((p.y + (dy / len) * ey).toFixed(4)),
    };
  });
}

function buildBrowSceneElements(browRArch: Vec2[], browLArch: Vec2[]): SceneElement[] {
  const browRStart = buildBrowPolygonFromArch(browRArch, 0.017);
  const browRTarget = shiftContour(browRStart, 0.008, 0.018, true);

  const browLStart = buildBrowPolygonFromArch(browLArch, 0.017);
  const browLTarget = shiftContour(browLStart, 0.008, 0.018, false);

  return [
    makeContourElement(
      'el_skin_brow_r',
      'Pannehud bak høyre bryn',
      10,
      expandContourSimple(browRStart, 0.004, 0.0045),
      expandContourSimple(browRStart, 0.004, 0.0045),
      'localSkinReconstruction',
      { type: 'none' },
      { revealWhenElementIds: ['el_brow_r'], protected: true, featherPx: 2.5 }
    ),
    makeContourElement(
      'el_skin_brow_l',
      'Pannehud bak venstre bryn',
      15,
      expandContourSimple(browLStart, 0.004, 0.0045),
      expandContourSimple(browLStart, 0.004, 0.0045),
      'localSkinReconstruction',
      { type: 'none' },
      { revealWhenElementIds: ['el_brow_l'], protected: true, featherPx: 2.5 }
    ),
    makeContourElement(
      'el_brow_r',
      'Høyre øyebryn (venstre i bilde)',
      20,
      browRStart,
      browRTarget,
      'poseReference',
      { type: 'browRight' },
      { featherPx: 1.4 }
    ),
    makeContourElement(
      'el_brow_l',
      'Venstre øyebryn (høyre i bilde)',
      25,
      browLStart,
      browLTarget,
      'poseReference',
      { type: 'browLeft' },
      { featherPx: 1.4 }
    ),
  ];
}

export function buildBasePoseFromLandmarks(params: {
  id: string;
  code: string;
  label: string;
  description: string;
  role: BasePose['role'];
  sortOrder: number;
  imageUrl: string;
  defaultTransitionTenths: number;
  symmetryAxisX: number;
  rightEye: EyeLandmarkSpec;
  leftEye: EyeLandmarkSpec;
  mouthCenter: Vec2;
  mouthRadiusX: number;
  mouthRadiusY: number;
  browRArch: Vec2[];
  browLArch: Vec2[];
  retargetingTemplate: ParameterRetargetConfig[];
  protectedZones: ProtectedZone[];
  posture: PosePostureConfig;
}): BasePose {
  const zeroRetargeting = params.retargetingTemplate.map((r) => ({ ...r, baseline: 0 }));
  const neutral = createRawZeroBaseline(zeroRetargeting);

  const rEye = buildCalibratedEyeRig(params.rightEye);
  const lEye = buildCalibratedEyeRig(params.leftEye);
  const mouth = buildCalibratedMouthRig(params.mouthCenter, params.mouthRadiusX, params.mouthRadiusY);
  const browElements = buildBrowSceneElements(params.browRArch, params.browLArch);

  // Add dedicated Z-locked Lash Booster vector eyelash layers (Z >= 100) with Start 0% -> Target 100% extremes
  const lashRStart = rEye.blink.upperLidIds
    .map((id) => rEye.blink.points.find((p) => p.id === id)?.start)
    .filter((p): p is Vec2 => Boolean(p));
  const lashRTarget = rEye.blink.upperLidIds
    .map((id) => rEye.blink.points.find((p) => p.id === id)?.target)
    .filter((p): p is Vec2 => Boolean(p));
  const lashLStart = lEye.blink.upperLidIds
    .map((id) => lEye.blink.points.find((p) => p.id === id)?.start)
    .filter((p): p is Vec2 => Boolean(p));
  const lashLTarget = lEye.blink.upperLidIds
    .map((id) => lEye.blink.points.find((p) => p.id === id)?.target)
    .filter((p): p is Vec2 => Boolean(p));

  const lashR = createLashBoosterElement({
    name: 'Øyevipper venstre (bilde)',
    startContour: lashRStart,
    targetContour: lashRTarget,
    zIndex: 100,
    strokeWidthPx: 7.5,
    opacity: 0.92,
    strokeColor: '#130A08',
    followEyeBlink: 'right',
    closedPath: false,
  });
  lashR.id = 'el_lash_r';
  lashR.parentBinding = { target: 'eyelidRight', followPosition: true, zAnchor: 'above' };

  const lashL = createLashBoosterElement({
    name: 'Øyevipper høyre (bilde)',
    startContour: lashLStart,
    targetContour: lashLTarget,
    zIndex: 105,
    strokeWidthPx: 7.5,
    opacity: 0.92,
    strokeColor: '#130A08',
    followEyeBlink: 'left',
    closedPath: false,
  });
  lashL.id = 'el_lash_l';
  lashL.parentBinding = { target: 'eyelidLeft', followPosition: true, zAnchor: 'above' };

  const elements = [...browElements, lashR, lashL];

  return {
    id: params.id,
    code: params.code,
    label: params.label,
    description: params.description,
    role: params.role,
    sortOrder: params.sortOrder,
    previewImageUrl: params.imageUrl,
    defaultTransitionTenths: params.defaultTransitionTenths,
    posture: { ...params.posture },
    referenceImageUrl: params.imageUrl,
    targetSheetUrl: '',
    sheetRegistration: { scale: 1, offsetX: 0, offsetY: 0 },
    targetExpressions: [],
    baseExpressionId: '',
    disocclusionTargetId: '',
    heavyLidTargetId: '',
    happyMouthTargetId: '',
    neutralMouthTargetId: '',
    mildSmileMouthTargetId: '',
    boredMouthTargetId: '',
    wonderMouthTargetId: '',
    symmetryAxisX: params.symmetryAxisX,
    rig: {
      rightEye: rEye,
      leftEye: lEye,
      rightBrow: {
        side: 'right',
        label: 'Høyre øyebryn',
        points: [],
        triangles: [],
        useMidKeyform: false,
      },
      leftBrow: {
        side: 'left',
        label: 'Venstre øyebryn',
        points: [],
        triangles: [],
        useMidKeyform: false,
      },
      mouth,
      protectedZones: params.protectedZones,
      elements,
    },
    retargeting: zeroRetargeting,
    neutralBaseline: neutral,
    emotionExpressions: createExpressionsForPoseRole(
      params.role ?? 'custom',
      zeroRetargeting,
      neutral
    ),
  };
}

export function buildCalibratedPoseB(
  imageUrl: string,
  retargetingTemplate: ParameterRetargetConfig[],
  protectedZones: ProtectedZone[],
  posture: PosePostureConfig
): BasePose {
  return buildBasePoseFromLandmarks({
    id: 'pose_b_board',
    code: 'B',
    label: 'Pose B — Ser på brettet',
    description:
      'Lett fremoverbøyd med blikket rolig rettet ned mot midten av sjakkbrettet når hun studerer stillingen.',
    role: 'board',
    sortOrder: 1,
    imageUrl,
    defaultTransitionTenths: 4,
    symmetryAxisX: 0.542,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.415, y: 0.488 },
      inner: { x: 0.512, y: 0.506 },
      upperArch: [
        { x: 0.436, y: 0.484 },
        { x: 0.465, y: 0.491 },
        { x: 0.494, y: 0.500 },
      ],
      lowerArch: [
        { x: 0.436, y: 0.512 },
        { x: 0.465, y: 0.516 },
        { x: 0.494, y: 0.513 },
      ],
      crease: [
        { x: 0.418, y: 0.468 },
        { x: 0.440, y: 0.462 },
        { x: 0.465, y: 0.466 },
        { x: 0.492, y: 0.476 },
        { x: 0.512, y: 0.486 },
      ],
      irisCenter: { x: 0.465, y: 0.500 },
      irisRadius: 0.028,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.578, y: 0.505 },
      outer: { x: 0.674, y: 0.485 },
      upperArch: [
        { x: 0.596, y: 0.498 },
        { x: 0.625, y: 0.489 },
        { x: 0.654, y: 0.482 },
      ],
      lowerArch: [
        { x: 0.596, y: 0.512 },
        { x: 0.625, y: 0.515 },
        { x: 0.654, y: 0.508 },
      ],
      crease: [
        { x: 0.578, y: 0.485 },
        { x: 0.598, y: 0.474 },
        { x: 0.625, y: 0.465 },
        { x: 0.652, y: 0.460 },
        { x: 0.672, y: 0.466 },
      ],
      irisCenter: { x: 0.622, y: 0.498 },
      irisRadius: 0.028,
    },
    mouthCenter: { x: 0.544, y: 0.600 },
    mouthRadiusX: 0.056,
    mouthRadiusY: 0.024,
    browRArch: [
      { x: 0.410, y: 0.442 },
      { x: 0.445, y: 0.433 },
      { x: 0.485, y: 0.438 },
      { x: 0.512, y: 0.448 },
    ],
    browLArch: [
      { x: 0.576, y: 0.444 },
      { x: 0.610, y: 0.432 },
      { x: 0.650, y: 0.427 },
      { x: 0.676, y: 0.436 },
    ],
    retargetingTemplate,
    protectedZones,
    posture,
  });
}

export function buildCalibratedPoseC(
  imageUrl: string,
  retargetingTemplate: ParameterRetargetConfig[],
  protectedZones: ProtectedZone[],
  posture: PosePostureConfig
): BasePose {
  return buildBasePoseFromLandmarks({
    id: 'pose_c_thinking',
    code: 'C',
    label: 'Pose C — Ser litt ut i lufta',
    description:
      'Ser lett opp og skrått ut i luften mens hun tenker, funderer eller regner på en variant.',
    role: 'thinking',
    sortOrder: 2,
    imageUrl,
    defaultTransitionTenths: 5,
    symmetryAxisX: 0.562,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.428, y: 0.428 },
      inner: { x: 0.528, y: 0.422 },
      upperArch: [
        { x: 0.448, y: 0.402 },
        { x: 0.478, y: 0.394 },
        { x: 0.508, y: 0.403 },
      ],
      lowerArch: [
        { x: 0.448, y: 0.448 },
        { x: 0.478, y: 0.452 },
        { x: 0.508, y: 0.443 },
      ],
      crease: [
        { x: 0.430, y: 0.408 },
        { x: 0.450, y: 0.386 },
        { x: 0.478, y: 0.378 },
        { x: 0.508, y: 0.387 },
        { x: 0.526, y: 0.404 },
      ],
      irisCenter: { x: 0.494, y: 0.424 },
      irisRadius: 0.030,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.602, y: 0.405 },
      outer: { x: 0.680, y: 0.388 },
      upperArch: [
        { x: 0.618, y: 0.381 },
        { x: 0.644, y: 0.371 },
        { x: 0.666, y: 0.375 },
      ],
      lowerArch: [
        { x: 0.618, y: 0.426 },
        { x: 0.644, y: 0.426 },
        { x: 0.666, y: 0.414 },
      ],
      crease: [
        { x: 0.602, y: 0.388 },
        { x: 0.620, y: 0.365 },
        { x: 0.644, y: 0.355 },
        { x: 0.666, y: 0.360 },
        { x: 0.678, y: 0.374 },
      ],
      irisCenter: { x: 0.652, y: 0.398 },
      irisRadius: 0.028,
    },
    mouthCenter: { x: 0.576, y: 0.528 },
    mouthRadiusX: 0.062,
    mouthRadiusY: 0.028,
    browRArch: [
      { x: 0.420, y: 0.368 },
      { x: 0.458, y: 0.354 },
      { x: 0.498, y: 0.352 },
      { x: 0.520, y: 0.360 },
    ],
    browLArch: [
      { x: 0.592, y: 0.338 },
      { x: 0.626, y: 0.326 },
      { x: 0.658, y: 0.327 },
      { x: 0.678, y: 0.338 },
    ],
    retargetingTemplate,
    protectedZones,
    posture,
  });
}

export function buildCalibratedPoseD(
  retargetingTemplate: ParameterRetargetConfig[],
  protectedZones: ProtectedZone[],
  posture: PosePostureConfig
): BasePose {
  return buildBasePoseFromLandmarks({
    id: 'pose_d_two_hands',
    code: 'D',
    label: 'Pose D — Støtter på to hender',
    description:
      'Støtter hodet i begge hender i dypt sjakkfokus. Fullstendig mappet med øyebryn, øyelokk, vipper, iris/pupill og munn.',
    role: 'thinking_two_hands',
    sortOrder: 3,
    imageUrl: DEFAULT_POSE_D_IMAGE,
    defaultTransitionTenths: 5,
    symmetryAxisX: 0.598,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.440, y: 0.486 },
      inner: { x: 0.556, y: 0.514 },
      upperArch: [
        { x: 0.464, y: 0.484 },
        { x: 0.498, y: 0.490 },
        { x: 0.530, y: 0.502 },
      ],
      lowerArch: [
        { x: 0.464, y: 0.526 },
        { x: 0.498, y: 0.536 },
        { x: 0.530, y: 0.534 },
      ],
      crease: [
        { x: 0.442, y: 0.468 },
        { x: 0.466, y: 0.466 },
        { x: 0.498, y: 0.472 },
        { x: 0.530, y: 0.484 },
        { x: 0.554, y: 0.498 },
      ],
      irisCenter: { x: 0.524, y: 0.514 },
      irisRadius: 0.032,
      lashThickness: 0.0072,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.640, y: 0.516 },
      outer: { x: 0.742, y: 0.490 },
      upperArch: [
        { x: 0.660, y: 0.504 },
        { x: 0.692, y: 0.494 },
        { x: 0.722, y: 0.488 },
      ],
      lowerArch: [
        { x: 0.660, y: 0.538 },
        { x: 0.692, y: 0.538 },
        { x: 0.722, y: 0.524 },
      ],
      crease: [
        { x: 0.640, y: 0.498 },
        { x: 0.662, y: 0.484 },
        { x: 0.692, y: 0.476 },
        { x: 0.722, y: 0.472 },
        { x: 0.740, y: 0.474 },
      ],
      irisCenter: { x: 0.676, y: 0.518 },
      irisRadius: 0.030,
      lashThickness: 0.0072,
    },
    mouthCenter: { x: 0.600, y: 0.636 },
    mouthRadiusX: 0.062,
    mouthRadiusY: 0.025,
    browRArch: [
      { x: 0.436, y: 0.446 },
      { x: 0.480, y: 0.456 },
      { x: 0.530, y: 0.472 },
      { x: 0.578, y: 0.486 },
    ],
    browLArch: [
      { x: 0.628, y: 0.486 },
      { x: 0.668, y: 0.468 },
      { x: 0.710, y: 0.448 },
      { x: 0.742, y: 0.440 },
    ],
    retargetingTemplate,
    protectedZones,
    posture,
  });
}

export function buildCalibratedPoseE(
  retargetingTemplate: ParameterRetargetConfig[],
  protectedZones: ProtectedZone[],
  posture: PosePostureConfig
): BasePose {
  return buildBasePoseFromLandmarks({
    id: 'pose_e_hand_head',
    code: 'E',
    label: 'Pose E — Hånd mot hodet',
    description:
      'Tenker hardt med én hånd mot tinningen over sjakkbrettet. Fullstendig mappet med øyebryn, øyelokk, vipper, iris/pupill og munn.',
    role: 'thinking_hand',
    sortOrder: 4,
    imageUrl: DEFAULT_POSE_E_IMAGE,
    defaultTransitionTenths: 5,
    symmetryAxisX: 0.605,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.432, y: 0.512 },
      inner: { x: 0.562, y: 0.516 },
      upperArch: [
        { x: 0.458, y: 0.504 },
        { x: 0.496, y: 0.502 },
        { x: 0.534, y: 0.506 },
      ],
      lowerArch: [
        { x: 0.458, y: 0.546 },
        { x: 0.496, y: 0.552 },
        { x: 0.534, y: 0.544 },
      ],
      crease: [
        { x: 0.434, y: 0.492 },
        { x: 0.460, y: 0.484 },
        { x: 0.496, y: 0.484 },
        { x: 0.534, y: 0.488 },
        { x: 0.560, y: 0.498 },
      ],
      irisCenter: { x: 0.524, y: 0.528 },
      irisRadius: 0.033,
      lashThickness: 0.0072,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.636, y: 0.492 },
      outer: { x: 0.730, y: 0.432 },
      upperArch: [
        { x: 0.654, y: 0.472 },
        { x: 0.684, y: 0.450 },
        { x: 0.712, y: 0.434 },
      ],
      lowerArch: [
        { x: 0.654, y: 0.514 },
        { x: 0.684, y: 0.500 },
        { x: 0.712, y: 0.478 },
      ],
      crease: [
        { x: 0.636, y: 0.472 },
        { x: 0.654, y: 0.454 },
        { x: 0.684, y: 0.432 },
        { x: 0.712, y: 0.416 },
        { x: 0.728, y: 0.414 },
      ],
      irisCenter: { x: 0.682, y: 0.478 },
      irisRadius: 0.031,
      lashThickness: 0.0072,
    },
    mouthCenter: { x: 0.632, y: 0.614 },
    mouthRadiusX: 0.066,
    mouthRadiusY: 0.028,
    browRArch: [
      { x: 0.432, y: 0.480 },
      { x: 0.478, y: 0.482 },
      { x: 0.530, y: 0.488 },
      { x: 0.576, y: 0.484 },
    ],
    browLArch: [
      { x: 0.614, y: 0.466 },
      { x: 0.654, y: 0.440 },
      { x: 0.696, y: 0.410 },
      { x: 0.724, y: 0.388 },
    ],
    retargetingTemplate,
    protectedZones,
    posture,
  });
}

export function buildCalibratedPoseF(
  retargetingTemplate: ParameterRetargetConfig[],
  protectedZones: ProtectedZone[],
  posture: PosePostureConfig
): BasePose {
  return buildBasePoseFromLandmarks({
    id: 'pose_f_losing',
    code: 'F',
    label: 'Pose F — Mot tap (inntrukne skuldre)',
    description:
      'Inntrukne skuldre når hun ser at det går mot tap på sjakkbrettet. Fullstendig mappet med øyebryn, øyelokk, vipper, iris/pupill og munn.',
    role: 'losing',
    sortOrder: 5,
    imageUrl: DEFAULT_POSE_F_IMAGE,
    defaultTransitionTenths: 6,
    symmetryAxisX: 0.602,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.446, y: 0.514 },
      inner: { x: 0.568, y: 0.514 },
      upperArch: [
        { x: 0.470, y: 0.512 },
        { x: 0.506, y: 0.510 },
        { x: 0.542, y: 0.510 },
      ],
      lowerArch: [
        { x: 0.470, y: 0.544 },
        { x: 0.506, y: 0.550 },
        { x: 0.542, y: 0.542 },
      ],
      crease: [
        { x: 0.448, y: 0.494 },
        { x: 0.472, y: 0.488 },
        { x: 0.506, y: 0.486 },
        { x: 0.542, y: 0.488 },
        { x: 0.566, y: 0.496 },
      ],
      irisCenter: { x: 0.524, y: 0.528 },
      irisRadius: 0.032,
      lashThickness: 0.007,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.648, y: 0.496 },
      outer: { x: 0.742, y: 0.466 },
      upperArch: [
        { x: 0.666, y: 0.488 },
        { x: 0.696, y: 0.476 },
        { x: 0.724, y: 0.468 },
      ],
      lowerArch: [
        { x: 0.666, y: 0.522 },
        { x: 0.696, y: 0.520 },
        { x: 0.724, y: 0.502 },
      ],
      crease: [
        { x: 0.648, y: 0.478 },
        { x: 0.668, y: 0.466 },
        { x: 0.696, y: 0.456 },
        { x: 0.724, y: 0.450 },
        { x: 0.740, y: 0.452 },
      ],
      irisCenter: { x: 0.688, y: 0.502 },
      irisRadius: 0.030,
      lashThickness: 0.007,
    },
    mouthCenter: { x: 0.626, y: 0.626 },
    mouthRadiusX: 0.062,
    mouthRadiusY: 0.025,
    browRArch: [
      { x: 0.436, y: 0.466 },
      { x: 0.482, y: 0.456 },
      { x: 0.532, y: 0.446 },
      { x: 0.574, y: 0.430 },
    ],
    browLArch: [
      { x: 0.622, y: 0.422 },
      { x: 0.662, y: 0.428 },
      { x: 0.706, y: 0.424 },
      { x: 0.740, y: 0.420 },
    ],
    retargetingTemplate,
    protectedZones,
    posture,
  });
}
