import { memo } from "react";
import { CAMPUS_BUILDINGS, ITEMS, MAP_BOUNDS, ZONE_INFIRMARY_ED2 } from "@purge/shared";
import type { PlayerSnapshot, TeamSnapshot } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";

const { min, max } = MAP_BOUNDS;
const infirmaryX = (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2;
const infirmaryZ = (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2;
const viewBox = [min.x - 6, min.z - 6, max.x - min.x + 12, max.z - min.z + 12].join(" ");

const CampusPlan = memo(function CampusPlan() {
  return (
    <>
      <defs>
        <pattern id="radar-grid" width="12" height="12" patternUnits="userSpaceOnUse">
          <path d="M12 0H0V12" stroke="#80a5bf" strokeOpacity=".18" fill="none" />
        </pattern>
      </defs>
      <rect x={min.x} y={min.z} width={max.x - min.x} height={max.z - min.z} fill="url(#radar-grid)" />
      <text x="0" y={min.z + 12} textAnchor="middle" fontSize="11" fill="#9fbfd9" fontWeight="bold">N</text>
      {CAMPUS_BUILDINGS.map((building) => {
        const { id, minX, minZ, maxX, maxZ } = building;
        const main = id.startsWith("ED");
        return (
          <g key={id}>
            <title>{building.name}</title>
            <rect x={minX} y={minZ} width={maxX - minX} height={maxZ - minZ}
              rx="2" fill={main ? "#315775" : "#20394c"} stroke={main ? "#81a3bf" : "#456077"} />
            {main && (
              <text x={(minX + maxX) / 2} y={minZ + 14} fontSize="14" fontWeight="bold" fill="white" textAnchor="middle">
                {id.slice(2)}
              </text>
            )}
          </g>
        );
      })}
      <g transform={`translate(${infirmaryX} ${infirmaryZ})`}>
        <title>Enfermería · Edificio 2</title>
        <rect x="-6" y="-6" width="12" height="12" rx="2" fill="#b91c36" stroke="white" />
        <path stroke="white" strokeWidth="2.6" d="M-4 0H4 M0 -4V4" />
      </g>
    </>
  );
});

export function Radar({ focus, players }: { focus: PlayerSnapshot; players: readonly PlayerSnapshot[] }) {
  return (
    <svg viewBox={viewBox} className="tactical-radar" role="img" aria-label="Radar del campus. Cruz: Enfermería. Flecha: orientación. Verde: compañeros.">
      <CampusPlan />
      {focus.teamId && players.map((p) =>
        p.teamId === focus.teamId && p.sessionId !== focus.sessionId && p.isAlive && (
          <circle key={p.sessionId} cx={p.x} cy={p.z} r="4.2" fill="#44ffc8" stroke="#002d30" strokeWidth="1.5">
            <title>{p.displayName}</title>
          </circle>
        ))}
      <g transform={`translate(${focus.x} ${focus.z}) rotate(${-focus.rotY * 180 / Math.PI})`}>
        <path d="M0 -9L6 6L0 3L-6 6Z" fill="#ffcf52" stroke="#0d1723" strokeWidth="1.6" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export function CombatEvents() {
  const feedback = useGameStore((s) => s.feedback);
  const feed = useGameStore((s) => s.killFeed);
  return (
    <>
      <ol className="kill-feed" aria-live="polite">
        {feed.map((event, index) => (
          <li key={`${event.at}-${event.actor}-${index}`} className={event.kind}>
            <strong>{event.actor}</strong>
            <span>{event.kind === "revive" ? "✚ Reanimó" : ITEMS.find((i) => i.id === event.itemId)?.name ?? "Baja"}</span>
            <strong>{event.target}</strong>
          </li>
        ))}
      </ol>
      {feedback && (
        <div key={`${feedback.at}-${feedback.kind}`} role="status">
          {feedback.kind === "damage" && <div className="hit-flash" />}
          {feedback.kind === "hit" && (
            <svg viewBox="-18 -18 36 36" className="hit-marker" aria-label="Impacto">
              <path d="M-13 -13L-6 -6 M13 13L6 6 M-13 13L-6 6 M13 -13L6 -6" stroke="white" strokeWidth="3" />
            </svg>
          )}
          <div className={`combat-float ${feedback.kind}`}>
            {feedback.kind === "miss" || feedback.kind === "pickup"
              ? feedback.message
              : feedback.kind === "heal" ? `+${feedback.amount} HP` : `−${feedback.amount}`}
          </div>
        </div>
      )}
    </>
  );
}

export function Scoreboard({ players, teams, sessionId }: {
  players: readonly PlayerSnapshot[];
  teams: readonly TeamSnapshot[];
  sessionId: string | null;
}) {
  const bySide = [...players].sort((a, b) => a.teamId.localeCompare(b.teamId) || b.kills - a.kills);
  return (
    <table className="scoreboard">
      <thead>
        <tr><th>Jugador</th><th>Bando</th><th>Bajas</th><th>Pts</th><th>Estado</th></tr>
      </thead>
      <tbody>
        {bySide.map((p) => {
          const side = teams.find((t) => t.id === p.teamId);
          return (
            <tr key={p.sessionId} className={sessionId === p.sessionId ? "text-sky-300" : ""}>
              <td title={p.displayName}>{p.displayName}</td>
              <td>{side?.name ?? "Solo"}</td>
              <td>{p.kills}</td>
              <td>{side?.points ?? p.pointsEarned}</td>
              <td className={p.isAlive ? "text-emerald-300" : "text-rose-300"}>{p.isAlive ? "Vivo" : "Muerto"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
