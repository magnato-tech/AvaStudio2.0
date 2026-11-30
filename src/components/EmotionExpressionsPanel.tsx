import React from 'react';
import {
  Check,
  Copy,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  Trash2,
} from 'lucide-react';
import {
  BlendshapeValues,
  EmotionEasingCurve,
  EmotionElementGroup,
  EmotionExpression,
  EmotionTimingConfig,
  GroupTiming,
} from '../types/studio';
import {
  EASING_CURVE_OPTIONS,
  EMOTION_ELEMENT_GROUPS,
  formatTenthsSeconds,
  getComposedTargetValues,
  getEasingLabel,
  getEffectiveStartValues,
  hasAnyEnabledDelta,
  hasElementGroupDelta,
} from '../engine/emotionEngine';
import { clamp } from '../engine/mathMesh';

export type EmotionEditStage = 'start' | 'target';

interface EmotionExpressionsPanelProps {
  expressions: EmotionExpression[];
  neutralBaseline: BlendshapeValues;
  selectedId: string;
  editStage: EmotionEditStage;
  liveValues: BlendshapeValues;
  playingExpressionId: string | null;
  playbackProgress: { phase: 'in' | 'hold' | 'return' | 'done'; elapsedMs: number; totalMs: number } | null;
  onSelectExpression: (id: string, loadStage?: EmotionEditStage) => void;
  onChangeEditStage: (stage: EmotionEditStage) => void;
  onCreateExpression: () => void;
  onDuplicateExpression: (id: string) => void;
  onDeleteExpression: (id: string) => void;
  onRenameExpression: (id: string, name: string) => void;
  onToggleUsePoseNeutral: (id: string, useNeutral: boolean) => void;
  onToggleElementGroup: (id: string, group: EmotionElementGroup) => void;
  onSaveNeutralFromMotor: () => void;
  onLoadNeutralToMotor: () => void;
  onChangeRestingEyelids: (val: number) => void;
  onResetNeutralToRaw: () => void;
  onSaveAllToStage: (id: string, stage: EmotionEditStage) => void;
  onSaveElementToStage: (id: string, stage: EmotionEditStage, group: EmotionElementGroup) => void;
  onResetMotorToStage: (id: string, stage: EmotionEditStage) => void;
  onUpdateTiming: (id: string, patch: Partial<EmotionTimingConfig>) => void;
  onUpdateGroupTiming: (
    id: string,
    group: EmotionElementGroup,
    timing: GroupTiming | undefined
  ) => void;
  onPlayExpression: (id: string) => void;
  onStopPlayback: () => void;
}

