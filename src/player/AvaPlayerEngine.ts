import {
  BasePose,
  BasePoseRole,
  BlendshapeKey,
  BlendshapeValues,
  CharacterProject,
  EmotionExpression,
  ExpressionRenderOverlay,
  PoseTransition,
} from '../types/studio';
import { renderAvaFrame } from '../engine/avaRenderer';
import {
  evaluateEmotionPlayback,
  getPoseEmotionExpressions,
  getPoseNeutralBaseline,
} from '../engine/emotionEngine';
import { clamp, lerp } from '../engine/mathMesh';
import {
  evaluatePoseTransitionLayers,
  findTransitionBetweenPoses,
} from '../engine/poseTransitions';
import { hasAnyMeshOffsets } from '../engine/rigEvaluator';
import { LoadedPoseAssets, loadPoseAssets } from '../engine/sheetSlicer';

export type AvaPlayerCommand =
  | { type: 'pose'; poseId?: string; poseRole?: BasePoseRole; durationTenths?: number }
  | { type: 'expression'; expressionId?: string; nameIncludes?: string; durationTenths?: number }
  | { type: 'attention'; target: 'user' | 'board' | 'away' | 'point'; x?: number; y?: number }
  | { type: 'activity'; state: 'idle' | 'thinking' | 'listening' | 'waiting' }
  | { type: 'blink' }
  | { type: 'neutral' };

export interface AvaPlayerStatus {
  characterName: string;
  activePoseId: string;
  activePoseLabel: string;
  activeExpressionName: string | null;
  isTransitioningPose: boolean;
  loadedPoseCount: number;
  totalPoseCount: number;
}

interface ActivePoseTransition {
  fromPose: BasePose;
  toPose: BasePose;
  transition: PoseTransition;
  reversed: boolean;
  startTs: number;
  durationMs: number;
  fromValues: BlendshapeValues;
  fromOverlay?: ExpressionRenderOverlay;
}

interface ActiveExpressionPlayback {
  expr: EmotionExpression;
  neutralSnapshot: BlendshapeValues;
  startTs: number;
}

/**
 * Lightweight, domain-agnostic Ava Player runtime engine.
 * Reuses Ava Engine's `renderAvaFrame`, `emotionEngine`, and `poseTransitions` 1:1 with zero editor UI overhead.
 */
export class AvaPlayerEngine {
  private character: CharacterProject;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private offFrom: HTMLCanvasElement;
  private offTo: HTMLCanvasElement;

  private poseAssets = new Map<string, LoadedPoseAssets>();
  private inbetweenImages = new Map<string, HTMLImageElement>();

  private activePose: BasePose;
  private currentValues: BlendshapeValues;
  private targetValues: BlendshapeValues;

  private activeExpression: ActiveExpressionPlayback | null = null;
  private activePoseTransition: ActivePoseTransition | null = null;
  private currentOverlay: ExpressionRenderOverlay | undefined = undefined;

  private blinkStartTs: number | null = null;
  private nextAutoBlinkTs: number = performance.now() + 2600;
  private autoBlinkEnabled = true;

  private rafId = 0;
  private lastTs = 0;
  private disposed = false;
  private onStatusChange?: (status: AvaPlayerStatus) => void;

  constructor(
    canvas: HTMLCanvasElement,
    character: CharacterProject,
    opts?: {
      autoBlink?: boolean;
      onStatusChange?: (status: AvaPlayerStatus) => void;
    }
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Kunne ikke opprette 2D-kontekst for AvaPlayer.');
    this.ctx = ctx;
    this.offFrom = document.createElement('canvas');
    this.offTo = document.createElement('canvas');

    this.character = character;
    this.autoBlinkEnabled = opts?.autoBlink ?? true;
    this.onStatusChange = opts?.onStatusChange;

    const defaultPose =
      character.poses.find((p) => p.id === character.defaultPoseId) ?? character.poses[0];
    this.activePose = defaultPose;
    const base = getPoseNeutralBaseline(defaultPose);
    this.currentValues = { ...base };
    this.targetValues = { ...base };

    this.preloadCharacterAssets(character);
    this.startLoop();
  }

