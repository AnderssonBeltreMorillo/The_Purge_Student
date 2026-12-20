import { abbreviateEmail, normalizeEmail, type LeaderboardEntry } from "@purge/shared";

interface Props {
  readonly entries: readonly LeaderboardEntry[];
  readonly totalPlayers: number;
  readonly currentUserEntry: LeaderboardEntry | null;
  readonly isCurrentUserPinned: boolean;
  readonly currentUserEmail?: string | null;
  readonly loading?: boolean;
  readonly onRefresh?: () => void;
}

export const CURRENT_ROW_CLASS =
  "bg-sky-500/20 text-sky-50 ring-1 ring-inset ring-sky-400/75 shadow-[0_0_16px_rgba(56,189,248,0.25)] font-semibold";

function renderRow(entry: LeaderboardEntry, isCurrent: boolean, pinned = false): React.JSX.Element {
  return (
    <tr
      key={`${pinned ? "pinned-" : ""}${entry.userId}`}
      className={`border-t border-slate-800/90 transition ${
        isCurrent ? CURRENT_ROW_CLASS : "text-slate-200 hover:bg-slate-800/40"
      }`}
      data-current-user={isCurrent ? "true" : undefined}
      data-pinned={pinned ? "true" : undefined}
    >
      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-xs text-amber-200">#{entry.rank}</td>
      <td className="max-w-[140px] truncate px-2 py-1.5" title={entry.displayName}>
        <span>{entry.displayName}</span>
        {isCurrent && (
          <span className="ml-1.5 inline-block rounded bg-sky-400/25 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-sky-200 border border-sky-300/40">
            Tú
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-300">{entry.matricula || "—"}</td>
      <td className="max-w-[170px] truncate px-2 py-1.5 text-slate-400" title={entry.email}>
        <span className="hidden sm:inline">{entry.email}</span>
        <span className="sm:hidden">{abbreviateEmail(entry.email)}</span>
      </td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono">{entry.totalKills}</td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-rose-300">{entry.totalDeaths}</td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono font-bold text-emerald-300">{entry.totalPoints}</td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-300">{entry.matchesPlayed}</td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-amber-200">{entry.xp}</td>
    </tr>
  );
}

export function LeaderboardTable({
  entries,
  totalPlayers,
  currentUserEntry,
  isCurrentUserPinned,
  currentUserEmail,
  loading = false,
  onRefresh,
}: Props): React.JSX.Element {
  const normalizedCurrent = currentUserEmail ? normalizeEmail(currentUserEmail) : "";

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
            Ranking global (Top {entries.length || 10}{totalPlayers > 0 ? ` de ${totalPlayers}` : ""})
          </p>
          <p className="text-[10px] text-slate-500">Orden: Puntos → Kills → Menos muertes → XP</p>
        </div>
        {onRefresh && (
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="rounded border border-slate-600 bg-slate-800 px-2.5 py-1 text-[10px] font-semibold text-sky-200 transition hover:bg-slate-700 disabled:opacity-50"
          >
            {loading ? "Actualizando..." : "Actualizar"}
          </button>
        )}
      </div>

      {loading && entries.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Cargando ranking...</p>
      ) : entries.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Aún no hay jugadores registrados en el ranking.</p>
      ) : (
        <div className="mt-3 max-h-72 overflow-auto rounded-lg border border-slate-700/70 bg-slate-950/60">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 z-10 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-2 py-2">#</th>
                <th className="px-2 py-2">Usuario</th>
                <th className="px-2 py-2">Matrícula</th>
                <th className="px-2 py-2">Correo</th>
                <th className="px-2 py-2 text-right">Kills</th>
                <th className="px-2 py-2 text-right">Muertes</th>
                <th className="px-2 py-2 text-right">Puntos</th>
                <th className="px-2 py-2 text-right">Partidas</th>
                <th className="px-2 py-2 text-right">XP</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const isCurrent =
                  normalizedCurrent.length > 0 && normalizeEmail(entry.email) === normalizedCurrent;
                return renderRow(entry, isCurrent);
              })}
              {isCurrentUserPinned && currentUserEntry && (
                <>
                  <tr aria-label="Posiciones intermedias" className="border-t border-dashed border-slate-700 bg-slate-900/50">
                    <td colSpan={9} className="py-1 text-center font-mono text-sm tracking-[0.4em] text-slate-400">
                      ···
                    </td>
                  </tr>
                  {renderRow(currentUserEntry, true, true)}
                </>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
