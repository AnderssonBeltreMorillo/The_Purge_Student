import { describe, expect, it } from "vitest";
import { getBackpackCount } from "@purge/shared";
import {
  canPickupDistance,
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
});
