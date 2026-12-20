import type { Vec3 } from "../constants/map.js";
/**
 * Contratos de red compartidos entre `apps/server` y `apps/client`.
 * Ningún nombre de mensaje puede declararse fuera de este archivo.
 */

/** Nombre de la sala autoritativa de Colyseus. */
export const ROOM_NAME = "purge_room";

/** Fases del flujo de partida. */
export const GAME_PHASES = [
  "LOBBY_BUS",
  "BUS_TRANSIT",
  "PRE_PURGE",
  "PURGE_ACTIVE",
  "PURGE_PAUSE",
  "MATCH_END",
] as const;

export type GamePhase = (typeof GAME_PHASES)[number];

/** Fase con la que inicia toda sala. */
export const INITIAL_GAME_PHASE: GamePhase = "LOBBY_BUS";

/** Type guard para validar fases recibidas por red. */
export function isGamePhase(value: unknown): value is GamePhase {
  return typeof value === "string" && (GAME_PHASES as readonly string[]).includes(value);
}

/** Mensajes enviados por el cliente al servidor (intenciones/inputs). */
export const CLIENT_MESSAGES = {
  // Fase 1 - Lobby / flujo
  PING: "ping",
  SELECT_SEAT: "select_seat",
  TOGGLE_READY: "toggle_ready",
  START_MATCH_REQUEST: "start_match_request",
  // Fase 1 - Movimiento autoritativo
  PLAYER_INPUT: "player_input",
  // (opcional) notificación local/cliente de zona; el servidor también la calcula
  AUDIO_ZONE_CHANGE: "audio_zone_change",

  // Fase 2 - Personaje / Inventario
  UPDATE_CHARACTER_APPEARANCE: "update_character_appearance",
  PICKUP_ITEM: "pickup_item",
  EQUIP_BACKPACK_FROM_HAND: "equip_backpack_from_hand",
  SWAP_HAND_WITH_SLOT: "swap_hand_with_slot",
  DROP_ACTIVE_ITEM: "drop_active_item",

  // Fase 3 - Combate / Botiquines
  ATTACK_INTENT: "attack_intent",
  DODGE_INTENT: "dodge_intent",
  MAGIC_AREA_ATTACK: "magic_area",
  USE_MEDKIT_START: "use_medkit_start",
  USE_MEDKIT_CANCEL: "use_medkit_cancel",
  GIVE_MEDKIT: "give_medkit",
  DEBUG_START_PURGE: "debug_start_purge",

  // Fase 4 - Equipos / Match
  TEAM_MERGE_REQUEST: "team_merge_request",
  TEAM_MERGE_VOTE: "team_merge_vote",
  TEAM_LEAVE: "team_leave",
  REVIVE_TEAMMATE_REQUEST: "revive_teammate_request",
  DEBUG_SKIP_PHASE: "debug_skip_phase",
  RESET_MATCH_REQUEST: "reset_match_request",

  // Fase 5B - Asientos interactuables del campus
  SEAT_TOGGLE: "seat_toggle",

  // Compatibilidad / fases posteriores
  MOVE_INPUT: "move_input",
  ATTACK: "attack",
  USE_ITEM: "use_item",
  DROP_ITEM: "drop_item",
  SELECT_TEAM: "select_team",
  READY: "ready",
  REVIVE_REQUEST: "revive_request",
} as const;

export type ClientMessageType = (typeof CLIENT_MESSAGES)[keyof typeof CLIENT_MESSAGES];

/** Códigos de cierre WebSocket autoritativos (evitan reconexión automática en expulsión/ban/mantenimiento). */
export const ROOM_CLOSE_CODES = {
  KICKED: 4001,
  BANNED: 4002,
  MAINTENANCE: 4003,
} as const;

export type RoomCloseCode = (typeof ROOM_CLOSE_CODES)[keyof typeof ROOM_CLOSE_CODES];

export type MergeProposalKind = "MERGE" | "NPC_RECRUIT";

/** Mensajes enviados por el servidor al cliente (estado autoritativo/eventos). */
export const SERVER_MESSAGES = {
  PHASE_CHANGED: "phase_changed",
  PLAYERS_COUNT: "players_count",
  PLAYER_JOINED: "player_joined",
  PLAYER_LEFT: "player_left",
  SEAT_ASSIGNED: "seat_assigned",
  READY_STATE: "ready_state",
  PONG: "pong",
  COMBAT_FEEDBACK: "combat_feedback",
  KILL_FEED: "kill_feed",
  PROJECTILE: "projectile",
  ADMIN_ANNOUNCEMENT: "admin_announcement",
  HEAD_TO_HEAD_SYNC: "head_to_head_sync",
  NOTIFICATION: "notification",
  ERROR: "error",
} as const;

