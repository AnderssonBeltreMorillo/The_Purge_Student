import {
  BACKPACK_BANDAGE_SLOTS,
  BACKPACK_UTENSIL_SLOTS,
  CAMPUS_BUILDINGS,
  ITEMS,
  MEDKIT_SPAWN_MAX_COUNT,
  MEDKIT_SPAWN_MIN_COUNT,
  PICKUP_MAX_DISTANCE,
  SPAWN_BACKPACK_POINTS,
  SPAWN_LOOT_POINTS,
  getItemDefinition,
  getMatchBackpackCount,
  getMatchChairCount,
  isItemId,
  isNpcForbiddenItem,
  LOOT_PER_PLAYER,
  LOOT_MIN_Y,
  MAP_BOUNDS,
  PLAYER_RADIUS,
  campusSegmentFraction,
  clamp,
  isInsideMainBuilding,
  prioritizeRotatedSpawns,
  resolveWalkableGroundY,
  shuffleFisherYates,
  spawnPointKey,
  type SwapHandWithSlotPayload,
  type Vec3,
} from "@purge/shared";

export interface GenerateLootOptions {
  rng?: () => number;
  previousMatchSpawns?: ReadonlyMap<string, string>;
  /** Cantidad de docentes/NPCs activos en la partida (escala sillas plásticas blancas `CHAIR`). */
  activeNpcCount?: number;
}

export interface InventoryPlayerLike {
  sessionId: string;
  /** No vacío en docentes/NPCs: prohíbe recoger o usar BACKPACK y MEDKIT. */
  npcModel?: string;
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

export function canPickupDistance(
  player: Pick<InventoryPlayerLike, "x" | "z"> & Partial<Pick<InventoryPlayerLike, "y">>,
  item: Pick<WorldItemLike, "x" | "z"> & Partial<Pick<WorldItemLike, "y">>,
  maxDistance = PICKUP_MAX_DISTANCE,
): boolean {
  if (typeof player.y === "number" && typeof item.y === "number" && Math.abs(player.y - item.y) > 1.65) {
    return false;
  }
  return distanceXZ(player.x, player.z, item.x, item.z) <= maxDistance;
}

/** Ajusta la caída antes de cualquier pared sin atravesar los límites del mapa. */
export function dropPosition(
  origin: Pick<Vec3, "x" | "z"> & Partial<Pick<Vec3, "y">>,
  dx: number,
  dz: number,
): Vec3 {
  const originY = typeof origin.y === "number" && Number.isFinite(origin.y) ? origin.y : 0;
  const rayY = originY + 0.5;
  const start = { x: origin.x, y: rayY, z: origin.z };
  const end = { x: origin.x + dx, y: rayY, z: origin.z + dz };
  const t = campusSegmentFraction(start, end, PLAYER_RADIUS / 2);
  const nextX = clamp(origin.x + dx * t, MAP_BOUNDS.min.x + PLAYER_RADIUS, MAP_BOUNDS.max.x - PLAYER_RADIUS);
  const nextZ = clamp(origin.z + dz * t, MAP_BOUNDS.min.z + PLAYER_RADIUS, MAP_BOUNDS.max.z - PLAYER_RADIUS);
  const groundY = resolveWalkableGroundY(nextX, originY + 0.4, nextZ);
  return {
    x: nextX,
    y: Number((groundY + LOOT_MIN_Y).toFixed(3)),
    z: nextZ,
  };
}

function interleaveBalanced(a: readonly Vec3[], b: readonly Vec3[]): Vec3[] {
  const result: Vec3[] = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (i < a.length) result.push(a[i]);
    if (i < b.length) result.push(b[i]);
  }
  return result;
}

/** Evita puntos fijos respecto a la partida anterior manteniendo intacto el conteo exacto por tipo de ítem. */
function avoidPreviousFixedItems(
  itemKeys: string[],
  points: readonly Vec3[],
  previousMatchSpawns?: ReadonlyMap<string, string>,
): void {
  if (!previousMatchSpawns || previousMatchSpawns.size === 0) return;
  const limit = Math.min(itemKeys.length, points.length);
  for (let i = 0; i < limit; i += 1) {
    const keyI = spawnPointKey(points[i]);
    if (previousMatchSpawns.get(keyI) !== itemKeys[i]) continue;
    for (let j = 0; j < limit; j += 1) {
      if (j === i || itemKeys[j] === itemKeys[i]) continue;
      const keyJ = spawnPointKey(points[j]);
      if (previousMatchSpawns.get(keyI) !== itemKeys[j] && previousMatchSpawns.get(keyJ) !== itemKeys[i]) {
        [itemKeys[i], itemKeys[j]] = [itemKeys[j], itemKeys[i]];
        break;
      }
    }
  }
}

function getSpawnZoneKey(p: Vec3): string {
  const building = CAMPUS_BUILDINGS.find(
    (b) => p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ,
  );
  if (building) return building.id;
  if (p.z < -8) return "EXTERIOR_N";
  if (p.z > 14) return "EXTERIOR_S";
  return p.x < 0 ? "EXTERIOR_W" : "EXTERIOR_E";
}

