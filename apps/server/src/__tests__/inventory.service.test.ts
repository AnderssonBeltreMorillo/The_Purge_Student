import { describe, expect, it } from "vitest";
import { CAMPUS_COLLIDERS, SPAWN_LOOT_POINTS, getBackpackCount, isInsideMainBuilding, pointInsideAABB, spawnPointKey } from "@purge/shared";
import {
  canPickupDistance,
  equipBackpackFromHand,
  swapHandWithSlot,
  generateWorldLoot,
  pickupWorldItem,
  type InventoryPlayerLike,
  type WorldItemLike,
} from "../services/InventoryService.js";

function makePlayer(overrides: Partial<InventoryPlayerLike> = {}): InventoryPlayerLike {
  return {
    sessionId: "p1",
    x: 0,
    y: 0,
    z: 0,
    rotY: 0,
    handItemId: "",
    pocketItemId: "",
    hasBackpack: false,
    backpackWeapons: [],
    backpackMedkits: 0,
    ...overrides,
  };
}

function makeWorldItem(overrides: Partial<WorldItemLike> = {}): WorldItemLike {
  return {
    id: "w1",
    itemKey: "STONE",
    x: 0.5,
    y: 0.2,
    z: 0,
    isBackpack: false,
    ...overrides,
  };
}

