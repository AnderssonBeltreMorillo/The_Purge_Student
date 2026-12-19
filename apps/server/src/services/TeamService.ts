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
  requesterSessionId: string;
  pendingVoterIds: string[];
  acceptedIds: string[];
  rejectedIds: string[];
  expiresAt: number;
}

export interface TeamServiceResult<T = undefined> { ok: boolean; reason?: string; value?: T }

const RECRUITMENT_CLOSED = "Solo se puede formar equipo con NPC durante la Pre-Purga.";
const MIN_FREE_NPCS_REASON = `Deben quedar al menos ${MIN_FREE_NPCS} NPCs libres en el campus.`;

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

  const sideA = getSideMemberIds(teams, requester);
  const leader = sideA.find((id) => {
    const member = players.get(id);
    return member?.isAlive && !member.npcModel;
  });
  if (leader !== requesterSessionId) {
    return { ok: false, reason: "Solo el líder del equipo puede proponer una fusión." };
  }
  const sideB = getSideMemberIds(teams, target);
  const unique = new Set([...sideA, ...sideB]);
  const bots = [...unique].filter((id) => players.get(id)?.npcModel);
  // Incluye fusiones indirectas: apuntar al humano de un equipo mixto no evita el cierre.
  if (bots.length && params.phase !== "PRE_PURGE") return { ok: false, reason: RECRUITMENT_CLOSED };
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

  const pending = [...unique].filter((id) => id !== requesterSessionId && !players.get(id)?.npcModel);
  const proposal: MergeProposalLike = {
    id: `merge_${now}_${requesterSessionId}`,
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
  if (params.phase !== "PRE_PURGE" && proposalHasNpc(proposal, params.players)) {
    return { ok: false, reason: RECRUITMENT_CLOSED };
  }
  if (params.now >= proposal.expiresAt) return { ok: false, reason: "La propuesta ha caducado." };
  if (!proposal.pendingVoterIds.includes(params.voterSessionId)) {
    return { ok: false, reason: "No tienes una votación pendiente en esta propuesta." };
  }
  proposal.pendingVoterIds = proposal.pendingVoterIds.filter((id) => id !== params.voterSessionId);
  if (params.accept) {
    if (!proposal.acceptedIds.includes(params.voterSessionId)) proposal.acceptedIds.push(params.voterSessionId);
  } else {
    proposal.rejectedIds.push(params.voterSessionId);
    detachPlayer(params.teams, params.players, params.voterSessionId);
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
  // Una propuesta de Pre-Purga nunca se puede consolidar en la fase siguiente,
  // ni por expiración ni por la desconexión del último votante.
  if (!requester || requester.npcModel || !proposal.acceptedIds.includes(requester.sessionId) ||
      (phase !== "PRE_PURGE" && proposalHasNpc(proposal, players))) {
    return { mergedTeamId: null, affectedIds: [] };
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

  let balance = 0;
  for (const id of oldTeams) balance += teams.get(id)?.points ?? 0;
  for (const id of accepted) detachPlayer(teams, players, id);
  const team = createTeam(teams, accepted, reserved);
  team.points = balance;
  for (const id of accepted) {
    const player = players.get(id)!;
    player.teamId = team.id;
    player.teamsFormedCount += 1;
    if (phase === "PURGE_ACTIVE") player.immunityUntil = Math.max(player.immunityUntil, now + TEAM_MERGE_IMMUNITY_MS);
  }
  return { mergedTeamId: team.id, affectedIds };
}
