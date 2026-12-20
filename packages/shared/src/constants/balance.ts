/**
 * Constantes de balance de The Purge Student ITLA.
 *
 * ÚNICA fuente de verdad del dominio. Ningún cálculo de daño, tiempos, puntos,
 * revivir o XP debe declararse fuera de `@purge/shared`.
 */

/** Salud base de un jugador al iniciar la partida. */
export const BASE_HEALTH = 100;

/** Purga Activa: 3 minutos. */
export const PURGE_ACTIVE_DURATION_MS = 180_000;

/** Pre-Purga: 1 minuto 30 segundos. */
export const PRE_PURGE_DURATION_MS = 90_000;

/** Pausa de Purgación: 1 minuto 30 segundos. */
export const PURGE_PAUSE_DURATION_MS = 90_000;

// Alias explícitos (Fase 4 spec)
export const PRE_PURGE_MS = PRE_PURGE_DURATION_MS;
export const PURGE_ACTIVE_MS = PURGE_ACTIVE_DURATION_MS;
export const PURGE_PAUSE_MS = PURGE_PAUSE_DURATION_MS;

/** Bandos rivales mínimos para iniciar (2 equipos, 2 individuales o 1 equipo vs 1 individual). */
export const MIN_STARTING_SIDES = 2;

/** Máximo de jugadores por equipo. */
export const TEAM_MAX_PLAYERS = 5;

/** Prefijo de nomenclatura de equipos: `Equipo #1`, `Equipo #2`, ... */
export const TEAM_NAME_PREFIX = "Equipo #";

/** Genera el nombre visible de un equipo respetando la nomenclatura fija. */
export function formatTeamName(teamNumber: number): string {
  return `${TEAM_NAME_PREFIX}${teamNumber}`;
}

/** Inmunidad tras la fusión de equipos durante la Purga Activa: 5 segundos. */
export const MERGE_IMMUNITY_MS = 5_000;

/* -------------------------------------------------------------------------- */
/* Inventario                                                                 */
/* -------------------------------------------------------------------------- */

/** Proporción de mochilas disponibles respecto al total de jugadores (40 %). */
export const BACKPACK_RATIO = 0.4;

/** Cantidad mínima de mochilas disponibles en partidas escaladas. */
export const BACKPACK_MIN_COUNT = 1;

/**
 * Mochilas base (regla histórica 40 %): `max(1, floor(totalPlayers * 0.40))`.
 */
export function getBackpackCount(totalPlayers: number): number {
  const safeTotal = Number.isFinite(totalPlayers) ? Math.max(0, Math.floor(totalPlayers)) : 0;
  return Math.max(BACKPACK_MIN_COUNT, Math.floor(safeTotal * BACKPACK_RATIO));
}

/** Cantidad mínima de mochilas al iniciar partida (Bloque 1): `max(2, ceil(humanPlayers / 2))`. */
export const MATCH_BACKPACK_MIN_COUNT = 2;

export function getMatchBackpackCount(humanPlayers: number): number {
  const safeHumans = Number.isFinite(humanPlayers) ? Math.max(0, Math.floor(humanPlayers)) : 0;
  return Math.max(MATCH_BACKPACK_MIN_COUNT, Math.ceil(safeHumans / 2));
}

/** Rango obligatorio de botiquines generados en el campus al iniciar partida (6 a 8). */
export const MEDKIT_SPAWN_MIN_COUNT = 6;
export const MEDKIT_SPAWN_MAX_COUNT = 8;

/** Cantidad mínima funcional de sillas plásticas blancas (`CHAIR`) en modo práctica. */
export const CHAIR_SPAWN_MIN_COUNT = 6;

/**
 * Calcula dinámicamente la cantidad de sillas plásticas blancas (`CHAIR`) a generar al inicio
 * de cada partida en función de `humanPlayers + activeNpcs`, garantizando el mínimo funcional.
 */