describe("InventoryService", () => {
  it("calcula mochila 40% exacto para 2,5,10,15 jugadores y genera esa cantidad", () => {
    expect(getBackpackCount(2)).toBe(1);
    expect(getBackpackCount(5)).toBe(2);
    expect(getBackpackCount(10)).toBe(4);
    expect(getBackpackCount(15)).toBe(6);

    for (const total of [2, 5, 10, 15]) {
      const loot = generateWorldLoot(total);
      const backpacks = loot.filter((i) => i.isBackpack || i.itemKey === "BACKPACK");
      expect(backpacks).toHaveLength(getBackpackCount(total));
    }
  });

  it("rechaza objeto grande en bolsillo sin mochila", () => {
    const player = makePlayer({ handItemId: "STONE", hasBackpack: false }); // mano ocupada
    const bigItem = makeWorldItem({ itemKey: "CHAIR", isBackpack: false }); // grande

    const result = pickupWorldItem(player, bigItem);
    expect(result.ok).toBe(false);
    expect(player.pocketItemId).toBe("");
    expect(player.handItemId).toBe("STONE");
  });

  it("aplica límite estricto de 3 armas + 5 botiquines con mochila", () => {
    const player = makePlayer({
      hasBackpack: true,
      handItemId: "STONE", // mano ocupada para forzar mochila
      backpackWeapons: [],
      backpackMedkits: 0,
    });

    // 3 armas OK
    for (const id of ["w1", "w2", "w3"]) {
      const r = pickupWorldItem(player, makeWorldItem({ id, itemKey: "BROOM" }));
      expect(r.ok).toBe(true);
    }
    // 4ta arma rechazada
    const fourth = pickupWorldItem(player, makeWorldItem({ id: "w4", itemKey: "BROOM" }));
    expect(fourth.ok).toBe(false);
    expect(player.backpackWeapons).toHaveLength(3);

    // 5 botiquines OK
    for (let i = 0; i < 5; i += 1) {
      const r = pickupWorldItem(player, makeWorldItem({ id: `m${i}`, itemKey: "MEDKIT" }));
      expect(r.ok).toBe(true);
    }
    expect(player.backpackMedkits).toBe(5);

    // 6to botiquín rechazado
    const sixth = pickupWorldItem(player, makeWorldItem({ id: "m6", itemKey: "MEDKIT" }));
    expect(sixth.ok).toBe(false);
    expect(player.backpackMedkits).toBe(5);
  });

  it("rechaza recogida a más de 2.0 m", () => {
    const player = makePlayer({ x: 0, z: 0 });
    const far = makeWorldItem({ x: 2.1, z: 0 });

    expect(canPickupDistance(player, far)).toBe(false);
    const result = pickupWorldItem(player, far);
    expect(result.ok).toBe(false);
    expect(player.handItemId).toBe("");
  });

  it.each([true, false])("rechaza una segunda mochila aunque la mano esté vacía (equipar=%s)", (equipBackpack) => {
    const player = makePlayer({ hasBackpack: true });
    const backpack = makeWorldItem({ itemKey: "BACKPACK", isBackpack: true });
    const result = pickupWorldItem(player, backpack, { equipBackpack });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/ya tienes una mochila/i);
    expect(player.handItemId).toBe("");
  });

  it("equipa sin perder el contenido del bolsillo ni dejar disponible una ranura extra", () => {
    const backpack = makeWorldItem({ itemKey: "BACKPACK", isBackpack: true });
    const player = makePlayer({ pocketItemId: "MEDKIT" });
    expect(pickupWorldItem(player, backpack, { equipBackpack: true }).ok).toBe(true);
    expect(player).toMatchObject({ pocketItemId: "", backpackMedkits: 1 });
    expect(swapHandWithSlot(player, "pocket").ok).toBe(false);
    const other = makePlayer({ handItemId: "BACKPACK", pocketItemId: "BOOK" });
    expect(pickupWorldItem(other, backpack, { equipBackpack: true }).ok).toBe(false);
    expect(equipBackpackFromHand(other).ok).toBe(true);
    expect(other).toMatchObject({ handItemId: "", pocketItemId: "", backpackWeapons: ["BOOK"] });
    expect(swapHandWithSlot(other, "backpack_weapon", 1.25).ok).toBe(false);
  });

  it("escala copias equilibradas, sin solapamientos ni spawns dentro de paredes", () => {
    const small = generateWorldLoot(2).filter((item) => !item.isBackpack);
    expect(new Set(small.map((item) => item.itemKey)).size).toBe(14);
    const medium = generateWorldLoot(10).filter((item) => !item.isBackpack);
    const full = generateWorldLoot(20);
    const nonBags = full.filter((item) => !item.isBackpack);
    expect(medium.length).toBeGreaterThan(small.length);
    expect(nonBags.length).toBe(medium.length * 2);
    const counts = small.map(({ itemKey }) => nonBags.filter((item) => item.itemKey === itemKey).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(new Set(full.map(({ id }) => id)).size).toBe(full.length);
    expect(new Set(full.map(({ x, z }) => `${x},${z}`)).size).toBe(full.length);
    expect(full.every(({ x, y, z }) => y >= 0.30 && !CAMPUS_COLLIDERS.some((box) => pointInsideAABB(x, y, z, box)))).toBe(true);
  });

  it("aleatoriza la ubicación inicial de la mochila entre partidas en puntos válidos", () => {
    const bagA = generateWorldLoot(2, () => 0).find((i) => i.isBackpack)!;
    const bagB = generateWorldLoot(2, () => 0.99).find((i) => i.isBackpack)!;
    expect(bagA).toBeDefined();
    expect(bagB).toBeDefined();
    expect(`${bagA.x},${bagA.z}`).not.toBe(`${bagB.x},${bagB.z}`);
    for (const bag of [bagA, bagB]) {
      expect(CAMPUS_COLLIDERS.some((box) => pointInsideAABB(bag.x, bag.y, bag.z, box))).toBe(false);
    }
  });

  it("rota spawns respecto a la partida anterior, equilibra interior/exterior y evita puntos fijos a pool lleno", () => {
    const match1 = generateWorldLoot(2, () => 0.42);
    const prev = new Map(match1.map((item) => [spawnPointKey(item), item.itemKey]));
    const match2 = generateWorldLoot(2, { rng: () => 0.42, previousMatchSpawns: prev });

    const bag1 = match1.find((i) => i.isBackpack)!;
    const bag2 = match2.find((i) => i.isBackpack)!;
    expect(spawnPointKey(bag2)).not.toBe(spawnPointKey(bag1));

    const loot1 = match1.filter((i) => !i.isBackpack);
    const loot2 = match2.filter((i) => !i.isBackpack);
    const prevLootKeys = new Set(loot1.map((i) => spawnPointKey(i)));
    const repeatedPositions = loot2.filter((i) => prevLootKeys.has(spawnPointKey(i))).length;
    expect(repeatedPositions).toBeLessThan(loot2.length);

    const interiorCount = loot2.filter((i) => isInsideMainBuilding(i)).length;
    const exteriorCount = loot2.length - interiorCount;
    expect(interiorCount).toBeGreaterThan(0);
    expect(exteriorCount).toBeGreaterThan(0);

    // Pool lleno: ningún punto debe conservar exactamente el mismo itemKey en la primera vuelta.
    const full1 = generateWorldLoot(20, () => 0.5).filter((i) => !i.isBackpack);
    const prevFull = new Map(full1.slice(0, SPAWN_LOOT_POINTS.length).map((i) => [spawnPointKey(i), i.itemKey]));
    const full2 = generateWorldLoot(20, { rng: () => 0.5, previousMatchSpawns: prevFull }).filter((i) => !i.isBackpack);
    const fixedPoints = full2
      .slice(0, SPAWN_LOOT_POINTS.length)
      .filter((i) => prevFull.get(spawnPointKey(i)) === i.itemKey).length;
    expect(fixedPoints).toBe(0);
  });
});
