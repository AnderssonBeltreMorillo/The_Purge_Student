import { useEffect, useRef } from "react";
import type { PlayerSnapshot } from "../network/ColyseusClient";
import { useGameStore } from "../store/useGameStore";
import { audioZoneManager as audio } from "./AudioZoneManager";

function findRecentAttackerItem(players: readonly PlayerSnapshot[], victim: PlayerSnapshot | undefined): string | undefined {
  if (!victim) return undefined;
  let newestAt = 0;
  for (const p of players) {
    if (p.sessionId !== victim.sessionId && p.isAlive && p.lastAttackAt > newestAt) {
      newestAt = p.lastAttackAt;
    }
  }
  if (newestAt === 0) return undefined;
  let best: PlayerSnapshot | undefined;
  let bestDist = Infinity;
  for (const p of players) {
    if (p.sessionId === victim.sessionId || !p.isAlive || newestAt - p.lastAttackAt > 400) continue;
    const dist = Math.hypot(p.x - victim.x, p.z - victim.z);
    if (dist <= 9 && dist < bestDist) {
      bestDist = dist;
      best = p;
    }
  }
  return best?.handItemId || undefined;
}

export function useAudioEvents(me?: PlayerSnapshot, focus?: PlayerSnapshot): void {
  const phase = useGameStore((s) => s.phase);
  const phaseEndsAt = useGameStore((s) => s.phaseEndsAt);
  const clockOffsetMs = useGameStore((s) => s.clockOffsetMs);
  const feedback = useGameStore((s) => s.feedback);
  const enabled = useGameStore((s) => s.audioEnabled);
  const previousPhase = useRef(phase);
  const previousPlayer = useRef(me);
  const previousAttackAt = useRef(focus?.lastAttackAt ?? 0);
  const previousHandItem = useRef(focus?.handItemId ?? "");
  const lastHitCueAt = useRef(0);
  const lastHitAttackAt = useRef(0);
  const lastStepAt = useRef(0);
  const lastCountdownKey = useRef("");

  useEffect(() => {
    window.addEventListener("pointerdown", audio.resumeOnGesture);
    window.addEventListener("keydown", audio.resumeOnGesture);
    window.addEventListener("click", audio.resumeOnGesture);
    window.addEventListener("touchstart", audio.resumeOnGesture, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", audio.resumeOnGesture);
      window.removeEventListener("keydown", audio.resumeOnGesture);
      window.removeEventListener("click", audio.resumeOnGesture);
      window.removeEventListener("touchstart", audio.resumeOnGesture);
    };
  }, []);

  // Señales claras de transición de ronda y purga:
  // - Inicio de Purga Activa: únicamente timbre escolar (`school-bell`) sin solapar sirena.
  // - Inicio de nueva ronda (Pre-Purga): sirena/alerta corta (`round-start`).
  // - Fin de la purga / fin de ronda: bocina grave descendente (`purge-end`).
  useEffect(() => {
    const prev = previousPhase.current;
    if (phase !== prev) {
      if (phase === "PURGE_ACTIVE" && (prev === "PRE_PURGE" || prev === "PURGE_PAUSE")) {
        audio.play("school-bell");
      } else if (phase === "PRE_PURGE" && (prev === "BUS_TRANSIT" || prev === "LOBBY_BUS" || prev === "MATCH_END")) {
        audio.play("round-start");
      } else if (phase === "PURGE_PAUSE" && prev === "PURGE_ACTIVE") {
        audio.play("purge-end");
      } else if (phase === "MATCH_END" && (prev === "PRE_PURGE" || prev === "PURGE_ACTIVE" || prev === "PURGE_PAUSE")) {
        audio.play("purge-end");
      }
      previousPhase.current = phase;
      lastCountdownKey.current = "";
    }
  }, [phase]);

  // Pitido corto en los últimos 3 segundos (3, 2, 1) de cualquier cuenta regresiva activa.
  useEffect(() => {
    if (!enabled || !phaseEndsAt || phase === "MATCH_END") {
      lastCountdownKey.current = "";
      return;
    }
    const check = () => {
      const remainingMs = phaseEndsAt - (Date.now() + clockOffsetMs);
      const secs = Math.ceil(remainingMs / 1000);
      if (secs >= 1 && secs <= 3) {
        const key = `${phase}:${phaseEndsAt}:${secs}`;
        if (lastCountdownKey.current !== key) {
          lastCountdownKey.current = key;
          audio.play(secs === 1 ? "countdown-final" : "countdown-beep");
        }
      }
    };
    check();
    const id = window.setInterval(check, 120);
    return () => window.clearInterval(id);
  }, [enabled, phase, phaseEndsAt, clockOffsetMs]);

  // Feedback de impacto, daño, curación y recogida diferenciado por arma (solo al cambiar `feedback`).
  useEffect(() => {
    if (!feedback || feedback.kind === "miss") return;
    const { players, sessionId } = useGameStore.getState();
    const currentMe = players.find((p) => p.sessionId === sessionId);
    if (feedback.kind === "hit") {
      lastHitCueAt.current = Date.now();
      lastHitAttackAt.current = currentMe?.lastAttackAt ?? 0;
      const weapon = currentMe?.handItemId || previousHandItem.current;
      audio.playWeaponHit(weapon, { kind: "hit" });
      return;
    }
    if (feedback.kind === "damage") {
      const attackerWeapon = findRecentAttackerItem(players, currentMe);
      audio.playWeaponHit(attackerWeapon, { kind: "damage" });
      return;
    }
    audio.play(feedback.kind);
  }, [feedback]);

  // Sonido de golpe al atacar (incluye lanzamientos o golpes sin impacto), evitando duplicar con `feedback.hit`.
  useEffect(() => {
    const attackAt = focus?.lastAttackAt ?? 0;
    const currentItem = focus?.handItemId ?? "";
    if (attackAt > 0 && attackAt !== previousAttackAt.current) {
      previousAttackAt.current = attackAt;
      const recentlyHit =
        (lastHitAttackAt.current > 0 && Math.abs(attackAt - lastHitAttackAt.current) <= 300) ||
        Date.now() - lastHitCueAt.current <= 350;
      if (!recentlyHit) {
        audio.playWeaponHit(currentItem || previousHandItem.current, { kind: "swing" });
      }
    }
    if (currentItem) previousHandItem.current = currentItem;
  }, [focus?.lastAttackAt, focus?.handItemId]);

  // Revivir jugador local.
  useEffect(() => {
    const prev = previousPlayer.current;
    if (prev && me && me.sessionId === prev.sessionId && (phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE")) {
      if (me.revivesDone > prev.revivesDone || (!prev.isAlive && me.isAlive)) audio.play("revive");
    }
    previousPlayer.current = me;
  }, [phase, me]);

  // Pasos diferenciados (caminar/retroceder/agachado vs correr), con cooldown mínimo para evitar doble paso al alternar dirección.
  useEffect(() => {
    const anim = focus?.animState;
    const grounded = focus?.grounded !== false;
    const onCampus = phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE";
    const isWalking =
      anim === "walk" || anim === "walk_back" || anim === "walk_back_injured" || anim === "crouch_walk";
    if (!enabled || !onCampus || !grounded || (!isWalking && anim !== "run")) return;
    const cue = anim === "run" ? "step-run" : "step-walk";
    const intervalMs = anim === "run" ? 270 : anim === "crouch_walk" ? 560 : 440;
    const minStepGapMs = Math.min(220, Math.floor(intervalMs * 0.65));

    const playStepped = () => {
      const now = Date.now();
      if (now - lastStepAt.current < minStepGapMs) return;
      lastStepAt.current = now;
      audio.play(cue);
    };

    const elapsedSinceLast = Date.now() - lastStepAt.current;
    let initialTimer: number | null = null;
    let intervalId: number | null = null;

    if (elapsedSinceLast >= minStepGapMs) {
      playStepped();
      intervalId = window.setInterval(playStepped, intervalMs);
    } else {
      initialTimer = window.setTimeout(() => {
        playStepped();
        intervalId = window.setInterval(playStepped, intervalMs);
      }, minStepGapMs - elapsedSinceLast);
    }

    return () => {
      if (initialTimer !== null) window.clearTimeout(initialTimer);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [focus?.animState, focus?.grounded, enabled, phase]);
}
