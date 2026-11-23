import {
  BasePose,
  BlendshapeValues,
  CalibrationTargetKind,
  DebugOverlayOptions,
  EyeKeyformSet,
  EyeRig,
  EyeSelection,
  KeyformStage,
  MouthRig,
  Vec2,
} from '../types/studio';
import {
  checkTrianglesAtT,
  clamp,
  drawTexturedTriangle,
  evaluateKeyformPoint,
  evaluatePointMap,
  getPointAtStage,
  lerp,
  sampleCatmullRom,
} from './mathMesh';
import {
  checkElementTrianglesAtT,
  evaluateElementPointMap,
  getSortedKeyforms,
  isOpenVectorElement,
  sampleClosedCatmullRom,
} from './elementMesh';
import {
  computeElementStatesFromBlendshapes,
  renderSceneElements,
} from './elementRenderer';
import { getPoseNeutralBaseline } from './emotionEngine';
import { LoadedPoseAssets } from './sheetSlicer';

export interface RenderEditorOptions {
  /** 0..1 interpolation factor for active calibration target */
  t: number;
  calibrationKind: CalibrationTargetKind;
  activeEye: EyeSelection;
  editStage: KeyformStage;
  selectedPointId: string | null;
  hoveredPointId: string | null;
  debug: DebugOverlayOptions;
  /** Optional override to show exact target image without overlays */
  showRawTargetOnly?: boolean;
  /** Optional gaze preview offset in normalized [-1..1] */
  previewGaze?: Vec2;
  /** Universal Element Editor options */
  selectedElementId?: string | null;
  activeKeyformId?: string | null;
  drawingContour?: Vec2[];
  /** When true, the crisp vector SVG ElementEditor renders contours & handles instead of canvas 2D */
  suppressElementVectorOverlay?: boolean;
  /** When true (default), renders the saved universal base position across the editor */
  applyUniversalBasePose?: boolean;
}

function getRetargetGain(pose: BasePose, key: keyof BlendshapeValues): number {
  const cfg = pose.retargeting.find((r) => r.key === key);
  return cfg ? cfg.gain : 1;
}

function getRetargetBaseline(pose: BasePose, key: keyof BlendshapeValues): number {
  const cfg = pose.retargeting.find((r) => r.key === key);
  return cfg ? cfg.baseline : 0;
}

/**
 * Computes interpolated upperLid, crease, and lowerLid point arrays for one eye,
 * blending blink, heavyLid (squint), and wide eye cleanly.
 */
function computeEyeCurves(
  eye: EyeRig,
  blinkT: number,
  heavyT: number,
  wideT: number,
  forceKeyformKind?: 'blink' | 'heavyLid',
  forceT?: number
): {
  upperPts: Vec2[];
  creasePts: Vec2[];
  lowerPts: Vec2[];
  lidClosureAmount: number;
  activeSet: EyeKeyformSet;
  activeT: number;
  sourceTargetMode: 'blink' | 'heavyLid';
} {
  let activeSet: EyeKeyformSet;
  let activeT: number;
  let sourceTargetMode: 'blink' | 'heavyLid';

  if (forceKeyformKind !== undefined && forceT !== undefined) {
    activeSet = forceKeyformKind === 'heavyLid' ? eye.heavyLid : eye.blink;
    activeT = clamp(forceT, 0, 1);
    sourceTargetMode = forceKeyformKind;
  } else {
    // Allow eyeWide (e.g. Overrasket) to smoothly open the eye past a lowered resting base position
    const wideRelease = clamp(wideT * 1.15, 0, 1);
    const effectiveHeavy = clamp(heavyT * (1 - wideRelease), 0, 1);
    const effectiveBlink = clamp(blinkT * (1 - wideRelease * 0.85), 0, 1);

    // Combine blink & heavyLid smoothly: blink dominates when higher, heavyLid provides lower resting lid
    const useHeavy = effectiveHeavy > effectiveBlink * 1.05 && effectiveBlink < 0.35;
    activeSet = useHeavy ? eye.heavyLid : eye.blink;
    // When both are present, compute effective closure
    activeT = useHeavy
      ? clamp(effectiveHeavy, 0, 1)
      : clamp(Math.max(effectiveBlink, effectiveHeavy * 0.56), 0, 1);
    sourceTargetMode = useHeavy ? 'heavyLid' : 'blink';
  }

  const ptMap = evaluatePointMap(activeSet.points, activeT, activeSet.useMidKeyform);
  const startMap = evaluatePointMap(activeSet.points, 0, false);

  const upperPts = activeSet.upperLidIds.map((id, idx, arr) => {
    const p = ptMap.get(id) ?? { x: 0.5, y: 0.5 };
    // Apply subtle eyeWide upward lift on interior upper lid points when open
    if (wideT > 0.01 && activeT < 0.45 && idx > 0 && idx < arr.length - 1) {
      const archFactor = Math.sin((idx / (arr.length - 1)) * Math.PI);
      const lift = wideT * (1 - activeT * 2.1) * 0.0082 * archFactor;
      return { x: p.x, y: p.y - lift };
    }
    return { ...p };
  });

  const creasePts = activeSet.creaseIds.map((id) => {
    const p = ptMap.get(id) ?? { x: 0.5, y: 0.4 };
    return { ...p };
  });

  const lowerPts = activeSet.lowerLidIds.map((id) => {
    const p = ptMap.get(id) ?? { x: 0.5, y: 0.47 };
    // Slight lower lid squint rise when heavy/smiling
    if (!forceKeyformKind && heavyT > 0.1 && wideT < 0.25) {
      return { x: p.x, y: p.y - heavyT * (1 - wideT * 3) * 0.003 };
    }
    return { ...p };
  });

  // Measure actual geometric closure (including manual lowering of Start 0% vertices below the raw open arch)
  const rawOpenArchY = eye.side === 'right' ? 0.405 : 0.404;
  const startTop = startMap.get(activeSet.upperLidIds[Math.floor(activeSet.upperLidIds.length / 2)]);
  const curTop = upperPts[Math.floor(upperPts.length / 2)];
  const botMid = lowerPts[Math.floor(lowerPts.length / 2)];
  const openSpan = startTop && botMid ? Math.max(0.01, botMid.y - startTop.y) : 0.05;
  const rawOpenSpan = botMid ? Math.max(0.01, botMid.y - rawOpenArchY) : 0.065;
  const curDrop = startTop && curTop ? Math.max(0, curTop.y - startTop.y) : 0;
  const manualStartDrop = curTop ? Math.max(0, curTop.y - rawOpenArchY - 0.0015) : 0;
  const lidClosureAmount = clamp(
    Math.max(curDrop / openSpan, manualStartDrop / rawOpenSpan),
    0,
    1
  );

  return {
    upperPts,
    creasePts,
    lowerPts,
    lidClosureAmount,
    activeSet,
    activeT: Math.max(activeT, clamp(manualStartDrop / rawOpenSpan, 0, 1)),
    sourceTargetMode,
  };
}

function tracePolyline(ctx: CanvasRenderingContext2D, pts: Vec2[], w: number, h: number, move = true) {
  if (pts.length === 0) return;
  if (move) ctx.moveTo(pts[0].x * w, pts[0].y * h);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x * w, pts[i].y * h);
  }
}

/**
 * Renders one eye with strict anatomical layering:
 * 1) Active eye aperture clip -> clean sclera + independent gaze-shifted iris stamp (never stretches with lid!)
 * 2) Soft contact shadow below active upper lid curve
 * 3) Upper eyelid ArtMesh warp using real disocclusion texture from aligned target image (no double lashes!)
 * 4) One single crisp, anatomically tapered upper eyelash rim along U(t)
 */
