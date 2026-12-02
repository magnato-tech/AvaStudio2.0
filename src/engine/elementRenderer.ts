import { BasePose, BlendshapeValues, BrowRangeConfig, ExpressionRenderOverlay, SceneElement, Vec2 } from '../types/studio';
import { LoadedPoseAssets } from './sheetSlicer';
import { clamp, drawTexturedTriangle, sampleCatmullRom } from './mathMesh';
import { getElementGroup } from './rigEvaluator';
import {
  evaluateElementPointMap,
  getElementBounds,
  getSortedKeyforms,
  isOpenVectorElement,
  LASH_BOOSTER_MIN_Z,
  measureElementDisplacement,
  pointInPolygon,
  sampleClosedCatmullRom,
} from './elementMesh';

// Memoized cache for per-element clean source textures & local skin reconstructions
interface CachedTextureEntry {
  signature: string;
  canvas: HTMLCanvasElement;
}

const elementTextureCache = new Map<string, CachedTextureEntry>();
const canvasInstanceIds = new WeakMap<HTMLCanvasElement, number>();
let nextCanvasInstanceId = 1;

function getCanvasInstanceId(canvas: HTMLCanvasElement): number {
  let id = canvasInstanceIds.get(canvas);
  if (id === undefined) {
    id = nextCanvasInstanceId++;
    canvasInstanceIds.set(canvas, id);
  }
  return id;
}
const customImageCache = new Map<string, HTMLImageElement>();

function getCustomImage(url: string): HTMLImageElement | null {
  const existing = customImageCache.get(url);
  if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  customImageCache.set(url, img);
  return null;
}

/**
 * Resolves the raw source canvas for an element (Pose A untouched, target expression, or custom PNG layer).
 */
function resolveSourceCanvas(
  element: SceneElement,
  assets: LoadedPoseAssets
): HTMLCanvasElement {
  if (element.textureSource === 'targetExpression' && element.targetExpressionId) {
    return assets.alignedTargets.get(element.targetExpressionId) ?? assets.referenceCanvas;
  }
  if (element.textureSource === 'customImage' && element.customTextureUrl) {
    const img = getCustomImage(element.customTextureUrl);
    if (img) {
      const c = document.createElement('canvas');
      c.width = assets.width;
      c.height = assets.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, assets.width, assets.height);
      return c;
    }
  }
  return assets.referenceCanvas;
}

/**
 * Non-destructive local skin reconstruction texture (Principle 7):
 * Samples actual skin pixels in a narrow clean band just outside the element's Start contour
 * (excluding any higher-Z foreground elements such as hair locks!), and fills the interior
 * with smooth inverse-distance-weighted local skin color gradients—ZERO flat oval patches!
 */
