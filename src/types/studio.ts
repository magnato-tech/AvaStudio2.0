export type WorkspaceTab = 'reference' | 'editor' | 'micromimicry' | 'transitions' | 'player' | 'versions';

export type KeyformStage = 'start' | 'mid' | 'target';

export type CalibrationTargetKind = 'blink' | 'heavyLid' | 'gaze' | 'elements' | 'mouth' | 'mouthShape';

export type EyeSide = 'left' | 'right'; // Anatomical: 'left' = viewer-right, 'right' = viewer-left
export type EyeSelection = 'right' | 'left' | 'both';

export interface Vec2 {
  x: number; // Normalized [0..1]
  y: number; // Normalized [0..1]
}

export type PointRole =
  | 'cornerOuter'
  | 'cornerInner'
  | 'upperLid'
  | 'lowerLid'
  | 'crease'
  | 'brow'
  | 'mouthCorner'
  | 'mouthUpper'
  | 'mouthLower'
  | 'anchor';

export interface KeyformPoint {
  id: string;
  label: string;
  role: PointRole;
  locked: boolean;
  start: Vec2;
  mid?: Vec2; // Optional 50% intermediate keyform
  target: Vec2;
}

export interface TriangleDef {
  a: string; // Point ID
  b: string;
  c: string;
}

export interface EyeKeyformSet {
  /** Upper eyelid lash curve points (ordered outer -> inner or inner -> outer consistently) */
  upperLidIds: string[];
  /** Upper socket / crease anchor row above upperLid */
  creaseIds: string[];
  /** Lower eyelid rim points (between corners) */
  lowerLidIds: string[];
  /** All points belonging to this eye keyform set */
  points: KeyformPoint[];
  /** Fixed triangle topology referencing point IDs (crease <-> upperLid ArtMesh) */
  triangles: TriangleDef[];
  /** Whether optional 50% mid keyform is active */
  useMidKeyform: boolean;
}

export interface EyeRig {
  side: EyeSide; // 'right' = viewer-left eye, 'left' = viewer-right eye
  label: string;
  /** Iris center and radius in normalized Pose A coordinates */
  irisCenter: Vec2;
  irisRadius: number;
  /** Maximum gaze travel in normalized image units */
  maxGazeX: number;
  maxGazeY: number;
  /** Upper eyelash rendering thickness (relative to image width) */
  lashThickness: number;
  /** Render style for eyelashes during blinks ('feminine' default for backwards compat, 'natural' for male/clean rim) */
  lashStyle?: 'feminine' | 'natural';
  /** True when the base pose already has eyes closed at rest (e.g. laughing/jubel eyes); skips open sclera/iris synthesis */
  closedAtRest?: boolean;
  /** Keyform set for full blink (0% open -> 100% closed) */
  blink: EyeKeyformSet;
  /** Keyform set for heavy/bored eyelid (0% open -> 100% heavy half-closed) */
  heavyLid: EyeKeyformSet;
}

export interface BrowRig {
  side: EyeSide;
  label: string;
  points: KeyformPoint[]; // start = Pose A neutral, target = lowered/furrowed brow
  triangles: TriangleDef[];
  useMidKeyform: boolean;
}

export interface MouthRig {
  label: string;
  center: Vec2;
  radiusX: number;
  radiusY: number;
  points: KeyformPoint[]; // start = Pose A open smile, target = calm/bored downturn
  triangles: TriangleDef[];
  useMidKeyform: boolean;
}

/**
 * "O-munn" ArtMesh: the real open mouth from an expression's uploaded target image, deformed by a
 * mouth mesh onto the figure. Driven by the `mouthFunnel` blendshape (0 = rest mouth, 1 = max).
 * ArtMesh is the source of truth: points[].start = rest (closed) mouth on the figure, points[].target =
 * max open mouth on the figure, texturePoints = the same lip points on the target image (pixel source).
 */
export interface MouthShapeRig {
  label: string;
  /** Emotion expression whose uploaded target image supplies the real mouth pixels */
  sourceExpressionId: string;
  /** Lip points on the target image (normalized target-image coordinates), keyed by point id */
  texturePoints: Record<string, Vec2>;
  /** start = rest mouth on figure (0 %), optional mid (50 %), target = max open mouth on figure (100 %) */
  points: KeyformPoint[];
  triangles: TriangleDef[];
  useMidKeyform: boolean;
  /** Size of the soft skin ring around the lips that blends the target pixels into the face (1.4..2.6) */
  blendRing: number;
}

