import {
  ElementKeyform,
  EyeSide,
  SceneElement,
  TopologyReport,
  TriangleCheckResult,
  TriangleDef,
  Vec2,
} from '../types/studio';
import { clamp, lerp, signedTriangleArea } from './mathMesh';

export const LASH_BOOSTER_MIN_Z = 100;

export function isOpenVectorElement(element: SceneElement): boolean {
  return element.textureSource === 'vectorLash' && element.vectorStyle?.closedPath === false;
}

/**
 * Computes signed area of a closed polygon in screen coordinates (Y down).
 * Positive = clockwise in screen space.
 */
export function polygonSignedArea(poly: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function pointInTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const s1 = signedTriangleArea(p, a, b);
  const s2 = signedTriangleArea(p, b, c);
  const s3 = signedTriangleArea(p, c, a);
  const hasNeg = s1 < -1e-9 || s2 < -1e-9 || s3 < -1e-9;
  const hasPos = s1 > 1e-9 || s2 > 1e-9 || s3 > 1e-9;
  return !(hasNeg && hasPos);
}

export function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * General Ear-Clipping polygon triangulation for arbitrary N >= 3 closed contours
 * (handles concave contours like curved eyebrows and S-shaped hair locks).
 * Outputs consistent clockwise screen-space triangles referencing point IDs.
 */
export function triangulateElementContour(
  pointIds: string[],
  positions: Record<string, Vec2>
): TriangleDef[] {
  if (pointIds.length < 3) return [];
  const pts = pointIds.map((id) => positions[id]).filter(Boolean);
  if (pts.length < 3) return [];

  // Ensure clockwise orientation in screen space (positive polygonSignedArea)
  const orderedIds =
    polygonSignedArea(pts) >= 0 ? [...pointIds] : [...pointIds].reverse();

  const remaining = [...orderedIds];
  const triangles: TriangleDef[] = [];
  let guard = 0;
  const maxIter = remaining.length * remaining.length + 32;

  while (remaining.length > 3 && guard < maxIter) {
    guard++;
    let earFound = false;

    for (let i = 0; i < remaining.length; i++) {
      const prevId = remaining[(i - 1 + remaining.length) % remaining.length];
      const currId = remaining[i];
      const nextId = remaining[(i + 1) % remaining.length];

      const a = positions[prevId];
      const b = positions[currId];
      const c = positions[nextId];
      if (!a || !b || !c) continue;

      // Convex vertex in clockwise screen space has positive signed area
      const area = signedTriangleArea(a, b, c);
      if (area <= 1e-9) continue;

      // Check no other vertex lies strictly inside (a, b, c)
      let containsOther = false;
      for (let j = 0; j < remaining.length; j++) {
        const testId = remaining[j];
        if (testId === prevId || testId === currId || testId === nextId) continue;
        const p = positions[testId];
        if (p && pointInTriangle(p, a, b, c)) {
          containsOther = true;
          break;
        }
      }

      if (!containsOther) {
        triangles.push({ a: prevId, b: currId, c: nextId });
        remaining.splice(i, 1);
        earFound = true;
        break;
      }
    }

    // Fallback for nearly-collinear or self-touching user edits: clip smallest positive ear
    if (!earFound) {
      let bestIdx = 0;
      let bestArea = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const a = positions[remaining[(i - 1 + remaining.length) % remaining.length]];
        const b = positions[remaining[i]];
        const c = positions[remaining[(i + 1) % remaining.length]];
        const area = a && b && c ? signedTriangleArea(a, b, c) : -1;
        if (area > bestArea) {
          bestArea = area;
          bestIdx = i;
        }
      }
      const prevId = remaining[(bestIdx - 1 + remaining.length) % remaining.length];
      const currId = remaining[bestIdx];
      const nextId = remaining[(bestIdx + 1) % remaining.length];
      triangles.push({ a: prevId, b: currId, c: nextId });
      remaining.splice(bestIdx, 1);
    }
  }

  if (remaining.length === 3) {
    triangles.push({ a: remaining[0], b: remaining[1], c: remaining[2] });
  }

  return triangles;
}

