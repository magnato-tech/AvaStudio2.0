import {
  BasePose,
  BlendshapeValues,
  KeyformPoint,
  MouthDriverKey,
  MouthShapeDef,
  MouthShapeLibrary,
  MouthShapeSource,
  TriangleDef,
  Vec2,
} from '../types/studio';
import { getCachedExpressionImage, subscribeExpressionImages } from '../storage/expressionImageStore';
import { getExpressionImageFromLocalDb } from '../storage/projectDb';
import { clamp } from './mathMesh';
import type { LoadedPoseAssets } from './sheetSlicer';

/**
 * Munnformer (mouth-shape library): real mouth pixels from target images of the same figure,
 * each deformed onto the figure by one shared 10-point lip mesh.
 *
 *  - restPoints: the figure's own mouth at rest (0 %), shared by every shape.
 *  - per shape: maxPoints (100 % on the figure = the limit), optional midPoints (50 %),
 *    texturePoints (the same lip points on the source image = where the pixels come from).
 *  - each shape is driven by one blendshape (smile, frown, press, funnel, jawOpen) over a range,
 *    so expressions and sliders pick shapes through the values they already set.
 *
 * Topology (10 points): outer lip contour (8) + inner lip edge top/bottom (2). The lip corners are
 * shared by the outer contour and the opening, so lips keep their thickness when the mouth closes.
 */

export const MOUTH_SHAPE_POINT_IDS = ['o_tl', 'o_tc', 'o_tr', 'o_cl', 'o_cr', 'o_bl', 'o_bc', 'o_br', 'o_it', 'o_ib'];

/** Outer lip contour in cyclic order (used for the blend ring). */
export const MOUTH_SHAPE_OUTLINE_IDS = ['o_tl', 'o_tc', 'o_tr', 'o_cr', 'o_br', 'o_bc', 'o_bl', 'o_cl'];

export const MOUTH_SHAPE_TRIANGLES: TriangleDef[] = [
  // upper lip
  { a: 'o_cl', b: 'o_tl', c: 'o_it' },
  { a: 'o_tl', b: 'o_tc', c: 'o_it' },
  { a: 'o_tc', b: 'o_tr', c: 'o_it' },
  { a: 'o_tr', b: 'o_cr', c: 'o_it' },
  // mouth opening
  { a: 'o_cl', b: 'o_it', c: 'o_ib' },
  { a: 'o_it', b: 'o_cr', c: 'o_ib' },
  // lower lip
  { a: 'o_cl', b: 'o_ib', c: 'o_bl' },
  { a: 'o_bl', b: 'o_ib', c: 'o_bc' },
  { a: 'o_bc', b: 'o_ib', c: 'o_br' },
  { a: 'o_br', b: 'o_ib', c: 'o_cr' },
];

export const MOUTH_POINT_LABELS: Record<string, [string, KeyformPoint['role']]> = {
  o_tl: ['Overleppe venstre', 'mouthUpper'],
  o_tc: ['Overleppe topp', 'mouthUpper'],
  o_tr: ['Overleppe høyre', 'mouthUpper'],
  o_cl: ['Munnvik venstre', 'mouthCorner'],
  o_cr: ['Munnvik høyre', 'mouthCorner'],
  o_bl: ['Underleppe venstre', 'mouthLower'],
  o_bc: ['Underleppe bunn', 'mouthLower'],
  o_br: ['Underleppe høyre', 'mouthLower'],
  o_it: ['Indre overleppe (åpning topp)', 'mouthUpper'],
  o_ib: ['Indre underleppe (åpning bunn)', 'mouthLower'],
};

export const MOUTH_DRIVER_LABELS: Record<MouthDriverKey, string> = {
  smile: 'Smil (munnviker opp)',
  frown: 'Munnviker ned',
  press: 'Presse lepper',
  funnel: 'O-munn',
  jawOpen: 'Kjeve åpen',
};

type P = Record<string, Vec2>;
const pts = (arr: [number, number][]): P =>
  Object.fromEntries(MOUTH_SHAPE_POINT_IDS.map((id, i) => [id, { x: arr[i][0], y: arr[i][1] }]));
const shift = (p: P, dx: number, dy: number): P =>
  Object.fromEntries(Object.entries(p).map(([id, v]) => [id, { x: +(v.x + dx).toFixed(4), y: +(v.y + dy).toFixed(4) }]));

