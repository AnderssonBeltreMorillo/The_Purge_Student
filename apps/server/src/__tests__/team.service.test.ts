import { describe, expect, it } from "vitest";
import { TEAM_MERGE_TIMEOUT_MS } from "@purge/shared";
import {
  createMergeProposal,
  disconnectFromTeams,
  proposalHasNpc,
  pruneIncompleteTeams,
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

describe("Reclutamiento de NPC", () => {
  function setup() {
    const players = new Map<string, TeamPlayerLike>([
      ["ana", makePlayer("ana")], ["bea", makePlayer("bea")],
      ["rosy", makePlayer("rosy", { npcModel: "rosy_navarro" })],
      ["prof", makePlayer("prof", { npcModel: "alex" })],
      ["libre1", makePlayer("libre1", { npcModel: "jody" })],
      ["libre2", makePlayer("libre2", { npcModel: "megan" })],
    ]);
    const teams = new Map<string, TeamLike>();
    const proposals = new Map<string, MergeProposalLike>();
    return { players, teams, proposals };
  }

  it("acepta automáticamente a los NPC en Pre-Purga sin inventar votos de clientes", () => {
    const state = setup();
    const request = { ...state, phase: "PRE_PURGE" as const, requesterSessionId: "ana", now: 0 };
    for (const targetSessionId of ["rosy", "prof"]) {
      const proposal = createMergeProposal({ ...request, targetSessionId }).value!;
      expect(proposal.pendingVoterIds).toEqual([]);
      expect(proposal.acceptedIds).toContain(targetSessionId);
      expect(proposalHasNpc(proposal, state.players)).toBe(true);
      const { mergedTeamId } = resolveMergeProposal({ ...request, proposal });
      state.proposals.delete(proposal.id);
      expect(mergedTeamId).not.toBeNull();
      expect(state.players.get(targetSessionId)!.teamId).toBe(mergedTeamId);
    }
    expect(state.teams.size).toBe(1);
    expect([...state.teams.values()][0].memberSessionIds).toEqual(["ana", "rosy", "prof"]);
    expect(createMergeProposal({ ...request, requesterSessionId: "bea", targetSessionId: "rosy" }).ok).toBe(false);
    disconnectFromTeams({ ...state, sessionId: "ana" });
    expect(state.teams.size).toBe(0);
    expect(state.players.get("rosy")!.teamId).toBe("");
    expect(state.players.get("prof")!.teamId).toBe("");
  });

  it.each(["LOBBY_BUS", "BUS_TRANSIT", "PURGE_ACTIVE", "MATCH_END"] as const)(
    "bloquea NPC con nombre y docentes en %s", (phase) => {
      const state = setup();
      for (const targetSessionId of ["rosy", "prof"]) {
        const request = { ...state, phase, requesterSessionId: "ana", targetSessionId, now: 0 };
        expect(createMergeProposal(request).ok).toBe(false);
      }
      expect(state.proposals.size).toBe(0);
    },
  );

  it("permite reclutar NPC solo o por votación en PURGE_PAUSE incluso si viene de team_npcs tras una purga", () => {
    const state = setup2v2();
    state.players.set("libre1", makePlayer("libre1", { npcModel: "jody", teamId: "team_npcs" }));
    state.players.set("libre2", makePlayer("libre2", { npcModel: "megan", teamId: "team_npcs" }));
    state.players.set("libre3", makePlayer("libre3", { npcModel: "alex", teamId: "team_npcs" }));
    state.players.set("libre4", makePlayer("libre4", { npcModel: "james", teamId: "team_npcs" }));
    state.teams.set("team_npcs", {
      id: "team_npcs",
      teamNumber: 0,
      name: "Docentes Libres",
      points: 0,
      memberSessionIds: ["libre1", "libre2", "libre3", "libre4"],
    });

    const req = createMergeProposal({
      ...state,
      phase: "PURGE_PAUSE",
      requesterSessionId: "A",
      targetSessionId: "libre1",
      now: 100,
    });
    expect(req.ok).toBe(true);
    const prop = req.value!;
    expect(prop.pendingVoterIds).toEqual(["B"]);
    expect(voteMergeProposal({ ...state, proposalId: prop.id, voterSessionId: "B", accept: true, now: 101, phase: "PURGE_PAUSE" }).ok).toBe(true);
    const res = resolveMergeProposal({ ...state, proposal: prop, now: 102, phase: "PURGE_PAUSE" });
    expect(res.mergedTeamId).toBe("team_1");
    expect(state.players.get("libre1")!.teamId).toBe("team_1");
    // Solo se reclutó a libre1; los demás siguen agrupados sin contaminar team_1.
    expect(state.teams.get("team_1")!.memberSessionIds).toEqual(["A", "B", "libre1"]);
    expect(state.teams.get("team_npcs")!.memberSessionIds).toEqual(["libre2", "libre3", "libre4"]);
  });

  it("mantiene el voto de cada humano y evita que la votación cruce hacia PURGE_ACTIVE", () => {
    const state = setup2v2();
    state.players.set("prof", makePlayer("prof", { npcModel: "roth" }));
    state.players.set("libre1", makePlayer("libre1", { npcModel: "jody" }));
    state.players.set("libre2", makePlayer("libre2", { npcModel: "megan" }));
    const request = { ...state, requesterSessionId: "A", targetSessionId: "prof", now: 0 };
    const proposal = createMergeProposal({ ...request, phase: "PRE_PURGE" }).value!;
    expect(proposal.pendingVoterIds).toEqual(["B"]);
    const vote = { ...state, proposalId: proposal.id, voterSessionId: "B", now: 1, accept: true };
    expect(voteMergeProposal({ ...vote, phase: "PURGE_ACTIVE" }).ok).toBe(false);
    expect(proposal.pendingVoterIds).toEqual(["B"]);
    expect(resolveMergeProposal({ ...state, proposal, phase: "PURGE_ACTIVE", now: proposal.expiresAt }).mergedTeamId).toBeNull();
    expect(state.players.get("B")!.teamId).toBe("team_1");
    expect(voteMergeProposal({ ...vote, phase: "PURGE_PAUSE" }).ok).toBe(true);
    expect(resolveMergeProposal({ ...state, proposal, phase: "PURGE_PAUSE", now: 2 }).mergedTeamId).toBe("team_1");
    expect(state.players.get("prof")!.teamId).toBe("team_1");
    expect(state.teams.size).toBe(2);
  });

  it("bloquea reclutar un NPC cuando quedarían menos de 2 NPCs libres", () => {
    const players = new Map<string, TeamPlayerLike>([
      ["ana", makePlayer("ana")],
      ["n1", makePlayer("n1", { npcModel: "alex" })],
      ["n2", makePlayer("n2", { npcModel: "james" })],
      ["n3", makePlayer("n3", { npcModel: "jody" })],
    ]);
    const teams = new Map<string, TeamLike>();
    const proposals = new Map<string, MergeProposalLike>();

    // Con 3 libres -> recluta 1 (quedan 2 libres) => permitido
    const ok = createMergeProposal({ proposals, teams, players, requesterSessionId: "ana", targetSessionId: "n1", phase: "PRE_PURGE", now: 0 });
    expect(ok.ok).toBe(true);
    resolveMergeProposal({ teams, players, proposal: ok.value!, now: 0, phase: "PRE_PURGE" });
    proposals.delete(ok.value!.id);

    // Con 2 libres -> reclutar dejaría 1 libre => rechazado con el mensaje exacto
    const blocked = createMergeProposal({ proposals, teams, players, requesterSessionId: "ana", targetSessionId: "n2", phase: "PRE_PURGE", now: 1 });
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toBe("Deben quedar al menos 2 NPCs libres en el campus.");
  });

  it("no permite fusiones indirectas con NPC en PURGE_ACTIVE ni que un NPC lidere", () => {
    const state = setup();
    state.players.get("rosy")!.teamId = "team_1";
    state.players.get("ana")!.teamId = "team_1";
    state.teams.set("team_1", makeTeam("team_1", 1, ["rosy", "ana"]));
    const request = { ...state, requesterSessionId: "ana", targetSessionId: "bea", now: 0 };
    expect(createMergeProposal({ ...request, phase: "PURGE_ACTIVE" }).ok).toBe(false);
    expect(createMergeProposal({ ...request, phase: "PURGE_PAUSE", requesterSessionId: "bea", targetSessionId: "ana" }).ok).toBe(true);
    state.proposals.clear();
    expect(createMergeProposal({ ...request, phase: "PRE_PURGE", requesterSessionId: "rosy" }).ok).toBe(false);
    const proposal = createMergeProposal({ ...request, phase: "PRE_PURGE" }).value!;
    expect(proposal.acceptedIds).toEqual(["ana", "rosy"]);
    expect(proposal.pendingVoterIds).toEqual(["bea"]);
  });

  it("libera al integrante solitario si el cierre cancela una votación con un rechazo parcial", () => {
    const state = setup2v2();
    const { players, teams, proposals } = state;
    players.get("D")!.npcModel = "chofer";
    const proposal = createMergeProposal({
      ...state, phase: "PRE_PURGE", requesterSessionId: "A", targetSessionId: "C", now: 0,
    }).value!;
    voteMergeProposal({ ...state, phase: "PRE_PURGE", proposalId: proposal.id, voterSessionId: "B", now: 1, accept: false });
    pruneIncompleteTeams(teams, players, proposals);
    expect(players.get("A")!.teamId).toBe("team_1");
    proposals.delete(proposal.id);
    pruneIncompleteTeams(teams, players, proposals);
    expect(players.get("A")!.teamId).toBe("");
    expect(players.get("B")!.teamId).toBe("");
    expect(teams.has("team_1")).toBe(false);
    expect(teams.get("team_2")!.memberSessionIds).toEqual(["C", "D"]);
  });
});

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

    expect(voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "B", accept: true }).ok).toBe(true);
    expect(voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "C", accept: true }).ok).toBe(true);
    expect(voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "D", accept: true }).ok).toBe(true);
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

    voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "B", accept: true });
    voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "C", accept: true });
    voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "D", accept: false }); // rechaza D

    expect(players.get("D")!.teamId).toBe("");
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
    voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "B", accept: true });
    voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "C", accept: true });
    voteMergeProposal({ proposals, teams, players, now: proposal.expiresAt - TEAM_MERGE_TIMEOUT_MS, proposalId: proposal.id, voterSessionId: "D", accept: false });

    resolveMergeProposal({ teams, players, proposal, now: 10_000, phase: "PURGE_ACTIVE" });

    expect(players.get("D")!.immunityUntil).toBe(0);
    for (const id of ["A", "B", "C"]) {
      expect(players.get(id)!.immunityUntil).toBe(15_000);
    }
  });

  it("a los 10 s excluye a quien no responde; solo aceptantes obtienen inmunidad y se combinan saldos una vez", () => {
    const state = setup2v2();
    const { players, teams } = state;
    teams.get("team_1")!.points = 3;
    teams.get("team_2")!.points = 6;
    const proposal = createMergeProposal({ ...state, requesterSessionId: "A", targetSessionId: "C", now: 500 }).value!;
    expect(proposal.expiresAt).toBe(10_500);
    for (const voterSessionId of ["B", "C"]) {
      expect(voteMergeProposal({ ...state, proposalId: proposal.id, voterSessionId, now: 1000, accept: true }).ok).toBe(true);
    }
    const resolve = (now: number) => resolveMergeProposal({ ...state, proposal, now, phase: "PURGE_ACTIVE" });
    expect(resolve(10_499).mergedTeamId).toBeNull();
    expect(players.get("D")!.teamId).toBe("team_2");
    expect(voteMergeProposal({ ...state, proposalId: proposal.id, voterSessionId: "D", now: 10_500, accept: true }).ok).toBe(false);
    expect(resolve(10_500).mergedTeamId).toBe("team_3");
    expect(teams.get("team_3")).toMatchObject({ memberSessionIds: ["A", "B", "C"], points: 9 });
    expect(players.get("D")).toMatchObject({ teamId: "", immunityUntil: 0, teamsFormedCount: 0 });
    for (const id of ["A", "B", "C"]) {
      expect(players.get(id)).toMatchObject({ teamId: "team_3", immunityUntil: 15_500, teamsFormedCount: 1 });
    }
  });

  it("impide solicitudes paralelas, remotas y de quien no lidera; un rechazo total no regala XP ni inmunidad", () => {
    const state = setup2v2();
    const request = { ...state, requesterSessionId: "A", targetSessionId: "C", now: 0 };
    const positions = new Map([["A", { x: 0, y: 0, z: 0 }], ["C", { x: 10, y: 0, z: 0 }]]);
    expect(createMergeProposal({ ...request, positions }).ok).toBe(false);
    expect(createMergeProposal({ ...request, requesterSessionId: "B" }).ok).toBe(false);
    const proposal = createMergeProposal(request).value!;
    expect(createMergeProposal(request).ok).toBe(false);
    for (const voterSessionId of ["B", "C", "D"]) {
      voteMergeProposal({ ...state, proposalId: proposal.id, voterSessionId, now: 500, accept: voterSessionId === "B" });
    }
    expect(resolveMergeProposal({ ...state, proposal, now: 500, phase: "PURGE_ACTIVE" }).mergedTeamId).toBeNull();
    expect(state.players.get("A")).toMatchObject({ teamId: "team_1", immunityUntil: 0, teamsFormedCount: 0 });
  });

  it("cancela al salir el emisor y disuelve los dos equipos que queden de uno", () => {
    const state = setup2v2();
    const proposal = createMergeProposal({ ...state, requesterSessionId: "A", targetSessionId: "C", now: 0 }).value!;
    voteMergeProposal({ ...state, proposalId: proposal.id, voterSessionId: "D", now: 1, accept: false });
    expect(disconnectFromTeams({ ...state, sessionId: "A" })).toEqual([]);
    expect(state.proposals.size).toBe(0);
    expect(state.teams.size).toBe(0);
    expect([...state.players.values()].every((player) => !player.teamId)).toBe(true);
  });

  it("una desconexión del último votante pendiente permite consolidar sin esperar el timeout", () => {
    const state = setup2v2();
    const proposal = createMergeProposal({ ...state, requesterSessionId: "A", targetSessionId: "C", now: 0 }).value!;
    for (const voterSessionId of ["B", "C"]) {
      voteMergeProposal({ ...state, proposalId: proposal.id, voterSessionId, now: 1, accept: true });
    }
    expect(disconnectFromTeams({ ...state, sessionId: "D" })).toEqual([proposal.id]);
    expect(state.players.has("D")).toBe(false);
    const result = resolveMergeProposal({ ...state, proposal, now: 2, phase: "PURGE_PAUSE" });
    expect(state.teams.get(result.mergedTeamId!)?.memberSessionIds).toEqual(["A", "B", "C"]);
  });
});
