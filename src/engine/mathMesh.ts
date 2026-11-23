import {
  BasePose,
  CharacterProject,
  EyeKeyformSet,
  EyeRig,
  KeyformPoint,
  KeyformStage,
  TopologyReport,
  TriangleCheckResult,
  TriangleDef,
  Vec2,
} from '../types/studio';
import { buildLidStripTriangles } from './defaultProject';

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Evaluates P(t) between start (0%), optional mid (50%) and target (100%).
 * Guarantees exact start at t=0 and exact target at t=1.
 */
export function evaluateKeyformPoint(
  pt: KeyformPoint,
  t: number,
  useMidKeyform: boolean
): Vec2 {
  const u = clamp(t, 0, 1);
  if (u <= 0) return { x: pt.start.x, y: pt.start.y };
  if (u >= 1) return { x: pt.target.x, y: pt.target.y };

  if (useMidKeyform && pt.mid) {
    // Smooth quadratic interpolation that passes strictly through start (0), mid (0.5), and target (1)
    // Control point C = 2*mid - 0.5*(start + target)
    const cx = 2 * pt.mid.x - 0.5 * (pt.start.x + pt.target.x);
    const cy = 2 * pt.mid.y - 0.5 * (pt.start.y + pt.target.y);
    const inv = 1 - u;
    return {
      x: inv * inv * pt.start.x + 2 * inv * u * cx + u * u * pt.target.x,
      y: inv * inv * pt.start.y + 2 * inv * u * cy + u * u * pt.target.y,
    };
  }

  return {
    x: lerp(pt.start.x, pt.target.x, u),
    y: lerp(pt.start.y, pt.target.y, u),
  };
}

export function getPointAtStage(pt: KeyformPoint, stage: KeyformStage): Vec2 {
  if (stage === 'start') return pt.start;
  if (stage === 'target') return pt.target;
  if (pt.mid) return pt.mid;
  return {
    x: (pt.start.x + pt.target.x) * 0.5,
    y: (pt.start.y + pt.target.y) * 0.5,
  };
}

export function evaluatePointMap(
  points: KeyformPoint[],
  t: number,
  useMidKeyform: boolean
): Map<string, Vec2> {
  const map = new Map<string, Vec2>();
  for (const pt of points) {
    map.set(pt.id, evaluateKeyformPoint(pt, t, useMidKeyform));
  }
  return map;
}

/**
 * Signed area in normalized screen coordinates (Y down).
 * Positive means clockwise winding in screen space.
 */
export function signedTriangleArea(a: Vec2, b: Vec2, c: Vec2): number {
  return 0.5 * ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
}

/**
 * Checks triangle orientation at a specific t against reference orientation at t=0.
 */
export function checkTrianglesAtT(
  points: KeyformPoint[],
  triangles: TriangleDef[],
  t: number,
  useMidKeyform: boolean
): TriangleCheckResult[] {
  const startMap = evaluatePointMap(points, 0, false);
  const currentMap = evaluatePointMap(points, t, useMidKeyform);
  const results: TriangleCheckResult[] = [];

  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i];
    const sa = startMap.get(tri.a);
    const sb = startMap.get(tri.b);
    const sc = startMap.get(tri.c);
    const ca = currentMap.get(tri.a);
    const cb = currentMap.get(tri.b);
    const cc = currentMap.get(tri.c);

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
    const degenerate = Math.abs(curArea) < 1e-6;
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

/**
 * Validates mesh topology across the 5 quality gate stops: 0%, 25%, 50%, 75%, 100%.
 */
