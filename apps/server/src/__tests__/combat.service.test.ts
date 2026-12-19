import { CAMPUS_COLLIDERS } from "@purge/shared";
import { describe, expect, it } from "vitest";
import { awardKill, performAttack, resolveAttackTarget, type CombatPlayerLike } from "../services/CombatService.js";

function makePlayer(overrides: Partial<CombatPlayerLike> = {}): CombatPlayerLike {
  return {
    sessionId: "a",
    displayName: "A",
    x: 0, y: 0, z: 0, rotY: -Math.PI / 2,
    pointsEarned: 0, teamId: "", attackReadyAt: 0,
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
    ...overrides,
  };
}

const nextId = (s: string) => `id_${s}`;

describe("CombatService", () => {
  it("aplica daño exacto por objeto (Silla 44, Monitor 38) y valida lanzamiento de piedra por distancia", () => {
    const attacker = makePlayer({ handItemId: "CHAIR" });
    const target = makePlayer({ sessionId: "b", x: 1, z: 0 });
    const r1 = performAttack({ phase: "PURGE_ACTIVE", attacker, target, now: 10_000, nextDroppedItemId: nextId });
    expect(r1.ok).toBe(true);
    expect(r1.damage).toBe(44);
    expect(target.hp).toBe(56);

    const attacker2 = makePlayer({ sessionId: "a2", handItemId: "MONITOR" });
    const target2 = makePlayer({ sessionId: "b2", x: 1, z: 0 });
    const r2 = performAttack({ phase: "PURGE_ACTIVE", attacker: attacker2, target: target2, now: 10_000, nextDroppedItemId: nextId });
    expect(r2.ok).toBe(true);
    expect(r2.damage).toBe(38);
    expect(target2.hp).toBe(62);

    // Piedra lanzada a 7.5m válida
    const stoneThrower = makePlayer({ sessionId: "s1", handItemId: "STONE" });
    const farTarget = makePlayer({ sessionId: "t1", x: 7.5, z: 0 });
    const r3 = performAttack({ phase: "PURGE_ACTIVE", attacker: stoneThrower, target: farTarget, now: 10_000, throwStone: true, nextDroppedItemId: nextId });
    expect(r3.ok).toBe(true);
    expect(r3.damage).toBe(12);
    expect(stoneThrower.handItemId).toBe(""); // salió de la mano

    // Piedra lanzada a 9.0m rechazada
    const stoneThrower2 = makePlayer({ sessionId: "s2", handItemId: "STONE" });
    const tooFar = makePlayer({ sessionId: "t2", x: 9.0, z: 0 });
    const r4 = performAttack({ phase: "PURGE_ACTIVE", attacker: stoneThrower2, target: tooFar, now: 10_000, throwStone: true, nextDroppedItemId: nextId });
    expect(r4.ok).toBe(false);
    expect(stoneThrower2.handItemId).toBe("STONE");
    expect(tooFar.hp).toBe(100);
  });

  it("rechaza por cooldown activo y rechaza fuera de PURGE_ACTIVE", () => {
    const attacker = makePlayer({ handItemId: "CHAIR", lastAttackAt: 9_500, attackReadyAt: 11_200 });
    const target = makePlayer({ sessionId: "b", x: 1, z: 0 });
    const cd = performAttack({ phase: "PURGE_ACTIVE", attacker, target, now: 10_000, nextDroppedItemId: nextId });
    expect(cd.ok).toBe(false);
    expect(cd.reason?.toLowerCase()).toContain("cooldown");

    const attacker2 = makePlayer({ handItemId: "CHAIR", lastAttackAt: 0 });
    const target2 = makePlayer({ sessionId: "b2", x: 1, z: 0 });
    const pre = performAttack({ phase: "PRE_PURGE", attacker: attacker2, target: target2, now: 10_000, nextDroppedItemId: nextId });
    expect(pre.ok).toBe(false);
    const pause = performAttack({ phase: "PURGE_PAUSE", attacker: attacker2, target: target2, now: 10_000, nextDroppedItemId: nextId });
    expect(pause.ok).toBe(false);
  });

  it("muerte genera cadáver y suelta TODOS los objetos sin borrado automático", () => {
    const attacker = makePlayer({ sessionId: "killer", handItemId: "CHAIR" });
    const victim = makePlayer({
      sessionId: "victim",
      displayName: "Victima",
      x: 1, z: 0, hp: 30,
      handItemId: "STONE",
      pocketItemId: "MEDKIT",
      hasBackpack: true,
      backpackWeapons: ["BROOM", "LAPTOP"],
      backpackMedkits: 2,
    });

    const result = performAttack({ phase: "PURGE_ACTIVE", attacker, target: victim, now: 20_000, nextDroppedItemId: nextId });
    expect(result.ok).toBe(true);
    expect(result.killed).toBe(true);
    expect(victim.isAlive).toBe(false);
    expect(victim.hp).toBe(0);
    expect(victim.deaths).toBe(1);
    awardKill(attacker, new Map(), new Map());
    expect(attacker.kills).toBe(1);

    expect(result.corpse).toBeTruthy();
    expect(result.corpse?.playerSessionId).toBe("victim");
    expect(result.corpse?.x).toBe(1);

    const drops = result.droppedItems ?? [];
    // hand + pocket + backpack + 2 weapons + 2 medkits = 7
    expect(drops).toHaveLength(7);
    expect(new Set(drops.map(({ x, z }) => `${x.toFixed(2)}:${z.toFixed(2)}`)).size).toBe(drops.length);
    expect(drops.every((drop) => drop.y >= 0.30)).toBe(true);
    expect(drops.some((d) => d.itemKey === "STONE")).toBe(true);
    expect(drops.some((d) => d.itemKey === "MEDKIT")).toBe(true);
    expect(drops.filter((d) => d.itemKey === "MEDKIT")).toHaveLength(3); // pocket + 2 in backpack
    expect(drops.some((d) => d.itemKey === "BACKPACK" && d.isBackpack)).toBe(true);
    expect(drops.some((d) => d.itemKey === "BROOM")).toBe(true);
    expect(drops.some((d) => d.itemKey === "LAPTOP")).toBe(true);

    // inventario limpiado
    expect(victim.handItemId).toBe("");
    expect(victim.pocketItemId).toBe("");
    expect(victim.hasBackpack).toBe(false);
    expect(victim.backpackWeapons).toHaveLength(0);
    expect(victim.backpackMedkits).toBe(0);
  });

  it("impide saltarse el cono con un objetivo explícito, sin redirigir el golpe", () => {
    const attacker = makePlayer();
    const behind = makePlayer({ sessionId: "behind", x: -0.5 });
    const inFront = makePlayer({ sessionId: "front", x: 1 });
    const players = [attacker, behind, inFront];
    expect(resolveAttackTarget(attacker, players)).toBe(inFront);
    expect(resolveAttackTarget(attacker, players, "missing")).toBeNull();
    const target = resolveAttackTarget(attacker, players, behind.sessionId);
    expect(performAttack({ phase: "PURGE_ACTIVE", attacker, target, now: 1000, nextDroppedItemId: nextId }).ok).toBe(false);
    expect(behind.hp).toBe(100);
    expect(inFront.hp).toBe(100);
    expect(attacker.uniqueToolsUsed).toEqual([]);
  });

  it("rechaza fuego amigo, inmunidad y obstáculos sin aplicar daño ni cooldown", () => {
    const attacker = makePlayer({ teamId: "a" });
    const target = makePlayer({ sessionId: "b", x: 1, teamId: "a" });
    const attack = () => performAttack({ phase: "PURGE_ACTIVE", attacker, target, now: 1000, nextDroppedItemId: nextId });
    expect(attack().ok).toBe(false);
    target.teamId = "b";
    target.immunityUntil = 1001;
    expect(attack().reason).toContain("inmunidad");
    target.immunityUntil = 0;
    attacker.immunityUntil = 1001;
    expect(attack().ok).toBe(false);
    attacker.immunityUntil = 0;
    const wall = CAMPUS_COLLIDERS.find((box) =>
      box.max.x - box.min.x < 0.5 && box.max.z - box.min.z > 1,
    )!;
    attacker.x = wall.min.x - 0.5;
    target.x = wall.max.x + 0.5;
    attacker.z = target.z = (wall.min.z + wall.max.z) / 2;
    expect(attack().reason).toContain("obstáculo");
    expect(target.hp).toBe(100);
    expect(attacker.attackReadyAt).toBe(0);
  });

  it("lanza el Libro, conserva el drop, e impide evadir el cooldown al cambiar de arma", () => {
    const attacker = makePlayer({ handItemId: "BOOK" });
    const target = makePlayer({ sessionId: "b", x: 1.6, healingUntil: 9999 });
    const hit = performAttack({ phase: "PURGE_ACTIVE", attacker, target, now: 1000, throwStone: true, nextDroppedItemId: nextId });
    expect(hit.thrownWorldItem).toMatchObject({ itemKey: "BOOK", x: 1.6 });
    expect(attacker.handItemId).toBe("");
    expect(target.hp).toBe(85);
    expect(target.healingUntil).toBe(0);
    expect(attacker.uniqueToolsUsed).toEqual(["BOOK"]);

    attacker.handItemId = "CHAIR";
    const melee = (now: number) => performAttack({ phase: "PURGE_ACTIVE", attacker, target, now, nextDroppedItemId: nextId });
    expect(melee(1559).ok).toBe(false);
    expect(melee(1560).ok).toBe(true);
    attacker.handItemId = "BOOK";
    expect(melee(2500).ok).toBe(false);
    expect(melee(3120).ok).toBe(true);
    expect(attacker.uniqueToolsUsed).toEqual(["BOOK", "CHAIR"]);
  });

  it("un lanzamiento fallido conserva el objeto en el mundo sin marcar XP de herramienta", () => {
    const attacker = makePlayer({ handItemId: "STONE" });
    const miss = performAttack({ phase: "PURGE_ACTIVE", attacker, target: null, now: 0, throwStone: true, nextDroppedItemId: nextId });
    expect(miss.ok).toBe(true);
    expect(miss.thrownWorldItem).toMatchObject({ itemKey: "STONE", x: 8 });
    expect(attacker.attackReadyAt).toBe(480);
    expect(attacker.handItemId).toBe("");
    expect(attacker.uniqueToolsUsed).toEqual([]);
  });
});