function buildLocalSkinReconstructionCanvas(
  element: SceneElement,
  pose: BasePose,
  assets: LoadedPoseAssets
): HTMLCanvasElement {
  const w = assets.width;
  const h = assets.height;
  const sorted = getSortedKeyforms(element);
  const startPos = sorted[0]?.positions ?? {};
  const startPoly = element.points.map((p) => startPos[p.id]).filter(Boolean);
  const bounds = getElementBounds(startPos);

  // Collect polygons of excluded elements (e.g. foreground hair lock) + own start polygon
  const excludedPolys: Vec2[][] = [];
  for (const exId of element.excludeElementIds) {
    const exEl = pose.rig.elements.find((e) => e.id === exId);
    if (!exEl) continue;
    const exStart = getSortedKeyforms(exEl)[0]?.positions ?? {};
    const poly = exEl.points.map((p) => exStart[p.id]).filter(Boolean);
    if (poly.length >= 3) excludedPolys.push(poly);
  }

  const pad = Math.max(11, Math.round(w * 0.018));
  const x0 = Math.max(0, Math.floor(bounds.minX * w) - pad);
  const y0 = Math.max(0, Math.floor(bounds.minY * h) - pad);
  const x1 = Math.min(w - 1, Math.ceil(bounds.maxX * w) + pad);
  const y1 = Math.min(h - 1, Math.ceil(bounds.maxY * h) + pad);
  const rw = Math.max(4, x1 - x0);
  const rh = Math.max(4, y1 - y0);

  const refCtx = assets.referenceCanvas.getContext('2d')!;
  const refData = refCtx.getImageData(x0, y0, rw, rh).data;

  // Gather clean skin boundary samples just outside startPoly (avoiding hair, dark brow & white sclera)
  const samples: { x: number; y: number; r: number; g: number; b: number }[] = [];
  const step = Math.max(2, Math.round(rw / 52));

  for (let py = 0; py < rh; py += step) {
    for (let px = 0; px < rw; px += step) {
      const nx = (x0 + px) / w;
      const ny = (y0 + py) / h;
      const pt = { x: nx, y: ny };
      if (pointInPolygon(pt, startPoly)) continue;
      if (excludedPolys.some((ep) => pointInPolygon(pt, ep))) continue;

      const idx = (py * rw + px) * 4;
      const r = refData[idx];
      const g = refData[idx + 1];
      const b = refData[idx + 2];
      // Accept warm/natural skin pixels including shadowed skin; reject dark brow/hair, orange hair, and white sclera
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const rb = r - b;
      if (
        lum > 92 &&
        r > 132 &&
        g > 70 &&
        b > 30 &&
        g / Math.max(1, r) > 0.49 &&
        rb > 30 &&
        rb < 168
      ) {
        samples.push({ x: px, y: py, r, g, b });
      }
    }
  }

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const oCtx = out.getContext('2d')!;
  const imgData = oCtx.createImageData(rw, rh);
  const dst = imgData.data;

  // Fallback average derived from sampled skin if no clean ring pixels found
  const rgbMatch = assets.skinSample.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  const fbR = rgbMatch ? Number(rgbMatch[1]) : 238;
  const fbG = rgbMatch ? Number(rgbMatch[2]) : 175;
  const fbB = rgbMatch ? Number(rgbMatch[3]) : 142;

  for (let py = 0; py < rh; py++) {
    for (let px = 0; px < rw; px++) {
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const dx = px - s.x;
        const dy = py - s.y;
        const d2 = dx * dx + dy * dy + 6;
        const weight = 1 / (d2 * d2);
        sr += s.r * weight;
        sg += s.g * weight;
        sb += s.b * weight;
        sw += weight;
      }
      const oIdx = (py * rw + px) * 4;
      if (sw > 0) {
        dst[oIdx] = Math.round(sr / sw);
        dst[oIdx + 1] = Math.round(sg / sw);
        dst[oIdx + 2] = Math.round(sb / sw);
        dst[oIdx + 3] = 255;
      } else {
        dst[oIdx] = fbR;
        dst[oIdx + 1] = fbG;
        dst[oIdx + 2] = fbB;
        dst[oIdx + 3] = 255;
      }
    }
  }

  oCtx.putImageData(imgData, x0, y0);
  return out;
}

/**
 * Builds a clean element source texture with any excluded higher-Z elements (e.g. foreground hair locks)
 * cleanly painted out using nearest valid pixels from the element itself so foreground strands are NEVER
 * dragged along when the element moves!
 */