  public setCharacter(character: CharacterProject): void {
    this.character = character;
    this.poseAssets.clear();
    this.activeExpression = null;
    this.activePoseTransition = null;
    this.currentOverlay = undefined;

    const defaultPose =
      character.poses.find((p) => p.id === character.defaultPoseId) ?? character.poses[0];
    this.activePose = defaultPose;
    const base = getPoseNeutralBaseline(defaultPose);
    this.currentValues = { ...base };
    this.targetValues = { ...base };

    this.emitStatus();
    this.preloadCharacterAssets(character);
  }

  public getStatus(): AvaPlayerStatus {
    return {
      characterName: this.character.name,
      activePoseId: this.activePose.id,
      activePoseLabel: this.activePose.label,
      activeExpressionName: this.activeExpression?.expr.name ?? null,
      isTransitioningPose: this.activePoseTransition !== null,
      loadedPoseCount: this.poseAssets.size,
      totalPoseCount: this.character.poses.length,
    };
  }

  /**
   * Sends a domain-agnostic runtime command (pose, expression, attention, activity, blink, neutral).
   */
  public send(cmd: AvaPlayerCommand): void {
    if (this.disposed) return;

    if (cmd.type === 'blink') {
      this.blinkStartTs = performance.now();
      return;
    }

    if (cmd.type === 'neutral') {
      this.activeExpression = null;
      this.currentOverlay = undefined;
      this.targetValues = { ...getPoseNeutralBaseline(this.activePose) };
      this.emitStatus();
      return;
    }

    if (cmd.type === 'pose') {
      const targetPose =
        (cmd.poseId ? this.character.poses.find((p) => p.id === cmd.poseId) : undefined) ??
        (cmd.poseRole ? this.character.poses.find((p) => p.role === cmd.poseRole) : undefined);

      if (!targetPose || targetPose.id === this.activePose.id) return;

      const fromPose = this.activePose;
      const match = findTransitionBetweenPoses(
        this.character.transitions ?? [],
        fromPose.id,
        targetPose.id
      );

      const transition: PoseTransition = match
        ? match.transition
        : {
            id: `direct_${fromPose.id}_${targetPose.id}`,
            fromPoseId: fromPose.id,
            toPoseId: targetPose.id,
            mode: 'fade',
            durationTenths: cmd.durationTenths ?? targetPose.defaultTransitionTenths ?? 5,
            curve: 'easeInOut',
            inbetweens: [],
            bidirectional: true,
          };

      const durTenths = cmd.durationTenths ?? transition.durationTenths;
      this.activePoseTransition = {
        fromPose,
        toPose: targetPose,
        transition,
        reversed: match ? match.reversed : false,
        startTs: performance.now(),
        durationMs: Math.max(120, durTenths * 100),
        fromValues: { ...this.currentValues },
        fromOverlay: this.currentOverlay,
      };

      this.activePose = targetPose;
      this.activeExpression = null;
      this.currentOverlay = undefined;
      const nextNeutral = getPoseNeutralBaseline(targetPose);
      this.currentValues = { ...nextNeutral };
      this.targetValues = { ...nextNeutral };
      this.emitStatus();
      return;
    }

    if (cmd.type === 'expression') {
      const exprs = getPoseEmotionExpressions(this.activePose);
      let expr: EmotionExpression | undefined;
      if (cmd.expressionId) {
        expr = exprs.find((e) => e.id === cmd.expressionId);
      }
      if (!expr && cmd.nameIncludes) {
        const needle = cmd.nameIncludes.toLowerCase();
        expr = exprs.find((e) => e.name.toLowerCase().includes(needle));
      }
      if (!expr) return;

      const effectiveExpr: EmotionExpression =
        cmd.durationTenths !== undefined
          ? {
              ...expr,
              timing: { ...expr.timing, inDurationTenths: cmd.durationTenths },
            }
          : expr;

      this.activeExpression = {
        expr: effectiveExpr,
        neutralSnapshot: getPoseNeutralBaseline(this.activePose),
        startTs: performance.now(),
      };
      this.emitStatus();
      return;
    }

    if (cmd.type === 'attention') {
      let gx = 0;
      let gy = 0;
      if (cmd.target === 'board') {
        gx = 0;
        gy = 0.65;
      } else if (cmd.target === 'away') {
        gx = -0.62;
        gy = -0.18;
      } else if (cmd.target === 'point') {
        gx = clamp(cmd.x ?? 0, -1, 1);
        gy = clamp(cmd.y ?? 0, -1, 1);
      }

      this.activeExpression = null;
      this.currentOverlay = undefined;
      this.targetValues = {
        ...this.targetValues,
        eyeLookOutLeft: clamp(gx, 0, 1),
        eyeLookInRight: clamp(gx, 0, 1),
        eyeLookInLeft: clamp(-gx, 0, 1),
        eyeLookOutRight: clamp(-gx, 0, 1),
        eyeLookDownLeft: clamp(gy, 0, 1),
        eyeLookDownRight: clamp(gy, 0, 1),
        eyeLookUpLeft: clamp(-gy, 0, 1),
        eyeLookUpRight: clamp(-gy, 0, 1),
      };
      return;
    }

    if (cmd.type === 'activity') {
      this.activeExpression = null;
      this.currentOverlay = undefined;
      const base = getPoseNeutralBaseline(this.activePose);
      if (cmd.state === 'idle' || cmd.state === 'listening') {
        this.targetValues = { ...base };
      } else if (cmd.state === 'waiting') {
        this.targetValues = {
          ...base,
          eyeSquintLeft: clamp((base.eyeSquintLeft ?? 0) + 0.14, 0, 0.85),
          eyeSquintRight: clamp((base.eyeSquintRight ?? 0) + 0.14, 0, 0.85),
        };
      } else if (cmd.state === 'thinking') {
        this.targetValues = {
          ...base,
          eyeSquintLeft: clamp((base.eyeSquintLeft ?? 0) + 0.24, 0, 0.85),
          eyeSquintRight: clamp((base.eyeSquintRight ?? 0) + 0.18, 0, 0.85),
          browDownLeft: 0.42,
          browDownRight: 0.35,
          eyeLookDownLeft: 0.35,
          eyeLookDownRight: 0.35,
        };
      }
      this.emitStatus();
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
  }

  /**
   * Progressive loading: loads the default/active pose immediately for instant first frame,
   * then preloads remaining poses (B-F) and transition in-betweens quietly in the background.
   */
  private preloadCharacterAssets(character: CharacterProject): void {
    const activeId = this.activePose.id;
    const ordered = [
      this.activePose,
      ...character.poses.filter((p) => p.id !== activeId),
    ];

    void (async () => {
      for (const pose of ordered) {
        if (this.disposed || this.character.id !== character.id) return;
        try {
          const loaded = await loadPoseAssets(pose);
          if (this.disposed || this.character.id !== character.id) return;
          this.poseAssets.set(pose.id, loaded);
          this.emitStatus();
        } catch {
          // Continue loading remaining poses
        }
      }

      // Preload any transition in-between images
      for (const tr of character.transitions ?? []) {
        for (const ib of tr.inbetweens) {
          if (this.disposed || this.inbetweenImages.has(ib.imageUrl)) continue;
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            if (!this.disposed) this.inbetweenImages.set(ib.imageUrl, img);
          };
          img.src = ib.imageUrl;
        }
      }
    })();
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }

