import {
  CAMPUS_COLLIDERS,
  GRAVITY_MPS2,
  INPUT_DEADZONE,
  JUMP_VELOCITY_MPS,
  MAP_BOUNDS,
  MAX_DISPLACEMENT_PER_TICK,
  MOVEMENT_TICK_S,
  PLAYER_RADIUS,
  SPRINT_SPEED_MPS,
  WALK_SPEED_MPS,
  clamp,
  getAudioZoneForPosition,
  isInsideInfirmary,
  resolveCircleAABBCollision,
  type AABB,
} from "@purge/shared";
import type { PlayerInputPayload } from "@purge/shared";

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

/** Normaliza y clampea un eje de entrada a [-1, 1] con deadzone. */
export function sanitizeAxis(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const clamped = clamp(value, -1, 1);
  return Math.abs(clamped) < INPUT_DEADZONE ? 0 : clamped;
}

/** Normaliza yaw a número finito. */
export function sanitizeYaw(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return value;
}

export function sanitizeInput(input: Partial<PlayerInputPayload> | null | undefined): PlayerInputPayload {
  return {
    moveX: sanitizeAxis(input?.moveX),
    moveZ: sanitizeAxis(input?.moveZ),
    yaw: sanitizeYaw(input?.yaw, 0),
    sprint: input?.sprint === true,
    jump: input?.jump === true,
    seq: typeof input?.seq === "number" && Number.isFinite(input.seq) ? Math.floor(input.seq) : 0,
  };
}

/**
 * Limita la velocidad solicitada y calcula el desplazamiento de un tick.
 * moveZ > 0 = avanzar, moveX > 0 = strafe derecha (en espacio local de cámara).
 */
export function computeMovementDelta(
  input: PlayerInputPayload,
  yaw: number,
): { dx: number; dz: number; speed: number } {
  let mx = sanitizeAxis(input.moveX);
  let mz = sanitizeAxis(input.moveZ);

  // Limita magnitud a 1 (evita diagonal más rápida).
  const mag = Math.hypot(mx, mz);
  if (mag > 1) {
    mx /= mag;
    mz /= mag;
  }

  const speed = input.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;

  // Espacio local -> mundo usando yaw (yaw=0 mira hacia -Z).
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  // forward local (0,0,-1) rotado por yaw: (-sin, -cos)
  // right local (1,0,0) rotado por yaw: (cos, -sin)
  const worldX = mx * cos + mz * -sin;
  const worldZ = mx * -sin + mz * -cos;

  return {
    dx: worldX * speed * MOVEMENT_TICK_S,
    dz: worldZ * speed * MOVEMENT_TICK_S,
    speed,
  };
}

/** Aplica clamp a los límites del mapa. */
export function clampToMapBounds(x: number, z: number, bounds: AABB = MAP_BOUNDS): { x: number; z: number } {
  const minX = bounds.min.x + PLAYER_RADIUS;
  const maxX = bounds.max.x - PLAYER_RADIUS;
  const minZ = bounds.min.z + PLAYER_RADIUS;
  const maxZ = bounds.max.z - PLAYER_RADIUS;
  return {
    x: clamp(x, minX, maxX),
    z: clamp(z, minZ, maxZ),
  };
}

/**
 * Rechaza teletransporte/exceso de velocidad: si el delta solicitado excede el máximo
 * por tick, se recorta al máximo permitido.
 */
export function clampDisplacement(
  currentX: number,
  currentZ: number,
  targetX: number,
  targetZ: number,
  maxDisplacement: number = MAX_DISPLACEMENT_PER_TICK,
): { x: number; z: number; rejectedTeleport: boolean } {
  const dx = targetX - currentX;
  const dz = targetZ - currentZ;
  const dist = Math.hypot(dx, dz);
  if (dist <= maxDisplacement) {
    return { x: targetX, z: targetZ, rejectedTeleport: false };
  }
  if (dist === 0) {
    return { x: currentX, z: currentZ, rejectedTeleport: false };
  }
  const scale = maxDisplacement / dist;
  return {
    x: currentX + dx * scale,
    z: currentZ + dz * scale,
    rejectedTeleport: true,
  };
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
  const yaw = sanitizeYaw(input.yaw, player.rotY);

  const { dx, dz } = computeMovementDelta(input, yaw);
  const requestedX = player.x + dx;
  const requestedZ = player.z + dz;

  // Anti-teleport/exceso de velocidad (defensa en profundidad).
  const limited = clampDisplacement(player.x, player.z, requestedX, requestedZ);

  // Colisión contra muros.
  const resolved = resolveCircleAABBCollision(limited.x, limited.z, PLAYER_RADIUS, colliders);

  // Clamp a límites del mapa.
  const bounded = clampToMapBounds(resolved.x, resolved.z);

  // Gravedad / salto simple.
  let velocityY = player.velocityY;
  let y = player.y;
  let grounded = player.grounded;

  if (grounded && input.jump) {
    velocityY = JUMP_VELOCITY_MPS;
    grounded = false;
  }

  if (!grounded || velocityY !== 0) {
    velocityY -= GRAVITY_MPS2 * MOVEMENT_TICK_S;
    y += velocityY * MOVEMENT_TICK_S;
    if (y <= 0) {
      y = 0;
      velocityY = 0;
      grounded = true;
    }
  } else {
    y = 0;
  }

  const zone = getAudioZoneForPosition(bounded.x, y, bounded.z);

  return {
    x: bounded.x,
    y,
    z: bounded.z,
    rotY: yaw,
    velocityY,
    grounded,
    zoneId: zone.id,
    inInfirmary: isInsideInfirmary(bounded.x, y, bounded.z),
    collided: resolved.collided,
    rejectedTeleport: limited.rejectedTeleport,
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
