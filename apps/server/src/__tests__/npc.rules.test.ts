import { describe, expect, it } from "vitest";
import {
  NEW_NPC_MODELS,
  NPC_CATALOG,
  NPC_MODELS,
  NPC_ROTATABLE_WEAPONS,
  XP_KILL,
  getNpcRole,
  getNpcVisualVariant,
  isNpcForbiddenItem,
  npcModelUrl,
  npcStats,
  selectRotatedNpcWeapons,
} from "@purge/shared";
import { performAttack } from "../services/CombatService.js";
import { calculateMatchXp } from "../services/XpService.js";
import { createMergeProposal, type TeamLike, type TeamPlayerLike } from "../services/TeamService.js";



function mkPlayer(overrides: Partial<any> = {}) {
  return {
    sessionId: "p1",
    displayName: "P1",
    x: 0, y: 0, z: 0, rotY: 0,
    hp: 100, maxHp: 100, isAlive: true,
    lastAttackAt: 0, attackReadyAt: 0, healingUntil: 0,
    kills: 0, deaths: 0, uniqueToolsUsed: [] as string[],
    handItemId: "BAT", pocketItemId: "", hasBackpack: false, backpackWeapons: [] as string[], backpackMedkits: 0,
    outfitId: "itla_uniform", bodyType: "standard", hairstyleId: "short", skinColor: "#C69066", beardId: "none",
    teamId: "", immunityUntil: 0, pointsEarned: 0, npcModel: "" as any, npcBonusXp: 0,
    ...overrides,
  } as any;
}

function hitDamage(targetModel: any, attackerTeam = "") {
  // Place target in front of attacker, in range.
  const attacker = mkPlayer({ sessionId: "a", handItemId: "BROOM", teamId: attackerTeam });
  const target = mkPlayer({
    sessionId: "t",
    npcModel: targetModel,
    teamId: "",
    x: 0, y: 0, z: -1, // frente para rotY=0 (forward = -Z)
  });
  target.hp = npcStats(targetModel, false).hp;
  target.maxHp = target.hp;
  const res = performAttack({ phase: "PURGE_ACTIVE", attacker, target, now: 1000, nextDroppedItemId: (s) => `d_${s}` });
  return { res, attacker, target };
}