export function validateMeshTopology(
  points: KeyformPoint[],
  triangles: TriangleDef[],
  useMidKeyform: boolean
): TopologyReport {
  const stops = [0, 0.25, 0.5, 0.75, 1];
  let invertedCount = 0;
  let degenerateCount = 0;
  const sampleResults: TopologyReport['sampleResults'] = [];

  for (const t of stops) {
    const checks = checkTrianglesAtT(points, triangles, t, useMidKeyform);
    const invertedTriangles = checks.filter((c) => c.inverted).map((c) => c.triangleIndex);
    const degenTriangles = checks.filter((c) => c.degenerate && !c.inverted);
    invertedCount += invertedTriangles.length;
    degenerateCount += degenTriangles.length;
    sampleResults.push({ t, invertedTriangles });
  }

  return {
    valid: invertedCount === 0 && degenerateCount === 0,
    invertedCount,
    degenerateCount,
    sampleResults,
  };
}

/**
 * Samples a smooth Catmull-Rom spline passing strictly through all control points.
 */
export function sampleCatmullRom(pts: Vec2[], subdivisionsPerSegment = 10): Vec2[] {
  if (pts.length <= 2) return pts.slice();
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];

    for (let s = 0; s < subdivisionsPerSegment; s++) {
      const t = s / subdivisionsPerSegment;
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
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Piecewise affine textured triangle renderer on Canvas 2D.
 * Slightly expands destination clip polygon (~0.75px) to eliminate anti-aliasing cracks between adjacent triangles.
 */
export function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number,
  expandPx = 0.75
): void {
  const denom = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
  if (Math.abs(denom) < 1e-4) return;

  const m11 = ((dx1 - dx0) * (sy2 - sy0) - (dx2 - dx0) * (sy1 - sy0)) / denom;
  const m12 = ((dx2 - dx0) * (sx1 - sx0) - (dx1 - dx0) * (sx2 - sx0)) / denom;
  const m21 = ((dy1 - dy0) * (sy2 - sy0) - (dy2 - dy0) * (sy1 - sy0)) / denom;
  const m22 = ((dy2 - dy0) * (sx1 - sx0) - (dy1 - dy0) * (sx2 - sx0)) / denom;
  const tx = dx0 - m11 * sx0 - m12 * sy0;
  const ty = dy0 - m21 * sx0 - m22 * sy0;

  // Expand destination vertices slightly outward from centroid to prevent hairline seams
  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const expand = (px: number, py: number): [number, number] => {
    const vx = px - cx;
    const vy = py - cy;
    const len = Math.hypot(vx, vy) || 1;
    return [px + (vx / len) * expandPx, py + (vy / len) * expandPx];
  };

  const [ex0, ey0] = expand(dx0, dy0);
  const [ex1, ey1] = expand(dx1, dy1);
  const [ex2, ey2] = expand(dx2, dy2);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(m11, m21, m12, m22, tx, ty);
  ctx.drawImage(source, 0, 0);
  ctx.restore();
}

/**
 * Inserts a new corresponding control point pair (crease + upperLid) into an eye keyform set
 * so mesh precision can be increased without breaking start/mid/target correspondence.
 */
export function insertLidPointPair(set: EyeKeyformSet, segmentIndex: number): EyeKeyformSet {
  const idx = clamp(segmentIndex, 0, set.upperLidIds.length - 2);
  const uIdA = set.upperLidIds[idx];
  const uIdB = set.upperLidIds[idx + 1];
  const cIdA = set.creaseIds[idx];
  const cIdB = set.creaseIds[idx + 1];

  const ptMap = new Map(set.points.map((p) => [p.id, p]));
  const uA = ptMap.get(uIdA);
  const uB = ptMap.get(uIdB);
  const cA = ptMap.get(cIdA);
  const cB = ptMap.get(cIdB);
  if (!uA || !uB || !cA || !cB) return set;

  const stamp = Math.random().toString(36).slice(2, 6);
  const newUId = `u_ins_${stamp}`;
  const newCId = `c_ins_${stamp}`;

  const avg = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });

  const newU: KeyformPoint = {
    id: newUId,
    label: 'Øvre lokk (ekstra)',
    role: 'upperLid',
    locked: false,
    start: avg(uA.start, uB.start),
    mid: uA.mid && uB.mid ? avg(uA.mid, uB.mid) : undefined,
    target: avg(uA.target, uB.target),
  };

  const newC: KeyformPoint = {
    id: newCId,
    label: 'Øvre fold (ekstra)',
    role: 'crease',
    locked: false,
    start: avg(cA.start, cB.start),
    mid: cA.mid && cB.mid ? avg(cA.mid, cB.mid) : undefined,
    target: avg(cA.target, cB.target),
  };

  const nextUpper = [...set.upperLidIds];
  nextUpper.splice(idx + 1, 0, newUId);

  const nextCrease = [...set.creaseIds];
  nextCrease.splice(idx + 1, 0, newCId);

  const nextPoints = [...set.points, newC, newU];
  const nextTriangles = buildLidStripTriangles(nextCrease, nextUpper);

  return {
    ...set,
    upperLidIds: nextUpper,
    creaseIds: nextCrease,
    points: nextPoints,
    triangles: nextTriangles,
  };
}