export function EmotionExpressionsPanel({
  expressions,
  neutralBaseline,
  selectedId,
  editStage,
  liveValues,
  playingExpressionId,
  playbackProgress,
  onSelectExpression,
  onChangeEditStage,
  onCreateExpression,
  onDuplicateExpression,
  onDeleteExpression,
  onRenameExpression,
  onToggleUsePoseNeutral,
  onToggleElementGroup,
  onSaveNeutralFromMotor,
  onLoadNeutralToMotor,
  onChangeRestingEyelids,
  onResetNeutralToRaw,
  onSaveAllToStage,
  onSaveElementToStage,
  onResetMotorToStage,
  onUpdateTiming,
  onUpdateGroupTiming,
  onPlayExpression,
  onStopPlayback,
}: EmotionExpressionsPanelProps) {
  const selected = expressions.find((e) => e.id === selectedId) ?? expressions[0] ?? null;

  const savedStageValues = selected
    ? editStage === 'start'
      ? getEffectiveStartValues(selected, neutralBaseline)
      : getComposedTargetValues(selected, neutralBaseline)
    : neutralBaseline;

  const hasUnsavedInStage = selected
    ? hasAnyEnabledDelta(liveValues, savedStageValues, selected.enabledGroups)
    : false;

  const neutralHasDelta = EMOTION_ELEMENT_GROUPS.some((g) =>
    hasElementGroupDelta(liveValues, neutralBaseline, g.id)
  );

  const restingLidLevel =
    ((neutralBaseline.eyeSquintLeft ?? 0) + (neutralBaseline.eyeSquintRight ?? 0)) * 0.5;

  const isSelectedPlaying = selected !== null && playingExpressionId === selected.id;

  return (
    <aside className="w-[312px] shrink-0 border-r border-white/[0.08] bg-[#12151C] flex flex-col overflow-hidden">
      {/* Panel Header */}
      <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div>
          <h2 className="text-[13.5px] font-semibold text-[#F1F4F8]">Følelsesuttrykk</h2>
          <p className="text-[11px] text-[#8E97A8]">Bruk sidepanelet til høyre som motor</p>
        </div>
        <button
          type="button"
          onClick={onCreateExpression}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.1] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
          Nytt
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.08]">
        {/* Universal Start Base Position */}
        <section className="px-4 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[#F1F4F8]">
              Universell grunnposisjon (Start)
            </span>
            <button
              type="button"
              onClick={onResetNeutralToRaw}
              title="Tilbakestill universell grunnposisjon til rå originalillustrasjon (0 %)"
              className="text-[11px] text-[#8E97A8] hover:text-[#F1F4F8] transition-colors whitespace-nowrap"
            >
              Rå original (0 %)
            </button>
          </div>

          {/* Direct Resting Eyelid Lowering Slider */}
          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="text-[#8E97A8]">Øyelokk i grunnposisjon (senk lokk)</span>
              <span className="font-mono tabular-nums text-[#E59A3C]">
                {Math.round(restingLidLevel * 100)} %
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={0.8}
              step={0.01}
              value={restingLidLevel}
              onChange={(e) => onChangeRestingEyelids(parseFloat(e.target.value))}
              className="studio-slider w-full"
              aria-label="Øyelokk i universell grunnposisjon"
            />
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onLoadNeutralToMotor}
              className="px-2.5 py-1.5 text-[11.5px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
            >
              Vis grunnposisjon
            </button>
            <button
              type="button"
              onClick={onSaveNeutralFromMotor}
              title="Lagre nåværende spakverdier som ny universell grunnposisjon i hele løsningen"
              className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11.5px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                neutralHasDelta
                  ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/45 hover:bg-[#E59A3C]/25'
                  : 'bg-[#191D26] text-[#8E97A8] border-white/[0.08] hover:text-[#F1F4F8]'
              }`}
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              Lagre som start
            </button>
          </div>
        </section>

        {/* Expression Library List */}
        <section className="px-3 py-2.5 space-y-1">
          <div className="px-1 pb-1 flex items-center justify-between text-[11px] text-[#8E97A8]">
            <span>Uttrykksmeny</span>
            <span className="font-mono tabular-nums">{expressions.length} lagret</span>
          </div>

          <div className="space-y-1">
            {expressions.map((expr) => {
              const isSel = selected?.id === expr.id;
              const isPlayingThis = playingExpressionId === expr.id;
              const timingSummary = expr.timing.returnEnabled
                ? `${formatTenthsSeconds(expr.timing.inDurationTenths)} · ${getEasingLabel(expr.timing.curve)} · Retur ${formatTenthsSeconds(expr.timing.returnDurationTenths)}`
                : `${formatTenthsSeconds(expr.timing.inDurationTenths)} · ${getEasingLabel(expr.timing.curve)}`;

              return (
                <div
                  key={expr.id}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-md border transition-colors ${
                    isSel
                      ? 'bg-[#191D26] border-[#E59A3C]/45'
                      : 'bg-transparent border-transparent hover:bg-white/[0.03]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectExpression(expr.id)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`text-[12.5px] font-medium truncate ${
                          isSel ? 'text-[#F1F4F8]' : 'text-[#F1F4F8]/85'
                        }`}
                      >
                        {expr.name}
                      </span>
                      {expr.targetImage && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#22C55E] shrink-0"
                          title="Har målbilde"
                        />
                      )}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#8E97A8] truncate">
                      {timingSummary}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      isPlayingThis ? onStopPlayback() : onPlayExpression(expr.id)
                    }
                    title={
                      isPlayingThis
                        ? 'Stopp avspilling'
                        : `Spill «${expr.name}» (${formatTenthsSeconds(expr.timing.inDurationTenths)})`
                    }
                    aria-label={isPlayingThis ? `Stopp ${expr.name}` : `Spill ${expr.name}`}
                    className={`p-1.5 rounded-md border transition-colors shrink-0 ${
                      isPlayingThis
                        ? 'bg-[#E59A3C] text-[#0B0D11] border-[#E59A3C]'
                        : 'bg-[#0B0D11] text-[#8E97A8] hover:text-[#E59A3C] border-white/[0.08]'
                    }`}
                  >
                    {isPlayingThis ? (
                      <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    ) : (
                      <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Selected Expression Editor */}
        {selected && (
          <>
            {/* Name + Duplicate / Delete + Primary Play */}
            <section className="px-4 py-3.5 space-y-3">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={selected.name}
                  onChange={(e) => onRenameExpression(selected.id, e.target.value)}
                  aria-label="Navn på følelsesuttrykk"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-[12.5px] font-medium bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                />
                <button
                  type="button"
                  onClick={() => onDuplicateExpression(selected.id)}
                  title="Dupliser uttrykk"
                  aria-label="Dupliser uttrykk"
                  className="p-1.5 bg-[#191D26] hover:bg-[#212633] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteExpression(selected.id)}
                  disabled={expressions.length <= 1}
                  title="Slett uttrykk"
                  aria-label="Slett uttrykk"
                  className="p-1.5 bg-[#191D26] hover:bg-[#EF4444]/15 text-[#8E97A8] hover:text-[#EF4444] disabled:opacity-35 border border-white/[0.08] rounded-md transition-colors shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              {/* Primary Play / Stop CTA with live progress */}
              <button
                type="button"
                onClick={() =>
                  isSelectedPlaying ? onStopPlayback() : onPlayExpression(selected.id)
                }
                className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  isSelectedPlaying
                    ? 'bg-[#191D26] text-[#E59A3C] border border-[#E59A3C]/50 hover:bg-[#212633]'
                    : 'bg-[#E59A3C] text-[#0B0D11] hover:bg-[#EEA94F]'
                }`}
              >
                {isSelectedPlaying ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>
                      Stopp avspilling
                      {playbackProgress
                        ? ` · ${(playbackProgress.elapsedMs / 1000).toFixed(1).replace('.', ',')} s`
                        : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>
                      Spill uttrykk · {formatTenthsSeconds(selected.timing.inDurationTenths)}
                    </span>
                  </>
                )}
              </button>
            </section>

            {/* Start / Target Stage & Element-level Capture */}
            <section className="px-4 py-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[12px] font-semibold text-[#F1F4F8]">
                  Start- og målposisjon
                </h3>
                <span className="text-[11px] text-[#8E97A8]">
                  {hasUnsavedInStage ? 'Ulagrede endringer' : 'Lagret'}
                </span>
              </div>

              {/* Stage switcher */}
              <div className="grid grid-cols-2 p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
                <button
                  type="button"
                  onClick={() => onChangeEditStage('start')}
                  className={`py-1.5 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                    editStage === 'start'
                      ? 'bg-[#191D26] text-[#F1F4F8]'
                      : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                  }`}
                >
                  Start (0 %)
                </button>
                <button
                  type="button"
                  onClick={() => onChangeEditStage('target')}
                  className={`py-1.5 text-[11.5px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                    editStage === 'target'
                      ? 'bg-[#E59A3C] text-[#0B0D11]'
                      : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                  }`}
                >
                  Mål (100 %)
                </button>
              </div>

              {editStage === 'start' && (
                <label className="flex items-center justify-between gap-2 text-[11.5px] text-[#F1F4F8]/90 cursor-pointer">
                  <span>Bruk felles nøytral grunnposisjon</span>
                  <input
                    type="checkbox"
                    checked={selected.usePoseNeutralAsStart}
                    onChange={(e) => onToggleUsePoseNeutral(selected.id, e.target.checked)}
                    className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                  />
                </label>
              )}

              {/* Save All / Reset */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSaveAllToStage(selected.id, editStage)}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                    hasUnsavedInStage
                      ? 'bg-[#E59A3C] text-[#0B0D11] border-[#E59A3C] hover:bg-[#EEA94F]'
                      : 'bg-[#191D26] text-[#F1F4F8] border-white/[0.1] hover:bg-[#212633]'
                  }`}
                >
                  {hasUnsavedInStage ? (
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" aria-hidden="true" />
                  )}
                  {editStage === 'start'
                    ? selected.usePoseNeutralAsStart
                      ? 'Lagre nøytral start'
                      : 'Lagre startposisjon'
                    : 'Lagre målposisjon'}
                </button>

                {hasUnsavedInStage && (
                  <button
                    type="button"
                    onClick={() => onResetMotorToStage(selected.id, editStage)}
                    title="Forkast ulagrede spak-endringer"
                    aria-label="Forkast ulagrede endringer"
                    className="p-1.5 bg-[#191D26] hover:bg-[#212633] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Per-Element Target / Start Table */}
              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between text-[11px] text-[#8E97A8]">
                  <span>Elementer i uttrykket</span>
                  <span>Lagre enkeltvis</span>
                </div>
                <div className="divide-y divide-white/[0.05] border-t border-white/[0.06]">
                  {EMOTION_ELEMENT_GROUPS.map((grp) => {
                    const enabled = selected.enabledGroups[grp.id];
                    const changed = enabled && hasElementGroupDelta(liveValues, savedStageValues, grp.id);
                    const hasMotion =
                      enabled &&
                      hasElementGroupDelta(
                        getEffectiveStartValues(selected, neutralBaseline),
                        selected.targetValues,
                        grp.id
                      );

                    return (
                      <div
                        key={grp.id}
                        className="py-1.5 flex items-center justify-between gap-2 text-[12px]"
                      >
                        <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => onToggleElementGroup(selected.id, grp.id)}
                            className="accent-[#E59A3C] w-3.5 h-3.5 rounded shrink-0"
                          />
                          <span
                            className={`truncate ${
                              enabled ? 'text-[#F1F4F8]' : 'text-[#8E97A8] line-through'
                            }`}
                          >
                            {grp.label}
                          </span>
                        </label>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-[10.5px] ${
                              changed
                                ? 'text-[#E59A3C]'
                                : !enabled
                                  ? 'text-[#8E97A8]/55'
                                  : hasMotion
                                    ? 'text-[#22C55E]'
                                    : 'text-[#8E97A8]'
                            }`}
                          >
                            {changed ? 'Endret' : !enabled ? 'Av' : hasMotion ? 'Kalibrert' : 'Nøytral'}
                          </span>
                          <button
                            type="button"
                            disabled={!enabled}
                            onClick={() => onSaveElementToStage(selected.id, editStage, grp.id)}
                            title={`Lagre kun ${grp.label.toLowerCase()} fra motoren til ${editStage === 'start' ? 'start' : 'mål'}`}
                            className={`px-2 py-0.5 text-[11px] rounded border transition-colors whitespace-nowrap disabled:opacity-35 ${
                              changed
                                ? 'bg-[#E59A3C]/20 text-[#E59A3C] border-[#E59A3C]/45 hover:bg-[#E59A3C]/30'
                                : 'bg-[#0B0D11] text-[#8E97A8] hover:text-[#F1F4F8] border-white/[0.08]'
                            }`}
                          >
                            Lagre
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Timing in Tenths of a Second (0,1 s steps) */}
            <section className="px-4 py-3.5 space-y-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[12px] font-semibold text-[#F1F4F8]">
                  Tidsstyring (tidels sekunder)
                </h3>
                <span className="font-mono tabular-nums text-[11px] text-[#8E97A8]">0,1 s steg</span>
              </div>

              {/* Attack / In-duration */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#F1F4F8]/90">Inn-tid (start → mål)</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateTiming(selected.id, {
                          inDurationTenths: clamp(selected.timing.inDurationTenths - 1, 1, 100),
                        })
                      }
                      aria-label="Reduser inn-tid med 0,1 sekund"
                      className="p-0.5 bg-[#0B0D11] hover:bg-[#191D26] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded"
                    >
                      <Minus className="w-3 h-3" aria-hidden="true" />
                    </button>
                    <span className="w-12 text-center font-mono tabular-nums text-[12px] font-medium text-[#E59A3C]">
                      {formatTenthsSeconds(selected.timing.inDurationTenths)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateTiming(selected.id, {
                          inDurationTenths: clamp(selected.timing.inDurationTenths + 1, 1, 100),
                        })
                      }
                      aria-label="Øk inn-tid med 0,1 sekund"
                      className="p-0.5 bg-[#0B0D11] hover:bg-[#191D26] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded"
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  step={1}
                  value={selected.timing.inDurationTenths}
                  onChange={(e) =>
                    onUpdateTiming(selected.id, {
                      inDurationTenths: parseInt(e.target.value, 10),
                    })
                  }
                  className="studio-slider w-full"
                  aria-label="Inn-tid i tidels sekunder"
                />
                <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-[#8E97A8]">
                  <span>0,1 s (reaksjon)</span>
                  <span>5,0 s</span>
                  <span>10,0 s</span>
                </div>
              </div>

              {/* Easing Curve */}
              <div className="space-y-1.5">
                <span className="text-[12px] text-[#F1F4F8]/90 block">Bevegelseskurve</span>
                <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
                  {EASING_CURVE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.hint}
                      onClick={() =>
                        onUpdateTiming(selected.id, { curve: opt.id as EmotionEasingCurve })
                      }
                      className={`py-1 text-[11.5px] font-medium rounded-[4px] transition-colors whitespace-nowrap ${
                        selected.timing.curve === opt.id
                          ? 'bg-[#191D26] text-[#F1F4F8]'
                          : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Per-Element Timing (Delay + In-duration per enabled group) */}
              {EMOTION_ELEMENT_GROUPS.some((g) => selected.enabledGroups[g.id]) && (
                <div className="space-y-2 pt-2.5 border-t border-white/[0.06]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-[#F1F4F8]">
                      Tid per element
                    </span>
                    <span className="text-[10.5px] text-[#8E97A8]">Forsinkelse · Inn-tid</span>
                  </div>

                  <div className="space-y-1.5">
                    {EMOTION_ELEMENT_GROUPS.filter((grp) => selected.enabledGroups[grp.id]).map(
                      (grp) => {
                        const gt = selected.groupTiming?.[grp.id];
                        const delayTenths = gt?.delayTenths ?? 0;
                        const durationTenths = gt?.durationTenths ?? selected.timing.inDurationTenths;
                        const isCustom =
                          gt !== undefined &&
                          (gt.delayTenths !== 0 ||
                            gt.durationTenths !== selected.timing.inDurationTenths);

                        return (
                          <div
                            key={grp.id}
                            className="px-2 py-1.5 rounded-md bg-[#0B0D11]/80 border border-white/[0.06] space-y-1"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-[11.5px] font-medium text-[#F1F4F8]/90">
                                {grp.label}
                              </span>
                              {isCustom && (
                                <button
                                  type="button"
                                  onClick={() => onUpdateGroupTiming(selected.id, grp.id, undefined)}
                                  title="Tilbakestill til standard inn-tid"
                                  className="text-[10px] text-[#8E97A8] hover:text-[#E59A3C] transition-colors"
                                >
                                  Standard
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              {/* Forsinkelse */}
                              <div className="flex items-center justify-between gap-1 text-[10.5px]">
                                <span className="text-[#8E97A8]">Fors.</span>
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateGroupTiming(selected.id, grp.id, {
                                        delayTenths: clamp(delayTenths - 1, 0, 50),
                                        durationTenths,
                                      })
                                    }
                                    aria-label={`Reduser forsinkelse for ${grp.label}`}
                                    className="p-0.5 bg-[#12151C] hover:bg-[#191D26] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded"
                                  >
                                    <Minus className="w-2.5 h-2.5" aria-hidden="true" />
                                  </button>
                                  <span
                                    className={`w-10 text-center font-mono tabular-nums text-[11px] ${
                                      delayTenths > 0 ? 'text-[#E59A3C]' : 'text-[#8E97A8]'
                                    }`}
                                  >
                                    {formatTenthsSeconds(delayTenths)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateGroupTiming(selected.id, grp.id, {
                                        delayTenths: clamp(delayTenths + 1, 0, 50),
                                        durationTenths,
                                      })
                                    }
                                    aria-label={`Øk forsinkelse for ${grp.label}`}
                                    className="p-0.5 bg-[#12151C] hover:bg-[#191D26] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded"
                                  >
                                    <Plus className="w-2.5 h-2.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>

                              {/* Inn-tid */}
                              <div className="flex items-center justify-between gap-1 text-[10.5px]">
                                <span className="text-[#8E97A8]">Inn</span>
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateGroupTiming(selected.id, grp.id, {
                                        delayTenths,
                                        durationTenths: clamp(durationTenths - 1, 1, 100),
                                      })
                                    }
                                    aria-label={`Reduser inn-tid for ${grp.label}`}
                                    className="p-0.5 bg-[#12151C] hover:bg-[#191D26] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded"
                                  >
                                    <Minus className="w-2.5 h-2.5" aria-hidden="true" />
                                  </button>
                                  <span
                                    className={`w-10 text-center font-mono tabular-nums text-[11px] ${
                                      durationTenths !== selected.timing.inDurationTenths
                                        ? 'text-[#E59A3C]'
                                        : 'text-[#F1F4F8]/90'
                                    }`}
                                  >
                                    {formatTenthsSeconds(durationTenths)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateGroupTiming(selected.id, grp.id, {
                                        delayTenths,
                                        durationTenths: clamp(durationTenths + 1, 1, 100),
                                      })
                                    }
                                    aria-label={`Øk inn-tid for ${grp.label}`}
                                    className="p-0.5 bg-[#12151C] hover:bg-[#191D26] text-[#8E97A8] hover:text-[#F1F4F8] border border-white/[0.08] rounded"
                                  >
                                    <Plus className="w-2.5 h-2.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>
              )}

              {/* Optional Auto-Return to Neutral */}
              <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
                <label className="flex items-center justify-between text-[12px] text-[#F1F4F8] cursor-pointer">
                  <span>Automatisk retur til nøytral</span>
                  <input
                    type="checkbox"
                    checked={selected.timing.returnEnabled}
                    onChange={(e) =>
                      onUpdateTiming(selected.id, { returnEnabled: e.target.checked })
                    }
                    className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                  />
                </label>

                {selected.timing.returnEnabled && (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="text-[#8E97A8]">Holdetid i mål</span>
                        <span className="font-mono tabular-nums text-[#F1F4F8]">
                          {formatTenthsSeconds(selected.timing.holdDurationTenths)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={selected.timing.holdDurationTenths}
                        onChange={(e) =>
                          onUpdateTiming(selected.id, {
                            holdDurationTenths: parseInt(e.target.value, 10),
                          })
                        }
                        className="studio-slider w-full"
                        aria-label="Holdetid i mål i tidels sekunder"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="text-[#8E97A8]">Retur-tid (mål → start)</span>
                        <span className="font-mono tabular-nums text-[#F1F4F8]">
                          {formatTenthsSeconds(selected.timing.returnDurationTenths)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={100}
                        step={1}
                        value={selected.timing.returnDurationTenths}
                        onChange={(e) =>
                          onUpdateTiming(selected.id, {
                            returnDurationTenths: parseInt(e.target.value, 10),
                          })
                        }
                        className="studio-slider w-full"
                        aria-label="Retur-tid i tidels sekunder"
                      />
                    </div>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