export type ServerMessageType = (typeof SERVER_MESSAGES)[keyof typeof SERVER_MESSAGES];

/** Payload de cambio de fase. `endsAt` es epoch ms o `null` si la fase no expira. */
export interface PhaseChangePayload {
  readonly phase: GamePhase;
  readonly endsAt: number | null;
}

/** Payload con la cantidad de jugadores conectados. */
export interface PlayersCountPayload {
  readonly playersCount: number;
}

/** Payload de error de aplicación enviado por el servidor. */
export interface ServerErrorPayload {
  readonly code: string;
  readonly message: string;
}

/* -------------------------------------------------------------------------- */
/* Fase 1 - Lobby / Bus / Movimiento                                          */
/* -------------------------------------------------------------------------- */

export interface SelectSeatPayload {
  readonly seatId: string;
}

/** Payload para sentarse o levantarse en uno de los 674 `SEAT_POINTS` del campus. */
export interface SeatTogglePayload {
  readonly seatId?: string;
}

export interface ToggleReadyPayload {
  readonly ready: boolean;
}

export interface AttackIntentPayload {
  readonly targetSessionId?: string;
  /** Nombre histórico compatible: lanzar Piedra o Libro en mano. */
  readonly throwStone?: boolean;
}

export interface GiveMedkitPayload {
  readonly targetSessionId: string;
}

/** Entrada de movimiento enviada por el cliente (intención, no posición final). */
export interface PlayerInputPayload {
  /** Movimiento local en ejes X/Z (-1..1). X = strafe, Z = adelante/atrás. */
  readonly moveX: number;
  readonly moveZ: number;
  /** Yaw de la cámara/personaje en radianes. */
  readonly yaw: number;
  /** Sprint solicitado. */
  readonly sprint: boolean;
  /** Agachado solicitado (C o Ctrl). */
  readonly crouch?: boolean;
  /** Salto solicitado (solo si está en el suelo). */
  readonly jump: boolean;
  /** Número de secuencia del cliente para reconciliación local. */
  readonly seq: number;
}

export interface AudioZoneChangePayload {
  readonly zoneId: string;
}

/** Resumen de un jugador para UI de lobby. */
export interface LobbyPlayerSummary {
  readonly sessionId: string;
  readonly displayName: string;
  readonly teamId: string;
  readonly seatId: string;
  readonly isReady: boolean;
}

export interface TeamMergeRequestPayload { readonly targetSessionId: string; }
export interface TeamMergeVotePayload { readonly proposalId: string; readonly accept: boolean; }
export interface ReviveTeammateRequestPayload { readonly targetSessionId: string; }

export interface PlayerMatchResult {
  readonly sessionId: string;
  readonly displayName: string;
  readonly teamId: string;
  readonly teamName: string;
  readonly kills: number;
  readonly deaths: number;
  readonly pointsEarned: number;
  readonly uniqueToolsUsed: number;
  readonly revivesDone: number;
  readonly xpGained: number;
  readonly isWinner: boolean;
  readonly isAlive: boolean;
}

export interface MatchSummary {
  readonly winnerType: "" | "SOLO" | "TEAM";
  readonly winnerId: string;
  readonly winnerName: string;
  readonly players: readonly PlayerMatchResult[];
}

export type AnimState =
  | "idle"
  | "walk"
  | "walk_back"
  | "walk_back_injured"
  | "run"
  | "crouch_idle"
  | "crouch_walk"
  | "dodge"
  | "attack"
  | "hit"
  | "pickup"
  | "heal"
  | "seated"
  | "dead"
  | "victory";

export type AttackStyle = "melee" | "magic_unarmed" | "telekinesis" | "magic_area";

export interface PongPayload {
  readonly sentAt: number;
  readonly serverAt: number;
}

export interface CombatFeedbackPayload {
  readonly kind: "hit" | "damage" | "heal" | "miss" | "pickup";
  readonly amount: number;
  readonly message: string;
  readonly at: number;
}

export interface KillFeedPayload {
  readonly kind: "kill" | "revive";
  readonly actor: string;
  readonly target: string;
  readonly itemId: string;
  readonly at: number;
}

export interface ProjectilePayload {
  readonly worldItemId: string;
  readonly itemId: string;
  readonly from: Vec3;
  readonly to: Vec3;
}

export interface AdminAnnouncementPayload {
  readonly message: string;
  readonly from?: string;
  readonly at: number;
}
