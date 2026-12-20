import {
  FREE_NPC_TEAM_ID,
  FREE_NPC_TEAM_NAME,
  MAX_TEAM_SIZE,
  MIN_FREE_NPCS,
  TEAM_MERGE_IMMUNITY_MS,
  TEAM_MERGE_TIMEOUT_MS,
  TEAM_MERGE_DISTANCE_M,
  campusSegmentFraction,
  formatTeamName,
  isFreeNpcTeamId,
  isNpcRecruited,
  type GamePhase,
  type MergeProposalKind,
  type NpcModel,
  type Vec3,
} from "@purge/shared";

export interface TeamPlayerLike {
  sessionId: string;
  npcModel?: NpcModel | "";
  teamId: string;
  isAlive: boolean;
  immunityUntil: number;
  teamsFormedCount: number;
}

export interface TeamLike {
  id: string;
  teamNumber: number;
  name: string;
  points: number;
  memberSessionIds: string[];
}

export interface MergeProposalLike {
  id: string;
  kind?: MergeProposalKind;
  targetSessionId?: string;
  requesterSessionId: string;
  pendingVoterIds: string[];
  acceptedIds: string[];
  rejectedIds: string[];
  expiresAt: number;
}

export interface NpcRecruitVoteStatus {
  readonly status: "APPROVED" | "REJECTED" | "PENDING";
  readonly humanAccepted: number;
  readonly humanRejected: number;
  readonly humanPending: number;
  readonly totalHumans: number;
  readonly required: number;
}

export interface TeamServiceResult<T = undefined> { ok: boolean; reason?: string; value?: T }

const RECRUITMENT_CLOSED = "Solo se puede reclutar NPC durante la Pre-Purga o la Pausa.";
const MIN_FREE_NPCS_REASON = `Deben quedar al menos ${MIN_FREE_NPCS} NPCs libres en el campus.`;

function isNpcRecruitmentPhase(phase?: GamePhase): boolean {
  return phase === "PRE_PURGE" || phase === "PURGE_PAUSE";
}

function removeMemberFromFreeNpcPool(teams: Map<string, TeamLike>, sessionId: string): void {
  const freeTeam = teams.get(FREE_NPC_TEAM_ID);
  if (!freeTeam) return;
  freeTeam.memberSessionIds = freeTeam.memberSessionIds.filter((id) => id !== sessionId);
  if (freeTeam.memberSessionIds.length === 0) {
    teams.delete(FREE_NPC_TEAM_ID);
  }
}

export function isNpcRecruitProposal(
  proposal: Pick<MergeProposalLike, "kind" | "targetSessionId">,
  players: Pick<Map<string, Pick<TeamPlayerLike, "npcModel">>, "get">,
): boolean {
  if (proposal.kind === "NPC_RECRUIT") return true;
  if (proposal.kind === "MERGE") return false;
  return Boolean(proposal.targetSessionId && players.get(proposal.targetSessionId)?.npcModel);
}

/**
 * Calcula el resultado de votación para reclutar un NPC en equipo:
 * - Equipo de 1 humano: aprobado al instante (1/1).
 * - Equipo de 2 humanos: requiere ambos (2/2).
 * - Equipo de 3+ humanos: mayoría simple (`floor(total/2) + 1`, ej. 2/3 o 3/4).
 */
export function getNpcRecruitVoteStatus(
  proposal: Pick<MergeProposalLike, "acceptedIds" | "rejectedIds" | "pendingVoterIds">,
  players: Pick<Map<string, Pick<TeamPlayerLike, "npcModel">>, "get">,
): NpcRecruitVoteStatus {
  const isHuman = (id: string) => {
    const p = players.get(id);
    return Boolean(p && !p.npcModel);
  };
  const humanAccepted = new Set(proposal.acceptedIds.filter(isHuman)).size;
  const humanRejected = new Set(proposal.rejectedIds.filter(isHuman)).size;
  const humanPending = new Set(proposal.pendingVoterIds.filter(isHuman)).size;
  const totalHumans = humanAccepted + humanRejected + humanPending;
  const required = Math.floor(totalHumans / 2) + 1;
  const status: NpcRecruitVoteStatus["status"] =
    totalHumans > 0 && humanAccepted >= required
      ? "APPROVED"
      : humanAccepted + humanPending < required
        ? "REJECTED"
        : "PENDING";
  return { status, humanAccepted, humanRejected, humanPending, totalHumans, required };
}