export function getMatchChairCount(humanPlayers: number, activeNpcs: number): number {
  const safeHumans = Number.isFinite(humanPlayers) ? Math.max(0, Math.floor(humanPlayers)) : 0;
  const safeNpcs = Number.isFinite(activeNpcs) ? Math.max(0, Math.floor(activeNpcs)) : 0;
  return Math.max(CHAIR_SPAWN_MIN_COUNT, safeHumans + safeNpcs);
}

/** Distancia máxima (m) para mostrar el cuadro de enfrentamiento `<Rival> vs Tú`. */
export const HEAD_TO_HEAD_RANGE_M = 18;

/** Cuenta regresiva automática en el bus (10 s) y espera máxima tras el primer Listo (25 s). */
export const BUS_AUTO_START_COUNTDOWN_MS = 10_000;
export const BUS_FIRST_READY_WAIT_MS = 25_000;

/** Ventana de reconexión temporal (en segundos) si un jugador pierde conexión en partida. */
export const PLAYER_RECONNECT_TIMEOUT_S = 30;

/** Slots de mano (sin mochila y con mochila). */
export const HAND_SLOTS = 1;

/** Slots de bolsillo (solo objetos pequeños) cuando no se tiene mochila. */
export const POCKET_SLOTS = 1;

/** Tamaño máximo permitido en el bolsillo. */
export const POCKET_MAX_SIZE = "SMALL" as const;

/** Utensilios adicionales al portar mochila. */
export const BACKPACK_UTENSIL_SLOTS = 3;

/** Botiquines que caben en una mochila. */
export const BACKPACK_BANDAGE_SLOTS = 5;

/* -------------------------------------------------------------------------- */
/* Curación                                                                   */
/* -------------------------------------------------------------------------- */

/** Curación de un botiquín. */
export const MEDKIT_HEAL = 50;

/** Tiempo de canalización/aplicación del botiquín (ms). */
export const MEDKIT_USE_MS = 3_000;

/** Distancia máxima para entregar botiquín a otro jugador (m). */
export const MEDKIT_GIVE_DISTANCE_M = 2.0;

/* -------------------------------------------------------------------------- */
/* Revivir                                                                    */
/* -------------------------------------------------------------------------- */

/** Costo en puntos del equipo para revivir a un compañero. */
export const REVIVE_POINTS_COST = 7;

/** Edificio donde se encuentra la enfermería de revivir. */
export const REVIVE_BUILDING_NUMBER = 2;

/** Nombre visible de la zona de revivir. */
export const REVIVE_LOCATION_NAME = "Enfermería del Edificio 2";

/* -------------------------------------------------------------------------- */
/* Puntos                                                                     */
/* -------------------------------------------------------------------------- */

/** Puntos de equipo por baja. */
export const POINTS_PER_TEAM_KILL = 3;

/** Kill individual que acumula el jugador que realiza la baja. */
export const POINTS_PER_INDIVIDUAL_KILL = 1;

/** Multiplicador de puntos cuando se juega en solitario. */
export const SOLO_POINTS_MULTIPLIER = 2;

/** Puntos de equipo por baja en solitario (+6). */
export const POINTS_PER_SOLO_KILL = POINTS_PER_TEAM_KILL * SOLO_POINTS_MULTIPLIER;

/* -------------------------------------------------------------------------- */
/* Loot                                                                       */
/* -------------------------------------------------------------------------- */

/** Los cuerpos no desaparecen nunca. */
export const CORPSES_PERSIST = true;

/** Los objetos en el suelo no desaparecen nunca. */
export const DROPPED_ITEMS_PERSIST = true;

/* -------------------------------------------------------------------------- */
/* Experiencia (XP)                                                           */
/* -------------------------------------------------------------------------- */

/** XP base por nivel (fórmula fija). */
export const XP_PER_LEVEL_BASE = 200;

/** Niveles tabulados en `XP_LEVEL_TABLE`. */
export const XP_MAX_TABULATED_LEVEL = 10;

/**
 * XP requerida para pasar de nivel N a N+1.
 * Fórmula fija: 200 * N.
 */
export function xpRequiredForLevel(level: number): number {
  if (!Number.isFinite(level) || level < 1) {
    return 0;
  }
  return XP_PER_LEVEL_BASE * Math.floor(level);
}