/**
 * Samples a closed smooth Catmull-Rom spline passing strictly through every contour vertex.
 */
export function sampleClosedCatmullRom(pts: Vec2[], subdivisions = 8): Vec2[] {
  const n = pts.length;
  if (n < 3) return pts.slice();
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];

    for (let s = 0; s < subdivisions; s++) {
      const t = s / subdivisions;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      out.push({ x, y });
    }
  }
  return out;
}

/**
 * Returns sorted keyforms guaranteed to have at least Start (t=0) and Target (t=1).
 */
export function getSortedKeyforms(element: SceneElement): ElementKeyform[] {
  return [...element.keyforms].sort((a, b) => a.t - b.t);
}

/**
 * Evaluates a single point across arbitrary M >= 2 artist-approved keyforms.
 * Passes strictly through every keyform K_i at t_i; uses smooth Hermite/Catmull-Rom when M >= 3.
 */
export function evaluateElementPoint(
  keyforms: ElementKeyform[],
  pointId: string,
  t: number
): Vec2 {
  const u = clamp(t, 0, 1);
  if (keyforms.length === 0) return { x: 0.5, y: 0.5 };
  if (keyforms.length === 1) return { ...(keyforms[0].positions[pointId] ?? { x: 0.5, y: 0.5 }) };

  if (u <= keyforms[0].t) {
    return { ...(keyforms[0].positions[pointId] ?? { x: 0.5, y: 0.5 }) };
  }
  const last = keyforms[keyforms.length - 1];
  if (u >= last.t) {
    return { ...(last.positions[pointId] ?? { x: 0.5, y: 0.5 }) };
  }

  // Locate segment [i, i+1]
  let idx = 0;
  for (let i = 0; i < keyforms.length - 1; i++) {
    if (u >= keyforms[i].t && u <= keyforms[i + 1].t) {
      idx = i;
      break;
    }
  }

  const k1 = keyforms[idx];
  const k2 = keyforms[idx + 1];
  const p1 = k1.positions[pointId] ?? { x: 0.5, y: 0.5 };
  const p2 = k2.positions[pointId] ?? p1;
  const span = Math.max(1e-6, k2.t - k1.t);
  const localT = (u - k1.t) / span;

  if (keyforms.length === 2) {
    return {
      x: lerp(p1.x, p2.x, localT),
      y: lerp(p1.y, p2.y, localT),
    };
  }

  // Smooth Catmull-Rom across 3+ keyforms passing strictly through every approved keyform
  const k0 = keyforms[Math.max(0, idx - 1)];
  const k3 = keyforms[Math.min(keyforms.length - 1, idx + 2)];
  const p0 = k0.positions[pointId] ?? p1;
  const p3 = k3.positions[pointId] ?? p2;

  const s = localT;
  const s2 = s * s;
  const s3 = s2 * s;
  const m1x = idx === 0 ? p2.x - p1.x : 0.5 * (p2.x - p0.x);
  const m1y = idx === 0 ? p2.y - p1.y : 0.5 * (p2.y - p0.y);
  const m2x = idx + 1 === keyforms.length - 1 ? p2.x - p1.x : 0.5 * (p3.x - p1.x);
  const m2y = idx + 1 === keyforms.length - 1 ? p2.y - p1.y : 0.5 * (p3.y - p1.y);

  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;

  return {
    x: h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x,
    y: h00 * p1.y + h10 * m1y + h01 * p2.y + h11 * m2y,
  };
}

export function evaluateElementPointMap(
  element: SceneElement,
  t: number
): Map<string, Vec2> {
  const sorted = getSortedKeyforms(element);
  const map = new Map<string, Vec2>();
  for (const pt of element.points) {
    map.set(pt.id, evaluateElementPoint(sorted, pt.id, t));
  }
  return map;
}

export function getElementCentroid(positions: Record<string, Vec2>): Vec2 {
  const vals = Object.values(positions);
  if (vals.length === 0) return { x: 0.5, y: 0.5 };
  let sx = 0, sy = 0;
  for (const v of vals) {
    sx += v.x;
    sy += v.y;
  }
  return { x: sx / vals.length, y: sy / vals.length };
}

