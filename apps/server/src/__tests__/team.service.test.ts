import { describe, expect, it } from "vitest";
import {
  createMergeProposal,
  resolveMergeProposal,
  voteMergeProposal,
  type MergeProposalLike,
  type TeamLike,
  type TeamPlayerLike,
} from "../services/TeamService.js";

function makePlayer(id: string, overrides: Partial<TeamPlayerLike> = {}): TeamPlayerLike {
  return {
    sessionId: id,
    teamId: "",
    isAlive: true,
    immunityUntil: 0,
    teamsFormedCount: 0,
    ...overrides,
  };
}

function makeTeam(id: string, teamNumber: number, memberIds: string[], points = 0): TeamLike {
  return { id, teamNumber, name: `Equipo #${teamNumber}`, points, memberSessionIds: [...memberIds] };
}

function setup2v2() {
  const players = new Map<string, TeamPlayerLike>([
    ["A", makePlayer("A", { teamId: "team_1" })],
    ["B", makePlayer("B", { teamId: "team_1" })],
    ["C", makePlayer("C", { teamId: "team_2" })],
    ["D", makePlayer("D", { teamId: "team_2" })],
  ]);
  const teams = new Map<string, TeamLike>([
    ["team_1", makeTeam("team_1", 1, ["A", "B"])],
    ["team_2", makeTeam("team_2", 2, ["C", "D"])],
  ]);
  const proposals = new Map<string, MergeProposalLike>();
  return { players, teams, proposals };
}

describe("TeamService", () => {
  it("fusión 2+2 con consenso total forma equipo de 4 (Equipo #3)", () => {
    const { players, teams, proposals } = setup2v2();
    const created = createMergeProposal({
      proposals, teams, players,
      requesterSessionId: "A",
      targetSessionId: "C",
      now: 1000,
    });
    expect(created.ok).toBe(true);
    const proposal = created.value!;
    expect(proposal.pendingVoterIds.sort()).toEqual(["B", "C", "D"].sort());
    expect(proposal.acceptedIds).toEqual(["A"]);

    expect(voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "B", accept: true }).ok).toBe(true);
    expect(voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "C", accept: true }).ok).toBe(true);
    expect(voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "D", accept: true }).ok).toBe(true);
    expect(proposal.pendingVoterIds).toHaveLength(0);

    const res = resolveMergeProposal({ teams, players, proposal, now: 2000, phase: "PRE_PURGE" });
    expect(res.mergedTeamId).toBe("team_3");
    const merged = teams.get("team_3")!;
    expect(merged.name).toBe("Equipo #3");
    expect(merged.memberSessionIds.sort()).toEqual(["A", "B", "C", "D"].sort());
    for (const id of ["A", "B", "C", "D"]) {
      expect(players.get(id)!.teamId).toBe("team_3");
      expect(players.get(id)!.teamsFormedCount).toBe(1);
    }
    expect(teams.has("team_1")).toBe(false);
    expect(teams.has("team_2")).toBe(false);
  });

  it("fusión 2+2 con 1 rechazo: quien rechaza queda solo, los otros 3 forman equipo", () => {
    const { players, teams, proposals } = setup2v2();
    const created = createMergeProposal({ proposals, teams, players, requesterSessionId: "A", targetSessionId: "C", now: 1000 });
    const proposal = created.value!;

    voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "B", accept: true });
    voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "C", accept: true });
    voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "D", accept: false }); // rechaza D

    const res = resolveMergeProposal({ teams, players, proposal, now: 2000, phase: "PRE_PURGE" });
    expect(res.mergedTeamId).toBe("team_3");

    // D rechazó => queda solo
    expect(players.get("D")!.teamId).toBe("");
    // A,B,C aceptaron => equipo de 3
    expect(players.get("A")!.teamId).toBe("team_3");
    expect(players.get("B")!.teamId).toBe("team_3");
    expect(players.get("C")!.teamId).toBe("team_3");
    const merged = teams.get("team_3")!;
    expect(merged.memberSessionIds.sort()).toEqual(["A", "B", "C"].sort());
  });

  it("bloquea al superar 5 integrantes", () => {
    const players = new Map<string, TeamPlayerLike>([
      ["A", makePlayer("A", { teamId: "team_1" })],
      ["B", makePlayer("B", { teamId: "team_1" })],
      ["C", makePlayer("C", { teamId: "team_1" })],
      ["D", makePlayer("D", { teamId: "team_2" })],
      ["E", makePlayer("E", { teamId: "team_2" })],
      ["F", makePlayer("F", { teamId: "team_2" })],
    ]);
    const teams = new Map<string, TeamLike>([
      ["team_1", makeTeam("team_1", 1, ["A", "B", "C"])],
      ["team_2", makeTeam("team_2", 2, ["D", "E", "F"])],
    ]);
    const proposals = new Map<string, MergeProposalLike>();

    const result = createMergeProposal({ proposals, teams, players, requesterSessionId: "A", targetSessionId: "D", now: 1000 });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("5");
  });

  it("aplica inmunidad de 5s durante PURGE_ACTIVE al resolver fusión", () => {
    const { players, teams, proposals } = setup2v2();
    const created = createMergeProposal({ proposals, teams, players, requesterSessionId: "A", targetSessionId: "C", now: 10_000 });
    const proposal = created.value!;
    voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "B", accept: true });
    voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "C", accept: true });
    voteMergeProposal({ proposals, proposalId: proposal.id, voterSessionId: "D", accept: false }); // D rechaza pero recibe inmunidad

    resolveMergeProposal({ teams, players, proposal, now: 10_000, phase: "PURGE_ACTIVE" });

    for (const id of ["A", "B", "C", "D"]) {
      expect(players.get(id)!.immunityUntil).toBe(15_000);
    }
  });
});
