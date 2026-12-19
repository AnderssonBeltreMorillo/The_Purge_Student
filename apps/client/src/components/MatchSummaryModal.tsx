import { DEFAULT_LEADERBOARD_LIMIT, abbreviateEmail, buildRankedSlice, type RankableMetrics } from "@purge/shared";
import { useMemo, useState } from "react";
import type { PlayerSnapshot, TeamSnapshot } from "../network/ColyseusClient";
import { purgeRoomClient } from "../network/ColyseusClient";
import { useGameStore } from "../store/useGameStore";
import { CURRENT_ROW_CLASS } from "./LeaderboardTable";

interface Props {
  readonly players: readonly PlayerSnapshot[];
  readonly teams: readonly TeamSnapshot[];
  readonly sessionId: string | null;
  readonly winnerType: "" | "SOLO" | "TEAM";
  readonly winnerId: string;
  readonly winnerName: string;
}

interface IndividualRow extends RankableMetrics {
  readonly player: PlayerSnapshot;
  readonly teamName: string;
  readonly isWinner: boolean;
}

interface TeamRow extends RankableMetrics {
  readonly id: string;
  readonly label: string;
  readonly members: readonly PlayerSnapshot[];
  readonly isCurrent: boolean;
  readonly isWinner: boolean;
}

