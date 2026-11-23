import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { BasePose, BlendshapeKey, TargetExpressionDef } from '../types/studio';
import { LoadedPoseAssets } from '../engine/sheetSlicer';
import {
  DEFAULT_POSE_POSTURE,
  DEFAULT_REFERENCE_IMAGE,
  DEFAULT_TARGET_SHEET,
} from '../engine/defaultProject';
import { renderAvaFrame } from '../engine/avaRenderer';
import {
  applyUniversalBaselineToPose,
  createRawZeroBaseline,
  formatTenthsSeconds,
  getCustomizedBaseGroups,
  getPoseNeutralBaseline,
} from '../engine/emotionEngine';
import { compressImageFileToWebP } from '../engine/imageCompress';
import { clamp } from '../engine/mathMesh';

interface ReferenceWorkspaceProps {
  characterName: string;
  onChangeCharacterName: (name: string) => void;
  poses: BasePose[];
  defaultPoseId: string;
  pose: BasePose;
  assets: LoadedPoseAssets | null;
  onSelectPose: (poseId: string) => void;
  onCreatePose: () => void;
  onDuplicatePose: (poseId: string) => void;
  onDeletePose: (poseId: string) => void;
  onSetDefaultPose: (poseId: string) => void;
  onUpdatePose: (updater: (prev: BasePose) => BasePose, recordHistory?: boolean) => void;
  onNotify: (msg: string) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Kunne ikke lese bildefil.'));
    reader.readAsDataURL(file);
  });
}

