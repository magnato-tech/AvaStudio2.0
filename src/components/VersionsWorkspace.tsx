import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Download,
  History,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { CharacterProject, SavedVersion } from '../types/studio';
import { validateCharacterProjectPackage, validateMeshTopology } from '../engine/mathMesh';
import {
  FirebaseStoredConfig,
  FirestoreSyncState,
  getActiveFirebaseConfig,
  parseFirebaseConfigSnippet,
} from '../storage/firestoreDb';
import { importExpressionImages } from '../storage/expressionImageStore';

interface VersionsWorkspaceProps {
  project: CharacterProject;
  firestoreSync: FirestoreSyncState;
  onSaveFirestoreConfig: (config: FirebaseStoredConfig) => Promise<void>;
  onDisconnectFirestore: () => void;
  onSyncToFirestoreNow: () => Promise<void>;
  onPullFromFirestoreNow: () => Promise<void>;
  onPublishToAvaChess: () => Promise<void>;
  publishedInfo: { version: number; publishedAt: string } | null;
  onSaveVersion: (name: string, note: string) => void;
  onRestoreVersion: (version: SavedVersion) => void;
  onDeleteVersion: (versionId: string) => void;
  onExportPackage: (options?: { includeTargetImages?: boolean }) => void;
  onImportPackage: (pkg: CharacterProject) => void;
  onResetAll: () => void;
  onNotify: (msg: string) => void;
}

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('nb-NO', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function VersionsWorkspace({
  project,
  firestoreSync,
  onSaveFirestoreConfig,
  onDisconnectFirestore,
  onSyncToFirestoreNow,
  onPullFromFirestoreNow,
  onPublishToAvaChess,
  publishedInfo,
  onSaveVersion,
  onRestoreVersion,
  onDeleteVersion,
  onExportPackage,
  onImportPackage,
  onResetAll,
  onNotify,
}: VersionsWorkspaceProps) {
  const [versionName, setVersionName] = useState('');
  const [versionNote, setVersionNote] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [includeTargetImages, setIncludeTargetImages] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const targetImageCount = project.poses.reduce(
    (sum, p) => sum + (p.emotionExpressions ?? []).filter((e) => Boolean(e.targetImage?.imageId)).length,
    0
  );

  // Firestore setup form state
  const initialCfg = getActiveFirebaseConfig().config;
  const [showFirestoreForm, setShowFirestoreForm] = useState<boolean>(!initialCfg);
  const [snippetText, setSnippetText] = useState<string>('');
  const [fbApiKey, setFbApiKey] = useState<string>(initialCfg?.apiKey ?? '');
  const [fbProjectId, setFbProjectId] = useState<string>(initialCfg?.projectId ?? '');
  const [fbAuthDomain, setFbAuthDomain] = useState<string>(initialCfg?.authDomain ?? '');
  const [fbAppId, setFbAppId] = useState<string>(initialCfg?.appId ?? '');
  const [fbCollection, setFbCollection] = useState<string>(
    initialCfg?.collectionName ?? 'ava_studio_projects'
  );
  const [fbUseAnonAuth, setFbUseAnonAuth] = useState<boolean>(
    initialCfg?.useAnonymousAuth ?? true
  );
  const [fbBusy, setFbBusy] = useState<boolean>(false);

  const handleParseSnippet = (text: string) => {
    setSnippetText(text);
    const parsed = parseFirebaseConfigSnippet(text);
    if (parsed) {
      setFbApiKey(parsed.apiKey);
      setFbProjectId(parsed.projectId);
      setFbAuthDomain(parsed.authDomain);
      setFbAppId(parsed.appId ?? '');
    }
  };

  const handleSubmitFirestoreConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbApiKey.trim() || !fbProjectId.trim()) {
      onNotify('Fyll inn både Project ID og API Key (eller lim inn firebaseConfig fra Firebase Console).');
      return;
    }
    setFbBusy(true);
    try {
      await onSaveFirestoreConfig({
        apiKey: fbApiKey.trim(),
        projectId: fbProjectId.trim(),
        authDomain: fbAuthDomain.trim() || `${fbProjectId.trim()}.firebaseapp.com`,
        appId: fbAppId.trim() || undefined,
        collectionName: fbCollection.trim() || 'ava_studio_projects',
        useAnonymousAuth: fbUseAnonAuth,
      });
      setShowFirestoreForm(false);
      setSnippetText('');
    } finally {
      setFbBusy(false);
    }
  };

  const handleCreateSnapshot = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = versionName.trim() || `Kalibrering #${project.versions.length + 1}`;
    onSaveVersion(trimmed, versionNote.trim() || 'Manuell versjonslagring fra Ava Studio');
    setVersionName('');
    setVersionNote('');
  };

  const handleImportFile = async (file: File) => {
    setImportErrors([]);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const rawImages =
        parsed && typeof parsed === 'object' && parsed.expressionImages && typeof parsed.expressionImages === 'object'
          ? (parsed.expressionImages as Record<string, string>)
          : null;
      const { expressionImages: _ignored, ...projectCandidate } = parsed;

      const result = validateCharacterProjectPackage(projectCandidate);
      if (!result.ok) {
        setImportErrors(result.errors);
        return;
      }
      let restoredImages = 0;
      if (rawImages) {
        restoredImages = await importExpressionImages(rawImages);
      }
      onImportPackage(result.project);
      onNotify(
        restoredImages > 0
          ? `Karakterpakke «${result.project.name}» importert med ${restoredImages} målbilder.`
          : `Karakterpakke «${result.project.name}» importert og validert.`
      );
    } catch {
      setImportErrors(['Kunne ikke lese JSON-filen. Kontroller at filen er gyldig JSON.']);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D11] px-6 py-6">
      <div className="max-w-[1200px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left column (7 cols): Named Versions */}
        <section className="lg:col-span-7 space-y-6">
          <div className="border-b border-white/[0.08] pb-3">
            <h1 className="text-[18px] font-semibold text-[#F1F4F8]">
              Navngitte versjoner (lokal lagring)
            </h1>
            <p className="text-[12.5px] text-[#8E97A8] mt-0.5">
              Lagre trygge sjekkpunkter i IndexedDB slik at uheldige rigg-endringer alltid kan reverseres
            </p>
          </div>

          <form
            onSubmit={handleCreateSnapshot}
            className="bg-[#12151C] border border-white/[0.08] rounded-lg p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5">
                <span className="block text-[12px] text-[#8E97A8]">Versjonsnavn</span>
                <input
                  type="text"
                  placeholder="F.eks. Godkjent øyelokk 0–100 %"
                  value={versionName}
                  onChange={(e) => setVersionName(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] placeholder:text-[#8E97A8]/60 focus:outline-none focus:border-[#E59A3C]"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[12px] text-[#8E97A8]">Notat (valgfritt)</span>
                <input
                  type="text"
                  placeholder="Hva ble justert eller godkjent?"
                  value={versionNote}
                  onChange={(e) => setVersionNote(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] placeholder:text-[#8E97A8]/60 focus:outline-none focus:border-[#E59A3C]"
                />
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium bg-[#E59A3C] text-[#0B0D11] rounded-md hover:bg-[#EEA94F] transition-colors whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                Lagre ny versjon
              </button>
            </div>
          </form>

          {/* Saved versions table/list */}
          <div className="bg-[#12151C] border border-white/[0.08] rounded-lg divide-y divide-white/[0.06]">
            {project.versions.length === 0 ? (
              <div className="p-8 text-center text-[13px] text-[#8E97A8]">
                Ingen lagrede versjoner ennå. Opprett et sjekkpunkt ovenfor før du gjør større endringer.
              </div>
            ) : (
              project.versions.map((ver) => {
                const rRep = validateMeshTopology(
                  ver.poseSnapshot.rig.rightEye.blink.points,
                  ver.poseSnapshot.rig.rightEye.blink.triangles,
                  ver.poseSnapshot.rig.rightEye.blink.useMidKeyform
                );
                const lRep = validateMeshTopology(
                  ver.poseSnapshot.rig.leftEye.blink.points,
                  ver.poseSnapshot.rig.leftEye.blink.triangles,
                  ver.poseSnapshot.rig.leftEye.blink.useMidKeyform
                );
                const meshOk = rRep.valid && lRep.valid;
                const ptCount =
                  ver.poseSnapshot.rig.rightEye.blink.points.length +
                  ver.poseSnapshot.rig.leftEye.blink.points.length;

                return (
                  <div
                    key={ver.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="text-[14px] font-medium text-[#F1F4F8] truncate">
                        {ver.name}
                      </div>
                      <p className="text-[12.5px] text-[#8E97A8]">{ver.note}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#8E97A8] pt-0.5">
                        <span className="font-mono tabular-nums">{formatDate(ver.createdAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{ptCount} øyepunkter</span>
                        <span aria-hidden="true">·</span>
                        <span className={meshOk ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                          {meshOk ? 'Gyldig topologi' : 'Topologiadvarsel'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRestoreVersion(ver)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                        Gjenopprett
                      </button>
                      {project.versions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteVersion(ver.id)}
                          aria-label={`Slett versjon ${ver.name}`}
                          className="p-1.5 text-[#8E97A8] hover:text-[#EF4444] rounded-md transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right column (5 cols): Permanent Firestore Sync + Validated JSON Export & Import */}
        <section className="lg:col-span-5 space-y-6">
          {/* Permanent Firestore Cloud Storage Panel */}
          <div className="border-b border-white/[0.08] pb-3 flex items-baseline justify-between gap-3">
            <div>
              <h2 className="text-[18px] font-semibold text-[#F1F4F8]">
                Firestore skylagring
              </h2>
              <p className="text-[12.5px] text-[#8E97A8] mt-0.5">
                Lagrer grunnposisjoner, elementer, mimikk og sekvenser permanent
              </p>
            </div>
            {firestoreSync.status !== 'unconfigured' && (
              <button
                type="button"
                onClick={() => setShowFirestoreForm((v) => !v)}
                className="text-[12px] text-[#8E97A8] hover:text-[#F1F4F8] whitespace-nowrap"
              >
                {showFirestoreForm ? 'Skjul oppsett' : 'Oppsett'}
              </button>
            )}
          </div>

          <div className="bg-[#12151C] border border-white/[0.08] rounded-lg p-5 space-y-4">
            {/* Live status line */}
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  {firestoreSync.status === 'synced' ? (
                    <>
                      <Cloud className="w-4 h-4 text-[#22C55E] shrink-0" aria-hidden="true" />
                      <span className="text-[#22C55E]">Tilkoblet og synkronisert</span>
                    </>
                  ) : firestoreSync.status === 'saving' || firestoreSync.status === 'connecting' ? (
                    <>
                      <RefreshCw className="w-4 h-4 text-[#E59A3C] animate-spin shrink-0" aria-hidden="true" />
                      <span className="text-[#E59A3C]">
                        {firestoreSync.status === 'saving' ? 'Lagrer til Firestore…' : 'Kobler til Firestore…'}
                      </span>
                    </>
                  ) : firestoreSync.status === 'error' ? (
                    <>
                      <CloudOff className="w-4 h-4 text-[#EF4444] shrink-0" aria-hidden="true" />
                      <span className="text-[#EF4444]">Tilkoblings- eller rettighetsfeil</span>
                    </>
                  ) : (
                    <>
                      <CloudOff className="w-4 h-4 text-[#8E97A8] shrink-0" aria-hidden="true" />
                      <span className="text-[#F1F4F8]">Ikke koblet til Firestore</span>
                    </>
                  )}
                </div>

                {firestoreSync.projectId ? (
                  <p className="text-[11.5px] text-[#8E97A8] font-mono tabular-nums break-all">
                    {firestoreSync.projectId} · {firestoreSync.collectionName}/{project.id}
                    {firestoreSync.lastSyncedAt ? ` · ${formatDate(firestoreSync.lastSyncedAt)}` : ''}
                  </p>
                ) : (
                  <p className="text-[12px] text-[#8E97A8]">
                    Endringer lagres lokalt i IndexedDB. Koble til ditt Firebase-prosjekt via <span className="font-mono text-[#F1F4F8]">.env</span> eller lim inn konfigurasjonen nedenfor.
                  </p>
                )}
              </div>
            </div>

            {firestoreSync.errorMessage && (
              <div
                role="alert"
                className="bg-[#EF4444]/10 border border-[#EF4444]/40 rounded-md p-3 text-[12px] text-[#F1F4F8]/90 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" aria-hidden="true" />
                <span>{firestoreSync.errorMessage}</span>
              </div>
            )}

            {/* Quick sync actions when configured */}
            {firestoreSync.status !== 'unconfigured' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={firestoreSync.status === 'saving' || firestoreSync.status === 'connecting'}
                  onClick={() => void onSyncToFirestoreNow()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#E59A3C] text-[#0B0D11] hover:bg-[#EEA94F] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                  Lagre til Firestore nå
                </button>
                <button
                  type="button"
                  disabled={firestoreSync.status === 'saving' || firestoreSync.status === 'connecting'}
                  onClick={() => void onPullFromFirestoreNow()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  <CloudDownload className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Hent fra Firestore
                </button>
                <button
                  type="button"
                  disabled={firestoreSync.status === 'saving' || firestoreSync.status === 'connecting'}
                  onClick={() => void onPublishToAvaChess()}
                  title="Valider topologi og publiser frosset produksjonsversjon til ava_published_characters for AvaChess"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[#22C55E] border border-[#22C55E]/40 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Publiser til AvaChess
                  {publishedInfo ? ` (v${publishedInfo.version})` : ''}
                </button>
                {firestoreSync.source === 'local' && (
                  <button
                    type="button"
                    onClick={() => {
                      onDisconnectFirestore();
                      setShowFirestoreForm(true);
                    }}
                    className="ml-auto text-[11.5px] text-[#8E97A8] hover:text-[#EF4444] transition-colors whitespace-nowrap"
                  >
                    Koble fra
                  </button>
                )}
              </div>
            )}

            {/* Firebase config form (paste snippet or enter fields) */}
            {showFirestoreForm && (
              <form
                onSubmit={(e) => void handleSubmitFirestoreConfig(e)}
                className="pt-3 border-t border-white/[0.08] space-y-3"
              >
                <label className="block space-y-1">
                  <span className="text-[11.5px] text-[#8E97A8]">
                    Lim inn <span className="font-mono text-[#F1F4F8]">firebaseConfig</span> fra Firebase Console (fyller ut feltene automatisk)
                  </span>
                  <textarea
                    rows={3}
                    value={snippetText}
                    onChange={(e) => handleParseSnippet(e.target.value)}
                    placeholder={'const firebaseConfig = {\n  apiKey: "...",\n  projectId: "..."\n};'}
                    className="w-full px-2.5 py-2 text-[11.5px] font-mono bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] placeholder:text-[#8E97A8]/45 focus:outline-none focus:border-[#E59A3C]"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8E97A8]">Project ID *</span>
                    <input
                      type="text"
                      value={fbProjectId}
                      onChange={(e) => setFbProjectId(e.target.value)}
                      placeholder="f.eks. avachess-prod"
                      className="w-full px-2.5 py-1.5 text-[12px] font-mono bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8E97A8]">API Key *</span>
                    <input
                      type="text"
                      value={fbApiKey}
                      onChange={(e) => setFbApiKey(e.target.value)}
                      placeholder="AIza..."
                      className="w-full px-2.5 py-1.5 text-[12px] font-mono bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8E97A8]">Auth Domain</span>
                    <input
                      type="text"
                      value={fbAuthDomain}
                      onChange={(e) => setFbAuthDomain(e.target.value)}
                      placeholder="prosjekt.firebaseapp.com"
                      className="w-full px-2.5 py-1.5 text-[12px] font-mono bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8E97A8]">Firestore-samling</span>
                    <input
                      type="text"
                      value={fbCollection}
                      onChange={(e) => setFbCollection(e.target.value)}
                      placeholder="ava_studio_projects"
                      className="w-full px-2.5 py-1.5 text-[12px] font-mono bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C]"
                    />
                  </label>
                </div>

                <label className="flex items-center justify-between gap-2 text-[12px] text-[#F1F4F8]/90 cursor-pointer pt-0.5">
                  <span>Bruk anonym Firebase Auth (faller tilbake til direkte klient)</span>
                  <input
                    type="checkbox"
                    checked={fbUseAnonAuth}
                    onChange={(e) => setFbUseAnonAuth(e.target.checked)}
                    className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                  />
                </label>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={fbBusy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium bg-[#E59A3C] text-[#0B0D11] hover:bg-[#EEA94F] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                    {fbBusy ? 'Kobler til…' : 'Koble til og lagre'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="border-b border-white/[0.08] pb-3 pt-2">
            <h2 className="text-[18px] font-semibold text-[#F1F4F8]">
              Karakterpakke (JSON)
            </h2>
            <p className="text-[12.5px] text-[#8E97A8] mt-0.5">
              Skjemaversjon <span className="font-mono tabular-nums">{project.schemaVersion}</span> · Validert eksport og reimport
            </p>
          </div>

          <div className="bg-[#12151C] border border-white/[0.08] rounded-lg p-5 space-y-5">
            <div className="space-y-2">
              <h3 className="text-[14px] font-semibold text-[#F1F4F8]">
                Eksporter for Ava Player / sikkerhetskopi
              </h3>
              <p className="text-[12.5px] text-[#8E97A8] leading-relaxed">
                Pakken inneholder karakterprofil, Pose A-referanser, alle kalibrerte nøkkelformer (start, mellomform og mål), trekanttopologi, beskyttede soner og MediaPipe-retargeting.
              </p>
              <label className="flex items-center gap-2 text-[12px] text-[#F1F4F8]/90 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={includeTargetImages}
                  onChange={(e) => setIncludeTargetImages(e.target.checked)}
                  className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
                />
                <span>
                  Inkluder målbilder
                  {targetImageCount > 0 ? ` (${targetImageCount} lagret)` : ''}
                </span>
              </label>

              <button
                type="button"
                onClick={() => onExportPackage({ includeTargetImages })}
                className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium bg-[#E59A3C] text-[#0B0D11] rounded-md hover:bg-[#EEA94F] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Last ned JSON-karakterpakke
              </button>
            </div>

            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <h3 className="text-[14px] font-semibold text-[#F1F4F8]">
                Importer og valider JSON-pakke
              </h3>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleImportFile(f);
                }}
                className="border border-dashed border-white/[0.16] rounded-md p-5 text-center space-y-2.5 bg-[#0B0D11]/60"
              >
                <p className="text-[12.5px] text-[#8E97A8]">
                  Dra en eksportert <span className="font-mono text-[#F1F4F8]">.json</span>-pakke hit eller velg fil
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-[12.5px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
                  Velg JSON-fil
                </button>
              </div>

              {importErrors.length > 0 && (
                <div
                  role="alert"
                  className="bg-[#EF4444]/10 border border-[#EF4444]/40 rounded-md p-3.5 space-y-1.5"
                >
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#EF4444]">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Validering feilet
                  </div>
                  <ul className="list-disc list-inside text-[12px] text-[#F1F4F8]/90 space-y-0.5">
                    {importErrors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex items-center gap-2 text-[12px] text-[#8E97A8]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0" aria-hidden="true" />
                Automatisk lagret lokalt i nettleserens IndexedDB.
              </div>
            </div>

            <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
              <div className="text-[12px] text-[#8E97A8]">
                Nullstill hele arbeidsområdet tilbake til opprinnelig Pose A-kalibrering:
              </div>
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="px-3 py-1.5 text-[12px] font-medium text-[#EF4444] border border-[#EF4444]/35 rounded-md hover:bg-[#EF4444]/10 transition-colors"
                >
                  Tilbakestill til fabrikkstandard
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onResetAll();
                      setConfirmReset(false);
                    }}
                    className="px-3 py-1.5 text-[12px] font-medium bg-[#EF4444] text-white rounded-md hover:bg-[#DC2626] transition-colors"
                  >
                    Bekreft full nullstilling
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="px-3 py-1.5 text-[12px] text-[#8E97A8] hover:text-[#F1F4F8]"
                  >
                    Avbryt
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
