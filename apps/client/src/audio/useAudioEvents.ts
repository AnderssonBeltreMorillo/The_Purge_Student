import { useEffect, useRef } from "react";
import type { PlayerSnapshot } from "../network/ColyseusClient";
import { useGameStore } from "../store/useGameStore";
import { audioZoneManager as audio } from "./AudioZoneManager";

export function useAudioEvents(me?: PlayerSnapshot, focus?: PlayerSnapshot): void {
  const phase = useGameStore((s) => s.phase);
  const feedback = useGameStore((s) => s.feedback);
  const enabled = useGameStore((s) => s.audioEnabled);
  const previousPhase = useRef(phase);
  const previousPlayer = useRef(me);

  useEffect(() => {
    window.addEventListener("pointerdown", audio.resumeOnGesture);
    window.addEventListener("keydown", audio.resumeOnGesture);
    return () => {
      window.removeEventListener("pointerdown", audio.resumeOnGesture);
      window.removeEventListener("keydown", audio.resumeOnGesture);
    };
  }, []);

  useEffect(() => {
    if (phase !== previousPhase.current) {
      if (phase === "PURGE_ACTIVE") audio.play("siren");
      if (phase === "PURGE_PAUSE") audio.play("cease");
      previousPhase.current = phase;
    }
  }, [phase]);

  useEffect(() => {
    if (feedback && feedback.kind !== "miss") audio.play(feedback.kind);
  }, [feedback]);

  useEffect(() => {
    const prev = previousPlayer.current;
    if (prev && me && me.sessionId === prev.sessionId && (phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE")) {
      if (me.revivesDone > prev.revivesDone || (!prev.isAlive && me.isAlive)) audio.play("revive");
    }
    previousPlayer.current = me;
  }, [phase, me]);

  useEffect(() => {
    const anim = focus?.animState;
    if (!enabled || phase === "MATCH_END" || (anim !== "walk" && anim !== "run")) return;
    const id = window.setInterval(() => audio.play("step"), anim === "run" ? 275 : 430);
    return () => window.clearInterval(id);
  }, [focus?.animState, enabled, phase]);
}