export function getElementBounds(positions: Record<string, Vec2>): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
} {
  const vals = Object.values(positions);
  if (vals.length === 0) {
    return { minX: 0.4, minY: 0.4, maxX: 0.6, maxY: 0.6, cx: 0.5, cy: 0.5 };
  }
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const v of vals) {
    if (v.x < minX) minX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.x > maxX) maxX = v.x;
    if (v.y > maxY) maxY = v.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

/**
 * Measures maximum vertex displacement of an element at current t relative to Start (t=0).
 */
export function measureElementDisplacement(element: SceneElement, t: number): number {
  const sorted = getSortedKeyforms(element);
  if (sorted.length < 2) return 0;
  const startPos = sorted[0].positions;
  let maxDist = 0;
  for (const pt of element.points) {
    const s = startPos[pt.id];
    if (!s) continue;
    const cur = evaluateElementPoint(sorted, pt.id, t);
    const d = Math.hypot(cur.x - s.x, cur.y - s.y);
    if (d > maxDist) maxDist = d;
  }
  return maxDist;
}

/**
 * Checks triangle orientation at t relative to Start (t=0) for real-time inversion warnings.
 */
export function checkElementTrianglesAtT(
  element: SceneElement,
  t: number
): TriangleCheckResult[] {
  const startMap = evaluateElementPointMap(element, 0);
  const curMap = evaluateElementPointMap(element, t);
  const results: TriangleCheckResult[] = [];

  for (let i = 0; i < element.triangles.length; i++) {
    const tri = element.triangles[i];
    const sa = startMap.get(tri.a), sb = startMap.get(tri.b), sc = startMap.get(tri.c);
    const ca = curMap.get(tri.a), cb = curMap.get(tri.b), cc = curMap.get(tri.c);
    if (!sa || !sb || !sc || !ca || !cb || !cc) {
      results.push({
        triangleIndex: i,
        ids: [tri.a, tri.b, tri.c],
        signedArea: 0,
        inverted: true,
        degenerate: true,
      });
      continue;
    }
    const refArea = signedTriangleArea(sa, sb, sc);
    const curArea = signedTriangleArea(ca, cb, cc);
    const degenerate = Math.abs(curArea) < 1e-7;
    const inverted = (refArea > 0 && curArea <= 0) || (refArea < 0 && curArea >= 0);
    results.push({
      triangleIndex: i,
      ids: [tri.a, tri.b, tri.c],
      signedArea: curArea,
      inverted,
      degenerate,
    });
  }
  return results;
}

export function validateElementTopology(element: SceneElement): TopologyReport {
  const stops = [0, 0.25, 0.5, 0.75, 1];
  let invertedCount = 0;
  let degenerateCount = 0;
  const sampleResults: TopologyReport['sampleResults'] = [];

  for (const t of stops) {
    const checks = checkElementTrianglesAtT(element, t);
    const inv = checks.filter((c) => c.inverted).map((c) => c.triangleIndex);
    const deg = checks.filter((c) => c.degenerate && !c.inverted);
    invertedCount += inv.length;
    degenerateCount += deg.length;
    sampleResults.push({ t, invertedTriangles: inv });
  }

  return {
    valid: invertedCount === 0 && degenerateCount === 0,
    invertedCount,
    degenerateCount,
    sampleResults,
  };
}

/**
 * Inserts a new contour point on edge [edgeIndex -> (edgeIndex+1)%N] across ALL keyforms
 * and re-triangulates cleanly (no fixed point count!).
 */
