import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_CHARACTER_APPEARANCE,
  MEDKIT_GIVE_DISTANCE_M,
  MEDKIT_USE_MS,
  REVIVE_COST_POINTS,
  ROOM_NAME,
  getCampusLocationLabel,
  getItemDefinition,
  type CharacterAppearance,
  type GamePhase,
} from "@purge/shared";
import { audioZoneManager } from "../audio/AudioZoneManager";
import { purgeRoomClient, type ConnectionStatus } from "../network/ColyseusClient";
import { useGameStore } from "../store/useGameStore";
import { CharacterEditorModal } from "./hud/CharacterEditorModal";
import { InventoryHUD } from "./hud/InventoryHUD";
import { MatchSummaryModal } from "./MatchSummaryModal";
import { MobileTouchControls } from "./ui/MobileTouchControls";
import { movementInput, setTouchMode } from "../input/movementInput";

const CONNECTION_LABELS: Record<ConnectionStatus, string> = {
  CONNECTED: "Conectado",
  CONNECTING: "Conectando...",
  DISCONNECTED: "Desconectado",
};
const CONNECTION_STYLES: Record<ConnectionStatus, string> = {
  CONNECTED: "bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.9)]",
  CONNECTING: "bg-amber-300 shadow-[0_0_12px_rgba(252,211,77,0.9)] animate-pulse",
  DISCONNECTED: "bg-rose-500 shadow-[0_0_12px_rgba(244,63,94,0.9)]",
};
const PHASE_LABELS: Record<GamePhase, string> = {
  LOBBY_BUS: "Lobby en el bus",
  BUS_TRANSIT: "Bus en transito",
  PRE_PURGE: "PRE-PURGA",
  PURGE_ACTIVE: "PURGA ACTIVA",
  PURGE_PAUSE: "PAUSA DE PURGACION",
  MATCH_END: "FIN DE PARTIDA",
};

