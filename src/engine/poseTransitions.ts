import { PoseTransition } from '../types/studio';
import { applyEmotionEasing } from './emotionEngine';
import { clamp } from './mathMesh';

export interface TransitionBlendLayer {
  /** 'from' = start pose, 'to' = target pose, or an in-between image URL */
  kind: 'from' | 'to' | 'inbetween';
  imageUrl?: string;
  alpha: number;
}

/**
 * Evaluates which image layers and opacities should be composited at normalized progress u in [0..1]
 * for a PoseTransition (supports clean 2-image cross-fade OR multi-stop cross-fade through optional in-betweens).
 */
export function evaluatePoseTransitionLayers(
  transition: PoseTransition,
  rawProgress: number,
  reverse = false
): TransitionBlendLayer[] {
  const u = clamp(rawProgress, 0, 1);
  const eased = applyEmotionEasing(u, transition.curve);
  const progress = reverse ? 1 - eased : eased;

  const stops: { pos: number; kind: 'from' | 'to' | 'inbetween'; imageUrl?: string }[] = [
    { pos: 0, kind: 'from' },
  ];

  if (transition.mode === 'inbetween_fade' && transition.inbetweens.length > 0) {
    const sorted = [...transition.inbetweens].sort((a, b) => a.position - b.position);
    for (const ib of sorted) {
      stops.push({
        pos: clamp(ib.position, 0.05, 0.95),
        kind: 'inbetween',
        imageUrl: ib.imageUrl,
      });
    }
  }

  stops.push({ pos: 1, kind: 'to' });

  // Find active segment [stops[i], stops[i+1]]
  let segIdx = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    if (progress >= stops[i].pos && progress <= stops[i + 1].pos) {
      segIdx = i;
      break;
    }
  }

  const a = stops[segIdx];
  const b = stops[segIdx + 1] ?? a;
  const span = Math.max(0.0001, b.pos - a.pos);
  const localT = clamp((progress - a.pos) / span, 0, 1);

  if (localT <= 0.001) {
    return [{ kind: a.kind, imageUrl: a.imageUrl, alpha: 1 }];
  }
  if (localT >= 0.999) {
    return [{ kind: b.kind, imageUrl: b.imageUrl, alpha: 1 }];
  }

  return [
    { kind: a.kind, imageUrl: a.imageUrl, alpha: 1 },
    { kind: b.kind, imageUrl: b.imageUrl, alpha: localT },
  ];
}

/**
 * Finds an existing transition between two poses (checking bidirectional reverse match as well).
 */
export function findTransitionBetweenPoses(
  transitions: PoseTransition[],
  fromPoseId: string,
  toPoseId: string
): { transition: PoseTransition; reversed: boolean } | null {
  const direct = transitions.find(
    (t) => t.fromPoseId === fromPoseId && t.toPoseId === toPoseId
  );
  if (direct) return { transition: direct, reversed: false };

  const reverse = transitions.find(
    (t) => t.bidirectional && t.fromPoseId === toPoseId && t.toPoseId === fromPoseId
  );
  if (reverse) return { transition: reverse, reversed: true };

  return null;
}
