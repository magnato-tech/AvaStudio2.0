import { BasePose, EyeRig, SheetRegistration, Vec2 } from '../types/studio';
import { sampleCatmullRom } from './mathMesh';
import { pointInPolygon } from './elementMesh';

export interface LoadedPoseAssets {
  /** URL of the loaded reference image to prevent stale cross-pose asset rendering */
  sourceUrl?: string;
  width: number;
  height: number;
  referenceCanvas: HTMLCanvasElement;
  /** Aligned target canvases keyed by TargetExpressionDef.id (same dimensions & face framing as referenceCanvas) */
  alignedTargets: Map<string, HTMLCanvasElement>;
  /** Raw unaligned cell previews keyed by TargetExpressionDef.id for the gallery */
  rawTargetPreviews: Map<string, string>;
  /** Clean circular feathered iris stamps extracted from Pose A reference */
  irisStamps: {
    right: HTMLCanvasElement;
    left: HTMLCanvasElement;
  };
  /** Sampled natural eyelid skin tone & sclera tint from the active reference image */
  skinSample: string;
  creaseSample: string;
  /** Per-eye eyelid crease skin samples so shadowed/angled poses match local lighting */
  eyeSkinSamples?: {
    right: string;
    left: string;
  };
  /** Per-eye outer sclera samples so shadowed poses keep realistic sclera brightness */
  eyeScleraSamples?: {
    right: string;
    left: string;
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Kunne ikke laste bilde: ${src}`));
    img.src = src;
  });
}

function createCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Builds the closed normalized polygon of the eye aperture from upper and lower eyelid splines.
 */
function buildEyeAperturePolygon(eye: EyeRig, lashInsetY = 0): Vec2[] {
  const startMap = new Map(eye.blink.points.map((p) => [p.id, p.start]));
  const upperRaw = eye.blink.upperLidIds
    .map((id, idx, arr) => {
      const p = startMap.get(id);
      if (!p) return null;
      const isInner = idx > 0 && idx < arr.length - 1;
      return { x: p.x, y: p.y + (isInner && lashInsetY !== 0 ? lashInsetY : 0) };
    })
    .filter((p): p is Vec2 => Boolean(p));
  const lowerMid = eye.blink.lowerLidIds
    .map((id) => startMap.get(id))
    .filter((p): p is Vec2 => Boolean(p));

  if (upperRaw.length < 2 || lowerMid.length < 1) return [];
  const lowerRaw = [upperRaw[0], ...lowerMid, upperRaw[upperRaw.length - 1]];
  const upperSpline = upperRaw.length >= 3 ? sampleCatmullRom(upperRaw, 10) : upperRaw;
  const lowerSpline = lowerRaw.length >= 3 ? sampleCatmullRom(lowerRaw, 10) : lowerRaw;
  return [...upperSpline, ...lowerSpline.slice().reverse()];
}

function extractIrisStamp(
  refCanvas: HTMLCanvasElement,
  eye: EyeRig
): HTMLCanvasElement {
  if (eye.closedAtRest) {
    return createCanvas(64, 64);
  }

  const size = Math.max(64, Math.round(eye.irisRadius * refCanvas.width * 2.5));
  const stamp = createCanvas(size, size);
  const ctx = stamp.getContext('2d')!;
  const half = size / 2;
  const srcR = eye.irisRadius * refCanvas.width;
  const srcCx = eye.irisCenter.x * refCanvas.width;
  const srcCy = eye.irisCenter.y * refCanvas.height;

  // Draw crisp circular clip tightly hugging iris border (1.01x radius avoids white sclera rim)
  ctx.save();
  ctx.beginPath();
  ctx.arc(half, half, srcR * 1.01, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(
    refCanvas,
    srcCx - half,
    srcCy - half,
    size,
    size,
    0,
    0,
    size,
    size
  );
  ctx.restore();

  // Reconstruct any part of the iris occluded by the resting eyelid/lashes (e.g. Pose B, C, F)
  // by mirroring vertically from the clean exposed iris pixels inside the eye aperture.
  const aperturePoly = buildEyeAperturePolygon(eye, 1.5 / refCanvas.height);

  if (aperturePoly.length >= 6) {
    const imgData = ctx.getImageData(0, 0, size, size);
    const data = imgData.data;
    const orig = new Uint8ClampedArray(data);
    const w = refCanvas.width;
    const h = refCanvas.height;
    const insideFlags = new Uint8Array(size * size);

    for (let py = 0; py < size; py++) {
      const ny = (srcCy - half + py) / h;
      for (let px = 0; px < size; px++) {
        const nx = (srcCx - half + px) / w;
        if (pointInPolygon({ x: nx, y: ny }, aperturePoly)) {
          insideFlags[py * size + px] = 1;
        }
      }
    }

    const maxR = srcR * 1.015;
    let modified = false;
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const idx = py * size + px;
        if (insideFlags[idx]) continue;
        const dist = Math.hypot(px - half, py - half);
        if (dist > maxR) continue;

        // Mirror vertically across iris center to fetch clean unoccluded iris color
        const candY = Math.min(size - 1, Math.max(0, Math.round(2 * half - py)));
        const step = py < half ? -1 : 1;
        let foundY = -1;
        for (let k = 0; k < size; k++) {
          const ty = candY + step * k;
          if (ty < 0 || ty >= size) break;
          if (insideFlags[ty * size + px] && Math.hypot(px - half, ty - half) <= maxR) {
            foundY = ty;
            break;
          }
        }

        if (foundY >= 0) {
          const sOff = (foundY * size + px) * 4;
          const dOff = idx * 4;
          const shade = py < half ? 0.88 : 1.0;
          data[dOff] = Math.round(orig[sOff] * shade);
          data[dOff + 1] = Math.round(orig[sOff + 1] * shade);
          data[dOff + 2] = Math.round(orig[sOff + 2] * shade);
          data[dOff + 3] = 255;
          modified = true;
        }
      }
    }

    if (modified) {
      ctx.putImageData(imgData, 0, 0);
    }
  }

  // Softly feather only the outermost ring so iris blends seamlessly onto sclera
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const grad = ctx.createRadialGradient(half, half, srcR * 0.90, half, half, srcR * 1.01);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  return stamp;
}

/**
 * Samples the real exposed outer sclera pixels inside the eye aperture so shaded poses
 * keep natural sclera brightness instead of an overly bright fallback white.
 */
function sampleEyeSclera(canvas: HTMLCanvasElement, eye: EyeRig): string {
  if (eye.closedAtRest) return '#EFE9E5';
  const aperturePoly = buildEyeAperturePolygon(eye, 1.5 / canvas.height);
  if (aperturePoly.length < 6) return '#EFE9E5';

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const pt of aperturePoly) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const x0 = Math.max(0, Math.floor(minX * canvas.width));
  const x1 = Math.min(canvas.width - 1, Math.ceil(maxX * canvas.width));
  const y0 = Math.max(0, Math.floor(minY * canvas.height));
  const y1 = Math.min(canvas.height - 1, Math.ceil(maxY * canvas.height));
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw <= 0 || bh <= 0) return '#EFE9E5';

  const ctx = canvas.getContext('2d');
  if (!ctx) return '#EFE9E5';
  const data = ctx.getImageData(x0, y0, bw, bh).data;

  const irisCx = eye.irisCenter.x * canvas.width;
  const irisCy = eye.irisCenter.y * canvas.height;
  const exclR = eye.irisRadius * canvas.width * 1.15;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let py = 0; py < bh; py += 2) {
    const gy = y0 + py;
    const ny = gy / canvas.height;
    for (let px = 0; px < bw; px += 2) {
      const gx = x0 + px;
      if (Math.hypot(gx - irisCx, gy - irisCy) <= exclR) continue;
      if (!pointInPolygon({ x: gx / canvas.width, y: ny }, aperturePoly)) continue;
      const off = (py * bw + px) * 4;
      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 165 && r > 170 && g > 160 && b > 155 && Math.abs(r - b) < 38) {
        sumR += r;
        sumG += g;
        sumB += b;
        count++;
      }
    }
  }

  if (count < 4) return '#EFE9E5';
  return `rgb(${Math.round(sumR / count)}, ${Math.round(sumG / count)}, ${Math.round(sumB / count)})`;
}

function sampleEyeCreaseSkin(
  canvas: HTMLCanvasElement,
  eye: EyeRig,
  fallbackX: number,
  fallbackY: number
): string {
  const creaseIds = eye.blink?.creaseIds ?? [];
  const midId = creaseIds[Math.floor(creaseIds.length / 2)];
  const midPt = eye.blink?.points.find((p) => p.id === midId)?.start;
  if (midPt) {
    return sampleAverageColor(canvas, midPt.x, midPt.y, 4);
  }
  return sampleAverageColor(canvas, fallbackX, fallbackY, 4);
}

function sampleAverageColor(
  canvas: HTMLCanvasElement,
  nx: number,
  ny: number,
  radiusPx = 4
): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return '#f2b797';
  const x = Math.max(radiusPx, Math.min(canvas.width - radiusPx - 1, Math.round(nx * canvas.width)));
  const y = Math.max(radiusPx, Math.min(canvas.height - radiusPx - 1, Math.round(ny * canvas.height)));
  const data = ctx.getImageData(x - radiusPx, y - radiusPx, radiusPx * 2 + 1, radiusPx * 2 + 1).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    n++;
  }
  if (!n) return '#f2b797';
  return `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})`;
}

function buildAlignedTargetCanvas(
  source: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  outW: number,
  outH: number,
  reg: SheetRegistration,
  isFullSingleImage: boolean
): HTMLCanvasElement {
  const c = createCanvas(outW, outH);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (isFullSingleImage) {
    ctx.drawImage(source, 0, 0, source.naturalWidth, source.naturalHeight, 0, 0, outW, outH);
    return c;
  }

  // Register 3x3 cell onto Pose A coordinate frame
  const dw = outW * reg.scale;
  const dh = outH * reg.scale;
  const dx = reg.offsetX * outW;
  const dy = reg.offsetY * outH;
  ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
  return c;
}

/**
 * Loads the Pose A reference image and slices + aligns all 9 expressions from the 3x3 target sheet
 * (plus any custom single-image overrides).
 */
export async function loadPoseAssets(pose: BasePose): Promise<LoadedPoseAssets> {
  const refImg = await loadImage(pose.referenceImageUrl);
  // Render internally up to 1024px square for razor-sharp quality and 60fps canvas performance
  const maxDim = 1024;
  const scaleDown = Math.min(1, maxDim / Math.max(refImg.naturalWidth, refImg.naturalHeight));
  const width = Math.round(refImg.naturalWidth * scaleDown);
  const height = Math.round(refImg.naturalHeight * scaleDown);

  const referenceCanvas = createCanvas(width, height);
  const refCtx = referenceCanvas.getContext('2d')!;
  refCtx.imageSmoothingEnabled = true;
  refCtx.imageSmoothingQuality = 'high';
  refCtx.drawImage(refImg, 0, 0, width, height);

  const alignedTargets = new Map<string, HTMLCanvasElement>();
  const rawTargetPreviews = new Map<string, string>();

  let sheetImg: HTMLImageElement | null = null;
  if (pose.targetSheetUrl) {
    try {
      sheetImg = await loadImage(pose.targetSheetUrl);
    } catch {
      sheetImg = null;
    }
  }

  for (const exp of pose.targetExpressions) {
    if (exp.customImageUrl) {
      try {
        const customImg = await loadImage(exp.customImageUrl);
        const aligned = buildAlignedTargetCanvas(
          customImg,
          0,
          0,
          customImg.naturalWidth,
          customImg.naturalHeight,
          width,
          height,
          pose.sheetRegistration,
          true
        );
        alignedTargets.set(exp.id, aligned);
        rawTargetPreviews.set(exp.id, exp.customImageUrl);
        continue;
      } catch {
        // fall through to sheet
      }
    }

    if (sheetImg) {
      const cw = sheetImg.naturalWidth / 3;
      const ch = sheetImg.naturalHeight / 3;
      const sx = exp.gridCol * cw;
      const sy = exp.gridRow * ch;

      const aligned = buildAlignedTargetCanvas(
        sheetImg,
        sx,
        sy,
        cw,
        ch,
        width,
        height,
        pose.sheetRegistration,
        false
      );
      alignedTargets.set(exp.id, aligned);

      // Small preview data URL for the Reference gallery
      const prevCanvas = createCanvas(220, 220);
      const pCtx = prevCanvas.getContext('2d')!;
      pCtx.drawImage(sheetImg, sx, sy, cw, ch, 0, 0, 220, 220);
      rawTargetPreviews.set(exp.id, prevCanvas.toDataURL('image/jpeg', 0.86));
    }
  }

  // Build the active Pose A base canvas:
  // If baseExpressionId points to a sliced expression (default: exp_neutral / Nøytral-rolig)
  // and referenceImageUrl is the high-res portrait, composite the aligned neutral lower-face/mouth
  // cleanly onto the high-res frame so hair, hoodie, freckles, and green irises keep full 1024px sharpness
  // while the resting 0% expression is genuinely Nøytral / rolig!
  const baseTargetCanvas = pose.baseExpressionId
    ? alignedTargets.get(pose.baseExpressionId)
    : undefined;
  const baseExpDef = pose.targetExpressions.find((e) => e.id === pose.baseExpressionId);

  if (baseTargetCanvas && baseExpDef && baseExpDef.customImageUrl !== pose.referenceImageUrl) {
    const mouth = pose.rig.mouth;
    const cx = mouth.center.x * width;
    const cy = (mouth.center.y + 0.002) * height;
    const rx = mouth.radiusX * 1.38 * width;
    const ry = mouth.radiusY * 1.48 * height;
    const patchW = Math.ceil(rx * 2.2);
    const patchH = Math.ceil(ry * 2.2);
    const ox = cx - patchW * 0.5;
    const oy = cy - patchH * 0.5;

    const patch = createCanvas(patchW, patchH);
    const pCtx = patch.getContext('2d')!;
    pCtx.imageSmoothingEnabled = true;
    pCtx.imageSmoothingQuality = 'high';
    pCtx.drawImage(baseTargetCanvas, ox, oy, patchW, patchH, 0, 0, patchW, patchH);

    // Smooth elliptical feather into surrounding high-res freckles & chin
    pCtx.save();
    pCtx.globalCompositeOperation = 'destination-in';
    pCtx.translate(patchW * 0.5, patchH * 0.5);
    pCtx.scale(1, patchH / patchW);
    const grad = pCtx.createRadialGradient(0, 0, patchW * 0.28, 0, 0, patchW * 0.49);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.72, 'rgba(0,0,0,0.95)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    pCtx.fillStyle = grad;
    pCtx.fillRect(-patchW, -patchW, patchW * 2, patchW * 2);
    pCtx.restore();

    refCtx.drawImage(patch, ox, oy);
  }

  const irisStamps = {
    right: extractIrisStamp(referenceCanvas, pose.rig.rightEye),
    left: extractIrisStamp(referenceCanvas, pose.rig.leftEye),
  };

  // Sample eyelid crease skin directly per eye (Sofie Pose A preserves historical studio coordinates)
  const eyeSkinSamples = {
    right: sampleEyeCreaseSkin(referenceCanvas, pose.rig.rightEye, 0.523, 0.395),
    left: sampleEyeCreaseSkin(referenceCanvas, pose.rig.leftEye, 0.523, 0.395),
  };
  const isSofiePoseA = pose.id === 'pose_a_contact';
  const skinSample = isSofiePoseA
    ? sampleAverageColor(referenceCanvas, 0.523, 0.395, 5)
    : eyeSkinSamples.right;
  const creaseSample = isSofiePoseA
    ? sampleAverageColor(referenceCanvas, 0.440, 0.388, 3)
    : eyeSkinSamples.right;

  const eyeScleraSamples = {
    right: sampleEyeSclera(referenceCanvas, pose.rig.rightEye),
    left: sampleEyeSclera(referenceCanvas, pose.rig.leftEye),
  };

  return {
    sourceUrl: pose.referenceImageUrl,
    width,
    height,
    referenceCanvas,
    alignedTargets,
    rawTargetPreviews,
    irisStamps,
    skinSample,
    creaseSample,
    eyeSkinSamples,
    eyeScleraSamples,
  };
}

/**
 * Re-extracts iris stamps and sclera samples if the user moves irisCenter / irisRadius without reloading the whole sheet.
 */
export function refreshIrisStamps(
  assets: LoadedPoseAssets,
  pose: BasePose
): LoadedPoseAssets {
  return {
    ...assets,
    irisStamps: {
      right: extractIrisStamp(assets.referenceCanvas, pose.rig.rightEye),
      left: extractIrisStamp(assets.referenceCanvas, pose.rig.leftEye),
    },
    eyeScleraSamples: {
      right: sampleEyeSclera(assets.referenceCanvas, pose.rig.rightEye),
      left: sampleEyeSclera(assets.referenceCanvas, pose.rig.leftEye),
    },
  };
}