/**
 * Removes an inserted interior lid point pair (corners cannot be removed).
 */
export function removeLidPointById(set: EyeKeyformSet, pointId: string): EyeKeyformSet {
  const uIdx = set.upperLidIds.indexOf(pointId);
  const cIdx = set.creaseIds.indexOf(pointId);
  const stripIdx = uIdx >= 0 ? uIdx : cIdx;

  // Keep at least 3 columns (outer corner, mid, inner corner) and never remove endpoints
  if (stripIdx <= 0 || stripIdx >= set.upperLidIds.length - 1 || set.upperLidIds.length <= 3) {
    return set;
  }

  const remU = set.upperLidIds[stripIdx];
  const remC = set.creaseIds[stripIdx];

  const nextUpper = set.upperLidIds.filter((id) => id !== remU);
  const nextCrease = set.creaseIds.filter((id) => id !== remC);
  const nextPoints = set.points.filter((p) => p.id !== remU && p.id !== remC);
  const nextTriangles = buildLidStripTriangles(nextCrease, nextUpper);

  return {
    ...set,
    upperLidIds: nextUpper,
    creaseIds: nextCrease,
    points: nextPoints,
    triangles: nextTriangles,
  };
}

/**
 * Mirrors one eye's keyform coordinates across the face's symmetryAxisX onto the opposite eye
 * as a one-time helper (never forces permanent symmetry).
 */
export function mirrorEyeKeyformSet(
  source: EyeKeyformSet,
  target: EyeKeyformSet,
  symmetryAxisX: number
): EyeKeyformSet {
  const mirrorVec = (v: Vec2): Vec2 => ({
    x: clamp(2 * symmetryAxisX - v.x, 0.02, 0.98),
    y: v.y,
  });

  const srcMap = new Map(source.points.map((p) => [p.id, p]));
  // Reversed order maps outer<->outer and inner<->inner across the midline
  const revUpper = [...source.upperLidIds].reverse();
  const revCrease = [...source.creaseIds].reverse();
  const revLower = [...source.lowerLidIds].reverse();

  const updatedPoints = target.points.map((pt) => {
    if (pt.locked) return pt;
    let mappedSrcId: string | undefined;

    const uIdx = target.upperLidIds.indexOf(pt.id);
    if (uIdx >= 0 && uIdx < revUpper.length) mappedSrcId = revUpper[uIdx];

    const cIdx = target.creaseIds.indexOf(pt.id);
    if (cIdx >= 0 && cIdx < revCrease.length) mappedSrcId = revCrease[cIdx];

    const lIdx = target.lowerLidIds.indexOf(pt.id);
    if (lIdx >= 0 && lIdx < revLower.length) mappedSrcId = revLower[lIdx];

    if (!mappedSrcId) return pt;
    const srcPt = srcMap.get(mappedSrcId);
    if (!srcPt) return pt;

    return {
      ...pt,
      start: mirrorVec(srcPt.start),
      mid: srcPt.mid ? mirrorVec(srcPt.mid) : undefined,
      target: mirrorVec(srcPt.target),
    };
  });

  return {
    ...target,
    useMidKeyform: source.useMidKeyform,
    points: updatedPoints,
  };
}

