import {
  MAX_TEAM_SIZE,
  TEAM_MERGE_IMMUNITY_MS,
  TEAM_MERGE_TIMEOUT_MS,
  formatTeamName,
} from "@purge/shared";

export interface TeamPlayerLike {
  sessionId: string;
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

export function getTeamMembers(team: TeamLike): string[] { return [...team.memberSessionIds]; }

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

export function removeMemberFromTeam(teams: Map<string, TeamLike>, player: TeamPlayerLike): void {
  const team = getPlayerTeam(teams, player);
  if (!team) { player.teamId = ""; return; }
  team.memberSessionIds = team.memberSessionIds.filter((id) => id !== player.sessionId);
  player.teamId = "";
  if (team.memberSessionIds.length <= 1) {
    // disolver: el remanente queda solo (caller sincroniza teamId)
    teams.delete(team.id);
  }
}

export function syncTeamMembership(teams: Map<string, TeamLike>, players: Map<string, TeamPlayerLike>): void {
  // ensure players in deleted/invalid teams become solo and dissolve size-1 teams
  for (const [teamId, team] of [...teams.entries()]) {
    team.memberSessionIds = team.memberSessionIds.filter((id) => players.has(id));
    for (const id of team.memberSessionIds) {
      const p = players.get(id);
      if (p) p.teamId = teamId;
    }
    if (team.memberSessionIds.length <= 1) {
      for (const id of team.memberSessionIds) {
        const p = players.get(id);
        if (p) p.teamId = "";
      }
      teams.delete(teamId);
    }
  }
}

export function hasActiveProposalForPlayer(proposals: Map<string, MergeProposalLike>, sessionId: string): boolean {
  for (const p of proposals.values()) {
    if (p.requesterSessionId === sessionId) return true;
    if (p.pendingVoterIds.includes(sessionId) || p.acceptedIds.includes(sessionId)) return true;
  }
  return false;
}

export function createMergeProposal(params: {
  proposals: Map<string, MergeProposalLike>;
  teams: Map<string, TeamLike>;
  players: Map<string, TeamPlayerLike>;
  requesterSessionId: string;
  targetSessionId: string;
  now: number;
}): TeamServiceResult<MergeProposalLike> {
  const { proposals, teams, players, requesterSessionId, targetSessionId, now } = params;
  const requester = players.get(requesterSessionId);
  const target = players.get(targetSessionId);
  if (!requester || !target) return { ok: false, reason: "Jugador no encontrado." };
  if (requesterSessionId === targetSessionId) return { ok: false, reason: "No puedes unirte contigo mismo." };
  if (!requester.isAlive || !target.isAlive) return { ok: false, reason: "Ambos jugadores deben estar vivos para formar equipo." };
  if (requester.teamId && requester.teamId === target.teamId) return { ok: false, reason: "Ya pertenecen al mismo equipo." };
  if (hasActiveProposalForPlayer(proposals, requesterSessionId) || hasActiveProposalForPlayer(proposals, targetSessionId)) {
    return { ok: false, reason: "Ya hay una propuesta de equipo activa para uno de los jugadores." };
  }

  const sideA = getSideMemberIds(teams, requester); // includes requester
  const sideB = getSideMemberIds(teams, target);
  const unique = new Set([...sideA, ...sideB]);
  if (unique.size > MAX_TEAM_SIZE) {
    return { ok: false, reason: `No se puede fusionar: máximo ${MAX_TEAM_SIZE} jugadores por equipo.` };
  }

  const pending = [...unique].filter((id) => id !== requesterSessionId);
  const proposal: MergeProposalLike = {
    id: `merge_${now}_${requesterSessionId.slice(0, 4)}`,
    requesterSessionId,
    pendingVoterIds: pending,
    acceptedIds: [requesterSessionId],
    rejectedIds: [],
    expiresAt: now + TEAM_MERGE_TIMEOUT_MS,
  };
  proposals.set(proposal.id, proposal);
  return { ok: true, value: proposal };
}

export function voteMergeProposal(params: {
  proposals: Map<string, MergeProposalLike>;
  proposalId: string;
  voterSessionId: string;
  accept: boolean;
}): TeamServiceResult<MergeProposalLike> {
  const proposal = params.proposals.get(params.proposalId);
  if (!proposal) return { ok: false, reason: "La propuesta ya no existe." };
  if (!proposal.pendingVoterIds.includes(params.voterSessionId)) {
    return { ok: false, reason: "No tienes una votación pendiente en esta propuesta." };
  }
  proposal.pendingVoterIds = proposal.pendingVoterIds.filter((id) => id !== params.voterSessionId);
  if (params.accept) {
    if (!proposal.acceptedIds.includes(params.voterSessionId)) proposal.acceptedIds.push(params.voterSessionId);
  } else {
    if (!proposal.rejectedIds.includes(params.voterSessionId)) proposal.rejectedIds.push(params.voterSessionId);
  }
  return { ok: true, value: proposal };
}

export function resolveMergeProposal(params: {
  teams: Map<string, TeamLike>;
  players: Map<string, TeamPlayerLike>;
  proposal: MergeProposalLike;
  now: number;
  phase: string;
  forcedRejectIds?: string[];
  reservedTeamNumber?: number;
}): { mergedTeamId: string | null; affectedIds: string[] } {
  const { teams, players, proposal, now, phase } = params;
  const forcedRejectIds = params.forcedRejectIds ?? [];
  for (const id of forcedRejectIds) {
    if (!proposal.rejectedIds.includes(id)) proposal.rejectedIds.push(id);
    proposal.pendingVoterIds = proposal.pendingVoterIds.filter((x) => x !== id);
    proposal.acceptedIds = proposal.acceptedIds.filter((x) => x !== id);
  }

  // anyone still pending at resolution time counts as reject/timeout (spec)
  for (const id of [...proposal.pendingVoterIds]) {
    if (!proposal.rejectedIds.includes(id)) proposal.rejectedIds.push(id);
  }
  proposal.pendingVoterIds = [];

  const involvedIds = [...new Set([...proposal.acceptedIds, ...proposal.rejectedIds])];
  const acceptedSet = new Set(proposal.acceptedIds);

  // compute next number BEFORE any detachments (detaching may delete empty teams)
  const reservedNumber = params.reservedTeamNumber ?? nextTeamNumber(teams);

  // rejected/timeout -> leave current team and become solo
  for (const id of proposal.rejectedIds) {
    const p = players.get(id);
    if (!p) continue;
    detachFromTeam(teams, players, id, acceptedSet);
  }

  // accepted (including requester) form resulting team if >=2
  const accepted = proposal.acceptedIds.filter((id) => players.has(id));
  // detach accepted from old teams first (they are merging into new team)
  for (const id of accepted) detachFromTeam(teams, players, id, acceptedSet);

  let mergedTeamId: string | null = null;
  if (accepted.length >= 2) {
    const team = createTeam(teams, accepted, reservedNumber);
    mergedTeamId = team.id;
    for (const id of accepted) {
      const p = players.get(id);
      if (!p) continue;
      p.teamId = team.id;
      p.teamsFormedCount += 1;
    }
  } else if (accepted.length === 1) {
    const p = players.get(accepted[0]);
    if (p) p.teamId = "";
  }

  // immunity 5s for all involved if during PURGE_ACTIVE
  if (phase === "PURGE_ACTIVE") {
    for (const id of involvedIds) {
      const p = players.get(id);
      if (p) p.immunityUntil = Math.max(p.immunityUntil, now + TEAM_MERGE_IMMUNITY_MS);
    }
  }

  // cleanup dissolved teams
  syncTeamMembership(teams, players);
  // but syncTeamMembership might detach accepted members; reapply accepted team
  if (mergedTeamId) {
    const team = teams.get(mergedTeamId);
    if (team) {
      for (const id of [...team.memberSessionIds]) {
        const p = players.get(id);
        if (p) p.teamId = mergedTeamId;
      }
    }
  }
  return { mergedTeamId, affectedIds: involvedIds };
}

function detachFromTeam(teams: Map<string, TeamLike>, players: Map<string, TeamPlayerLike>, sessionId: string, preserveIds?: Set<string>): void {
  const p = players.get(sessionId);
  if (!p) return;
  const team = p.teamId ? teams.get(p.teamId) : null;
  if (team) {
    team.memberSessionIds = team.memberSessionIds.filter((id) => id !== sessionId);
    if (team.memberSessionIds.length <= 1) {
      for (const remId of team.memberSessionIds) {
        const rem = players.get(remId);
        // don't strip an accepted member who will be merged into the new team
        if (rem && !(preserveIds?.has(remId))) rem.teamId = "";
      }
      // only delete if no preserved members remain in it
      const hasPreserved = team.memberSessionIds.some((id) => preserveIds?.has(id));
      if (!hasPreserved) {
        teams.delete(team.id);
      } else {
        // keep team temporarily; preserved member stays but will be detached next
      }
    }
  }
  p.teamId = "";
}