  private startLoop(): void {
    this.lastTs = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;

      // Pause rendering when browser tab is hidden to save CPU/battery
      if (typeof document !== 'undefined' && document.hidden) {
        this.lastTs = now;
        this.rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(64, Math.max(1, now - this.lastTs));
      this.lastTs = now;

      this.updateState(now, dt);
      this.render(now);

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private updateState(now: number, dt: number): void {
    // 1. Evaluate active timed expression or smoothly damp toward targetValues
    if (this.activeExpression) {
      const elapsed = now - this.activeExpression.startTs;
      const expr = this.activeExpression.expr;
      const res = evaluateEmotionPlayback(
        expr,
        this.activeExpression.neutralSnapshot,
        elapsed
      );
      this.currentValues = { ...res.values };
      if (expr.meshOffsets && hasAnyMeshOffsets(expr.meshOffsets) && res.weight > 1e-5) {
        this.currentOverlay = {
          meshOffsets: expr.meshOffsets,
          groupWeights: { ...res.groupWeights },
        };
      } else {
        this.currentOverlay = undefined;
      }
      if (res.done) {
        this.targetValues = { ...res.values };
        this.activeExpression = null;
        this.emitStatus();
      }
    } else {
      const alpha = 1 - Math.exp(-dt / 125);
      for (const k of Object.keys(this.targetValues) as BlendshapeKey[]) {
        const cur = this.currentValues[k] ?? 0;
        const tgt = this.targetValues[k] ?? 0;
        this.currentValues[k] = Math.abs(tgt - cur) < 0.0015 ? tgt : lerp(cur, tgt, alpha);
      }
    }

    // 2. Natural idle blink scheduler (2.8 - 6.2 s randomized pause)
    if (this.autoBlinkEnabled && this.blinkStartTs === null && now >= this.nextAutoBlinkTs) {
      this.blinkStartTs = now;
      this.nextAutoBlinkTs = now + 2800 + Math.random() * 3400;
    }
  }

  private computeBlinkAmount(now: number): number {
    if (this.blinkStartTs === null) return 0;
    const dur = 240;
    const dt = now - this.blinkStartTs;
    if (dt >= dur) {
      this.blinkStartTs = null;
      return 0;
    }
    const closeDur = dur * 0.42;
    const u = dt < closeDur ? dt / closeDur : 1 - (dt - closeDur) / (dur - closeDur);
    return u * u * (3 - 2 * u);
  }

  private render(now: number): void {
    const activeAssets = this.poseAssets.get(this.activePose.id);
    if (!activeAssets) return;

    const w = activeAssets.width;
    const h = activeAssets.height;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const blinkOverlay = this.computeBlinkAmount(now);
    const frameValues: BlendshapeValues =
      blinkOverlay > 0.002
        ? {
            ...this.currentValues,
            eyeBlinkLeft: Math.max(this.currentValues.eyeBlinkLeft ?? 0, blinkOverlay),
            eyeBlinkRight: Math.max(this.currentValues.eyeBlinkRight ?? 0, blinkOverlay),
          }
        : this.currentValues;

    // Direct pose-to-pose fade transition if active
    if (this.activePoseTransition) {
      const trState = this.activePoseTransition;
      const u = clamp((now - trState.startTs) / trState.durationMs, 0, 1);
      const fromAssets = this.poseAssets.get(trState.fromPose.id);
      const toAssets = this.poseAssets.get(trState.toPose.id);

      if (fromAssets && toAssets && u < 1) {
        if (this.offFrom.width !== w || this.offFrom.height !== h) {
          this.offFrom.width = w;
          this.offFrom.height = h;
        }
        if (this.offTo.width !== w || this.offTo.height !== h) {
          this.offTo.width = w;
          this.offTo.height = h;
        }
        renderAvaFrame(
          this.offFrom.getContext('2d')!,
          trState.fromPose,
          fromAssets,
          trState.fromValues,
          trState.fromOverlay
        );
        renderAvaFrame(
          this.offTo.getContext('2d')!,
          trState.toPose,
          toAssets,
          frameValues,
          this.currentOverlay
        );

        const layers = evaluatePoseTransitionLayers(trState.transition, u, trState.reversed);
        this.ctx.clearRect(0, 0, w, h);
        this.ctx.imageSmoothingEnabled = true;
        this.ctx.imageSmoothingQuality = 'high';

        for (const layer of layers) {
          this.ctx.save();
          this.ctx.globalAlpha = clamp(layer.alpha, 0, 1);
          if (layer.kind === 'from') {
            this.ctx.drawImage(this.offFrom, 0, 0, w, h);
          } else if (layer.kind === 'to') {
            this.ctx.drawImage(this.offTo, 0, 0, w, h);
          } else if (layer.imageUrl) {
            const ibImg = this.inbetweenImages.get(layer.imageUrl);
            if (ibImg) this.ctx.drawImage(ibImg, 0, 0, w, h);
          }
          this.ctx.restore();
        }
        return;
      }

      if (u >= 1) {
        this.activePoseTransition = null;
        this.emitStatus();
      }
    }

    renderAvaFrame(this.ctx, this.activePose, activeAssets, frameValues, this.currentOverlay);
  }
}