/**
 * Selecciona puntos distribuidos por round-robin entre edificios y zonas distintas,
 * priorizando primero TODOS los puntos no usados en la partida previa y excluyendo coordenadas ya reservadas.
 */
function selectSpreadPoints(
  pool: readonly Vec3[],
  count: number,
  previousKeys: ReadonlySet<string>,
  rng: () => number,
  excludeKeys?: ReadonlySet<string>,
): Vec3[] {
  const freshBuckets = new Map<string, Vec3[]>();
  const usedBuckets = new Map<string, Vec3[]>();
  const seen = new Set<string>(excludeKeys ?? []);
  for (const p of pool) {
    const key = spawnPointKey(p);
    if (seen.has(key)) continue;
    seen.add(key);
    const zone = getSpawnZoneKey(p);
    const target = previousKeys.has(key) ? usedBuckets : freshBuckets;
    const list = target.get(zone) ?? [];
    list.push(p);
    target.set(zone, list);
  }

  const picked: Vec3[] = [];
  const drainRoundRobin = (buckets: Map<string, Vec3[]>) => {
    const queues = shuffleFisherYates([...buckets.values()], rng).map((list) => shuffleFisherYates(list, rng));
    let cursor = 0;
    while (picked.length < count) {
      let progressed = false;
      for (let i = 0; i < queues.length && picked.length < count; i += 1) {
        const q = queues[(cursor + i) % queues.length];
        if (q.length > 0) {
          picked.push(q.shift()!);
          progressed = true;
        }
      }
      if (!progressed) break;
      cursor += 1;
    }
  };

  drainRoundRobin(freshBuckets);
  if (picked.length < count) drainRoundRobin(usedBuckets);
  return picked;
}

/**
 * Genera el loot inicial de la partida escalado por jugadores humanos y docentes:
 * - Mochilas: mínimo `Math.max(2, Math.ceil(humanPlayers / 2))` repartidas por edificios/zonas.
 * - Botiquines: entre 6 y 8 distribuidos en edificios y zonas distintas (nunca todos en el mismo punto).
 * - Sillas plásticas blancas (`CHAIR`): escaladas a `humanPlayers + activeNpcCount` (mín. funcional en práctica),
 *   repartidas en exteriores, corredores y zonas clave del campus.
 * - Resto de utensilios/armas: catálogo completo equilibrado entre interior y exterior, rotando respecto a `previousMatchSpawns`.
 */