export function insertElementPointOnEdge(
  element: SceneElement,
  edgeIndex: number,
  activeKeyformId?: string,
  clickedPos?: Vec2
): { element: SceneElement; newPointId: string } {
  const n = element.points.length;
  if (n < 2) return { element, newPointId: '' };
  const idx = ((edgeIndex % n) + n) % n;
  const nextIdx = (idx + 1) % n;
  const idA = element.points[idx].id;
  const idB = element.points[nextIdx].id;
  const newPointId = `ep_${Date.now().toString(36).slice(-4)}_${Math.random().toString(36).slice(2, 5)}`;

  // Determine parametric projection ratio u along edge in active keyform
  let edgeRatio = 0.5;
  if (activeKeyformId && clickedPos) {
    const kf = element.keyforms.find((k) => k.id === activeKeyformId);
    const a = kf?.positions[idA];
    const b = kf?.positions[idB];
    if (a && b) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      if (len2 > 1e-8) {
        edgeRatio = clamp(((clickedPos.x - a.x) * dx + (clickedPos.y - a.y) * dy) / len2, 0.1, 0.9);
      }
    }
  }

  const nextPoints = [...element.points];
  nextPoints.splice(idx + 1, 0, { id: newPointId, locked: false });

  const nextKeyforms = element.keyforms.map((kf) => {
    const a = kf.positions[idA] ?? { x: 0.5, y: 0.5 };
    const b = kf.positions[idB] ?? { x: 0.5, y: 0.5 };
    const pos =
      kf.id === activeKeyformId && clickedPos
        ? { x: clamp(clickedPos.x, 0.01, 0.99), y: clamp(clickedPos.y, 0.01, 0.99) }
        : { x: lerp(a.x, b.x, edgeRatio), y: lerp(a.y, b.y, edgeRatio) };
    return {
      ...kf,
      positions: { ...kf.positions, [newPointId]: pos },
    };
  });

  const startKf = [...nextKeyforms].sort((a, b) => a.t - b.t)[0];
  const nextTriangles = isOpenVectorElement(element)
    ? []
    : triangulateElementContour(
        nextPoints.map((p) => p.id),
        startKf.positions
      );

  return {
    newPointId,
    element: {
      ...element,
      points: nextPoints,
      keyforms: nextKeyforms,
      triangles: nextTriangles,
    },
  };
}

/**
 * Removes an unlocked contour point (keeping minimum 3 points for closed elements, 2 for open vectorLash)
 * across all keyforms and re-triangulates.
 */
export function removeElementPoint(element: SceneElement, pointId: string): SceneElement {
  const minPts = isOpenVectorElement(element) ? 2 : 3;
  if (element.points.length <= minPts) return element;
  const target = element.points.find((p) => p.id === pointId);
  if (!target || target.locked) return element;

  const nextPoints = element.points.filter((p) => p.id !== pointId);
  const nextKeyforms = element.keyforms.map((kf) => {
    const nextPos = { ...kf.positions };
    delete nextPos[pointId];
    return { ...kf, positions: nextPos };
  });

  const startKf = [...nextKeyforms].sort((a, b) => a.t - b.t)[0];
  const nextTriangles = isOpenVectorElement(element)
    ? []
    : triangulateElementContour(
        nextPoints.map((p) => p.id),
        startKf.positions
      );

  return {
    ...element,
    points: nextPoints,
    keyforms: nextKeyforms,
    triangles: nextTriangles,
  };
}

/**
 * Adds an artistically defined intermediate keyform at arbitrary t in (0.04 .. 0.96).
 */
export function addElementIntermediateKeyform(
  element: SceneElement,
  t: number,
  customLabel?: string
): { element: SceneElement; keyformId: string } {
  const clampedT = Number(clamp(t, 0.05, 0.95).toFixed(2));
  const existing = element.keyforms.find((k) => Math.abs(k.t - clampedT) < 0.03);
  if (existing) {
    return { element, keyformId: existing.id };
  }

  const sorted = getSortedKeyforms(element);
  const positions: Record<string, Vec2> = {};
  for (const pt of element.points) {
    positions[pt.id] = evaluateElementPoint(sorted, pt.id, clampedT);
  }

  const keyformId = `kf_${Math.round(clampedT * 100)}_${Date.now().toString(36).slice(-3)}`;
  const newKf: ElementKeyform = {
    id: keyformId,
    label: customLabel || `Mellom ${Math.round(clampedT * 100)} %`,
    t: clampedT,
    positions,
  };

  const nextKeyforms = [...element.keyforms, newKf].sort((a, b) => a.t - b.t);
  return {
    keyformId,
    element: { ...element, keyforms: nextKeyforms },
  };
}

