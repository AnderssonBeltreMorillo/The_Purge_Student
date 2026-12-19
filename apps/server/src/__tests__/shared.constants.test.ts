import {
  BASE_HEALTH,
  ITEMS,
  ITEMS_CATALOG,
  LARGE_ITEMS,
  MERGE_IMMUNITY_MS,
  MIN_STARTING_SIDES,
  POINTS_PER_SOLO_KILL,
  POINTS_PER_TEAM_KILL,
  PRE_PURGE_DURATION_MS,
  PURGE_ACTIVE_DURATION_MS,
  PURGE_PAUSE_DURATION_MS,
  REVIVE_POINTS_COST,
  SMALL_ITEMS,
  TEAM_MAX_PLAYERS,
  TOTAL_ITEMS,
  XP_LEVEL_TABLE,
  getBackpackCount,
  getItemDefinition,
  xpRequiredForLevel,
} from "@purge/shared";
import { describe, expect, it } from "vitest";

describe("constantes de balance de @purge/shared", () => {
  it("calcula mochilas como max(1, floor(totalPlayers * 0.40))", () => {
    expect(getBackpackCount(0)).toBe(1);
    expect(getBackpackCount(1)).toBe(1);
    expect(getBackpackCount(2)).toBe(1);
    expect(getBackpackCount(5)).toBe(2);
    expect(getBackpackCount(10)).toBe(4);
    expect(getBackpackCount(13)).toBe(5);
    expect(getBackpackCount(20)).toBe(8);
    expect(getBackpackCount(100)).toBe(40);
  });

  it("expone el catálogo completo de 14 objetos + botiquín (15 elementos)", () => {
    expect(TOTAL_ITEMS).toBe(15);
    expect(ITEMS).toHaveLength(15);
    expect(new Set(ITEMS.map((item) => item.id)).size).toBe(15);
    expect(Object.keys(ITEMS_CATALOG)).toHaveLength(15);

    // 6 pequeños + botiquín = 7; 8 grandes.
    expect(SMALL_ITEMS).toHaveLength(7);
    expect(LARGE_ITEMS).toHaveLength(8);

    const medkit = getItemDefinition("MEDKIT");
    expect(medkit.kind).toBe("MEDICAL");
    expect(medkit.heal).toBe(50);

    const stone = getItemDefinition("STONE");
    expect(stone.damage).toBe(12);
    expect(stone.throwRangeMeters).toBe(8);

    const chair = getItemDefinition("CHAIR");
    expect(chair.damage).toBe(44);
  });

  it("mantiene las reglas fijas de dominio", () => {
    expect(BASE_HEALTH).toBe(100);
    expect(PURGE_ACTIVE_DURATION_MS).toBe(180_000);
    expect(PRE_PURGE_DURATION_MS).toBe(90_000);
    expect(PURGE_PAUSE_DURATION_MS).toBe(90_000);
    expect(MIN_STARTING_SIDES).toBe(2);
    expect(TEAM_MAX_PLAYERS).toBe(5);
    expect(MERGE_IMMUNITY_MS).toBe(5_000);
    expect(REVIVE_POINTS_COST).toBe(7);
    expect(POINTS_PER_TEAM_KILL).toBe(3);
    expect(POINTS_PER_SOLO_KILL).toBe(6);
  });

  it("deriva la tabla de XP de la fórmula 200 * N", () => {
    expect(xpRequiredForLevel(1)).toBe(200);
    expect(xpRequiredForLevel(10)).toBe(2_000);
    expect(XP_LEVEL_TABLE).toEqual([
      200, 400, 600, 800, 1_000, 1_200, 1_400, 1_600, 1_800, 2_000,
    ]);
  });

  it("la tabla completa de daño, cura, alcance, peso y enfriamiento coincide con el balance", () => {
    // Datos esperados independientes: id, tamaño, peso, daño, cura, melee, lanzamiento, cooldownMs, segundos.
    expect(ITEMS.map((item) => [
      item.id, item.size, item.weight, item.damage, item.heal, item.rangeMeters, item.throwRangeMeters, item.cooldownMs, item.useDurationSeconds,
    ])).toEqual([
      ["STONE", "SMALL", "LIGHT", 12, 0, 1.5, 8, 480, 0.48],
      ["ETHERNET_CABLE", "SMALL", "LIGHT", 14, 0, 2.6, undefined, 520, 0.52],
      ["BOOK", "SMALL", "LIGHT", 15, 0, 1.6, 1.6, 560, 0.56],
      ["KEYBOARD", "SMALL", "MEDIUM", 20, 0, 1.7, undefined, 760, 0.76],
      ["PHOTO_CAMERA", "SMALL", "LIGHT", 17, 0, 1.6, undefined, 620, 0.62],
      ["MECHATRONICS_TOOLS", "SMALL", "MEDIUM", 22, 0, 1.7, undefined, 800, 0.8],
      ["MEDKIT", "SMALL", "LIGHT", 0, 50, 0, undefined, 3000, 3],
      ["BACKPACK", "LARGE", "LIGHT", 14, 0, 1.8, undefined, 640, 0.64],
      ["BROOM", "LARGE", "MEDIUM", 22, 0, 2.8, undefined, 820, 0.82],
      ["MOP", "LARGE", "MEDIUM", 22, 0, 2.8, undefined, 840, 0.84],
      ["SMALL_TRASH_CAN", "LARGE", "HEAVY", 32, 0, 2, undefined, 1280, 1.28],
      ["LAPTOP", "LARGE", "MEDIUM", 25, 0, 1.8, undefined, 880, 0.88],
      ["ROBOT_ARM", "LARGE", "MEDIUM", 29, 0, 2.2, undefined, 940, 0.94],
      ["MONITOR", "LARGE", "HEAVY", 38, 0, 2.1, undefined, 1420, 1.42],
      ["CHAIR", "LARGE", "HEAVY", 44, 0, 2.3, undefined, 1560, 1.56],
    ]);
    expect(ITEMS.every((it) => it.kind === (it.id === "MEDKIT" ? "MEDICAL" : "WEAPON"))).toBe(true);

    const chair = getItemDefinition("CHAIR");
    const laptop = getItemDefinition("LAPTOP");
    expect(chair.cooldownMs).toBeGreaterThan(laptop.cooldownMs);
    expect(chair.damage).toBeGreaterThan(laptop.damage);

    for (const weapon of ITEMS.filter((it) => it.kind === "WEAPON")) {
      if (weapon.weight === "LIGHT") expect(weapon.cooldownMs).toBeGreaterThanOrEqual(450);
      if (weapon.weight === "LIGHT") expect(weapon.cooldownMs).toBeLessThanOrEqual(650);
      if (weapon.weight === "MEDIUM") expect(weapon.cooldownMs).toBeGreaterThanOrEqual(750);
      if (weapon.weight === "MEDIUM") expect(weapon.cooldownMs).toBeLessThanOrEqual(950);
      if (weapon.weight === "HEAVY") expect(weapon.cooldownMs).toBeGreaterThanOrEqual(1250);
      if (weapon.weight === "HEAVY") expect(weapon.cooldownMs).toBeLessThanOrEqual(1600);
    }
  });
});