// ---- Pose A (Sofie) measurements, order: tl tc tr cl cr bl bc br it ib --------------------------
// Rest mouth on the figure (the closed "Nøytral" mouth the renderer shows at 0 %)
const A_REST = pts([[0.5, 0.546], [0.525, 0.5435], [0.55, 0.546], [0.481, 0.5525], [0.572, 0.549], [0.5, 0.561], [0.525, 0.5665], [0.55, 0.56], [0.525, 0.5515], [0.525, 0.5525]]);
// Uploaded expression target images (720 px, slightly offset from the figure)
const A_SURPRISED = pts([[0.497, 0.543], [0.515, 0.5405], [0.534, 0.544], [0.487, 0.5625], [0.541, 0.564], [0.496, 0.5805], [0.515, 0.5855], [0.535, 0.58], [0.515, 0.5532], [0.515, 0.5725]]);
const A_HAPPY = pts([[0.4817, 0.5358], [0.5194, 0.5389], [0.5556, 0.5375], [0.466, 0.5322], [0.5984, 0.5337], [0.4817, 0.5668], [0.5194, 0.5736], [0.5556, 0.5722], [0.5194, 0.5417], [0.5194, 0.5622]]);
const A_CURIOUS = pts([[0.5264, 0.5403], [0.5417, 0.5375], [0.5583, 0.5403], [0.5083, 0.55], [0.5764, 0.5486], [0.5264, 0.5639], [0.5417, 0.5583], [0.5583, 0.5625], [0.5417, 0.5444], [0.5417, 0.5556]]);
const A_FOCUSED = pts([[0.5208, 0.5597], [0.5347, 0.5583], [0.5486, 0.5569], [0.5042, 0.5681], [0.5653, 0.5653], [0.5208, 0.5722], [0.5347, 0.5681], [0.5486, 0.5667], [0.5347, 0.5639], [0.5347, 0.5653]]);
// Target-sheet textures are already aligned with the figure (texture = figure coordinates)
const A_SHEET_MILD = pts([[0.5039, 0.542], [0.5234, 0.542], [0.5439, 0.54], [0.4795, 0.5439], [0.5684, 0.543], [0.5039, 0.5596], [0.5234, 0.5625], [0.5439, 0.5605], [0.5234, 0.5498], [0.5234, 0.5508]]);
const A_SHEET_SAD = pts([[0.5166, 0.5439], [0.5293, 0.5449], [0.542, 0.543], [0.501, 0.5547], [0.5576, 0.5537], [0.5166, 0.5596], [0.5293, 0.5615], [0.542, 0.5605], [0.5293, 0.5498], [0.5293, 0.5508]]);

interface ShapeSeed {
  id: string;
  label: string;
  source: MouthShapeSource;
  driver: MouthShapeDef['driver'];
  texture: P;
  /** figure = texture + offset (0 for aligned sheet textures) */
  offset: Vec2;
}

const POSE_A_SEEDS: ShapeSeed[] = [
  {
    id: 'ms_smile_closed',
    label: 'Mildt smil (lukket)',
    source: { kind: 'sheet', targetId: 'exp_mild_smile' },
    driver: { key: 'smile', from: 0.05, to: 0.45, fadeFrom: 0.45, fadeTo: 0.9 },
    texture: A_SHEET_MILD,
    offset: { x: 0, y: 0 },
  },
  {
    id: 'ms_smile_open',
    label: 'Åpent smil med tenner',
    source: { kind: 'expression', expressionId: 'emo_happy' },
    driver: { key: 'smile', from: 0.45, to: 1 },
    texture: A_HAPPY,
    offset: { x: -0.0075, y: 0.0029 },
  },
  {
    id: 'ms_open',
    label: 'Åpen munn (undring)',
    source: { kind: 'expression', expressionId: 'emo_curious' },
    driver: { key: 'jawOpen', from: 0.05, to: 0.8 },
    texture: A_CURIOUS,
    offset: { x: -0.0174, y: 0.0078 },
  },
  {
    id: 'ms_o',
    label: 'O-munn (overrasket)',
    source: { kind: 'expression', expressionId: 'emo_surprised' },
    driver: { key: 'funnel', from: 0, to: 1 },
    texture: A_SURPRISED,
    offset: { x: 0.009, y: -0.003 },
  },
  {
    id: 'ms_sad',
    label: 'Trist (munnviker ned)',
    source: { kind: 'sheet', targetId: 'exp_sad' },
    driver: { key: 'frown', from: 0.05, to: 1 },
    texture: A_SHEET_SAD,
    offset: { x: 0, y: 0 },
  },
  {
    id: 'ms_pressed',
    label: 'Sammenpressede lepper',
    source: { kind: 'expression', expressionId: 'emo_focused' },
    driver: { key: 'press', from: 0.05, to: 1 },
    texture: A_FOCUSED,
    offset: { x: -0.0098, y: -0.0146 },
  },
];

