import React, { useRef, useState } from 'react';
import { Eye, Sparkles, Trophy, Brain, AlertCircle, Smile, Clock, Radio } from 'lucide-react';
import { CharacterProject } from '../types/studio';
import {
  AvaPlayer,
  AvaPlayerCommand,
  AvaPlayerHandle,
  AvaPlayerStatus,
  ChessGameEvent,
  mapChessEventToPlayerCommands,
} from '../player';

interface AvaPlayerSimulatorWorkspaceProps {
  character: CharacterProject;
}

const CHESS_TRIGGERS: {
  id: string;
  label: string;
  sub: string;
  event: ChessGameEvent;
  icon: 'smile' | 'brain' | 'sparkle' | 'alert' | 'trophy' | 'clock';
}[] = [
  { id: 'greeting', label: 'Hilsen / partistart', sub: 'Pose A · kontakt + varmt smil', event: { type: 'greeting' }, icon: 'smile' },
  { id: 'playerTurn', label: 'Spillerens tur', sub: 'Pose A · rolig kontaktblikk', event: { type: 'playerTurn' }, icon: 'smile' },
  { id: 'thinkBoard', label: 'Tenker (studerer brettet)', sub: 'Direkte fade → Pose B', event: { type: 'thinking', complexity: 'normal' }, icon: 'brain' },
  { id: 'thinkDeep', label: 'Tenker hardt (hender)', sub: 'Direkte fade → Pose D / E', event: { type: 'thinking', complexity: 'deep' }, icon: 'brain' },
  { id: 'thinkVariant', label: 'Funderer (ut i lufta)', sub: 'Direkte fade → Pose C', event: { type: 'thinking', complexity: 'variant' }, icon: 'brain' },
  { id: 'tactic', label: 'Aha! Taktikk funnet', sub: 'Rask reaksjon (0,5 s)', event: { type: 'tacticFound' }, icon: 'sparkle' },
  { id: 'blunder', label: 'Tabbe / Overrasket', sub: 'Rask overraskelse', event: { type: 'blunder' }, icon: 'alert' },
  { id: 'losing', label: 'Går mot tap', sub: 'Direkte fade → Pose F', event: { type: 'losing' }, icon: 'alert' },
  { id: 'victory', label: 'Seier / sjakkmatt!', sub: 'Jubel / varm glede', event: { type: 'victory' }, icon: 'trophy' },
  { id: 'waitLong', label: 'Spilleren venter lenge', sub: 'Gradvis kjedsomhet (5,0 s)', event: { type: 'waitingLong' }, icon: 'clock' },
];

