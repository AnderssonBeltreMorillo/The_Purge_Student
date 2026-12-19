import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  REVIVE_COST_POINTS, getCampusLocationLabel, sanitizeAppearance,
  type CharacterAppearance, type GamePhase,
} from "@purge/shared";
import { useAudioEvents } from "../audio/useAudioEvents";
import { setTouchMode } from "../input/movementInput";
import { purgeRoomClient as room } from "../network/ColyseusClient";
import { useGameStore } from "../store/useGameStore";
import { BusHUD, BusRoster } from "./hud/BusHUD";
import { CharacterEditorModal } from "./hud/CharacterEditorModal";
import { Interactions } from "./hud/Interactions";
import { InventoryHUD } from "./hud/InventoryHUD";
import { Settings } from "./hud/Settings";
import { CombatEvents, Radar, Scoreboard } from "./hud/TacticalHUD";
import { MatchSummaryModal } from "./MatchSummaryModal";
import { MobileTouchControls } from "./ui/MobileTouchControls";
import "./hud/hud.css";

const phaseLabels: Record<GamePhase, string> = {
  LOBBY_BUS: "Abordaje", BUS_TRANSIT: "En ruta al ITLA", PRE_PURGE: "Pre-purga",
  PURGE_ACTIVE: "Purga activa", PURGE_PAUSE: "Pausa", MATCH_END: "Fin de partida",
};
const panelTitles = {
  settings: "Ajustes y controles", roster: "Pasajeros", score: "Marcador", revive: "Enfermería · Edificio 2",
};
type Panel = keyof typeof panelTitles | "editor" | null;

