import {
  ALL_ORIENTED_COLLIDERS, CAMPUS_COLLIDERS, MAP_BOUNDS, clamp, resolveCampusCollisions,
  resolveWalkableGroundY, type AABB, type Vec3,
} from "./map.js";
import type { PlayerInputPayload } from "../types/network.js";

/**
 * Constantes de movimiento autoritativo (Fase 1).
 * Compartidas para que el cliente pueda hacer predicción local con los mismos límites.
 */

/** Tick de simulación del servidor en ms (20 Hz). */
export const MOVEMENT_TICK_MS = 50;
/** Tick de simulación en segundos. */
export const MOVEMENT_TICK_S = MOVEMENT_TICK_MS / 1000;

/** Velocidad máxima caminando (m/s). */
export const WALK_SPEED_MPS = 3.2;
/** Velocidad máxima agachado (m/s). */
export const CROUCH_SPEED_MPS = 1.7;
/** Velocidad máxima corriendo (m/s). */
export const SPRINT_SPEED_MPS = 5.4;
/** Velocidad durante el desplazamiento corto de esquive (m/s). */
export const DODGE_SPEED_MPS = 7.4;
/** Ventana de evasión / duración del esquive (ms). */
export const DODGE_DURATION_MS = 350;
/** Cooldown autoritativo entre esquives (ms). */
export const DODGE_COOLDOWN_MS = 2_500;
/** Impulso de salto (m/s, velocidad vertical inicial). */
export const JUMP_VELOCITY_MPS = 5.2;
/** Gravedad (m/s^2). */
export const GRAVITY_MPS2 = 16;

/** Radio de colisión del jugador en planta (m). */
export const PLAYER_RADIUS = 0.35;
/** Altura visual del jugador (m), informativa. */
export const PLAYER_HEIGHT = 1.7;

/** Deadzone para entrada analógica/teclado normalizada. */
export const INPUT_DEADZONE = 0.05;

/** Límite máximo de desplazamiento por tick (anti-teletransporte). */
export const MAX_DISPLACEMENT_PER_TICK = SPRINT_SPEED_MPS * MOVEMENT_TICK_S * 1.5;

/** Normaliza y clampea un eje de entrada a [-1, 1] con deadzone. */
export function sanitizeAxis(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const clamped = clamp(value, -1, 1);
  return Math.abs(clamped) < INPUT_DEADZONE ? 0 : clamped;
}

/** Normaliza yaw a número finito. */
export function sanitizeYaw(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e6) return fallback;
  return Math.atan2(Math.sin(value), Math.cos(value));
}

export function sanitizeInput(input: Partial<PlayerInputPayload> | null | undefined): PlayerInputPayload {
  const crouch = input?.crouch === true;
  return {
    moveX: sanitizeAxis(input?.moveX),
    moveZ: sanitizeAxis(input?.moveZ),
    yaw: sanitizeYaw(input?.yaw, 0),
    sprint: !crouch && input?.sprint === true,
    crouch,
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

  const speed = input.crouch
    ? CROUCH_SPEED_MPS
    : input.sprint
      ? SPRINT_SPEED_MPS
      : WALK_SPEED_MPS;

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

/** Paso cinemático común para reproducir inputs sin inferir consecuencias de juego. */
export function projectMotion(
  player: Vec3 & { velocityY: number; grounded: boolean },
  input: PlayerInputPayload, colliders: readonly AABB[] = CAMPUS_COLLIDERS,
) {
  const yaw = input.yaw;
  const { dx, dz } = computeMovementDelta(input, yaw);
  const requestedX = player.x + dx;
  const requestedZ = player.z + dz;

  // Anti-teleport/exceso de velocidad (defensa en profundidad).
  const limited = clampDisplacement(player.x, player.z, requestedX, requestedZ);

  // Colisión contra muros (AABB + OBB) y muebles (394 OBBs) filtrados por piso.
  const resolved = resolveCampusCollisions(
    limited.x,
    player.y,
    limited.z,
    PLAYER_RADIUS,
    PLAYER_HEIGHT,
    colliders,
    colliders === CAMPUS_COLLIDERS ? ALL_ORIENTED_COLLIDERS : [],
  );

  // Clamp a límites del mapa.
  const bounded = clampToMapBounds(resolved.x, resolved.z);

  // Gravedad / salto / escaleras y niveles caminables (pisos 1/2/3, gradas, anfiteatro).
  const groundY = colliders === CAMPUS_COLLIDERS
    ? resolveWalkableGroundY(bounded.x, player.y, bounded.z)
    : 0;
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
    if (y <= groundY) {
      y = groundY;
      velocityY = 0;
      grounded = true;
    }
  } else if (y - groundY > 0.45) {
    // Al bajar de un desnivel/balcón, caer con gravedad.
    grounded = false;
    velocityY = -GRAVITY_MPS2 * MOVEMENT_TICK_S;
    y += velocityY * MOVEMENT_TICK_S;
    if (y <= groundY) {
      y = groundY;
      velocityY = 0;
      grounded = true;
    }
  } else {
    y = groundY;
  }

  let finalX = bounded.x;
  let finalZ = bounded.z;
  let collided = resolved.collided;
  if (Math.abs(y - player.y) > 0.05 && colliders === CAMPUS_COLLIDERS) {
    const resolvedAtNewY = resolveCampusCollisions(
      finalX,
      y,
      finalZ,
      PLAYER_RADIUS,
      PLAYER_HEIGHT,
      colliders,
      ALL_ORIENTED_COLLIDERS,
    );
    const clampedAtNewY = clampToMapBounds(resolvedAtNewY.x, resolvedAtNewY.z);
    finalX = clampedAtNewY.x;
    finalZ = clampedAtNewY.z;
    collided = collided || resolvedAtNewY.collided;
  }

  return {
    x: finalX, y, z: finalZ, rotY: yaw, velocityY, grounded,
    collided, rejectedTeleport: limited.rejectedTeleport,
  };
}
