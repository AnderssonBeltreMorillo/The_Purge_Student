import {
  BASE_HEALTH,
  getItemDefinition,
  type ItemDefinition,
  type ItemId,
} from "@purge/shared";

export interface CombatPlayerLike {
  sessionId: string;
  displayName: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  hp: number;
  maxHp: number;
  isAlive: boolean;
  lastAttackAt: number;
  healingUntil: number;
  kills: number;
  deaths: number;
  uniqueToolsUsed: string[];
  handItemId: string;
  pocketItemId: string;
  hasBackpack: boolean;
  backpackWeapons: string[];
  backpackMedkits: number;
  outfitId: string;
  bodyType: string;
  hairstyleId: string;
  skinColor: string;
  beardId: string;
  teamId?: string;
  immunityUntil?: number;
  pointsEarned?: number;
}

export interface DroppedWorldItem {
  id: string;
  itemKey: string;
  x: number;
  y: number;
  z: number;
  isBackpack: boolean;
}

export interface CorpseData {
  id: string;
  playerSessionId: string;
  displayName: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  outfitId: string;
  bodyType: string;
  hairstyleId: string;
  skinColor: string;
  beardId: string;
}

export interface AttackResult {
  ok: boolean;
  reason?: string;
  damage?: number;
  killed?: boolean;
  droppedItems?: DroppedWorldItem[];
  corpse?: CorpseData;
  thrownStoneWorldItem?: DroppedWorldItem;
  pointsAwardedPerMember?: number;
  soloPointsAwarded?: number;
}

