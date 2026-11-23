import {
  BasePose,
  CharacterProject,
  PoseTransition,
  ProtectedZone,
} from '../types/studio';
import {
  DEFAULT_POSE_POSTURE,
  DEFAULT_RETARGETING,
  SCHEMA_VERSION,
} from './defaultProject';
import { buildBasePoseFromLandmarks } from './posePresets';

const LUCAS_PROTECTED_ZONES: ProtectedZone[] = [
  {
    id: 'zone_hairline',
    label: 'Hårkant og krøller (beskyttet)',
    polygon: [
      { x: 0.20, y: 0.38 },
      { x: 0.28, y: 0.12 },
      { x: 0.56, y: 0.08 },
      { x: 0.82, y: 0.18 },
      { x: 0.85, y: 0.40 },
      { x: 0.72, y: 0.34 },
      { x: 0.52, y: 0.32 },
      { x: 0.34, y: 0.36 },
    ],
  },
  {
    id: 'zone_shoulders',
    label: 'Skuldre og hettegenser (beskyttet)',
    polygon: [
      { x: 0.10, y: 0.99 },
      { x: 0.18, y: 0.74 },
      { x: 0.42, y: 0.70 },
      { x: 0.70, y: 0.72 },
      { x: 0.88, y: 0.78 },
      { x: 0.92, y: 0.99 },
    ],
  },
];

