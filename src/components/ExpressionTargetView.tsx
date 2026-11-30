import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus, RefreshCw, RotateCcw, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import { BasePose, EmotionExpression } from '../types/studio';
import {
  deleteExpressionTargetImage,
  getCachedExpressionImage,
  loadExpressionImage,
  saveExpressionTargetImage,
  subscribeExpressionImages,
} from '../storage/expressionImageStore';

/**
 * React hook returning the data URL for an expression target image stored in IndexedDB / Firestore.
 * Updates automatically when the image is uploaded, replaced, deleted, or hydrated from Firestore.
 */
export function useExpressionImage(imageId?: string, projectId?: string): string | null {
  const [dataUrl, setDataUrl] = useState<string | null>(() => {
    if (!imageId) return null;
    const cached = getCachedExpressionImage(imageId);
    return cached ?? null;
  });

  useEffect(() => {
    if (!imageId) {
      setDataUrl(null);
      return;
    }

    let cancelled = false;
    const syncFromCache = () => {
      const cached = getCachedExpressionImage(imageId);
      if (cached !== undefined && !cancelled) {
        setDataUrl(cached);
      }
    };

    syncFromCache();
    const unsub = subscribeExpressionImages(syncFromCache);

    if (getCachedExpressionImage(imageId) === undefined) {
      void loadExpressionImage(imageId, projectId).then((loaded) => {
        if (!cancelled) {
          setDataUrl(loaded);
        }
      });
    }

    return () => {
      cancelled = true;
      unsub();
    };
  }, [imageId, projectId]);

  return dataUrl;
}

export interface ExpressionTargetViewProps {
  pose: BasePose;
  expression: EmotionExpression | null;
  onUpdateExpression: (patch: Partial<EmotionExpression>) => void;
  /** Optional fixed square size in pixels; omit to fill container width with aspect-square */
  size?: number;
  /** Show compact registration controls (Skala, X, Y, Tilbakestill). Default true. */
  showRegistration?: boolean;
  /** Optional synced zoom level (1 = 100%) */
  viewZoom?: number;
  /** Optional synced pan offset in normalized fractions of viewport width/height */
  viewPan?: { x: number; y: number };
  /** Optional callback when user scrolls to zoom inside the target view */
  onViewZoomChange?: (zoom: number) => void;
  /** Optional callback when user drags to pan inside the target view */
  onViewPanChange?: (pan: { x: number; y: number }) => void;
  /** Optional projectId for background Firestore sync on upload/delete */
  projectId?: string;
  onNotify?: (msg: string) => void;
}

const DEFAULT_REGISTRATION = { scale: 1, offsetX: 0, offsetY: 0 };