/** Blendshape that drives a mouth shape (left/right pairs are averaged). */
export type MouthDriverKey = 'smile' | 'frown' | 'press' | 'funnel' | 'jawOpen';

/** Where a mouth shape takes its real pixels from. */
export type MouthShapeSource =
  | { kind: 'expression'; expressionId: string } // uploaded target image of an emotion expression
  | { kind: 'sheet'; targetId: string }; // aligned cell of the pose's 3x3 target sheet

/** One mouth shape in the library (e.g. O-munn, åpent smil, trist). */
export interface MouthShapeDef {
  id: string;
  label: string;
  enabled: boolean;
  source: MouthShapeSource;
  /** weight = rise(from..to) × (1 − rise(fadeFrom..fadeTo)) of the driver value above the pose's neutral */
  driver: { key: MouthDriverKey; from: number; to: number; fadeFrom?: number; fadeTo?: number };
  /** Lip points on the source image (normalized source-image coordinates) = where the pixels come from */
  texturePoints: Record<string, Vec2>;
  /** Lip points on the figure at 100 % (the max limit) */
  maxPoints: Record<string, Vec2>;
  /** Optional lip points on the figure at 50 % */
  midPoints?: Record<string, Vec2>;
}

/**
 * Munnformer: library of real mouth shapes sharing one 10-point lip mesh. ArtMesh is the source of
 * truth for rest/mid/max and texture points; Mikromimikk only drives the weights through blendshapes.
 */
export interface MouthShapeLibrary {
  /** The figure's own mouth at rest (0 %), shared by all shapes */
  restPoints: Record<string, Vec2>;
  triangles: TriangleDef[];
  shapes: MouthShapeDef[];
  /** Size of the soft skin ring around the lips that blends the shape pixels into the face (1.4..2.6) */
  blendRing: number;
  lockedIds?: string[];
}

export interface ProtectedZone {
  id: string;
  label: string;
  polygon: Vec2[];
}

export type ElementTextureSource =
  | 'poseReference'
  | 'targetExpression'
  | 'customImage'
  | 'localSkinReconstruction'
  | 'vectorLash';

export interface VectorLashStyle {
  /** Brush stroke thickness in pixels at 1024px reference width */
  strokeWidthPx: number;
  /** Stroke color hex (e.g. '#130A08') */
  strokeColor: string;
  /** False for open calligraphic eyelash curve, true for closed filled/stroked silhouette */
  closedPath: boolean;
  /** Automatically drive this vector lash layer from an eye's blink factor so it moves with the lid */
  followEyeBlink: EyeSide | 'none';
  /** When true, fades in only once blink begins so 0% resting pose remains untouched */
  revealOnBlink?: boolean;
}

export interface ElementPointMeta {
  id: string;
  locked: boolean;
}

export interface ElementKeyform {
  id: string;
  label: string;
  /** Interpolation stop in [0..1]. 0 = Start, 1 = Target, anything in (0,1) = custom intermediate */
  t: number;
  positions: Record<string, Vec2>;
}

/** Max brow motion at Mikromimikk value 1.0, set in ArtMesh (fractions of image height). */
export interface BrowRangeConfig {
  /** "Indre bryn opp" at 100 %: max lift of the inner brow end */
  innerLift: number;
  /** "Ytre bryn opp" at 100 %: max lift of the outer brow end */
  outerLift: number;
  /** "Bryn ned" at 100 %: extra lowering on top of the Mål 100 % keyform */
  extraDown: number;
  /** "Brynkurve" at 100 %: max inner curl of the S-curve */
  curve: number;
}

export interface ElementDriverConfig {
  type: 'none' | 'browRight' | 'browLeft' | 'blendshape';
  blendshapeKey?: BlendshapeKey;
  /** Brow drivers only: max range calibrated in ArtMesh. Missing = built-in defaults. */
  browRange?: BrowRangeConfig;
}

export type ElementParentTarget =
  | 'none'
  | 'head'
  | 'eyelidRight'
  | 'eyelidLeft'
  | 'irisRight'
  | 'irisLeft'
  | 'element';

export interface ElementParentBinding {
  /** Which anatomical region or parent element this layer follows */
  target: ElementParentTarget;
  /** Target element ID when target === 'element' */
  parentElementId?: string;
  /** Follow parent's dynamic translation / movement */
  followPosition: boolean;
  /** Lock Z-ordering relative to the parent target */
  zAnchor: 'free' | 'above' | 'below';
}

