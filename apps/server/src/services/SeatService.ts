import {
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  SEAT_INTERACT_MAX_DISTANCE_M,
  SEAT_MAX_FLOOR_DIFF_M,
  SEAT_POINTS_BY_ID,
  clampToMapBounds,
  findNearestSeatPoint,
  getSeatFloorY,
  resolveCampusCollisions,
  resolveWalkableGroundY,
  type AnimState,
  type SeatPoint,
} from "@purge/shared";

export interface SeatPlayerLike {
  sessionId: string;
  npcModel?: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  velocityY: number;
  grounded: boolean;
  isAlive: boolean;
  healingUntil: number;
  crouch: boolean;
  dodge: boolean;
  seatedSeatId: string;
  animState: AnimState;
}

export interface SeatToggleResult {
  readonly ok: boolean;
  readonly action?: "SIT" | "STAND";
  readonly seat?: SeatPoint;
  readonly code?: string;
  readonly reason?: string;
}

/**
 * Libera el asiento ocupado por un jugador (si estaba sentado) y opcionalmente lo coloca
 * un paso al frente del asiento sobre espacio transitable libre de colisiones.
 */
export function standUpFromSeat(
  player: SeatPlayerLike,
  occupiedSeats: Map<string, string>,
  options: { readonly nudgeForward?: boolean } = {},
): boolean {
  const prevSeatId = player.seatedSeatId;
  if (!prevSeatId) return false;

  if (occupiedSeats.get(prevSeatId) === player.sessionId) {
    occupiedSeats.delete(prevSeatId);
  }
  player.seatedSeatId = "";
  if (player.animState === "seated") {
    player.animState = "idle";
  }

  if (options.nudgeForward) {
    const seat = SEAT_POINTS_BY_ID[prevSeatId];
    const yaw = seat ? seat.facingYaw : player.rotY;
    // Dirección frontal del avatar en Three.js (yaw=0 mira hacia -Z): (-sin, -cos).
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const baseY = seat ? getSeatFloorY(seat) : player.y;
    const isBleacher = Boolean(seat && seat.zone.endsWith("_Gradas"));
    const stepForward = isBleacher ? 0.55 : 0.68;
    const desiredX = player.x + fx * stepForward;
    const desiredZ = player.z + fz * stepForward;
    const resolved = resolveCampusCollisions(desiredX, baseY, desiredZ, PLAYER_RADIUS, PLAYER_HEIGHT);
    const bounded = clampToMapBounds(resolved.x, resolved.z);
    player.x = bounded.x;
    player.y = isBleacher ? resolveWalkableGroundY(bounded.x, baseY + 0.15, bounded.z) : baseY;
    player.z = bounded.z;
    player.velocityY = 0;
    player.grounded = true;
  }

  return true;
}

/** Limpia cualquier asiento registrado a nombre de `sessionId` (útil al desconectarse). */
export function releaseSeatForSession(sessionId: string, occupiedSeats: Map<string, string>): boolean {
  let released = false;
  for (const [seatId, owner] of occupiedSeats.entries()) {
    if (owner === sessionId) {
      occupiedSeats.delete(seatId);
      released = true;
    }
  }
  return released;
}

/**
 * Alterna sentarse / levantarse en uno de los 674 `SEAT_POINTS` del campus.
 * Valida que el jugador esté vivo, sin curarse, cerca del asiento (<= 2.2 m),
 * en el mismo piso y que el asiento no esté ocupado por otro jugador.
 */
export function toggleSeat(params: {
  readonly player: SeatPlayerLike;
  readonly occupiedSeats: Map<string, string>;
  readonly requestedSeatId?: string;
}): SeatToggleResult {
  const { player, occupiedSeats, requestedSeatId } = params;
  if (player.npcModel) {
    return { ok: false, code: "SEAT_FORBIDDEN", reason: "Solo los estudiantes pueden sentarse en el campus." };
  }
  if (!player.isAlive) {
    return { ok: false, code: "SEAT_DEAD", reason: "No puedes sentarte estando eliminado." };
  }
  if (player.healingUntil > 0) {
    return { ok: false, code: "SEAT_HEALING", reason: "Cancela la curación antes de sentarte." };
  }

  const trimmedId = typeof requestedSeatId === "string" ? requestedSeatId.trim() : "";

  // Si ya está sentado y pide alternar (sin otro asiento o con el mismo), levantarse.
  if (player.seatedSeatId && (!trimmedId || trimmedId === player.seatedSeatId)) {
    standUpFromSeat(player, occupiedSeats, { nudgeForward: true });
    return { ok: true, action: "STAND" };
  }

  let seat: SeatPoint | undefined;
  if (trimmedId) {
    seat = SEAT_POINTS_BY_ID[trimmedId];
    if (!seat) {
      return { ok: false, code: "SEAT_NOT_FOUND", reason: "Asiento no encontrado." };
    }
  } else {
    const occupiedSet = new Set<string>();
    for (const [sid, owner] of occupiedSeats.entries()) {
      if (owner !== player.sessionId) occupiedSet.add(sid);
    }
    const nearest = findNearestSeatPoint(player.x, player.y, player.z, occupiedSet, SEAT_INTERACT_MAX_DISTANCE_M);
    seat = nearest?.seat;
    if (!seat) {
      return { ok: false, code: "SEAT_TOO_FAR", reason: "Acércate a un asiento libre para sentarte." };
    }
  }

  const seatFloorY = getSeatFloorY(seat);
  const distXZ = Math.hypot(seat.x - player.x, seat.z - player.z);
  const diffY = Math.abs(player.y - seatFloorY);
  if (distXZ > SEAT_INTERACT_MAX_DISTANCE_M || diffY > SEAT_MAX_FLOOR_DIFF_M) {
    return { ok: false, code: "SEAT_TOO_FAR", reason: `Acércate a ${SEAT_INTERACT_MAX_DISTANCE_M} m o menos del asiento.` };
  }

  const owner = occupiedSeats.get(seat.id);
  if (owner && owner !== player.sessionId) {
    return { ok: false, code: "SEAT_OCCUPIED", reason: "Ese asiento ya está ocupado." };
  }

  // Si estaba en otro asiento, liberarlo antes de ocupar el nuevo.
  if (player.seatedSeatId && occupiedSeats.get(player.seatedSeatId) === player.sessionId) {
    occupiedSeats.delete(player.seatedSeatId);
  }

  occupiedSeats.set(seat.id, player.sessionId);
  player.seatedSeatId = seat.id;
  player.x = seat.x;
  player.y = seatFloorY;
  player.z = seat.z;
  player.rotY = seat.facingYaw;
  player.velocityY = 0;
  player.grounded = true;
  player.crouch = false;
  player.dodge = false;
  player.animState = "seated";

  return { ok: true, action: "SIT", seat };
}