function distanceXZ(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

export function getWeaponFromHand(handItemId: string): ItemDefinition | null {
  if (!handItemId) return null;
  try {
    const def = getItemDefinition(handItemId as ItemId);
    if (def.kind !== "WEAPON") return null;
    return def;
  } catch {
    return null;
  }
}

export function canAttackNow(player: Pick<CombatPlayerLike, "lastAttackAt">, now: number, cooldownMs: number): boolean {
  return now - player.lastAttackAt >= cooldownMs;
}

export function isValidAttackDistance(distance: number, rangeMeters: number): boolean {
  return distance <= rangeMeters;
}

export function performAttack(params: {
  phase: string;
  attacker: CombatPlayerLike;
  target: CombatPlayerLike;
  now: number;
  throwStone?: boolean;
  nextDroppedItemId: (suffix: string) => string;
}): AttackResult {
  const { phase, attacker, target, now, throwStone = false, nextDroppedItemId } = params;

  if (phase !== "PURGE_ACTIVE") {
    return { ok: false, reason: "Solo puedes atacar durante la Purga Activa." };
  }
  if (!attacker.isAlive) return { ok: false, reason: "No puedes atacar estando eliminado." };
  if (!target.isAlive) return { ok: false, reason: "El objetivo ya está eliminado." };
  if (attacker.sessionId === target.sessionId) return { ok: false, reason: "No puedes atacarte." };

  // Fase 4: fuego amigo / inmunidad
  if (attacker.teamId && attacker.teamId !== "" && attacker.teamId === target.teamId) {
    return { ok: false, reason: "No puedes atacar a un compañero de equipo." };
  }
  if ((attacker.immunityUntil ?? 0) > now || (target.immunityUntil ?? 0) > now) {
    // Bloquea si alguno está en inmunidad (ventana de fusión)
    if ((attacker.immunityUntil ?? 0) > now && (target.immunityUntil ?? 0) > now) {
      return { ok: false, reason: "Ambos jugadores tienen inmunidad de fusión." };
    }
    // si atacante tiene inmunidad, igual bloqueamos para evitar abuso
    if ((attacker.immunityUntil ?? 0) > now) {
      return { ok: false, reason: "Tienes inmunidad temporal tras la fusión." };
    }
    if ((target.immunityUntil ?? 0) > now) {
      return { ok: false, reason: "El objetivo tiene inmunidad temporal." };
    }
  }

  const weapon = getWeaponFromHand(attacker.handItemId);
  if (!weapon) {
    return { ok: false, reason: "Necesitas un utensilio/arma en la mano para atacar (no botiquín)." };
  }

  const isStoneThrow = throwStone === true && weapon.id === "STONE";
  if (throwStone === true && weapon.id !== "STONE") {
    return { ok: false, reason: "Solo la Piedra se puede lanzar." };
  }

  const range = isStoneThrow ? (weapon.throwRangeMeters ?? 8.0) : weapon.rangeMeters;
  const cooldownMs = Math.round(weapon.useDurationSeconds * 1000);
  if (!canAttackNow(attacker, now, cooldownMs)) {
    return { ok: false, reason: "Ataque en cooldown." };
  }

  const dist = distanceXZ(attacker.x, attacker.z, target.x, target.z);
  if (!isValidAttackDistance(dist, range)) {
    // Si es lanzamiento de piedra fuera de rango, igual se considera intento inválido (no se consume).
    return { ok: false, reason: `Fuera de alcance (${dist.toFixed(2)}m > ${range.toFixed(1)}m).` };
  }

  // Aplicar cooldown / registrar uso
  attacker.lastAttackAt = now;
  if (!attacker.uniqueToolsUsed.includes(weapon.id)) {
    attacker.uniqueToolsUsed.push(weapon.id);
  }

  // Daño
  target.hp = Math.max(0, target.hp - weapon.damage);
  // Recibir daño interrumpe curación
  if (target.healingUntil > 0) {
    target.healingUntil = 0;
  }

  const result: AttackResult = { ok: true, damage: weapon.damage, killed: false, droppedItems: [] };

  // Lanzamiento de piedra: sale de la mano y cae en el punto de impacto (junto al objetivo)
  if (isStoneThrow) {
    attacker.handItemId = "";
    result.thrownStoneWorldItem = {
      id: nextDroppedItemId("stone_throw"),
      itemKey: "STONE",
      x: target.x,
      y: 0.2,
      z: target.z,
      isBackpack: false,
    };
  }

  if (target.hp <= 0) {
    killPlayer(target, attacker, nextDroppedItemId, result);
    // Puntos Fase 4 (room aplica a equipo/miembros; solo se aplica aquí directo)
    if (attacker.teamId && attacker.teamId !== "") {
      result.pointsAwardedPerMember = 3;
    } else {
      result.soloPointsAwarded = 6;
      attacker.pointsEarned = (attacker.pointsEarned ?? 0) + 6;
    }
  }

  return result;
}

export function killPlayer(
  victim: CombatPlayerLike,
  attacker: CombatPlayerLike | null,
  nextDroppedItemId: (suffix: string) => string,
  out: AttackResult,
): void {
  if (!victim.isAlive) return;
  victim.isAlive = false;
  victim.hp = 0;
  victim.deaths += 1;
  victim.healingUntil = 0;
  if (attacker && attacker.sessionId !== victim.sessionId) {
    attacker.kills += 1;
  }

  const dropped: DroppedWorldItem[] = out.droppedItems ?? [];
  const baseX = victim.x;
  const baseZ = victim.z;
  let n = 0;
  const pushDrop = (itemKey: string, isBackpack: boolean) => {
    const angle = (n / 6) * Math.PI * 2;
    const radius = 0.45 + (n % 3) * 0.18;
    dropped.push({
      id: nextDroppedItemId(`death_${victim.sessionId.slice(0, 4)}_${n}`),
      itemKey,
      x: baseX + Math.cos(angle) * radius,
      y: 0.2,
      z: baseZ + Math.sin(angle) * radius,
      isBackpack,
    });
    n += 1;
  };

  // Soltar TODO: mano, bolsillo, mochila, armas mochila, botiquines mochila
  if (victim.handItemId) pushDrop(victim.handItemId, victim.handItemId === "BACKPACK");
  if (victim.pocketItemId) pushDrop(victim.pocketItemId, false);

  if (victim.hasBackpack) {
    // la mochila en sí
    pushDrop("BACKPACK", true);
    for (const weaponId of victim.backpackWeapons) {
      if (weaponId) pushDrop(weaponId, false);
    }
    for (let i = 0; i < victim.backpackMedkits; i += 1) {
      pushDrop("MEDKIT", false);
    }
  }

  // Limpiar inventario del eliminado
  victim.handItemId = "";
  victim.pocketItemId = "";
  victim.hasBackpack = false;
  victim.backpackWeapons = [];
  victim.backpackMedkits = 0;

  out.droppedItems = dropped;
  out.corpse = {
    id: `corpse_${victim.sessionId}_${Date.now()}`,
    playerSessionId: victim.sessionId,
    displayName: victim.displayName,
    x: victim.x,
    y: victim.y,
    z: victim.z,
    rotY: victim.rotY,
    outfitId: victim.outfitId,
    bodyType: victim.bodyType,
    hairstyleId: victim.hairstyleId,
    skinColor: victim.skinColor,
    beardId: victim.beardId,
  };
  out.killed = true;
}

export function resetPlayerForRespawn(player: CombatPlayerLike): void {
  player.hp = BASE_HEALTH;
  player.maxHp = BASE_HEALTH;
  player.isAlive = true;
  player.healingUntil = 0;
}