export function createLucasPoses(): BasePose[] {
  const poseA = buildBasePoseFromLandmarks({
    id: 'lucas_pose_a_contact',
    code: 'A',
    label: 'Pose A — Ser på meg',
    description:
      'Hovedposisjon for landing og sosial kontakt. Lucas ser rett mot spilleren med varmt, åpent smil.',
    role: 'contact',
    sortOrder: 0,
    imageUrl: '/assets/poses/lucas/lucas_pose_a.png',
    defaultTransitionTenths: 4,
    symmetryAxisX: 0.580,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.410, y: 0.506 },
      inner: { x: 0.548, y: 0.508 },
      upperArch: [
        { x: 0.436, y: 0.464 },
        { x: 0.480, y: 0.456 },
        { x: 0.524, y: 0.472 },
      ],
      lowerArch: [
        { x: 0.436, y: 0.542 },
        { x: 0.480, y: 0.546 },
        { x: 0.524, y: 0.538 },
      ],
      crease: [
        { x: 0.412, y: 0.480 },
        { x: 0.440, y: 0.448 },
        { x: 0.480, y: 0.440 },
        { x: 0.524, y: 0.456 },
        { x: 0.546, y: 0.486 },
      ],
      irisCenter: { x: 0.488, y: 0.504 },
      irisRadius: 0.044,
      lashThickness: 0.0062,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.646, y: 0.514 },
      outer: { x: 0.768, y: 0.512 },
      upperArch: [
        { x: 0.672, y: 0.476 },
        { x: 0.712, y: 0.466 },
        { x: 0.748, y: 0.480 },
      ],
      lowerArch: [
        { x: 0.672, y: 0.550 },
        { x: 0.712, y: 0.554 },
        { x: 0.748, y: 0.542 },
      ],
      crease: [
        { x: 0.646, y: 0.492 },
        { x: 0.674, y: 0.460 },
        { x: 0.712, y: 0.450 },
        { x: 0.748, y: 0.464 },
        { x: 0.766, y: 0.492 },
      ],
      irisCenter: { x: 0.706, y: 0.514 },
      irisRadius: 0.042,
      lashThickness: 0.0062,
    },
    mouthCenter: { x: 0.588, y: 0.684 },
    mouthRadiusX: 0.088,
    mouthRadiusY: 0.040,
    browRArch: [
      { x: 0.396, y: 0.414 },
      { x: 0.446, y: 0.390 },
      { x: 0.504, y: 0.386 },
      { x: 0.556, y: 0.398 },
    ],
    browLArch: [
      { x: 0.664, y: 0.402 },
      { x: 0.710, y: 0.398 },
      { x: 0.752, y: 0.410 },
      { x: 0.778, y: 0.428 },
    ],
    retargetingTemplate: DEFAULT_RETARGETING,
    protectedZones: LUCAS_PROTECTED_ZONES,
    posture: DEFAULT_POSE_POSTURE,
  });

  const poseB = buildBasePoseFromLandmarks({
    id: 'lucas_pose_b_board',
    code: 'B',
    label: 'Pose B — Tenker over brettet',
    description:
      'Konsentrert med hånden mot haken mens han studerer sjakkstillingen nøye.',
    role: 'board',
    sortOrder: 1,
    imageUrl: '/assets/poses/lucas/lucas_pose_b.png',
    defaultTransitionTenths: 4,
    symmetryAxisX: 0.576,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.396, y: 0.586 },
      inner: { x: 0.524, y: 0.600 },
      upperArch: [
        { x: 0.422, y: 0.580 },
        { x: 0.462, y: 0.584 },
        { x: 0.500, y: 0.592 },
      ],
      lowerArch: [
        { x: 0.422, y: 0.628 },
        { x: 0.462, y: 0.636 },
        { x: 0.500, y: 0.628 },
      ],
      crease: [
        { x: 0.398, y: 0.566 },
        { x: 0.424, y: 0.562 },
        { x: 0.462, y: 0.568 },
        { x: 0.500, y: 0.576 },
        { x: 0.522, y: 0.584 },
      ],
      irisCenter: { x: 0.478, y: 0.610 },
      irisRadius: 0.036,
      lashThickness: 0.0062,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.608, y: 0.606 },
      outer: { x: 0.716, y: 0.588 },
      upperArch: [
        { x: 0.630, y: 0.596 },
        { x: 0.666, y: 0.586 },
        { x: 0.696, y: 0.582 },
      ],
      lowerArch: [
        { x: 0.630, y: 0.636 },
        { x: 0.666, y: 0.634 },
        { x: 0.696, y: 0.620 },
      ],
      crease: [
        { x: 0.608, y: 0.588 },
        { x: 0.632, y: 0.578 },
        { x: 0.666, y: 0.570 },
        { x: 0.696, y: 0.568 },
        { x: 0.714, y: 0.572 },
      ],
      irisCenter: { x: 0.648, y: 0.614 },
      irisRadius: 0.034,
      lashThickness: 0.0062,
    },
    mouthCenter: { x: 0.546, y: 0.746 },
    mouthRadiusX: 0.068,
    mouthRadiusY: 0.026,
    browRArch: [
      { x: 0.386, y: 0.528 },
      { x: 0.440, y: 0.542 },
      { x: 0.496, y: 0.560 },
      { x: 0.546, y: 0.574 },
    ],
    browLArch: [
      { x: 0.608, y: 0.576 },
      { x: 0.654, y: 0.556 },
      { x: 0.700, y: 0.534 },
      { x: 0.734, y: 0.526 },
    ],
    retargetingTemplate: DEFAULT_RETARGETING,
    protectedZones: LUCAS_PROTECTED_ZONES,
    posture: DEFAULT_POSE_POSTURE,
  });

  const poseC = buildBasePoseFromLandmarks({
    id: 'lucas_pose_c_thinking',
    code: 'C',
    label: 'Pose C — Ser opp / funderer',
    description:
      'Ser lett opp og skrått ut i luften mens han regner på en variant.',
    role: 'thinking',
    sortOrder: 2,
    imageUrl: '/assets/poses/lucas/lucas_pose_c.png',
    defaultTransitionTenths: 5,
    symmetryAxisX: 0.586,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.416, y: 0.476 },
      inner: { x: 0.556, y: 0.454 },
      upperArch: [
        { x: 0.442, y: 0.428 },
        { x: 0.486, y: 0.416 },
        { x: 0.530, y: 0.424 },
      ],
      lowerArch: [
        { x: 0.442, y: 0.504 },
        { x: 0.486, y: 0.502 },
        { x: 0.530, y: 0.488 },
      ],
      crease: [
        { x: 0.418, y: 0.446 },
        { x: 0.446, y: 0.408 },
        { x: 0.486, y: 0.398 },
        { x: 0.530, y: 0.408 },
        { x: 0.554, y: 0.436 },
      ],
      irisCenter: { x: 0.502, y: 0.456 },
      irisRadius: 0.042,
      lashThickness: 0.0062,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.646, y: 0.430 },
      outer: { x: 0.752, y: 0.398 },
      upperArch: [
        { x: 0.670, y: 0.384 },
        { x: 0.706, y: 0.368 },
        { x: 0.736, y: 0.374 },
      ],
      lowerArch: [
        { x: 0.670, y: 0.464 },
        { x: 0.706, y: 0.458 },
        { x: 0.736, y: 0.436 },
      ],
      crease: [
        { x: 0.646, y: 0.406 },
        { x: 0.672, y: 0.368 },
        { x: 0.706, y: 0.354 },
        { x: 0.736, y: 0.360 },
        { x: 0.750, y: 0.382 },
      ],
      irisCenter: { x: 0.712, y: 0.410 },
      irisRadius: 0.040,
      lashThickness: 0.0062,
    },
    mouthCenter: { x: 0.630, y: 0.584 },
    mouthRadiusX: 0.084,
    mouthRadiusY: 0.032,
    browRArch: [
      { x: 0.380, y: 0.382 },
      { x: 0.432, y: 0.352 },
      { x: 0.490, y: 0.336 },
      { x: 0.542, y: 0.338 },
    ],
    browLArch: [
      { x: 0.620, y: 0.312 },
      { x: 0.672, y: 0.300 },
      { x: 0.720, y: 0.302 },
      { x: 0.750, y: 0.324 },
    ],
    retargetingTemplate: DEFAULT_RETARGETING,
    protectedZones: LUCAS_PROTECTED_ZONES,
    posture: DEFAULT_POSE_POSTURE,
  });

  const poseD = buildBasePoseFromLandmarks({
    id: 'lucas_pose_d_victory',
    code: 'D',
    label: 'Pose D — Seier / jubel',
    description:
      'Feirer et sterkt trekk eller seier med hevede knyttnever og strålende smil.',
    role: 'celebration',
    sortOrder: 3,
    imageUrl: '/assets/poses/lucas/lucas_pose_d.png',
    defaultTransitionTenths: 4,
    symmetryAxisX: 0.534,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.372, y: 0.532 },
      inner: { x: 0.482, y: 0.526 },
      upperArch: [
        { x: 0.396, y: 0.514 },
        { x: 0.432, y: 0.508 },
        { x: 0.462, y: 0.516 },
      ],
      lowerArch: [
        { x: 0.396, y: 0.536 },
        { x: 0.432, y: 0.532 },
        { x: 0.462, y: 0.534 },
      ],
      crease: [
        { x: 0.374, y: 0.506 },
        { x: 0.398, y: 0.494 },
        { x: 0.432, y: 0.490 },
        { x: 0.462, y: 0.498 },
        { x: 0.480, y: 0.510 },
      ],
      irisCenter: { x: 0.432, y: 0.522 },
      irisRadius: 0.030,
      lashThickness: 0.0058,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.562, y: 0.528 },
      outer: { x: 0.644, y: 0.536 },
      upperArch: [
        { x: 0.582, y: 0.518 },
        { x: 0.606, y: 0.516 },
        { x: 0.628, y: 0.524 },
      ],
      lowerArch: [
        { x: 0.582, y: 0.536 },
        { x: 0.606, y: 0.536 },
        { x: 0.628, y: 0.540 },
      ],
      crease: [
        { x: 0.562, y: 0.508 },
        { x: 0.582, y: 0.500 },
        { x: 0.606, y: 0.498 },
        { x: 0.628, y: 0.506 },
        { x: 0.642, y: 0.518 },
      ],
      irisCenter: { x: 0.604, y: 0.528 },
      irisRadius: 0.028,
      lashThickness: 0.0058,
    },
    mouthCenter: { x: 0.526, y: 0.642 },
    mouthRadiusX: 0.080,
    mouthRadiusY: 0.044,
    browRArch: [
      { x: 0.354, y: 0.462 },
      { x: 0.396, y: 0.440 },
      { x: 0.444, y: 0.436 },
      { x: 0.484, y: 0.450 },
    ],
    browLArch: [
      { x: 0.564, y: 0.452 },
      { x: 0.602, y: 0.446 },
      { x: 0.634, y: 0.458 },
      { x: 0.654, y: 0.474 },
    ],
    retargetingTemplate: DEFAULT_RETARGETING,
    protectedZones: LUCAS_PROTECTED_ZONES,
    posture: DEFAULT_POSE_POSTURE,
  });

  const poseE = buildBasePoseFromLandmarks({
    id: 'lucas_pose_e_two_hands',
    code: 'E',
    label: 'Pose E — Støtter på to hender',
    description:
      'Støtter hodet i begge hender med nysgjerrig, avslappet smil mens han følger med.',
    role: 'thinking_two_hands',
    sortOrder: 4,
    imageUrl: '/assets/poses/lucas/lucas_pose_e.png',
    defaultTransitionTenths: 5,
    symmetryAxisX: 0.584,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.422, y: 0.476 },
      inner: { x: 0.556, y: 0.462 },
      upperArch: [
        { x: 0.448, y: 0.430 },
        { x: 0.490, y: 0.420 },
        { x: 0.532, y: 0.430 },
      ],
      lowerArch: [
        { x: 0.448, y: 0.508 },
        { x: 0.490, y: 0.510 },
        { x: 0.532, y: 0.496 },
      ],
      crease: [
        { x: 0.424, y: 0.446 },
        { x: 0.450, y: 0.410 },
        { x: 0.490, y: 0.400 },
        { x: 0.532, y: 0.412 },
        { x: 0.554, y: 0.442 },
      ],
      irisCenter: { x: 0.502, y: 0.466 },
      irisRadius: 0.044,
      lashThickness: 0.0062,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.672, y: 0.448 },
      outer: { x: 0.796, y: 0.422 },
      upperArch: [
        { x: 0.696, y: 0.402 },
        { x: 0.736, y: 0.388 },
        { x: 0.772, y: 0.396 },
      ],
      lowerArch: [
        { x: 0.696, y: 0.484 },
        { x: 0.736, y: 0.480 },
        { x: 0.772, y: 0.462 },
      ],
      crease: [
        { x: 0.672, y: 0.422 },
        { x: 0.698, y: 0.384 },
        { x: 0.736, y: 0.372 },
        { x: 0.772, y: 0.380 },
        { x: 0.794, y: 0.404 },
      ],
      irisCenter: { x: 0.734, y: 0.436 },
      irisRadius: 0.042,
      lashThickness: 0.0062,
    },
    mouthCenter: { x: 0.626, y: 0.614 },
    mouthRadiusX: 0.088,
    mouthRadiusY: 0.032,
    browRArch: [
      { x: 0.386, y: 0.390 },
      { x: 0.436, y: 0.360 },
      { x: 0.496, y: 0.346 },
      { x: 0.548, y: 0.352 },
    ],
    browLArch: [
      { x: 0.654, y: 0.336 },
      { x: 0.706, y: 0.328 },
      { x: 0.758, y: 0.336 },
      { x: 0.796, y: 0.354 },
    ],
    retargetingTemplate: DEFAULT_RETARGETING,
    protectedZones: LUCAS_PROTECTED_ZONES,
    posture: DEFAULT_POSE_POSTURE,
  });

  const poseF = buildBasePoseFromLandmarks({
    id: 'lucas_pose_f_losing',
    code: 'F',
    label: 'Pose F — Mot tap / skuffet',
    description:
      'Inntrukne skuldre og senket blikk når stillingen går mot tap på sjakkbrettet.',
    role: 'losing',
    sortOrder: 5,
    imageUrl: '/assets/poses/lucas/lucas_pose_f.png',
    defaultTransitionTenths: 6,
    symmetryAxisX: 0.584,
    rightEye: {
      side: 'right',
      label: 'Venstre øye i bilde',
      outer: { x: 0.410, y: 0.520 },
      inner: { x: 0.548, y: 0.556 },
      upperArch: [
        { x: 0.438, y: 0.524 },
        { x: 0.478, y: 0.534 },
        { x: 0.518, y: 0.546 },
      ],
      lowerArch: [
        { x: 0.438, y: 0.562 },
        { x: 0.478, y: 0.576 },
        { x: 0.518, y: 0.574 },
      ],
      crease: [
        { x: 0.412, y: 0.502 },
        { x: 0.440, y: 0.504 },
        { x: 0.478, y: 0.514 },
        { x: 0.518, y: 0.528 },
        { x: 0.546, y: 0.542 },
      ],
      irisCenter: { x: 0.486, y: 0.552 },
      irisRadius: 0.034,
      lashThickness: 0.0062,
    },
    leftEye: {
      side: 'left',
      label: 'Høyre øye i bilde',
      inner: { x: 0.646, y: 0.564 },
      outer: { x: 0.760, y: 0.568 },
      upperArch: [
        { x: 0.670, y: 0.560 },
        { x: 0.706, y: 0.558 },
        { x: 0.738, y: 0.562 },
      ],
      lowerArch: [
        { x: 0.670, y: 0.594 },
        { x: 0.706, y: 0.600 },
        { x: 0.738, y: 0.592 },
      ],
      crease: [
        { x: 0.646, y: 0.546 },
        { x: 0.672, y: 0.540 },
        { x: 0.706, y: 0.540 },
        { x: 0.738, y: 0.546 },
        { x: 0.758, y: 0.552 },
      ],
      irisCenter: { x: 0.698, y: 0.576 },
      irisRadius: 0.032,
      lashThickness: 0.0062,
    },
    mouthCenter: { x: 0.562, y: 0.716 },
    mouthRadiusX: 0.068,
    mouthRadiusY: 0.026,
    browRArch: [
      { x: 0.422, y: 0.456 },
      { x: 0.474, y: 0.464 },
      { x: 0.532, y: 0.470 },
      { x: 0.586, y: 0.466 },
    ],
    browLArch: [
      { x: 0.668, y: 0.476 },
      { x: 0.714, y: 0.490 },
      { x: 0.758, y: 0.504 },
      { x: 0.790, y: 0.516 },
    ],
    retargetingTemplate: DEFAULT_RETARGETING,
    protectedZones: LUCAS_PROTECTED_ZONES,
    posture: DEFAULT_POSE_POSTURE,
  });

  return [poseA, poseB, poseC, poseD, poseE, poseF];
}

