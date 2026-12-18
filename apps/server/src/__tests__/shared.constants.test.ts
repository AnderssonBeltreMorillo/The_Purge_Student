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
    expect(stone.damage).toBe(15);
    expect(stone.throwRangeMeters).toBe(8);

    const chair = getItemDefinition("CHAIR");
    expect(chair.damage).toBe(40);
  });

  it("mantiene las reglas fijas de dominio", () => {
    expect(BASE_HEALTH).toBe(100);
    expect(PURGE_ACTIVE_DURATION_MS).toBe(300_000);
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

  it("la tabla completa de daño, cura, alcance y enfriamiento coincide con el GDD", () => {
    // Datos esperados independientes: identificador, tamaño, daño, cura, melee, lanzamiento, segundos.
    expect(ITEMS.map((item) => [
      item.id, item.size, item.damage, item.heal, item.rangeMeters, item.throwRangeMeters, item.useDurationSeconds,
    ])).toEqual([
      ["STONE", "SMALL", 15, 0, 1.5, 8, 0.9],
      ["ETHERNET_CABLE", "SMALL", 16, 0, 2.6, undefined, 0.8],
      ["BOOK", "SMALL", 18, 0, 1.6, 1.6, 0.8],
      ["KEYBOARD", "SMALL", 20, 0, 1.7, undefined, 0.9],
      ["PHOTO_CAMERA", "SMALL", 22, 0, 1.6, undefined, 1],
      ["MECHATRONICS_TOOLS", "SMALL", 25, 0, 1.7, undefined, 1],
      ["MEDKIT", "SMALL", 0, 50, 0, undefined, 3],
      ["BACKPACK", "LARGE", 15, 0, 1.8, undefined, 1.1],
      ["BROOM", "LARGE", 22, 0, 2.8, undefined, 1],
      ["MOP", "LARGE", 22, 0, 2.8, undefined, 1],
      ["SMALL_TRASH_CAN", "LARGE", 26, 0, 1.9, undefined, 1.2],
      ["LAPTOP", "LARGE", 28, 0, 1.8, undefined, 1.1],
      ["ROBOT_ARM", "LARGE", 35, 0, 2.2, undefined, 1.4],
      ["MONITOR", "LARGE", 38, 0, 1.8, undefined, 1.6],
      ["CHAIR", "LARGE", 40, 0, 2.1, undefined, 1.7],
    ]);
    expect(ITEMS.every((it) => it.kind === (it.id === "MEDKIT" ? "MEDICAL" : "WEAPON"))).toBe(true);
  });
});