export interface SceneElement {
  id: string;
  name: string;
  zIndex: number;
  /** When true, locks this element's Z-index strictly above the eyelid ArtMesh (>= 100) so it stays visible during blinks */
  zLockedAboveEyelid?: boolean;
  /** Optional parent-child lock (e.g. eyelashes -> eyelid, catchlight -> iris, hair -> head) */
  parentBinding?: ElementParentBinding;
  visible: boolean;
  locked: boolean;
  protected: boolean;
  opacity: number; // 0..1
  featherPx: number; // 0..6
  textureSource: ElementTextureSource;
  /** Dedicated vector brush parameters when textureSource === 'vectorLash' */
  vectorStyle?: VectorLashStyle;
  targetExpressionId?: string;
  customTextureUrl?: string;
  /** Higher-Z element IDs whose pixels should be excluded when sampling this element's texture */
  excludeElementIds: string[];
  /** Optional linked element IDs; when non-empty, this reconstruction layer only fades in as linked elements move */
  revealWhenElementIds: string[];
  /** Arbitrary contour points (N >= 3 for closed elements, N >= 2 for open vectorLash curves) */
  points: ElementPointMeta[];
  /** Sorted keyforms (always t=0 Start and t=1 Target, plus unlimited custom intermediates) */
  keyforms: ElementKeyform[];
  /** Auto-triangulated fixed topology over start contour */
  triangles: TriangleDef[];
  /** Optional connection to Micromimicry parameters */
  driver: ElementDriverConfig;
  /** Provenance marker prepared for optional future AI contour/texture suggestions */
  origin?: 'manual' | 'preset' | 'ai-suggested';
}

export interface TargetExpressionDef {
  id: string;
  label: string;
  description: string;
  gridRow: number; // 0..2 in 3x3 sheet
  gridCol: number; // 0..2 in 3x3 sheet
  customImageUrl?: string; // Optional single-image override
}