export function createLucasTransitions(): PoseTransition[] {
  return [
    { id: 'ltr_a_b', fromPoseId: 'lucas_pose_a_contact', toPoseId: 'lucas_pose_b_board', mode: 'fade', durationTenths: 4, curve: 'easeInOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_a_c', fromPoseId: 'lucas_pose_a_contact', toPoseId: 'lucas_pose_c_thinking', mode: 'fade', durationTenths: 5, curve: 'easeInOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_a_d', fromPoseId: 'lucas_pose_a_contact', toPoseId: 'lucas_pose_d_victory', mode: 'fade', durationTenths: 4, curve: 'easeOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_a_e', fromPoseId: 'lucas_pose_a_contact', toPoseId: 'lucas_pose_e_two_hands', mode: 'fade', durationTenths: 5, curve: 'easeInOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_a_f', fromPoseId: 'lucas_pose_a_contact', toPoseId: 'lucas_pose_f_losing', mode: 'fade', durationTenths: 6, curve: 'easeInOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_b_c', fromPoseId: 'lucas_pose_b_board', toPoseId: 'lucas_pose_c_thinking', mode: 'fade', durationTenths: 5, curve: 'easeInOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_b_d', fromPoseId: 'lucas_pose_b_board', toPoseId: 'lucas_pose_d_victory', mode: 'fade', durationTenths: 4, curve: 'easeOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_b_e', fromPoseId: 'lucas_pose_b_board', toPoseId: 'lucas_pose_e_two_hands', mode: 'fade', durationTenths: 5, curve: 'easeInOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_b_f', fromPoseId: 'lucas_pose_b_board', toPoseId: 'lucas_pose_f_losing', mode: 'fade', durationTenths: 6, curve: 'easeInOut', inbetweens: [], bidirectional: true },
    { id: 'ltr_e_f', fromPoseId: 'lucas_pose_e_two_hands', toPoseId: 'lucas_pose_f_losing', mode: 'fade', durationTenths: 6, curve: 'easeInOut', inbetweens: [], bidirectional: true },
  ];
}