function shapeFromSeed(seed: ShapeSeed, map: (p: P) => P = (p) => p): MouthShapeDef {
  const tex = map(seed.texture);
  return {
    id: seed.id,
    label: seed.label,
    enabled: true,
    source: seed.source,
    driver: { ...seed.driver },
    texturePoints: tex,
    maxPoints: shift(tex, seed.offset.x, seed.offset.y),
  };
}

export function createDefaultMouthShapeLibrary(pose: BasePose): MouthShapeLibrary {
  let rest = A_REST;
  let map: (p: P) => P = (p) => p;
  if (pose.id !== 'pose_a_contact') {
    // Generic: scale the Pose A layout onto this pose's mouth rig (adjust in ArtMesh → Munnformer)
    const m = pose.rig.mouth;
    const sx = m.radiusX / 0.082;
    const sy = m.radiusY / 0.042;
    map = (p) =>
      Object.fromEntries(
        Object.entries(p).map(([id, v]) => [id, { x: m.center.x + (v.x - 0.525) * sx, y: m.center.y + (v.y - 0.553) * sy }])
      );
    rest = map(A_REST);
  }
  const lib: MouthShapeLibrary = {
    restPoints: { ...rest },
    triangles: MOUTH_SHAPE_TRIANGLES.map((t) => ({ ...t })),
    blendRing: 1.9,
    shapes: POSE_A_SEEDS.map((s) => {
      const def = shapeFromSeed(s, map);
      if (pose.id !== 'pose_a_contact') def.maxPoints = { ...def.texturePoints };
      return def;
    }),
  };
  // Carry over an O-munn mesh saved with the earlier single-shape version
  const legacy = pose.rig.mouthShape;
  if (legacy && legacy.points?.length) {
    const o = lib.shapes.find((s) => s.id === 'ms_o');
    if (o) {
      lib.restPoints = Object.fromEntries(legacy.points.map((p) => [p.id, p.start]));
      o.maxPoints = Object.fromEntries(legacy.points.map((p) => [p.id, p.target]));
      o.texturePoints = { ...legacy.texturePoints };
      o.source = { kind: 'expression', expressionId: legacy.sourceExpressionId };
      lib.blendRing = legacy.blendRing ?? lib.blendRing;
    }
  }
  return lib;
}

const defaultLibCache = new WeakMap<BasePose, MouthShapeLibrary>();

/** The pose's mouth-shape library, or the built-in default when the pose has none saved yet. */
export function getMouthShapeLibrary(pose: BasePose): MouthShapeLibrary {
  if (pose.rig.mouthShapes) return pose.rig.mouthShapes;
  let lib = defaultLibCache.get(pose);
  if (!lib) {
    lib = createDefaultMouthShapeLibrary(pose);
    defaultLibCache.set(pose, lib);
  }
  return lib;
}

/** Shape as ArtMesh keyform points: start = shared rest, mid = shape 50 %, target = shape max. */
export function getShapeKeyformPoints(lib: MouthShapeLibrary, shape: MouthShapeDef): KeyformPoint[] {
  return MOUTH_SHAPE_POINT_IDS.filter((id) => lib.restPoints[id] && shape.maxPoints[id]).map((id) => ({
    id,
    label: MOUTH_POINT_LABELS[id]?.[0] ?? id,
    role: MOUTH_POINT_LABELS[id]?.[1] ?? 'mouthUpper',
    locked: Boolean(lib.lockedIds?.includes(id)),
    start: lib.restPoints[id],
    mid: shape.midPoints?.[id],
    target: shape.maxPoints[id],
  }));
}

// ---- Drivers ---------------------------------------------------------------------------------

export function readMouthDriver(values: Partial<BlendshapeValues>, base: Partial<BlendshapeValues>, key: MouthDriverKey): number {
  const avg = (a: keyof BlendshapeValues, b: keyof BlendshapeValues, v: Partial<BlendshapeValues>) =>
    ((v[a] ?? 0) + (v[b] ?? 0)) * 0.5;
  switch (key) {
    case 'smile':
      return avg('mouthSmileLeft', 'mouthSmileRight', values) - avg('mouthSmileLeft', 'mouthSmileRight', base);
    case 'frown':
      return avg('mouthFrownLeft', 'mouthFrownRight', values) - avg('mouthFrownLeft', 'mouthFrownRight', base);
    case 'press':
      return avg('mouthPressLeft', 'mouthPressRight', values) - avg('mouthPressLeft', 'mouthPressRight', base);
    case 'funnel':
      return (values.mouthFunnel ?? 0) - (base.mouthFunnel ?? 0);
    case 'jawOpen':
      return (values.jawOpen ?? 0) - (base.jawOpen ?? 0);
  }
}