export function AvaPlayerSimulatorWorkspace({ character }: AvaPlayerSimulatorWorkspaceProps) {
  const playerRef = useRef<AvaPlayerHandle | null>(null);
  const [autoBlink, setAutoBlink] = useState<boolean>(true);
  const [status, setStatus] = useState<AvaPlayerStatus | null>(null);
  const [log, setLog] = useState<string[]>([
    `// AvaPlayer klar for ${character.name} (${character.poses.length} grunnposisjoner)`,
  ]);

  const sendCommands = (cmds: AvaPlayerCommand[], label?: string) => {
    for (const cmd of cmds) {
      playerRef.current?.send(cmd);
    }
    const entries = cmds.map((c) => `player.send(${JSON.stringify(c)})`);
    if (label) entries.unshift(`// ${label}`);
    setLog((prev) => [...entries, ...prev].slice(0, 14));
  };

  const handleChessEvent = (label: string, event: ChessGameEvent) => {
    const cmds = mapChessEventToPlayerCommands(event, character);
    sendCommands(cmds, `AvaChess: ${label}`);
  };

  const renderIcon = (kind: (typeof CHESS_TRIGGERS)[number]['icon']) => {
    if (kind === 'brain') return <Brain className="w-3.5 h-3.5 text-[#E59A3C] shrink-0" aria-hidden="true" />;
    if (kind === 'sparkle') return <Sparkles className="w-3.5 h-3.5 text-[#E59A3C] shrink-0" aria-hidden="true" />;
    if (kind === 'alert') return <AlertCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" aria-hidden="true" />;
    if (kind === 'trophy') return <Trophy className="w-3.5 h-3.5 text-[#22C55E] shrink-0" aria-hidden="true" />;
    if (kind === 'clock') return <Clock className="w-3.5 h-3.5 text-[#8E97A8] shrink-0" aria-hidden="true" />;
    return <Smile className="w-3.5 h-3.5 text-[#E59A3C] shrink-0" aria-hidden="true" />;
  };

  return (
    <div className="h-full flex bg-[#0B0D11] overflow-hidden">
      {/* Center Live AvaPlayer Stage */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="shrink-0 px-5 py-3 border-b border-white/[0.08] bg-[#12151C] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[12.5px] min-w-0">
            <Radio className="w-3.5 h-3.5 text-[#22C55E] shrink-0" aria-hidden="true" />
            <span className="font-semibold text-[#F1F4F8] whitespace-nowrap">
              Ava Player · {character.name}
            </span>
            <span className="text-[#8E97A8]" aria-hidden="true">·</span>
            <span className="text-[#8E97A8] font-mono tabular-nums truncate">
              {status ? status.activePoseLabel : 'Laster…'}
              {status?.activeExpressionName ? ` · ${status.activeExpressionName}` : ''}
            </span>
            {status && (
              <>
                <span className="text-[#8E97A8]" aria-hidden="true">·</span>
                <span className="text-[11.5px] font-mono tabular-nums text-[#8E97A8] whitespace-nowrap">
                  {status.loadedPoseCount}/{status.totalPoseCount} poser i minne
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label className="flex items-center gap-1.5 text-[12px] text-[#F1F4F8] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={autoBlink}
                onChange={(e) => setAutoBlink(e.target.checked)}
                className="accent-[#E59A3C] w-3.5 h-3.5 rounded"
              />
              Naturlig blunk
            </label>
            <button
              type="button"
              onClick={() => sendCommands([{ type: 'blink' }], 'Blunk')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium bg-[#191D26] hover:bg-[#212633] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5 text-[#E59A3C]" aria-hidden="true" />
              Blunk nå
            </button>
          </div>
        </div>

        {/* Direct Pose Switcher Strip (verifies direct pose-to-pose fade in AvaPlayer) */}
        <div className="shrink-0 px-5 py-2.5 border-b border-white/[0.08] bg-[#0E1117] flex items-center gap-2 overflow-x-auto">
          <span className="text-[11.5px] text-[#8E97A8] whitespace-nowrap shrink-0 pr-1">
            Direkte pose-skift:
          </span>
          {character.poses.map((p) => {
            const isCur = status?.activePoseId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => sendCommands([{ type: 'pose', poseId: p.id }], `Pose ${p.code}`)}
                className={`inline-flex items-center gap-2 px-2 py-1 rounded-md border text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isCur
                    ? 'bg-[#E59A3C]/15 border-[#E59A3C] text-[#F1F4F8]'
                    : 'bg-[#12151C] border-white/[0.08] text-[#8E97A8] hover:text-[#F1F4F8]'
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

        {/* Live Canvas Container */}
        <div className="flex-1 min-h-0 flex items-center justify-center p-5 overflow-hidden">
          <div className="h-full max-w-full aspect-square relative rounded-lg overflow-hidden border border-white/[0.08] bg-[#0F1218]">
            <AvaPlayer
              ref={playerRef}
              character={character}
              autoBlink={autoBlink}
              onStatusChange={setStatus}
              className="w-full h-full object-contain block"
            />
          </div>
        </div>
      </div>

      {/* Right Sidebar (356px): AvaChess Event Simulator & Live Command Log */}
      <aside className="w-[356px] shrink-0 border-l border-white/[0.08] bg-[#12151C] flex flex-col overflow-hidden">
        <div className="shrink-0 px-4 py-3 border-b border-white/[0.08]">
          <h2 className="text-[13.5px] font-semibold text-[#F1F4F8]">
            AvaChess-hendelsessimulator
          </h2>
          <p className="text-[11.5px] text-[#8E97A8] mt-0.5">
            Tester ekte &lt;AvaPlayer /&gt; + ChessBehaviorBridge for {character.name}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* Chess Triggers */}
          <section className="space-y-1.5">
            <h3 className="text-[11.5px] font-semibold text-[#8E97A8] uppercase tracking-wide">
              Sjakkhendelser
            </h3>
            <div className="grid grid-cols-1 gap-1.5">
              {CHESS_TRIGGERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleChessEvent(item.label, item.event)}
                  className="px-3 py-2 text-left rounded-md bg-[#191D26] hover:bg-[#212633] border border-white/[0.08] transition-colors flex items-center gap-2.5"
                >
                  {renderIcon(item.icon)}
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-medium text-[#F1F4F8] truncate">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-[#8E97A8] truncate">{item.sub}</div>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Direct Attention Controls */}
          <section className="space-y-2 pt-3 border-t border-white/[0.08]">
            <h3 className="text-[11.5px] font-semibold text-[#8E97A8] uppercase tracking-wide">
              Blikkretning (attention)
            </h3>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { target: 'user', label: 'Mot spiller' },
                  { target: 'board', label: 'Mot brettet' },
                  { target: 'away', label: 'Se bort' },
                ] as const
              ).map((g) => (
                <button
                  key={g.target}
                  type="button"
                  onClick={() => sendCommands([{ type: 'attention', target: g.target }], g.label)}
                  className="px-2 py-1.5 text-[11.5px] font-medium bg-[#0B0D11] hover:bg-[#191D26] text-[#F1F4F8] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                >
                  {g.label}
                </button>
              ))}
            </div>
          </section>

          {/* Runtime Command Log */}
          <section className="space-y-1.5 pt-3 border-t border-white/[0.08]">
            <h3 className="text-[11.5px] font-semibold text-[#8E97A8] uppercase tracking-wide">
              Signallogg (player.send)
            </h3>
            <div className="p-2.5 rounded-md bg-[#0B0D11] border border-white/[0.08] font-mono text-[10.5px] text-[#8E97A8] space-y-1 max-h-[180px] overflow-y-auto">
              {log.map((line, i) => (
                <div
                  key={i}
                  className={line.startsWith('//') ? 'text-[#E59A3C]' : 'text-[#F1F4F8]/80 break-all'}
                >
                  {line}
                </div>
              ))}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