function buildExcludedCleanTexture(
  element: SceneElement,
  pose: BasePose,
  assets: LoadedPoseAssets
): HTMLCanvasElement {
  const baseSrc = resolveSourceCanvas(element, assets);
  if (element.excludeElementIds.length === 0) return baseSrc;

  const excludedPolys: Vec2[][] = [];
  for (const exId of element.excludeElementIds) {
    const exEl = pose.rig.elements.find((e) => e.id === exId);
    if (!exEl) continue;
    const exStart = getSortedKeyforms(exEl)[0]?.positions ?? {};
    const poly = exEl.points.map((p) => exStart[p.id]).filter(Boolean);
    if (poly.length >= 3) excludedPolys.push(poly);
  }
  if (excludedPolys.length === 0) return baseSrc;

  const w = assets.width;
  const h = assets.height;
  const sorted = getSortedKeyforms(element);
  const startPos = sorted[0]?.positions ?? {};
  const startPoly = element.points.map((p) => startPos[p.id]).filter(Boolean);
  const bounds = getElementBounds(startPos);

  const pad = 10;
  const x0 = Math.max(0, Math.floor(bounds.minX * w) - pad);
  const y0 = Math.max(0, Math.floor(bounds.minY * h) - pad);
  const x1 = Math.min(w - 1, Math.ceil(bounds.maxX * w) + pad);
  const y1 = Math.min(h - 1, Math.ceil(bounds.maxY * h) + pad);
  const rw = Math.max(4, x1 - x0);
  const rh = Math.max(4, y1 - y0);

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const oCtx = out.getContext('2d')!;
  oCtx.drawImage(baseSrc, 0, 0);

  const imgData = oCtx.getImageData(x0, y0, rw, rh);
  const data = imgData.data;

  // Collect clean (non-excluded) interior pixels of this element
  const validPixels: { x: number; y: number; r: number; g: number; b: number }[] = [];
  const excludedCoords: { x: number; y: number }[] = [];

  for (let py = 0; py < rh; py++) {
    for (let px = 0; px < rw; px++) {
      const pt = { x: (x0 + px) / w, y: (y0 + py) / h };
      if (!pointInPolygon(pt, startPoly)) continue;
      const inExcluded = excludedPolys.some((ep) => pointInPolygon(pt, ep));
      if (inExcluded) {
        excludedCoords.push({ x: px, y: py });
      } else if ((px + py) % 2 === 0) {
        const idx = (py * rw + px) * 4;
        validPixels.push({
          x: px,
          y: py,
          r: data[idx],
          g: data[idx + 1],
          b: data[idx + 2],
        });
      }
    }
  }

  // Replace only excluded pixels with IDW blend of nearest clean pixels from the same element
  if (excludedCoords.length > 0 && validPixels.length > 0) {
    // Subsample validPixels if huge for speed
    const stride = Math.max(1, Math.floor(validPixels.length / 260));
    const refs = validPixels.filter((_, i) => i % stride === 0);

    for (const c of excludedCoords) {
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let i = 0; i < refs.length; i++) {
        const s = refs[i];
        const dx = c.x - s.x;
        const dy = c.y - s.y;
        const d2 = dx * dx + dy * dy + 2;
        const weight = 1 / (d2 * d2);
        sr += s.r * weight;
        sg += s.g * weight;
        sb += s.b * weight;
        sw += weight;
      }
      if (sw > 0) {
        const idx = (c.y * rw + c.x) * 4;
        data[idx] = Math.round(sr / sw);
        data[idx + 1] = Math.round(sg / sw);
        data[idx + 2] = Math.round(sb / sw);
      }
    }
    oCtx.putImageData(imgData, x0, y0);
  }

  return out;
}

function getCachedElementTexture(
  element: SceneElement,
  pose: BasePose,
  assets: LoadedPoseAssets
): HTMLCanvasElement {
  const startKf = getSortedKeyforms(element)[0];
  const exSig = element.excludeElementIds
    .map((id) => {
      const ex = pose.rig.elements.find((e) => e.id === id);
      if (!ex) return id;
      const exStart = getSortedKeyforms(ex)[0]?.positions ?? {};
      return `${id}:${JSON.stringify(exStart)}`;
    })
    .join('|');

  const sig = `ref#${getCanvasInstanceId(assets.referenceCanvas)}|${assets.width}x${assets.height}|${pose.referenceImageUrl.slice(0, 48)}|${element.textureSource}|${element.targetExpressionId ?? ''}|${element.customTextureUrl?.slice(0, 48) ?? ''}|${JSON.stringify(startKf?.positions ?? {})}|${exSig}`;

  const hit = elementTextureCache.get(element.id);
  if (hit && hit.signature === sig) {
    return hit.canvas;
  }

  let canvas: HTMLCanvasElement;
  if (element.textureSource === 'localSkinReconstruction') {
    canvas = buildLocalSkinReconstructionCanvas(element, pose, assets);
  } else if (element.excludeElementIds.length > 0) {
    canvas = buildExcludedCleanTexture(element, pose, assets);
  } else {
    canvas = resolveSourceCanvas(element, assets);
  }

  elementTextureCache.set(element.id, { signature: sig, canvas });
  return canvas;
}

