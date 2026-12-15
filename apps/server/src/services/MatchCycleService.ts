import { PRE_PURGE_MS, PURGE_ACTIVE_MS, PURGE_PAUSE_MS } from "@purge/shared";

export type CyclePhase = "PRE_PURGE" | "PURGE_ACTIVE" | "PURGE_PAUSE" | "MATCH_END";

export function getNextPhase(current: CyclePhase): { phase: CyclePhase; durationMs: number } | null {
  switch (current) {
    case "PRE_PURGE":
      return { phase: "PURGE_ACTIVE", durationMs: PURGE_ACTIVE_MS };
    case "PURGE_ACTIVE":
      return { phase: "PURGE_PAUSE", durationMs: PURGE_PAUSE_MS };
    case "PURGE_PAUSE":
      return { phase: "PURGE_ACTIVE", durationMs: PURGE_ACTIVE_MS };
    default:
      return null;
  }
}

export function getPhaseDurationMs(phase: CyclePhase): number {
  switch (phase) {
    case "PRE_PURGE": return PRE_PURGE_MS;
    case "PURGE_ACTIVE": return PURGE_ACTIVE_MS;
    case "PURGE_PAUSE": return PURGE_PAUSE_MS;
    default: return 0;
  }
}

export interface SideCountPlayer {
  sessionId: string;
  teamId: string;
  isAlive: boolean;
}

export function countAliveSides(players: SideCountPlayer[]): number {
  const sides = new Set<string>();
  for (const p of players) {
    if (!p.isAlive) continue;
    sides.add(p.teamId && p.teamId.trim() !== "" ? `team:${p.teamId}` : `solo:${p.sessionId}`);
  }
  return sides.size;
}

export function getAliveWinner(players: SideCountPlayer[]): { winnerType: "SOLO" | "TEAM" | ""; winnerId: string } {
  const alive = players.filter((p) => p.isAlive);
  if (alive.length === 0) return { winnerType: "", winnerId: "" };
  const sides = new Map<string, SideCountPlayer[]>();
  for (const p of alive) {
    const key = p.teamId && p.teamId.trim() !== "" ? `team:${p.teamId}` : `solo:${p.sessionId}`;
    const arr = sides.get(key) ?? [];
    arr.push(p);
    sides.set(key, arr);
  }
  if (sides.size !== 1) return { winnerType: "", winnerId: "" };
  const [key, members] = [...sides.entries()][0];
  if (key.startsWith("team:")) return { winnerType: "TEAM", winnerId: members[0].teamId };
  return { winnerType: "SOLO", winnerId: members[0].sessionId };
}
