import React, { useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Layers,
  Lock,
  PenTool,
  Plus,
  Shield,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  BasePose,
  BlendshapeKey,
  BlendshapeValues,
  BrowRangeConfig,
  ElementParentTarget,
  ElementTextureSource,
  EyeSide,
  SceneElement,
  Vec2,
} from '../types/studio';
import { clamp } from '../engine/mathMesh';
import { DEFAULT_BROW_RANGE } from '../engine/elementRenderer';
import { getSortedKeyforms, isOpenVectorElement, LASH_BOOSTER_MIN_Z } from '../engine/elementMesh';

interface ElementInspectorPanelProps {
  pose: BasePose;
  selectedElement: SceneElement | null;
  activeKeyformId: string | null;
  selectedPointId: string | null;
  currentT: number;
  isDrawing: boolean;
  onSelectElement: (id: string) => void;
  onStartDrawElement: () => void;
  onSelectKeyform: (keyformId: string, t: number) => void;
  onAddIntermediateKeyform: () => void;
  onRemoveIntermediateKeyform: (keyformId: string) => void;
  onSyncKeyformsToAll?: () => void;
  onUpdateElement: (
    elementId: string,
    updater: (el: SceneElement) => SceneElement,
    recordHistory?: boolean
  ) => void;
  onMoveElementZ: (elementId: string, direction: 'up' | 'down') => void;
  /** New layer order, front-most first. Parent reassigns the existing Z values in that order. */
  onReorderElements?: (idsTopDown: string[]) => void;
  /** Brow max-range test preview (shared with the ArtMesh canvas) */
  previewBrowValues?: Partial<BlendshapeValues> | null;
  onPreviewBrowValues?: (values: Partial<BlendshapeValues> | null, mode?: 'anim' | 'max') => void;
  /** 0 = normal (rest), 1 = max; animates while a Test runs */
  previewBrowPhase?: number;
  /** Set by the side tags (Venstre/Høyre) at the top of the inspector: both pressed = edit both brows alike */
  browRangeLinked?: boolean;
  onDuplicateElement: (elementId: string) => void;
  onDeleteElement: (elementId: string) => void;
  onInsertPointOnSelectedEdge: () => void;
  onRemoveSelectedPoint: () => void;
  onToggleLockSelectedPoint: () => void;
  onUpdateSelectedPointCoords: (pos: Vec2) => void;
}

const TEXTURE_SOURCE_LABELS: { id: ElementTextureSource; label: string }[] = [
  { id: 'poseReference', label: 'Original Pose A (uendret referanse)' },
  { id: 'vectorLash', label: 'Lash Booster (vektor-øyevipper)' },
  { id: 'targetExpression', label: 'Målbilde fra uttrykksbibliotek' },
  { id: 'customImage', label: 'Eget redigerbart teksturlag (PNG/WebP)' },
  { id: 'localSkinReconstruction', label: 'Lokal hudrekonstruksjon (separat lag)' },
];