/**
 * Computes effective per-element interpolation factor `t` and optional brow-lift offset
 * from MediaPipe BlendshapeValues (used in Micromimicry mode).
 */
// Max brow lift as a fraction of image height at value 1.0. Inner lift is weighted toward the
// inner brow end (power curve) so "Indre bryn opp" tilts the brows into a sad/worried shape.
// These are only DEFAULTS: each brow element can override them in ArtMesh (driver.browRange).
export const DEFAULT_BROW_RANGE: BrowRangeConfig = {
  innerLift: 0.034,
  outerLift: 0.024,
  // Additional lowering for browDown beyond the mapped Mål 100 % contour (fraction of image height).
  extraDown: 0.05,
  curve: 0.03,
};
const BROW_FURROW_PULL_PER_DOWN = 0.006 / 0.05;
const BROW_CURVE_DIP_PER_CURL = 0.007 / 0.03;

const SUBDIV = 6;
const bary = (P: Vec2[], u: number, v: number): Vec2 => {
  const k = 1 - u - v;
  return { x: P[0].x * k + P[1].x * u + P[2].x * v, y: P[0].y * k + P[1].y * u + P[2].y * v };
};

/** Draws one mesh triangle as SUBDIV^2 sub-triangles, re-evaluating a non-linear offset inside it. */
function drawSubdividedTriangle(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  w: number,
  h: number,
  S: Vec2[],
  D: Vec2[],
  B: Vec2[],
  O: Vec2[],
  offset: (pt: Vec2) => Vec2
): void {
  const dst = (u: number, v: number): Vec2 => {
    const lin = bary(D, u, v);
    const pre = bary(B, u, v);
    const off = offset(pre);
    const linOff = bary(O, u, v);
    return { x: lin.x + (off.x - linOff.x), y: lin.y + (off.y - linOff.y) };
  };
  const n = SUBDIV;
  const tri = (a: [number, number], b: [number, number], c: [number, number]) => {
    const s1 = bary(S, a[0], a[1]), s2 = bary(S, b[0], b[1]), s3 = bary(S, c[0], c[1]);
    const d1 = dst(a[0], a[1]), d2 = dst(b[0], b[1]), d3 = dst(c[0], c[1]);
    drawTexturedTriangle(ctx, src, s1.x * w, s1.y * h, s2.x * w, s2.y * h, s3.x * w, s3.y * h, d1.x * w, d1.y * h, d2.x * w, d2.y * h, d3.x * w, d3.y * h, 1.15);
  };
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n - i; j++) {
      const p = (a: number, b: number): [number, number] => [a / n, b / n];
      tri(p(i, j), p(i + 1, j), p(i, j + 1));
      if (i + j < n - 1) tri(p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
    }
  }
}

