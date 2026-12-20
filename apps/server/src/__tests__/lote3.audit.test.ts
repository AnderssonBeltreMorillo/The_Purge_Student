import { CLIENT_MESSAGES, SERVER_MESSAGES } from "@purge/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAttackTarget, type CombatPlayerLike } from "../services/CombatService.js";
import { leaveTeamInLobby, type MergeProposalLike, type TeamLike, type TeamPlayerLike } from "../services/TeamService.js";
import { roomHarness } from "./roomHarness.js";

afterEach(() => {
  vi.useRealTimers();
});

function makeCombatant(id: string, overrides: Partial<CombatPlayerLike> = {}): CombatPlayerLike {
  return {
    sessionId: id,
    displayName: id,
    x: 0,
    y: 0,
    z: 0,
    rotY: 0,
    hp: 100,
    maxHp: 100,
    isAlive: true,
    teamId: "",
    handItemId: "BOOK",
    pocketItemId: "",
    hasBackpack: false,
    backpackWeapons: [],
    backpackMedkits: 0,
    uniqueToolsUsed: [],
    outfitId: "default",
    bodyType: "standard",
    hairstyleId: "short",
    skinColor: "light",
    beardId: "none",
    healingUntil: 0,
    attackReadyAt: 0,
    lastAttackAt: 0,
    immunityUntil: 0,
    dodgeUntil: 0,
    kills: 0,
    deaths: 0,
    pointsEarned: 0,
    ...overrides,
  };
}

describe("Auditoría Lote 3 — TEAM_LEAVE en LOBBY_BUS y fallback de crosshairTarget/throwStone", () => {
  it("AUD-023: permite salir del equipo en LOBBY_BUS para desbloquear el inicio y lo rechaza fuera del lobby", async () => {
    // Test unitario de dominio
    const teams = new Map<string, TeamLike>([
      ["team_1", { id: "team_1", teamNumber: 1, name: "Equipo #1", points: 0, memberSessionIds: ["ana", "bea"] }],
    ]);
    const players = new Map<string, TeamPlayerLike>([
      ["ana", { sessionId: "ana", teamId: "team_1", isAlive: true, immunityUntil: 0, teamsFormedCount: 0 }],
      ["bea", { sessionId: "bea", teamId: "team_1", isAlive: true, immunityUntil: 0, teamsFormedCount: 0 }],
    ]);
    const proposals = new Map<string, MergeProposalLike>();

    const badPhase = leaveTeamInLobby({ teams, players, proposals, sessionId: "ana", phase: "PRE_PURGE" });
    expect(badPhase.ok).toBe(false);

    const okLeave = leaveTeamInLobby({ teams, players, proposals, sessionId: "ana", phase: "LOBBY_BUS" });
    expect(okLeave.ok).toBe(true);
    expect(players.get("ana")!.teamId).toBe("");
    // Al quedar bea sola sin propuestas activas, se disuelve el equipo incompleto
    expect(players.get("bea")!.teamId).toBe("");
    expect(teams.size).toBe(0);

    // Integración completa en PurgeRoom: 2 humanos forman un solo equipo -> soft-lock -> TEAM_LEAVE -> arranca BUS_TRANSIT
    vi.useFakeTimers();
    const { room, send, clients } = await roomHarness(["ana", "bea"]);

    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "bea" });
    const propId = [...room.state.mergeProposals.keys()][0];
    expect(propId).toBeDefined();
    send("bea", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: propId, accept: true });

    const ana = room.state.players.get("ana")!;
    const bea = room.state.players.get("bea")!;
    expect(ana.teamId).not.toBe("");
    expect(ana.teamId).toBe(bea.teamId);

    // Aunque ambos estén listos, no puede iniciar mientras haya 1 solo bando
    send("ana", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    send("bea", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    expect(room.state.phase).toBe("LOBBY_BUS");

    // Ana sale del equipo -> vuelve a haber 2 bandos rivales -> al estar ambos listos arranca BUS_TRANSIT
    send("ana", CLIENT_MESSAGES.TEAM_LEAVE, {});
    expect(ana.teamId).toBe("");
    expect(bea.teamId).toBe("");
    expect(room.state.teams.size).toBe(0);
    expect(room.state.phase).toBe("BUS_TRANSIT");

    // Avanzar hasta PRE_PURGE y verificar que TEAM_LEAVE se rechaza fuera de LOBBY_BUS
    vi.advanceTimersByTime(15_000);
    expect(room.state.phase).toBe("PRE_PURGE");
    send("ana", CLIENT_MESSAGES.TEAM_LEAVE, {});
    expect(clients.get("ana")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "TEAM_LEAVE_REJECTED" }),
    );
  });

  it("AUD-031: throwStone con target fuera de alcance o aliado devuelve null para lanzar al frente y sin target selecciona rival cercano", () => {
    const attacker = makeCombatant("a", { x: 0, y: 0, z: 0, rotY: 0, teamId: "team_1", handItemId: "STONE" });
    const farEnemy = makeCombatant("far", { x: 0, y: 0, z: -20, teamId: "team_2" });
    const ally = makeCombatant("ally", { x: 0, y: 0, z: -2, teamId: "team_1" });
    // Con target lejano (> 8 m) o aliado, throwStone devuelve null para lanzar al frente sin bloquear
    expect(resolveAttackTarget(attacker, [attacker, farEnemy], "far", true)).toBeNull();
    expect(resolveAttackTarget(attacker, [attacker, ally], "ally", true)).toBeNull();

    // En cuerpo a cuerpo sin target explícito (filtrado en crosshairTarget), ignora aliados y selecciona rival al alcance
    const meleeAttacker = makeCombatant("m", { x: 0, y: 0, z: 0, rotY: 0, teamId: "team_1", handItemId: "BOOK" });
    const nearEnemy = makeCombatant("enemy", { x: 0.2, y: 0, z: -1.4, teamId: "team_2" });
    const picked = resolveAttackTarget(meleeAttacker, [meleeAttacker, ally, nearEnemy], undefined, false);
    expect(picked?.sessionId).toBe("enemy");
  });
});