function renderEyeLayer(
  ctx: CanvasRenderingContext2D,
  pose: BasePose,
  assets: LoadedPoseAssets,
  eye: EyeRig,
  blinkT: number,
  heavyT: number,
  wideT: number,
  gazeX: number, // Normalized [-1..1] (+viewer right, -viewer left)
  gazeY: number, // Normalized [-1..1] (+down, -up)
  forceKeyformKind?: 'blink' | 'heavyLid',
  forceT?: number
): void {
  const w = assets.width;
  const h = assets.height;

  const {
    upperPts,
    creasePts,
    lowerPts,
    lidClosureAmount,
    activeSet,
    activeT,
    sourceTargetMode,
  } = computeEyeCurves(eye, blinkT, heavyT, wideT, forceKeyformKind, forceT);

  const hasGaze = Math.abs(gazeX) > 0.005 || Math.abs(gazeY) > 0.005;
  const hasLidMove = activeT > 0.004 || wideT > 0.005;

  // PRD Requirement #1: At 0% with neutral gaze, leave original Pose A pixels completely untouched!
  if (!hasGaze && !hasLidMove) {
    return;
  }

  const upperSpline = sampleCatmullRom(upperPts, 10);
  const fullLowerCtrl = [upperPts[0], ...lowerPts, upperPts[upperPts.length - 1]];
  const lowerSpline = sampleCatmullRom(fullLowerCtrl, 10);
  const creaseSpline = sampleCatmullRom(creasePts, 8);

  // Build eye aperture polygon (upper spline left->right, then lower spline right->left)
  const aperturePath = () => {
    ctx.beginPath();
    tracePolyline(ctx, upperSpline, w, h, true);
    for (let i = lowerSpline.length - 1; i >= 0; i--) {
      ctx.lineTo(lowerSpline[i].x * w, lowerSpline[i].y * h);
    }
    ctx.closePath();
  };

  // --- LAYER 1: Sclera & Independent Iris Under Eyelid Mask ---
  if (lidClosureAmount < 0.96 && (hasGaze || wideT > 0.02)) {
    ctx.save();
    aperturePath();
    ctx.clip();

    // Soft natural sclera gradient matching Ava's warm studio lighting
    const minX = upperPts[0].x * w;
    const maxX = upperPts[upperPts.length - 1].x * w;
    const minY = Math.min(...upperPts.map((p) => p.y)) * h;
    const maxY = Math.max(...lowerPts.map((p) => p.y)) * h;
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;

    const scleraGrad = ctx.createRadialGradient(
      midX,
      midY + (maxY - minY) * 0.08,
      (maxX - minX) * 0.12,
      midX,
      midY,
      (maxX - minX) * 0.65
    );
    scleraGrad.addColorStop(0, '#FCFBF9');
    scleraGrad.addColorStop(0.7, '#EFE9E5');
    scleraGrad.addColorStop(1, '#D4C3BC');
    ctx.fillStyle = scleraGrad;
    ctx.fillRect(minX - 6, minY - 6, maxX - minX + 12, maxY - minY + 12);

    // Draw the extracted crisp original iris stamp shifted by gaze (100% rigid, never distorted by lid!)
    const stamp = eye.side === 'right' ? assets.irisStamps.right : assets.irisStamps.left;
    const gxPx = clamp(gazeX, -1, 1) * eye.maxGazeX * w;
    const gyPx = clamp(gazeY, -1, 1) * eye.maxGazeY * h;
    const cx = eye.irisCenter.x * w + gxPx;
    const cy = eye.irisCenter.y * h + gyPx;
    ctx.drawImage(stamp, cx - stamp.width / 2, cy - stamp.height / 2);

    ctx.restore();
  }

  // --- LAYER 2: Upper Eyelid Contact Shadow onto Eyeball (inside aperture) ---
  if (lidClosureAmount > 0.02 && lidClosureAmount < 0.96) {
    ctx.save();
    aperturePath();
    ctx.clip();
    ctx.beginPath();
    tracePolyline(ctx, upperSpline, w, h, true);
    ctx.lineWidth = Math.max(6, w * 0.011);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(38, 18, 12, ${0.26 * Math.min(1, lidClosureAmount * 1.4)})`;
    ctx.shadowColor = 'rgba(28, 12, 8, 0.35)';
    ctx.shadowBlur = w * 0.008;
    ctx.shadowOffsetY = w * 0.003;
    ctx.stroke();
    ctx.restore();
  }

  // --- LAYER 3: Upper Eyelid Skin via Disocclusion Texture & Piecewise Affine ArtMesh ---
  if (activeT > 0.005) {
    // Select real disocclusion texture from aligned 3x3 target sheet
    const targetId =
      sourceTargetMode === 'heavyLid' ? pose.heavyLidTargetId : pose.disocclusionTargetId;
    const disocclusionTex =
      assets.alignedTargets.get(targetId) ??
      assets.alignedTargets.get(pose.disocclusionTargetId) ??
      null;

    // Build clip strictly ABOVE the active upper lash spline U(t) and below an expanded upper socket ceiling
    const lidRegionClip = () => {
      ctx.beginPath();
      // Slightly lift upper socket ceiling so original open lashes at U(0) are 100% covered
      for (let i = 0; i < creaseSpline.length; i++) {
        const px = creaseSpline[i].x * w;
        const py = (creaseSpline[i].y - 0.004) * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      // Go down right corner to upperSpline end, then follow upperSpline back to start
      for (let i = upperSpline.length - 1; i >= 0; i--) {
        ctx.lineTo(upperSpline[i].x * w, (upperSpline[i].y + 0.0012) * h);
      }
      ctx.closePath();
    };

    ctx.save();
    lidRegionClip();
    ctx.clip();

    // Soft base fill using sampled natural eyelid tone (prevents any sub-pixel transparency gap)
    const skinAlpha = clamp(activeT * 3.8, 0, 1);
    ctx.globalAlpha = skinAlpha;
    ctx.fillStyle = assets.skinSample;
    ctx.fill();

    if (disocclusionTex) {
      // Sample the clean eyelid skin from the target image (using target coordinates of the ArtMesh triangles,
      // inset slightly above the target lash line so the target's dark lashes NEVER double up on the skin!)
      const targetPtMap = new Map(activeSet.points.map((p) => [p.id, p.target]));
      const curPtMap = evaluatePointMap(activeSet.points, activeT, activeSet.useMidKeyform);
      const upperSet = new Set(activeSet.upperLidIds);
      const lashInsetY = sourceTargetMode === 'heavyLid' ? 0.009 : 0.011;

      // Full-opacity clean skin warp once lid moves > 15% so open eye underneath is completely hidden
      ctx.globalAlpha = clamp(activeT * 4.5, 0, 1);

      for (const tri of activeSet.triangles) {
        const sA = targetPtMap.get(tri.a);
        const sB = targetPtMap.get(tri.b);
        const sC = targetPtMap.get(tri.c);
        const dA = curPtMap.get(tri.a);
        const dB = curPtMap.get(tri.b);
        const dC = curPtMap.get(tri.c);
        if (!sA || !sB || !sC || !dA || !dB || !dC) continue;

        const uvY = (id: string, v: Vec2) =>
          (upperSet.has(id) ? Math.max(0.36, v.y - lashInsetY) : v.y) * h;

        drawTexturedTriangle(
          ctx,
          disocclusionTex,
          sA.x * w,
          uvY(tri.a, sA),
          sB.x * w,
          uvY(tri.b, sB),
          sC.x * w,
          uvY(tri.c, sC),
          dA.x * w,
          dA.y * h,
          dB.x * w,
          dB.y * h,
          dC.x * w,
          dC.y * h,
          1.1
        );
      }

      // Subtle painted eyelid crease contour line (natural fold above closed/heavy lid)
      if (lidClosureAmount > 0.25) {
        ctx.beginPath();
        for (let i = 1; i < creaseSpline.length - 1; i++) {
          const u = i / (creaseSpline.length - 1);
          const cp = creaseSpline[i];
          const up = upperSpline[Math.min(upperSpline.length - 1, Math.round(u * (upperSpline.length - 1)))];
          const fx = lerp(cp.x, up.x, 0.36) * w;
          const fy = lerp(cp.y, up.y, 0.36) * h;
          if (i === 1) ctx.moveTo(fx, fy);
          else ctx.lineTo(fx, fy);
        }
        ctx.strokeStyle = `rgba(148, 86, 60, ${0.28 * lidClosureAmount})`;
        ctx.lineWidth = Math.max(1.2, w * 0.0018);
        ctx.lineCap = 'round';
        ctx.stroke();
      }
    }

    ctx.restore();

    // Soft feather along the upper socket ceiling so the disocclusion eyelid blends seamlessly into brow skin
    ctx.save();
    ctx.beginPath();
    tracePolyline(ctx, creaseSpline, w, h, true);
    ctx.strokeStyle = assets.skinSample;
    ctx.globalAlpha = 0.22 * clamp(activeT * 2.5, 0, 1);
    ctx.lineWidth = Math.max(4, w * 0.008);
    ctx.lineCap = 'round';
    ctx.filter = `blur(${Math.max(2, Math.round(w * 0.004))}px)`;
    ctx.stroke();
    ctx.restore();
  }

  // --- LAYER 4: Continuous Sculpted Upper Eyelash System Along U(t) (0% -> 100% Blink) ---
  if (activeT > 0.004 || wideT > 0.008) {
    // Immediate high-contrast handoff so lashes NEVER dip or vanish at 5%–25% blink
    const lashOpacity = clamp(0.45 + activeT * 6.5 + wideT * 2.5, 0, 1);
    const isViewerLeft = eye.side === 'right';
    const dirX = isViewerLeft ? -1 : 1;
    const n = upperSpline.length;

    // Slight mid-blink & closed reinforcement so lash silhouette stays bold crossing the iris
    const closureBoost =
      1 + 0.16 * Math.sin(lidClosureAmount * Math.PI) + 0.08 * lidClosureAmount;
    const baseThickness = Math.max(eye.lashThickness, 0.0032) * w * 1.28 * closureBoost;

    ctx.save();
    ctx.globalAlpha = lashOpacity;

    // 4A. Normal-extruded tapered upper lash root band (follows exact tangent normals of U(t))
    const topEdge: Vec2[] = [];
    const botEdge: Vec2[] = [];

    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const outerBias = isViewerLeft ? 1 - u : u;
      const taper = Math.sin(u * Math.PI);
      const thick =
        baseThickness *
        (0.32 + 0.92 * Math.pow(taper, 0.58) * (0.82 + 0.42 * outerBias));

      const prev = upperSpline[Math.max(0, i - 1)];
      const next = upperSpline[Math.min(n - 1, i + 1)];
      let tx = (next.x - prev.x) * w;
      let ty = (next.y - prev.y) * h;
      const tLen = Math.hypot(tx, ty) || 1;
      tx /= tLen;
      ty /= tLen;

      // Outward/upward normal in screen space (upperSpline always runs left -> right, so (ty, -tx) points UP)
      const nx = ty;
      const ny = -tx;

      const px = upperSpline[i].x * w;
      const py = upperSpline[i].y * h;
      topEdge.push({ x: px + nx * thick * 0.62, y: py + ny * thick * 0.62 });
      botEdge.push({ x: px - nx * thick * 0.38, y: py - ny * thick * 0.38 });
    }

    ctx.save();
    ctx.shadowColor = 'rgba(16, 7, 5, 0.44)';
    ctx.shadowBlur = Math.max(1.5, baseThickness * 0.42);
    ctx.shadowOffsetY = baseThickness * 0.16;

    ctx.beginPath();
    ctx.moveTo(topEdge[0].x, topEdge[0].y);
    for (let i = 1; i < n; i++) ctx.lineTo(topEdge[i].x, topEdge[i].y);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(botEdge[i].x, botEdge[i].y);
    ctx.closePath();
    ctx.fillStyle = '#130A08';
    ctx.fill();
    ctx.restore();

    // 4B. Sculpted filled tapered lash tufts anchored directly to U(t) (zero detachment at any t)
    // Helper draws a pointed organic curved lash shape (wide root -> sharp curved tip)
    const drawTaperedLashTuft = (
      sx: number,
      sy: number,
      halfRootW: number,
      angleRad: number,
      lengthPx: number,
      curlDir: number
    ) => {
      const vx = Math.cos(angleRad) * dirX;
      const vy = Math.sin(angleRad);
      // Perpendicular to lash axis
      const px = -vy;
      const py = vx;

      const tipX = sx + vx * lengthPx;
      const tipY = sy + vy * lengthPx;

      // Slight graceful upward curl when open, sweeping gently downward when closed
      const curlMag = lengthPx * 0.24 * curlDir;
      const ctrlMidX = lerp(sx, tipX, 0.52) + px * curlMag * dirX;
      const ctrlMidY = lerp(sy, tipY, 0.52) + py * curlMag * dirX;

      const r1x = sx + px * halfRootW;
      const r1y = sy + py * halfRootW;
      const r2x = sx - px * halfRootW;
      const r2y = sy - py * halfRootW;

      ctx.beginPath();
      ctx.moveTo(r1x, r1y);
      ctx.quadraticCurveTo(
        ctrlMidX + px * halfRootW * 0.38,
        ctrlMidY + py * halfRootW * 0.38,
        tipX,
        tipY
      );
      ctx.quadraticCurveTo(
        ctrlMidX - px * halfRootW * 0.38,
        ctrlMidY - py * halfRootW * 0.38,
        r2x,
        r2y
      );
      ctx.closePath();
      ctx.fill();
    };

    // 7 distinct sculpted tufts from outer corner across upper crown (matching Ava's illustrated lashes)
    const lashSpecs: Array<{
      uFromOuter: number;
      lenScale: number;
      rootScale: number;
      openAngle: number;
      closedAngle: number;
    }> = [
      { uFromOuter: 0.035, lenScale: 1.95, rootScale: 0.34, openAngle: -0.34, closedAngle: 0.34 },
      { uFromOuter: 0.095, lenScale: 2.40, rootScale: 0.38, openAngle: -0.54, closedAngle: 0.44 },
      { uFromOuter: 0.165, lenScale: 2.55, rootScale: 0.38, openAngle: -0.74, closedAngle: 0.55 },
      { uFromOuter: 0.245, lenScale: 2.25, rootScale: 0.33, openAngle: -0.92, closedAngle: 0.68 },
      { uFromOuter: 0.340, lenScale: 1.80, rootScale: 0.28, openAngle: -1.08, closedAngle: 0.80 },
      { uFromOuter: 0.450, lenScale: 1.38, rootScale: 0.23, openAngle: -1.20, closedAngle: 0.92 },
      { uFromOuter: 0.575, lenScale: 1.02, rootScale: 0.19, openAngle: -1.28, closedAngle: 1.02 },
    ];

    // Smooth S-curve pivot & mild 3D foreshortening (keeps >= 86% length even at 50% mid-blink!)
    const easedClosure = 0.5 - 0.5 * Math.cos(lidClosureAmount * Math.PI);
    const foreshorten = 1 - 0.14 * Math.sin(lidClosureAmount * Math.PI);
    const curlSign = lerp(1.0, -0.55, easedClosure);

    ctx.fillStyle = '#130A08';
    for (const spec of lashSpecs) {
      const u = isViewerLeft ? spec.uFromOuter : 1 - spec.uFromOuter;
      const exactIdx = clamp(u * (n - 1), 1, n - 2);
      const i0 = Math.floor(exactIdx);
      const frac = exactIdx - i0;
      const pA = upperSpline[i0];
      const pB = upperSpline[Math.min(n - 1, i0 + 1)];
      const sx = lerp(pA.x, pB.x, frac) * w;
      const sy = lerp(pA.y, pB.y, frac) * h;

      const angle = lerp(spec.openAngle, spec.closedAngle, easedClosure);
      const lengthPx = baseThickness * spec.lenScale * foreshorten;
      const halfRootW = Math.max(1.0, baseThickness * spec.rootScale);

      drawTaperedLashTuft(sx, sy, halfRootW, angle, lengthPx, curlSign);
    }

    // 4C. Crisp velvety contact seam reinforcement when approaching closed eye (t > 60%)
    if (lidClosureAmount > 0.6) {
      const seamAlpha = clamp((lidClosureAmount - 0.6) / 0.4, 0, 1) * 0.72;
      ctx.beginPath();
      tracePolyline(ctx, upperSpline, w, h, true);
      ctx.strokeStyle = `rgba(14, 7, 5, ${seamAlpha})`;
      ctx.lineWidth = Math.max(1.8, baseThickness * 0.34);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    ctx.restore();
  }
}

/**
 * Renders mouth & subtle cheek transitions from the active Pose A base (default: Nøytral / rolig at 0%)
 * outward toward Mildt smil, Åpen og glad (full high-res target), Undring, and Kjedsomhet / skuffet.
 */
function renderMouthLayer(
  ctx: CanvasRenderingContext2D,
  pose: BasePose,
  assets: LoadedPoseAssets,
  mouth: MouthRig,
  values: BlendshapeValues,
  overrideT?: number,
  overrideTargetId?: string
): void {
  const w = assets.width;
  const h = assets.height;

  const smileBase = getRetargetBaseline(pose, 'mouthSmileLeft');
  const smileAvg = ((values.mouthSmileLeft ?? 0) + (values.mouthSmileRight ?? 0)) * 0.5;
  const frownAvg = ((values.mouthFrownLeft ?? 0) + (values.mouthFrownRight ?? 0)) * 0.5;
  const jawOpen = values.jawOpen ?? 0;

  let mildSmileW = 0;
  let happyOpenW = 0;
  let neutralW = 0;
  let boredW = 0;
  let wonderW = 0;
  let customTargetW = 0;

  if (overrideT !== undefined) {
    customTargetW = clamp(overrideT, 0, 1);
  } else {
    const isNeutralBase = smileBase < 0.25;
    if (isNeutralBase) {
      // Base image is Nøytral / rolig (0.0):
      // 0 -> 0.45 smile blends into Mildt smil; 0.45 -> 1.0 smile (or smile + jawOpen) blends into Åpen og glad!
      const s = clamp((smileAvg - smileBase) / Math.max(0.2, 1 - smileBase), 0, 1);
      if (s > 0.01) {
        if (s <= 0.45 && jawOpen < 0.12) {
          mildSmileW = s / 0.45;
        } else {
          const openFactor = clamp(Math.max((s - 0.45) / 0.55, jawOpen * 1.4), 0, 1);
          mildSmileW = (1 - openFactor) * Math.min(1, s / 0.45);
          happyOpenW = openFactor;
        }
      }
      if (frownAvg > 0.02) {
        boredW = clamp(frownAvg * 1.1, 0, 1);
      }
      if (jawOpen > 0.08 && s < 0.35 && frownAvg < 0.25) {
        wonderW = clamp(jawOpen * 1.25, 0, 1);
      }
    } else {
      // Fallback if user switched baseExpressionId back to a smiling original
      const smileDrop = clamp((smileBase - smileAvg) / Math.max(0.15, smileBase), 0, 1);
      if (frownAvg > 0.04) {
        boredW = clamp(frownAvg * 1.15, 0, 1);
        neutralW = clamp(smileDrop * (1 - boredW), 0, 1);
      } else if (smileDrop > 0.02) {
        if (smileDrop < 0.5) mildSmileW = smileDrop * 2;
        else {
          mildSmileW = (1 - smileDrop) * 2;
          neutralW = (smileDrop - 0.5) * 2;
        }
      }
    }
  }

  const totalBlend = clamp(
    mildSmileW + happyOpenW + neutralW + boredW + wonderW + customTargetW,
    0,
    1
  );

  // Procedural ArtMesh mouth warp fallback when the pose has no 3x3 target expression sheet (e.g. Pose B, C, D, E)
  if (assets.alignedTargets.size === 0 && mouth.points.length >= 9 && mouth.triangles.length > 0) {
    const pressAvg = ((values.mouthPressLeft ?? 0) + (values.mouthPressRight ?? 0)) * 0.5;
    const deformAmt = Math.max(
      Math.abs(smileAvg - smileBase),
      frownAvg,
      jawOpen,
      pressAvg,
      overrideT ?? 0
    );
    if (deformAmt <= 0.015) return;

    const effSmile = overrideT !== undefined ? overrideT : clamp(smileAvg - frownAvg * 0.85, -1, 1);
    const effJaw = overrideT !== undefined ? overrideT * 0.35 : jawOpen;
    const rx = mouth.radiusX;
    const ry = mouth.radiusY;

    const srcMap = new Map<string, Vec2>();
    const dstMap = new Map<string, Vec2>();
    for (const pt of mouth.points) {
      srcMap.set(pt.id, pt.start);
      let dx = 0;
      let dy = 0;
      if (pt.id === 'm_cl') {
        dx = -rx * 0.16 * effSmile;
        dy = -ry * 0.52 * effSmile;
      } else if (pt.id === 'm_cr') {
        dx = rx * 0.16 * effSmile;
        dy = -ry * 0.52 * effSmile;
      } else if (pt.id === 'm_tc') {
        dy = -ry * 0.12 * effJaw + ry * 0.14 * pressAvg;
      } else if (pt.id === 'm_bc') {
        dy = ry * 0.72 * effJaw - ry * 0.18 * pressAvg + ry * 0.16 * Math.max(0, effSmile);
      } else if (pt.id === 'm_bl' || pt.id === 'm_br') {
        dy = ry * 0.45 * effJaw - ry * 0.12 * pressAvg;
      }
      dstMap.set(pt.id, { x: pt.start.x + dx, y: pt.start.y + dy });
    }

    // Subtle dark interior oral shadow when jaw opens
    if (effJaw > 0.08) {
      const mCx = mouth.center.x * w;
      const mCy = (mouth.center.y + ry * 0.2 * effJaw) * h;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(mCx, mCy, rx * 0.62 * w, ry * (0.22 + 0.58 * effJaw) * h, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(54, 18, 22, ${clamp(effJaw * 0.78, 0, 0.78).toFixed(3)})`;
      ctx.fill();
      ctx.restore();
    }

    for (const tri of mouth.triangles) {
      const sA = srcMap.get(tri.a);
      const sB = srcMap.get(tri.b);
      const sC = srcMap.get(tri.c);
      const dA = dstMap.get(tri.a);
      const dB = dstMap.get(tri.b);
      const dC = dstMap.get(tri.c);
      if (!sA || !sB || !sC || !dA || !dB || !dC) continue;
      drawTexturedTriangle(
        ctx,
        assets.referenceCanvas,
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
        dC.y * h
      );
    }
    return;
  }

  if (totalBlend <= 0.008) return;

  const cx = mouth.center.x * w;
  const cy = (mouth.center.y + 0.002) * h;
  const rx = mouth.radiusX * 1.28 * w;
  const ry = mouth.radiusY * 1.38 * h;

  const patchW = Math.ceil(rx * 2.3);
  const patchH = Math.ceil(ry * 2.4);
  const patch = document.createElement('canvas');
  patch.width = patchW;
  patch.height = patchH;
  const pCtx = patch.getContext('2d')!;
  const ox = cx - patchW * 0.5;
  const oy = cy - patchH * 0.5;

  const drawMouthTex = (targetId: string, alpha: number) => {
    if (alpha <= 0.008) return;
    const tex = assets.alignedTargets.get(targetId);
    if (!tex) return;
    pCtx.save();
    pCtx.globalAlpha = clamp(alpha, 0, 1);
    pCtx.drawImage(tex, ox, oy, patchW, patchH, 0, 0, patchW, patchH);
    pCtx.restore();
  };

  // Start with active base mouth underneath
  pCtx.drawImage(assets.referenceCanvas, ox, oy, patchW, patchH, 0, 0, patchW, patchH);

  if (overrideT !== undefined && overrideTargetId) {
    drawMouthTex(overrideTargetId, customTargetW);
  } else {
    drawMouthTex(pose.mildSmileMouthTargetId, mildSmileW);
    drawMouthTex(pose.happyMouthTargetId ?? 'exp_happy', happyOpenW);
    drawMouthTex(pose.neutralMouthTargetId, neutralW);
    drawMouthTex(pose.wonderMouthTargetId ?? 'exp_wonder', wonderW);
    drawMouthTex(pose.boredMouthTargetId, boredW);
  }

  // Soft elliptical alpha mask so freckles and chin contour blend seamlessly
  pCtx.save();
  pCtx.globalCompositeOperation = 'destination-in';
  pCtx.translate(patchW * 0.5, patchH * 0.5);
  pCtx.scale(1, patchH / patchW);
  const grad = pCtx.createRadialGradient(0, 0, patchW * 0.25, 0, 0, patchW * 0.48);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.68, 'rgba(0,0,0,0.92)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  pCtx.fillStyle = grad;
  pCtx.fillRect(-patchW, -patchW, patchW * 2, patchW * 2);
  pCtx.restore();

  ctx.save();
  ctx.drawImage(patch, ox, oy);
  ctx.restore();
}

