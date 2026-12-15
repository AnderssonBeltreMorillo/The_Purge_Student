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
/** Velocidad máxima corriendo (m/s). */
export const SPRINT_SPEED_MPS = 5.4;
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
