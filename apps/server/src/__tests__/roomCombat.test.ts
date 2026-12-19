import {
  CLIENT_MESSAGES,
  MEDKIT_USE_MS,
  REVIVE_COST_POINTS,
  SERVER_MESSAGES,
  TEAM_MERGE_TIMEOUT_MS,
  ZONE_INFIRMARY_ED2,
} from "@purge/shared";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { roomHarness } from "./roomHarness.js";

describe("PurgeRoom: integración del combate y de los equipos", () => {
  it("acredita una sola baja, puntos y victoria a todo el equipo aunque haya caídos", async () => {
    const { room, send, clients } = await roomHarness(["ana", "bea", "cam"]);
    const { players, teams, mergeProposals } = room.state;
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "bea" });
    const proposalId = [...mergeProposals.keys()][0];
    send("bea", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId, accept: true });
    const ana = players.get("ana")!;
    const bea = players.get("bea")!;
    const cam = players.get("cam")!;
    expect(teams.size).toBe(1);
    room.state.phase = "PURGE_ACTIVE";
    ana.handItemId = "CHAIR";
    bea.hp = 1;
    cam.hp = 1;
    cam.z = -1;
    cam.rotY = Math.PI;
    cam.handItemId = "STONE";
    send("cam", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "bea" });
    expect(bea.isAlive).toBe(false);
    expect(cam.pointsEarned).toBe(6);
    expect(room.state.phase).toBe("PURGE_ACTIVE");
    send("ana", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "cam" });
    expect(room.state.phase).toBe("MATCH_END");
    expect(room.state.winnerId).toBe(ana.teamId);
    expect(teams.get(ana.teamId)!.points).toBe(3);
    expect(ana).toMatchObject({ kills: 1, pointsEarned: 3, xpGained: 205, level: 2 });
    expect(bea).toMatchObject({ kills: 0, pointsEarned: 3, xpGained: 130, isAlive: false });
    expect(cam).toMatchObject({ kills: 1, pointsEarned: 6, xpGained: 75, isAlive: false });
    expect(room.state.corpses.size).toBe(2);
    expect(room.state.worldItems.size).toBe(1);
    expect(clients.get("ana")!.send).toHaveBeenCalledWith(SERVER_MESSAGES.COMBAT_FEEDBACK, expect.objectContaining({ kind: "hit" }));
    expect(room.broadcast).toHaveBeenCalledWith(SERVER_MESSAGES.KILL_FEED, expect.objectContaining({ kind: "kill", itemId: "CHAIR" }));
  });

  it("caduca una propuesta de lobby aunque el autobús aún no haya arrancado", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const { room, send } = await roomHarness(["ana", "bea"]);
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "bea" });
    vi.advanceTimersByTime(TEAM_MERGE_TIMEOUT_MS - 1);
    expect(room.state.mergeProposals.size).toBe(1);
    vi.advanceTimersByTime(1);
    expect(room.state.mergeProposals.size).toBe(0);
    expect(room.state.teams.size).toBe(0);
  });

  it("conserva cadáver y loot tras revivir en pausa y canaliza el botiquín sin duplicarlo", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const { room, send, clients } = await roomHarness(["ana", "bea", "cam"]);
    const { players, teams, mergeProposals } = room.state;
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "bea" });
    send("bea", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: [...mergeProposals.keys()][0], accept: true });
    const ana = players.get("ana")!;
    const bea = players.get("bea")!;
    const cam = players.get("cam")!;
    room.state.phase = "PURGE_ACTIVE";
    bea.hp = 1;
    bea.handItemId = "BOOK";
    cam.handItemId = "STONE";
    cam.z = 1;
    send("cam", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "bea" });
    expect(bea.isAlive).toBe(false);

    room.state.phase = "PURGE_PAUSE";
    const team = teams.get(ana.teamId)!;
    team.points = REVIVE_COST_POINTS;
    ana.x = ZONE_INFIRMARY_ED2.min.x + 1;
    ana.z = ZONE_INFIRMARY_ED2.min.z + 1;
    send("ana", CLIENT_MESSAGES.REVIVE_TEAMMATE_REQUEST, { targetSessionId: "bea" });
    expect(team.points).toBe(0);
    expect(bea).toMatchObject({ isAlive: true, inInfirmary: true, handItemId: "", hp: 100, animState: "idle" });
    expect(room.state.corpses.size).toBe(1);
    expect(room.state.worldItems.size).toBe(1);
    expect(ana.revivesDone).toBe(1);
    ana.x = bea.x;
    ana.z = bea.z;
    ana.handItemId = "MEDKIT";
    bea.hp = 50;
    send("ana", CLIENT_MESSAGES.GIVE_MEDKIT, { targetSessionId: "bea" });
    expect(ana.handItemId).toBe("");
    send("bea", CLIENT_MESSAGES.USE_MEDKIT_START);
    send("bea", CLIENT_MESSAGES.DROP_ACTIVE_ITEM);
    vi.advanceTimersByTime(MEDKIT_USE_MS - 1);
    expect(bea).toMatchObject({ handItemId: "MEDKIT", hp: 50, animState: "heal" });
    vi.advanceTimersByTime(1);
    expect(bea).toMatchObject({ handItemId: "", hp: 100, animState: "idle" });
    expect(clients.get("bea")!.send).toHaveBeenCalledWith(SERVER_MESSAGES.COMBAT_FEEDBACK, expect.objectContaining({ kind: "heal", amount: 50 }));
  });

  it("recluta un NPC al instante en Pre-Purga sin quedar esperando voto de red", async () => {
    const { room, send } = await roomHarness(["ana", "bea"]);
    const { players, teams, mergeProposals } = room.state;
    const ana = players.get("ana")!;
    room.state.phase = "PRE_PURGE";
    (room as unknown as { spawnNpcs: () => void }).spawnNpcs();
    const alex = players.get("npc:alex")!;
    expect(alex).toBeDefined();
    ana.x = alex.x + 1;
    ana.z = alex.z;
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: alex.sessionId });
    expect(mergeProposals.size).toBe(0);
    expect(teams.size).toBe(1);
    expect(alex.teamId).toBe(ana.teamId);
    expect(ana.teamId).not.toBe("");
  });

  it("permite curarse desde bolsillo (sin cancelación por input residual) y desde mano con clic izq., rechazando con vida llena", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const { room, send, clients } = await roomHarness(["ana", "bea"]);
    const ana = room.state.players.get("ana")!;
    room.state.phase = "PURGE_ACTIVE";

    // 1) Rechazo con vida al máximo (100/100) sin consumir el botiquín
    ana.hp = 100;
    ana.pocketItemId = "MEDKIT";
    send("ana", CLIENT_MESSAGES.USE_MEDKIT_START);
    expect(ana.healingUntil).toBe(0);
    expect(ana.pocketItemId).toBe("MEDKIT");
    expect(clients.get("ana")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "MEDKIT_START_REJECTED" }),
    );

    // 2) Curación desde bolsillo justo después de enviar input de movimiento residual
    ana.hp = 40;
    ana.handItemId = "BROOM";
    send("ana", CLIENT_MESSAGES.PLAYER_INPUT, { moveX: 0, moveZ: 1, yaw: 0, sprint: false, jump: false, seq: 1 });
    send("ana", CLIENT_MESSAGES.USE_MEDKIT_START);
    expect(ana.animState).toBe("heal");
    expect(ana.healingUntil).toBeGreaterThan(0);
    vi.advanceTimersByTime(MEDKIT_USE_MS);
    expect(ana.hp).toBe(90);
    expect(ana.pocketItemId).toBe("");
    expect(ana.handItemId).toBe("BROOM");

    // 3) Curación desde mano al disparar ATTACK_INTENT (clic izquierdo) con tope maxHp=100
    ana.handItemId = "MEDKIT";
    send("ana", CLIENT_MESSAGES.ATTACK_INTENT, {});
    expect(ana.animState).toBe("heal");
    vi.advanceTimersByTime(MEDKIT_USE_MS);
    expect(ana.hp).toBe(100);
    expect(ana.handItemId).toBe("");
  });

  it("sincroniza animState=run en humano y aliado al esprintar y bloquea reclutar cuando quedan <=2 NPCs libres", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const { room, send, clients } = await roomHarness(["ana", "bea"]);
    const { players } = room.state;
    const ana = players.get("ana")!;
    room.state.phase = "PRE_PURGE";
    (room as unknown as { spawnNpcs: () => void }).spawnNpcs();

    const alex = players.get("npc:alex")!;
    ana.x = 0; ana.z = 0;
    alex.x = 0; alex.z = 2.8;
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: alex.sessionId });
    expect(alex.teamId).toBe(ana.teamId);

    // Humano esprinta -> animState = "run" y en el siguiente tick el aliado también corre ("run")
    send("ana", CLIENT_MESSAGES.PLAYER_INPUT, { moveX: 0, moveZ: 1, yaw: 0, sprint: true, jump: false, seq: 1 });
    vi.advanceTimersByTime(100);
    expect(ana.animState).toBe("run");
    expect(alex.animState).toBe("run");

    // Dejar exactamente 2 NPCs vivos libres (el resto asignados a otro equipo o ya reclutados)
    const freeNpcs = [...players.values()].filter((p) => p.npcModel && !p.teamId);
    for (const extra of freeNpcs.slice(2)) extra.teamId = "team_other";
    const target = freeNpcs[0]!;
    ana.x = target.x + 1; ana.z = target.z;
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: target.sessionId });
    expect(target.teamId).toBe("");
    expect(clients.get("ana")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ message: "Deben quedar al menos 2 NPCs libres en el campus." }),
    );
  });
});