/**
 * Removes an intermediate keyform (Start t=0 and Target t=1 cannot be deleted).
 */
export function removeElementIntermediateKeyform(
  element: SceneElement,
  keyformId: string
): SceneElement {
  const kf = element.keyforms.find((k) => k.id === keyformId);
  if (!kf || kf.t <= 0 || kf.t >= 1) return element;
  return {
    ...element,
    keyforms: element.keyforms.filter((k) => k.id !== keyformId),
  };
}

/**
 * Translates and scales either a single keyform or all keyforms of an element.
 */
export function transformSceneElement(
  element: SceneElement,
  dx: number,
  dy: number,
  scaleX = 1,
  scaleY = 1,
  onlyKeyformId?: string
): SceneElement {
  const sorted = getSortedKeyforms(element);
  const refKf =
    (onlyKeyformId ? element.keyforms.find((k) => k.id === onlyKeyformId) : sorted[0]) ??
    sorted[0];
  const center = getElementCentroid(refKf.positions);

  const lockedIds = new Set(element.points.filter((p) => p.locked).map((p) => p.id));

  const nextKeyforms = element.keyforms.map((kf) => {
    if (onlyKeyformId && kf.id !== onlyKeyformId) return kf;
    const nextPos: Record<string, Vec2> = {};
    for (const [id, v] of Object.entries(kf.positions)) {
      if (lockedIds.has(id)) {
        nextPos[id] = v;
      } else {
        nextPos[id] = {
          x: clamp(center.x + (v.x - center.x) * scaleX + dx, 0.01, 0.99),
          y: clamp(center.y + (v.y - center.y) * scaleY + dy, 0.01, 0.99),
        };
      }
    }
    return { ...kf, positions: nextPos };
  });

  return { ...element, keyforms: nextKeyforms };
}

/**
 * Creates a brand new universal SceneElement from an arbitrary user-drawn contour (N >= 3 points).
 */
export function createCustomSceneElement(
  name: string,
  contour: Vec2[],
  zIndex: number
): SceneElement {
  const stamp = Date.now().toString(36).slice(-4);
  const points = contour.map((_, i) => ({
    id: `el_${stamp}_p${i}`,
    locked: false,
  }));

  const startPos: Record<string, Vec2> = {};
  const targetPos: Record<string, Vec2> = {};
  contour.forEach((v, i) => {
    const id = points[i].id;
    startPos[id] = { x: clamp(v.x, 0.01, 0.99), y: clamp(v.y, 0.01, 0.99) };
    targetPos[id] = { x: clamp(v.x, 0.01, 0.99), y: clamp(v.y, 0.01, 0.99) };
  });

  const triangles = triangulateElementContour(
    points.map((p) => p.id),
    startPos
  );

  return {
    id: `el_${stamp}_${Math.random().toString(36).slice(2, 5)}`,
    name,
    zIndex,
    visible: true,
    locked: false,
    protected: false,
    opacity: 1,
    featherPx: 1.5,
    textureSource: 'poseReference',
    excludeElementIds: [],
    revealWhenElementIds: [],
    points,
    keyforms: [
      { id: `kf_${stamp}_start`, label: 'Start 0 %', t: 0, positions: startPos },
      { id: `kf_${stamp}_target`, label: 'Mål 100 %', t: 1, positions: targetPos },
    ],
    triangles,
    driver: { type: 'none' },
    origin: 'manual',
  };
}

/**
 * Creates a dedicated vector Lash Booster SceneElement locked strictly above the eyelid ArtMesh (Z >= 100)
 * with adjustable brush thickness, opacity, and optional Start/Target blink curve tracking.
 */
