import { BASE_HEALTH, MEDKIT_GIVE_DISTANCE_M, MEDKIT_HEAL, MEDKIT_USE_MS, BACKPACK_BANDAGE_SLOTS } from "@purge/shared";

export interface MedkitPlayerLike {
  sessionId: string;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  isAlive: boolean;
  healingUntil: number;
  healingStartX: number;
  healingStartZ: number;
  handItemId: string;
  pocketItemId: string;
  hasBackpack: boolean;
  backpackMedkits: number;
}

export interface ServiceResult {
  ok: boolean;
  reason?: string;
}

function distanceXZ(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

export function hasAnyMedkit(player: Pick<MedkitPlayerLike, "handItemId" | "pocketItemId" | "backpackMedkits">): boolean {
  return player.handItemId === "MEDKIT" || player.pocketItemId === "MEDKIT" || player.backpackMedkits > 0;
}

export function consumeOneMedkit(player: Pick<MedkitPlayerLike, "handItemId" | "pocketItemId" | "backpackMedkits">): boolean {
  if (player.handItemId === "MEDKIT") {
    player.handItemId = "";
    return true;
  }
  if (player.pocketItemId === "MEDKIT") {
    player.pocketItemId = "";
    return true;
  }
  if (player.backpackMedkits > 0) {
    player.backpackMedkits -= 1;
    return true;
  }
  return false;
}

export function canReceiveMedkit(player: Pick<MedkitPlayerLike, "handItemId" | "pocketItemId" | "hasBackpack" | "backpackMedkits">): boolean {
  // espacio en mano, bolsillo, o mochila (<5)
  if (player.handItemId === "") return true;
  if (player.pocketItemId === "") return true;
  if (player.hasBackpack && player.backpackMedkits < BACKPACK_BANDAGE_SLOTS) return true;
  return false;
}

export function giveMedkitToPlayer(receiver: Pick<MedkitPlayerLike, "handItemId" | "pocketItemId" | "hasBackpack" | "backpackMedkits">): boolean {
  if (receiver.handItemId === "") {
    receiver.handItemId = "MEDKIT";
    return true;
  }
  if (receiver.pocketItemId === "") {
    receiver.pocketItemId = "MEDKIT";
    return true;
  }
  if (receiver.hasBackpack && receiver.backpackMedkits < BACKPACK_BANDAGE_SLOTS) {
    receiver.backpackMedkits += 1;
    return true;
  }
  return false;
}

export function startMedkitUse(player: MedkitPlayerLike, now: number): ServiceResult {
  if (!player.isAlive) return { ok: false, reason: "No puedes curarte estando eliminado." };
  if (player.hp >= player.maxHp) return { ok: false, reason: "Tu vida ya está completa." };
  if (!hasAnyMedkit(player)) return { ok: false, reason: "No tienes botiquín." };
  if (player.healingUntil > now) return { ok: false, reason: "Ya estás usando un botiquín." };

  player.healingUntil = now + MEDKIT_USE_MS;
  player.healingStartX = player.x;
  player.healingStartZ = player.z;
  return { ok: true };
}

export function cancelMedkitUse(player: Pick<MedkitPlayerLike, "healingUntil">, reason?: string): ServiceResult {
  if (player.healingUntil <= 0) return { ok: false, reason: reason ?? "No estabas curándote." };
  player.healingUntil = 0;
  return { ok: true };
}

export function tickMedkitHealing(player: MedkitPlayerLike, now: number): ServiceResult & { completed?: boolean } {
  if (player.healingUntil <= 0) return { ok: true, completed: false };
  if (!player.isAlive) {
    player.healingUntil = 0;
    return { ok: true, completed: false };
  }

  // Cancelar si se movió
  const moved = distanceXZ(player.x, player.z, player.healingStartX, player.healingStartZ) > 0.15;
  if (moved) {
    player.healingUntil = 0;
    return { ok: false, reason: "Curación cancelada por movimiento.", completed: false };
  }

  if (now < player.healingUntil) {
    return { ok: true, completed: false };
  }

  // Completar
  if (!hasAnyMedkit(player)) {
    player.healingUntil = 0;
    return { ok: false, reason: "No tienes botiquín.", completed: false };
  }
  consumeOneMedkit(player);
  player.hp = Math.min(player.maxHp, player.hp + MEDKIT_HEAL);
  player.healingUntil = 0;
  return { ok: true, completed: true };
}

export function giveMedkit(params: { donor: MedkitPlayerLike; receiver: MedkitPlayerLike; now: number }): ServiceResult {
  const { donor, receiver } = params;
  if (!donor.isAlive) return { ok: false, reason: "No puedes entregar botiquín estando eliminado." };
  if (!receiver.isAlive) return { ok: false, reason: "El jugador objetivo está eliminado." };
  if (donor.sessionId === receiver.sessionId) return { ok: false, reason: "No puedes darte un botiquín a ti mismo." };
  if (!hasAnyMedkit(donor)) return { ok: false, reason: "No tienes botiquín para entregar." };
  const dist = distanceXZ(donor.x, donor.z, receiver.x, receiver.z);
  if (dist > MEDKIT_GIVE_DISTANCE_M) return { ok: false, reason: "Debes estar a 2.0 m o menos para entregar el botiquín." };
  if (!canReceiveMedkit(receiver)) return { ok: false, reason: "El jugador no tiene espacio para recibir el botiquín." };

  consumeOneMedkit(donor);
  giveMedkitToPlayer(receiver);
  return { ok: true };
}

export const MEDKIT_HEAL_AMOUNT = MEDKIT_HEAL;
export const MEDKIT_APPLY_MS = MEDKIT_USE_MS;
export const MEDKIT_GIVE_DISTANCE = MEDKIT_GIVE_DISTANCE_M;
export const MEDKIT_MAX_HP = BASE_HEALTH;
