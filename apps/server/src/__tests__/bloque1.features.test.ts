import type { Client } from "@colyseus/core";
import {
  BUS_AUTO_START_COUNTDOWN_MS,
  BUS_FIRST_READY_WAIT_MS,
  BUS_TRANSIT_DURATION_MS,
  CAMPUS_COLLIDERS,
  CLIENT_MESSAGES,
  MEDKIT_SPAWN_MAX_COUNT,
  MEDKIT_SPAWN_MIN_COUNT,
  NEW_NPC_MODELS,
  NPC_MODELS,
  PLAYER_RADIUS,
  ROOM_CLOSE_CODES,
  SERVER_MESSAGES,
  TEAM_MERGE_TIMEOUT_MS,
  circleIntersectsAABB,
  getMatchBackpackCount,
  spawnPointKey,
} from "@purge/shared";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { adminService, roomHarness, userRepository } from "./roomHarness.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Bloque 1: 7 NPCs nuevos, votación de reclutamiento, modo práctica, headToHead, loot y kick", () => {
  it("genera los 7 NPCs nuevos (20 en total) en spawns válidos sin colisiones ni solapamientos", async () => {
    const { room } = await roomHarness(["ana", "bea"]);
    room.state.phase = "PRE_PURGE";
    (room as unknown as { spawnNpcs: () => void }).spawnNpcs();

    const spawnedNpcs = [...room.state.players.values()].filter((p) => Boolean(p.npcModel));
    expect(spawnedNpcs).toHaveLength(NPC_MODELS.length);
    expect(spawnedNpcs).toHaveLength(20);

    for (const model of NEW_NPC_MODELS) {
      const npc = room.state.players.get(`npc:${model}`);
      expect(npc).toBeDefined();
      expect(npc!.isAlive).toBe(true);
      expect(CAMPUS_COLLIDERS.some((box) => circleIntersectsAABB(npc!.x, npc!.z, PLAYER_RADIUS, box))).toBe(false);
    }

    for (let i = 0; i < spawnedNpcs.length; i += 1) {
      for (let j = i + 1; j < spawnedNpcs.length; j += 1) {
        const dist = Math.hypot(spawnedNpcs[i].x - spawnedNpcs[j].x, spawnedNpcs[i].z - spawnedNpcs[j].z);
        expect(dist).toBeGreaterThanOrEqual(1.5);
      }
    }
  });

  it("recluta NPC en equipo por aprobación (mayoría en equipo de 3, todos en equipo de 2, rechazo/expiración cancelan sin romper el equipo)", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });

    // Caso A: equipo de 2 (ana, bea) — bea (no líder) solicita reclutar NPC -> rechazo de ana cancela y deja equipo intacto; aceptación une al NPC.
    const h2 = await roomHarness(["ana", "bea", "cam"]);
    h2.send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "bea" });
    const mergeId = [...h2.room.state.mergeProposals.keys()][0];
    h2.send("bea", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: mergeId, accept: true });
    const teamId = h2.room.state.players.get("ana")!.teamId;
    expect(teamId).not.toBe("");

    h2.room.state.phase = "PRE_PURGE";
    (h2.room as unknown as { spawnNpcs: () => void }).spawnNpcs();
    const npcA = h2.room.state.players.get("npc:chofer_ruta_2")!;
    const bea = h2.room.state.players.get("bea")!;
    bea.x = 0; bea.z = 0;
    npcA.x = 1; npcA.z = 0;

    // 1) Rechazo en equipo de 2 -> cancela solicitud, NPC libre, equipo intacto
    h2.send("bea", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: npcA.sessionId });
    expect(h2.room.state.mergeProposals.size).toBe(1);
    const prop1 = [...h2.room.state.mergeProposals.values()][0];
    expect(prop1.kind).toBe("NPC_RECRUIT");
    expect(Array.from(prop1.pendingVoterIds)).toEqual(["ana"]);
    h2.send("ana", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: prop1.id, accept: false });
    expect(h2.room.state.mergeProposals.size).toBe(0);
    expect(npcA.teamId).toBe("");
    expect(h2.room.state.players.get("ana")!.teamId).toBe(teamId);
    expect(h2.room.state.players.get("bea")!.teamId).toBe(teamId);

    // 2) Expiración (10 s) -> cancela solicitud y NPC queda libre
    h2.send("bea", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: npcA.sessionId });
    expect(h2.room.state.mergeProposals.size).toBe(1);
    vi.advanceTimersByTime(TEAM_MERGE_TIMEOUT_MS + 100);
    expect(h2.room.state.mergeProposals.size).toBe(0);
    expect(npcA.teamId).toBe("");
    expect(h2.room.state.players.get("ana")!.teamId).toBe(teamId);

    // 3) Aprobación (2/2) -> NPC se une al equipo
    h2.send("bea", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: npcA.sessionId });
    const prop3 = [...h2.room.state.mergeProposals.values()][0];
    h2.send("ana", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: prop3.id, accept: true });
    expect(h2.room.state.mergeProposals.size).toBe(0);
    expect(npcA.teamId).toBe(teamId);

    // Caso B: equipo de 3 (p1, p2, p3) — mayoría (2/3) aprueba de inmediato sin esperar al 3ro
    const h3 = await roomHarness(["p1", "p2", "p3", "p4"]);
    h3.send("p1", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "p2" });
    h3.send("p2", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: [...h3.room.state.mergeProposals.keys()][0], accept: true });
    h3.send("p1", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "p3" });
    const m3 = [...h3.room.state.mergeProposals.keys()][0];
    h3.send("p2", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: m3, accept: true });
    h3.send("p3", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: m3, accept: true });
    const team3Id = h3.room.state.players.get("p1")!.teamId;
    expect(h3.room.state.teams.get(team3Id)!.memberSessionIds).toHaveLength(3);

    h3.room.state.phase = "PRE_PURGE";
    (h3.room as unknown as { spawnNpcs: () => void }).spawnNpcs();
    const npcB = h3.room.state.players.get("npc:variante_rosy")!;
    const p2 = h3.room.state.players.get("p2")!;
    p2.x = 0; p2.z = 0;
    npcB.x = 1; npcB.z = 0;
    h3.send("p2", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: npcB.sessionId });
    const propMaj = [...h3.room.state.mergeProposals.values()][0];
    expect(Array.from(propMaj.pendingVoterIds).sort()).toEqual(["p1", "p3"]);
    // p1 acepta -> p2 + p1 = 2/3 (mayoría) -> aprueba al instante!
    h3.send("p1", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: propMaj.id, accept: true });
    expect(h3.room.state.mergeProposals.size).toBe(0);
    expect(npcB.teamId).toBe(team3Id);
  });

  it("modo individual (ranked=false) inicia con 1 humano, genera >=2 mochilas y 6-8 botiquines, y NO modifica ranking ni headToHead", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });

    const { room, send } = await roomHarness(["solo1"]);
    expect(room.state.ranked).toBe(false);
    send("solo1", CLIENT_MESSAGES.START_MATCH_REQUEST);
    expect(room.state.phase).toBe("BUS_TRANSIT");
    expect(room.state.ranked).toBe(false);

    vi.advanceTimersByTime(BUS_TRANSIT_DURATION_MS + 50);
    expect(room.state.phase).toBe("PRE_PURGE");

    // Verificar escalado de loot en sala: >= max(2, ceil(1/2)) = 2 mochilas y 6..8 botiquines en puntos distintos
    const worldItems = [...room.state.worldItems.values()];
    const backpacks = worldItems.filter((i) => i.isBackpack || i.itemKey === "BACKPACK");
    const medkits = worldItems.filter((i) => i.itemKey === "MEDKIT");
    expect(backpacks.length).toBeGreaterThanOrEqual(getMatchBackpackCount(1));
    expect(medkits.length).toBeGreaterThanOrEqual(MEDKIT_SPAWN_MIN_COUNT);
    expect(medkits.length).toBeLessThanOrEqual(MEDKIT_SPAWN_MAX_COUNT);
    expect(new Set(medkits.map((m) => spawnPointKey(m))).size).toBe(medkits.length);

    // Simula victoria eliminando a todos los NPCs rivales en modo práctica
    room.state.phase = "PURGE_ACTIVE";
    const solo = room.state.players.get("solo1")!;
    const npcs = [...room.state.players.values()].filter((p) => Boolean(p.npcModel));
    for (const extra of npcs.slice(1)) extra.isAlive = false;
    const lastNpc = npcs[0]!;
    lastNpc.hp = 1;
    solo.x = 0; solo.z = 0; solo.rotY = 0;
    lastNpc.x = 0; lastNpc.z = -1;
    solo.handItemId = "CHAIR";
    send("solo1", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: lastNpc.sessionId });
    expect(room.state.phase).toBe("MATCH_END");
    expect(solo.xpGained).toBe(0);

    // Esperar microtasks y verificar que el perfil en ranking NO cambió
    await Promise.resolve();
    const profile = await userRepository.getUserByEmail("solo1@itla.edu.do");
    expect(profile).not.toBeNull();
    expect(profile!.totalPoints).toBe(0);
    expect(profile!.totalKills).toBe(0);
    expect(profile!.wins).toBe(0);
    expect(profile!.matchesPlayed).toBe(0);
    expect(await userRepository.getHeadToHead("solo1@itla.edu.do")).toEqual({});
  });

  it("duelo entre humanos (ranked=true) actualiza ranking global y headToHead y activa cuenta regresiva automática del bus", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });

    const { room, send, clients } = await roomHarness(["alfa", "beta", "gamma"]);
    expect(room.state.ranked).toBe(true);

    // 1 de 3 marca Listo (33% <= 50%): tras 25 s se activa la cuenta regresiva automática de 10 s
    send("alfa", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    expect(room.state.phase).toBe("LOBBY_BUS");
    expect(room.state.phaseEndsAt).toBe(0);
    vi.advanceTimersByTime(BUS_FIRST_READY_WAIT_MS + 100);
    expect(room.state.phase).toBe("LOBBY_BUS");
    expect(room.state.phaseEndsAt).toBeGreaterThan(0);

    // Al transcurrir los 10 s el bus parte automáticamente
    vi.advanceTimersByTime(BUS_AUTO_START_COUNTDOWN_MS + 100);
    expect(room.state.phase).toBe("BUS_TRANSIT");
    expect(room.state.ranked).toBe(true);

    // Pasar a Purga y ejecutar un duelo humano vs humano (alfa elimina a beta y gamma)
    room.state.phase = "PURGE_ACTIVE";
    const alfa = room.state.players.get("alfa")!;
    const beta = room.state.players.get("beta")!;
    const gamma = room.state.players.get("gamma")!;
    alfa.x = 0; alfa.z = 0; alfa.rotY = 0; alfa.handItemId = "CHAIR";
    beta.x = 0; beta.z = -1; beta.hp = 1;
    gamma.x = 0; gamma.z = -1.2; gamma.hp = 1;

    send("alfa", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "beta" });
    expect(beta.isAlive).toBe(false);

    vi.advanceTimersByTime(2000);
    send("alfa", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "gamma" });
    expect(room.state.phase).toBe("MATCH_END");

    // Esperar persistencia asíncrona en InMemoryUserRepository
    await vi.waitFor(async () => {
      const pAlfa = await userRepository.getUserByEmail("alfa@itla.edu.do");
      expect(pAlfa?.wins).toBe(1);
    });

    const pAlfa = await userRepository.getUserByEmail("alfa@itla.edu.do");
    expect(pAlfa!.totalKills).toBe(2);
    expect(pAlfa!.totalPoints).toBe(12);
    expect(pAlfa!.wins).toBe(1);

    const h2hAlfa = await userRepository.getHeadToHead("alfa@itla.edu.do");
    const h2hBeta = await userRepository.getHeadToHead("beta@itla.edu.do");
    expect(h2hAlfa["beta@itla.edu.do"]).toMatchObject({ wins: 1, losses: 0 });
    expect(h2hBeta["alfa@itla.edu.do"]).toMatchObject({ wins: 0, losses: 1 });
    expect(clients.get("alfa")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.HEAD_TO_HEAD_SYNC,
      expect.objectContaining({ records: expect.objectContaining({ "beta@itla.edu.do": expect.objectContaining({ wins: 1, losses: 0 }) }) }),
    );
  });

  it("Kick desconecta inmediatamente al jugador en fase de bus con código 4001 (sin reconexión)", async () => {
    const { room, clients } = await roomHarness(["alfa", "beta"]);
    expect(room.state.phase).toBe("LOBBY_BUS");
    const leaveSpy = vi.fn();
    const betaClient = clients.get("beta")!;
    Object.assign(betaClient, { leave: leaveSpy, ref: {} });
    const allowReconnectSpy = vi.spyOn(room, "allowReconnection");

    const res = adminService.kick({ sessionId: "beta", reason: "Fuiste expulsado de la sala" });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.kickedCount).toBe(1);
    expect(betaClient.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "KICKED", message: "Fuiste expulsado de la sala" }),
    );
    expect(leaveSpy).toHaveBeenCalledWith(ROOM_CLOSE_CODES.KICKED, "Fuiste expulsado de la sala");

    // Al dispararse onLeave tras el kick, NO debe invocar allowReconnection y debe remover al jugador de inmediato
    await room.onLeave(betaClient as Client, false);
    expect(allowReconnectSpy).not.toHaveBeenCalled();
    expect(room.state.players.has("beta")).toBe(false);
  });
});