export function evaluateDriver(driver: MouthShapeDef['driver'], v: number): number {
  const rise = (x: number, a: number, b: number) => (b <= a ? (x >= a ? 1 : 0) : clamp((x - a) / (b - a), 0, 1));
  let w = rise(v, driver.from, driver.to);
  if (driver.fadeFrom !== undefined && driver.fadeTo !== undefined) w *= 1 - rise(v, driver.fadeFrom, driver.fadeTo);
  return w;
}

/**
 * Raw driver weights -> blend weights. The strongest shape wins, the others share what is left
 * (a_i = w_i * Π(1 - w_stronger)), so two shapes never pile up into a muddy double mouth and a
 * rising shape takes over quickly. Symmetric when two weights are equal, so there is no jump.
 */
export function resolveShapeWeights(raw: { id: string; w: number }[]): Map<string, number> {
  const sorted = raw.filter((r) => r.w > 0.001).sort((a, b) => b.w - a.w);
  const out = new Map<string, number>();
  let left = 1;
  for (const r of sorted) {
    const a = r.w * left;
    out.set(r.id, a);
    left *= 1 - r.w;
  }
  return out;
}

// ---- Textures ----------------------------------------------------------------------------------

const textureCache = new Map<string, { url: string; img: HTMLImageElement; ready: boolean }>();
const pendingLocal = new Set<string>();
const readyListeners = new Set<() => void>();

function notifyReady(): void {
  readyListeners.forEach((cb) => cb());
}

/** Called when a target-image texture finished decoding (canvases should re-render). */
export function subscribeMouthShapeTextures(cb: () => void): () => void {
  readyListeners.add(cb);
  return () => {
    readyListeners.delete(cb);
  };
}

function ensureDecoded(imageId: string, url: string): void {
  const hit = textureCache.get(imageId);
  if (hit && hit.url === url) return;
  const img = new Image();
  const entry = { url, img, ready: false };
  textureCache.set(imageId, entry);
  img.onload = () => {
    entry.ready = true;
    notifyReady();
  };
  img.src = url;
}

subscribeExpressionImages(() => {
  for (const [imageId] of textureCache) {
    const url = getCachedExpressionImage(imageId);
    if (url) ensureDecoded(imageId, url);
  }
});

function getExpressionTexture(imageId: string | undefined): HTMLImageElement | null {
  if (!imageId) return null;
  const cached = getCachedExpressionImage(imageId);
  if (cached) {
    ensureDecoded(imageId, cached);
  } else if (!textureCache.has(imageId) && !pendingLocal.has(imageId)) {
    // Not in memory yet: read IndexedDB directly (does not poison the store's cache on a miss)
    pendingLocal.add(imageId);
    void getExpressionImageFromLocalDb(imageId)
      .then((url) => {
        if (url) ensureDecoded(imageId, url);
      })
      .catch(() => undefined)
      .finally(() => pendingLocal.delete(imageId));
  }
  const entry = textureCache.get(imageId);
  return entry && entry.ready ? entry.img : null;
}

/** Stable key for a shape's pixel source (used for caches). */
export function getShapeSourceKey(pose: BasePose, source: MouthShapeSource): string {
  if (source.kind === 'sheet') return `sheet:${source.targetId}`;
  return `img:${pose.emotionExpressions?.find((e) => e.id === source.expressionId)?.targetImage?.imageId ?? 'none'}`;
}

/** The decoded pixel source of a shape, or null while it is loading / missing. */
export function getShapeTexture(
  pose: BasePose,
  assets: LoadedPoseAssets,
  source: MouthShapeSource
): HTMLImageElement | HTMLCanvasElement | null {
  if (source.kind === 'sheet') return assets.alignedTargets.get(source.targetId) ?? null;
  const imageId = pose.emotionExpressions?.find((e) => e.id === source.expressionId)?.targetImage?.imageId;
  return getExpressionTexture(imageId);
}

/** Human-readable source name + whether the pixels exist for this pose. */
export function describeShapeSource(pose: BasePose, source: MouthShapeSource): { label: string; available: boolean } {
  if (source.kind === 'sheet') {
    const t = pose.targetExpressions.find((x) => x.id === source.targetId);
    return { label: `Målark: ${t?.label ?? source.targetId}`, available: Boolean(t) };
  }
  const e = pose.emotionExpressions?.find((x) => x.id === source.expressionId);
  return {
    label: `Målbilde: ${e?.name ?? source.expressionId}`,
    available: Boolean(e?.targetImage?.imageId),
  };
}
