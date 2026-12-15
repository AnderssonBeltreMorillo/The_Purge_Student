import { describe, expect, it } from "vitest";
import { PRE_PURGE_MS, PURGE_ACTIVE_MS, PURGE_PAUSE_MS } from "@purge/shared";
import { countAliveSides, getAliveWinner, getNextPhase, getPhaseDurationMs } from "../services/MatchCycleService.js";
import { calculateMatchXp } from "../services/XpService.js";
import { performAttack, type CombatPlayerLike } from "../services/CombatService.js";

function makeCombatPlayer(overrides: Partial<CombatPlayerLike> = {}): CombatPlayerLike {
  return {
    sessionId: "a",
    displayName: "A",
    x: 0, y: 0, z: 0, rotY: 0,
    hp: 100, maxHp: 100, isAlive: true,
    lastAttackAt: 0, healingUntil: 0, kills: 0, deaths: 0,
    uniqueToolsUsed: [],
    handItemId: "CHAIR",
    pocketItemId: "",
    hasBackpack: false,
    backpackWeapons: [],
    backpackMedkits: 0,
    outfitId: "itla_uniform",
    bodyType: "standard",
    hairstyleId: "short",
    skinColor: "#C69066",
    beardId: "none",
    teamId: "",
    immunityUntil: 0,
    pointsEarned: 0,
    ...overrides,
  };
}

describe("MatchCycleService / XP / Puntos", () => {
  it("alterna PRE_PURGE(90s) -> PURGE_ACTIVE(300s) -> PURGE_PAUSE(90s) -> PURGE_ACTIVE(300s)", () => {
    expect(getPhaseDurationMs("PRE_PURGE")).toBe(PRE_PURGE_MS);
    expect(PRE_PURGE_MS).toBe(90_000);
    expect(PURGE_ACTIVE_MS).toBe(300_000);
    expect(PURGE_PAUSE_MS).toBe(90_000);

    expect(getNextPhase("PRE_PURGE")).toEqual({ phase: "PURGE_ACTIVE", durationMs: 300_000 });
    expect(getNextPhase("PURGE_ACTIVE")).toEqual({ phase: "PURGE_PAUSE", durationMs: 90_000 });
    expect(getNextPhase("PURGE_PAUSE")).toEqual({ phase: "PURGE_ACTIVE", durationMs: 300_000 });
  });

  it("puntos por baja: +3 para atacante en equipo (y señal para miembros) vs +6 solitario", () => {
    // atacante en equipo mata
    const teamAttacker = makeCombatPlayer({ sessionId: "atk", teamId: "team_1", handItemId: "CHAIR", pointsEarned: 0 });
    const victim1 = makeCombatPlayer({ sessionId: "v1", teamId: "team_2", x: 1, z: 0, hp: 10 });
    const r1 = performAttack({ phase: "PURGE_ACTIVE", attacker: teamAttacker, target: victim1, now: 10_000, nextDroppedItemId: (s) => `d_${s}` });
    expect(r1.ok).toBe(true);
    expect(r1.killed).toBe(true);
    expect(r1.pointsAwardedPerMember).toBe(3);
    expect(r1.soloPointsAwarded).toBeUndefined();

    // atacante solitario mata => +6
    const soloAttacker = makeCombatPlayer({ sessionId: "solo", teamId: "", handItemId: "CHAIR", pointsEarned: 0 });
    const victim2 = makeCombatPlayer({ sessionId: "v2", teamId: "team_2", x: 1, z: 0, hp: 10 });
    const r2 = performAttack({ phase: "PURGE_ACTIVE", attacker: soloAttacker, target: victim2, now: 20_000, nextDroppedItemId: (s) => `d2_${s}` });
    expect(r2.ok).toBe(true);
    expect(r2.killed).toBe(true);
    expect(r2.soloPointsAwarded).toBe(6);
    expect(soloAttacker.pointsEarned).toBe(6);
  });

  it("fin de partida al quedar 1 bando y cálculo exacto de XP", () => {
    const players = [
      { sessionId: "A", teamId: "team_1", isAlive: true },
      { sessionId: "B", teamId: "team_1", isAlive: false }, // muerto pero mismo bando
      { sessionId: "C", teamId: "", isAlive: false },
      { sessionId: "D", teamId: "team_2", isAlive: false },
    ];
    expect(countAliveSides(players)).toBe(1);
    expect(getAliveWinner(players)).toEqual({ winnerType: "TEAM", winnerId: "team_1" });

    // XP: kills*50 + uniqueToolsUsed*25 + teamsFormedCount*30 + revivesDone*40 + winner?100:0
    const xpWinner = calculateMatchXp({ kills: 2, uniqueToolsUsed: ["STONE", "CHAIR", "BROOM"], teamsFormedCount: 1, revivesDone: 1 }, true);
    // 2*50 + 3*25 + 1*30 + 1*40 + 100 = 100 + 75 + 30 + 40 + 100 = 345
    expect(xpWinner).toBe(345);

    const xpLoser = calculateMatchXp({ kills: 0, uniqueToolsUsed: ["STONE"], teamsFormedCount: 0, revivesDone: 0 }, false);
    // 0 + 25 + 0 + 0 + 0 = 25
    expect(xpLoser).toBe(25);
  });
});