export function countFreeAliveNpcs(players: Iterable<Pick<TeamPlayerLike, "isAlive" | "npcModel" | "teamId">>): number {
  let count = 0;
  for (const p of players) {
    if (p.isAlive && p.npcModel && !isNpcRecruited(p.teamId)) count += 1;
  }
  return count;
}

/** Agrupa automáticamente a todos los NPCs vivos sin equipo humano en un solo equipo compartido al iniciar la Purga. */
export function groupFreeNpcsIntoTeam(
  teams: Map<string, TeamLike>,
  players: Map<string, TeamPlayerLike>,
): string[] {
  const ids: string[] = [];
  for (const p of players.values()) {
    if (p.isAlive && p.npcModel && !isNpcRecruited(p.teamId)) {
      ids.push(p.sessionId);
    }
  }
  if (ids.length === 0) {
    teams.delete(FREE_NPC_TEAM_ID);
    return [];
  }
  const existing = teams.get(FREE_NPC_TEAM_ID);
  teams.set(FREE_NPC_TEAM_ID, {
    id: FREE_NPC_TEAM_ID,
    teamNumber: 0,
    name: FREE_NPC_TEAM_NAME,
    points: existing?.points ?? 0,
    memberSessionIds: ids,
  });
  for (const id of ids) {
    const p = players.get(id);
    if (p) p.teamId = FREE_NPC_TEAM_ID;
  }
  return ids;
}

/** Sirve tanto para el esquema de sala como para las propuestas de dominio. */
export function proposalHasNpc(
  proposal: { acceptedIds: Iterable<string>; pendingVoterIds: Iterable<string> },
  players: Pick<Map<string, Pick<TeamPlayerLike, "npcModel">>, "get">,
): boolean {
  return [...proposal.acceptedIds, ...proposal.pendingVoterIds].some((id) => players.get(id)?.npcModel);
}

export function getPlayerTeam(teams: Map<string, TeamLike>, player: Pick<TeamPlayerLike, "teamId">): TeamLike | null {
  if (!player.teamId) return null;
  return teams.get(player.teamId) ?? null;
}

export function getSideMemberIds(teams: Map<string, TeamLike>, player: TeamPlayerLike): string[] {
  const team = getPlayerTeam(teams, player);
  if (!team) return [player.sessionId];
  return team.memberSessionIds.length > 0 ? [...team.memberSessionIds] : [player.sessionId];
}

export function nextTeamNumber(teams: Map<string, TeamLike>, min = 0): number {
  let max = min;
  for (const t of teams.values()) max = Math.max(max, t.teamNumber);
  return max + 1;
}

export function createTeam(teams: Map<string, TeamLike>, memberIds: string[], forcedNumber?: number): TeamLike {
  const n = forcedNumber ?? nextTeamNumber(teams);
  const id = `team_${n}`;
  const team: TeamLike = { id, teamNumber: n, name: formatTeamName(n), points: 0, memberSessionIds: [...memberIds] };
  teams.set(id, team);
  return team;
}

/** Sin integrantes humanos, los NPC vuelven a ser solitarios, salvo el equipo unificado de NPCs libres. */
function dissolveOrphanTeam(teams: Map<string, TeamLike>, players: Map<string, TeamPlayerLike>, team: TeamLike): void {
  if (isFreeNpcTeamId(team.id)) return;
  const members = team.memberSessionIds.map((id) => players.get(id));
  if (members.some((p) => p && !p.npcModel)) return;
  for (const p of members) {
    if (p?.teamId === team.id) p.teamId = "";
  }
  teams.delete(team.id);
}