/** Tabla de XP requerida por nivel (niveles 1 a 10), derivada de `200 * N`. */
export const XP_LEVEL_TABLE: readonly number[] = Object.freeze(
  Array.from({ length: XP_MAX_TABULATED_LEVEL }, (_unused, index) => xpRequiredForLevel(index + 1)),
);

/** Progresión de nivel calculada desde XP total acumulada. */
export interface LevelProgression {
  readonly level: number;
  readonly totalXp: number;
  readonly xpIntoCurrentLevel: number;
  readonly xpForNextLevel: number;
}

/**
 * Calcula nivel/progreso desde XP total.
 * Fórmula fija: XP requerida para pasar de nivel N a N+1 = 200 * N.
 * Nivel mínimo = 1.
 */
export function computeLevelProgression(totalXp: number): LevelProgression {
  const safeTotal = Number.isFinite(totalXp) ? Math.max(0, Math.floor(totalXp)) : 0;
  let level = 1;
  let remaining = safeTotal;
  let needed = xpRequiredForLevel(level);
  while (remaining >= needed && needed > 0) {
    remaining -= needed;
    level += 1;
    needed = xpRequiredForLevel(level);
    if (level > 10_000) break;
  }
  return {
    level,
    totalXp: safeTotal,
    xpIntoCurrentLevel: remaining,
    xpForNextLevel: needed,
  };
}

/* -------------------------------------------------------------------------- */
/* Fase 4 - Equipos / Fusión / Puntos / XP                                    */
/* -------------------------------------------------------------------------- */

export const MAX_TEAM_SIZE = TEAM_MAX_PLAYERS;
export const TEAM_MERGE_TIMEOUT_MS = 10_000;
export const TEAM_MERGE_IMMUNITY_MS = MERGE_IMMUNITY_MS;

export const TEAM_KILL_POINTS = POINTS_PER_TEAM_KILL;
export const SOLO_KILL_POINTS = POINTS_PER_SOLO_KILL;
export const REVIVE_COST_POINTS = REVIVE_POINTS_COST;

export const XP_KILL = 50;
export const XP_UNIQUE_TOOL = 25;
export const XP_TEAM_FORMED = 30;
export const XP_REVIVE = 40;
export const XP_VICTORY = 100;

/** Altura del piso interior del autobús `itla_bus.glb` sobre Y=0 (m). */
export const BUS_INTERIOR_FLOOR_Y = 0.77;
export const BUS_DRIVE_DURATION_MS = 3_800;
/** Tiempo de apertura hidráulica de `Door_Front` al detenerse en `Bus_Stop_Plaza` (ms). */
export const BUS_DOOR_OPEN_DURATION_MS = 400;
/** Intervalo escalonado entre la bajada de cada pasajero humano del autobús (0.5 s). */
export const BUS_DISEMBARK_STEP_MS = 500;
/** Duración de caminata de cada jugador humano desde su asiento hasta `Bus_Stop_Plaza` (ms). */
export const BUS_DISEMBARK_WALK_MS = 1_800;
/** Margen final en la explanada tras bajar el último pasajero antes de entrar a Pre-Purga (ms). */
export const BUS_DISEMBARK_SETTLE_MARGIN_MS = 400;

export const BUS_TRANSIT_DURATION_MS =
  BUS_DRIVE_DURATION_MS +
  BUS_DOOR_OPEN_DURATION_MS +
  BUS_DISEMBARK_WALK_MS +
  BUS_DISEMBARK_SETTLE_MARGIN_MS;

/** Duración total autoritativa de `BUS_TRANSIT` (recorrido + apertura puerta + desembarque uno a uno + margen). */
export function getBusTransitDurationMs(humanCount: number): number {
  const safeHumans = Number.isFinite(humanCount) ? Math.max(1, Math.floor(humanCount)) : 1;
  return (
    BUS_DRIVE_DURATION_MS +
    BUS_DOOR_OPEN_DURATION_MS +
    (safeHumans - 1) * BUS_DISEMBARK_STEP_MS +
    BUS_DISEMBARK_WALK_MS +
    BUS_DISEMBARK_SETTLE_MARGIN_MS
  );
}