describe("NPC server rules", () => {
  it("bloquea alianza/reclutamiento de NPC durante Purga", () => {
    const players = new Map<string, TeamPlayerLike>([
      ["human", { sessionId: "human", npcModel: "", teamId: "", isAlive: true, immunityUntil: 0, teamsFormedCount: 0 }],
      ["npc:alex", { sessionId: "npc:alex", npcModel: "alex", teamId: "", isAlive: true, immunityUntil: 0, teamsFormedCount: 0 }],
    ]);
    const teams = new Map<string, TeamLike>();
    const proposals = new Map();
    const result = createMergeProposal({
      proposals, teams, players,
      requesterSessionId: "human",
      targetSessionId: "npc:alex",
      phase: "PURGE_ACTIVE",
      now: 1000,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Pre-Purga/i);
  });

  it("respeta la jerarquía exacta de HP y multiplicadores de daño para los 6 roles sin dejar NPCs sin categoría", () => {
    // 1. Todos los 20 NPCs tienen una de las 6 categorías jerárquicas válidas
    for (const model of NPC_MODELS) {
      expect(["rosy", "service", "coordinator", "teacher", "rector", "driver"]).toContain(getNpcRole(model));
    }

    // 2. HP exactos por rol: Rosy (220) > Servicio (170) > Encargados (150) > Maestros (105) == Rector (105) > Choferes (85)
    expect(npcStats("rosy_navarro", false).hp).toBe(220);
    expect(npcStats("variante_rosy", false).hp).toBe(170);
    expect(npcStats("variante_genao", false).hp).toBe(170);
    for (const enc of ["francisco_genao", "werner_olmos", "virginia_mercedes_rymer"] as const) {
      expect(npcStats(enc, false).hp).toBe(150);
    }
    for (const teacher of ["alex", "james", "jody", "leonard", "louise", "megan", "roth"] as const) {
      expect(npcStats(teacher, false).hp).toBe(105);
    }
    expect(npcStats("rector_jimmy", false).hp).toBe(105);
    for (const drv of ["chofer", "chofer_ruta_2", "chofer_ruta_3", "chofer_ruta_4", "chofer_ruta_5", "chofer_ruta_6"] as const) {
      expect(npcStats(drv, false).hp).toBe(85);
    }

    // 3. Multiplicadores de daño exactos por rol (Rector +25% sobre nivel Fuerte 1.20x => 1.50x)
    expect(npcStats("rosy_navarro", false).damageMultiplier).toBe(1.0);
    expect(npcStats("variante_rosy", false).damageMultiplier).toBe(0.75);
    expect(npcStats("francisco_genao", false).damageMultiplier).toBe(1.2);
    expect(npcStats("alex", false).damageMultiplier).toBe(1.2);
    expect(npcStats("rector_jimmy", false).damageMultiplier).toBeCloseTo(1.2 * 1.25, 5);
    expect(npcStats("chofer", false).damageMultiplier).toBe(1.0);

    // 4. La resistencia al daño entrante refleja exactamente la jerarquía de vida
    const dmgRosy = hitDamage("rosy_navarro").res.damage ?? 0;
    const dmgTeacher = hitDamage("alex").res.damage ?? 0;
    const dmgRector = hitDamage("rector_jimmy").res.damage ?? 0;
    expect(dmgRosy).toBe(dmgTeacher);
    expect(dmgTeacher).toBe(dmgRector);
  });

  it("rota obligatoriamente las armas iniciales de todos los NPCs entre partidas excluyendo BACKPACK y MEDKIT", () => {
    expect(NPC_ROTATABLE_WEAPONS.length).toBeGreaterThanOrEqual(8);
    for (const w of NPC_ROTATABLE_WEAPONS) {
      expect(isNpcForbiddenItem(w)).toBe(false);
    }

    const match1 = selectRotatedNpcWeapons(undefined, () => 0.17);
    const match2 = selectRotatedNpcWeapons(match1, () => 0.63);
    expect(match1.size).toBe(NPC_MODELS.length);
    expect(match2.size).toBe(NPC_MODELS.length);

    let rotatedCount = 0;
    for (const model of NPC_MODELS) {
      const w1 = match1.get(model)!;
      const w2 = match2.get(model)!;
      expect(isNpcForbiddenItem(w1)).toBe(false);
      expect(isNpcForbiddenItem(w2)).toBe(false);
      if (w2 !== w1) rotatedCount += 1;
    }
    expect(rotatedCount).toBe(NPC_MODELS.length);
  });

  it("da la mayor recompensa de XP al derrotar al Rector Jimmy", () => {
    const models = ["rosy_navarro","rector_jimmy","francisco_genao","werner_olmos","virginia_mercedes_rymer","chofer","alex"] as const;
    const xpByModel = new Map<string, number>();
    for (const model of models) {
      const attacker = mkPlayer({ sessionId: "a", handItemId: "BROOM" });
      const target = mkPlayer({ sessionId: "t", npcModel: model, x: 0, y: 0, z: -1, hp: 1, maxHp: npcStats(model,false).hp });
      const r = performAttack({ phase: "PURGE_ACTIVE", attacker, target, now: 1000, nextDroppedItemId: (s) => `d_${s}` });
      expect(r.ok).toBe(true);
      expect(r.killed).toBe(true);
      const total = calculateMatchXp({ kills: attacker.kills, uniqueToolsUsed: attacker.uniqueToolsUsed, teamsFormedCount: 0, revivesDone: 0, npcBonusXp: attacker.npcBonusXp ?? 0 }, false);
      xpByModel.set(model, total);
    }
    const jimmyXp = xpByModel.get("rector_jimmy") ?? 0;
    for (const model of models) {
      if (model === "rector_jimmy") continue;
      expect(jimmyXp).toBeGreaterThan(xpByModel.get(model) ?? 0);
    }
    // sanity: NPC kill XP bonus uses total reward semantics (>= XP_KILL baseline from kill count)
    expect(jimmyXp).toBeGreaterThan(XP_KILL);
  });

  it("define spawns iniciales para los 13 NPCs base y los 7 NPCs nuevos (20 en total)", () => {
    expect(NPC_MODELS).toHaveLength(20);
    expect(NEW_NPC_MODELS).toHaveLength(7);
    // Chofer en zona de autobús/llegada (spawn inicial definido en catálogo)
    expect(NPC_CATALOG.chofer.spawn.y).toBe(0);
    expect(NPC_CATALOG.chofer.spawn.x).toBeLessThan(-20);
    expect(NPC_CATALOG.chofer.spawn.z).toBeGreaterThan(20);

    // Spawns iniciales definidos (catálogo = fuente de verdad recalibrado al campus real ITLA)
    const expected = {
      rector_jimmy: { x: -57, y: 0, z: 8 },
      francisco_genao: { x: -23, y: 0, z: 110 },
      werner_olmos: { x: -3, y: 0, z: 90 },
      virginia_mercedes_rymer: { x: -70, y: 0, z: 101 },
      rosy_navarro: { x: -3, y: 0, z: 32 },
      chofer: { x: -51.5, y: 0, z: 129.8 },
    } as const;
    for (const [model, spawn] of Object.entries(expected)) {
      expect(NPC_CATALOG[model as keyof typeof expected].spawn).toEqual(spawn);
    }

    // 7 NPCs nuevos con sus nombres variados, variantes visuales y modelos base correctos
    expect(NPC_CATALOG.chofer_ruta_2.displayName).toBe("Ramón Peguero");
    expect(NPC_CATALOG.chofer_ruta_3.displayName).toBe("Dionisio Vargas");
    expect(NPC_CATALOG.chofer_ruta_4.displayName).toBe("Kelvin Santana");
    expect(NPC_CATALOG.chofer_ruta_5.displayName).toBe("Eusebio Mejía");
    expect(NPC_CATALOG.chofer_ruta_6.displayName).toBe("Héctor Polanco");
    expect(NPC_CATALOG.variante_rosy.displayName).toBe("Camila Almonte");
    expect(NPC_CATALOG.variante_genao.displayName).toBe("Roberto Alcántara");
    for (const model of ["chofer_ruta_2", "chofer_ruta_3", "chofer_ruta_4", "chofer_ruta_5", "chofer_ruta_6"] as const) {
      expect(npcModelUrl(model)).toBe("/models/characters/chofer.glb");
      expect(getNpcVisualVariant(model)).toBeTruthy();
    }
    expect(npcModelUrl("variante_rosy")).toBe("/models/characters/rosy_navarro.glb");
    expect(getNpcVisualVariant("variante_rosy")).toBe("rosy_alt");
    expect(npcModelUrl("variante_genao")).toBe("/models/characters/francisco_genao.glb");
    expect(getNpcVisualVariant("variante_genao")).toBe("genao_bald");

    // 7 docentes genéricos
    const generics = ["alex","james","jody","leonard","louise","megan","roth"] as const;
    for (const m of generics) {
      expect(NPC_CATALOG[m].displayName).toContain("Docente");
      expect(Number.isFinite(NPC_CATALOG[m].spawn.x)).toBe(true);
    }

    // Los 6 nombrados existen
    expect(NPC_CATALOG.rector_jimmy.displayName).toContain("Jimmy");
    expect(NPC_CATALOG.francisco_genao.displayName).toContain("Francisco");
    expect(NPC_CATALOG.werner_olmos.displayName).toContain("Werner");
    expect(NPC_CATALOG.virginia_mercedes_rymer.displayName).toContain("Virginia");
    expect(NPC_CATALOG.rosy_navarro.displayName).toContain("Rosy");
    expect(NPC_CATALOG.chofer.displayName).toContain("Chofer");
  });
});
