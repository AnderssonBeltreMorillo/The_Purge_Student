import { BUS_SEATS_BY_ID, MIN_STARTING_SIDES } from "@purge/shared";
import { purgeRoomClient, type PlayerSnapshot } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";

export function BusHUD({ me, players, edit, roster }: {
  me: PlayerSnapshot;
  players: readonly PlayerSnapshot[];
  edit: () => void;
  roster: () => void;
}) {
  const team = useGameStore((s) => s.teams.find((t) => t.id === me.teamId));
  const seat = BUS_SEATS_BY_ID[me.seatId];
  const ready = players.filter((p) => p.isReady).length;
  const sides = new Set(players.map((p) => p.teamId || p.sessionId)).size;

  return (
    <section className="hud-card boarding">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="hud-kicker">Bus del ITLA · Lobby</p>
          <h2 className="truncate text-xl font-black">{me.displayName}</h2>
          <p className="text-xs text-slate-300">
            {team?.name ?? "Solitario"} · {seat ? `Fila ${seat.row + 1}, ${seat.side === "LEFT" ? "izquierda" : "derecha"}` : "Sin asiento"}
          </p>
        </div>
        <button className="hud-btn" onClick={edit}>Personalizar</button>
      </div>
      <div className="boarding-status">
        <span className={sides >= MIN_STARTING_SIDES ? "text-emerald-300" : "text-amber-200"}>
          {sides} / {MIN_STARTING_SIDES} bandos
        </span>
        <span>{ready} de {players.length} listos</span>
      </div>
      <div className="flex gap-2">
        <button className="hud-btn" onClick={roster}>Hacer equipo</button>
        <button className={`hud-btn flex-1 ${me.isReady ? "confirm" : "primary"}`}
          onClick={() => me.isReady || sides < MIN_STARTING_SIDES
            ? purgeRoomClient.sendToggleReady({ ready: !me.isReady }) : purgeRoomClient.sendStartMatchRequest()}>
          {me.isReady ? "Listo · Cancelar" : "Listo para abordar"}
        </button>
      </div>
      <p className="mt-3 text-[11px] text-slate-300">
        {sides < MIN_STARTING_SIDES
          ? `Se necesitan ${MIN_STARTING_SIDES} bandos rivales para salir.`
          : "El bus saldrá cuando todos estén listos."}
      </p>
    </section>
  );
}

export function BusRoster({ me, players, close, canInvite }: {
  me: PlayerSnapshot;
  players: readonly PlayerSnapshot[];
  close: () => void;
  canInvite: boolean;
}) {
  const teams = useGameStore((s) => s.teams);
  const hostId = useGameStore((s) => s.hostSessionId);
  return (
    <ul className="divide-y divide-slate-700">
      {!canInvite && <li className="pb-3 text-sm text-sky-200">Solo el líder puede enviar invitaciones y no puede haber otra votación pendiente.</li>}
      {players.map((p) => (
        <li key={p.sessionId} className="flex items-center justify-between gap-2 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{p.displayName}{p.sessionId === me.sessionId && " (tú)"}</p>
            <p className="text-xs text-slate-300">
              {teams.find((team) => team.id === p.teamId)?.name ?? "Solo"}
              {p.sessionId === hostId && " · Anfitrión"}
              {p.isReady && <span className="text-emerald-300"> · Listo</span>}
            </p>
          </div>
          {canInvite && p.sessionId !== me.sessionId && !(me.teamId && me.teamId === p.teamId) && (
            <button className="hud-btn" onClick={() => { purgeRoomClient.sendTeamMergeRequest(p.sessionId); close(); }}>
              Invitar
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