/**
 * Translates and scales all points of an EyeRig (both blink & heavyLid + irisCenter)
 * so the user can rapidly fit the rig onto any newly uploaded portrait before fine-tuning points.
 */
export function transformEyeRig(
  eye: EyeRig,
  dx: number,
  dy: number,
  scaleX = 1,
  scaleY = 1
): EyeRig {
  const cx = eye.irisCenter.x;
  const cy = eye.irisCenter.y;

  const xform = (v: Vec2): Vec2 => ({
    x: clamp(cx + (v.x - cx) * scaleX + dx, 0.02, 0.98),
    y: clamp(cy + (v.y - cy) * scaleY + dy, 0.02, 0.98),
  });

  const xformSet = (set: EyeKeyformSet): EyeKeyformSet => ({
    ...set,
    points: set.points.map((p) => ({
      ...p,
      start: xform(p.start),
      mid: p.mid ? xform(p.mid) : undefined,
      target: xform(p.target),
    })),
  });

  return {
    ...eye,
    irisCenter: {
      x: clamp(cx + dx, 0.02, 0.98),
      y: clamp(cy + dy, 0.02, 0.98),
    },
    irisRadius: clamp(eye.irisRadius * ((scaleX + scaleY) * 0.5), 0.008, 0.08),
    blink: xformSet(eye.blink),
    heavyLid: xformSet(eye.heavyLid),
  };
}

export function transformPoints(
  points: KeyformPoint[],
  dx: number,
  dy: number,
  scaleX = 1,
  scaleY = 1
): KeyformPoint[] {
  if (points.length === 0) return points;
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.start.x;
    cy += p.start.y;
  }
  cx /= points.length;
  cy /= points.length;

  const xform = (v: Vec2): Vec2 => ({
    x: clamp(cx + (v.x - cx) * scaleX + dx, 0.02, 0.98),
    y: clamp(cy + (v.y - cy) * scaleY + dy, 0.02, 0.98),
  });

  return points.map((p) => ({
    ...p,
    start: xform(p.start),
    mid: p.mid ? xform(p.mid) : undefined,
    target: xform(p.target),
  }));
}

/**
 * Validates an imported JSON character package before loading it into Ava Studio.
 */
export function validateCharacterProjectPackage(
  raw: unknown
): { ok: true; project: CharacterProject } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['Filen inneholder ikke et gyldig JSON-objekt.'] };
  }

  const obj = raw as Partial<CharacterProject>;
  if (!obj.schemaVersion || typeof obj.schemaVersion !== 'string') {
    errors.push('Mangler schemaVersion.');
  }
  if (!obj.name || typeof obj.name !== 'string') {
    errors.push('Mangler karakternavn (name).');
  }
  if (!Array.isArray(obj.poses) || obj.poses.length === 0) {
    errors.push('Karakterpakken må inneholde minst én grunnposisjon (poses).');
  } else {
    for (const pose of obj.poses as BasePose[]) {
      if (!pose.id || !pose.referenceImageUrl) {
        errors.push(`Grunnposisjon mangler ID eller referansebilde.`);
      }
      if (!pose.rig?.leftEye?.blink?.points || !pose.rig?.rightEye?.blink?.points) {
        errors.push(`Grunnposisjon «${pose.label ?? pose.id}» mangler komplett øyerigg.`);
      } else {
        for (const eye of [pose.rig.rightEye, pose.rig.leftEye]) {
          for (const keySet of [eye.blink, eye.heavyLid]) {
            const idSet = new Set(keySet.points.map((p) => p.id));
            for (const tri of keySet.triangles) {
              if (!idSet.has(tri.a) || !idSet.has(tri.b) || !idSet.has(tri.c)) {
                errors.push(`Ugyldig trekantreferanse i ${eye.label}.`);
                break;
              }
            }
          }
        }
        if (!Array.isArray(pose.rig.elements)) {
          pose.rig.elements = [];
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, project: obj as CharacterProject };
}
