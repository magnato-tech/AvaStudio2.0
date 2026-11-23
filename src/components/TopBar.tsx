import { Cloud, CloudOff, Download, RefreshCw, Users } from 'lucide-react';
import { BasePose, CharacterProject, WorkspaceTab } from '../types/studio';
import { FirestoreSyncState } from '../storage/firestoreDb';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  characters: CharacterProject[];
  activeCharacterId: string;
  onSelectCharacter: (characterId: string) => void;
  onCreateCharacter: () => void;
  poses: BasePose[];
  activePoseId: string;
  onSelectPose: (poseId: string) => void;
  onExportPackage: () => void;
  firestoreSync: FirestoreSyncState;
}

const NAV_ITEMS: { id: WorkspaceTab; label: string }[] = [
  { id: 'reference', label: 'Poser' },
  { id: 'editor', label: 'ArtMesh-editor' },
  { id: 'micromimicry', label: 'Mikromimikk' },
  { id: 'transitions', label: 'Overganger' },
  { id: 'player', label: 'Ava Player' },
  { id: 'versions', label: 'Versjoner' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  characters,
  activeCharacterId,
  onSelectCharacter,
  onCreateCharacter,
  poses,
  activePoseId,
  onSelectPose,
  onExportPackage,
  firestoreSync,
}: TopBarProps) {
  const syncLabel =
    firestoreSync.status === 'synced'
      ? 'Firestore lagret'
      : firestoreSync.status === 'saving'
        ? 'Lagrer til Firestore…'
        : firestoreSync.status === 'connecting'
          ? 'Kobler til Firestore…'
          : firestoreSync.status === 'error'
            ? 'Firestore-feil'
            : 'Koble Firestore';

  const syncTitle =
    firestoreSync.status === 'synced' && firestoreSync.lastSyncedAt
      ? `Synkronisert mot ${firestoreSync.projectId} (${firestoreSync.collectionName})`
      : firestoreSync.errorMessage ?? 'Konfigurer permanent Firestore-lagring under Versjoner';

  return (
    <header className="h-14 shrink-0 border-b border-white/[0.08] bg-[#12151C] px-6 flex items-center justify-between gap-6">
      {/* Zone 1: Brand wordmark + Global Character Switcher + Active Pose Switcher */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => onSelectTab('reference')}
          className="font-[family-name:var(--font-display)] text-[16px] font-semibold tracking-tight text-[#F1F4F8] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59A3C] rounded-sm"
        >
          Ava Studio
        </button>

        {/* Character Switcher in Main Menu */}
        <div className="flex items-center gap-1.5 pl-3 border-l border-white/[0.08]">
          <Users className="w-3.5 h-3.5 text-[#E59A3C] shrink-0" aria-hidden="true" />
          <label className="sr-only" htmlFor="topbar-character-select">
            Velg karakter
          </label>
          <select
            id="topbar-character-select"
            value={activeCharacterId}
            onChange={(e) => {
              if (e.target.value === '__new_character__') {
                onCreateCharacter();
              } else {
                onSelectCharacter(e.target.value);
              }
            }}
            className="px-2.5 py-1 text-[12px] font-semibold bg-[#191D26] border border-[#E59A3C]/40 rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C] max-w-[140px] truncate"
          >
            {characters.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
            <option value="__new_character__">+ Ny karakter…</option>
          </select>
        </div>

        {/* Active Pose Switcher */}
        {poses.length > 0 && (
          <div className="flex items-center gap-1.5 pl-2 border-l border-white/[0.08]">
            <label className="sr-only" htmlFor="topbar-pose-select">
              Aktiv grunnposisjon
            </label>
            <select
              id="topbar-pose-select"
              value={activePoseId}
              onChange={(e) => onSelectPose(e.target.value)}
              className="px-2.5 py-1 text-[12px] font-medium bg-[#0B0D11] border border-white/[0.1] rounded-md text-[#F1F4F8] focus:outline-none focus:border-[#E59A3C] max-w-[205px] truncate"
            >
              {poses.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Zone 2: Concise single-line navigation tabs */}
      <nav aria-label="Arbeidsflater" className="flex items-center gap-6 h-full overflow-x-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative h-full flex items-center text-[13.5px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:text-[#F1F4F8] ${
                isActive ? 'text-[#F1F4F8]' : 'text-[#8E97A8] hover:text-[#F1F4F8]'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#E59A3C]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Cloud sync status + Primary CTA */}
      <div className="shrink-0 flex items-center gap-3">
        <button
          type="button"
          onClick={() => onSelectTab('versions')}
          title={syncTitle}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
            firestoreSync.status === 'synced'
              ? 'bg-[#22C55E]/10 text-[#22C55E] border-[#22C55E]/25 hover:bg-[#22C55E]/15'
              : firestoreSync.status === 'saving' || firestoreSync.status === 'connecting'
                ? 'bg-[#E59A3C]/10 text-[#E59A3C] border-[#E59A3C]/30'
                : firestoreSync.status === 'error'
                  ? 'bg-[#EF4444]/10 text-[#EF4444] border-[#EF4444]/35 hover:bg-[#EF4444]/15'
                  : 'bg-[#191D26] text-[#8E97A8] border-white/[0.08] hover:text-[#F1F4F8]'
          }`}
        >
          {firestoreSync.status === 'saving' || firestoreSync.status === 'connecting' ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : firestoreSync.status === 'synced' ? (
            <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <CloudOff className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {syncLabel}
        </button>

        <button
          type="button"
          onClick={onExportPackage}
          className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium bg-[#E59A3C] text-[#0B0D11] rounded-md hover:bg-[#EEA94F] transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59A3C] focus-visible:ring-offset-2 focus-visible:ring-offset-[#12151C]"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Eksporter pakke
        </button>
      </div>
    </header>
  );
}
