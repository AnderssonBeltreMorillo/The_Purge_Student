import {
  BACKPACK_BANDAGE_SLOTS,
  MEDKIT_GIVE_DISTANCE_M,
  MEDKIT_HEAL,
  MEDKIT_USE_MS,
  campusSegmentFraction,
  type GamePhase,
} from "@purge/shared";
import { distanceXZ } from "./InventoryService.js";

export interface MedkitPlayerLike {
  sessionId: string;
  /** No vacío en docentes/NPCs: prohíbe recoger, cargar o usar botiquines. */
  npcModel?: string;
  teamId: string;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  isAlive: boolean;
  healingUntil: number;
  healingStartX: number;
  healingStartY?: number;
  healingStartZ: number;
  grounded?: boolean;
  handItemId: string;
  pocketItemId: string;
  hasBackpack: boolean;
  backpackMedkits: number;
}

export interface ServiceResult {
  ok: boolean;
  reason?: string;
}

export function canUseMedicalActions(phase: GamePhase): boolean {
  return phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE";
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

export function giveMedkitToPlayer(
  receiver: Pick<MedkitPlayerLike, "npcModel" | "handItemId" | "pocketItemId" | "hasBackpack" | "backpackMedkits">,
): boolean {
  if (receiver.npcModel) return false;
  if (receiver.handItemId === "") {
    receiver.handItemId = "MEDKIT";
    return true;
  }
  if (!receiver.hasBackpack && receiver.pocketItemId === "") {
    receiver.pocketItemId = "MEDKIT";
    return true;
  }
  if (receiver.hasBackpack && receiver.backpackMedkits < BACKPACK_BANDAGE_SLOTS) {
    receiver.backpackMedkits += 1;
    return true;
  }
  return false;
}

export function startMedkitUse(player: MedkitPlayerLike, now: number, phase: GamePhase): ServiceResult {
  if (player.npcModel) return { ok: false, reason: "Los docentes no pueden usar botiquines." };
  if (!canUseMedicalActions(phase)) return { ok: false, reason: "Solo puedes curarte durante la Purga o la Pausa." };
  if (!player.isAlive) return { ok: false, reason: "No puedes curarte estando eliminado." };
  if (player.grounded === false) return { ok: false, reason: "Debes estar en el suelo para curarte." };
  if (player.hp >= player.maxHp) return { ok: false, reason: "Tu vida ya está completa." };
  if (!hasAnyMedkit(player)) return { ok: false, reason: "No tienes botiquín." };
  if (player.healingUntil > 0) return { ok: false, reason: "Ya estás usando un botiquín." };

  player.healingUntil = now + MEDKIT_USE_MS;
  player.healingStartX = player.x;
  player.healingStartY = player.y;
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
  if (player.npcModel) {
    player.healingUntil = 0;
    return { ok: false, reason: "Los docentes no pueden usar botiquines.", completed: false };
  }
  if (!player.isAlive) {
    player.healingUntil = 0;
    return { ok: true, completed: false };
  }

  // Cancelar si se movió (tolerancia de 5 cm para evitar cancelaciones por redondeo/colisión residual).
  const startY = player.healingStartY ?? player.y;
  const moved =
    player.grounded === false ||
    Math.abs(player.y - startY) > 0.05 ||
    distanceXZ(player.x, player.z, player.healingStartX, player.healingStartZ) > 0.05;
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

export function giveMedkit(params: { donor: MedkitPlayerLike; receiver: MedkitPlayerLike; now: number; phase: GamePhase }): ServiceResult {
  const { donor, receiver } = params;
  if (donor.npcModel || receiver.npcModel) {
    return { ok: false, reason: "Los botiquines son exclusivos de jugadores humanos." };
  }
  if (!canUseMedicalActions(params.phase)) return { ok: false, reason: "No se puede entregar en esta fase." };
  if (donor.healingUntil > 0) return { ok: false, reason: "Cancela la curación para entregar el botiquín." };
  if (!donor.teamId || donor.teamId !== receiver.teamId) return { ok: false, reason: "Solo puedes entregar a un compañero de equipo." };
  if (!donor.isAlive) return { ok: false, reason: "No puedes entregar botiquín estando eliminado." };
  if (!receiver.isAlive) return { ok: false, reason: "El jugador objetivo está eliminado." };
  if (donor.sessionId === receiver.sessionId) return { ok: false, reason: "No puedes darte un botiquín a ti mismo." };
  if (!hasAnyMedkit(donor)) return { ok: false, reason: "No tienes botiquín para entregar." };
  const dist = Math.hypot(donor.x - receiver.x, donor.y - receiver.y, donor.z - receiver.z);
  if (dist > MEDKIT_GIVE_DISTANCE_M || campusSegmentFraction(donor, receiver) < 1) {
    return { ok: false, reason: `Acércate a ${MEDKIT_GIVE_DISTANCE_M} m o menos, sin obstáculos.` };
  }
  if (!giveMedkitToPlayer(receiver)) return { ok: false, reason: "El jugador no tiene espacio para recibir el botiquín." };

  consumeOneMedkit(donor);
  return { ok: true };
}
