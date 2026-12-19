import { BUS_FIRST_READY_WAIT_MS, BUS_SEAT_ASSIGNMENT_ORDER, MIN_STARTING_SIDES } from "@purge/shared";

/** Datos mínimos de jugador que necesita el lobby del bus. */
export interface LobbyPlayerLike {
  readonly sessionId: string;
  /** "" o undefined significa jugador individual (sin equipo). */
  readonly teamId: string;
}

export interface SeatAssignment {
  readonly sessionId: string;
  readonly seatId: string;
}

export interface QuorumResult {
  readonly ok: boolean;
  readonly sides: number;
  readonly teams: number;
  readonly individuals: number;
  readonly reason?: string;
}

export interface BusStartEvaluation extends QuorumResult {
  /** True si la partida suma estadísticas/ranking/headToHead (>=2 humanos en bandos rivales). */
  readonly ranked: boolean;
  readonly mode: "PRACTICE" | "RANKED" | "BLOCKED";
}

function normalizeTeamId(teamId: string | undefined): string {
  return typeof teamId === "string" ? teamId.trim() : "";
}

/**
 * Cuenta los bandos rivales.
 * - Cada equipo (teamId no vacío) cuenta como 1 bando.
 * - Cada jugador sin equipo cuenta como 1 bando individual.
 */
export function countRivalSides(players: readonly LobbyPlayerLike[]): QuorumResult {
  const teams = new Set<string>();
  let individuals = 0;

  for (const p of players) {
    const teamId = normalizeTeamId(p.teamId);
    if (teamId) {
      teams.add(teamId);
    } else {
      individuals += 1;
    }
  }

  const sides = teams.size + individuals;
  const ok = sides >= MIN_STARTING_SIDES;
  return {
    ok,
    sides,
    teams: teams.size,
    individuals,
    ...(ok ? {} : { reason: `Se requieren al menos ${MIN_STARTING_SIDES} bandos rivales para iniciar.` }),
  };
}

/** Valida que se puede pasar de LOBBY_BUS a BUS_TRANSIT. */
export function canStartMatch(players: readonly LobbyPlayerLike[]): QuorumResult {
  if (players.length < MIN_STARTING_SIDES) {
    return {
      ok: false,
      sides: 0,
      teams: 0,
      individuals: 0,
      reason: `Se requieren al menos ${MIN_STARTING_SIDES} jugadores conectados.`,
    };
  }

  const quorum = countRivalSides(players);
  if (!quorum.ok) {
    return quorum;
  }

  return quorum;
}

/**
 * Conserva los pares de cada equipo. Los sobrantes usan pasillo (número impar);
 * solo se ocupan las ventanas sueltas cuando se agotan los asientos impares.
 */
export function assignBusSeats(players: readonly LobbyPlayerLike[]): SeatAssignment[] {
  const groups = new Map<string, LobbyPlayerLike[]>();
  for (const player of players) {
    const team = normalizeTeamId(player.teamId);
    const key = team ? `team:${team}` : `solo:${player.sessionId}`;
    const group = groups.get(key) ?? [];
    group.push(player);
    groups.set(key, group);
  }

  const assignments: SeatAssignment[] = [];
  const windows: string[] = [];
  let next = 0;
  const seats = BUS_SEAT_ASSIGNMENT_ORDER;
  const assign = (player: LobbyPlayerLike, seatId: string | undefined) => {
    if (seatId) assignments.push({ sessionId: player.sessionId, seatId });
  };

  // Los grupos grandes primero, de modo que ningún individual fragmente un par.
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length);
  const pairCount = ordered.reduce((count, group) => count + Math.floor(group.length / 2), 0);
  let spareAisles = seats.length / 2 - pairCount;
  for (const group of ordered) {
    let i = 0;
    while (i + 1 < group.length) {
      assign(group[i++], seats[next++]);
      assign(group[i++], seats[next++]);
    }
    if (i === group.length) continue;
    if (spareAisles > 0) {
      assign(group[i], seats[next++]);
      windows.push(seats[next++]);
      spareAisles -= 1;
    } else {
      assign(group[i], windows.shift());
    }
  }
  return assignments;
}

/**
 * Aplica una asignación a un mapa mutable (sessionId -> entidad con seatId).
 * Utilidad para la sala (mantiene el servicio puro).
 */
export function applySeatAssignments<T extends { seatId: string }>(
  playersById: { get(key: string): T | undefined },
  assignments: readonly SeatAssignment[],
): void {
  for (const a of assignments) {
    const p = playersById.get(a.sessionId);
    if (p) {
      p.seatId = a.seatId;
    }
  }
}

/** Devuelve true si todos los jugadores conectados están listos. */
export function areAllReady(players: readonly { isReady: boolean }[]): boolean {
  return players.length > 0 && players.every((p) => p.isReady);
}

/**
 * Evalúa si el bus puede iniciar partida:
 * - 1 solo jugador humano: permitido en modo Práctica (`ranked: false`) contra los NPCs del campus.
 * - >= 2 jugadores humanos en >= 2 bandos rivales: partida competitiva (`ranked: true`).
 * - >= 2 jugadores humanos todos en el mismo equipo: bloqueado hasta haber al menos 2 bandos rivales.
 */
export function evaluateBusStart(players: readonly LobbyPlayerLike[]): BusStartEvaluation {
  if (players.length === 0) {
    return {
      ok: false,
      ranked: false,
      mode: "BLOCKED",
      sides: 0,
      teams: 0,
      individuals: 0,
      reason: "Se requiere al menos 1 jugador conectado.",
    };
  }
  if (players.length === 1) {
    return {
      ok: true,
      ranked: false,
      mode: "PRACTICE",
      sides: 1,
      teams: normalizeTeamId(players[0].teamId) ? 1 : 0,
      individuals: normalizeTeamId(players[0].teamId) ? 0 : 1,
    };
  }
  const quorum = canStartMatch(players);
  return {
    ...quorum,
    ranked: quorum.ok,
    mode: quorum.ok ? "RANKED" : "BLOCKED",
  };
}

/**
 * Determina si debe activarse la cuenta regresiva automática de 10 s en el bus:
 * requiere al menos 2 bandos rivales y (> 50 % listos O 25 s desde que el primero marcó Listo).
 */
export function shouldTriggerBusAutoCountdown(params: {
  readonly humans: readonly (LobbyPlayerLike & { readonly isReady: boolean })[];
  readonly firstReadyAt: number;
  readonly now: number;
}): boolean {
  const { humans, firstReadyAt, now } = params;
  if (humans.length < MIN_STARTING_SIDES) return false;
  if (!canStartMatch(humans).ok) return false;
  const readyCount = humans.filter((p) => p.isReady).length;
  if (readyCount === 0) return false;
  if (readyCount * 2 > humans.length) return true;
  return firstReadyAt > 0 && now - firstReadyAt >= BUS_FIRST_READY_WAIT_MS;
}