/** Distancia máxima (m) para interactuar y sentarse en un `SEAT_POINT` del campus. */
export const SEAT_INTERACT_MAX_DISTANCE_M = 2.2;
/** Diferencia vertical máxima (m) entre el piso del jugador y el piso base del asiento (evita cruzar pisos). */
export const SEAT_MAX_FLOOR_DIFF_M = 1.25;
/** Altura estándar del asiento respecto al piso donde apoyan los pies del avatar sentado (m). */
export const SEAT_CUSHION_HEIGHT_M = 0.46;
/** Altura de contrahuella por escalón de las gradas de la Cancha ITLA (m). */
export const SEAT_CANCHA_BLEACHER_HEIGHT_M = 0.44;
/** Altura de contrahuella por escalón de las gradas del Anfiteatro ITLA (m). */
export const SEAT_ANFI_BLEACHER_HEIGHT_M = 0.40;
/** Desfase vertical entre las butacas de E4_Auditorio_4 y sus gradas en `E4_Floor1` (m). */
export const SEAT_AUDITORIO4_HEIGHT_M = 0.69;

/** Altura máxima de escalón que puede subir un jugador en gradas y escaleras (m, >= 0.70 m). */
export const WALKABLE_MAX_STEP_UP_M = 0.92;
/** Altura sobre los pies desde donde se lanza el raycast vertical caminable en cliente (m). */
export const WALKABLE_RAY_ORIGIN_OFFSET_M = 1.8;
export const TEAM_MERGE_DISTANCE_M = 5;
export const ATTACK_CONE_MIN_DOT = 0.5;
export const LOOT_PER_PLAYER = 3;
export const LOOT_MIN_Y = 0.35;
export const ATTACK_ANIMATION_MS = 340;
export const PROJECTILE_FLIGHT_MS = 250;
export const PING_INTERVAL_MS = 5_000;
export const INPUT_TIMEOUT_MS = 250;
export const ACTION_WINDOW_MS = 1_000;
export const ACTION_BURST_LIMIT = 6;

/* -------------------------------------------------------------------------- */
/* Combate avanzado (Bloque 2: combo, estados heridos y habilidades exclusivas) */
/* -------------------------------------------------------------------------- */

/** Umbral de salud herida (<= 35% HP) para retroceso herido e impacto alterno. */
export const INJURED_HP_RATIO = 0.35;
/** Pasos del combo cuerpo a cuerpo (Melee_Attack -> Melee_Attack_2 -> Hook Punch -> Mma Kick). */
export const COMBO_STEPS = 4;
/** Ventana máxima (ms) para encadenar el siguiente golpe del combo antes de reiniciar a 0. */
export const COMBO_RESET_MS = 2_500;
/** Daño mínimo considerado impacto fuerte para alternar `Zombie Reaction Hit`. */
export const HEAVY_HIT_DAMAGE_THRESHOLD = 26;
/** Duración sincronizada de la animación de impacto recibido y recogida (ms). */
export const HIT_ANIMATION_MS = 420;
export const PICKUP_ANIMATION_MS = 600;

/* -------------------------------------------------------------------------- */
/* Habilidades exclusivas del propietario (`ADMIN_EMAILS` + skin exclusiva)   */
/* -------------------------------------------------------------------------- */

export const OWNER_MAGIC_ATTACK_DAMAGE = 22;
export const OWNER_MAGIC_ATTACK_RANGE_M = 2.6;
export const OWNER_MAGIC_ATTACK_COOLDOWN_MS = 780;

/** Onda expansiva exclusiva (`magic_area`): 15 HP, radio 5.0 m, empuje radial y cooldown 12 s. */
export const OWNER_AREA_ATTACK_DAMAGE = 15;
export const OWNER_AREA_ATTACK_RADIUS_M = 5.0;
export const OWNER_AREA_ATTACK_KNOCKBACK_M = 3.4;
export const OWNER_AREA_ATTACK_COOLDOWN_MS = 12_000;
export const OWNER_AREA_ATTACK_ANIM_MS = 950;