export function createLashBoosterElement(opts: {
  name: string;
  startContour: Vec2[];
  targetContour?: Vec2[];
  zIndex: number;
  strokeWidthPx: number;
  opacity: number;
  strokeColor?: string;
  followEyeBlink?: EyeSide | 'none';
  closedPath?: boolean;
}): SceneElement {
  const stamp = Date.now().toString(36).slice(-4);
  const closed = opts.closedPath ?? false;
  const points = opts.startContour.map((_, i) => ({
    id: `lash_${stamp}_p${i}`,
    locked: false,
  }));

  const startPos: Record<string, Vec2> = {};
  const targetPos: Record<string, Vec2> = {};
  opts.startContour.forEach((v, i) => {
    const id = points[i].id;
    startPos[id] = { x: clamp(v.x, 0.01, 0.99), y: clamp(v.y, 0.01, 0.99) };
    const tv = opts.targetContour?.[i] ?? v;
    targetPos[id] = { x: clamp(tv.x, 0.01, 0.99), y: clamp(tv.y, 0.01, 0.99) };
  });

  const followEye = opts.followEyeBlink ?? 'none';
  const triangles = closed
    ? triangulateElementContour(
        points.map((p) => p.id),
        startPos
      )
    : [];

  return {
    id: `el_lash_${stamp}_${Math.random().toString(36).slice(2, 5)}`,
    name: opts.name,
    zIndex: Math.max(LASH_BOOSTER_MIN_Z, opts.zIndex),
    zLockedAboveEyelid: true,
    visible: true,
    locked: false,
    protected: true,
    opacity: clamp(opts.opacity, 0, 1),
    featherPx: 0.6,
    textureSource: 'vectorLash',
    vectorStyle: {
      strokeWidthPx: clamp(opts.strokeWidthPx, 1, 24),
      strokeColor: opts.strokeColor ?? '#130A08',
      closedPath: closed,
      followEyeBlink: followEye,
    },
    excludeElementIds: [],
    revealWhenElementIds: [],
    points,
    keyforms: [
      { id: `kf_${stamp}_start`, label: 'Start 0 %', t: 0, positions: startPos },
      { id: `kf_${stamp}_target`, label: 'Mål 100 %', t: 1, positions: targetPos },
    ],
    triangles,
    driver:
      followEye === 'right'
        ? { type: 'blendshape', blendshapeKey: 'eyeBlinkRight' }
        : followEye === 'left'
          ? { type: 'blendshape', blendshapeKey: 'eyeBlinkLeft' }
          : { type: 'none' },
    origin: 'manual',
  };
}

/**
 * Finds nearest contour edge to a point for click-to-insert point on edge.
 * Supports both closed polygons and open vector curves.
 */
export function findNearestContourEdge(
  pts: Vec2[],
  target: Vec2,
  closed = true
): { edgeIndex: number; distance: number } {
  let bestIdx = 0;
  let bestDist = Infinity;
  const segCount = closed ? pts.length : Math.max(0, pts.length - 1);
  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const u = len2 > 1e-10 ? clamp(((target.x - a.x) * dx + (target.y - a.y) * dy) / len2, 0, 1) : 0;
    const px = a.x + dx * u;
    const py = a.y + dy * u;
    const d = Math.hypot(target.x - px, target.y - py);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return { edgeIndex: bestIdx, distance: bestDist };
}

/**
 * Converts an arbitrary contour (N >= 2) into a smooth closed (or open) SVG cubic Bézier path string (`d="..."`)
 * using exact Catmull-Rom to Cubic Bézier conversion so the SVG vector path matches the renderer's Catmull-Rom mask.
 */
