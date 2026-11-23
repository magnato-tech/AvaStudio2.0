import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { CharacterProject } from '../types/studio';
import {
  AvaPlayerCommand,
  AvaPlayerEngine,
  AvaPlayerStatus,
} from './AvaPlayerEngine';

export interface AvaPlayerHandle {
  send: (cmd: AvaPlayerCommand) => void;
  getStatus: () => AvaPlayerStatus | null;
}

export interface AvaPlayerProps {
  character: CharacterProject;
  autoBlink?: boolean;
  className?: string;
  onStatusChange?: (status: AvaPlayerStatus) => void;
}

/**
 * Drop-in React component for rendering a calibrated Ava character (Sofie, Lucas, etc.)
 * inside AvaChess or any host web application.
 */
export const AvaPlayer = React.forwardRef<AvaPlayerHandle, AvaPlayerProps>(
  function AvaPlayer({ character, autoBlink = true, className, onStatusChange }, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const engineRef = useRef<AvaPlayerEngine | null>(null);
    const statusCbRef = useRef(onStatusChange);
    statusCbRef.current = onStatusChange;

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const engine = new AvaPlayerEngine(canvas, character, {
        autoBlink,
        onStatusChange: (s) => statusCbRef.current?.(s),
      });
      engineRef.current = engine;
      statusCbRef.current?.(engine.getStatus());

      return () => {
        engine.dispose();
        engineRef.current = null;
      };
      // Re-instantiate only if character.id or autoBlink changes
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [character.id, autoBlink]);

    // If poses/transitions/expressions of the same character update live, refresh the engine
    useEffect(() => {
      if (engineRef.current && engineRef.current.getStatus().characterName === character.name) {
        // Keep current pose smoothly when character edits happen in studio
      }
    }, [character]);

    useImperativeHandle(
      ref,
      () => ({
        send: (cmd) => engineRef.current?.send(cmd),
        getStatus: () => engineRef.current?.getStatus() ?? null,
      }),
      []
    );

    return (
      <canvas
        ref={canvasRef}
        className={className ?? 'w-full h-full object-contain block'}
        aria-label={`Ava Player – ${character.name}`}
      />
    );
  }
);