function getQuorumInfo(players: readonly { teamId: string }[]): { sides: number; teams: number; individuals: number } {
  const teams = new Set<string>();
  let individuals = 0;
  for (const p of players) {
    const t = p.teamId?.trim();
    if (t) teams.add(t);
    else individuals += 1;
  }
  return { sides: teams.size + individuals, teams: teams.size, individuals };
}
function itemName(id: string): string {
  if (!id) return "Puños";
  try { return getItemDefinition(id as never).name; } catch { return id; }
}
function fmtTime(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function playTone(kind: "siren" | "cease" | "revive") {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    if (kind === "siren") {
      o.type = "sawtooth"; o.frequency.setValueAtTime(440, ctx.currentTime);
      o.frequency.linearRampToValueAtTime(880, ctx.currentTime + 0.25);
      o.frequency.linearRampToValueAtTime(440, ctx.currentTime + 0.5);
      g.gain.setValueAtTime(0.06, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
      o.start(); o.stop(ctx.currentTime + 0.8);
    } else if (kind === "cease") {
      o.type = "sine"; o.frequency.setValueAtTime(660, ctx.currentTime);
      o.frequency.linearRampToValueAtTime(330, ctx.currentTime + 0.5);
      g.gain.setValueAtTime(0.06, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.7);
      o.start(); o.stop(ctx.currentTime + 0.7);
    } else {
      o.type = "sine"; o.frequency.setValueAtTime(523, ctx.currentTime);
      o.frequency.setValueAtTime(784, ctx.currentTime + 0.12);
      g.gain.setValueAtTime(0.05, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      o.start(); o.stop(ctx.currentTime + 0.35);
    }
    setTimeout(() => { void ctx.close(); }, 1200);
  } catch { /* noop */ }
}

export function Hud(): React.JSX.Element {
  const status = useGameStore((s) => s.status);
  const phase = useGameStore((s) => s.phase);
  const playersCount = useGameStore((s) => s.playersCount);
  const players = useGameStore((s) => s.players);
  const teams = useGameStore((s) => s.teams);
  const mergeProposals = useGameStore((s) => s.mergeProposals);
  const sessionId = useGameStore((s) => s.sessionId);
  const phaseEndsAt = useGameStore((s) => s.phaseEndsAt);
  const winnerType = useGameStore((s) => s.winnerType);
  const winnerName = useGameStore((s) => s.winnerName);
  const winnerId = useGameStore((s) => s.winnerId);
  const error = useGameStore((s) => s.error);
  const notification = useGameStore((s) => s.notification);
  const serverUrl = useGameStore((s) => s.serverUrl);
  const audioEnabled = useGameStore((s) => s.audioEnabled);
  const audioVolume = useGameStore((s) => s.audioVolume);
  const connect = useGameStore((s) => s.connect);
  const disconnect = useGameStore((s) => s.disconnect);
  const setAudioEnabled = useGameStore((s) => s.setAudioEnabled);
  const setAudioVolume = useGameStore((s) => s.setAudioVolume);
  const dismissNotification = useGameStore((s) => s.dismissNotification);
  const [showEditor, setShowEditor] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 768 : false));
  const [showScore, setShowScore] = useState(false);
  const [, setTick] = useState(0);
  const touchMode = useGameStore((s) => s.touchMode);
  const setStoreTouchMode = useGameStore((s) => s.setTouchMode);
  const pointerLocked = useGameStore((s) => s.pointerLocked);

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 200);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    // Auto-enable touch mode on coarse pointers.
    if (typeof window === "undefined") return;
    const coarse = window.matchMedia?.("(pointer: coarse)")?.matches ?? false;
    const touch = (navigator.maxTouchPoints ?? 0) > 0;
    if (coarse || touch) {
      setStoreTouchMode(true);
      setTouchMode(true);
    }
  }, [setStoreTouchMode]);

  useEffect(() => {
    if (showEditor && document.pointerLockElement) {
      document.exitPointerLock?.();
      movementInput.pointerLocked = false;
      useGameStore.getState().setPointerLocked(false);
    }
  }, [showEditor]);

  const me = players.find((p) => p.sessionId === sessionId) ?? null;
  const myTeam = me?.teamId ? teams.find((t) => t.id === me.teamId) ?? null : null;
  const quorum = getQuorumInfo(players);
  const quorumOk = quorum.sides >= 2;
  const isBusy = status === "CONNECTING";
  const myAppearance: CharacterAppearance = {
    outfitId: (me?.outfitId as CharacterAppearance["outfitId"]) ?? DEFAULT_CHARACTER_APPEARANCE.outfitId,
    bodyType: (me?.bodyType as CharacterAppearance["bodyType"]) ?? DEFAULT_CHARACTER_APPEARANCE.bodyType,
    hairstyleId: (me?.hairstyleId as CharacterAppearance["hairstyleId"]) ?? DEFAULT_CHARACTER_APPEARANCE.hairstyleId,
    skinColor: (me?.skinColor as CharacterAppearance["skinColor"]) ?? DEFAULT_CHARACTER_APPEARANCE.skinColor,
    beardId: (me?.beardId as CharacterAppearance["beardId"]) ?? DEFAULT_CHARACTER_APPEARANCE.beardId,
  };

  const zoneLabel = (() => {
    if (phase === "LOBBY_BUS" || phase === "BUS_TRANSIT") return "Bus del ITLA · En ruta";
    if (me) return getCampusLocationLabel(me.x, me.y, me.z);
    return "Plazoleta Central · Exterior";
  })();

  const now = Date.now();
  const phaseRemainingMs = phaseEndsAt > 0 ? Math.max(0, phaseEndsAt - now) : 0;
  const busSecondsLeft = phase === "BUS_TRANSIT" && phaseEndsAt > 0 ? Math.max(0, Math.ceil((phaseEndsAt - now) / 1000)) : null;
  const healRemainingMs = me && me.healingUntil > now ? me.healingUntil - now : 0;
  const healProgress = healRemainingMs > 0 ? 1 - healRemainingMs / MEDKIT_USE_MS : 0;
  const immunityRemainingMs = me && me.immunityUntil > now ? me.immunityUntil - now : 0;

  const handCooldownMs = useMemo(() => {
    if (!me?.handItemId) return 0;
    try {
      const def = getItemDefinition(me.handItemId as never);
      const cd = Math.round(def.useDurationSeconds * 1000);
      const remaining = me.lastAttackAt + cd - now;
      return Math.max(0, remaining);
    } catch { return 0; }
  }, [me?.handItemId, me?.lastAttackAt, now]);

  const nearbyPlayerForMedkit = useMemo(() => {
    if (!me || !me.isAlive) return null;
    const hasMedkit = me.handItemId === "MEDKIT" || me.pocketItemId === "MEDKIT" || me.backpackMedkits > 0;
    if (!hasMedkit) return null;
    let best: { id: string; name: string; dist: number } | null = null;
    for (const p of players) {
      if (p.sessionId === me.sessionId || !p.isAlive) continue;
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (d <= MEDKIT_GIVE_DISTANCE_M && (!best || d < best.dist)) best = { id: p.sessionId, name: p.displayName, dist: d };
    }
    return best;
  }, [me, players]);

  const nearbyMergeTarget = useMemo(() => {
    if (!me || !me.isAlive) return null;
    if (!(phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE")) return null;
    let best: { id: string; name: string; dist: number } | null = null;
    for (const p of players) {
      if (p.sessionId === me.sessionId || !p.isAlive) continue;
      if (me.teamId && p.teamId === me.teamId) continue;
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (d <= 4.0 && (!best || d < best.dist)) best = { id: p.sessionId, name: p.displayName, dist: d };
    }
    return best;
  }, [me, players, phase]);

  const pendingVote = useMemo(() => {
    if (!sessionId) return null;
    return mergeProposals.find((p) => p.pendingVoterIds.includes(sessionId)) ?? null;
  }, [mergeProposals, sessionId]);
  const pendingVoteRequester = pendingVote ? players.find((p) => p.sessionId === pendingVote.requesterSessionId) : null;
  const voteSecondsLeft = pendingVote ? Math.max(0, Math.ceil((pendingVote.expiresAt - now) / 1000)) : 0;

  const revivableTeammates = useMemo(() => {
    if (!me || !me.isAlive || !me.teamId || !me.inInfirmary) return [];
    return players.filter((p) => p.teamId === me.teamId && !p.isAlive);
  }, [me, players]);

  // Audio cues on phase changes
  const prevPhaseRef = useRef<GamePhase>(phase);
  useEffect(() => {
    if (prevPhaseRef.current !== phase) {
      if (phase === "PURGE_ACTIVE") playTone("siren");
      if (phase === "PURGE_PAUSE") playTone("cease");
      prevPhaseRef.current = phase;
    }
  }, [phase]);
  // revive sound
  const prevRevivesRef = useRef<number>(me?.revivesDone ?? 0);
  useEffect(() => {
    const cur = me?.revivesDone ?? 0;
    if (cur > prevRevivesRef.current) playTone("revive");
    prevRevivesRef.current = cur;
  }, [me?.revivesDone]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Tab") { e.preventDefault(); setShowScore((v) => !v); return; }
      if (!me || !me.isAlive) return;
      if (e.code === "KeyH") purgeRoomClient.sendUseMedkitStart();
      if (e.code === "KeyT" && nearbyPlayerForMedkit) purgeRoomClient.sendGiveMedkit(nearbyPlayerForMedkit.id);
      if (e.code === "KeyR" && nearbyMergeTarget) purgeRoomClient.sendTeamMergeRequest(nearbyMergeTarget.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [me, nearbyPlayerForMedkit, nearbyMergeTarget]);

  const handleToggleAudio = async () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    if (next) await audioZoneManager.enable(); else audioZoneManager.disable();
  };

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 sm:p-6">
      {/* Timer superior central */}
      {(phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE") && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-xl border border-slate-700/70 bg-slate-950/85 px-4 py-2 text-center shadow-xl backdrop-blur">
          <p className={`text-[10px] font-bold tracking-[0.25em] ${phase === "PURGE_ACTIVE" ? "text-rose-300" : phase === "PURGE_PAUSE" ? "text-emerald-300" : "text-amber-300"}`}>{PHASE_LABELS[phase]}</p>
          <p className="font-mono text-2xl font-black text-white">{fmtTime(phaseRemainingMs)}</p>
          <p className="text-[10px] text-slate-300">{myTeam ? `${myTeam.name} · ${myTeam.points} pts` : `Solitario · ${me?.pointsEarned ?? 0} pts`}</p>
        </div>
      )}

      <header className={`pointer-events-auto w-full ${panelCollapsed ? "max-w-[220px]" : "max-w-[340px] sm:max-w-md"} max-h-[calc(100vh-150px)] overflow-auto rounded-2xl border border-slate-700/60 bg-slate-950/85 p-3 sm:p-5 shadow-2xl backdrop-blur`}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-sky-400">{`FASE · ${PHASE_LABELS[phase].toUpperCase()}`}</p>
            <h1 className="mt-1 text-lg font-black leading-tight text-white sm:text-3xl">The Purge Student ITLA</h1>
          </div>
          <button type="button" onClick={() => setPanelCollapsed((v) => !v)} className="rounded-md border border-slate-600 bg-slate-800 px-2 py-1 text-[10px] text-slate-200 hover:bg-slate-700">{panelCollapsed ? "Mostrar" : "Ocultar"}</button>
        </div>

        {!panelCollapsed && (
          <>
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
              <span className={`h-2.5 w-2.5 rounded-full ${CONNECTION_STYLES[status]}`} />
              <span className="text-sm font-semibold text-slate-100">{CONNECTION_LABELS[status]}</span>
              <span className="ml-auto font-mono text-xs text-slate-400">{ROOM_NAME}</span>
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-2 sm:gap-3">
              <div className="rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
                <dt className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Fase actual</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-sky-300">{phase}</dd>
                <dd className="text-[11px] text-slate-400">{PHASE_LABELS[phase]}</dd>
                {busSecondsLeft !== null && <dd className="mt-1 text-[11px] text-amber-300">Llegando al campus en {busSecondsLeft}s</dd>}
              </div>
              <div className="rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
                <dt className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Jugadores</dt>
                <dd className="mt-1 text-2xl font-black leading-none text-emerald-300">{playersCount}</dd>
                <dd className="text-[11px] text-slate-400">conectados</dd>
              </div>
            </dl>

            {me && (phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE") && (
              <div className="mt-3 rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>HP</span><span className="font-mono">{me.hp}/{me.maxHp}</span>
                </div>
                <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-700">
                  <div className={`h-full rounded-full ${me.hp > 50 ? "bg-emerald-400" : me.hp > 25 ? "bg-amber-400" : "bg-rose-500"}`} style={{ width: `${Math.max(0, Math.min(100, (me.hp / Math.max(1, me.maxHp)) * 100))}%` }} />
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                  <span>Arma: <span className="text-slate-200">{itemName(me.handItemId)}</span></span>
                  <span>Cooldown: <span className={handCooldownMs > 0 ? "text-amber-300" : "text-emerald-300"}>{handCooldownMs > 0 ? `${(handCooldownMs / 1000).toFixed(1)}s` : "Listo"}</span></span>
                </div>
                <div className="mt-1 text-[10px] text-slate-400">Equipo: <span className="text-slate-200">{myTeam ? myTeam.name : "Solitario"}</span> · Puntos: <span className="text-amber-200">{myTeam ? myTeam.points : me.pointsEarned}</span></div>
                {healRemainingMs > 0 && (
                  <div className="mt-2">
                    <div className="mb-1 flex justify-between text-[10px] text-emerald-200"><span>Curando...</span><span>{(healRemainingMs / 1000).toFixed(1)}s</span></div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-700"><div className="h-full bg-emerald-400" style={{ width: `${healProgress * 100}%` }} /></div>
                  </div>
                )}
                {immunityRemainingMs > 0 && <p className="mt-2 rounded bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-200">Inmunidad de fusión: {(immunityRemainingMs / 1000).toFixed(1)}s</p>}
                {!me.isAlive && <p className="mt-2 rounded bg-rose-500/15 px-2 py-1 text-[11px] font-semibold text-rose-200">Eliminado - modo espectador</p>}
              </div>
            )}

            {phase === "LOBBY_BUS" && (
              <div className="mt-3 rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Tu asiento</p>
                    <p className="font-mono text-sm font-bold text-amber-200">{me?.seatId ?? "-"}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Cuórum</p>
                    <p className={`text-sm font-bold ${quorumOk ? "text-emerald-300" : "text-rose-300"}`}>{quorum.sides} / 2 bandos</p>
                    <p className="text-[10px] text-slate-500">{quorum.teams} equipo(s) · {quorum.individuals} individual(es)</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => setShowEditor(true)} disabled={status !== "CONNECTED"} className="rounded-lg border border-violet-400/50 bg-violet-500/10 px-3 py-2 text-sm font-semibold text-violet-200 transition hover:bg-violet-500/20 disabled:opacity-50">Personalizar</button>
                  <button type="button" onClick={() => purgeRoomClient.sendToggleReady({ ready: !(me?.isReady ?? false) })} disabled={status !== "CONNECTED"} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition disabled:opacity-50 ${me?.isReady ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25" : "border-sky-400/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"}`}>{me?.isReady ? "Listo (cancelar)" : "Listo para abordar"}</button>
                  <button type="button" onClick={() => purgeRoomClient.sendStartMatchRequest()} disabled={status !== "CONNECTED"} className="rounded-lg border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50">Iniciar</button>
                </div>
                <div className="mt-3 border-t border-slate-700/50 pt-2">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Hacer equipo (lobby)</p>
                  <div className="mt-1 max-h-24 space-y-1 overflow-auto pr-1">
                    {players.filter((p) => p.sessionId !== sessionId).map((p) => (
                      <div key={p.sessionId} className="flex items-center justify-between gap-2 rounded bg-slate-800/60 px-2 py-1 text-[11px]">
                        <span className="truncate text-slate-200">{p.displayName} <span className="text-slate-500">{p.teamId ? "(equipo)" : "(solo)"}</span></span>
                        <button type="button" disabled={!me || (me.teamId !== "" && me.teamId === p.teamId)} onClick={() => purgeRoomClient.sendTeamMergeRequest(p.sessionId)} className="rounded border border-sky-400/40 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-200 disabled:opacity-40">Hacer equipo</button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {(phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE") && (
              <div className="mt-3 rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Zona actual</p>
                <p className="mt-1 text-sm font-bold text-emerald-200">{zoneLabel}</p>
                {me?.inInfirmary && <p className="mt-1 rounded bg-rose-500/15 px-2 py-1 text-[11px] font-semibold text-rose-200">Estás en la Enfermería (Edificio 2)</p>}
                <p className="mt-2 text-[11px] text-slate-400">WASD mover · Mouse orientar · Espacio saltar · Shift correr · Click izq atacar · Click der lanzar piedra · H curarte · G soltar · R equipo · Tab marcador</p>
                {(import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEBUG === "true") && (
                  <button type="button" onClick={() => purgeRoomClient.sendDebugSkipPhase()} className="mt-2 rounded border border-rose-400/50 bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/20">Adelantar etapa (Debug F4)</button>
                )}
              </div>
            )}

            {/* Revive panel */}
            {me?.isAlive && me.inInfirmary && (phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE") && (
              <div className="mt-3 rounded-lg border border-emerald-700/50 bg-emerald-950/30 px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-emerald-300">Enfermería · Revivir compañero</p>
                <p className="text-[11px] text-slate-300">Puntos del equipo: <span className="font-bold text-amber-200">{myTeam?.points ?? 0}</span> (costo {REVIVE_COST_POINTS})</p>
                {revivableTeammates.length === 0 ? (
                  <p className="mt-1 text-[11px] text-slate-400">No hay compañeros muertos para revivir.</p>
                ) : (
                  <div className="mt-1 space-y-1">
                    {revivableTeammates.map((p) => (
                      <button key={p.sessionId} type="button" disabled={(myTeam?.points ?? 0) < REVIVE_COST_POINTS} onClick={() => purgeRoomClient.sendReviveTeammate(p.sessionId)} className="w-full rounded border border-emerald-400/40 bg-emerald-500/10 px-2 py-1 text-left text-[11px] text-emerald-100 disabled:opacity-40">
                        Revivir a {p.displayName} ({REVIVE_COST_POINTS} pts)
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex items-center gap-2 rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
              <button type="button" onClick={() => void handleToggleAudio()} className={`rounded-md border px-2 py-1 text-xs font-semibold transition ${audioEnabled ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200" : "border-slate-500/50 bg-slate-800 text-slate-200"}`}>{audioEnabled ? "Audio: ON" : "Audio: OFF"}</button>
              <input aria-label="Volumen" type="range" min={0} max={100} value={Math.round(audioVolume * 100)} onChange={(e) => { const v = Number(e.target.value) / 100; setAudioVolume(v); audioZoneManager.setVolume(v); }} className="w-full accent-sky-400" />
              <span className="w-8 text-right text-[11px] text-slate-400">{Math.round(audioVolume * 100)}%</span>
            </div>

            <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-700/60 bg-slate-900/70 px-3 py-2">
              <button
                type="button"
                onClick={() => { const next = !touchMode; setStoreTouchMode(next); setTouchMode(next); }}
                className={`rounded-md border px-2 py-1 text-xs font-semibold transition ${touchMode ? "border-sky-400/60 bg-sky-500/15 text-sky-200" : "border-slate-500/50 bg-slate-800 text-slate-200"}`}
              >
                {touchMode ? "Modo Táctil: ON" : "Modo Táctil: OFF"}
              </button>
              <span className="text-[10px] text-slate-400">PC: clic en canvas para cámara (Pointer Lock).</span>
            </div>

            <p className="mt-3 truncate font-mono text-[11px] text-slate-500" title={serverUrl}>{serverUrl}</p>
            {notification && <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-100"><span className="flex-1">{notification}</span><button type="button" onClick={dismissNotification} className="text-amber-300 hover:text-amber-100">x</button></div>}
            {error && <p className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">{error}</p>}

            <div className="mt-4">
              {status === "CONNECTED" ? (
                <button type="button" onClick={() => void disconnect()} className="w-full rounded-lg border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/20">Desconectar</button>
              ) : (
                <button type="button" onClick={() => void connect()} disabled={isBusy} className="w-full rounded-lg border border-sky-400/50 bg-sky-500/15 px-3 py-2 text-sm font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-50">{isBusy ? "Conectando..." : "Reconectar"}</button>
              )}
            </div>
          </>
        )}
      </header>

      {/* Pointer lock crosshair / notice */}
      {(phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE") && me?.isAlive && !showEditor && !touchMode && (
        <>
          {pointerLocked ? (
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2">
              <div className="relative h-5 w-5">
                <span className="absolute left-1/2 top-0 h-5 w-px -translate-x-1/2 bg-white/80" />
                <span className="absolute left-0 top-1/2 h-px w-5 -translate-y-1/2 bg-white/80" />
                <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/80 bg-white/20" />
              </div>
            </div>
          ) : (
            <div className="pointer-events-none absolute left-1/2 top-16 z-20 -translate-x-1/2 rounded-lg border border-sky-400/40 bg-slate-950/80 px-3 py-1.5 text-[11px] font-medium text-sky-100 shadow-lg backdrop-blur">
              Clic para controlar cámara (ESC para soltar mouse)
            </div>
          )}
        </>
      )}

      {/* Nearby merge prompt */}
      {nearbyMergeTarget && me?.isAlive && !pendingVote && (
        <div className="pointer-events-auto absolute left-1/2 top-20 -translate-x-1/2 rounded-xl border border-sky-400/60 bg-slate-950/90 px-4 py-2 text-sm font-semibold text-sky-100 shadow-lg">
          <span className="mr-2 rounded bg-sky-400/20 px-1.5 py-0.5 font-mono text-sky-200">[R]</span>
          Hacer equipo con {nearbyMergeTarget.name}
          <button type="button" onClick={() => purgeRoomClient.sendTeamMergeRequest(nearbyMergeTarget.id)} className="ml-3 rounded border border-sky-400/40 bg-sky-500/20 px-2 py-0.5 text-xs">Enviar</button>
        </div>
      )}

      {/* Nearby medkit give prompt */}
      {nearbyPlayerForMedkit && me?.isAlive && (
        <div className="pointer-events-none absolute left-1/2 top-32 -translate-x-1/2 rounded-xl border border-emerald-400/60 bg-slate-950/90 px-4 py-2 text-sm font-semibold text-emerald-100 shadow-lg">
          <span className="mr-2 rounded bg-emerald-400/20 px-1.5 py-0.5 font-mono text-emerald-200">[T]</span>
          Entregar botiquín a {nearbyPlayerForMedkit.name}
        </div>
      )}

      {/* Merge vote modal */}
      {pendingVote && (
        <div className="pointer-events-auto absolute left-1/2 top-1/2 z-30 w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-amber-400/50 bg-slate-950/95 p-4 shadow-2xl">
          <p className="text-sm font-bold text-amber-200">Solicitud de equipo</p>
          <p className="mt-1 text-sm text-slate-200"><span className="font-semibold">{pendingVoteRequester?.displayName ?? "Un jugador"}</span> quiere formar equipo.</p>
          <p className="mt-2 text-xs text-slate-400">Tiempo para votar: <span className="font-mono text-amber-200">{voteSecondsLeft}s</span></p>
          <p className="mt-2 text-[11px] text-rose-200">Si rechazas o no votas, saldrás de tu equipo actual y quedarás como solitario.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => purgeRoomClient.sendTeamMergeVote(pendingVote.id, true)} className="flex-1 rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-3 py-2 text-sm font-semibold text-emerald-200 hover:bg-emerald-500/25">Aceptar</button>
            <button type="button" onClick={() => purgeRoomClient.sendTeamMergeVote(pendingVote.id, false)} className="flex-1 rounded-lg border border-rose-400/50 bg-rose-500/15 px-3 py-2 text-sm font-semibold text-rose-200 hover:bg-rose-500/25">Rechazar</button>
          </div>
        </div>
      )}

      {/* Scoreboard */}
      {showScore && (
        <div className="pointer-events-auto absolute right-3 top-20 z-20 w-[min(92vw,420px)] rounded-xl border border-slate-700/70 bg-slate-950/92 p-3 shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-widest text-slate-300">Marcador (Tab)</p>
            <span className="text-[10px] text-slate-500">{players.length} jugadores</span>
          </div>
          <div className="mt-2 max-h-64 overflow-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="text-slate-400">
                <tr><th className="py-1 pr-2">Jugador</th><th className="py-1 pr-2">Bando</th><th className="py-1 pr-2">Pts</th><th className="py-1 pr-2">Kills</th><th className="py-1">Estado</th></tr>
              </thead>
              <tbody>
                {players.map((p) => {
                  const team = p.teamId ? teams.find((t) => t.id === p.teamId) : null;
                  return (
                    <tr key={p.sessionId} className="border-t border-slate-800 text-slate-200">
                      <td className="py-1 pr-2">{p.displayName}{p.sessionId === sessionId ? " (tú)" : ""}</td>
                      <td className="py-1 pr-2">{team ? team.name : "Solo"}</td>
                      <td className="py-1 pr-2">{team ? team.points : p.pointsEarned}</td>
                      <td className="py-1 pr-2">{p.kills}</td>
                      <td className={`py-1 ${p.isAlive ? "text-emerald-300" : "text-rose-300"}`}>{p.isAlive ? "Vivo" : "Muerto"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Match End */}
      {phase === "MATCH_END" && (
        <MatchSummaryModal
          players={players}
          teams={teams}
          sessionId={sessionId}
          winnerType={winnerType}
          winnerId={winnerId}
          winnerName={winnerName}
        />
      )}

      <footer className="pointer-events-none self-start rounded-full border border-slate-700/50 bg-slate-950/70 px-3 py-1 text-[11px] text-slate-400 backdrop-blur">
        {phase === "LOBBY_BUS" || phase === "BUS_TRANSIT" ? "Bus del ITLA - abordaje y recorrido al campus" : "Edificio 2 ITLA (greybox) - Enfermería marcada"}
      </footer>

      <InventoryHUD />
      <MobileTouchControls />
      <CharacterEditorModal open={showEditor && phase === "LOBBY_BUS"} initial={myAppearance} onClose={() => setShowEditor(false)} />
    </div>
  );
}