/** Una negativa se aplica en el acto; la fusión decidirá el destino del resto del bando. */
function detachPlayer(teams: Map<string, TeamLike>, players: Map<string, TeamPlayerLike>, sessionId: string): void {
  const player = players.get(sessionId);
  if (!player) return;
  const team = teams.get(player.teamId);
  player.teamId = "";
  if (!team) return;
  team.memberSessionIds = team.memberSessionIds.filter((id) => id !== sessionId);
  dissolveOrphanTeam(teams, players, team);
}

export function hasActiveProposalForPlayer(proposals: Map<string, MergeProposalLike>, sessionId: string): boolean {
  for (const p of proposals.values()) {
    if (p.requesterSessionId === sessionId) return true;
    if (p.pendingVoterIds.includes(sessionId) || p.acceptedIds.includes(sessionId) || p.rejectedIds.includes(sessionId)) return true;
  }
  return false;
}

/** Conservar una escuadra de un humano solo mientras se decide su fusión. */
export function pruneIncompleteTeams(
  teams: Map<string, TeamLike>,
  players: Map<string, TeamPlayerLike>,
  proposals: Map<string, MergeProposalLike>,
): void {
  for (const team of teams.values()) {
    if (isFreeNpcTeamId(team.id)) continue;
    dissolveOrphanTeam(teams, players, team);
    if (team.memberSessionIds.length !== 1 || !teams.has(team.id)) continue;
    const sole = team.memberSessionIds[0];
    if (!hasActiveProposalForPlayer(proposals, sole)) detachPlayer(teams, players, sole);
  }
}

/** Cancela solicitudes huérfanas y devuelve las que quedaron sin votos pendientes. */
export function disconnectFromTeams(params: {
  teams: Map<string, TeamLike>;
  players: Map<string, TeamPlayerLike>;
  proposals: Map<string, MergeProposalLike>;
  sessionId: string;
}): string[] {
  const { teams, players, proposals, sessionId } = params;
  const ready: string[] = [];
  for (const [id, proposal] of proposals) {
    if (proposal.requesterSessionId === sessionId) {
      proposals.delete(id);
      continue;
    }
    const other = (member: string) => member !== sessionId;
    proposal.pendingVoterIds = proposal.pendingVoterIds.filter(other);
    proposal.acceptedIds = proposal.acceptedIds.filter(other);
    proposal.rejectedIds = proposal.rejectedIds.filter(other);
    if (!proposal.pendingVoterIds.length) ready.push(id);
  }
  for (const team of teams.values()) {
    team.memberSessionIds = team.memberSessionIds.filter((member) => member !== sessionId);
  }
  players.delete(sessionId);
  pruneIncompleteTeams(teams, players, proposals);
  return ready;
}

/** Permite a un estudiante humano salir de su equipo en LOBBY_BUS (evita soft-lock en 1 bando). */
export function leaveTeamInLobby(params: {
  teams: Map<string, TeamLike>;
  players: Map<string, TeamPlayerLike>;
  proposals: Map<string, MergeProposalLike>;
  sessionId: string;
  phase: GamePhase;
}): TeamServiceResult<{ readyProposalIds: string[]; previousTeamId: string }> {
  const { teams, players, proposals, sessionId, phase } = params;
  if (phase !== "LOBBY_BUS") {
    return { ok: false, reason: "Solo puedes salir del equipo durante el lobby del autobús." };
  }
  const player = players.get(sessionId);
  if (!player || player.npcModel) {
    return { ok: false, reason: "Jugador no encontrado." };
  }
  if (!player.teamId) {
    return { ok: false, reason: "No perteneces a ningún equipo." };
  }
  const previousTeamId = player.teamId;
  const readyProposalIds: string[] = [];
  for (const [id, proposal] of proposals) {
    if (proposal.requesterSessionId === sessionId) {
      proposals.delete(id);
      continue;
    }
    const other = (member: string) => member !== sessionId;
    proposal.pendingVoterIds = proposal.pendingVoterIds.filter(other);
    proposal.acceptedIds = proposal.acceptedIds.filter(other);
    proposal.rejectedIds = proposal.rejectedIds.filter(other);
    if (!proposal.pendingVoterIds.length) readyProposalIds.push(id);
  }
  detachPlayer(teams, players, sessionId);
  pruneIncompleteTeams(teams, players, proposals);
  return { ok: true, value: { readyProposalIds, previousTeamId } };
}

