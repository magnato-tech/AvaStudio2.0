import { BasePose, EyeRig, SheetRegistration } from '../types/studio';

export interface LoadedPoseAssets {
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

function extractIrisStamp(
  refCanvas: HTMLCanvasElement,
  eye: EyeRig
): HTMLCanvasElement {
  const size = Math.max(64, Math.round(eye.irisRadius * refCanvas.width * 2.5));
  const stamp = createCanvas(size, size);
  const ctx = stamp.getContext('2d')!;
  const half = size / 2;
  const srcR = eye.irisRadius * refCanvas.width;
  const srcCx = eye.irisCenter.x * refCanvas.width;
  const srcCy = eye.irisCenter.y * refCanvas.height;

  // Draw crisp circular clip of the actual original green iris & catchlights
  ctx.save();
  ctx.beginPath();
  ctx.arc(half, half, srcR * 1.06, 0, Math.PI * 2);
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

  // Softly feather only the outermost 8% ring so iris blends seamlessly onto sclera
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const grad = ctx.createRadialGradient(half, half, srcR * 0.90, half, half, srcR * 1.05);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  return stamp;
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

  // Sample forehead/eyelid skin color directly from reference image as fallback tint
  const skinSample = sampleAverageColor(referenceCanvas, 0.523, 0.395, 5);
  const creaseSample = sampleAverageColor(referenceCanvas, 0.440, 0.388, 3);

  return {
    width,
    height,
    referenceCanvas,
    alignedTargets,
    rawTargetPreviews,
    irisStamps,
    skinSample,
    creaseSample,
  };
}

/**
 * Re-extracts iris stamps if the user moves irisCenter / irisRadius without reloading the whole sheet.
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
  };
}
