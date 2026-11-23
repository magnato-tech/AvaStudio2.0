import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Film,
  ImagePlus,
  Minus,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import {
  BasePose,
  EmotionEasingCurve,
  PoseTransition,
  PoseTransitionMode,
} from '../types/studio';
import {
  EASING_CURVE_OPTIONS,
  formatTenthsSeconds,
  getEasingLabel,
} from '../engine/emotionEngine';
import { evaluatePoseTransitionLayers, findTransitionBetweenPoses } from '../engine/poseTransitions';
import { compressImageFileToWebP } from '../engine/imageCompress';
import { clamp } from '../engine/mathMesh';

interface PoseTransitionsWorkspaceProps {
  poses: BasePose[];
  transitions: PoseTransition[];
  onUpdateTransitions: (
    updater: (prev: PoseTransition[]) => PoseTransition[],
    recordHistory?: boolean
  ) => void;
  onSelectPose: (poseId: string) => void;
  onNotify: (msg: string) => void;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Kunne ikke laste bilde: ${src}`));
    img.src = src;
  });
}

export function PoseTransitionsWorkspace({
  poses,
  transitions,
  onUpdateTransitions,
  onSelectPose,
  onNotify,
}: PoseTransitionsWorkspaceProps) {
  const [selectedId, setSelectedId] = useState<string>(() => transitions[0]?.id ?? '');
  const [progress, setProgress] = useState<number>(1);
  const [reversed, setReversed] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loadedImages, setLoadedImages] = useState<Map<string, HTMLImageElement>>(new Map());

  // Direct pose-to-pose live fade state (always fades directly from currently displayed pose -> clicked target pose)
  const [liveFromPoseId, setLiveFromPoseId] = useState<string>(() => poses[0]?.id ?? '');
  const [liveToPoseId, setLiveToPoseId] = useState<string>(() => poses[0]?.id ?? '');
  const [liveTransition, setLiveTransition] = useState<PoseTransition | null>(null);
  const [playNonce, setPlayNonce] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inbetweenInputRef = useRef<HTMLInputElement | null>(null);

  // Reset live pose cleanly when switching character (e.g. Sofie <-> Lucas)
  const firstPoseId = poses[0]?.id ?? '';
  useEffect(() => {
    if (!poses.some((p) => p.id === liveToPoseId)) {
      setLiveFromPoseId(firstPoseId);
      setLiveToPoseId(firstPoseId);
      setLiveTransition(null);
      setProgress(1);
      setIsPlaying(false);
    }
  }, [poses, firstPoseId, liveToPoseId]);

  const selected = useMemo(
    () => transitions.find((t) => t.id === selectedId) ?? transitions[0] ?? null,
    [transitions, selectedId]
  );

  const activeTransition: PoseTransition | null = useMemo(() => {
    if (liveTransition) return liveTransition;
    if (!liveFromPoseId || !liveToPoseId) return selected;
    const match = findTransitionBetweenPoses(transitions, liveFromPoseId, liveToPoseId);
    if (match) return match.transition;
    const target = poses.find((p) => p.id === liveToPoseId);
    return {
      id: `direct_${liveFromPoseId}_${liveToPoseId}`,
      fromPoseId: liveFromPoseId,
      toPoseId: liveToPoseId,
      mode: 'fade',
      durationTenths: target?.defaultTransitionTenths ?? 5,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    };
  }, [liveTransition, liveFromPoseId, liveToPoseId, transitions, poses, selected]);

  const fromPose = useMemo(
    () => poses.find((p) => p.id === liveFromPoseId) ?? poses[0] ?? null,
    [poses, liveFromPoseId]
  );
  const toPose = useMemo(
    () => poses.find((p) => p.id === liveToPoseId) ?? poses[0] ?? null,
    [poses, liveToPoseId]
  );

  // Preload ALL pose images of the active character + any in-betweens for instant, flicker-free direct fades
  const imageUrlsToLoad = useMemo(() => {
    const urls = new Set<string>();
    for (const p of poses) {
      if (p.referenceImageUrl) urls.add(p.referenceImageUrl);
    }
    for (const tr of transitions) {
      for (const ib of tr.inbetweens) {
        if (ib.imageUrl) urls.add(ib.imageUrl);
      }
    }
    return Array.from(urls);
  }, [poses, transitions]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      imageUrlsToLoad.map(async (url) => {
        try {
          const img = await loadHtmlImage(url);
          return [url, img] as const;
        } catch {
          return null;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      const nextMap = new Map<string, HTMLImageElement>();
      for (const e of entries) {
        if (e) nextMap.set(e[0], e[1]);
      }
      setLoadedImages(nextMap);
    });
    return () => {
      cancelled = true;
    };
  }, [imageUrlsToLoad]);

  // Smooth timed playback loop
  useEffect(() => {
    if (!isPlaying || !activeTransition) return;
    let rafId = 0;
    const durationMs = Math.max(100, activeTransition.durationTenths * 100);
    const startTs = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTs;
      const u = clamp(elapsed / durationMs, 0, 1);
      setProgress(u);
      if (u >= 1) {
        setIsPlaying(false);
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, activeTransition, playNonce]);

  // Render live direct cross-fade frame
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeTransition || !fromPose || !toPose) return;
    const size = 640;
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const layers = evaluatePoseTransitionLayers(activeTransition, progress, reversed);
    for (const layer of layers) {
      const url =
        layer.kind === 'from'
          ? fromPose.referenceImageUrl
          : layer.kind === 'to'
            ? toPose.referenceImageUrl
            : layer.imageUrl ?? '';
      const img = loadedImages.get(url);
      if (!img) continue;
      ctx.save();
      ctx.globalAlpha = clamp(layer.alpha, 0, 1);
      ctx.drawImage(img, 0, 0, size, size);
      ctx.restore();
    }
  }, [activeTransition, fromPose, toPose, progress, reversed, loadedImages]);

  // Fade DIRECTLY from the currently visible pose on stage to targetPoseId (never detouring via Pose A!)
  const handleFadeDirectlyToPose = (targetPoseId: string) => {
    const currentVisibleId =
      progress >= 0.5
        ? reversed
          ? liveFromPoseId
          : liveToPoseId
        : reversed
          ? liveToPoseId
          : liveFromPoseId;

    if (!currentVisibleId || currentVisibleId === targetPoseId) return;

    const match = findTransitionBetweenPoses(transitions, currentVisibleId, targetPoseId);
    const targetPose = poses.find((p) => p.id === targetPoseId);

    if (match) {
      setSelectedId(match.transition.id);
      setLiveFromPoseId(match.transition.fromPoseId);
      setLiveToPoseId(match.transition.toPoseId);
      setLiveTransition(match.transition);
      setReversed(match.reversed);
    } else {
      const directTr: PoseTransition = {
        id: `direct_${currentVisibleId}_${targetPoseId}`,
        fromPoseId: currentVisibleId,
        toPoseId: targetPoseId,
        mode: 'fade',
        durationTenths: targetPose?.defaultTransitionTenths ?? 5,
        curve: 'easeInOut',
        inbetweens: [],
        bidirectional: true,
      };
      setLiveFromPoseId(currentVisibleId);
      setLiveToPoseId(targetPoseId);
      setLiveTransition(directTr);
      setReversed(false);
    }
    setProgress(0);
    setIsPlaying(true);
    setPlayNonce((n) => n + 1);
  };

  const handlePlay = (playReversed = false, trOverride?: PoseTransition) => {
    const tr = trOverride ?? selected;
    if (!tr) return;
    setLiveFromPoseId(tr.fromPoseId);
    setLiveToPoseId(tr.toPoseId);
    setLiveTransition(tr);
    setReversed(playReversed);
    setProgress(0);
    setIsPlaying(true);
    setPlayNonce((n) => n + 1);
  };

  const handleCreateTransition = () => {
    if (poses.length < 2) {
      onNotify('Du trenger minst to grunnposisjoner for å opprette en overgang.');
      return;
    }
    const first = poses[0];
    const second = poses[1];
    const created: PoseTransition = {
      id: `tr_${Date.now().toString(36)}`,
      fromPoseId: first.id,
      toPoseId: second.id,
      mode: 'fade',
      durationTenths: second.defaultTransitionTenths ?? 4,
      curve: 'easeInOut',
      inbetweens: [],
      bidirectional: true,
    };
    onUpdateTransitions((list) => [...list, created], true);
    setSelectedId(created.id);
    setProgress(0);
    setIsPlaying(false);
    onNotify('Opprettet ny pose-overgang.');
  };

  const handleDeleteTransition = (id: string) => {
    onUpdateTransitions((list) => list.filter((t) => t.id !== id), true);
    if (selectedId === id) {
      const remaining = transitions.filter((t) => t.id !== id);
      setSelectedId(remaining[0]?.id ?? '');
    }
    onNotify('Fjernet pose-overgang.');
  };

  const updateSelected = (patch: Partial<PoseTransition>, recordHistory = false) => {
    if (!selected) return;
    onUpdateTransitions(
      (list) => list.map((t) => (t.id === selected.id ? { ...t, ...patch } : t)),
      recordHistory
    );
  };

  const handleAddInbetweenImage = async (file: File) => {
    if (!selected || !file.type.startsWith('image/')) return;
    try {
      const compressed = await compressImageFileToWebP(file, 720, 0.8);
      const nextIdx = selected.inbetweens.length + 1;
      const nextList = [
        ...selected.inbetweens,
        {
          id: `ib_${Date.now().toString(36)}`,
          label: `Mellombilde ${nextIdx}`,
          imageUrl: compressed,
          position: 0.5,
        },
      ];
      updateSelected({ mode: 'inbetween_fade', inbetweens: nextList }, true);
      onNotify(`La til mellombilde (${file.name}) komprimert for Firestore.`);
    } catch {
      onNotify('Kunne ikke laste inn mellombildet.');
    }
  };

  const getPoseCode = (id: string) => poses.find((p) => p.id === id)?.code ?? '?';
  const getPoseLabel = (id: string) => poses.find((p) => p.id === id)?.label ?? id;

  return (
    <div className="h-full flex bg-[#0B0D11] overflow-hidden">
      {/* Left Sidebar (312px): Transitions List */}
      <aside className="w-[312px] shrink-0 border-r border-white/[0.08] bg-[#12151C] flex flex-col overflow-hidden">
        <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[13.5px] font-semibold text-[#F1F4F8]">Pose-overganger</h2>
            <p className="text-[11px] text-[#8E97A8]">Fase 1: Fade + valgfrie mellombilder</p>
          </div>
          <button
            type="button"
            onClick={handleCreateTransition}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.1] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
            Ny
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {transitions.map((tr) => {
            const isSel = selected?.id === tr.id;
            const fromCode = getPoseCode(tr.fromPoseId);
            const toCode = getPoseCode(tr.toPoseId);
            return (
              <div
                key={tr.id}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-md border transition-colors ${
                  isSel
                    ? 'bg-[#191D26] border-[#E59A3C]/45'
                    : 'bg-transparent border-transparent hover:bg-white/[0.03]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(tr.id);
                    setLiveFromPoseId(tr.fromPoseId);
                    setLiveToPoseId(tr.toPoseId);
                    setLiveTransition(tr);
                    setIsPlaying(false);
                    setProgress(0);
                    setReversed(false);
                  }}
                  className="flex-1 min-w-0 text-left"
                >
                  <div className="text-[12.5px] font-medium text-[#F1F4F8] truncate">
                    Pose {fromCode} {tr.bidirectional ? '↔' : '→'} Pose {toCode}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#8E97A8] truncate">
                    {formatTenthsSeconds(tr.durationTenths)} · {getEasingLabel(tr.curve)}
                    {tr.inbetweens.length > 0 ? ` · ${tr.inbetweens.length} mellombilde` : ''}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(tr.id);
                    handlePlay(false, tr);
                  }}
                  title="Spill overgang"
                  aria-label={`Spill overgang Pose ${fromCode} til Pose ${toCode}`}
                  className="p-1.5 rounded-md bg-[#0B0D11] text-[#8E97A8] hover:text-[#E59A3C] border border-white/[0.08] shrink-0"
                >
                  <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Center Stage: Live Cross-Fade Preview */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="shrink-0 px-5 py-3 border-b border-white/[0.08] bg-[#12151C] flex flex-wrap items-center justify-between gap-3">
          <div className="text-[12.5px] text-[#F1F4F8] font-medium">
            {fromPose && toPose
              ? reversed
                ? `${toPose.label} → ${fromPose.label}`
                : `${fromPose.label} → ${toPose.label}`
              : 'Velg eller opprett en overgang'}
          </div>

          {selected && fromPose && toPose && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (isPlaying ? setIsPlaying(false) : handlePlay(false))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#E59A3C] text-[#0B0D11] hover:bg-[#EEA94F] rounded-md transition-colors whitespace-nowrap"
              >
                {isPlaying ? (
                  <>
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    Stopp
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                    Spill {fromPose.code} → {toPose.code} ({formatTenthsSeconds(selected.durationTenths)})
                  </>
                )}
              </button>

              {selected.bidirectional && (
                <button
                  type="button"
                  onClick={() => handlePlay(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Spill {toPose.code} → {fromPose.code}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Direct Pose-to-Pose Fader Strip: click any pose to fade DIRECTLY from current visible pose */}
        <div className="shrink-0 px-5 py-2.5 border-b border-white/[0.08] bg-[#0E1117] flex items-center gap-2 overflow-x-auto">
          <span className="text-[11.5px] text-[#8E97A8] whitespace-nowrap shrink-0 pr-1">
            Direkte fade til:
          </span>
          {poses.map((p) => {
            const currentEndId = reversed ? liveFromPoseId : liveToPoseId;
            const isCurrentTarget = p.id === currentEndId && progress >= 0.5;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleFadeDirectlyToPose(p.id)}
                className={`inline-flex items-center gap-2 px-2 py-1 rounded-md border text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isCurrentTarget
                    ? 'bg-[#E59A3C]/15 border-[#E59A3C] text-[#F1F4F8]'
                    : 'bg-[#12151C] border-white/[0.08] text-[#8E97A8] hover:text-[#F1F4F8] hover:border-white/[0.2]'
                }`}
              >
                <img
                  src={p.previewImageUrl || p.referenceImageUrl}
                  alt={p.label}
                  className="w-6 h-6 rounded object-cover shrink-0"
                />
                <span>Pose {p.code}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-h-0 flex items-center justify-center p-5 overflow-hidden">
          {selected && fromPose && toPose ? (
            <div className="h-full max-w-full aspect-square relative rounded-lg overflow-hidden border border-white/[0.08] bg-[#0F1218]">
              <canvas
                ref={canvasRef}
                className="w-full h-full object-contain block"
                aria-label="Forhåndsvisning av overgang mellom grunnposisjoner"
              />
            </div>
          ) : (
            <div className="text-[13px] text-[#8E97A8]">Velg en overgang til venstre.</div>
          )}
        </div>

        {/* Bottom Scrubber */}
        {selected && fromPose && toPose && (
          <div className="shrink-0 border-t border-white/[0.08] bg-[#12151C] px-5 py-3.5 space-y-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onSelectPose(reversed ? toPose.id : fromPose.id)}
                className="text-[11.5px] font-medium text-[#8E97A8] hover:text-[#E59A3C] whitespace-nowrap"
              >
                {reversed ? toPose.label : fromPose.label}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={progress}
                onChange={(e) => {
                  setIsPlaying(false);
                  setProgress(parseFloat(e.target.value));
                }}
                className="studio-slider flex-1"
                aria-label="Skrubb overgang mellom grunnposisjoner"
              />
              <span className="font-mono tabular-nums text-[12px] text-[#F1F4F8] w-12 text-right">
                {Math.round(progress * 100)} %
              </span>
              <button
                type="button"
                onClick={() => onSelectPose(reversed ? fromPose.id : toPose.id)}
                className="text-[11.5px] font-medium text-[#8E97A8] hover:text-[#E59A3C] whitespace-nowrap"
              >
                {reversed ? fromPose.label : toPose.label}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right Inspector (320px): Transition Settings */}
      <aside className="w-[320px] shrink-0 border-l border-white/[0.08] bg-[#12151C] overflow-y-auto p-4 space-y-5">
        {selected ? (
          <>
            <section className="space-y-3 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-[#F1F4F8]">Overgangsoppsett</h2>
                <button
                  type="button"
                  onClick={() => handleDeleteTransition(selected.id)}
                  title="Slett overgang"
                  aria-label="Slett overgang"
                  className="p-1 text-[#8E97A8] hover:text-[#EF4444] rounded"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              <label className="block space-y-1">
                <span className="text-[11.5px] text-[#8E97A8]">Startpose</span>
                <select
                  value={selected.fromPoseId}
                  onChange={(e) => updateSelected({ fromPoseId: e.target.value }, true)}
                  className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                >
                  {poses.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11.5px] text-[#8E97A8]">Målpose</span>
                <select
                  value={selected.toPoseId}
                  onChange={(e) => updateSelected({ toPoseId: e.target.value }, true)}
                  className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                >
                  {poses.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11.5px] text-[#8E97A8]">Overgangstype</span>
                <select
                  value={selected.mode}
                  onChange={(e) =>
                    updateSelected({ mode: e.target.value as PoseTransitionMode }, true)
                  }
                  className="w-full px-2.5 py-1.5 text-[12px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                >
                  <option value="fade">Myk fade (Fase 1)</option>
                  <option value="inbetween_fade">Fade med mellombilde (Fase 1)</option>
                  <option value="video">Videosnutt (klargjort for Fase 2)</option>
                </select>
              </label>

              <label className="flex items-center justify-between text-[12px] text-[#F1F4F8] cursor-pointer pt-1">
                <span>Toveis overgang (kan spilles baklengs)</span>
                <input
                  type="checkbox"
                  checked={selected.bidirectional}
                  onChange={(e) => updateSelected({ bidirectional: e.target.checked }, true)}
                  className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                />
              </label>
            </section>

            {/* Timing & Curve */}
            <section className="space-y-3 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[#F1F4F8]">Varighet</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateSelected({
                        durationTenths: clamp(selected.durationTenths - 1, 1, 50),
                      })
                    }
                    className="p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded text-[#8E97A8] hover:text-[#F1F4F8]"
                    aria-label="Reduser varighet"
                  >
                    <Minus className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <span className="w-12 text-center font-mono tabular-nums text-[#E59A3C] font-medium">
                    {formatTenthsSeconds(selected.durationTenths)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateSelected({
                        durationTenths: clamp(selected.durationTenths + 1, 1, 50),
                      })
                    }
                    className="p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded text-[#8E97A8] hover:text-[#F1F4F8]"
                    aria-label="Øk varighet"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <input
                type="range"
                min={1}
                max={50}
                step={1}
                value={selected.durationTenths}
                onChange={(e) =>
                  updateSelected({ durationTenths: parseInt(e.target.value, 10) })
                }
                className="studio-slider w-full"
                aria-label="Overgangsvarighet i tidels sekunder"
              />

              <div className="space-y-1.5">
                <span className="text-[11.5px] text-[#8E97A8] block">Bevegelseskurve</span>
                <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md">
                  {EASING_CURVE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        updateSelected({ curve: opt.id as EmotionEasingCurve }, true)
                      }
                      className={`py-1 text-[11.5px] font-medium rounded-[4px] transition-colors ${
                        selected.curve === opt.id
                          ? 'bg-[#191D26] text-[#F1F4F8]'
                          : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Optional In-betweens (Phase 1) or Phase 2 Video URL placeholder */}
            {selected.mode === 'video' ? (
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#F1F4F8]">
                  <Film className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Videosnutt (Fase 2)
                </div>
                <p className="text-[11.5px] text-[#8E97A8] leading-relaxed">
                  Datastrukturen er klargjort for fremtidige overgangsvideoer. Foreløpig spilles overgangen som myk fade mellom {getPoseLabel(selected.fromPoseId)} og {getPoseLabel(selected.toPoseId)}.
                </p>
              </section>
            ) : (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12.5px] font-semibold text-[#F1F4F8]">
                    Valgfrie mellombilder
                  </h3>
                  <span className="font-mono tabular-nums text-[11px] text-[#8E97A8]">
                    {selected.inbetweens.length} stk
                  </span>
                </div>
                <p className="text-[11.5px] text-[#8E97A8] leading-snug">
                  Mellombilder er rene overgangsressurser (ikke egne grunnposisjoner) som gir en mykere mellomfase under fading.
                </p>

                <input
                  ref={inbetweenInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleAddInbetweenImage(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => inbetweenInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Last opp mellombilde
                </button>

                {selected.inbetweens.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {selected.inbetweens.map((ib) => (
                      <div
                        key={ib.id}
                        className="p-2.5 bg-[#0B0D11] border border-white/[0.08] rounded-md space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <img
                            src={ib.imageUrl}
                            alt={ib.label}
                            className="w-9 h-9 rounded object-cover border border-white/[0.1] shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-[12px] text-[#F1F4F8] truncate">{ib.label}</div>
                            <div className="text-[10.5px] font-mono tabular-nums text-[#8E97A8]">
                              Posisjon: {Math.round(ib.position * 100)} %
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = selected.inbetweens.filter((x) => x.id !== ib.id);
                              updateSelected(
                                {
                                  inbetweens: next,
                                  mode: next.length === 0 ? 'fade' : selected.mode,
                                },
                                true
                              );
                            }}
                            className="p-1 text-[#8E97A8] hover:text-[#EF4444]"
                            aria-label="Fjern mellombilde"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                        <input
                          type="range"
                          min={0.15}
                          max={0.85}
                          step={0.05}
                          value={ib.position}
                          onChange={(e) => {
                            const pos = parseFloat(e.target.value);
                            updateSelected({
                              inbetweens: selected.inbetweens.map((x) =>
                                x.id === ib.id ? { ...x, position: pos } : x
                              ),
                            });
                          }}
                          className="studio-slider w-full"
                          aria-label="Mellombilde-posisjon"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        ) : (
          <div className="text-[12px] text-[#8E97A8]">Ingen overgang valgt.</div>
        )}
      </aside>
    </div>
  );
}
