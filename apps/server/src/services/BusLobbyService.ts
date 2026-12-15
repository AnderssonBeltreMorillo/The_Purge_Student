import { BUS_SEAT_ASSIGNMENT_ORDER, MIN_STARTING_SIDES } from "@purge/shared";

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
 * Asigna asientos del bus.
 *
 * Reglas:
 * - Filas 2+2 con pasillo central (usa `BUS_SEAT_ASSIGNMENT_ORDER`).
 * - Integrantes de un mismo equipo quedan contiguos (emparejados en asientos adyacentes).
 * - Jugadores individuales o el integrante impar de un equipo (1,3,5...) ocupan un asiento
 *   "impar/solo" (aisle) sin sentar a un rival a su lado.
 *
 * La función es pura y determinística.
 */
export function assignBusSeats(players: readonly LobbyPlayerLike[]): SeatAssignment[] {
  const assignments: SeatAssignment[] = [];
  const used = new Set<string>();

  // Pares contiguos según orden real: [slot0,slot1] por cada lado/fila.
  const pairPool: Array<[string, string]> = [];
  for (let i = 0; i < BUS_SEAT_ASSIGNMENT_ORDER.length; i += 2) {
    const a = BUS_SEAT_ASSIGNMENT_ORDER[i];
    const b = BUS_SEAT_ASSIGNMENT_ORDER[i + 1];
    if (a && b) pairPool.push([a, b]);
    else if (a) pairPool.push([a, a]); // no debería ocurrir (20 es par)
  }

  // Singles disponibles (asientos sueltos que no deben emparejar rivales).
  const singlePool: string[] = [];

  const takePair = (): [string, string] | undefined => {
    while (pairPool.length > 0) {
      const pair = pairPool.shift();
      if (!pair) return undefined;
      const [a, b] = pair;
      if (!used.has(a) && !used.has(b)) return [a, b];
      // si uno quedó usado, rescata el libre como single
      if (!used.has(a)) singlePool.push(a);
      if (!used.has(b)) singlePool.push(b);
    }
    return undefined;
  };

  const takeSingle = (blockNeighborForRival = false): string | undefined => {
    while (singlePool.length > 0) {
      const s = singlePool.shift();
      if (s && !used.has(s)) {
        used.add(s);
        return s;
      }
    }
    // fallback: romper un par y usar solo el primer asiento
    const pair = takePair();
    if (pair) {
      const [a, b] = pair;
      used.add(a);
      if (!used.has(b)) {
        if (blockNeighborForRival) {
          // Reserva el asiento contiguo para que ningún rival quede al lado.
          used.add(b);
        } else {
          singlePool.push(b);
        }
      }
      return a;
    }
    return undefined;
  };

  const takeContiguousPair = (): [string, string] | undefined => {
    const pair = takePair();
    if (!pair) return undefined;
    const [a, b] = pair;
    used.add(a);
    used.add(b);
    return [a, b];
  };

  // Agrupa jugadores por equipo (orden estable por teamId, luego orden de llegada).
  const teams = new Map<string, LobbyPlayerLike[]>();
  const individuals: LobbyPlayerLike[] = [];
  for (const p of players) {
    const teamId = normalizeTeamId(p.teamId);
    if (teamId) {
      const list = teams.get(teamId) ?? [];
      list.push({ ...p, teamId });
      teams.set(teamId, list);
    } else {
      individuals.push(p);
    }
  }

  const sortedTeams = [...teams.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  // Equipos: pares contiguos; el sobrante impar va a asiento solo.
  for (const [, members] of sortedTeams) {
    let i = 0;
    while (i + 1 < members.length) {
      const pair = takeContiguousPair();
      if (pair) {
        assignments.push({ sessionId: members[i].sessionId, seatId: pair[0] });
        assignments.push({ sessionId: members[i + 1].sessionId, seatId: pair[1] });
      } else {
        const s1 = takeSingle();
        const s2 = takeSingle();
        if (s1) assignments.push({ sessionId: members[i].sessionId, seatId: s1 });
        if (s2) assignments.push({ sessionId: members[i + 1].sessionId, seatId: s2 });
      }
      i += 2;
    }
    if (i < members.length) {
      // Miembro impar: asiento solo. El adyacente se bloquea para no sentar un rival al lado.
      const pair = takePair();
      if (pair) {
        const [oddSeat, spareSeat] = pair;
        used.add(oddSeat);
        used.add(spareSeat);
        assignments.push({ sessionId: members[i].sessionId, seatId: oddSeat });
      } else {
        const s = takeSingle(true);
        if (s) assignments.push({ sessionId: members[i].sessionId, seatId: s });
      }
    }
  }

  // Individuales: siempre en asientos singles, bloqueando el adyacente para no sentar rivales juntos.
  for (const p of individuals) {
    const s = takeSingle(true);
    if (s) assignments.push({ sessionId: p.sessionId, seatId: s });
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