export function ReferenceWorkspace({
  characterName,
  onChangeCharacterName,
  poses,
  defaultPoseId,
  pose,
  assets,
  onSelectPose,
  onCreatePose,
  onDuplicatePose,
  onDeletePose,
  onSetDefaultPose,
  onUpdatePose,
  onNotify,
}: ReferenceWorkspaceProps) {
  const [selectedExpId, setSelectedExpId] = useState<string>(pose.happyMouthTargetId || 'exp_happy');
  const [alignBlend, setAlignBlend] = useState<number>(0);
  const [showAlignTools, setShowAlignTools] = useState<boolean>(false);
  const [previewMode, setPreviewMode] = useState<'universal' | 'raw'>('universal');
  const alignCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const sheetInputRef = useRef<HTMLInputElement | null>(null);
  const singleTargetInputRef = useRef<HTMLInputElement | null>(null);

  const selectedExp: TargetExpressionDef | undefined =
    pose.targetExpressions.find((e) => e.id === selectedExpId) ?? pose.targetExpressions[0];

  const neutralBaseline = useMemo(() => getPoseNeutralBaseline(pose), [pose]);
  const customizedGroups = useMemo(() => getCustomizedBaseGroups(pose), [pose]);

  // Render live alignment check (Universal Base Position or Raw Original blended with aligned selected target cell)
  useEffect(() => {
    const canvas = alignCanvasRef.current;
    if (!canvas || !assets) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 440;
    canvas.width = size;
    canvas.height = size;
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (previewMode === 'universal') {
      const off = document.createElement('canvas');
      off.width = assets.width;
      off.height = assets.height;
      const offCtx = off.getContext('2d');
      if (offCtx) {
        renderAvaFrame(offCtx, pose, assets, neutralBaseline);
        ctx.drawImage(off, 0, 0, size, size);
      } else {
        ctx.drawImage(assets.referenceCanvas, 0, 0, size, size);
      }
    } else {
      ctx.drawImage(assets.referenceCanvas, 0, 0, size, size);
    }

    const targetCanvas = assets.alignedTargets.get(selectedExpId);
    if (targetCanvas && alignBlend > 0.005) {
      ctx.save();
      ctx.globalAlpha = alignBlend;
      ctx.drawImage(targetCanvas, 0, 0, size, size);
      ctx.restore();
    }

    // Subtle crosshair on face midline & eye line
    ctx.save();
    ctx.strokeStyle = 'rgba(229, 154, 60, 0.45)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    const mx = pose.symmetryAxisX * size;
    ctx.beginPath();
    ctx.moveTo(mx, 0);
    ctx.lineTo(mx, size);
    ctx.stroke();
    const ey = ((pose.rig.rightEye.irisCenter.y + pose.rig.leftEye.irisCenter.y) * 0.5) * size;
    ctx.beginPath();
    ctx.moveTo(0, ey);
    ctx.lineTo(size, ey);
    ctx.stroke();
    ctx.restore();
  }, [
    assets,
    pose,
    neutralBaseline,
    previewMode,
    selectedExpId,
    alignBlend,
    pose.symmetryAxisX,
    pose.rig.rightEye.irisCenter.y,
    pose.rig.leftEye.irisCenter.y,
  ]);

  const handleUploadReference = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onNotify('Velg en gyldig bildefil (PNG, WebP eller JPG).');
      return;
    }
    try {
      const dataUrl = await compressImageFileToWebP(file, 960, 0.86);
      onUpdatePose(
        (prev) => ({
          ...prev,
          referenceImageUrl: dataUrl,
          previewImageUrl: dataUrl,
        }),
        true
      );
      onNotify(`Referansebilde oppdatert for ${pose.label} (${file.name}, WebP-komprimert for Firestore).`);
    } catch {
      onNotify('Kunne ikke laste inn bildefilen.');
    }
  };

  const handleUploadSheet = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onNotify('Velg en gyldig bildefil (PNG, WebP eller JPG) for 3×3-målbildeark.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      onUpdatePose(
        (prev) => ({
          ...prev,
          targetSheetUrl: dataUrl,
          targetExpressions: prev.targetExpressions.map((e) => ({ ...e, customImageUrl: undefined })),
        }),
        true
      );
      onNotify(`3×3-målbildeark oppdatert (${file.name}).`);
    } catch {
      onNotify('Kunne ikke laste inn 3×3-målbildearket.');
    }
  };

  const handleUploadSingleTarget = async (file: File) => {
    if (!selectedExp || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      onUpdatePose(
        (prev) => ({
          ...prev,
          targetExpressions: prev.targetExpressions.map((e) =>
            e.id === selectedExp.id ? { ...e, customImageUrl: dataUrl } : e
          ),
        }),
        true
      );
      onNotify(`Eget målbilde lastet inn for «${selectedExp.label}».`);
    } catch {
      onNotify('Kunne ikke lese målbildet.');
    }
  };

  const handleResetDefaultImages = () => {
    onUpdatePose(
      (prev) => ({
        ...prev,
        referenceImageUrl: DEFAULT_REFERENCE_IMAGE,
        targetSheetUrl: DEFAULT_TARGET_SHEET,
        baseExpressionId: 'exp_neutral',
        happyMouthTargetId: 'exp_happy',
        sheetRegistration: { scale: 0.863, offsetX: 0.0535, offsetY: -0.003 },
        targetExpressions: prev.targetExpressions.map((e) => ({
          ...e,
          customImageUrl: e.id === 'exp_happy' ? DEFAULT_REFERENCE_IMAGE : undefined,
        })),
      }),
      true
    );
    onNotify('Tilbakestilt til Nøytral/rolig grunnposisjon og vedlagte målbilder.');
  };

  const eyelidRestingBaseline =
    ((neutralBaseline.eyeSquintLeft ?? 0) + (neutralBaseline.eyeSquintRight ?? 0)) * 0.5;
  const browDownBaseline =
    ((neutralBaseline.browDownLeft ?? 0) + (neutralBaseline.browDownRight ?? 0)) * 0.5;
  const gazeYBaseline =
    (neutralBaseline.eyeLookDownLeft ?? 0) - (neutralBaseline.eyeLookUpLeft ?? 0);
  const smileBaseline =
    ((neutralBaseline.mouthSmileLeft ?? 0) + (neutralBaseline.mouthSmileRight ?? 0)) * 0.5;
  const jawBaseline = neutralBaseline.jawOpen ?? 0;

  const updateUniversalBaselinePatch = (
    patch: Partial<Record<BlendshapeKey, number>>,
    recordHistory = false
  ) => {
    onUpdatePose((prev) => {
      const cur = getPoseNeutralBaseline(prev);
      const next = { ...cur };
      for (const [k, val] of Object.entries(patch)) {
        if (typeof val === 'number') {
          next[k as BlendshapeKey] = clamp(val, 0, 1);
        }
      }
      return applyUniversalBaselineToPose(prev, next);
    }, recordHistory);
    if (previewMode !== 'universal') {
      setPreviewMode('universal');
    }
  };

  const handleResetToRawOriginal = () => {
    onUpdatePose((prev) => applyUniversalBaselineToPose(prev, createRawZeroBaseline()), true);
    onNotify('Tilbakestilt universell grunnposisjon til rå originalillustrasjon (0 %).');
  };

  const roleLabels = (id: string): string[] => {
    const roles: string[] = [];
    if (pose.baseExpressionId === id) roles.push('Grunnposisjon (0 %)');
    if (pose.happyMouthTargetId === id) roles.push('Mål: Åpen glad');
    if (pose.disocclusionTargetId === id) roles.push('Lukket øyelokk');
    if (pose.heavyLidTargetId === id) roles.push('Tungt lokk');
    if (pose.mildSmileMouthTargetId === id) roles.push('Mildt smil');
    if (pose.boredMouthTargetId === id) roles.push('Kjedsomhet munn');
    if (pose.wonderMouthTargetId === id) roles.push('Undring');
    return roles;
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D11] px-6 py-6">
      <div className="max-w-[1380px] mx-auto space-y-6">
        {/* Multi-Pose Library Strip (Pose A, B, C, + extensible custom poses) */}
        <section className="bg-[#12151C] border border-white/[0.08] rounded-lg p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14.5px] font-semibold text-[#F1F4F8]">
                Grunnposisjonsbibliotek ({poses.length} poser)
              </h2>
              <p className="text-[12px] text-[#8E97A8]">
                Velg grunnposisjon for redigering av lag, nøytral mimikk og uttrykk · Utvidbart med flere poser
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCreatePose}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#E59A3C] text-[#0B0D11] hover:bg-[#EEA94F] rounded-md transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Ny grunnposisjon
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {poses.map((p) => {
              const isSelected = p.id === pose.id;
              const isDefault = p.id === defaultPoseId;
              const exprCount = p.emotionExpressions?.length ?? 0;
              return (
                <div
                  key={p.id}
                  className={`rounded-lg border overflow-hidden transition-colors flex flex-col ${
                    isSelected
                      ? 'bg-[#191D26] border-[#E59A3C]'
                      : 'bg-[#0B0D11] border-white/[0.08] hover:border-white/[0.2]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectPose(p.id)}
                    className="flex items-center gap-3 p-2.5 text-left flex-1 min-w-0"
                  >
                    <img
                      src={p.previewImageUrl || p.referenceImageUrl}
                      alt={p.label}
                      className="w-14 h-14 rounded-md object-cover bg-[#12151C] border border-white/[0.08] shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12.5px] font-semibold text-[#F1F4F8] truncate">
                          {p.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8E97A8] font-mono tabular-nums truncate">
                        {isDefault ? 'Standard · ' : ''}
                        {p.rig.elements?.length ?? 0} lag · {exprCount} uttrykk
                      </div>
                      <div className="text-[11px] text-[#8E97A8] font-mono tabular-nums">
                        Overgang: {formatTenthsSeconds(p.defaultTransitionTenths ?? 4)}
                      </div>
                    </div>
                  </button>

                  <div className="px-2.5 py-1.5 border-t border-white/[0.06] flex items-center justify-between gap-1 bg-[#12151C]/60">
                    <button
                      type="button"
                      onClick={() => onSetDefaultPose(p.id)}
                      disabled={isDefault}
                      className={`inline-flex items-center gap-1 text-[11px] transition-colors whitespace-nowrap ${
                        isDefault
                          ? 'text-[#E59A3C] font-medium cursor-default'
                          : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                      }`}
                    >
                      <Star
                        className={`w-3 h-3 ${isDefault ? 'fill-[#E59A3C]' : ''}`}
                        aria-hidden="true"
                      />
                      {isDefault ? 'Standardpose' : 'Sett standard'}
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onDuplicatePose(p.id)}
                        title="Dupliser grunnposisjon"
                        aria-label={`Dupliser ${p.label}`}
                        className="p-1 text-[#8E97A8] hover:text-[#F1F4F8] rounded"
                      >
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      </button>
                      {poses.length > 1 && !isDefault && (
                        <button
                          type="button"
                          onClick={() => onDeletePose(p.id)}
                          title="Slett grunnposisjon"
                          aria-label={`Slett ${p.label}`}
                          className="p-1 text-[#8E97A8] hover:text-[#EF4444] rounded"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column (5 cols): Active Pose reference, identity, and universal base position */}
          <section className="lg:col-span-5 space-y-6">
            <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.08] pb-3">
              <div>
                <h1 className="text-[18px] font-semibold text-[#F1F4F8]">
                  {pose.label}
                </h1>
                <p className="text-[12.5px] text-[#8E97A8] mt-0.5">
                  {assets ? `${assets.width} × ${assets.height} px` : 'Laster bilde'} · {pose.description}
                </p>
              </div>
              {pose.id === 'pose_a_contact' && (
                <button
                  type="button"
                  onClick={handleResetDefaultImages}
                  className="inline-flex items-center gap-1.5 text-[12px] text-[#8E97A8] hover:text-[#F1F4F8] transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Standardbilder
                </button>
              )}
            </div>

          {/* Pose A Portrait Preview & Drop Zone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) handleUploadReference(file);
            }}
            className="bg-[#12151C] border border-white/[0.08] rounded-lg p-4 space-y-4"
          >
            {/* Preview mode toggle: Universell grunnposisjon vs Originalillustrasjon (rå) */}
            <div className="flex items-center justify-between gap-2">
              <div className="grid grid-cols-2 p-0.5 bg-[#0B0D11] border border-white/[0.08] rounded-md flex-1">
                <button
                  type="button"
                  onClick={() => setPreviewMode('universal')}
                  className={`py-1.5 px-2.5 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                    previewMode === 'universal'
                      ? 'bg-[#E59A3C] text-[#0B0D11]'
                      : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                  }`}
                >
                  Universell grunnposisjon
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('raw')}
                  className={`py-1.5 px-2.5 text-[12px] font-medium rounded-[5px] transition-colors whitespace-nowrap ${
                    previewMode === 'raw'
                      ? 'bg-[#191D26] text-[#F1F4F8]'
                      : 'text-[#8E97A8] hover:text-[#F1F4F8]'
                  }`}
                >
                  Originalillustrasjon (rå)
                </button>
              </div>
            </div>

            <div className="relative aspect-square w-full max-w-[440px] mx-auto bg-[#0B0D11] rounded-md overflow-hidden border border-white/[0.06]">
              <canvas
                ref={alignCanvasRef}
                className="w-full h-full object-contain block"
                aria-label="Sammenligning mellom Pose A grunnposisjon og valgt målbilde"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#8E97A8]">
                  Sammenlign mot «{selectedExp?.label ?? 'Mål'}»
                </span>
                <span className="font-mono tabular-nums text-[#F1F4F8]">
                  {Math.round(alignBlend * 100)} %
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={alignBlend}
                onChange={(e) => setAlignBlend(parseFloat(e.target.value))}
                className="studio-slider w-full"
                aria-label="Sammenligningsblanding mellom grunnposisjon og målbilde"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <input
                ref={refInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadReference(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => refInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-[12.5px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                Last opp eget Pose A-bilde
              </button>

              <button
                type="button"
                onClick={() => setShowAlignTools((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-[12.5px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                  showAlignTools
                    ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/40'
                    : 'bg-transparent text-[#8E97A8] hover:text-[#F1F4F8] border-white/[0.08]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                3×3-registrering
              </button>
            </div>

            {showAlignTools && (
              <div className="pt-3 border-t border-white/[0.08] space-y-3">
                <p className="text-[12px] text-[#8E97A8]">
                  Finjuster skala og forskyvning slik at 3×3-målbildene ligger pikselpresist over Pose A.
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="flex justify-between text-[11.5px] text-[#8E97A8]">
                      <span>Skala</span>
                      <span className="font-mono tabular-nums text-[#F1F4F8]">
                        {pose.sheetRegistration.scale.toFixed(3)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.7}
                      max={1.15}
                      step={0.002}
                      value={pose.sheetRegistration.scale}
                      onChange={(e) =>
                        onUpdatePose((p) => ({
                          ...p,
                          sheetRegistration: {
                            ...p.sheetRegistration,
                            scale: parseFloat(e.target.value),
                          },
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="flex justify-between text-[11.5px] text-[#8E97A8]">
                      <span>X-forskyvning</span>
                      <span className="font-mono tabular-nums text-[#F1F4F8]">
                        {pose.sheetRegistration.offsetX.toFixed(3)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={-0.15}
                      max={0.2}
                      step={0.002}
                      value={pose.sheetRegistration.offsetX}
                      onChange={(e) =>
                        onUpdatePose((p) => ({
                          ...p,
                          sheetRegistration: {
                            ...p.sheetRegistration,
                            offsetX: parseFloat(e.target.value),
                          },
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="flex justify-between text-[11.5px] text-[#8E97A8]">
                      <span>Y-forskyvning</span>
                      <span className="font-mono tabular-nums text-[#F1F4F8]">
                        {pose.sheetRegistration.offsetY.toFixed(3)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={-0.15}
                      max={0.15}
                      step={0.002}
                      value={pose.sheetRegistration.offsetY}
                      onChange={(e) =>
                        onUpdatePose((p) => ({
                          ...p,
                          sheetRegistration: {
                            ...p.sheetRegistration,
                            offsetY: parseFloat(e.target.value),
                          },
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Universal Base Position & Per-Element Calibration */}
          <div className="bg-[#12151C] border border-white/[0.08] rounded-lg p-5 space-y-5">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <h2 className="text-[14px] font-semibold text-[#F1F4F8]">
                  Universell grunnposisjon og elementjustering
                </h2>
                <p className="text-[11.5px] text-[#8E97A8] mt-0.5">
                  {customizedGroups.length > 0
                    ? `Aktiv i hele løsningen · Tilpasset: ${customizedGroups.join(' · ')}`
                    : 'Rå originalillustrasjon (0 %)'}
                </p>
              </div>
              {customizedGroups.length > 0 && (
                <button
                  type="button"
                  onClick={handleResetToRawOriginal}
                  className="inline-flex items-center gap-1 text-[11.5px] text-[#8E97A8] hover:text-[#F1F4F8] transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Rå original (0 %)
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <label className="space-y-1.5">
                <span className="block text-[12px] text-[#8E97A8]">Karakternavn</span>
                <input
                  type="text"
                  value={characterName}
                  onChange={(e) => onChangeCharacterName(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[12px] text-[#8E97A8]">Grunnposisjon</span>
                <input
                  type="text"
                  value={pose.label}
                  onChange={(e) =>
                    onUpdatePose((p) => ({ ...p, label: e.target.value }), false)
                  }
                  className="w-full px-3 py-2 text-[13px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                />
              </label>
            </div>

            <div className="pt-3 border-t border-white/[0.08] space-y-3.5">
              <p className="text-[12px] text-[#8E97A8] leading-relaxed">
                Juster hvileposisjonen for øyelokk, bryn, blikk og munn. Innstillingen gjelder universelt i Referanse, ArtMesh-editoren og Mikromimikk, mens «Overrasket» fortsatt kan åpne øynene mer.
              </p>

              {/* Resting Eyelids Lowering */}
              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#F1F4F8] font-medium">
                    Øyelokk i grunnposisjon (senk øvre lokk)
                  </span>
                  <span className="font-mono tabular-nums text-[#E59A3C]">
                    {Math.round(eyelidRestingBaseline * 100)} %
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={0.8}
                  step={0.01}
                  value={eyelidRestingBaseline}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    updateUniversalBaselinePatch({
                      eyeSquintLeft: v,
                      eyeSquintRight: v,
                    });
                  }}
                  className="studio-slider w-full"
                  aria-label="Øyelokk i grunnposisjon"
                />
              </label>

              {/* Resting Eyebrows Lowering */}
              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Øyebryn i grunnposisjon (senk bryn)</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {Math.round(browDownBaseline * 100)} %
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={0.75}
                  step={0.01}
                  value={browDownBaseline}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    updateUniversalBaselinePatch({
                      browDownLeft: v,
                      browDownRight: v,
                    });
                  }}
                  className="studio-slider w-full"
                  aria-label="Øyebryn i grunnposisjon"
                />
              </label>

              {/* Resting Vertical Gaze */}
              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Blikkretning Y i grunnposisjon (opp / ned)</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {gazeYBaseline > 0.005 ? '+' : ''}
                    {Math.round(gazeYBaseline * 100)} %
                  </span>
                </span>
                <input
                  type="range"
                  min={-0.5}
                  max={0.5}
                  step={0.01}
                  value={gazeYBaseline}
                  onChange={(e) => {
                    const gy = parseFloat(e.target.value);
                    updateUniversalBaselinePatch({
                      eyeLookDownLeft: clamp(gy, 0, 1),
                      eyeLookDownRight: clamp(gy, 0, 1),
                      eyeLookUpLeft: clamp(-gy, 0, 1),
                      eyeLookUpRight: clamp(-gy, 0, 1),
                    });
                  }}
                  className="studio-slider w-full"
                  aria-label="Vertikal blikkretning i grunnposisjon"
                />
              </label>

              {/* Resting Smile Baseline */}
              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Munn / smil i grunnposisjon</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {Math.round(smileBaseline * 100)} %
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={smileBaseline}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    updateUniversalBaselinePatch({
                      mouthSmileLeft: v,
                      mouthSmileRight: v,
                    });
                  }}
                  className="studio-slider w-full"
                />
              </label>

              {/* Resting Jaw Open Baseline */}
              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Kjeveåpning i grunnposisjon</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {Math.round(jawBaseline * 100)} %
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={jawBaseline}
                  onChange={(e) =>
                    updateUniversalBaselinePatch({ jawOpen: parseFloat(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </label>

              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Hodevinkel (finjustering)</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {(pose.posture?.headTiltDeg ?? 0) > 0 ? '+' : ''}
                    {(pose.posture?.headTiltDeg ?? 0).toFixed(1)}°
                  </span>
                </span>
                <input
                  type="range"
                  min={-8}
                  max={8}
                  step={0.5}
                  value={pose.posture?.headTiltDeg ?? 0}
                  onChange={(e) => {
                    const deg = parseFloat(e.target.value);
                    onUpdatePose(
                      (p) => ({
                        ...p,
                        posture: { ...(p.posture ?? DEFAULT_POSE_POSTURE), headTiltDeg: deg },
                      }),
                      false
                    );
                  }}
                  className="studio-slider w-full"
                />
              </label>

              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Skulderlinje (metadata / helning)</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {(pose.posture?.shoulderTiltDeg ?? 0) > 0 ? '+' : ''}
                    {(pose.posture?.shoulderTiltDeg ?? 0).toFixed(1)}°
                  </span>
                </span>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={pose.posture?.shoulderTiltDeg ?? 0}
                  onChange={(e) => {
                    const deg = parseFloat(e.target.value);
                    onUpdatePose(
                      (p) => ({
                        ...p,
                        posture: { ...(p.posture ?? DEFAULT_POSE_POSTURE), shoulderTiltDeg: deg },
                      }),
                      false
                    );
                  }}
                  className="studio-slider w-full"
                />
              </label>

              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Standard overgangstid til denne posen</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {formatTenthsSeconds(pose.defaultTransitionTenths ?? 4)}
                  </span>
                </span>
                <input
                  type="range"
                  min={1}
                  max={30}
                  step={1}
                  value={pose.defaultTransitionTenths ?? 4}
                  onChange={(e) =>
                    onUpdatePose(
                      (p) => ({
                        ...p,
                        defaultTransitionTenths: parseInt(e.target.value, 10),
                      }),
                      false
                    )
                  }
                  className="studio-slider w-full"
                />
              </label>

              <label className="block space-y-1">
                <span className="flex justify-between text-[12px]">
                  <span className="text-[#8E97A8]">Ansiktets symmetriakse (X)</span>
                  <span className="font-mono tabular-nums text-[#F1F4F8]">
                    {pose.symmetryAxisX.toFixed(3)}
                  </span>
                </span>
                <input
                  type="range"
                  min={0.42}
                  max={0.62}
                  step={0.002}
                  value={pose.symmetryAxisX}
                  onChange={(e) =>
                    onUpdatePose(
                      (p) => ({ ...p, symmetryAxisX: parseFloat(e.target.value) }),
                      false
                    )
                  }
                  className="studio-slider w-full"
                />
              </label>
            </div>
          </div>
        </section>

        {/* Right Column (7 cols): 3x3 Target Expression Library */}
        <section className="lg:col-span-7 space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-white/[0.08] pb-3">
            <div>
              <h2 className="text-[18px] font-semibold text-[#F1F4F8]">
                Målbildebibliotek (3×3-ark for Pose A)
              </h2>
              <p className="text-[12.5px] text-[#8E97A8] mt-0.5">
                9 oppskårne og registrerte målbilder · Brukes som kunstneriske mål og disokklusjonsteksturer
              </p>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={sheetInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadSheet(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => sheetInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-[12.5px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                Last opp eget 3×3-ark
              </button>
            </div>
          </div>

          {/* 3x3 Grid of sliced expressions */}
          <div className="grid grid-cols-3 gap-4">
            {pose.targetExpressions.map((exp) => {
              const previewUrl = assets?.rawTargetPreviews.get(exp.id);
              const isSelected = selectedExp?.id === exp.id;
              const roles = roleLabels(exp.id);
              return (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => setSelectedExpId(exp.id)}
                  className={`group text-left bg-[#12151C] rounded-lg overflow-hidden border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59A3C] ${
                    isSelected
                      ? 'border-[#E59A3C]'
                      : 'border-white/[0.08] hover:border-white/[0.22]'
                  }`}
                >
                  <div className="aspect-square w-full bg-[#0B0D11] overflow-hidden">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt={exp.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[12px] text-[#8E97A8]">
                        Laster rute
                      </div>
                    )}
                  </div>
                  <div className="p-3 space-y-1">
                    <div className="text-[13px] font-medium text-[#F1F4F8] truncate">
                      {exp.label}
                    </div>
                    <div className="text-[11.5px] text-[#8E97A8] truncate">
                      {roles.length > 0 ? (
                        <span className="text-[#E59A3C]">{roles.join(' · ')}</span>
                      ) : (
                        <span>
                          Rute {exp.gridRow + 1},{exp.gridCol + 1}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Role Assignment Bar for Selected Target */}
          {selectedExp && (
            <div className="bg-[#12151C] border border-white/[0.08] rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h3 className="text-[14.5px] font-semibold text-[#F1F4F8]">
                    Valgt målbilde: {selectedExp.label}
                  </h3>
                  <p className="text-[12.5px] text-[#8E97A8] mt-0.5">
                    {selectedExp.description}
                  </p>
                </div>

                <div>
                  <input
                    ref={singleTargetInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadSingleTarget(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => singleTargetInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Erstatt kun dette målbildet
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.08] space-y-2">
                <div className="text-[12px] text-[#8E97A8]">
                  Koble målbildet til tekstur- og disokklusjonsroller i Ava Engine:
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    {
                      field: 'baseExpressionId' as const,
                      label: 'Grunnposisjon (0 %)',
                    },
                    {
                      field: 'happyMouthTargetId' as const,
                      label: 'Mål: Åpen og glad',
                    },
                    {
                      field: 'disocclusionTargetId' as const,
                      label: 'Disokklusjon (lukket øyelokk)',
                    },
                    {
                      field: 'heavyLidTargetId' as const,
                      label: 'Mål for tungt øyelokk',
                    },
                    {
                      field: 'mildSmileMouthTargetId' as const,
                      label: 'Mildt smil (munn)',
                    },
                    {
                      field: 'boredMouthTargetId' as const,
                      label: 'Kjedsomhet (munn)',
                    },
                    {
                      field: 'wonderMouthTargetId' as const,
                      label: 'Undring (munn)',
                    },
                  ].map((item) => {
                    const active = pose[item.field] === selectedExp.id;
                    return (
                      <button
                        key={item.field}
                        type="button"
                        onClick={() => {
                          onUpdatePose((p) => ({ ...p, [item.field]: selectedExp.id }), true);
                          onNotify(`«${selectedExp.label}» satt som ${item.label.toLowerCase()}.`);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/50'
                            : 'bg-[#191D26] text-[#F1F4F8] border-white/[0.08] hover:border-white/[0.2]'
                        }`}
                      >
                        {active && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
      </div>
    </div>
  );
}
