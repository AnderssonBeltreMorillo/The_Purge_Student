import type { PlayerSnapshot, TeamSnapshot } from "../network/ColyseusClient";
import { purgeRoomClient } from "../network/ColyseusClient";
import { useGameStore } from "../store/useGameStore";

interface Props {
  readonly players: readonly PlayerSnapshot[];
  readonly teams: readonly TeamSnapshot[];
  readonly sessionId: string | null;
  readonly winnerType: "" | "SOLO" | "TEAM";
  readonly winnerId: string;
  readonly winnerName: string;
}

export function MatchSummaryModal({ players, teams, sessionId, winnerType, winnerId, winnerName }: Props): React.JSX.Element {
  const me = players.find((p) => p.sessionId === sessionId) ?? null;
  const host = useGameStore((s) => s.hostSessionId);
  const disconnect = useGameStore((s) => s.disconnect);
  const myXpPct = me && me.xpForNextLevel > 0 ? Math.max(0, Math.min(100, (me.xpIntoCurrentLevel / me.xpForNextLevel) * 100)) : 0;
  const leveledUp = (me?.xpGained ?? 0) > 0 && me !== null && me.xpIntoCurrentLevel < me.xpGained;

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div role="dialog" aria-label="Fin de partida" aria-modal="true" className="max-h-[92dvh] w-full max-w-4xl overflow-auto rounded-2xl border border-amber-400/40 bg-slate-950/95 p-5 shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-[0.25em] text-amber-300">Fin de partida</p>
        <h2 className="mt-1 text-2xl font-black text-white">Ganador: {winnerType === "TEAM" ? winnerName : winnerType === "SOLO" ? `Jugador ${winnerName}` : "Sin ganador"}</h2>

        {me && (
          <div className="mt-3 rounded-lg border border-slate-700/60 bg-slate-900/70 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p className="font-semibold text-slate-100">Tu progreso</p>
              <p className="text-emerald-300">+{me.xpGained} XP</p>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-300">
              <span className="font-semibold text-amber-200">Nivel {me.level}</span>
              <span className="font-mono text-slate-400">{me.xpIntoCurrentLevel}/{me.xpForNextLevel} XP</span>
            </div>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-700">
              <div className="h-full bg-gradient-to-r from-sky-400 to-emerald-400" style={{ width: `${myXpPct}%` }} />
            </div>
            <p className="mt-1 text-[11px] text-slate-400">XP total: {me.totalXp}</p>
            {leveledUp && <p className="mt-2 rounded bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-200">¡Subiste de nivel!</p>}
          </div>
        )}

        <div className="mt-4 max-h-[45vh] overflow-auto rounded-lg border border-slate-700/60">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-slate-900/80 text-slate-300">
              <tr>
                <th className="px-2 py-2">Jugador</th><th className="px-2 py-2">Bando</th><th className="px-2 py-2">Nivel</th><th className="px-2 py-2">Kills</th><th className="px-2 py-2">Muertes</th><th className="px-2 py-2">Puntos</th><th className="px-2 py-2">Herr. únicas</th><th className="px-2 py-2">Revividas</th><th className="px-2 py-2">XP</th>
              </tr>
            </thead>
            <tbody>
              {players.map((p) => {
                const team = p.teamId ? teams.find((t) => t.id === p.teamId) : null;
                const isWinner = (winnerType === "TEAM" && p.teamId !== "" && p.teamId === winnerId) || (winnerType === "SOLO" && p.sessionId === winnerId);
                return (
                  <tr key={p.sessionId} className={`border-t border-slate-800 ${isWinner ? "bg-amber-500/10 text-amber-100" : "text-slate-200"}`}>
                    <td className="px-2 py-1.5">{p.displayName}{p.sessionId === sessionId ? " (tú)" : ""}</td>
                    <td className="px-2 py-1.5">{team ? team.name : "Solo"}</td>
                    <td className="px-2 py-1.5">{p.level}</td>
                    <td className="px-2 py-1.5">{p.kills}</td>
                    <td className="px-2 py-1.5">{p.deaths}</td>
                    <td className="px-2 py-1.5">{p.pointsEarned}</td>
                    <td className="px-2 py-1.5">{p.uniqueToolsCount}</td>
                    <td className="px-2 py-1.5">{p.revivesDone}</td>
                    <td className="px-2 py-1.5 font-semibold text-emerald-300">+{p.xpGained}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {sessionId === host
            ? <button type="button" onClick={() => purgeRoomClient.sendResetMatchRequest()} className="hud-btn primary">Volver al bus · Nueva partida</button>
            : <p className="text-sm text-slate-300">Esperando al anfitrión para volver al bus.</p>}
          <button type="button" onClick={() => void disconnect()} className="hud-btn">Salir</button>
        </div>
      </div>
    </div>
  );
}