export function MatchSummaryModal({ players, teams, sessionId, winnerType, winnerId, winnerName }: Props): React.JSX.Element {
  const me = players.find((p) => p.sessionId === sessionId) ?? null;
  const host = useGameStore((s) => s.hostSessionId);
  const ranked = useGameStore((s) => s.ranked);
  const disconnect = useGameStore((s) => s.disconnect);
  const [view, setView] = useState<"individual" | "teams">("individual");
  const myXpPct = me && me.xpForNextLevel > 0 ? Math.max(0, Math.min(100, (me.xpIntoCurrentLevel / me.xpForNextLevel) * 100)) : 0;
  const leveledUp = (me?.xpGained ?? 0) > 0 && me !== null && me.xpIntoCurrentLevel < me.xpGained;

  const individualSlice = useMemo(() => {
    const rows: IndividualRow[] = players.map((p) => {
      const team = p.teamId ? teams.find((t) => t.id === p.teamId) : null;
      const isWinner =
        (winnerType === "TEAM" && p.teamId !== "" && p.teamId === winnerId) ||
        (winnerType === "SOLO" && p.sessionId === winnerId);
      return {
        player: p,
        teamName: team ? team.name : "Solo",
        isWinner,
        points: p.pointsEarned,
        kills: p.kills,
        deaths: p.deaths,
        xp: p.xpGained,
      };
    });
    return buildRankedSlice(rows, DEFAULT_LEADERBOARD_LIMIT, (row) => row.player.sessionId === sessionId);
  }, [players, teams, sessionId, winnerType, winnerId]);

  const teamSlice = useMemo(() => {
    const byTeam = new Map<string, PlayerSnapshot[]>();
    const solos: PlayerSnapshot[] = [];
    for (const p of players) {
      if (p.teamId && teams.some((t) => t.id === p.teamId)) {
        const list = byTeam.get(p.teamId) ?? [];
        list.push(p);
        byTeam.set(p.teamId, list);
      } else {
        solos.push(p);
      }
    }
    const rows: TeamRow[] = [];
    for (const [teamId, members] of byTeam.entries()) {
      const team = teams.find((t) => t.id === teamId)!;
      rows.push({
        id: teamId,
        label: team.name,
        members,
        points: team.points,
        kills: members.reduce((sum, m) => sum + m.kills, 0),
        deaths: members.reduce((sum, m) => sum + m.deaths, 0),
        xp: members.reduce((sum, m) => sum + m.xpGained, 0),
        isCurrent: members.some((m) => m.sessionId === sessionId),
        isWinner: winnerType === "TEAM" && winnerId === teamId,
      });
    }
    for (const solo of solos) {
      rows.push({
        id: `solo:${solo.sessionId}`,
        label: `Solo · ${solo.displayName}`,
        members: [solo],
        points: solo.pointsEarned,
        kills: solo.kills,
        deaths: solo.deaths,
        xp: solo.xpGained,
        isCurrent: solo.sessionId === sessionId,
        isWinner: winnerType === "SOLO" && winnerId === solo.sessionId,
      });
    }
    return buildRankedSlice(rows, DEFAULT_LEADERBOARD_LIMIT, (row) => row.isCurrent);
  }, [players, teams, sessionId, winnerType, winnerId]);

  const renderIndividualRow = (rank: number, row: IndividualRow, isCurrent: boolean, pinned = false) => {
    const p = row.player;
    const rowStyle = isCurrent
      ? CURRENT_ROW_CLASS
      : row.isWinner
        ? "bg-amber-500/10 text-amber-100"
        : "text-slate-200";
    return (
      <tr key={`${pinned ? "pinned-" : ""}${p.sessionId}`} className={`border-t border-slate-800 ${rowStyle}`}>
        <td className="whitespace-nowrap px-2 py-1.5 font-mono text-amber-200">#{rank}</td>
        <td className="max-w-[140px] truncate px-2 py-1.5" title={p.displayName}>
          {p.displayName}
          {isCurrent && (
            <span className="ml-1.5 inline-block rounded border border-sky-300/40 bg-sky-400/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-200">
              Tú
            </span>
          )}
        </td>
        <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-300">{p.matricula || "—"}</td>
        <td className="max-w-[160px] truncate px-2 py-1.5 text-slate-400" title={p.email}>
          <span className="hidden md:inline">{p.email || "—"}</span>
          <span className="md:hidden">{abbreviateEmail(p.email)}</span>
        </td>
        <td className="whitespace-nowrap px-2 py-1.5">{row.teamName}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono">{p.kills}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-300">{p.deaths}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono font-bold text-emerald-300">{p.pointsEarned}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-amber-200">+{p.xpGained}</td>
      </tr>
    );
  };

  const renderTeamRow = (rank: number, row: TeamRow, isCurrent: boolean, pinned = false) => {
    const rowStyle = isCurrent
      ? CURRENT_ROW_CLASS
      : row.isWinner
        ? "bg-amber-500/10 text-amber-100"
        : "text-slate-200";
    const names = row.members.map((m) => m.displayName).join(", ");
    return (
      <tr key={`${pinned ? "pinned-" : ""}${row.id}`} className={`border-t border-slate-800 ${rowStyle}`}>
        <td className="whitespace-nowrap px-2 py-1.5 font-mono text-amber-200">#{rank}</td>
        <td className="whitespace-nowrap px-2 py-1.5 font-semibold">
          {row.label}
          {isCurrent && (
            <span className="ml-1.5 inline-block rounded border border-sky-300/40 bg-sky-400/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-200">
              Tu bando
            </span>
          )}
        </td>
        <td className="max-w-[220px] truncate px-2 py-1.5 text-slate-300" title={names}>{names}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono">{row.kills}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-300">{row.deaths}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono font-bold text-emerald-300">{row.points}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-amber-200">+{row.xp}</td>
      </tr>
    );
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div role="dialog" aria-label="Fin de partida" aria-modal="true" className="max-h-[92dvh] w-full max-w-5xl overflow-auto rounded-2xl border border-amber-400/40 bg-slate-950/95 p-5 shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-[0.25em] text-amber-300">
          Fin de partida{!ranked ? " · Modo Práctica" : ""}
        </p>
        <h2 className="mt-1 text-2xl font-black text-white">
          Ganador: {winnerType === "TEAM" ? winnerName : winnerType === "SOLO" ? winnerName : "Sin ganador"}
        </h2>
        {!ranked && (
          <p className="mt-2 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
            Modo Práctica: esta partida no suma puntos, kills, victorias ni XP al ranking global.
          </p>
        )}

        {me && (
          <div className="mt-3 rounded-lg border border-slate-700/60 bg-slate-900/70 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p className="font-semibold text-slate-100">
                Tu progreso · <span className="font-mono text-xs text-sky-300">{me.matricula}</span>
              </p>
              <p className="text-emerald-300">+{me.xpGained} XP · {me.pointsEarned} pts</p>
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

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setView("individual")}
              className={`rounded-md px-3 py-1 font-semibold transition ${
                view === "individual" ? "bg-sky-500/25 text-sky-100" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Individual ({individualSlice.total})
            </button>
            <button
              type="button"
              onClick={() => setView("teams")}
              className={`rounded-md px-3 py-1 font-semibold transition ${
                view === "teams" ? "bg-sky-500/25 text-sky-100" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Por equipo ({teamSlice.total})
            </button>
          </div>
          <p className="text-[10px] text-slate-400">Orden estricto: Puntos → Kills → Menos muertes → XP</p>
        </div>

        <div className="mt-2 max-h-[45vh] overflow-auto rounded-lg border border-slate-700/60">
          {view === "individual" ? (
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-300">
                <tr>
                  <th className="px-2 py-2">#</th>
                  <th className="px-2 py-2">Usuario</th>
                  <th className="px-2 py-2">Matrícula</th>
                  <th className="px-2 py-2">Correo</th>
                  <th className="px-2 py-2">Bando</th>
                  <th className="px-2 py-2 text-right">Kills</th>
                  <th className="px-2 py-2 text-right">Muertes</th>
                  <th className="px-2 py-2 text-right">Puntos</th>
                  <th className="px-2 py-2 text-right">XP</th>
                </tr>
              </thead>
              <tbody>
                {individualSlice.top.map((r) => renderIndividualRow(r.rank, r.item, r.isCurrent))}
                {individualSlice.pinned && (
                  <>
                    <tr aria-label="Posiciones intermedias" className="border-t border-dashed border-slate-700 bg-slate-900/50">
                      <td colSpan={9} className="py-1 text-center font-mono text-sm tracking-[0.4em] text-slate-400">···</td>
                    </tr>
                    {renderIndividualRow(individualSlice.pinned.rank, individualSlice.pinned.item, true, true)}
                  </>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-300">
                <tr>
                  <th className="px-2 py-2">#</th>
                  <th className="px-2 py-2">Bando</th>
                  <th className="px-2 py-2">Integrantes</th>
                  <th className="px-2 py-2 text-right">Kills</th>
                  <th className="px-2 py-2 text-right">Muertes</th>
                  <th className="px-2 py-2 text-right">Puntos</th>
                  <th className="px-2 py-2 text-right">XP</th>
                </tr>
              </thead>
              <tbody>
                {teamSlice.top.map((r) => renderTeamRow(r.rank, r.item, r.isCurrent))}
                {teamSlice.pinned && (
                  <>
                    <tr aria-label="Posiciones intermedias" className="border-t border-dashed border-slate-700 bg-slate-900/50">
                      <td colSpan={7} className="py-1 text-center font-mono text-sm tracking-[0.4em] text-slate-400">···</td>
                    </tr>
                    {renderTeamRow(teamSlice.pinned.rank, teamSlice.pinned.item, true, true)}
                  </>
                )}
              </tbody>
            </table>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {sessionId === host
            ? <button type="button" onClick={() => purgeRoomClient.sendResetMatchRequest()} className="hud-btn primary">Volver al bus · Nueva partida</button>
            : <p className="text-sm text-slate-300">Esperando al anfitrión para volver al bus.</p>}
          <button type="button" onClick={() => void disconnect()} className="hud-btn">Salir al ranking</button>
        </div>
      </div>
    </div>
  );
}