export function createDefaultLucasProject(): CharacterProject {
  const poses = createLucasPoses();
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'lucas-character-01',
    name: 'Lucas',
    updatedAt: now,
    defaultPoseId: poses[0].id,
    activePoseId: poses[0].id,
    poses,
    transitions: createLucasTransitions(),
    versions: [
      {
        id: 'ver_initial_lucas',
        name: 'Grunnkalibrering Lucas (6 poser A–F)',
        note: 'Alle 6 grunnposisjoner for Lucas med øyelokk, vipper, iris, øyebryn, munn, uttrykk og overganger.',
        createdAt: now,
        poseSnapshot: structuredClone(poses[0]),
      },
    ],
  };
}

export function createNewCharacterProject(name: string): CharacterProject {
  const base = createDefaultLucasProject();
  const now = new Date().toISOString();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'karakter';
  const id = `${slug}-${Date.now().toString(36).slice(-4)}`;
  const firstPose: BasePose = {
    ...structuredClone(base.poses[0]),
    id: `${id}_pose_a`,
    code: 'A',
    label: 'Pose A — Grunnposisjon',
    description: `Hovedposisjon for ${name}. Last opp eget referansebilde under Poser.`,
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    updatedAt: now,
    defaultPoseId: firstPose.id,
    activePoseId: firstPose.id,
    poses: [firstPose],
    transitions: [],
    versions: [
      {
        id: `ver_init_${id}`,
        name: `Opprettet ${name}`,
        note: 'Startposisjon klar for eget referansebilde og kalibrering.',
        createdAt: now,
        poseSnapshot: structuredClone(firstPose),
      },
    ],
  };
}
