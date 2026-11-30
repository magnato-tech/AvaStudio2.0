import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { BasePose, TargetExpressionDef } from '../types/studio';
import { LoadedPoseAssets } from '../engine/sheetSlicer';
import {
  DEFAULT_REFERENCE_IMAGE,
  DEFAULT_TARGET_SHEET,
} from '../engine/defaultProject';
import { formatTenthsSeconds } from '../engine/emotionEngine';
import { compressImageFileToWebP } from '../engine/imageCompress';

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
  const [legacySheetOpen, setLegacySheetOpen] = useState<boolean>(false);
  const alignCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const sheetInputRef = useRef<HTMLInputElement | null>(null);
  const singleTargetInputRef = useRef<HTMLInputElement | null>(null);

  const selectedExp: TargetExpressionDef | undefined =
    pose.targetExpressions.find((e) => e.id === selectedExpId) ?? pose.targetExpressions[0];

  // Render raw base image (0 %) with optional 3x3 target comparison when legacy sheet section is expanded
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

    ctx.drawImage(assets.referenceCanvas, 0, 0, size, size);

    const targetCanvas = legacySheetOpen ? assets.alignedTargets.get(selectedExpId) : undefined;
    if (targetCanvas && alignBlend > 0.005) {
      ctx.save();
      ctx.globalAlpha = alignBlend;
      ctx.drawImage(targetCanvas, 0, 0, size, size);
      ctx.restore();
    }

    // Subtle crosshair on face midline & eye line
    ctx.save();
    ctx.strokeStyle = 'rgba(229, 154, 60, 0.38)';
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
    legacySheetOpen,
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

  const activeExprCount = pose.emotionExpressions?.length ?? 0;
  const activeTargetImageCount = (pose.emotionExpressions ?? []).filter((e) =>
    Boolean(e.targetImage?.imageId)
  ).length;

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
              const targetCount = (p.emotionExpressions ?? []).filter((e) =>
                Boolean(e.targetImage?.imageId)
              ).length;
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
                        {exprCount} uttrykk · {targetCount} med målbilde
                      </div>
                      <div className="text-[11px] text-[#8E97A8] font-mono tabular-nums">
                        {isDefault ? 'Standard · ' : ''}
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

        {/* Active Pose Header */}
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

        {/* Side-by-side: Active Pose Preview (Left) + Pose Details (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column (5 cols, sticky): Active Pose Portrait Preview & Drop Zone */}
          <section className="lg:col-span-5 lg:sticky lg:top-6 space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) handleUploadReference(file);
            }}
            className="bg-[#12151C] border border-white/[0.08] rounded-lg p-4 space-y-4"
          >
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[#F1F4F8]">Grunnbilde (0 % · Start)</span>
              <span className="font-mono tabular-nums text-[11px] text-[#8E97A8]">
                {assets ? `${assets.width} × ${assets.height} px` : 'Laster…'}
              </span>
            </div>

            <div className="relative aspect-square w-full max-w-[440px] mx-auto bg-[#0B0D11] rounded-md overflow-hidden border border-white/[0.06]">
              <canvas
                ref={alignCanvasRef}
                className="w-full h-full object-contain block"
                aria-label="Grunnbilde (0 %) for valgt grunnposisjon"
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
                Last opp eget bilde
              </button>
              <span className="text-[11.5px] text-[#8E97A8]">
                Dra og slipp bilde på forhåndsvisningen for å bytte
              </span>
            </div>
          </div>
          </section>

          {/* Right Column (7 cols): Character Name, Pose Name, Default Transition Time */}
          <section className="lg:col-span-7">
          <div className="bg-[#12151C] border border-white/[0.08] rounded-lg p-5 space-y-5">
            <div>
              <h2 className="text-[14px] font-semibold text-[#F1F4F8]">
                Poseinnstillinger
              </h2>
              <p className="text-[11.5px] text-[#8E97A8] mt-0.5">
                Grunnposisjonen er bildet slik det er mappet i ArtMesh-editoren (0 %) · {activeExprCount} uttrykk · {activeTargetImageCount} med målbilde
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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

              <p className="text-[12px] text-[#8E97A8] leading-relaxed">
                Opplasting av målbilder per uttrykk, makro-spaker og ArtMesh-finjustering gjøres under <span className="text-[#F1F4F8] font-medium">Mikromimikk</span> og <span className="text-[#F1F4F8] font-medium">ArtMesh-editor → Uttrykk (mål)</span>.
              </p>
            </div>
          </div>
          </section>
        </div>

        {/* Collapsed Advanced Section: Legacy 3x3 Target Sheet */}
        <section className="bg-[#12151C] border border-white/[0.08] rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setLegacySheetOpen((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
            aria-expanded={legacySheetOpen}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {legacySheetOpen ? (
                <ChevronDown className="w-4 h-4 text-[#E59A3C] shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[#8E97A8] shrink-0" aria-hidden="true" />
              )}
              <div>
                <h2 className="text-[14px] font-semibold text-[#F1F4F8]">
                  Avansert: eldre 3×3-målbildeark
                </h2>
                <p className="text-[11.5px] text-[#8E97A8]">
                  Brukes fortsatt av Sofie til disokklusjon (lukkede øyelokk) og teksturroller
                </p>
              </div>
            </div>
            <span className="text-[11.5px] text-[#8E97A8] shrink-0">
              {legacySheetOpen ? 'Skjul' : 'Vis'}
            </span>
          </button>

          {legacySheetOpen && (
          <div className="px-5 pb-5 pt-2 border-t border-white/[0.08] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
                <span className="text-[12px] text-[#8E97A8] whitespace-nowrap">
                  Sammenlign i forhåndsvisning («{selectedExp?.label ?? 'Mål'}»):
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={alignBlend}
                  onChange={(e) => setAlignBlend(parseFloat(e.target.value))}
                  className="studio-slider w-40"
                  aria-label="Sammenligningsblanding mellom grunnposisjon og 3x3-målbilde"
                />
                <span className="font-mono tabular-nums text-[12px] text-[#F1F4F8] w-10">
                  {Math.round(alignBlend * 100)} %
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAlignTools((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                    showAlignTools
                      ? 'bg-[#E59A3C]/15 text-[#E59A3C] border-[#E59A3C]/40'
                      : 'bg-transparent text-[#8E97A8] hover:text-[#F1F4F8] border-white/[0.08]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  3×3-registrering
                </button>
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
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Last opp eget 3×3-ark
                </button>
              </div>
            </div>

            {showAlignTools && (
              <div className="p-3.5 rounded-md bg-[#0B0D11] border border-white/[0.08] space-y-3">
                <p className="text-[12px] text-[#8E97A8]">
                  Finjuster skala og forskyvning slik at 3×3-målbildene ligger pikselpresist over grunnbildet.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* 3x3 Grid of sliced expressions */}
          <div className="lg:col-span-7 grid grid-cols-3 gap-3.5">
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
            <div className="lg:col-span-5 bg-[#12151C] border border-white/[0.08] rounded-lg p-5 space-y-4">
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
          </div>
          </div>
          )}
        </section>
      </div>
    </div>
  );
}