export interface SheetRegistration {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export type BlendshapeKey =
  | 'eyeBlinkLeft'
  | 'eyeBlinkRight'
  | 'eyeSquintLeft'
  | 'eyeSquintRight'
  | 'eyeWideLeft'
  | 'eyeWideRight'
  | 'eyeLidFlat'
  | 'eyeLidTilt'
  | 'eyeLowerLidUp'
  | 'eyeLookInLeft'
  | 'eyeLookOutLeft'
  | 'eyeLookUpLeft'
  | 'eyeLookDownLeft'
  | 'eyeLookInRight'
  | 'eyeLookOutRight'
  | 'eyeLookUpRight'
  | 'eyeLookDownRight'
  | 'browDownLeft'
  | 'browDownRight'
  | 'browInnerUp'
  | 'browOuterUpLeft'
  | 'browOuterUpRight'
  | 'browCurve'
  | 'mouthSmileLeft'
  | 'mouthSmileRight'
  | 'mouthFrownLeft'
  | 'mouthFrownRight'
  | 'mouthPressLeft'
  | 'mouthPressRight'
  | 'mouthFunnel'
  | 'cheekSquintLeft'
  | 'cheekSquintRight'
  | 'jawOpen';

export type BlendshapeValues = Record<BlendshapeKey, number>;

export type EmotionElementGroup = 'eyelids' | 'gaze' | 'brows' | 'mouth' | 'cheeks';

export type EmotionEasingCurve = 'easeInOut' | 'easeOut' | 'easeIn' | 'linear';

export interface EmotionTimingConfig {
  /** Transition duration from start -> target in tenths of a second (1..100 => 0.1s..10.0s) */
  inDurationTenths: number;
  /** Optional hold duration at target before returning, in tenths of a second (0..100) */
  holdDurationTenths: number;
  /** Whether the expression automatically returns to start/neutral after holding */
  returnEnabled: boolean;
  /** Return duration target -> start in tenths of a second (1..100 => 0.1s..10.0s) */
  returnDurationTenths: number;
  /** Interpolation easing curve */
  curve: EmotionEasingCurve;
}

/** Uploaded artist target image for one expression (stored separately from the pose doc). */
export interface ExpressionTargetImage {
  /** Key into the separate expression image store (IndexedDB `expressionImages` + Firestore `expression_images`) */
  imageId: string;
  fileName?: string;
  /** Alignment of the target image over the figure (scale around center, normalized offsets) */
  registration: { scale: number; offsetX: number; offsetY: number };
  uploadedAt: number;
}

/**
 * Per-expression ArtMesh fine-tuning: normalized point deltas (dx, dy) added on top of the
 * slider-evaluated rig position, scaled by the group's playback weight (0 at Start, 1 at Target).
 */
export interface ExpressionMeshOffsets {
  /** SceneElement id -> point id -> delta (brows, skin layers, Lash Booster, custom layers) */
  elements?: Record<string, Record<string, Vec2>>;
  /** Eyelid/crease keyform point ids (e.g. r_u1, l_c2) -> delta, applied to blink/heavyLid sets */
  eyes?: { right?: Record<string, Vec2>; left?: Record<string, Vec2> };
  /** Iris center delta per eye */
  iris?: { right?: Vec2; left?: Vec2 };
  /** Mouth keyform point id -> delta */
  mouth?: Record<string, Vec2>;
}

/** Per element-group timing: delay before the group starts and its own in-duration (tenths of a second). */
export interface GroupTiming {
  delayTenths: number;
  durationTenths: number;
}

/** Optional render overlay for an active expression (Studio + Ava Player). */
export interface ExpressionRenderOverlay {
  meshOffsets: ExpressionMeshOffsets;
  /** 0..1 weight per element group (gaze weight drives iris offsets; elements map to group via element semantics) */
  groupWeights: Record<EmotionElementGroup, number>;
}

export interface EmotionExpression {
  id: string;
  name: string;
  description: string;
  /** When true, Start (0%) follows the pose's shared neutralBaseline */
  usePoseNeutralAsStart: boolean;
  /** Saved start position values (used when usePoseNeutralAsStart is false, or synced with neutral) */
  startValues: BlendshapeValues;
  /** Saved target position values for this emotion */
  targetValues: BlendshapeValues;
  /** Which anatomical element groups are controlled by this emotion */
  enabledGroups: Record<EmotionElementGroup, boolean>;
  /** Timing settings in tenths of a second + easing curve */
  timing: EmotionTimingConfig;
  /** Uploaded target image for visual verification (Studio only, never published) */
  targetImage?: ExpressionTargetImage;
  /** Per-expression ArtMesh point deltas (published) */
  meshOffsets?: ExpressionMeshOffsets;
  /** Per-group delay + duration (published). Missing group = delay 0, duration = timing.inDurationTenths */
  groupTiming?: Partial<Record<EmotionElementGroup, GroupTiming>>;
}

export interface ParameterRetargetConfig {
  key: BlendshapeKey;
  label: string;
  group: EmotionElementGroup;
  /** Pose-specific baseline in reference image (e.g. Pose A already smiles lightly) */
  baseline: number;
  min: number;
  max: number;
  gain: number;
}

export type BasePoseRole =
  | 'contact'
  | 'board'
  | 'thinking'
  | 'thinking_hand'
  | 'thinking_two_hands'
  | 'celebration'
  | 'losing'
  | 'custom';

export interface PosePostureConfig {
  /** Fine 2D head tilt adjustment in degrees (-8..+8) */
  headTiltDeg: number;
  /** Fine normalized X offset (-0.05..+0.05) */
  headOffsetX: number;
  /** Fine normalized Y offset (-0.05..+0.05) */
  headOffsetY: number;
  /** Optional subtle shoulder line tilt metadata / adjustment in degrees (-6..+6) */
  shoulderTiltDeg: number;
}

export type PoseTransitionMode = 'fade' | 'inbetween_fade' | 'video';

export interface PoseTransitionInbetween {
  id: string;
  label: string;
  /** Compressed data URL or asset path for the intermediate frame */
  imageUrl: string;
  /** Normalized progress position along the transition (0.1..0.9, default 0.5) */
  position: number;
}

export interface PoseTransition {
  id: string;
  fromPoseId: string;
  toPoseId: string;
  mode: PoseTransitionMode;
  /** Transition duration in tenths of a second (1..50 => 0.1s..5.0s) */
  durationTenths: number;
  curve: EmotionEasingCurve;
  inbetweens: PoseTransitionInbetween[];
  /** Reserved for Phase 2 animated transition video clips */
  videoUrl?: string;
  /** When true, can also be played in reverse (toPoseId -> fromPoseId) */
  bidirectional: boolean;
}

export interface BasePose {
  id: string;
  code: string; // e.g. 'A', 'B', 'C', 'D'
  label: string; // e.g. 'Pose A — Ser på meg'
  description: string;
  role?: BasePoseRole;
  sortOrder?: number;
  /** Optional dedicated thumbnail / preview image (falls back to referenceImageUrl) */
  previewImageUrl?: string;
  /** Default transition duration into this pose in tenths of a second (e.g. 4 = 0.4 s) */
  defaultTransitionTenths?: number;
  /** Adjustable posture calibration per base pose (head angle, offset, shoulder line) */
  posture?: PosePostureConfig;
  referenceImageUrl: string;
  targetSheetUrl: string;
  sheetRegistration: SheetRegistration;
  targetExpressions: TargetExpressionDef[];
  /** Which expression from the series defines the 0% resting base (default: exp_neutral) */
  baseExpressionId: string;
  /** Which target expression supplies closed-eyelid disocclusion texture */
  disocclusionTargetId: string;
  /** Which target expression supplies heavy/bored eyelid reference & texture */
  heavyLidTargetId: string;
  /** Which target expression supplies open happy smile target texture */
  happyMouthTargetId: string;
  /** Which target expression supplies neutral closed mouth texture */
  neutralMouthTargetId: string;
  /** Which target expression supplies mild smile mouth texture */
  mildSmileMouthTargetId: string;
  /** Which target expression supplies bored/frown mouth texture */
  boredMouthTargetId: string;
  /** Which target expression supplies open wonder/curiosity mouth texture */
  wonderMouthTargetId: string;
  /** Face vertical symmetry axis X in normalized coordinates */
  symmetryAxisX: number;
  rig: {
    rightEye: EyeRig; // Viewer-left
    leftEye: EyeRig; // Viewer-right
    rightBrow: BrowRig; // Retained for backward schema compatibility
    leftBrow: BrowRig;
    mouth: MouthRig;
    /** @deprecated single O-munn mesh from the first version; migrated into mouthShapes */
    mouthShape?: MouthShapeRig;
    /** Munnformer: library of real mouth shapes (ArtMesh → Munnformer). Falls back to the built-in default. */
    mouthShapes?: MouthShapeLibrary;
    protectedZones: ProtectedZone[];
    /** Universal Z-ordered SceneElements (eyebrows, foreground hair locks, skin reconstruction, etc.) */
    elements: SceneElement[];
  };
  retargeting: ParameterRetargetConfig[];
  /** Saved neutral resting base position (Start 0% for emotional expressions) */
  neutralBaseline?: BlendshapeValues;
  /** Library of saved emotional expressions with per-element target positions & timing */
  emotionExpressions?: EmotionExpression[];
}

export interface SavedVersion {
  id: string;
  name: string;
  note: string;
  createdAt: string;
  poseSnapshot: BasePose;
}

export interface CharacterProject {
  schemaVersion: string;
  id: string;
  name: string;
  updatedAt: string;
  /** Primary default landing pose ID (e.g. Pose A) */
  defaultPoseId?: string;
  activePoseId: string;
  poses: BasePose[];
  /** Configured transitions between base poses (Phase 1: fade + optional in-betweens; Phase 2: video) */
  transitions?: PoseTransition[];
  versions: SavedVersion[];
}

export interface TriangleCheckResult {
  triangleIndex: number;
  ids: [string, string, string];
  signedArea: number;
  inverted: boolean;
  degenerate: boolean;
}

export interface TopologyReport {
  valid: boolean;
  invertedCount: number;
  degenerateCount: number;
  sampleResults: {
    t: number;
    invertedTriangles: number[];
  }[];
}

export interface DebugOverlayOptions {
  wireframe: boolean;
  controlPoints: boolean;
  eyelidMask: boolean;
  irisZone: boolean;
  protectedZones: boolean;
  elementsOverlay: boolean;
  topologyAlerts: boolean;
  onionSkinOpacity: number; // 0..1
  onionSkinTargetId: string;
}

export type PlayerSignal =
  | { type: 'attention'; target: 'user' | 'board' | 'away' | 'custom'; x?: number; y?: number }
  | { type: 'activity'; state: 'engaged' | 'waiting' | 'thinking' | 'listening' }
  | { type: 'emotion'; name: 'curiosity' | 'calm' | 'boredom' | 'joy' | 'focus'; intensity: number };