export function createMergeProposal(params: {
  proposals: Map<string, MergeProposalLike>;
  teams: Map<string, TeamLike>;
  players: Map<string, TeamPlayerLike>;
  requesterSessionId: string;
  targetSessionId: string;
  phase?: GamePhase;
  positions?: Pick<Map<string, Vec3>, "get">;
  now: number;
}): TeamServiceResult<MergeProposalLike> {
  const { proposals, teams, players, requesterSessionId, targetSessionId, now } = params;
  const requester = players.get(requesterSessionId);
  const target = players.get(targetSessionId);
  if (!requester || !target) return { ok: false, reason: "Jugador no encontrado." };
  if (requester.npcModel) return { ok: false, reason: "Un NPC no puede proponer una fusión." };
  if (target.npcModel && isNpcRecruited(target.teamId)) return { ok: false, reason: "Ese NPC ya tiene equipo." };
  if (requesterSessionId === targetSessionId) return { ok: false, reason: "No puedes unirte contigo mismo." };
  if (!requester.isAlive || !target.isAlive) return { ok: false, reason: "Ambos jugadores deben estar vivos para formar equipo." };
  if (requester.teamId && requester.teamId === target.teamId) return { ok: false, reason: "Ya pertenecen al mismo equipo." };
  if (params.positions) {
    const a = params.positions.get(requesterSessionId);
    const b = params.positions.get(targetSessionId);
    if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > TEAM_MERGE_DISTANCE_M || campusSegmentFraction(a, b) < 1) {
      return { ok: false, reason: `Acércate a ${TEAM_MERGE_DISTANCE_M} m o menos, sin obstáculos, para formar equipo.` };
    }
  }

  const isDirectNpcRecruit = Boolean(target.npcModel && !isNpcRecruited(target.teamId));
  const sideA = getSideMemberIds(teams, requester);
  if (!isDirectNpcRecruit) {
    const leader = sideA.find((id) => {
      const member = players.get(id);
      return member?.isAlive && !member.npcModel;
    });
    if (leader !== requesterSessionId) {
      return { ok: false, reason: "Solo el líder del equipo puede proponer una fusión." };
    }
  }
  const sideB = isDirectNpcRecruit ? [target.sessionId] : getSideMemberIds(teams, target);
  const unique = new Set([...sideA, ...sideB]);
  const bots = [...unique].filter((id) => players.get(id)?.npcModel);
  // Incluye fusiones indirectas: apuntar al humano de un equipo mixto no evita el cierre.
  if (bots.length && !isNpcRecruitmentPhase(params.phase)) return { ok: false, reason: RECRUITMENT_CLOSED };
  const newlyRecruitedNpcs = bots.filter((id) => {
    const bot = players.get(id);
    return bot?.isAlive && !isNpcRecruited(bot.teamId);
  });
  if (newlyRecruitedNpcs.length > 0 && countFreeAliveNpcs(players.values()) - newlyRecruitedNpcs.length < MIN_FREE_NPCS) {
    return { ok: false, reason: MIN_FREE_NPCS_REASON };
  }
  if ([...unique].some((id) => hasActiveProposalForPlayer(proposals, id))) {
    return { ok: false, reason: "Ya hay una propuesta de equipo pendiente para este grupo." };
  }
  if (unique.size > MAX_TEAM_SIZE) {
    return { ok: false, reason: `No se puede fusionar: máximo ${MAX_TEAM_SIZE} jugadores por equipo.` };
  }

  const pending = [...unique].filter((id) => {
    const member = players.get(id);
    return id !== requesterSessionId && Boolean(member && member.isAlive && !member.npcModel);
  });
  const proposal: MergeProposalLike = {
    id: `merge_${now}_${requesterSessionId}`,
    kind: isDirectNpcRecruit ? "NPC_RECRUIT" : "MERGE",
    targetSessionId: target.sessionId,
    requesterSessionId,
    pendingVoterIds: pending,
    acceptedIds: [requesterSessionId, ...bots],
    rejectedIds: [],
    expiresAt: now + TEAM_MERGE_TIMEOUT_MS,
  };
  proposals.set(proposal.id, proposal);
  return { ok: true, value: proposal };
}

