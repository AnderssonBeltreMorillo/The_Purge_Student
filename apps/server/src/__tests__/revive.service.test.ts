import { describe, expect, it } from "vitest";
import { applyRevive, canRevive, type RevivePlayerLike, type ReviveTeamLike } from "../services/ReviveService.js";
import { CAMPUS_COLLIDERS, PLAYER_RADIUS, circleIntersectsAABB, REVIVE_COST_POINTS, SPAWN_PLAYER_POINTS, ZONE_INFIRMARY_ED2 } from "@purge/shared";

function makePlayer(id: string, overrides: Partial<RevivePlayerLike> = {}): RevivePlayerLike {
  return {
    sessionId: id,
    teamId: "team_1",
    x: (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2,
    y: 0,
    z: (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2,
    hp: 100,
    maxHp: 100,
    isAlive: true,
    revivesDone: 0,
    handItemId: "",
    pocketItemId: "",
    hasBackpack: false,
    backpackWeapons: [],
    backpackMedkits: 0,
    ...overrides,
  };
}

function makeTeam(points = 10): ReviveTeamLike {
  return { id: "team_1", points, memberSessionIds: ["rescuer", "downed"] };
}

describe("ReviveService", () => {
  it.each(["PURGE_ACTIVE", "PURGE_PAUSE"] as const)("en %s descuenta 7 puntos y revive con 100 HP e inventario vacío dentro de la enfermería", (phase) => {
    const rescuer = makePlayer("rescuer", { isAlive: true });
    const target = makePlayer("downed", {
      isAlive: false,
      hp: 0,
      x: 99, z: 99,
      handItemId: "STONE",
      pocketItemId: "MEDKIT",
      hasBackpack: true,
      backpackWeapons: ["BROOM"],
      backpackMedkits: 2,
    });
    const team = makeTeam(7);

    const check = canRevive({ phase, rescuer, target, team });
    expect(check.ok).toBe(true);

    applyRevive({ rescuer, target, team });

    expect(team.points).toBe(7 - REVIVE_COST_POINTS);
    expect(rescuer.revivesDone).toBe(1);
    expect(target.isAlive).toBe(true);
    expect(target.hp).toBe(100);
    expect(target.maxHp).toBe(100);
    expect(target.handItemId).toBe("");
    expect(target.pocketItemId).toBe("");
    expect(target.hasBackpack).toBe(false);
    expect(target.backpackWeapons).toEqual([]);
    expect(target.backpackMedkits).toBe(0);
    // reaparece dentro de enfermería
    expect(target.x).toBeGreaterThanOrEqual(ZONE_INFIRMARY_ED2.min.x);
    expect(target.x).toBeLessThanOrEqual(ZONE_INFIRMARY_ED2.max.x);
    expect(target.z).toBeGreaterThanOrEqual(ZONE_INFIRMARY_ED2.min.z);
    expect(target.z).toBeLessThanOrEqual(ZONE_INFIRMARY_ED2.max.z);
    expect(CAMPUS_COLLIDERS.some((box) => circleIntersectsAABB(target.x, target.z, PLAYER_RADIUS, box))).toBe(false);
  });

  it("rechaza revivir fuera de la enfermería", () => {
    const outside = SPAWN_PLAYER_POINTS[0]; // plaza/exterior, fuera de enfermería
    const rescuer = makePlayer("rescuer", { x: outside.x, z: outside.z });
    const target = makePlayer("downed", { isAlive: false, hp: 0 });
    const team = makeTeam(10);

    const check = canRevive({ phase: "PURGE_ACTIVE", rescuer, target, team });
    expect(check.ok).toBe(false);
    expect(check.reason?.toLowerCase()).toContain("enfermer");
  });

  it("rechaza revivir con menos de 7 puntos", () => {
    const rescuer = makePlayer("rescuer");
    const target = makePlayer("downed", { isAlive: false, hp: 0 });
    const team = makeTeam(6);

    const check = canRevive({ phase: "PURGE_ACTIVE", rescuer, target, team });
    expect(check.ok).toBe(false);
    expect(check.reason).toContain("7");
  });

  it("rechaza antes de la purga y valida la pertenencia real al equipo", () => {
    const rescuer = makePlayer("rescuer");
    const target = makePlayer("downed", { isAlive: false, hp: 0 });
    const team = makeTeam(7);
    expect(canRevive({ phase: "PRE_PURGE", rescuer, target, team }).ok).toBe(false);
    team.memberSessionIds.pop();
    expect(canRevive({ phase: "PURGE_PAUSE", rescuer, target, team }).ok).toBe(false);
    expect(team.points).toBe(7);
  });
});