export function contourToSvgPath(
  pts: Vec2[],
  width: number,
  height: number,
  closed = true
): string {
  const n = pts.length;
  if (n === 0) return '';
  const fmt = (v: number) => Number(v.toFixed(2));
  const sx = (p: Vec2) => fmt(p.x * width);
  const sy = (p: Vec2) => fmt(p.y * height);

  if (n === 1) return `M ${sx(pts[0])} ${sy(pts[0])}`;
  if (n === 2) {
    return `M ${sx(pts[0])} ${sy(pts[0])} L ${sx(pts[1])} ${sy(pts[1])}${closed ? ' Z' : ''}`;
  }

  let d = `M ${sx(pts[0])} ${sy(pts[0])}`;
  const segCount = closed ? n : n - 1;

  for (let i = 0; i < segCount; i++) {
    const p0 = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = closed ? pts[(i + 1) % n] : pts[i + 1];
    const p3 = closed ? pts[(i + 2) % n] : pts[Math.min(n - 1, i + 2)];

    // Exact Catmull-Rom (tau = 0.5) to Cubic Bézier control points
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${fmt(cp1x * width)} ${fmt(cp1y * height)}, ${fmt(cp2x * width)} ${fmt(cp2y * height)}, ${sx(p2)} ${sy(p2)}`;
  }

  if (closed) d += ' Z';
  return d;
}

function perpDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function rdpRecursive(pts: Vec2[], epsilon: number): Vec2[] {
  if (pts.length <= 2) return pts;
  let maxDist = -1;
  let index = 0;
  const end = pts.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpDistance(pts[i], pts[0], pts[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpRecursive(pts.slice(0, index + 1), epsilon);
    const right = rdpRecursive(pts.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [pts[0], pts[end]];
}

/**
 * Simplifies a dense freehand pointer stroke into clean, editable contour control points
 * using Ramer-Douglas-Peucker while preserving sharp anatomical features (no fixed point limit).
 */
export function simplifyFreehandStroke(rawPts: Vec2[], epsilon = 0.0032): Vec2[] {
  if (rawPts.length <= 3) return rawPts.slice();
  const simplified = rdpRecursive(rawPts, epsilon);
  // Drop trailing point if it sits right on top of the start point
  if (
    simplified.length > 3 &&
    Math.hypot(
      simplified[0].x - simplified[simplified.length - 1].x,
      simplified[0].y - simplified[simplified.length - 1].y
    ) < epsilon * 2.2
  ) {
    simplified.pop();
  }
  return simplified.length >= 3 ? simplified : rawPts.slice(0, 3);
}

/**
 * Parses a standard SVG path string (supports M, L, C, Q, Z absolute coordinates) into normalized [0..1] vertices.
 * Automatically detects whether coordinates are normalized (<= 1.2) or in pixel space (width x height).
 */
export function parseSvgPathToContour(
  d: string,
  width: number,
  height: number
): Vec2[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) return [];

  const raw: Vec2[] = [];
  let cmd = '';
  let i = 0;

  const nextNum = () => {
    const val = parseFloat(tokens[i++]);
    return Number.isFinite(val) ? val : 0;
  };

  while (i < tokens.length) {
    const tok = tokens[i];
    if (/^[a-zA-Z]$/.test(tok)) {
      cmd = tok;
      i++;
      if (cmd === 'Z' || cmd === 'z') break;
      continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      const x = nextNum();
      const y = nextNum();
      raw.push({ x, y });
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'C') {
      // Skip 2 Bézier handles, keep anchor endpoint
      nextNum();
      nextNum();
      nextNum();
      nextNum();
      const x = nextNum();
      const y = nextNum();
      raw.push({ x, y });
    } else if (cmd === 'Q') {
      nextNum();
      nextNum();
      const x = nextNum();
      const y = nextNum();
      raw.push({ x, y });
    } else {
      i++;
    }
  }

  if (raw.length < 3) return [];

  // Remove duplicate closing vertex if equal to first
  if (
    raw.length > 3 &&
    Math.hypot(raw[0].x - raw[raw.length - 1].x, raw[0].y - raw[raw.length - 1].y) < 1e-3
  ) {
    raw.pop();
  }

  const maxCoord = raw.reduce((m, p) => Math.max(m, Math.abs(p.x), Math.abs(p.y)), 0);
  const isPixelSpace = maxCoord > 1.25;

  return raw.map((p) => ({
    x: clamp(isPixelSpace ? p.x / Math.max(1, width) : p.x, 0.01, 0.99),
    y: clamp(isPixelSpace ? p.y / Math.max(1, height) : p.y, 0.01, 0.99),
  }));
}