export function ElementInspectorPanel({
  pose,
  selectedElement,
  activeKeyformId,
  selectedPointId,
  currentT,
  isDrawing,
  onSelectElement,
  onStartDrawElement,
  onSelectKeyform,
  onAddIntermediateKeyform,
  onRemoveIntermediateKeyform,
  onSyncKeyformsToAll,
  onUpdateElement,
  onMoveElementZ,
  onReorderElements,
  previewBrowValues,
  onPreviewBrowValues,
  previewBrowPhase = 1,
  browRangeLinked = true,
  onDuplicateElement,
  onDeleteElement,
  onInsertPointOnSelectedEdge,
  onRemoveSelectedPoint,
  onToggleLockSelectedPoint,
  onUpdateSelectedPointCoords,
}: ElementInspectorPanelProps) {
  const customTexInputRef = useRef<HTMLInputElement | null>(null);

  // Highest Z-index displayed on top of the layer stack
  const layersTopDown = [...(pose.rig.elements ?? [])].sort((a, b) => b.zIndex - a.zIndex);
  const [layersOpen, setLayersOpen] = React.useState(false);
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [dropIdx, setDropIdx] = React.useState<number | null>(null);
  const handleDropAt = (targetIdx: number) => {
    if (!dragId || !onReorderElements) return;
    const ids = layersTopDown.map((e) => e.id).filter((id) => id !== dragId);
    const fromIdx = layersTopDown.findIndex((e) => e.id === dragId);
    const insertAt = targetIdx > fromIdx ? targetIdx - 1 : targetIdx;
    ids.splice(Math.max(0, Math.min(ids.length, insertAt)), 0, dragId);
    onReorderElements(ids);
  };

  const sortedKeyforms = selectedElement ? getSortedKeyforms(selectedElement) : [];
  const activeKf =
    (activeKeyformId ? sortedKeyforms.find((k) => k.id === activeKeyformId) : undefined) ??
    sortedKeyforms[0] ??
    null;

  const selectedPtMeta =
    selectedElement && selectedPointId
      ? selectedElement.points.find((p) => p.id === selectedPointId) ?? null
      : null;
  const selectedPtPos =
    selectedPtMeta && activeKf ? activeKf.positions[selectedPtMeta.id] ?? null : null;

  const higherZElements = selectedElement
    ? layersTopDown.filter((e) => e.id !== selectedElement.id && e.zIndex > selectedElement.zIndex)
    : [];

  const movableElements = selectedElement
    ? layersTopDown.filter(
        (e) => e.id !== selectedElement.id && e.textureSource !== 'localSkinReconstruction'
      )
    : [];

  const handleUploadCustomTexture = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedElement) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      onUpdateElement(
        selectedElement.id,
        (el) => ({
          ...el,
          textureSource: 'customImage',
          customTextureUrl: dataUrl,
        }),
        true
      );
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const canAddIntermediate =
    selectedElement !== null &&
    currentT > 0.05 &&
    currentT < 0.95 &&
    !sortedKeyforms.some((k) => Math.abs(k.t - currentT) < 0.03);

  return (
    <div className="space-y-5">
      {/* Element layer stack (Elementlag), collapsed by default */}
      <section className="space-y-2.5 pb-4 border-b border-white/[0.08]">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setLayersOpen((o) => !o)}
            aria-expanded={layersOpen}
            className="text-[13px] font-semibold text-[#F1F4F8] flex items-center gap-1.5 hover:text-white"
          >
            <span
              className="inline-block w-3 text-[10px] text-[#8E97A8] transition-transform"
              style={{ transform: layersOpen ? 'rotate(90deg)' : undefined }}
              aria-hidden="true"
            >
              ▶
            </span>
            <Layers className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
            Elementlag
            <span className="text-[11px] font-normal text-[#8E97A8]">({layersTopDown.length})</span>
          </button>
          <button
            type="button"
            onClick={onStartDrawElement}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded border transition-colors whitespace-nowrap ${
              isDrawing
                ? 'bg-[#E59A3C] text-[#0B0D11] border-[#E59A3C]'
                : 'bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border-white/[0.1]'
            }`}
          >
            <PenTool className="w-3 h-3" aria-hidden="true" />
            Nytt element
          </button>
        </div>

        {layersOpen && (<>
        <p className="text-[11px] text-[#8E97A8] leading-snug">
          Elementlag: øverste lag tegnes forrest. Dra et lag opp eller ned, eller bruk pilene. Originalillustrasjonen (med øyne og munn) ligger alltid nederst.
        </p>

        <div className="space-y-1 max-h-[210px] overflow-y-auto pr-0.5">
          {layersTopDown.map((el, idx) => {
            const isSel = selectedElement?.id === el.id;
            return (
              <div
                key={el.id}
                draggable={Boolean(onReorderElements)}
                onDragStart={(e) => {
                  setDragId(el.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
                  setDropIdx(e.clientY < r.top + r.height / 2 ? idx : idx + 1);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dropIdx !== null) handleDropAt(dropIdx);
                  setDragId(null);
                  setDropIdx(null);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setDropIdx(null);
                }}
                style={{
                  boxShadow:
                    dragId && dropIdx === idx
                      ? 'inset 0 2px 0 #E59A3C'
                      : dragId && dropIdx === idx + 1 && idx === layersTopDown.length - 1
                        ? 'inset 0 -2px 0 #E59A3C'
                        : undefined,
                  opacity: dragId === el.id ? 0.5 : undefined,
                }}
                onClick={() => onSelectElement(el.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectElement(el.id);
                  }
                }}
                className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[12px] cursor-pointer transition-colors ${
                  isSel
                    ? 'bg-[#191D26] border-[#E59A3C]/70 text-[#F1F4F8]'
                    : 'bg-[#0B0D11] border-white/[0.06] text-[#F1F4F8]/80 hover:border-white/[0.16]'
                }`}
              >
                <span
                  title={`Lag ${idx + 1} av ${layersTopDown.length} (1 = forrest). Dra for å flytte.`}
                  className={`w-6 shrink-0 text-[10.5px] font-mono tabular-nums cursor-grab ${
                    el.zLockedAboveEyelid ? 'text-[#F472B6] font-semibold' : 'text-[#8E97A8]'
                  }`}
                >
                  ⋮⋮{idx + 1}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium leading-tight">{el.name}</div>
                  <div className="text-[10.5px] text-[#8E97A8] font-mono tabular-nums">
                    {el.points.length} pkt ·{' '}
                    {el.textureSource === 'vectorLash'
                      ? 'Lash Booster (låst øverst)'
                      : el.textureSource === 'localSkinReconstruction'
                        ? 'Hud-lag'
                        : el.protected
                          ? 'Beskyttet'
                          : 'ArtMesh'}
                  </div>
                </div>

                <div
                  className="flex items-center gap-0.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onMoveElementZ(el.id, 'up')}
                    disabled={idx === 0}
                    title="Flytt ett lag frem"
                    aria-label="Flytt lenger frem"
                    className="p-1 text-[#8E97A8] hover:text-[#F1F4F8] disabled:opacity-25 rounded"
                  >
                    <ArrowUp className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onMoveElementZ(el.id, 'down')}
                    disabled={idx === layersTopDown.length - 1}
                    title="Flytt ett lag bak"
                    aria-label="Flytt lenger bak"
                    className="p-1 text-[#8E97A8] hover:text-[#F1F4F8] disabled:opacity-25 rounded"
                  >
                    <ArrowDown className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateElement(el.id, (prev) => ({ ...prev, visible: !prev.visible }), true)
                    }
                    title={el.visible ? 'Skjul lag' : 'Vis lag'}
                    aria-label={el.visible ? 'Skjul lag' : 'Vis lag'}
                    className={`p-1 rounded ${
                      el.visible ? 'text-[#8E97A8] hover:text-[#F1F4F8]' : 'text-[#EF4444]'
                    }`}
                  >
                    {el.visible ? (
                      <Eye className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <EyeOff className="w-3 h-3" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateElement(el.id, (prev) => ({ ...prev, locked: !prev.locked }), true)
                    }
                    title={el.locked ? 'Lås opp lag' : 'Lås lag'}
                    aria-label={el.locked ? 'Lås opp lag' : 'Lås lag'}
                    className={`p-1 rounded ${
                      el.locked ? 'text-[#E59A3C]' : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                    }`}
                  >
                    {el.locked ? (
                      <Lock className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <Unlock className="w-3 h-3" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        </>)}
      </section>

      {/* Selected Element Properties */}
      {selectedElement && (
        <>
          <section className="space-y-3 pb-4 border-b border-white/[0.08]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-semibold text-[#F1F4F8]">Valgt element</h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onDuplicateElement(selectedElement.id)}
                  title="Dupliser element"
                  aria-label="Dupliser element"
                  className="p-1 text-[#8E97A8] hover:text-[#F1F4F8] rounded hover:bg-white/[0.06]"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteElement(selectedElement.id)}
                  disabled={selectedElement.protected}
                  title={
                    selectedElement.protected
                      ? 'Fjern beskyttelse før sletting'
                      : 'Slett element'
                  }
                  aria-label="Slett element"
                  className="p-1 text-[#8E97A8] hover:text-[#EF4444] disabled:opacity-30 rounded hover:bg-[#EF4444]/10"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#8E97A8]">Navn</span>
              <input
                type="text"
                value={selectedElement.name}
                onChange={(e) =>
                  onUpdateElement(
                    selectedElement.id,
                    (el) => ({ ...el, name: e.target.value }),
                    false
                  )
                }
                className="w-full px-2.5 py-1.5 text-[12.5px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
              />
            </label>

            {/* Texture / Image layer source */}
            <label className="block space-y-1">
              <span className="text-[11px] text-[#8E97A8]">Bilde- og teksturlag</span>
              <select
                value={selectedElement.textureSource}
                onChange={(e) => {
                  const nextSrc = e.target.value as ElementTextureSource;
                  onUpdateElement(
                    selectedElement.id,
                    (el) => ({
                      ...el,
                      textureSource: nextSrc,
                      zLockedAboveEyelid: nextSrc === 'vectorLash' ? true : false,
                      zIndex:
                        nextSrc === 'vectorLash'
                          ? Math.max(LASH_BOOSTER_MIN_Z, el.zIndex)
                          : el.zIndex,
                      vectorStyle:
                        nextSrc === 'vectorLash'
                          ? el.vectorStyle ?? {
                              strokeWidthPx: 8.5,
                              strokeColor: '#130A08',
                              closedPath: false,
                              followEyeBlink: 'none',
                            }
                          : el.vectorStyle,
                      targetExpressionId:
                        nextSrc === 'targetExpression'
                          ? el.targetExpressionId || pose.targetExpressions[0]?.id
                          : el.targetExpressionId,
                    }),
                    true
                  );
                }}
                className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
              >
                {TEXTURE_SOURCE_LABELS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            {selectedElement.textureSource === 'targetExpression' && (
              <label className="block space-y-1">
                <span className="text-[11px] text-[#8E97A8]">Kildeuttrykk</span>
                <select
                  value={selectedElement.targetExpressionId ?? ''}
                  onChange={(e) =>
                    onUpdateElement(
                      selectedElement.id,
                      (el) => ({ ...el, targetExpressionId: e.target.value }),
                      true
                    )
                  }
                  className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                >
                  {pose.targetExpressions.map((exp) => (
                    <option key={exp.id} value={exp.id}>
                      {exp.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {selectedElement.textureSource === 'customImage' && (
              <div>
                <input
                  ref={customTexInputRef}
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  onChange={handleUploadCustomTexture}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => customTexInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.1] rounded-md transition-colors"
                >
                  <Upload className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  {selectedElement.customTextureUrl
                    ? 'Bytt eget teksturlag'
                    : 'Last opp eget teksturlag (PNG/WebP)'}
                </button>
              </div>
            )}

            {selectedElement.textureSource === 'vectorLash' && (
              <div className="space-y-2.5 p-2.5 bg-[#0B0D11] border border-[#F472B6]/35 rounded-md">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#F472B6]">Lash Booster (vektorlag)</span>
                  <span className="font-mono text-[10px] text-[#F472B6]">
                    låst over øyelokk
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="text-[#8E97A8]">Pensel-tykkelse</span>
                    <span className="font-mono tabular-nums text-[#F1F4F8]">
                      {(selectedElement.vectorStyle?.strokeWidthPx ?? 8.5).toFixed(1)} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.5}
                    max={18}
                    step={0.5}
                    value={selectedElement.vectorStyle?.strokeWidthPx ?? 8.5}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      onUpdateElement(
                        selectedElement.id,
                        (el) => ({
                          ...el,
                          zIndex: Math.max(LASH_BOOSTER_MIN_Z, el.zIndex),
                          zLockedAboveEyelid: true,
                          vectorStyle: {
                            strokeWidthPx: val,
                            strokeColor: el.vectorStyle?.strokeColor ?? '#130A08',
                            closedPath: el.vectorStyle?.closedPath ?? false,
                            followEyeBlink: el.vectorStyle?.followEyeBlink ?? 'none',
                          },
                        }),
                        false
                      );
                    }}
                    className="studio-slider w-full"
                  />
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8E97A8]">Følg øyeblunk</span>
                  <select
                    value={selectedElement.vectorStyle?.followEyeBlink ?? 'none'}
                    onChange={(e) => {
                      const side = e.target.value as EyeSide | 'none';
                      onUpdateElement(
                        selectedElement.id,
                        (el) => ({
                          ...el,
                          vectorStyle: {
                            strokeWidthPx: el.vectorStyle?.strokeWidthPx ?? 8.5,
                            strokeColor: el.vectorStyle?.strokeColor ?? '#130A08',
                            closedPath: el.vectorStyle?.closedPath ?? false,
                            followEyeBlink: side,
                          },
                          driver:
                            side === 'right'
                              ? { type: 'blendshape', blendshapeKey: 'eyeBlinkRight' }
                              : side === 'left'
                                ? { type: 'blendshape', blendshapeKey: 'eyeBlinkLeft' }
                                : { type: 'none' },
                        }),
                        true
                      );
                    }}
                    className="w-full px-2 py-1 text-[11.5px] bg-[#12151C] border border-white/[0.1] rounded text-[#F1F4F8] focus:outline-none focus:border-[#F472B6]"
                  >
                    <option value="right">Høyre øye (venstre i bilde)</option>
                    <option value="left">Venstre øye (høyre i bilde)</option>
                    <option value="none">Ingen (statisk)</option>
                  </select>
                </label>
              </div>
            )}

            {/* Feather & Opacity sliders */}
            <div className="space-y-2 pt-1">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="text-[#8E97A8]">Kantmykhet (feather)</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {selectedElement.featherPx.toFixed(1)} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={6}
                  step={0.2}
                  value={selectedElement.featherPx}
                  onChange={(e) =>
                    onUpdateElement(
                      selectedElement.id,
                      (el) => ({ ...el, featherPx: parseFloat(e.target.value) }),
                      false
                    )
                  }
                  className="studio-slider w-full"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="text-[#8E97A8]">Transparens (opasitet)</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {Math.round(selectedElement.opacity * 100)} %
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={selectedElement.opacity}
                  onChange={(e) =>
                    onUpdateElement(
                      selectedElement.id,
                      (el) => ({ ...el, opacity: parseFloat(e.target.value) }),
                      false
                    )
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Protect & Lock toggles */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  onUpdateElement(
                    selectedElement.id,
                    (el) => ({ ...el, protected: !el.protected }),
                    true
                  )
                }
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium rounded-md border transition-colors ${
                  selectedElement.protected
                    ? 'bg-[#22C55E]/15 text-[#34D399] border-[#22C55E]/40'
                    : 'bg-[#191D26] text-[#8E97A8] border-white/[0.08] hover:text-[#F1F4F8]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                {selectedElement.protected ? 'Beskyttet' : 'Beskytt'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateElement(
                    selectedElement.id,
                    (el) => ({ ...el, locked: !el.locked }),
                    true
                  )
                }
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium rounded-md border transition-colors ${
                  selectedElement.locked
                    ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/40'
                    : 'bg-[#191D26] text-[#8E97A8] border-white/[0.08] hover:text-[#F1F4F8]'
                }`}
              >
                {selectedElement.locked ? (
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {selectedElement.locked ? 'Låst lag' : 'Lås lag'}
              </button>
            </div>

            {/* Exclude higher-Z foreground elements from texture sampling */}
            {higherZElements.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-[11px] text-[#8E97A8] block">
                  Ekskluder overliggende lag fra tekstur
                </span>
                <div className="space-y-1">
                  {higherZElements.map((hi) => {
                    const checked = selectedElement.excludeElementIds.includes(hi.id);
                    return (
                      <label
                        key={hi.id}
                        className="flex items-center justify-between text-[11.5px] text-[#F1F4F8]/90 cursor-pointer"
                      >
                        <span className="truncate pr-2">{hi.name}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            onUpdateElement(
                              selectedElement.id,
                              (el) => ({
                                ...el,
                                excludeElementIds: checked
                                  ? el.excludeElementIds.filter((x) => x !== hi.id)
                                  : [...el.excludeElementIds, hi.id],
                              }),
                              true
                            )
                          }
                          className="accent-[#E59A3C] w-3.5 h-3.5 rounded shrink-0"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Conditional reveal for localSkinReconstruction */}
            {selectedElement.textureSource === 'localSkinReconstruction' &&
              movableElements.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <span className="text-[11px] text-[#8E97A8] block">
                    Aktiver hudlag når element beveges
                  </span>
                  <div className="space-y-1">
                    {movableElements.map((mv) => {
                      const checked = selectedElement.revealWhenElementIds.includes(mv.id);
                      return (
                        <label
                          key={mv.id}
                          className="flex items-center justify-between text-[11.5px] text-[#F1F4F8]/90 cursor-pointer"
                        >
                          <span className="truncate pr-2">{mv.name}</span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              onUpdateElement(
                                selectedElement.id,
                                (el) => ({
                                  ...el,
                                  revealWhenElementIds: checked
                                    ? el.revealWhenElementIds.filter((x) => x !== mv.id)
                                    : [...el.revealWhenElementIds, mv.id],
                                }),
                                true
                              )
                            }
                            className="accent-[#E59A3C] w-3.5 h-3.5 rounded shrink-0"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

            {/* Micromimicry parameter driver */}
            <label className="block space-y-1 pt-1">
              <span className="text-[11px] text-[#8E97A8]">Kobling til Mikromimikk</span>
              <select
                value={
                  selectedElement.driver.type === 'blendshape'
                    ? `bs:${selectedElement.driver.blendshapeKey ?? ''}`
                    : selectedElement.driver.type
                }
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateElement(
                    selectedElement.id,
                    (el) => {
                      if (val === 'none' || val === 'browRight' || val === 'browLeft') {
                        return { ...el, driver: { type: val, browRange: el.driver.browRange } };
                      }
                      const key = val.replace(/^bs:/, '') as BlendshapeKey;
                      return { ...el, driver: { type: 'blendshape', blendshapeKey: key } };
                    },
                    true
                  );
                }}
                className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
              >
                <option value="none">Ingen (statisk forgrunn / rekonstruksjon)</option>
                <option value="browRight">Høyre bryn (bryn ned + indre/ytre løft)</option>
                <option value="browLeft">Venstre bryn (bryn ned + indre/ytre løft)</option>
                {pose.retargeting.map((cfg) => (
                  <option key={cfg.key} value={`bs:${cfg.key}`}>
                    Parameter: {cfg.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Brow max range (Maks utslag): calibrated here, used by Mikromimikk and Player at value 1.0 */}
            {(selectedElement.driver.type === 'browRight' || selectedElement.driver.type === 'browLeft') && (() => {
              const range = { ...DEFAULT_BROW_RANGE, ...(selectedElement.driver.browRange ?? {}) };
              const browIds = (pose.rig.elements ?? [])
                .filter((x) => x.driver.type === 'browRight' || x.driver.type === 'browLeft')
                .map((x) => x.id);
              const setRange = (key: keyof BrowRangeConfig, v: number, commit: boolean) => {
                const targets = browRangeLinked ? browIds : [selectedElement.id];
                for (const id of targets) {
                  onUpdateElement(
                    id,
                    (el) => ({
                      ...el,
                      driver: {
                        ...el.driver,
                        browRange: { ...DEFAULT_BROW_RANGE, ...(el.driver.browRange ?? {}), [key]: v },
                      },
                    }),
                    commit
                  );
                }
              };
              const rows: Array<{
                key: keyof BrowRangeConfig;
                label: string;
                max: number;
                test: Partial<BlendshapeValues>;
              }> = [
                { key: 'innerLift', label: 'Indre bryn opp', max: 0.08, test: { browInnerUp: 1 } },
                { key: 'outerLift', label: 'Ytre bryn opp', max: 0.08, test: { browOuterUpLeft: 1, browOuterUpRight: 1 } },
                { key: 'extraDown', label: 'Bryn ned (ekstra etter Mål 100 %)', max: 0.1, test: { browDownLeft: 1, browDownRight: 1 } },
                { key: 'curve', label: 'Brynkurve (S-form)', max: 0.08, test: { browCurve: 1 } },
              ];
              const isTesting = (test: Partial<BlendshapeValues>) =>
                !!previewBrowValues &&
                Object.keys(test).every((k) => (previewBrowValues as Record<string, number>)[k] === 1) &&
                Object.keys(previewBrowValues).length === Object.keys(test).length;
              return (
                <div className="space-y-2 p-2.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#F1F4F8]">Maks utslag (bryn)</span>
                    <span className="text-[10.5px] text-[#E59A3C]">
                      {browRangeLinked ? 'Begge bryn' : 'Bare dette brynet'}
                    </span>
                  </div>
                  <p className="text-[10.5px] text-[#6B7385] leading-snug">
                    Hvor langt brynet flytter seg når parameteren står på 100 % i Mikromimikk. «Test» veksler brynet
                    mellom normal (i ro) og maks for akkurat den justeringen. Mens du drar en glidebryter står
                    brynet på maks.
                  </p>
                  {previewBrowValues && (
                    <div className="flex items-center gap-2 text-[10.5px] text-[#8E97A8]">
                      <span>Normal</span>
                      <div className="relative flex-1 h-1.5 rounded bg-white/[0.08]">
                        <div
                          className="absolute top-0 left-0 h-1.5 rounded bg-[#E59A3C]"
                          style={{ width: `${Math.round(previewBrowPhase * 100)}%` }}
                        />
                      </div>
                      <span>Maks</span>
                    </div>
                  )}
                  {rows.map((row) => {
                    const testing = isTesting(row.test);
                    return (
                      <div key={row.key} className="space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#F1F4F8]/90 truncate">{row.label}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono tabular-nums text-[#F1F4F8]">
                              {(range[row.key] * 100).toFixed(1)} %
                            </span>
                            <button
                              type="button"
                              onClick={() => onPreviewBrowValues?.(testing ? null : row.test, 'anim')}
                              className={`px-1.5 py-0.5 text-[10px] rounded border ${
                                testing
                                  ? 'bg-[#E59A3C] text-[#0B0D11] border-[#E59A3C]'
                                  : 'text-[#8E97A8] border-white/[0.12] hover:text-[#F1F4F8]'
                              }`}
                            >
                              {testing ? 'Stopp' : 'Test'}
                            </button>
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={row.max}
                          step={0.001}
                          value={range[row.key]}
                          onChange={(e) => {
                            setRange(row.key, Number(e.target.value), false);
                            // Show the motion while dragging so the change is visible right away
                            onPreviewBrowValues?.(row.test, 'max');
                          }}
                          onMouseUp={(e) => setRange(row.key, Number((e.target as HTMLInputElement).value), true)}
                          onDoubleClick={() => setRange(row.key, DEFAULT_BROW_RANGE[row.key], true)}
                          className="studio-slider w-full"
                          aria-label={`Maks utslag ${row.label}`}
                        />
                      </div>
                    );
                  })}
                  <p className="text-[10px] text-[#6B7385]">% av bildehøyden. Dobbeltklikk en glidebryter for standardverdi.</p>
                </div>
              );
            })()}

            {/* Parent-Child Binding (Layer Lock: e.g. eyelashes -> eyelid, catchlight -> iris, hair -> head) */}
            <div className="pt-2.5 border-t border-white/[0.06] space-y-2">
              <label className="block space-y-1">
                <span className="text-[11px] text-[#8E97A8]">Lås / følg forelder (Layer-kobling)</span>
                <select
                  value={selectedElement.parentBinding?.target ?? 'none'}
                  onChange={(e) => {
                    const target = e.target.value as ElementParentTarget;
                    onUpdateElement(
                      selectedElement.id,
                      (el) => ({
                        ...el,
                        parentBinding:
                          target === 'none'
                            ? undefined
                            : {
                                target,
                                parentElementId:
                                  target === 'element'
                                    ? el.parentBinding?.parentElementId ??
                                      layersTopDown.find((x) => x.id !== el.id)?.id
                                    : undefined,
                                followPosition: el.parentBinding?.followPosition ?? true,
                                zAnchor: el.parentBinding?.zAnchor ?? 'above',
                              },
                      }),
                      true
                    );
                  }}
                  className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                >
                  <option value="none">Ingen kobling (frittstående lag)</option>
                  <option value="head">Hode (følger hodebevegelse / tilt)</option>
                  <option value="eyelidRight">Øyelokk venstre (bilde)</option>
                  <option value="eyelidLeft">Øyelokk høyre (bilde)</option>
                  <option value="irisRight">Iris venstre (bilde – f.eks. lysrefleks)</option>
                  <option value="irisLeft">Iris høyre (bilde – f.eks. lysrefleks)</option>
                  <option value="element">Annet elementlag…</option>
                </select>
              </label>

              {selectedElement.parentBinding?.target === 'element' && (
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8E97A8]">Foreldrelag</span>
                  <select
                    value={selectedElement.parentBinding.parentElementId ?? ''}
                    onChange={(e) =>
                      onUpdateElement(
                        selectedElement.id,
                        (el) => ({
                          ...el,
                          parentBinding: el.parentBinding
                            ? { ...el.parentBinding, parentElementId: e.target.value }
                            : undefined,
                        }),
                        true
                      )
                    }
                    className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                  >
                    {layersTopDown
                      .filter((x) => x.id !== selectedElement.id)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              {selectedElement.parentBinding && selectedElement.parentBinding.target !== 'none' && (
                <label className="flex items-center justify-between text-[11.5px] text-[#F1F4F8]/90 cursor-pointer">
                  <span>Følg forelderens bevegelse automatisk</span>
                  <input
                    type="checkbox"
                    checked={selectedElement.parentBinding.followPosition}
                    onChange={(e) =>
                      onUpdateElement(
                        selectedElement.id,
                        (el) => ({
                          ...el,
                          parentBinding: el.parentBinding
                            ? { ...el.parentBinding, followPosition: e.target.checked }
                            : undefined,
                        }),
                        true
                      )
                    }
                    className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                  />
                </label>
              )}
            </div>
          </section>

          {/* Keyforms (Start 0%, Unlimited Custom Intermediates, Target 100%) */}
          <section className="space-y-2.5 pb-4 border-b border-white/[0.08]">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-[#F1F4F8]">Nøkkelformer</h2>
              <span className="text-[11px] font-mono tabular-nums text-[#8E97A8]">
                {sortedKeyforms.length} stk
              </span>
            </div>

            <div className="space-y-1">
              {sortedKeyforms.map((kf) => {
                const isAct = activeKf?.id === kf.id;
                const isCustomMid = kf.t > 0 && kf.t < 1;
                return (
                  <div
                    key={kf.id}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-md border text-[12px] transition-colors ${
                      isAct
                        ? 'bg-[#E59A3C]/15 border-[#E59A3C]/60 text-[#F1F4F8]'
                        : 'bg-[#0B0D11] border-white/[0.06] text-[#8E97A8] hover:text-[#F1F4F8]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectKeyform(kf.id, kf.t)}
                      className="flex-1 text-left flex items-center justify-between pr-2"
                    >
                      <span className="font-medium">{kf.label}</span>
                      <span className="font-mono tabular-nums text-[11px]">
                        {Math.round(kf.t * 100)} %
                      </span>
                    </button>
                    {isCustomMid && (
                      <button
                        type="button"
                        onClick={() => onRemoveIntermediateKeyform(kf.id)}
                        title="Fjern mellomform"
                        aria-label="Fjern mellomform"
                        className="p-0.5 text-[#8E97A8] hover:text-[#EF4444]"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {selectedElement.driver.type === 'none' && (
              <p className="text-[11px] text-[#8E97A8] leading-snug">
                Statisk forgrunns-/bakgrunnslag · Punktendringer synkes automatisk til alle nøkkelformer og bilder.
              </p>
            )}

            <div className="flex flex-col gap-1.5">
              {onSyncKeyformsToAll && sortedKeyforms.length > 1 && (
                <button
                  type="button"
                  onClick={onSyncKeyformsToAll}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                >
                  Synk aktiv form til alle nøkkelformer
                </button>
              )}

              <button
                type="button"
                onClick={onAddIntermediateKeyform}
                disabled={!canAddIntermediate}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                Legg til mellomform ved {Math.round(currentT * 100)} %
              </button>
            </div>
          </section>

          {/* Contour Control Points (Arbitrary N >= 3) */}
          <section className="space-y-3 pb-4 border-b border-white/[0.08]">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-[#F1F4F8]">Konturpunkter</h2>
              <span className="text-[11px] font-mono tabular-nums text-[#8E97A8]">
                {selectedElement.points.length} punkter · {selectedElement.triangles.length} trekanter
              </span>
            </div>

            {selectedPtMeta && selectedPtPos ? (
              <div className="space-y-2.5">
                <div className="text-[11.5px] font-mono text-[#8E97A8]">
                  Valgt punkt: {selectedPtMeta.id} ({activeKf?.label ?? 'Start'})
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8E97A8]">X (normalisert)</span>
                    <input
                      type="number"
                      step={0.001}
                      min={0.01}
                      max={0.99}
                      disabled={selectedPtMeta.locked || selectedElement.locked}
                      value={Number(selectedPtPos.x.toFixed(4))}
                      onChange={(e) => {
                        const nx = parseFloat(e.target.value);
                        if (!Number.isNaN(nx)) {
                          onUpdateSelectedPointCoords({
                            x: clamp(nx, 0.01, 0.99),
                            y: selectedPtPos.y,
                          });
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-[12px] font-mono tabular-nums bg-[#0B0D11] border border-white/[0.1] rounded text-[#F1F4F8] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8E97A8]">Y (normalisert)</span>
                    <input
                      type="number"
                      step={0.001}
                      min={0.01}
                      max={0.99}
                      disabled={selectedPtMeta.locked || selectedElement.locked}
                      value={Number(selectedPtPos.y.toFixed(4))}
                      onChange={(e) => {
                        const ny = parseFloat(e.target.value);
                        if (!Number.isNaN(ny)) {
                          onUpdateSelectedPointCoords({
                            x: selectedPtPos.x,
                            y: clamp(ny, 0.01, 0.99),
                          });
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-[12px] font-mono tabular-nums bg-[#0B0D11] border border-white/[0.1] rounded text-[#F1F4F8] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={onToggleLockSelectedPoint}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                  >
                    {selectedPtMeta.locked ? (
                      <>
                        <Unlock className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                        Lås opp
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 text-[#8E97A8]" aria-hidden="true" />
                        Lås punkt
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onRemoveSelectedPoint}
                    disabled={
                      selectedElement.points.length <= (isOpenVectorElement(selectedElement) ? 2 : 3) ||
                      selectedPtMeta.locked ||
                      selectedElement.locked
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-[#191D26] hover:bg-[#EF4444]/15 disabled:opacity-35 text-[#8E97A8] hover:text-[#EF4444] border border-white/[0.08] rounded-md transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Fjern punkt
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[12px] text-[#8E97A8]">
                Klikk et konturpunkt for å flytte eller finjustere det. Hold Shift og klikk på konturen for å sette inn nye punkter.
              </p>
            )}

            <button
              type="button"
              onClick={onInsertPointOnSelectedEdge}
              disabled={selectedElement.locked}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] disabled:opacity-40 text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
              Sett inn punkt på konturkant
            </button>
          </section>
        </>
      )}
    </div>
  );
}