export function computeElementStatesFromBlendshapes(
  elements: SceneElement[],
  values: BlendshapeValues
): { tMap: Map<string, number>; extraOffsets: Map<string, (ptId: string, pt: Vec2, el: SceneElement) => Vec2> } {
  const tMap = new Map<string, number>();
  const extraOffsets = new Map<string, (ptId: string, pt: Vec2, el: SceneElement) => Vec2>();

  for (const el of elements) {
    if (el.textureSource === 'vectorLash' && el.vectorStyle?.followEyeBlink && el.vectorStyle.followEyeBlink !== 'none') {
      const side = el.vectorStyle.followEyeBlink;
      const blink = side === 'right' ? (values.eyeBlinkRight ?? 0) : (values.eyeBlinkLeft ?? 0);
      const squint = side === 'right' ? (values.eyeSquintRight ?? 0) : (values.eyeSquintLeft ?? 0);
      tMap.set(el.id, clamp(Math.max(blink, squint * 0.56), 0, 1));
    } else if (el.driver.type === 'browRight' || el.driver.type === 'browLeft') {
      const isRight = el.driver.type === 'browRight';
      const down = (isRight ? values.browDownRight : values.browDownLeft) ?? 0;
      tMap.set(el.id, clamp(down, 0, 1));
      const innerUp = values.browInnerUp ?? 0;
      const outerUp = (isRight ? values.browOuterUpRight : values.browOuterUpLeft) ?? 0;
      const curve = values.browCurve ?? 0;
      if (innerUp > 0.005 || outerUp > 0.005 || down > 0.005 || curve > 0.005) {
        const bounds = getElementBounds(getSortedKeyforms(el)[0]?.positions ?? {});
        const range = { ...DEFAULT_BROW_RANGE, ...(el.driver.browRange ?? {}) };
        const spanX = Math.max(0.01, bounds.maxX - bounds.minX);
        extraOffsets.set(el.id, (_ptId, pt) => {
          // browRight = viewer-left brow: inner end is its right side. browLeft = viewer-right brow: inner end is its left side.
          const u = clamp((pt.x - bounds.minX) / spanX, 0, 1);
          const inner = isRight ? u : 1 - u;
          // S-curve ("Brynkurve"): inner end curls up, middle dips slightly, outer end stays.
          const curl = Math.pow(clamp((inner - 0.45) / 0.55, 0, 1), 2);
          const lift =
            innerUp * Math.pow(inner, 1.6) * range.innerLift +
            outerUp * Math.pow(1 - inner, 1.3) * range.outerLift +
            curve * range.curve * (curl - Math.sin(Math.PI * inner) * BROW_CURVE_DIP_PER_CURL);
          // Extra lowering on top of the ArtMesh target keyform; inner end drops more and pulls
          // slightly toward the nose for a furrowed look.
          const drop = down * (0.55 + 0.45 * inner) * range.extraDown;
          const pullIn = down * inner * range.extraDown * BROW_FURROW_PULL_PER_DOWN * (isRight ? 1 : -1);
          return { x: pt.x + pullIn, y: pt.y - lift + drop };
        });
      }
    } else if (el.driver.type === 'blendshape' && el.driver.blendshapeKey) {
      tMap.set(el.id, clamp(values[el.driver.blendshapeKey] ?? 0, 0, 1));
    } else {
      tMap.set(el.id, 0);
    }
  }

  return { tMap, extraOffsets };
}

/**
 * Renders a dedicated vector Lash Booster layer (tapered calligraphic curve or closed vector lash silhouette)
 * locked strictly above the eyelid ArtMesh so it stays crisp and visible throughout blinks.
 */