function clock(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

export function Hud(): React.JSX.Element {
  const status = useGameStore((s) => s.status);
  const phase = useGameStore((s) => s.phase);
  const players = useGameStore((s) => s.players);
  const teams = useGameStore((s) => s.teams);
  const proposals = useGameStore((s) => s.mergeProposals);
  const sessionId = useGameStore((s) => s.sessionId);
  const phaseEndsAt = useGameStore((s) => s.phaseEndsAt);
  const winnerType = useGameStore((s) => s.winnerType);
  const winnerName = useGameStore((s) => s.winnerName);
  const winnerId = useGameStore((s) => s.winnerId);
  const error = useGameStore((s) => s.error);
  const notification = useGameStore((s) => s.notification);
  const announcement = useGameStore((s) => s.announcement);
  const dismissAnnouncement = useGameStore((s) => s.dismissAnnouncement);
  const adminPanelOpen = useGameStore((s) => s.adminPanelOpen);
  const isAdmin = useGameStore((s) => s.isAdmin);
  const touch = useGameStore((s) => s.touchMode);
  const setTouch = useGameStore((s) => s.setTouchMode);
  const locked = useGameStore((s) => s.pointerLocked);
  const ping = useGameStore((s) => s.pingMs);
  const offset = useGameStore((s) => s.clockOffsetMs);
  const watching = useGameStore((s) => s.spectateId);
  const cycle = useGameStore((s) => s.cycleSpectator);
  const [panel, setPanel] = useState<Panel>(null);
  const [, tick] = useState(0);

  const me = players.find((p) => p.sessionId === sessionId);
  const team = teams.find((t) => t.id === me?.teamId);
  const focus = players.find((p) => p.sessionId === watching) ?? me;
  const leader = team?.memberSessionIds.find((id) => players.some((p) => p.sessionId === id && p.isAlive && !p.npcModel));
  const voting = proposals.find((p) => sessionId && p.pendingVoterIds.includes(sessionId));
  const canInvite = (!team || leader === sessionId) && !proposals.some((p) => sessionId && p.acceptedIds.includes(sessionId));
  const lobby = phase === "LOBBY_BUS";
  const transit = phase === "BUS_TRANSIT";
  const ended = phase === "MATCH_END";
  const campus = !lobby && !transit && !ended;
  const connected = status === "CONNECTED";
  const modal = Boolean(panel || voting || ended || !connected || adminPanelOpen);
  const now = Date.now() + offset;
  const close = useCallback(() => setPanel(null), []);
  const revive = useCallback(() => setPanel("revive"), []);
  useAudioEvents(me, focus);

  useEffect(() => {
    const id = window.setInterval(() => tick((t) => t + 1), 100);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) setTouch(true);
  }, [setTouch]);
  useEffect(() => setTouchMode(touch), [touch]);

  useLayoutEffect(() => {
    useGameStore.setState({ modalOpen: modal });
    return () => { useGameStore.setState({ modalOpen: false }); };
  }, [modal]);

  useEffect(() => {
    if (ended || transit || voting || !connected || (panel === "revive" && (!me?.isAlive || !me.inInfirmary))) close();
  }, [ended, transit, voting, connected, panel, me?.isAlive, me?.inInfirmary, close]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || ended || voting || !connected || adminPanelOpen) return;
      if (e.code === "Escape") close();
      if (e.code === "Tab" && !transit && (!panel || panel === "score")) {
        e.preventDefault();
        setPanel(panel ? null : "score");
      }
      if (e.code === "KeyC" && campus && !me?.isAlive && !panel) cycle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ended, voting, connected, adminPanelOpen, transit, panel, campus, me?.isAlive, cycle, close]);

  const score = <Scoreboard players={players} teams={teams} sessionId={sessionId} />;
  return (
    <div className={`game-hud ${touch ? "touch-mode" : ""} ${campus ? "on-campus" : ""}`}>
      {announcement && (
        <div
          role="alert"
          className="pointer-events-auto fixed left-1/2 top-4 z-50 flex w-[min(92vw,36rem)] -translate-x-1/2 items-start justify-between gap-3 rounded-xl border border-amber-400/70 bg-slate-950/95 px-4 py-3 text-left shadow-[0_0_24px_rgba(251,191,36,0.28)]"
        >
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-amber-300">
              Anuncio del Director{announcement.from ? ` · ${announcement.from}` : ""}
            </p>
            <p className="mt-0.5 break-words text-sm font-semibold text-white">{announcement.message}</p>
          </div>
          <button
            type="button"
            onClick={dismissAnnouncement}
            aria-label="Cerrar anuncio"
            className="shrink-0 rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
          >
            ✕
          </button>
        </div>
      )}
      {!ended && <>
        <div className="hud-utilities">
          <button aria-label="Ajustes y controles" title="Ajustes y controles" className="hud-btn" onClick={() => setPanel("settings")}>
            <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.8" fill="none">
              <path d="M1 5H19 M1 15H19" /><circle cx="6" cy="5" r="3" fill="#10263a"/><circle cx="14" cy="15" r="3" fill="#10263a"/>
            </svg>
          </button>
          <span className="ping" role="status">{connected ? ping === null ? "En línea" : `${Math.round(ping)} ms` : "Sin red"}</span>
        </div>
        {lobby && <h1 className="lobby-title">The Purge Student <span>ITLA</span></h1>}
        {!lobby && <button className={`phase-clock hud-card ${phase === "PURGE_ACTIVE" ? "live" : ""}`}
          disabled={transit} aria-label={transit ? "En ruta" : "Marcador (Tab)"} onClick={() => setPanel("score")}>
          <span>{phaseLabels[phase]}</span>
          <b>{clock(phaseEndsAt - now)}</b>
          {campus && <small>{team?.name ?? "Solo"} · {team?.points ?? me?.pointsEarned ?? 0} pts</small>}
        </button>}
      </>}

      {lobby && me && <BusHUD me={me} players={players} edit={() => setPanel("editor")} roster={() => setPanel("roster")} />}

      {campus && me && focus && <>
        <Radar focus={focus} players={players} />
        <section className="vitals hud-card">
          <div className="flex items-center justify-between gap-2">
            <b className="truncate">{focus.displayName}</b>
            <span className="shrink-0 font-mono">{focus.hp} HP</span>
          </div>
          <progress aria-label="Vida" max={focus.maxHp} value={focus.hp} className={focus.hp < focus.maxHp / 3 ? "low" : ""} />
          <span className="location">{getCampusLocationLabel(focus.x, focus.y, focus.z)}</span>
          {focus.immunityUntil > now && <p className="text-sky-300">Inmune · {((focus.immunityUntil - now) / 1000).toFixed(1)} s</p>}
        </section>
        <CombatEvents />
        {me.isAlive ? !modal && <>
          {touch && <MobileTouchControls healing={me.animState === "heal" || me.healingUntil > now} />}
          {locked || touch
            ? <span className="crosshair" />
            : <p className="lock-hint">Clic para controlar la cámara · Esc para liberar</p>}
          <Interactions me={me} players={players} canInvite={canInvite} now={now} revive={revive} />
          <InventoryHUD me={me} now={now} />
        </> : <section className="hud-card spectating">
          <p className="hud-kicker">Espectador · {watching ? focus.displayName : "Sin objetivo"}</p>
          <p>{team && players.some((p) => p.teamId === team.id && p.isAlive && !p.npcModel)
            ? "Esperando reanimación en Enfermería · Edificio 2"
            : "Tu bando ha sido eliminado."}</p>
          {watching && <button className="hud-btn mt-3" onClick={cycle}>{!touch && <kbd>C</kbd>}Cambiar cámara</button>}
        </section>}
      </>}

      {(error || notification) && !modal && <div role="status" className={`hud-notice ${error ? "error" : ""}`}>{error || notification}</div>}

      {connected && !ended && !voting && panel && panel !== "editor" && (
        <div className="hud-overlay" onClick={close}>
          <section className="hud-card hud-dialog" role="dialog" aria-modal="true" aria-label={panelTitles[panel]} onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>{panelTitles[panel]}</h2>
              <button className="hud-btn" onClick={close}>Cerrar</button>
            </header>
            {panel === "settings" && <Settings />}
            {panel === "score" && score}
            {panel === "roster" && me && <BusRoster me={me} players={players} canInvite={canInvite} close={close} />}
            {panel === "revive" && team && <>
              <p className="mb-3 text-sm text-slate-300">Fondo del equipo: {team.points} pts</p>
              {players.filter((p) => p.teamId === team.id && !p.isAlive).map((p) => (
                <button key={p.sessionId} className="hud-btn confirm mb-1 w-full" disabled={team.points < REVIVE_COST_POINTS}
                  onClick={() => { room.sendReviveTeammate(p.sessionId); close(); }}>
                  Revivir a {p.displayName} · Gastar {REVIVE_COST_POINTS} pts
                </button>
              ))}
            </>}
          </section>
        </div>
      )}

      {lobby && me && panel === "editor" && !voting &&
        <CharacterEditorModal initial={sanitizeAppearance(me as Partial<CharacterAppearance>, { allowExclusive: isAdmin })} onClose={close} />}

      {connected && !ended && voting && <div className="hud-overlay">
        <section className="hud-card hud-dialog" role="dialog" aria-modal="true" aria-label="Solicitud de equipo">
          <p className="hud-kicker">Solicitud de equipo · {clock(voting.expiresAt - now)}</p>
          <h2 className="mt-2 break-words">{players.find((p) => p.sessionId === voting.requesterSessionId)?.displayName} quiere formar equipo</h2>
          <p className="my-4 text-sm text-slate-300">Si rechazas o no respondes, pasarás a jugar en solitario.</p>
          <div className="flex gap-2">
            <button className="hud-btn confirm flex-1" onClick={() => room.sendTeamMergeVote(voting.id, true)}>Aceptar</button>
            <button className="hud-btn danger flex-1" onClick={() => room.sendTeamMergeVote(voting.id, false)}>Rechazar</button>
          </div>
        </section>
      </div>}

      {ended && connected && <MatchSummaryModal players={players.filter((p) => !p.npcModel)} teams={teams} sessionId={sessionId}
        winnerType={winnerType} winnerId={winnerId} winnerName={winnerName} />}

      {!connected && <div className="hud-overlay">
        <section className="hud-card hud-dialog">
          <h2>{status === "CONNECTING" ? "Conectando…" : "Conexión interrumpida"}</h2>
          <button className="hud-btn primary mt-3" disabled={status === "CONNECTING"} onClick={() => void useGameStore.getState().connect()}>Reconectar</button>
        </section>
      </div>}
    </div>
  );
}