export function voteMergeProposal(params: {
  proposals: Map<string, MergeProposalLike>;
  teams: Map<string, TeamLike>;
  players: Map<string, TeamPlayerLike>;
  now: number;
  proposalId: string;
  voterSessionId: string;
  accept: boolean;
  phase?: GamePhase;
}): TeamServiceResult<MergeProposalLike> {
  const proposal = params.proposals.get(params.proposalId);
  if (!proposal) return { ok: false, reason: "La propuesta ya no existe." };
  if (!isNpcRecruitmentPhase(params.phase) && proposalHasNpc(proposal, params.players)) {
    return { ok: false, reason: RECRUITMENT_CLOSED };
  }
  if (params.now >= proposal.expiresAt) return { ok: false, reason: "La propuesta ha caducado." };
  if (!proposal.pendingVoterIds.includes(params.voterSessionId)) {
    return { ok: false, reason: "No tienes una votación pendiente en esta propuesta." };
  }
  const npcRecruit = isNpcRecruitProposal(proposal, params.players);
  proposal.pendingVoterIds = proposal.pendingVoterIds.filter((id) => id !== params.voterSessionId);
  if (params.accept) {
    if (!proposal.acceptedIds.includes(params.voterSessionId)) proposal.acceptedIds.push(params.voterSessionId);
  } else {
    if (!proposal.rejectedIds.includes(params.voterSessionId)) proposal.rejectedIds.push(params.voterSessionId);
    // En reclutamiento de NPC, rechazar cancela/vota en contra sin expulsar al compañero del equipo.
    if (!npcRecruit) {
      detachPlayer(params.teams, params.players, params.voterSessionId);
    }
  }
  return { ok: true, value: proposal };
}