/**
 * Main Ava Engine frame renderer for Micromimicry / Live Player (100% local, zero AI calls).
 */
export function renderAvaFrame(
  ctx: CanvasRenderingContext2D,
  pose: BasePose,
  assets: LoadedPoseAssets,
  values: BlendshapeValues
): void {
  const w = assets.width;
  const h = assets.height;

  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const posture = pose.posture;
  const hasPosture =
    posture !== undefined &&
    (Math.abs(posture.headTiltDeg) > 0.05 ||
      Math.abs(posture.headOffsetX) > 0.0005 ||
      Math.abs(posture.headOffsetY) > 0.0005);

  ctx.save();
  if (hasPosture && posture) {
    // Draw un-transformed base first as soft backdrop so slight rotation never exposes transparent corners
    ctx.drawImage(assets.referenceCanvas, 0, 0, w, h);
    const pivotX = pose.symmetryAxisX * w;
    const pivotY = 0.56 * h;
    ctx.translate(pivotX + posture.headOffsetX * w, pivotY + posture.headOffsetY * h);
    ctx.rotate((posture.headTiltDeg * Math.PI) / 180);
    ctx.translate(-pivotX, -pivotY);
  }

  // 1. Base high-res portrait (hair, curls, ears, neck, hoodie stay 100% crisp)
  ctx.drawImage(assets.referenceCanvas, 0, 0, w, h);

  // 2. Retargeted eye parameters
  // Note: MediaPipe anatomical LEFT eye = viewer-RIGHT eye (pose.rig.leftEye)
  //       MediaPipe anatomical RIGHT eye = viewer-LEFT eye (pose.rig.rightEye)
  const blinkL = clamp(values.eyeBlinkLeft * getRetargetGain(pose, 'eyeBlinkLeft'), 0, 1);
  const blinkR = clamp(values.eyeBlinkRight * getRetargetGain(pose, 'eyeBlinkRight'), 0, 1);
  const squintL = clamp(values.eyeSquintLeft * getRetargetGain(pose, 'eyeSquintLeft'), 0, 1);
  const squintR = clamp(values.eyeSquintRight * getRetargetGain(pose, 'eyeSquintRight'), 0, 1);
  const wideL = clamp(values.eyeWideLeft * getRetargetGain(pose, 'eyeWideLeft'), 0, 1);
  const wideR = clamp(values.eyeWideRight * getRetargetGain(pose, 'eyeWideRight'), 0, 1);

  // Gaze (+viewer right, +down)
  const gazeXL = clamp(values.eyeLookOutLeft - values.eyeLookInLeft, -1, 1);
  const gazeYL = clamp(values.eyeLookDownLeft - values.eyeLookUpLeft, -1, 1);
  const gazeXR = clamp(values.eyeLookInRight - values.eyeLookOutRight, -1, 1);
  const gazeYR = clamp(values.eyeLookDownRight - values.eyeLookUpRight, -1, 1);

  renderEyeLayer(ctx, pose, assets, pose.rig.rightEye, blinkR, squintR, wideR, gazeXR, gazeYR);
  renderEyeLayer(ctx, pose, assets, pose.rig.leftEye, blinkL, squintL, wideL, gazeXL, gazeYL);

  // 3. Universal Z-ordered SceneElements (with parent-child bindings for eyelashes, iris catchlights, hair, etc.)
  if (pose.rig.elements && pose.rig.elements.length > 0) {
    const retargetedValues: BlendshapeValues = {
      ...values,
      browDownLeft: (values.browDownLeft ?? 0) * getRetargetGain(pose, 'browDownLeft'),
      browDownRight: (values.browDownRight ?? 0) * getRetargetGain(pose, 'browDownRight'),
      browInnerUp: (values.browInnerUp ?? 0) * getRetargetGain(pose, 'browInnerUp'),
      browOuterUpLeft: (values.browOuterUpLeft ?? 0) * getRetargetGain(pose, 'browOuterUpLeft'),
      browOuterUpRight: (values.browOuterUpRight ?? 0) * getRetargetGain(pose, 'browOuterUpRight'),
    };
    const { tMap, extraOffsets } = computeElementStatesFromBlendshapes(
      pose.rig.elements,
      retargetedValues
    );

    // Apply parentBinding (e.g. eyelashes locked to eyelid, catchlights locked to iris, or child element following parent)
    for (const el of pose.rig.elements) {
      const binding = el.parentBinding;
      if (!binding || binding.target === 'none' || !binding.followPosition) continue;
      if (binding.target === 'eyelidRight') {
        tMap.set(el.id, Math.max(blinkR, squintR * 0.56));
      } else if (binding.target === 'eyelidLeft') {
        tMap.set(el.id, Math.max(blinkL, squintL * 0.56));
      } else if (binding.target === 'irisRight') {
        const prevFn = extraOffsets.get(el.id);
        const dx = gazeXR * pose.rig.rightEye.maxGazeX;
        const dy = gazeYR * pose.rig.rightEye.maxGazeY;
        extraOffsets.set(el.id, (ptId, pt, elem) => {
          const baseOff = prevFn ? prevFn(ptId, pt, elem) : { x: 0, y: 0 };
          return { x: baseOff.x + dx, y: baseOff.y + dy };
        });
      } else if (binding.target === 'irisLeft') {
        const prevFn = extraOffsets.get(el.id);
        const dx = gazeXL * pose.rig.leftEye.maxGazeX;
        const dy = gazeYL * pose.rig.leftEye.maxGazeY;
        extraOffsets.set(el.id, (ptId, pt, elem) => {
          const baseOff = prevFn ? prevFn(ptId, pt, elem) : { x: 0, y: 0 };
          return { x: baseOff.x + dx, y: baseOff.y + dy };
        });
      } else if (binding.target === 'element' && binding.parentElementId) {
        const parentFn = extraOffsets.get(binding.parentElementId);
        if (parentFn) {
          const prevFn = extraOffsets.get(el.id);
          extraOffsets.set(el.id, (ptId, pt, elem) => {
            const baseOff = prevFn ? prevFn(ptId, pt, elem) : { x: 0, y: 0 };
            const pOff = parentFn(ptId, pt, elem);
            return { x: baseOff.x + pOff.x, y: baseOff.y + pOff.y };
          });
        }
      }
    }

    renderSceneElements(ctx, pose, assets, tMap, extraOffsets);
  }

  // 4. Mouth & cheeks (respecting active pose baseline)
  renderMouthLayer(ctx, pose, assets, pose.rig.mouth, values);
  ctx.restore();
}