export const ExpressionTargetView: React.FC<ExpressionTargetViewProps> = ({
  pose,
  expression,
  onUpdateExpression,
  size,
  showRegistration = true,
  viewZoom = 1,
  viewPan = { x: 0, y: 0 },
  onViewZoomChange,
  onViewPanChange,
  projectId,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(null);

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [regOpen, setRegOpen] = useState(false);

  const targetImage = expression?.targetImage;
  const imageUrl = useExpressionImage(targetImage?.imageId, projectId);
  const reg = targetImage?.registration ?? DEFAULT_REGISTRATION;

  const handleFile = useCallback(
    async (file: File) => {
      if (!expression) return;
      if (!file.type.startsWith('image/')) {
        onNotify?.('Velg en bildefil (PNG, JPG eller WebP).');
        return;
      }
      setIsUploading(true);
      try {
        const saved = await saveExpressionTargetImage(pose.id, expression.id, file, projectId);
        onUpdateExpression({ targetImage: saved });
        onNotify?.(`Målbilde lagret for «${expression.name}».`);
      } catch (err) {
        onNotify?.(
          `Kunne ikke lagre målbilde: ${err instanceof Error ? err.message : 'Ukjent feil'}`
        );
      } finally {
        setIsUploading(false);
      }
    },
    [expression, onNotify, onUpdateExpression, pose.id, projectId]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
    e.target.value = '';
  };

  const handleRemove = () => {
    if (!expression || !targetImage) return;
    const oldId = targetImage.imageId;
    onUpdateExpression({ targetImage: undefined });
    void deleteExpressionTargetImage(oldId, projectId);
    onNotify?.(`Målbilde fjernet for «${expression.name}».`);
  };

  const updateRegistration = (patch: Partial<{ scale: number; offsetX: number; offsetY: number }>) => {
    if (!targetImage) return;
    onUpdateExpression({
      targetImage: {
        ...targetImage,
        registration: {
          ...reg,
          ...patch,
        },
      },
    });
  };

  const resetRegistration = () => {
    if (!targetImage) return;
    onUpdateExpression({
      targetImage: {
        ...targetImage,
        registration: { ...DEFAULT_REGISTRATION },
      },
    });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!onViewZoomChange || !imageUrl) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.max(1, Math.min(4, Number((viewZoom * factor).toFixed(3))));
    onViewZoomChange(nextZoom);
    if (nextZoom <= 1.001 && onViewPanChange) {
      onViewPanChange({ x: 0, y: 0 });
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!onViewPanChange || !imageUrl || viewZoom <= 1.01) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: viewPan.x,
      panY: viewPan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragStartRef.current || !onViewPanChange || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = (e.clientX - dragStartRef.current.clientX) / (rect.width * viewZoom);
    const dy = (e.clientY - dragStartRef.current.clientY) / (rect.height * viewZoom);
    const maxPan = Math.max(0, (viewZoom - 1) / (2 * viewZoom));
    const nextX = Math.max(-maxPan, Math.min(maxPan, dragStartRef.current.panX + dx));
    const nextY = Math.max(-maxPan, Math.min(maxPan, dragStartRef.current.panY + dy));
    onViewPanChange({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragStartRef.current) {
      dragStartRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const hasCustomRegistration =
    Math.abs(reg.scale - 1) > 0.001 ||
    Math.abs(reg.offsetX) > 0.001 ||
    Math.abs(reg.offsetY) > 0.001;

  const headerLabel = expression
    ? `«${pose.label} · ${expression.name}»`
    : `«${pose.label} · Ingen uttrykk»`;

  return (
    <div
      className="flex flex-col rounded-2xl border border-slate-800 bg-slate-950/90 overflow-hidden shadow-xl"
      style={size ? { width: size } : undefined}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/80 bg-slate-900/70">
        <div className="min-w-0 flex items-center gap-1.5">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
          <span className="text-[11px] font-semibold text-slate-200 truncate" title={headerLabel}>
            {headerLabel}
          </span>
        </div>

        {expression && (
          <div className="flex items-center gap-1 shrink-0">
            {targetImage && showRegistration && (
              <button
                type="button"
                onClick={() => setRegOpen((v) => !v)}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition ${
                  regOpen || hasCustomRegistration
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
                title="Justering av målbilde (skala, X, Y)"
              >
                <SlidersHorizontal className="w-3 h-3" />
                Juster
              </button>
            )}
            {targetImage && (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                  title="Bytt målbilde"
                >
                  <RefreshCw className="w-3 h-3" />
                  Bytt
                </button>
                <button
                  type="button"
                  onClick={handleRemove}
                  disabled={isUploading}
                  className="inline-flex items-center p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition"
                  title="Fjern målbilde"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Viewport */}
      <div
        ref={viewportRef}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative w-full aspect-square bg-[#0B0F17] overflow-hidden select-none ${
          isDraggingFile ? 'ring-2 ring-inset ring-cyan-400 bg-cyan-950/30' : ''
        } ${imageUrl && viewZoom > 1.01 && onViewPanChange ? 'cursor-grab active:cursor-grabbing' : ''}`}
        style={size ? { width: size, height: size } : undefined}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileInputChange}
          className="hidden"
        />

        {imageUrl ? (
          <div
            className="w-full h-full flex items-center justify-center origin-center transition-transform duration-75"
            style={{
              transform: `scale(${viewZoom.toFixed(4)}) translate(${(viewPan.x * 100).toFixed(2)}%, ${(viewPan.y * 100).toFixed(2)}%)`,
            }}
          >
            <img
              src={imageUrl}
              alt={headerLabel}
              draggable={false}
              className="w-full h-full object-contain origin-center pointer-events-none"
              style={{
                transform: `translate(${(reg.offsetX * 100).toFixed(2)}%, ${(reg.offsetY * 100).toFixed(2)}%) scale(${reg.scale.toFixed(4)})`,
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            disabled={!expression || isUploading}
            onClick={() => fileInputRef.current?.click()}
            className="w-full h-full flex flex-col items-center justify-center gap-2.5 p-6 text-center text-slate-400 hover:text-slate-200 hover:bg-slate-900/50 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <div className="w-11 h-11 rounded-2xl bg-slate-900 border border-slate-700/80 flex items-center justify-center text-cyan-400">
              {isUploading ? (
                <RefreshCw className="w-5 h-5 animate-spin" />
              ) : (
                <ImagePlus className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1 max-w-[240px]">
              <p className="text-xs font-semibold text-slate-200">
                {isUploading
                  ? 'Komprimerer og lagrer…'
                  : expression
                    ? `Last opp målbilde for ${expression.name}`
                    : 'Velg et uttrykk først'}
              </p>
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Dra og slipp bilde hit, eller klikk for å velge fil. Lagres som WebP lokalt og i sky.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-medium text-slate-200">
              <Upload className="w-3 h-3 text-cyan-400" />
              Velg målbilde
            </span>
          </button>
        )}

        {isDraggingFile && (
          <div className="absolute inset-0 bg-cyan-950/60 backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
            <div className="px-3 py-2 rounded-xl bg-slate-900/90 border border-cyan-400/60 text-xs font-semibold text-cyan-200">
              Slipp for å lagre målbilde
            </div>
          </div>
        )}
      </div>

      {/* Compact registration panel */}
      {showRegistration && targetImage && regOpen && (
        <div className="px-3 py-2.5 border-t border-slate-800 bg-slate-900/80 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Justering av målbilde
            </span>
            <button
              type="button"
              onClick={resetRegistration}
              className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-cyan-300 transition"
            >
              <RotateCcw className="w-3 h-3" />
              Tilbakestill
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-0.5">
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span>Skala</span>
                <span className="font-mono text-slate-200">{Math.round(reg.scale * 100)} %</span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.4}
                step={0.005}
                value={reg.scale}
                onChange={(e) => updateRegistration({ scale: Number(e.target.value) })}
                className="w-full accent-cyan-400 h-1.5"
              />
            </label>

            <label className="space-y-0.5">
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span>X</span>
                <span className="font-mono text-slate-200">
                  {reg.offsetX >= 0 ? '+' : ''}
                  {(reg.offsetX * 100).toFixed(1)} %
                </span>
              </div>
              <input
                type="range"
                min={-0.25}
                max={0.25}
                step={0.002}
                value={reg.offsetX}
                onChange={(e) => updateRegistration({ offsetX: Number(e.target.value) })}
                className="w-full accent-cyan-400 h-1.5"
              />
            </label>

            <label className="space-y-0.5">
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span>Y</span>
                <span className="font-mono text-slate-200">
                  {reg.offsetY >= 0 ? '+' : ''}
                  {(reg.offsetY * 100).toFixed(1)} %
                </span>
              </div>
              <input
                type="range"
                min={-0.25}
                max={0.25}
                step={0.002}
                value={reg.offsetY}
                onChange={(e) => updateRegistration({ offsetY: Number(e.target.value) })}
                className="w-full accent-cyan-400 h-1.5"
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