export function resolveMergeProposal(params: {
  teams: Map<string, TeamLike>;
  players: Map<string, TeamPlayerLike>;
  proposal: MergeProposalLike;
  now: number;
  phase: GamePhase;
  reservedTeamNumber?: number;
}): { mergedTeamId: string | null; affectedIds: string[] } {
  const { teams, players, proposal, now, phase } = params;
  const requester = players.get(proposal.requesterSessionId);
  // Una propuesta con NPC nunca se puede consolidar tras cerrarse Pre-Purga o Pausa (ej. al entrar en Purga Activa).
  if (!requester || requester.npcModel || !proposal.acceptedIds.includes(requester.sessionId) ||
      (!isNpcRecruitmentPhase(phase) && proposalHasNpc(proposal, players))) {
    return { mergedTeamId: null, affectedIds: [] };
  }

  if (isNpcRecruitProposal(proposal, players)) {
    const voteState = getNpcRecruitVoteStatus(proposal, players);
    if (voteState.status === "PENDING" && now < proposal.expiresAt) {
      return { mergedTeamId: null, affectedIds: [] };
    }
    proposal.pendingVoterIds = [];
    if (voteState.status !== "APPROVED") {
      // Rechazada por el equipo o expirada: el NPC queda libre y el equipo humano permanece intacto.
      return { mergedTeamId: null, affectedIds: [] };
    }
    const targetNpcId = proposal.targetSessionId
      ?? proposal.acceptedIds.find((id) => {
        const p = players.get(id);
        return Boolean(p?.npcModel && !isNpcRecruited(p.teamId));
      });
    const npc = targetNpcId ? players.get(targetNpcId) : undefined;
    if (!npc || !npc.isAlive || !npc.npcModel || isNpcRecruited(npc.teamId)) {
      return { mergedTeamId: null, affectedIds: [] };
    }
    if (countFreeAliveNpcs(players.values()) - 1 < MIN_FREE_NPCS) {
      return { mergedTeamId: null, affectedIds: [] };
    }

    const existingTeam = getPlayerTeam(teams, requester);
    if (existingTeam) {
      if (existingTeam.memberSessionIds.length + 1 > MAX_TEAM_SIZE) {
        return { mergedTeamId: null, affectedIds: [] };
      }
      if (isFreeNpcTeamId(npc.teamId)) {
        removeMemberFromFreeNpcPool(teams, npc.sessionId);
      }
      if (!existingTeam.memberSessionIds.includes(npc.sessionId)) {
        existingTeam.memberSessionIds.push(npc.sessionId);
      }
      npc.teamId = existingTeam.id;
      npc.teamsFormedCount += 1;
      return { mergedTeamId: existingTeam.id, affectedIds: [...existingTeam.memberSessionIds] };
    }

    if (isFreeNpcTeamId(npc.teamId)) {
      removeMemberFromFreeNpcPool(teams, npc.sessionId);
    }
    const reserved = params.reservedTeamNumber ?? nextTeamNumber(teams);
    const members = [requester.sessionId, npc.sessionId];
    const team = createTeam(teams, members, reserved);
    for (const id of members) {
      const member = players.get(id)!;
      member.teamId = team.id;
      member.teamsFormedCount += 1;
    }
    return { mergedTeamId: team.id, affectedIds: members };
  }

  if (proposal.pendingVoterIds.length && now < proposal.expiresAt) {
    return { mergedTeamId: null, affectedIds: [] };
  }
  const accepted = [...new Set(proposal.acceptedIds)].filter((id) => players.has(id));
  if (accepted.length > MAX_TEAM_SIZE) return { mergedTeamId: null, affectedIds: [] };
  const newlyRecruitedNpcs = accepted.filter((id) => {
    const p = players.get(id);
    return p?.isAlive && p.npcModel && !isNpcRecruited(p.teamId);
  });
  if (newlyRecruitedNpcs.length > 0 && countFreeAliveNpcs(players.values()) - newlyRecruitedNpcs.length < MIN_FREE_NPCS) {
    return { mergedTeamId: null, affectedIds: [] };
  }
  const reserved = params.reservedTeamNumber ?? nextTeamNumber(teams);
  for (const id of proposal.pendingVoterIds) {
    proposal.rejectedIds.push(id);
    detachPlayer(teams, players, id);
  }
  proposal.pendingVoterIds = [];
  const affectedIds = [...accepted, ...proposal.rejectedIds];

  if (accepted.length < 2) {
    for (const id of accepted) detachPlayer(teams, players, id);
    return { mergedTeamId: null, affectedIds };
  }

  // Si todo el bando rival rechazó, no se concede una nueva integración al mismo grupo.
  const oldTeams = new Set(accepted.map((id) => players.get(id)!.teamId));
  if (oldTeams.size === 1 && !oldTeams.has("")) return { mergedTeamId: null, affectedIds };

  // Conserva también a compañeros humanos caídos de los equipos que se fusionan (sin obligarlos a votar).
  const deadHumanTeammates: string[] = [];
  for (const tid of oldTeams) {
    if (!tid) continue;
    const oldTeam = teams.get(tid);
    if (!oldTeam) continue;
    for (const memberId of oldTeam.memberSessionIds) {
      const member = players.get(memberId);
      if (member && !member.isAlive && !member.npcModel && !accepted.includes(memberId)) {
        deadHumanTeammates.push(memberId);
      }
    }
  }
  const mergedMembers = [...accepted, ...deadHumanTeammates];
  for (const id of deadHumanTeammates) {
    if (!affectedIds.includes(id)) affectedIds.push(id);
  }

  let balance = 0;
  for (const id of oldTeams) balance += teams.get(id)?.points ?? 0;
  for (const id of mergedMembers) detachPlayer(teams, players, id);
  const team = createTeam(teams, mergedMembers, reserved);
  team.points = balance;
  for (const id of mergedMembers) {
    const player = players.get(id)!;
    player.teamId = team.id;
    player.teamsFormedCount += 1;
    if (phase === "PURGE_ACTIVE" && player.isAlive) {
      player.immunityUntil = Math.max(player.immunityUntil, now + TEAM_MERGE_IMMUNITY_MS);
    }
  }
  return { mergedTeamId: team.id, affectedIds };
}