/**
 * Renders the ArtMesh Editor view at interpolation `t` with optional onion-skin target,
 * wireframe, inverted triangle alerts, mask outlines, protected zones, and editable control points.
 */
export function renderArtMeshEditorFrame(
  ctx: CanvasRenderingContext2D,
  pose: BasePose,
  assets: LoadedPoseAssets,
  opts: RenderEditorOptions
): void {
  const w = assets.width;
  const h = assets.height;
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Raw target preview mode (used in 4-panel inspector for "Godkjent mål 100 %")
  if (opts.showRawTargetOnly) {
    const targetImg =
      assets.alignedTargets.get(opts.debug.onionSkinTargetId) ?? assets.referenceCanvas;
    ctx.drawImage(targetImg, 0, 0, w, h);
    return;
  }

  // 1. Render base Pose A + active interpolated ArtMesh result (respecting universal base position)
  ctx.drawImage(assets.referenceCanvas, 0, 0, w, h);

  const useBase = opts.applyUniversalBasePose !== false;
  const base = getPoseNeutralBaseline(pose);

  const baseBlinkL = useBase ? clamp((base.eyeBlinkLeft ?? 0) * getRetargetGain(pose, 'eyeBlinkLeft'), 0, 1) : 0;
  const baseBlinkR = useBase ? clamp((base.eyeBlinkRight ?? 0) * getRetargetGain(pose, 'eyeBlinkRight'), 0, 1) : 0;
  const baseSquintL = useBase ? clamp((base.eyeSquintLeft ?? 0) * getRetargetGain(pose, 'eyeSquintLeft'), 0, 1) : 0;
  const baseSquintR = useBase ? clamp((base.eyeSquintRight ?? 0) * getRetargetGain(pose, 'eyeSquintRight'), 0, 1) : 0;
  const baseWideL = useBase ? clamp((base.eyeWideLeft ?? 0) * getRetargetGain(pose, 'eyeWideLeft'), 0, 1) : 0;
  const baseWideR = useBase ? clamp((base.eyeWideRight ?? 0) * getRetargetGain(pose, 'eyeWideRight'), 0, 1) : 0;
  const baseGazeXL = useBase ? clamp((base.eyeLookOutLeft ?? 0) - (base.eyeLookInLeft ?? 0), -1, 1) : 0;
  const baseGazeYL = useBase ? clamp((base.eyeLookDownLeft ?? 0) - (base.eyeLookUpLeft ?? 0), -1, 1) : 0;
  const baseGazeXR = useBase ? clamp((base.eyeLookInRight ?? 0) - (base.eyeLookOutRight ?? 0), -1, 1) : 0;
  const baseGazeYR = useBase ? clamp((base.eyeLookDownRight ?? 0) - (base.eyeLookUpRight ?? 0), -1, 1) : 0;

  const hasPreviewGaze =
    opts.previewGaze !== undefined &&
    (Math.abs(opts.previewGaze.x) > 0.001 || Math.abs(opts.previewGaze.y) > 0.001);
  const gazeX = opts.previewGaze?.x ?? 0;
  const gazeY = opts.previewGaze?.y ?? 0;

  // Helper to composite non-active SceneElements at universal base position
  const renderUniversalBaseElements = () => {
    if (!useBase || !pose.rig.elements || pose.rig.elements.length === 0) return;
    const retargetedBase: BlendshapeValues = {
      ...base,
      browDownLeft: (base.browDownLeft ?? 0) * getRetargetGain(pose, 'browDownLeft'),
      browDownRight: (base.browDownRight ?? 0) * getRetargetGain(pose, 'browDownRight'),
      browInnerUp: (base.browInnerUp ?? 0) * getRetargetGain(pose, 'browInnerUp'),
      browOuterUpLeft: (base.browOuterUpLeft ?? 0) * getRetargetGain(pose, 'browOuterUpLeft'),
      browOuterUpRight: (base.browOuterUpRight ?? 0) * getRetargetGain(pose, 'browOuterUpRight'),
    };
    const { tMap, extraOffsets } = computeElementStatesFromBlendshapes(
      pose.rig.elements,
      retargetedBase
    );
    renderSceneElements(ctx, pose, assets, tMap, extraOffsets);
  };

  if (opts.calibrationKind === 'blink' || opts.calibrationKind === 'heavyLid') {
    const rawTRight = opts.activeEye === 'left' ? 0 : opts.t;
    const rawTLeft = opts.activeEye === 'right' ? 0 : opts.t;
    const restR =
      opts.calibrationKind === 'heavyLid'
        ? baseSquintR
        : clamp(Math.max(baseBlinkR, baseSquintR * 0.56), 0, 0.85);
    const restL =
      opts.calibrationKind === 'heavyLid'
        ? baseSquintL
        : clamp(Math.max(baseBlinkL, baseSquintL * 0.56), 0, 0.85);

    const tRight = useBase ? lerp(restR, 1, rawTRight) : rawTRight;
    const tLeft = useBase ? lerp(restL, 1, rawTLeft) : rawTLeft;

    renderEyeLayer(
      ctx,
      pose,
      assets,
      pose.rig.rightEye,
      0,
      0,
      0,
      hasPreviewGaze ? gazeX : baseGazeXR,
      hasPreviewGaze ? gazeY : baseGazeYR,
      opts.calibrationKind,
      tRight
    );
    renderEyeLayer(
      ctx,
      pose,
      assets,
      pose.rig.leftEye,
      0,
      0,
      0,
      hasPreviewGaze ? gazeX : baseGazeXL,
      hasPreviewGaze ? gazeY : baseGazeYL,
      opts.calibrationKind,
      tLeft
    );

    if (useBase) {
      renderUniversalBaseElements();
      renderMouthLayer(ctx, pose, assets, pose.rig.mouth, base);
    }

    // Composite any Z-locked Lash Booster layers strictly ON TOP of the eyelid ArtMesh during blinks
    if (pose.rig.elements && pose.rig.elements.length > 0) {
      const lashTMap = new Map<string, number>();
      for (const el of pose.rig.elements) {
        const follow = el.vectorStyle?.followEyeBlink;
        if (follow === 'right') lashTMap.set(el.id, tRight);
        else if (follow === 'left') lashTMap.set(el.id, tLeft);
        else lashTMap.set(el.id, opts.t);
      }
      renderSceneElements(ctx, pose, assets, lashTMap, undefined, true);
    }
  } else if (opts.calibrationKind === 'gaze') {
    const gxR = opts.activeEye === 'left' ? baseGazeXR : hasPreviewGaze ? gazeX : baseGazeXR;
    const gyR = opts.activeEye === 'left' ? baseGazeYR : hasPreviewGaze ? gazeY : baseGazeYR;
    const gxL = opts.activeEye === 'right' ? baseGazeXL : hasPreviewGaze ? gazeX : baseGazeXL;
    const gyL = opts.activeEye === 'right' ? baseGazeYL : hasPreviewGaze ? gazeY : baseGazeYL;
    renderEyeLayer(
      ctx,
      pose,
      assets,
      pose.rig.rightEye,
      baseBlinkR,
      baseSquintR,
      baseWideR,
      gxR,
      gyR
    );
    renderEyeLayer(
      ctx,
      pose,
      assets,
      pose.rig.leftEye,
      baseBlinkL,
      baseSquintL,
      baseWideL,
      gxL,
      gyL
    );

    if (useBase) {
      renderUniversalBaseElements();
      renderMouthLayer(ctx, pose, assets, pose.rig.mouth, base);
    }

    // Keep Z-locked Lash Booster layers crisp on top of open eyes during gaze preview
    if (pose.rig.elements && pose.rig.elements.length > 0) {
      const lashTMap = new Map<string, number>();
      for (const el of pose.rig.elements) {
        lashTMap.set(el.id, 0);
      }
      renderSceneElements(ctx, pose, assets, lashTMap, undefined, true);
    }
  } else if (opts.calibrationKind === 'elements') {
    if (useBase) {
      renderEyeLayer(
        ctx,
        pose,
        assets,
        pose.rig.rightEye,
        baseBlinkR,
        baseSquintR,
        baseWideR,
        baseGazeXR,
        baseGazeYR
      );
      renderEyeLayer(
        ctx,
        pose,
        assets,
        pose.rig.leftEye,
        baseBlinkL,
        baseSquintL,
        baseWideL,
        baseGazeXL,
        baseGazeYL
      );
      renderMouthLayer(ctx, pose, assets, pose.rig.mouth, base);
    }
    const tMap = new Map<string, number>();
    for (const el of pose.rig.elements ?? []) {
      tMap.set(el.id, opts.t);
    }
    renderSceneElements(ctx, pose, assets, tMap);
  } else if (opts.calibrationKind === 'mouth') {
    if (useBase) {
      renderEyeLayer(
        ctx,
        pose,
        assets,
        pose.rig.rightEye,
        baseBlinkR,
        baseSquintR,
        baseWideR,
        baseGazeXR,
        baseGazeYR
      );
      renderEyeLayer(
        ctx,
        pose,
        assets,
        pose.rig.leftEye,
        baseBlinkL,
        baseSquintL,
        baseWideL,
        baseGazeXL,
        baseGazeYL
      );
      renderUniversalBaseElements();
    }
    // Interpolate from Nøytral base (0%) toward selected target expression (default: Åpen og glad)
    renderMouthLayer(
      ctx,
      pose,
      assets,
      pose.rig.mouth,
      useBase ? base : ({} as BlendshapeValues),
      opts.t,
      opts.debug.onionSkinTargetId || pose.happyMouthTargetId || 'exp_happy'
    );
  }

  // 2. Optional Onion-Skin target reference overlay (for pixel-accurate manual alignment)
  if (opts.debug.onionSkinOpacity > 0.01) {
    const targetTex = assets.alignedTargets.get(opts.debug.onionSkinTargetId);
    if (targetTex) {
      ctx.save();
      ctx.globalAlpha = clamp(opts.debug.onionSkinOpacity, 0, 0.95);
      ctx.drawImage(targetTex, 0, 0, w, h);
      ctx.restore();
    }
  }

  // 3. Protected zones overlay (hair bangs, shoulders)
  if (opts.debug.protectedZones) {
    ctx.save();
    for (const zone of pose.rig.protectedZones) {
      if (zone.polygon.length < 3) continue;
      ctx.beginPath();
      tracePolyline(ctx, zone.polygon, w, h, true);
      ctx.closePath();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.fill();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Determine which eyes/regions to draw debug & control points for
  const showEyes: EyeRig[] = [];
  if (opts.calibrationKind === 'blink' || opts.calibrationKind === 'heavyLid') {
    if (opts.activeEye === 'right' || opts.activeEye === 'both') showEyes.push(pose.rig.rightEye);
    if (opts.activeEye === 'left' || opts.activeEye === 'both') showEyes.push(pose.rig.leftEye);
  }

  const stageT = opts.editStage === 'start' ? 0 : opts.editStage === 'mid' ? 0.5 : 1;

  for (const eye of showEyes) {
    const keySet = opts.calibrationKind === 'heavyLid' ? eye.heavyLid : eye.blink;
    const ptMap = evaluatePointMap(keySet.points, opts.t, keySet.useMidKeyform);
    const triChecks = checkTrianglesAtT(keySet.points, keySet.triangles, opts.t, keySet.useMidKeyform);

    // Wireframe & Triangle inversion alerts
    if (opts.debug.wireframe || opts.debug.topologyAlerts) {
      ctx.save();
      for (let i = 0; i < keySet.triangles.length; i++) {
        const tri = keySet.triangles[i];
        const a = ptMap.get(tri.a);
        const b = ptMap.get(tri.b);
        const c = ptMap.get(tri.c);
        if (!a || !b || !c) continue;
        const chk = triChecks[i];

        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.lineTo(c.x * w, c.y * h);
        ctx.closePath();

        if (chk?.inverted && opts.debug.topologyAlerts) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.42)';
          ctx.fill();
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (opts.debug.wireframe) {
          ctx.strokeStyle = 'rgba(229, 154, 60, 0.55)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Active eyelid mask & spline curve outline
    if (opts.debug.eyelidMask) {
      const upperPts = keySet.upperLidIds.map((id) => ptMap.get(id)!).filter(Boolean);
      const lowerPts = [
        upperPts[0],
        ...keySet.lowerLidIds.map((id) => ptMap.get(id)!).filter(Boolean),
        upperPts[upperPts.length - 1],
      ];
      const uSpline = sampleCatmullRom(upperPts, 8);
      const lSpline = sampleCatmullRom(lowerPts, 8);

      ctx.save();
      ctx.beginPath();
      tracePolyline(ctx, uSpline, w, h, true);
      ctx.strokeStyle = '#E59A3C';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.beginPath();
      tracePolyline(ctx, lSpline, w, h, true);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.restore();
    }

    // Iris zone indicator
    if (opts.debug.irisZone) {
      ctx.save();
      const icx = (eye.irisCenter.x + gazeX * eye.maxGazeX) * w;
      const icy = (eye.irisCenter.y + gazeY * eye.maxGazeY) * h;
      const ir = eye.irisRadius * w;
      ctx.beginPath();
      ctx.arc(icx, icy, ir, 0, Math.PI * 2);
      ctx.strokeStyle = '#22C55E';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 3]);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(icx, icy, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#22C55E';
      ctx.fill();
      ctx.restore();
    }

    // Editable control points (shown at active editStage so dragging always edits start/mid/target cleanly)
    if (opts.debug.controlPoints) {
      ctx.save();
      // Draw ghost motion vectors from start -> target for upperLid points
      for (const pt of keySet.points) {
        if (pt.role === 'upperLid' || pt.role === 'crease') {
          ctx.beginPath();
          ctx.moveTo(pt.start.x * w, pt.start.y * h);
          if (keySet.useMidKeyform && pt.mid) {
            ctx.lineTo(pt.mid.x * w, pt.mid.y * h);
          }
          ctx.lineTo(pt.target.x * w, pt.target.y * h);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      for (const pt of keySet.points) {
        const pos = Math.abs(opts.t - stageT) < 0.02
          ? getPointAtStage(pt, opts.editStage)
          : evaluateKeyformPoint(pt, opts.t, keySet.useMidKeyform);
        const px = pos.x * w;
        const py = pos.y * h;
        const isSelected = opts.selectedPointId === pt.id;
        const isHovered = opts.hoveredPointId === pt.id;

        const color =
          pt.role === 'upperLid' || pt.role === 'cornerOuter' || pt.role === 'cornerInner'
            ? '#E59A3C'
            : pt.role === 'crease'
              ? '#93C5FD'
              : '#34D399';

        const r = isSelected ? 6.5 : isHovered ? 5.5 : 4.5;

        ctx.beginPath();
        ctx.arc(px, py, r + 2, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? '#FFFFFF' : 'rgba(11, 13, 17, 0.85)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = pt.locked ? '#64748B' : color;
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Dedicated Iris / Blikk calibration overlay (gaze bounds, live iris circle, draggable center & radius handles)
  if (opts.calibrationKind === 'gaze') {
    const gazeEyes: EyeRig[] = [];
    if (opts.activeEye === 'right' || opts.activeEye === 'both') gazeEyes.push(pose.rig.rightEye);
    if (opts.activeEye === 'left' || opts.activeEye === 'both') gazeEyes.push(pose.rig.leftEye);

    for (const eye of gazeEyes) {
      const keySet = eye.blink;
      const ptMap = evaluatePointMap(keySet.points, 0, false);

      // Subtle open eye aperture mask contour so user sees the exact clipping boundary
      if (opts.debug.eyelidMask) {
        const upperPts = keySet.upperLidIds.map((id) => ptMap.get(id)!).filter(Boolean);
        const lowerPts = [
          upperPts[0],
          ...keySet.lowerLidIds.map((id) => ptMap.get(id)!).filter(Boolean),
          upperPts[upperPts.length - 1],
        ];
        const uSpline = sampleCatmullRom(upperPts, 8);
        const lSpline = sampleCatmullRom(lowerPts, 8);

        ctx.save();
        ctx.beginPath();
        tracePolyline(ctx, uSpline, w, h, true);
        tracePolyline(ctx, [...lSpline].reverse(), w, h, false);
        ctx.closePath();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.restore();
      }

      const baseCx = eye.irisCenter.x * w;
      const baseCy = eye.irisCenter.y * h;
      const shiftedCx = (eye.irisCenter.x + gazeX * eye.maxGazeX) * w;
      const shiftedCy = (eye.irisCenter.y + gazeY * eye.maxGazeY) * h;
      const ir = eye.irisRadius * w;
      const boundW = eye.maxGazeX * w;
      const boundH = eye.maxGazeY * h;

      if (opts.debug.irisZone) {
        ctx.save();
        // Gaze travel boundary box (maxGazeX / maxGazeY)
        ctx.strokeStyle = 'rgba(229, 154, 60, 0.72)';
        ctx.fillStyle = 'rgba(229, 154, 60, 0.08)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.rect(baseCx - boundW, baseCy - boundH, boundW * 2, boundH * 2);
        ctx.fill();
        ctx.stroke();

        // Active shifted iris zone circle
        ctx.beginPath();
        ctx.arc(shiftedCx, shiftedCy, ir, 0, Math.PI * 2);
        ctx.strokeStyle = '#22C55E';
        ctx.lineWidth = 1.9;
        ctx.setLineDash([6, 3]);
        ctx.stroke();

        // Subtle vector line from base iris center to current gaze center
        if (Math.hypot(gazeX, gazeY) > 0.02) {
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(baseCx, baseCy);
          ctx.lineTo(shiftedCx, shiftedCy);
          ctx.strokeStyle = 'rgba(34, 197, 94, 0.85)';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(shiftedCx, shiftedCy, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#22C55E';
          ctx.fill();
        }
        ctx.restore();
      }

      if (opts.debug.controlPoints) {
        const centerId = `iris_center_${eye.side}`;
        const radiusId = `iris_radius_${eye.side}`;
        const isCenterSel = opts.selectedPointId === centerId;
        const isCenterHov = opts.hoveredPointId === centerId;
        const isRadiusSel = opts.selectedPointId === radiusId;
        const isRadiusHov = opts.hoveredPointId === radiusId;

        ctx.save();
        // Base iris reference ring (subtle) when gaze is shifted
        if (Math.hypot(gazeX, gazeY) > 0.02) {
          ctx.beginPath();
          ctx.arc(baseCx, baseCy, ir, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Crosshair at base iris center
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.65)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(baseCx - 9, baseCy);
        ctx.lineTo(baseCx + 9, baseCy);
        ctx.moveTo(baseCx, baseCy - 9);
        ctx.lineTo(baseCx, baseCy + 9);
        ctx.stroke();

        // Draggable Iris Center handle
        const cr = isCenterSel ? 6.8 : isCenterHov ? 5.8 : 5.0;
        ctx.beginPath();
        ctx.arc(baseCx, baseCy, cr + 2, 0, Math.PI * 2);
        ctx.fillStyle = isCenterSel ? '#FFFFFF' : 'rgba(11, 13, 17, 0.9)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(baseCx, baseCy, cr, 0, Math.PI * 2);
        ctx.fillStyle = '#22C55E';
        ctx.fill();

        // Draggable Iris Radius handle on right rim of base iris
        const rx = baseCx + ir;
        const ry = baseCy;
        const rr = isRadiusSel ? 5.8 : isRadiusHov ? 5.0 : 4.2;
        ctx.beginPath();
        ctx.moveTo(baseCx, baseCy);
        ctx.lineTo(rx, ry);
        ctx.strokeStyle = 'rgba(229, 154, 60, 0.45)';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(rx, ry, rr + 1.8, 0, Math.PI * 2);
        ctx.fillStyle = isRadiusSel ? '#FFFFFF' : 'rgba(11, 13, 17, 0.9)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(rx, ry, rr, 0, Math.PI * 2);
        ctx.fillStyle = '#E59A3C';
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Universal SceneElement contours, ArtMesh wireframes, topology alerts, and control points
  if (
    !opts.suppressElementVectorOverlay &&
    (opts.calibrationKind === 'elements' || opts.debug.elementsOverlay)
  ) {
    const elements = [...(pose.rig.elements ?? [])].sort((a, b) => a.zIndex - b.zIndex);
    const activeId = opts.calibrationKind === 'elements' ? opts.selectedElementId : null;

    for (const el of elements) {
      const isOpenLash = isOpenVectorElement(el);
      const minPts = isOpenLash ? 2 : 3;
      if (!el.visible || el.points.length < minPts) continue;
      const isSelectedEl = el.id === activeId;
      const evalT = opts.calibrationKind === 'elements' ? opts.t : 0;
      const ptMap = evaluateElementPointMap(el, evalT);
      const polyPts = el.points.map((p) => ptMap.get(p.id)!).filter(Boolean);
      if (polyPts.length < minPts) continue;
      const smooth = isOpenLash
        ? polyPts.length >= 3
          ? sampleCatmullRom(polyPts, 8)
          : polyPts
        : sampleClosedCatmullRom(polyPts, 8);

      // Subtle contour for non-selected elements (protected foreground in emerald, skin reconstruction in slate)
      if (!isSelectedEl) {
        if (!opts.debug.elementsOverlay && opts.calibrationKind !== 'elements') continue;
        ctx.save();
        ctx.beginPath();
        tracePolyline(ctx, smooth, w, h, true);
        if (!isOpenLash) ctx.closePath();
        ctx.setLineDash(el.textureSource === 'localSkinReconstruction' ? [3, 4] : [5, 4]);
        ctx.strokeStyle =
          el.textureSource === 'vectorLash'
            ? 'rgba(244, 114, 182, 0.8)'
            : el.protected
              ? 'rgba(52, 211, 153, 0.72)'
              : el.textureSource === 'localSkinReconstruction'
                ? 'rgba(148, 163, 184, 0.45)'
                : 'rgba(229, 154, 60, 0.42)';
        ctx.lineWidth = el.protected ? 1.5 : 1.15;
        ctx.stroke();
        ctx.restore();
        continue;
      }

      // Active selected SceneElement: wireframe, inversion alerts, smooth mask contour, motion trajectories & handles
      const triChecks = checkElementTrianglesAtT(el, evalT);
      if (opts.debug.wireframe || opts.debug.topologyAlerts) {
        ctx.save();
        for (let i = 0; i < el.triangles.length; i++) {
          const tri = el.triangles[i];
          const a = ptMap.get(tri.a), b = ptMap.get(tri.b), c = ptMap.get(tri.c);
          if (!a || !b || !c) continue;
          const chk = triChecks[i];
          ctx.beginPath();
          ctx.moveTo(a.x * w, a.y * h);
          ctx.lineTo(b.x * w, b.y * h);
          ctx.lineTo(c.x * w, c.y * h);
          ctx.closePath();

          if (chk?.inverted && opts.debug.topologyAlerts) {
            ctx.fillStyle = 'rgba(239, 68, 68, 0.42)';
            ctx.fill();
            ctx.strokeStyle = '#EF4444';
            ctx.lineWidth = 2;
            ctx.stroke();
          } else if (opts.debug.wireframe) {
            ctx.strokeStyle = el.protected
              ? 'rgba(52, 211, 153, 0.52)'
              : 'rgba(229, 154, 60, 0.52)';
            ctx.lineWidth = 1.05;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // Authoritative smooth contour outline
      ctx.save();
      ctx.beginPath();
      tracePolyline(ctx, smooth, w, h, true);
      if (!isOpenLash) ctx.closePath();
      ctx.strokeStyle =
        el.textureSource === 'vectorLash'
          ? '#F472B6'
          : el.protected
            ? '#34D399'
            : '#E59A3C';
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.restore();

      // Editable vertices & keyform motion paths
      if (opts.debug.controlPoints) {
        const sortedKfs = getSortedKeyforms(el);
        const activeKf =
          (opts.activeKeyformId
            ? sortedKfs.find((k) => k.id === opts.activeKeyformId)
            : undefined) ?? sortedKfs[0];
        const snapToActiveKf = activeKf && Math.abs(evalT - activeKf.t) < 0.025;

        ctx.save();
        // Motion trajectory lines through all sorted keyforms
        if (sortedKfs.length >= 2) {
          for (const ptMeta of el.points) {
            const p0 = sortedKfs[0].positions[ptMeta.id];
            const pLast = sortedKfs[sortedKfs.length - 1].positions[ptMeta.id];
            if (!p0 || !pLast) continue;
            if (Math.hypot(pLast.x - p0.x, pLast.y - p0.y) < 0.0005) continue;
            ctx.beginPath();
            sortedKfs.forEach((kf, kIdx) => {
              const kp = kf.positions[ptMeta.id];
              if (!kp) return;
              if (kIdx === 0) ctx.moveTo(kp.x * w, kp.y * h);
              else ctx.lineTo(kp.x * w, kp.y * h);
            });
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        for (const ptMeta of el.points) {
          const pos = snapToActiveKf
            ? activeKf.positions[ptMeta.id] ?? ptMap.get(ptMeta.id)
            : ptMap.get(ptMeta.id);
          if (!pos) continue;
          const px = pos.x * w;
          const py = pos.y * h;
          const isSelected = opts.selectedPointId === ptMeta.id;
          const isHovered = opts.hoveredPointId === ptMeta.id;
          const r = isSelected ? 6.2 : isHovered ? 5.2 : 4.2;

          ctx.beginPath();
          ctx.arc(px, py, r + 1.8, 0, Math.PI * 2);
          ctx.fillStyle = isSelected ? '#FFFFFF' : 'rgba(11, 13, 17, 0.88)';
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = ptMeta.locked || el.locked
            ? '#64748B'
            : el.protected
              ? '#34D399'
              : '#E59A3C';
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Live in-progress freehand contour drawing overlay
    if (opts.drawingContour && opts.drawingContour.length > 0) {
      const pts = opts.drawingContour;
      ctx.save();
      ctx.beginPath();
      tracePolyline(ctx, pts, w, h, true);
      if (pts.length >= 3) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
        ctx.lineWidth = 2;
        ctx.stroke();
        // Dashed closing preview back to first point
        ctx.beginPath();
        ctx.moveTo(pts[pts.length - 1].x * w, pts[pts.length - 1].y * h);
        ctx.lineTo(pts[0].x * w, pts[0].y * h);
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      pts.forEach((p, idx) => {
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, idx === 0 ? 6 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? '#E59A3C' : '#38BDF8';
        ctx.fill();
        ctx.strokeStyle = '#0B0D11';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      });
      ctx.restore();
    }
  }

  if (opts.calibrationKind === 'mouth') {
    const mouth = pose.rig.mouth;
    const ptMap = evaluatePointMap(mouth.points, opts.t, mouth.useMidKeyform);
    if (opts.debug.wireframe) {
      ctx.save();
      for (const tri of mouth.triangles) {
        const a = ptMap.get(tri.a), b = ptMap.get(tri.b), c = ptMap.get(tri.c);
        if (!a || !b || !c) continue;
        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.lineTo(c.x * w, c.y * h);
        ctx.closePath();
        ctx.strokeStyle = 'rgba(229, 154, 60, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.restore();
    }
    if (opts.debug.controlPoints) {
      for (const pt of mouth.points) {
        const pos = getPointAtStage(pt, opts.editStage);
        const isSelected = opts.selectedPointId === pt.id;
        ctx.beginPath();
        ctx.arc(pos.x * w, pos.y * h, isSelected ? 7 : 5, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? '#FFFFFF' : '#E59A3C';
        ctx.fill();
        ctx.strokeStyle = '#0B0D11';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }
  }
}
