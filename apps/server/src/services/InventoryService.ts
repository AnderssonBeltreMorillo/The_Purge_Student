import {
  BACKPACK_BANDAGE_SLOTS,
  BACKPACK_UTENSIL_SLOTS,
  ITEMS,
  PICKUP_MAX_DISTANCE,
  SPAWN_BACKPACK_POINTS,
  SPAWN_LOOT_POINTS,
  getBackpackCount,
  getItemDefinition,
  isItemId,
  LOOT_PER_PLAYER,
  LOOT_MIN_Y,
  MAP_BOUNDS,
  PLAYER_RADIUS,
  campusSegmentFraction,
  clamp,
  type SwapHandWithSlotPayload,
  type Vec3,
} from "@purge/shared";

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

/** Ajusta la caída antes de cualquier pared sin atravesar los límites del mapa. */
export function dropPosition(origin: Pick<Vec3, "x" | "z">, dx: number, dz: number): Vec3 {
  const start = { x: origin.x, y: LOOT_MIN_Y, z: origin.z };
  const end = { x: origin.x + dx, y: LOOT_MIN_Y, z: origin.z + dz };
  const t = campusSegmentFraction(start, end, PLAYER_RADIUS / 2);
  return {
    x: clamp(origin.x + dx * t, MAP_BOUNDS.min.x + PLAYER_RADIUS, MAP_BOUNDS.max.x - PLAYER_RADIUS),
    y: LOOT_MIN_Y,
    z: clamp(origin.z + dz * t, MAP_BOUNDS.min.z + PLAYER_RADIUS, MAP_BOUNDS.max.z - PLAYER_RADIUS),
  };
}

function shufflePoints(points: readonly Vec3[], rng: () => number): Vec3[] {
  const copy = [...points];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Al menos una vuelta del catálogo. Cada vuelta visita todo el campus; las mochilas rotan aleatoriamente cada partida. */
export function generateWorldLoot(totalPlayers: number, rng: () => number = Math.random): WorldItemLike[] {
  const items: WorldItemLike[] = [];
  const distribute = (count: number, points: readonly Vec3[], catalog: readonly string[]) => {
    for (let i = 0; i < count; i += 1) {
      const index = Math.floor((i % points.length) * points.length / Math.min(count, points.length));
      const p = points[index];
      const repeat = Math.floor(i / points.length);
      const itemKey = catalog[i % catalog.length];
      const pos = repeat === 0
        ? { x: p.x, y: Math.max(p.y, LOOT_MIN_Y), z: p.z }
        : dropPosition(p, PLAYER_RADIUS * 2 * repeat, 0);
      items.push({
        id: `world_${itemKey}_${i + 1}`,
        itemKey,
        ...pos,
        isBackpack: itemKey === "BACKPACK",
      });
    }
  };
  const loot = ITEMS.filter((item) => item.id !== "BACKPACK").map((item) => item.id);
  const population = Number.isFinite(totalPlayers) ? Math.max(0, Math.floor(totalPlayers)) : 0;
  const randomizedBackpackPoints = shufflePoints(SPAWN_BACKPACK_POINTS, rng);
  distribute(getBackpackCount(population), randomizedBackpackPoints, ["BACKPACK"]);
  distribute(Math.max(loot.length, population * LOOT_PER_PLAYER), SPAWN_LOOT_POINTS, loot);
  return items;
}

export function isSmallItem(itemKey: string): boolean {
  return isItemId(itemKey) && getItemDefinition(itemKey).size === "SMALL";
}

export function isMedkit(itemKey: string): boolean {
  return itemKey === "MEDKIT";
}

export function isWeapon(itemKey: string): boolean {
  return itemKey !== "BACKPACK" && isItemId(itemKey) && getItemDefinition(itemKey).kind === "WEAPON";
}

/** El bolsillo deja de ser una ranura al equipar la mochila. Conserva su contenido. */
function equipBackpack(player: InventoryPlayerLike): ServiceResult {
  if (player.hasBackpack) return { ok: false, reason: "Ya tienes una mochila equipada." };
  if (isMedkit(player.pocketItemId)) player.backpackMedkits += 1;
  else if (player.pocketItemId) player.backpackWeapons.push(player.pocketItemId);
  player.pocketItemId = "";
  player.hasBackpack = true;
  return { ok: true };
}

/** Intenta recoger un world item. Muta player/items en memoria (servicio puro sobre objetos planos). */
export function pickupWorldItem(
  player: InventoryPlayerLike,
  worldItem: WorldItemLike,
  options: { equipBackpack?: boolean } = {},
): ServiceResult {
  if (!canPickupDistance(player, worldItem) || campusSegmentFraction(player, worldItem) < 1) {
    return { ok: false, reason: `Objeto fuera de alcance (máx. ${PICKUP_MAX_DISTANCE} m, sin paredes).` };
  }

  const itemKey = worldItem.itemKey;
  if (!isItemId(itemKey)) {
    return { ok: false, reason: "Objeto fuera del catálogo." };
  }
  if (itemKey === "BACKPACK") {
    if (player.hasBackpack || player.handItemId === "BACKPACK") {
      return { ok: false, reason: "Ya tienes una mochila." };
    }
    if (options.equipBackpack) return equipBackpack(player);
    if (player.handItemId) return { ok: false, reason: "Libera la mano para tomar la mochila." };
    player.handItemId = itemKey;
    return { ok: true };
  }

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
  const result = equipBackpack(player);
  if (result.ok) player.handItemId = "";
  return result;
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
    ...dropPosition(player, forwardX * 0.9, forwardZ * 0.9),
    isBackpack: itemKey === "BACKPACK",
  };

  player.handItemId = "";
  // Si soltó la mochila que llevaba en mano, no cambia hasBackpack (esa es la equipada).
  return { ok: true, value: drop };
}

export function swapHandWithSlot(
  player: InventoryPlayerLike,
  slotKind: SwapHandWithSlotPayload["slotKind"],
  slotIndex = 0,
): ServiceResult {
  const hand = player.handItemId;

  if (slotKind === "pocket") {
    if (player.hasBackpack) {
      return { ok: false, reason: "Con mochila no se puede usar el bolsillo." };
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
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= BACKPACK_UTENSIL_SLOTS) {
      return { ok: false, reason: "Slot de mochila inválido." };
    }
    if (hand && !isWeapon(hand)) {
      return { ok: false, reason: "Ese slot de mochila solo acepta utensilios/armas." };
    }
    const [current] = player.backpackWeapons.splice(slotIndex, 1, ...(hand ? [hand] : []));
    player.handItemId = current ?? "";
    return { ok: true };
  }

  if (slotKind === "backpack_medkit") {
    if (hand === "") {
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