export function generateWorldLoot(
  totalPlayers: number,
  options: (() => number) | GenerateLootOptions = Math.random,
): WorldItemLike[] {
  const rng = typeof options === "function" ? options : (options.rng ?? Math.random);
  const previousMatchSpawns = typeof options === "function" ? undefined : options.previousMatchSpawns;
  const activeNpcCount = typeof options === "function" ? 0 : (options.activeNpcCount ?? 0);
  const previousBackpackKeys = new Set<string>();
  const previousMedkitKeys = new Set<string>();
  const previousChairKeys = new Set<string>();
  const previousLootKeys = new Set<string>();
  if (previousMatchSpawns) {
    for (const [key, itemKey] of previousMatchSpawns.entries()) {
      if (itemKey === "BACKPACK") previousBackpackKeys.add(key);
      else if (itemKey === "MEDKIT") previousMedkitKeys.add(key);
      else if (itemKey === "CHAIR") previousChairKeys.add(key);
      else previousLootKeys.add(key);
    }
  }

  const items: WorldItemLike[] = [];
  const usedCoordKeys = new Set<string>();
  const findFreeOffsetPos = (point: Vec3, startAttempt: number): Vec3 => {
    const base: Vec3 = { x: point.x, y: Math.max(point.y, LOOT_MIN_Y), z: point.z };
    if (startAttempt === 0 && !usedCoordKeys.has(spawnPointKey(base))) {
      return base;
    }
    for (let step = Math.max(1, startAttempt); step <= 24; step += 1) {
      const angle = step * 2.399963229728653; // ángulo áureo para evitar solapamientos
      const radius = PLAYER_RADIUS * 2.2 * (1 + Math.floor(step / 6) * 0.65);
      const cand = dropPosition(point, Math.cos(angle) * radius, Math.sin(angle) * radius);
      if (!usedCoordKeys.has(spawnPointKey(cand))) return cand;
    }
    return dropPosition(point, PLAYER_RADIUS * 2 * (startAttempt + 1), 0);
  };

  const placeItem = (itemKey: string, point: Vec3, seq: number, repeat = 0) => {
    const pos = findFreeOffsetPos(point, repeat);
    usedCoordKeys.add(spawnPointKey(pos));
    items.push({
      id: `world_${itemKey}_${seq}`,
      itemKey,
      ...pos,
      isBackpack: itemKey === "BACKPACK",
    });
  };

  const population = Number.isFinite(totalPlayers) ? Math.max(0, Math.floor(totalPlayers)) : 0;

  // 1) Mochilas: Math.max(2, Math.ceil(humanPlayers / 2)) en edificios/zonas distintas (solo humanos).
  const backpackCount = getMatchBackpackCount(population);
  const backpackPool = backpackCount <= SPAWN_BACKPACK_POINTS.length
    ? SPAWN_BACKPACK_POINTS
    : [...SPAWN_BACKPACK_POINTS, ...SPAWN_LOOT_POINTS];
  const backpackPoints = selectSpreadPoints(backpackPool, backpackCount, previousBackpackKeys, rng);
  for (let i = 0; i < backpackCount; i += 1) {
    const p = backpackPoints[i % backpackPoints.length];
    const repeat = Math.floor(i / backpackPoints.length);
    placeItem("BACKPACK", p, i + 1, repeat);
  }

  // 2) Botiquines: entre 6 y 8 distribuidos en edificios y zonas distintas del campus (solo humanos).
  const medkitSpan = MEDKIT_SPAWN_MAX_COUNT - MEDKIT_SPAWN_MIN_COUNT + 1;
  const medkitCount = MEDKIT_SPAWN_MIN_COUNT + Math.min(medkitSpan - 1, Math.floor(rng() * medkitSpan));
  const medkitPoints = selectSpreadPoints(SPAWN_LOOT_POINTS, medkitCount, previousMedkitKeys, rng, usedCoordKeys);
  for (let i = 0; i < medkitCount; i += 1) {
    const p = medkitPoints[i % medkitPoints.length];
    const repeat = Math.floor(i / medkitPoints.length);
    placeItem("MEDKIT", p, i + 1, repeat);
  }

  // 3) Armas/utensilios + sillas plásticas blancas (`CHAIR`) escaladas a `humanPlayers + activeNpcCount`.
  //    Prioriza exteriores/corredores para sillas y evita puntos fijos respecto a la partida anterior.
  const chairCount = getMatchChairCount(population, activeNpcCount);
  const otherWeapons = shuffleFisherYates(
    ITEMS.filter((item) => item.id !== "BACKPACK" && item.id !== "MEDKIT" && item.id !== "CHAIR").map((item) => item.id),
    rng,
  );
  const otherWeaponCount = Math.max(otherWeapons.length, population * LOOT_PER_PLAYER);
  const assignedOtherWeapons = Array.from({ length: otherWeaponCount }, (_, i) => otherWeapons[i % otherWeapons.length]);

  const remainingLootPoints = SPAWN_LOOT_POINTS.filter((p) => !usedCoordKeys.has(spawnPointKey(p)));
  const weaponPool = remainingLootPoints.length > 0 ? remainingLootPoints : SPAWN_LOOT_POINTS;
  const exteriorPoints = weaponPool.filter((p) => !isInsideMainBuilding(p));
  const interiorPoints = weaponPool.filter((p) => isInsideMainBuilding(p));
  const allPreviousWeaponKeys = new Set<string>([...previousChairKeys, ...previousLootKeys]);

  // Ordenar exteriores (prioridad para sillas) intercalando interior para equilibrio global.
  const orderedWeaponPoints = interleaveBalanced(
    prioritizeRotatedSpawns(exteriorPoints, allPreviousWeaponKeys, rng),
    prioritizeRotatedSpawns(interiorPoints, allPreviousWeaponKeys, rng),
  );

  // Combina sillas (`CHAIR`) + resto de armas manteniendo el conteo exacto y evitando puntos fijos.
  const combinedWeapons: string[] = [
    ...Array.from({ length: chairCount }, () => "CHAIR"),
    ...assignedOtherWeapons,
  ];
  avoidPreviousFixedItems(combinedWeapons, orderedWeaponPoints, previousMatchSpawns);

  const seqByKey = new Map<string, number>();
  for (let i = 0; i < combinedWeapons.length; i += 1) {
    const key = combinedWeapons[i];
    const seq = (seqByKey.get(key) ?? 0) + 1;
    seqByKey.set(key, seq);
    const p = orderedWeaponPoints[i % orderedWeaponPoints.length];
    const repeat = Math.floor(i / orderedWeaponPoints.length);
    placeItem(key, p, seq, repeat);
  }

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
  if (player.npcModel && isNpcForbiddenItem(itemKey)) {
    return {
      ok: false,
      reason: itemKey === "BACKPACK"
        ? "Los docentes no pueden usar ni recoger mochilas."
        : "Los docentes no pueden recoger ni usar botiquines.",
    };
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
  if (player.npcModel) {
    return { ok: false, reason: "Los docentes no pueden usar mochilas." };
  }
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

  if (player.npcModel && (slotKind === "backpack_medkit" || isNpcForbiddenItem(hand) || isNpcForbiddenItem(player.pocketItemId))) {
    return { ok: false, reason: "Los docentes no pueden cargar ni usar mochilas o botiquines." };
  }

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
