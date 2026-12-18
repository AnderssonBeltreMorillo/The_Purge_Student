import {
  CAMPUS_COLLIDERS, projectMotion, sanitizeInput, getAudioZoneForPosition, isInsideInfirmary,
  type AABB, type PlayerInputPayload,
} from "@purge/shared";

export { clampDisplacement, clampToMapBounds, computeMovementDelta, sanitizeAxis, sanitizeInput, sanitizeYaw } from "@purge/shared";

/** Estado mutable de movimiento de un jugador (autoridad servidor). */
export interface MovablePlayerState {
  x: number;
  y: number;
  z: number;
  rotY: number;
  velocityY: number;
  grounded: boolean;
  zoneId: string;
  inInfirmary: boolean;
  lastProcessedSeq: number;
}

export interface MovementResult {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly velocityY: number;
  readonly grounded: boolean;
  readonly zoneId: string;
  readonly inInfirmary: boolean;
  readonly collided: boolean;
  readonly rejectedTeleport: boolean;
}

/**
 * Simula un tick de movimiento autoritativo.
 * - Valida/clampea input.
 * - Aplica velocidad máxima.
 * - Rechaza exceso de velocidad/teletransporte.
 * - Resuelve colisiones AABB (muros) y límites del mapa.
 * - Actualiza zona de audio y flag de enfermería.
 */
export function simulateMovementTick(
  player: MovablePlayerState,
  rawInput: Partial<PlayerInputPayload> | null | undefined,
  colliders: readonly AABB[] = CAMPUS_COLLIDERS,
): MovementResult {
  const input = sanitizeInput(rawInput);
  const motion = projectMotion(player, input, colliders);
  return {
    ...motion,
    zoneId: getAudioZoneForPosition(motion.x, motion.y, motion.z).id,
    inInfirmary: isInsideInfirmary(motion.x, motion.y, motion.z),
  };
}

/** Aplica el resultado de simulación al estado mutable del jugador. */
export function applyMovementResult(
  player: MovablePlayerState,
  result: MovementResult,
  seq: number,
): void {
  player.x = result.x;
  player.y = result.y;
  player.z = result.z;
  player.rotY = result.rotY;
  player.velocityY = result.velocityY;
  player.grounded = result.grounded;
  player.zoneId = result.zoneId;
  player.inInfirmary = result.inInfirmary;
  player.lastProcessedSeq = seq;
}