function renderVectorLashElement(
  ctx: CanvasRenderingContext2D,
  el: SceneElement,
  curMap: Map<string, Vec2>,
  w: number,
  h: number,
  effectiveOpacity: number
): void {
  const pts = el.points.map((p) => curMap.get(p.id)!).filter(Boolean);
  const style = el.vectorStyle ?? {
    strokeWidthPx: 7,
    strokeColor: '#130A08',
    closedPath: false,
    followEyeBlink: 'none' as const,
  };
  const minPts = style.closedPath ? 3 : 2;
  if (pts.length < minPts) return;

  const scale = w / 1024;
  const brushWidth = Math.max(1.2, style.strokeWidthPx * scale);

  ctx.save();
  ctx.globalAlpha = clamp(effectiveOpacity, 0, 1);
  if (el.featherPx > 0.15) {
    ctx.shadowColor = style.strokeColor;
    ctx.shadowBlur = el.featherPx * scale * 1.4;
  }

  if (style.closedPath) {
    const smooth = sampleClosedCatmullRom(pts, 10);
    ctx.beginPath();
    for (let i = 0; i < smooth.length; i++) {
      const px = smooth[i].x * w;
      const py = smooth[i].y * h;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = style.strokeColor;
    ctx.fill();
    ctx.lineWidth = Math.max(0.8, brushWidth * 0.22);
    ctx.strokeStyle = style.strokeColor;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Open calligraphic lash brushstroke: tapered ends, lush fuller middle following exact curve normals
  const spline = pts.length >= 3 ? sampleCatmullRom(pts, 12) : [pts[0], { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 }, pts[1]];
  const n = spline.length;
  const topEdge: Vec2[] = [];
  const botEdge: Vec2[] = [];

  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    // Smooth tapered profile: pointed/fine tips, thick expressive lash body
    const taper = 0.18 + 0.82 * Math.pow(Math.sin(u * Math.PI), 0.52);
    const halfW = brushWidth * 0.5 * taper;

    const prev = spline[Math.max(0, i - 1)];
    const next = spline[Math.min(n - 1, i + 1)];
    let tx = (next.x - prev.x) * w;
    let ty = (next.y - prev.y) * h;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;

    const nx = ty;
    const ny = -tx;
    const px = spline[i].x * w;
    const py = spline[i].y * h;
    topEdge.push({ x: px + nx * halfW, y: py + ny * halfW });
    botEdge.push({ x: px - nx * halfW, y: py - ny * halfW });
  }

  ctx.beginPath();
  ctx.moveTo(topEdge[0].x, topEdge[0].y);
  for (let i = 1; i < n; i++) ctx.lineTo(topEdge[i].x, topEdge[i].y);
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(botEdge[i].x, botEdge[i].y);
  ctx.closePath();
  ctx.fillStyle = style.strokeColor;
  ctx.fill();
  ctx.restore();
}

/**
 * Universal Z-ordered SceneElement renderer.
 * Works identically for any element type: local skin reconstruction, eyebrows, foreground hair locks,
 * cheeks, hands, accessories, etc. Never modifies the original Pose A illustration.
 */
export function renderSceneElements(
  ctx: CanvasRenderingContext2D,
  pose: BasePose,
  assets: LoadedPoseAssets,
  tMap: Map<string, number>,
  extraOffsets?: Map<string, (ptId: string, pt: Vec2, el: SceneElement) => Vec2>,
  onlyAboveEyelid = false,
  overlay?: ExpressionRenderOverlay
): void {
  const elements = pose.rig.elements;
  if (!elements || elements.length === 0) return;

  const w = assets.width;
  const h = assets.height;

  // Pre-compute displacement of every element so reconstruction layers know whether linked elements moved
  const displacementMap = new Map<string, number>();
  const overlayElDisps = new Map<string, number>();
  for (const el of elements) {
    const t = tMap.get(el.id) ?? 0;
    let disp = measureElementDisplacement(el, t);
    if (extraOffsets?.has(el.id)) disp = Math.max(disp, 0.01);
    const elOffs = overlay?.meshOffsets.elements?.[el.id];
    if (elOffs && overlay) {
      const grpWeight = overlay.groupWeights[getElementGroup(el)] ?? 0;
      if (grpWeight > 0) {
        let maxOverlayDisp = 0;
        for (const d of Object.values(elOffs)) {
          if (!d) continue;
          const mag = Math.hypot(d.x * grpWeight, d.y * grpWeight);
          if (mag > maxOverlayDisp) maxOverlayDisp = mag;
        }
        if (maxOverlayDisp > 1e-6) {
          overlayElDisps.set(el.id, maxOverlayDisp);
          disp = Math.max(disp, maxOverlayDisp);
        }
      }
    }
    displacementMap.set(el.id, disp);
  }

  // Sort strictly by ascending effective zIndex (zLockedAboveEyelid elements always >= LASH_BOOSTER_MIN_Z)
  // A brow that is procedurally lifted/curved is drawn above the foreground hair locks,
  // otherwise a strongly raised brow slides underneath the lock and parts of it disappear.
  const BROW_LIFTED_Z = 36;
  const effectiveZ = (el: SceneElement) => {
    if (el.zLockedAboveEyelid) return Math.max(LASH_BOOSTER_MIN_Z, el.zIndex);
    if ((el.driver.type === 'browLeft' || el.driver.type === 'browRight') && extraOffsets?.has(el.id)) {
      return Math.max(el.zIndex, BROW_LIFTED_Z);
    }
    return el.zIndex;
  };

  const sortedElements = [...elements]
    .filter((el) =>
      onlyAboveEyelid ? Boolean(el.zLockedAboveEyelid || el.textureSource === 'vectorLash') : true
    )
    .sort((a, b) => effectiveZ(a) - effectiveZ(b));

  for (const el of sortedElements) {
    const minPts = isOpenVectorElement(el) ? 2 : 3;
    if (!el.visible || el.opacity <= 0.005 || el.points.length < minPts) continue;

    // Optional conditional reveal for non-destructive reconstruction layers (e.g. skin behind brow)
    let effectiveOpacity = el.opacity;
    if (el.revealWhenElementIds.length > 0) {
      let maxLinkedDisp = 0;
      for (const linkedId of el.revealWhenElementIds) {
        maxLinkedDisp = Math.max(maxLinkedDisp, displacementMap.get(linkedId) ?? 0);
      }
      if (maxLinkedDisp < 0.0006) continue;
      // Ramp smoothly to full opacity once linked element moves >= 2.5px
      effectiveOpacity *= clamp(maxLinkedDisp / 0.0025, 0, 1);
    }

    const t = clamp(tMap.get(el.id) ?? 0, 0, 1);
    const startMap = evaluateElementPointMap(el, 0);
    const curMap = evaluateElementPointMap(el, t);

    // Apply optional extra procedural offset (e.g. browInnerUp / browOuterUp in Micromimicry)
    const offsetFn = extraOffsets?.get(el.id);
    // Keep pre-offset positions so triangles can be subdivided and the (non-linear) offset
    // evaluated at interior points too; otherwise strongly curved brows shear apart.
    const baseCurMap = offsetFn ? new Map(curMap) : undefined;
    let offMap: Map<string, Vec2> | undefined;
    if (offsetFn) {
      for (const [id, pt] of curMap.entries()) {
        curMap.set(id, offsetFn(id, pt, el));
      }
      offMap = new Map(curMap);
    }

    // Apply per-expression ArtMesh point offsets scaled by this element's group weight
    const elOffsets = overlay?.meshOffsets.elements?.[el.id];
    const grpWeight = overlay ? (overlay.groupWeights[getElementGroup(el)] ?? 0) : 0;
    if (elOffsets && grpWeight > 0) {
      for (const [id, pt] of curMap.entries()) {
        const d = elOffsets[id];
        if (d) {
          curMap.set(id, { x: pt.x + d.x * grpWeight, y: pt.y + d.y * grpWeight });
        }
      }
    }

    const hasOverlayDisp = (overlayElDisps.get(el.id) ?? 0) > 1e-5;

    // Dedicated vector Lash Booster layer renders directly as crisp tapered vector stroke above eyelid mesh
    if (el.textureSource === 'vectorLash') {
      let lashAlpha = effectiveOpacity;
      if (el.vectorStyle?.revealOnBlink) {
        if (t <= 0.005 && !hasOverlayDisp) continue;
        const revealT = Math.max(t, hasOverlayDisp ? 0.08 : 0);
        lashAlpha *= clamp((revealT - 0.005) / 0.075, 0, 1);
      }
      renderVectorLashElement(ctx, el, curMap, w, h, lashAlpha);
      continue;
    }

    const disp = displacementMap.get(el.id) ?? 0;
    const isDeformed = disp > 0.0004 || Boolean(offsetFn) || hasOverlayDisp;

    // Skip drawing static poseReference elements ONLY when nothing underneath moved—
    // Wait: foreground elements (like hair lock) MUST draw on top whenever any lower-Z element moved!
    const anyLowerMoved = sortedElements.some(
      (other) => effectiveZ(other) < effectiveZ(el) && (displacementMap.get(other.id) ?? 0) > 0.0005
    );
    if (
      !isDeformed &&
      el.textureSource === 'poseReference' &&
      !anyLowerMoved &&
      el.revealWhenElementIds.length === 0
    ) {
      continue;
    }

    const srcCanvas = getCachedElementTexture(el, pose, assets);
    const destPolyPts = el.points.map((p) => curMap.get(p.id)!).filter(Boolean);
    if (destPolyPts.length < 3) continue;
    const smoothContour = sampleClosedCatmullRom(destPolyPts, 8);

    // Compute tight bounding box for offscreen masked compositing (fast + crisp edge feathering!)
    let minX = 1, minY = 1, maxX = 0, maxY = 0;
    for (const p of smoothContour) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = Math.ceil(el.featherPx * 3 + 8);
    const bx = Math.max(0, Math.floor(minX * w) - pad);
    const by = Math.max(0, Math.floor(minY * h) - pad);
    const bw = Math.min(w - bx, Math.ceil((maxX - minX) * w) + pad * 2);
    const bh = Math.min(h - by, Math.ceil((maxY - minY) * h) + pad * 2);
    if (bw <= 2 || bh <= 2) continue;

    // Layer patch (warped ArtMesh OR crisp direct copy)
    const patch = document.createElement('canvas');
    patch.width = bw;
    patch.height = bh;
    const pCtx = patch.getContext('2d')!;
    pCtx.imageSmoothingEnabled = true;
    pCtx.imageSmoothingQuality = 'high';

    if (isDeformed && el.triangles.length > 0 && el.textureSource !== 'localSkinReconstruction') {
      pCtx.save();
      pCtx.translate(-bx, -by);
      for (const tri of el.triangles) {
        const sA = startMap.get(tri.a), sB = startMap.get(tri.b), sC = startMap.get(tri.c);
        const dA = curMap.get(tri.a), dB = curMap.get(tri.b), dC = curMap.get(tri.c);
        if (!sA || !sB || !sC || !dA || !dB || !dC) continue;
        if (offsetFn && baseCurMap && offMap) {
          const bA = baseCurMap.get(tri.a), bB = baseCurMap.get(tri.b), bC = baseCurMap.get(tri.c);
          const oA = offMap.get(tri.a), oB = offMap.get(tri.b), oC = offMap.get(tri.c);
          if (bA && bB && bC && oA && oB && oC) {
            drawSubdividedTriangle(pCtx, srcCanvas, w, h, [sA, sB, sC], [dA, dB, dC], [bA, bB, bC], [oA, oB, oC], (pt) => offsetFn(tri.a, pt, el));
            continue;
          }
        }
        drawTexturedTriangle(
          pCtx,
          srcCanvas,
          sA.x * w,
          sA.y * h,
          sB.x * w,
          sB.y * h,
          sC.x * w,
          sC.y * h,
          dA.x * w,
          dA.y * h,
          dB.x * w,
          dB.y * h,
          dC.x * w,
          dC.y * h,
          1.15
        );
      }
      pCtx.restore();
    } else {
      // Static foreground mask OR local skin reconstruction: direct crisp sample without warp loss
      pCtx.drawImage(srcCanvas, bx, by, bw, bh, 0, 0, bw, bh);
    }

    // Build feathered smooth Catmull-Rom alpha mask
    const mask = document.createElement('canvas');
    mask.width = bw;
    mask.height = bh;
    const mCtx = mask.getContext('2d')!;
    if (el.featherPx > 0.1) {
      mCtx.filter = `blur(${el.featherPx}px)`;
    }
    mCtx.beginPath();
    for (let i = 0; i < smoothContour.length; i++) {
      const px = smoothContour[i].x * w - bx;
      const py = smoothContour[i].y * h - by;
      if (i === 0) mCtx.moveTo(px, py);
      else mCtx.lineTo(px, py);
    }
    mCtx.closePath();
    mCtx.fillStyle = '#FFFFFF';
    mCtx.fill();

    // Apply soft contour mask to patch
    pCtx.save();
    pCtx.globalCompositeOperation = 'destination-in';
    pCtx.drawImage(mask, 0, 0);
    pCtx.restore();

    // Composite onto main canvas with element's opacity
    ctx.save();
    ctx.globalAlpha = clamp(effectiveOpacity, 0, 1);
    ctx.drawImage(patch, bx, by);
    ctx.restore();
  }
}
