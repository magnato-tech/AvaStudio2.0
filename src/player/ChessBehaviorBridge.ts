import { CharacterProject } from '../types/studio';
import { AvaPlayerCommand } from './AvaPlayerEngine';

export type ChessGameEvent =
  | { type: 'greeting' }
  | { type: 'playerTurn' }
  | { type: 'thinking'; complexity: 'normal' | 'deep' | 'variant' }
  | { type: 'tacticFound' }
  | { type: 'blunder' }
  | { type: 'losing' }
  | { type: 'victory' }
  | { type: 'waitingLong' };

/**
 * Translates high-level AvaChess game events into domain-agnostic AvaPlayerCommands
 * tailored cleanly to whatever poses the active character (Sofie, Lucas, etc.) provides.
 */
export function mapChessEventToPlayerCommands(
  event: ChessGameEvent,
  character: CharacterProject
): AvaPlayerCommand[] {
  const hasRole = (role: string) => character.poses.some((p) => p.role === role);

  switch (event.type) {
    case 'greeting':
      return [
        { type: 'pose', poseRole: 'contact' },
        { type: 'attention', target: 'user' },
        { type: 'expression', nameIncludes: 'glede' },
      ];

    case 'playerTurn':
      return [
        { type: 'pose', poseRole: 'contact' },
        { type: 'attention', target: 'user' },
        { type: 'neutral' },
      ];

    case 'thinking': {
      if (event.complexity === 'variant' && hasRole('thinking')) {
        return [
          { type: 'pose', poseRole: 'thinking' },
          { type: 'expression', nameIncludes: 'fund' },
        ];
      }
      if (event.complexity === 'deep') {
        const deepRole = hasRole('thinking_hand')
          ? 'thinking_hand'
          : hasRole('thinking_two_hands')
            ? 'thinking_two_hands'
            : 'board';
        return [
          { type: 'pose', poseRole: deepRole },
          { type: 'expression', nameIncludes: 'tenk' },
        ];
      }
      return [
        { type: 'pose', poseRole: 'board' },
        { type: 'expression', nameIncludes: 'studer' },
      ];
    }

    case 'tacticFound':
      return [
        { type: 'expression', nameIncludes: 'aha' },
      ];

    case 'blunder':
      return [
        { type: 'expression', nameIncludes: 'overrask' },
      ];

    case 'losing':
      return [
        { type: 'pose', poseRole: hasRole('losing') ? 'losing' : 'board' },
        { type: 'expression', nameIncludes: 'tap' },
      ];

    case 'victory':
      if (hasRole('celebration')) {
        return [
          { type: 'pose', poseRole: 'celebration' },
          { type: 'expression', nameIncludes: 'seier' },
        ];
      }
      return [
        { type: 'pose', poseRole: 'contact' },
        { type: 'expression', nameIncludes: 'glede' },
      ];

    case 'waitingLong':
      return [
        { type: 'pose', poseRole: 'contact' },
        { type: 'expression', nameIncludes: 'kjeder' },
      ];
  }
}
