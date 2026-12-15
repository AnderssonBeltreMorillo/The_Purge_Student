import {
  BACKPACK_BANDAGE_SLOTS,
  BACKPACK_UTENSIL_SLOTS,
  ITEMS,
  PICKUP_MAX_DISTANCE,
  SPAWN_BACKPACK_POINTS,
  SPAWN_LOOT_POINTS,
  getBackpackCount,
  getItemDefinition,
} from "@purge/shared";
import type { ItemId } from "@purge/shared";

export interface InventoryPlayerLike {
  sessionId: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  handItemId: string;
  pocketItemId: string;
  hasBackpack: boolean;
  backpackWeapons: string[];
  backpackMedkits: number;
}

export interface WorldItemLike {
  id: string;
  itemKey: string;
  x: number;
  y: number;
  z: number;
  isBackpack: boolean;
}

export interface ServiceResult<T = undefined> {
  ok: boolean;
  reason?: string;
  value?: T;
}

export function distanceXZ(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

export function canPickupDistance(player: Pick<InventoryPlayerLike, "x" | "z">, item: Pick<WorldItemLike, "x" | "z">, maxDistance = PICKUP_MAX_DISTANCE): boolean {
  return distanceXZ(player.x, player.z, item.x, item.z) <= maxDistance;
}

/** Genera mochila+loot para PRE_PURGE. Puro/determinístico dado totalPlayers. */
export function generateWorldLoot(totalPlayers: number): WorldItemLike[] {
  const items: WorldItemLike[] = [];
  const backpackCount = getBackpackCount(totalPlayers);

  // Mochilas en puntos exclusivos
  for (let i = 0; i < backpackCount; i += 1) {
    const p = SPAWN_BACKPACK_POINTS[i % SPAWN_BACKPACK_POINTS.length];
    // pequeño offset si se repiten puntos
    const ring = Math.floor(i / SPAWN_BACKPACK_POINTS.length);
    items.push({
      id: `world_backpack_${i + 1}`,
      itemKey: "BACKPACK",
      x: p.x + ring * 0.3,
      y: p.y,
      z: p.z + ring * 0.3,
      isBackpack: true,
    });
  }

  // Distribuir ejemplares de los 14 utensilios + botiquines en SPANW_LOOT_*
  const lootCatalog = ITEMS.filter((it) => it.id !== "BACKPACK");
  for (let i = 0; i < lootCatalog.length; i += 1) {
    const def = lootCatalog[i];
    const p = SPAWN_LOOT_POINTS[i % SPAWN_LOOT_POINTS.length];
    const ring = Math.floor(i / SPAWN_LOOT_POINTS.length);
    items.push({
      id: `world_loot_${i + 1}_${def.id.toLowerCase()}`,
      itemKey: def.id,
      x: p.x + ring * 0.25,
      y: p.y,
      z: p.z - ring * 0.25,
      isBackpack: false,
    });
  }

  return items;
}

export function isSmallItem(itemKey: string): boolean {
  try {
    return getItemDefinition(itemKey as ItemId).size === "SMALL";
  } catch {
    return false;
  }
}

export function isMedkit(itemKey: string): boolean {
  return itemKey === "MEDKIT";
}

export function isWeapon(itemKey: string): boolean {
  if (itemKey === "BACKPACK") return false;
  try {
    const def = getItemDefinition(itemKey as ItemId);
    return def.kind === "WEAPON";
  } catch {
    return false;
  }
}

/** Intenta recoger un world item. Muta player/items en memoria (servicio puro sobre objetos planos). */
export function pickupWorldItem(
  player: InventoryPlayerLike,
  worldItem: WorldItemLike,
  options: { equipBackpack?: boolean } = {},
): ServiceResult {
  if (!canPickupDistance(player, worldItem)) {
    return { ok: false, reason: "Estás demasiado lejos para recoger ese objeto (máx. 2.0 m)." };
  }

  // Mochila
  if (worldItem.isBackpack || worldItem.itemKey === "BACKPACK") {
    if (!player.hasBackpack && options.equipBackpack) {
      player.hasBackpack = true;
      return { ok: true };
    }
    // tomar en mano si está vacía
    if (player.handItemId === "") {
      // Si no tiene mochila equipada y la toma en mano, no se equipa todavía.
      player.handItemId = "BACKPACK";
      // Si ya estaba equipada (raro) no aplica; pero normalmente no.
      return { ok: true };
    }
    // Si tiene mochila equipada y mano ocupada, no puede recoger otra mochila.
    return { ok: false, reason: "Mano ocupada. Suelta o guarda el objeto en mano para tomar la mochila." };
  }

  const itemKey = worldItem.itemKey;
  const small = isSmallItem(itemKey);

  // 1) Intentar mano vacía
  if (player.handItemId === "") {
    player.handItemId = itemKey;
    return { ok: true };
  }

  // 2) Sin mochila: solo bolsillo para SMALL
  if (!player.hasBackpack) {
    if (!small) {
      return { ok: false, reason: "Sin mochila solo puedes llevar 1 objeto grande en la mano y pequeños en el bolsillo." };
    }
    if (player.pocketItemId === "") {
      player.pocketItemId = itemKey;
      return { ok: true };
    }
    return { ok: false, reason: "Inventario lleno (mano y bolsillo ocupados)." };
  }

  // 3) Con mochila equipada
  if (isMedkit(itemKey)) {
    if (player.backpackMedkits < BACKPACK_BANDAGE_SLOTS) {
      player.backpackMedkits += 1;
      return { ok: true };
    }
    return { ok: false, reason: `Mochila llena: máximo ${BACKPACK_BANDAGE_SLOTS} botiquines.` };
  }

  // utensilio/arma (cualquier tamaño) en mochila
  if (isWeapon(itemKey)) {
    if (player.backpackWeapons.length < BACKPACK_UTENSIL_SLOTS) {
      player.backpackWeapons.push(itemKey);
      return { ok: true };
    }
    return { ok: false, reason: `Mochila llena: máximo ${BACKPACK_UTENSIL_SLOTS} utensilios.` };
  }

  // Fallback (no debería ocurrir)
  return { ok: false, reason: "No se pudo recoger el objeto." };
}

/** Equipa la mochila que está en la mano. */
export function equipBackpackFromHand(player: InventoryPlayerLike): ServiceResult {
  if (player.handItemId !== "BACKPACK") {
    return { ok: false, reason: "No tienes una mochila en la mano." };
  }
  if (player.hasBackpack) {
    return { ok: false, reason: "Ya tienes una mochila equipada." };
  }
  player.hasBackpack = true;
  player.handItemId = "";
  return { ok: true };
}

/** Suelta el objeto activo en mano al suelo frente al jugador. */
export function dropActiveItem(
  player: InventoryPlayerLike,
  nextWorldItemId: string,
): ServiceResult<WorldItemLike> {
  const itemKey = player.handItemId;
  if (!itemKey) {
    return { ok: false, reason: "No tienes ningún objeto en la mano." };
  }

  // Posición frente al jugador según rotY.
  const forwardX = -Math.sin(player.rotY);
  const forwardZ = -Math.cos(player.rotY);
  const drop: WorldItemLike = {
    id: nextWorldItemId,
    itemKey,
    x: player.x + forwardX * 0.9,
    y: 0.2,
    z: player.z + forwardZ * 0.9,
    isBackpack: itemKey === "BACKPACK",
  };

  player.handItemId = "";
  // Si soltó la mochila que llevaba en mano, no cambia hasBackpack (esa es la equipada).
  return { ok: true, value: drop };
}

export function swapHandWithSlot(
  player: InventoryPlayerLike,
  slotKind: "pocket" | "backpack_weapon" | "backpack_medkit",
  slotIndex = 0,
): ServiceResult {
  const hand = player.handItemId;

  if (slotKind === "pocket") {
    if (player.hasBackpack) {
      // Con mochila el bolsillo no se usa como slot principal, pero permitimos swap simple si hay algo.
      // (regla: sin mochila hay bolsillo; con mochila se usa mochila). Mantener simple:
    }
    const pocket = player.pocketItemId;
    // Validar que lo que entra al bolsillo sea SMALL (o vacío)
    if (hand !== "" && !isSmallItem(hand)) {
      return { ok: false, reason: "Solo objetos pequeños pueden ir en el bolsillo." };
    }
    player.pocketItemId = hand;
    player.handItemId = pocket;
    return { ok: true };
  }

  if (!player.hasBackpack) {
    return { ok: false, reason: "Necesitas una mochila equipada para usar ese slot." };
  }

  if (slotKind === "backpack_weapon") {
    if (slotIndex < 0 || slotIndex >= BACKPACK_UTENSIL_SLOTS) {
      return { ok: false, reason: "Slot de mochila inválido." };
    }
    // normalizar tamaño array
    while (player.backpackWeapons.length < BACKPACK_UTENSIL_SLOTS) player.backpackWeapons.push("");
    const current = player.backpackWeapons[slotIndex] ?? "";
    // Si va a meter algo en mochila, debe ser arma/utensilio no-medkit y no-mochila
    if (hand !== "" && (isMedkit(hand) || hand === "BACKPACK" || !isWeapon(hand))) {
      return { ok: false, reason: "Ese slot de mochila solo acepta utensilios/armas." };
    }
    player.backpackWeapons[slotIndex] = hand;
    player.handItemId = current;
    // limpiar vacíos al final para mantener orden visual
    compactBackpackWeapons(player);
    return { ok: true };
  }

  if (slotKind === "backpack_medkit") {
    if (hand === "" ) {
      // sacar botiquín a mano si hay
      if (player.backpackMedkits > 0) {
        player.backpackMedkits -= 1;
        player.handItemId = "MEDKIT";
        return { ok: true };
      }
      return { ok: false, reason: "No hay botiquines en la mochila." };
    }
    if (!isMedkit(hand)) {
      return { ok: false, reason: "Ese slot solo acepta botiquines." };
    }
    if (player.backpackMedkits >= BACKPACK_BANDAGE_SLOTS) {
      return { ok: false, reason: `Mochila llena: máximo ${BACKPACK_BANDAGE_SLOTS} botiquines.` };
    }
    player.backpackMedkits += 1;
    player.handItemId = "";
    return { ok: true };
  }

  return { ok: false, reason: "Slot inválido." };
}

function compactBackpackWeapons(player: InventoryPlayerLike): void {
  const nonEmpty = player.backpackWeapons.filter((id) => id !== "");
  player.backpackWeapons.splice(0, player.backpackWeapons.length, ...nonEmpty);
}
