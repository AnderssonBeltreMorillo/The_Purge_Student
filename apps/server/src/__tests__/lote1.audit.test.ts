import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import net, { type AddressInfo } from "node:net";
import type { Client } from "@colyseus/core";
import { roomHarness, userRepository } from "./roomHarness.js";
import { matchRepository } from "../repositories/index.js";
import type { InMemoryMatchRepository } from "../repositories/MatchRepository.js";
import {
  BASE_HEALTH,
  CAMPUS_COLLIDERS,
  CLIENT_MESSAGES,
  ITEM_IDS,
  ITEMS_CATALOG,
  LOOT_MIN_Y,
  MOVEMENT_TICK_MS,
  NPC_MODELS,
  NPC_ROTATABLE_WEAPONS,
  OWNER_AREA_ATTACK_COOLDOWN_MS,
  PLAYER_RECONNECT_TIMEOUT_S,
  ROOM_CLOSE_CODES,
  SEAT_POINTS,
  SEAT_POINTS_BY_ID,
  SERVER_MESSAGES,
  getNpcRole,
  getNpcWeaponCooldownMs,
  isNpcForbiddenItem,
  isValidEmailFormat,
  npcStats,
  resolveWalkableGroundY,
  sanitizeDisplayName,
  sanitizeYaw,
} from "@purge/shared";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createHttpApp } from "../httpApp.js";
import { InMemoryUserRepository } from "../repositories/UserRepository.js";
import { AdminService, InMemoryGameStateRepository } from "../services/AdminService.js";
import { AuthService } from "../services/AuthService.js";
import { performAttack, performOwnerAreaAttack, type CombatPlayerLike } from "../services/CombatService.js";
import { canPickupDistance, dropPosition, pickupWorldItem } from "../services/InventoryService.js";
import { sendViaSmtp, type MailService } from "../services/MailService.js";
import { applyRevive, type RevivePlayerLike } from "../services/ReviveService.js";
import { toggleSeat, type SeatPlayerLike } from "../services/SeatService.js";
import {
  createMergeProposal,
  resolveMergeProposal,
  voteMergeProposal,
  type MergeProposalLike,
  type TeamLike,
  type TeamPlayerLike,
} from "../services/TeamService.js";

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
    lastAttackAt: 0,
    attackReadyAt: 0,
    healingUntil: 0,
    kills: 0,
    deaths: 0,
    uniqueToolsUsed: [],
    handItemId: "STONE",
    pocketItemId: "",
    hasBackpack: false,
    backpackWeapons: [],
    backpackMedkits: 0,
    outfitId: "default",
    bodyType: "standard",
    hairstyleId: "short",
    skinColor: "light",
    beardId: "none",
    teamId: "",
    immunityUntil: 0,
    pointsEarned: 0,
    ...overrides,
  };
}

async function startSecuredHttpServer(options: { authRateLimitMax?: number; adminEmails?: string } = {}) {
  const repo = new InMemoryUserRepository();
  const gameStateRepo = new InMemoryGameStateRepository();
  const sendSpy = vi.fn(async () => ({ provider: "console" as const }));
  const mail: MailService = { send: sendSpy };
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    AUTH_SECRET: "lote1-test-secret",
    ADMIN_EMAILS: options.adminEmails ?? "admin.test@itla.edu.do",
  };
  const auth = new AuthService({
    userRepository: repo,
    mailService: mail,
    getEnv: () => env,
    codeGenerator: () => "004219",
  });
  const admin = new AdminService({
    authService: auth,
    userRepository: repo,
    gameStateRepository: gameStateRepo,
  });
  const app = createHttpApp({
    authService: auth,
    adminService: admin,
    userRepository: repo,
    authRateLimitMax: options.authRateLimitMax ?? 30,
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  onTestFinished(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { baseUrl, repo, auth, admin, sendSpy };
}

async function otpLogin(baseUrl: string, email: string, displayName: string) {
  const req = await fetch(`${baseUrl}/api/auth/request-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  expect(req.status).toBe(200);
  const ver = await fetch(`${baseUrl}/api/auth/verify-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code: "004219", displayName }),
  });
  expect(ver.status).toBe(200);
  return (await ver.json()) as { token: string; isAdmin: boolean };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Lote 1 Auditoría: Seguridad, Jugabilidad y Persistencia", () => {
  it("AUD-006: dropPosition y canPickupDistance respetan la altura Y entre pisos", () => {
    const f2Seat = SEAT_POINTS.find((s) => s.y >= 4.0)!;
    expect(f2Seat).toBeDefined();
    const dropped = dropPosition({ x: f2Seat.x, y: f2Seat.y, z: f2Seat.z }, 0.25, 0);
    const expectedFloorY = resolveWalkableGroundY(dropped.x, f2Seat.y + 0.4, dropped.z);
    expect(expectedFloorY).toBeGreaterThanOrEqual(4.0);
    expect(dropped.y).toBeCloseTo(expectedFloorY + LOOT_MIN_Y, 2);

    // Un jugador en Piso 1 debajo del punto no puede recoger el objeto del Piso 2
    expect(canPickupDistance({ x: dropped.x, y: 0.08, z: dropped.z }, dropped)).toBe(false);
    // Un jugador en el mismo piso sí puede recogerlo
    expect(canPickupDistance({ x: dropped.x, y: expectedFloorY, z: dropped.z }, dropped)).toBe(true);

    const floor1Player = {
      sessionId: "p1",
      x: dropped.x,
      y: 0.08,
      z: dropped.z,
      rotY: 0,
      handItemId: "",
      pocketItemId: "",
      hasBackpack: false,
      backpackWeapons: [],
      backpackMedkits: 0,
    };
    const rejected = pickupWorldItem(floor1Player, {
      id: "w_f2",
      itemKey: "STONE",
      x: dropped.x,
      y: dropped.y,
      z: dropped.z,
      isBackpack: false,
    });
    expect(rejected.ok).toBe(false);
  });

  it("AUD-007: abandono en BUS_TRANSIT Ranked cancela el tránsito y vuelve a LOBBY_BUS no-Ranked", async () => {
    vi.useFakeTimers();
    const { room, send, leave } = await roomHarness(["ana", "bea"]);
    send("ana", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    send("bea", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });

    expect(room.state.phase).toBe("BUS_TRANSIT");
    expect(room.state.ranked).toBe(true);

    leave("bea");
    expect(room.state.phase).toBe("LOBBY_BUS");
    expect(room.state.ranked).toBe(false);
  });

  it("AUD-008 & AUD-040: eliminados que salen antes de MATCH_END conservan muerte/XP en Ranked y applyMatchResult es idempotente", async () => {
    const { room, send, leave } = await roomHarness(["ana", "bea", "cam"]);
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "bea" });
    const propId = [...room.state.mergeProposals.keys()][0];
    send("bea", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: propId, accept: true });

    const ana = room.state.players.get("ana")!;
    const bea = room.state.players.get("bea")!;
    const cam = room.state.players.get("cam")!;
    room.state.ranked = true;
    room.state.phase = "PURGE_ACTIVE";
    bea.hp = 1;
    cam.z = -1;
    cam.rotY = Math.PI;
    cam.handItemId = "STONE";
    ana.handItemId = "CHAIR";
    cam.hp = 1;

    send("cam", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "bea" });
    expect(bea.isAlive).toBe(false);
    expect(bea.deaths).toBe(1);

    // Bea sale eliminada antes de MATCH_END
    leave("bea");

    // Ana elimina a Cam y termina la partida
    send("ana", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "cam" });
    expect(room.state.phase).toBe("MATCH_END");

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const beaSaved = await userRepository.getUserByEmail("bea@itla.edu.do");
    expect(beaSaved).not.toBeNull();
    expect(beaSaved!.totalDeaths).toBe(1);
    expect(beaSaved!.matchesPlayed).toBe(1);

    // Idempotencia ante reintento con mismo matchId
    await userRepository.applyMatchResult({
      matchId: "dup-check-1",
      userId: beaSaved!.userId,
      email: beaSaved!.email,
      xpGained: 50,
      kills: 1,
      deaths: 0,
      pointsEarned: 3,
      revivesDone: 0,
      teamsFormedCount: 0,
      uniqueToolsUsed: ["STONE"],
      won: false,
    });
    await userRepository.applyMatchResult({
      matchId: "dup-check-1",
      userId: beaSaved!.userId,
      email: beaSaved!.email,
      xpGained: 50,
      kills: 1,
      deaths: 0,
      pointsEarned: 3,
      revivesDone: 0,
      teamsFormedCount: 0,
      uniqueToolsUsed: ["STONE"],
      won: false,
    });
    const afterDup = await userRepository.getUserByEmail("bea@itla.edu.do");
    expect(afterDup!.matchesPlayed).toBe(2);
    expect(afterDup!.totalKills).toBe(1);

    const memMatches = (matchRepository as InMemoryMatchRepository).matches;
    expect(memMatches.at(-1)?.totalPlayers).toBe(3);
  });

  it("AUD-009: cancelar propuesta con NPC al iniciar Purga Activa disuelve equipos huérfanos de 1 jugador", async () => {
    vi.stubEnv("ADMIN_EMAILS", "ana@itla.edu.do");
    vi.stubEnv("ALLOW_DEBUG_COMMANDS", "true");
    const { room, send } = await roomHarness(["ana", "bea", "cam"]);
    room.state.phase = "PRE_PURGE";
    (room as unknown as { spawnNpcs: () => void }).spawnNpcs();

    // team_1 = [ana, bea]
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "bea" });
    const mergeId = [...room.state.mergeProposals.keys()][0];
    send("bea", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: mergeId, accept: true });
    expect(room.state.players.get("ana")!.teamId).not.toBe("");

    // cam recluta a un NPC libre cercano -> team_2 = [cam, npc]
    const ana = room.state.players.get("ana")!;
    const cam = room.state.players.get("cam")!;
    cam.x = ana.x;
    cam.y = ana.y;
    cam.z = ana.z - 1.5;
    const freeNpc = [...room.state.players.values()].find((p) => p.npcModel && !p.teamId)!;
    freeNpc.x = cam.x;
    freeNpc.y = cam.y;
    freeNpc.z = cam.z - 1.5;
    send("cam", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: freeNpc.sessionId });
    expect(freeNpc.teamId).not.toBe("");

    // ana solicita fusión de team_1 con team_2 (que contiene NPC), bea rechaza quedando ana sola en team_1
    send("ana", CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId: "cam" });
    const npcMergeId = [...room.state.mergeProposals.keys()][0];
    send("bea", CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId: npcMergeId, accept: false });
    expect(room.state.players.get("bea")!.teamId).toBe("");
    expect(room.state.players.get("ana")!.teamId).not.toBe("");
    expect(room.state.mergeProposals.size).toBe(1);

    // Al iniciar PURGE_ACTIVE, groupFreeNpcsForPurge cancela la propuesta NPC y disuelve el equipo de 1 jugador
    send("ana", CLIENT_MESSAGES.DEBUG_START_PURGE);
    expect(room.state.phase).toBe("PURGE_ACTIVE");
    expect(room.state.mergeProposals.size).toBe(0);
    expect(room.state.players.get("ana")!.teamId).toBe("");
  });

  it("AUD-010: magic_area no atraviesa muros sólidos, pisos ni puede usarse esquivando", () => {
    const wall = CAMPUS_COLLIDERS.find((b) => b.min.y < 1.0 && b.max.y >= 2.2 && b.max.x - b.min.x >= 3)!;
    expect(wall).toBeDefined();
    const wx = (wall.min.x + wall.max.x) / 2;

    const owner = makeCombatant("owner", {
      x: wx,
      y: 0,
      z: wall.min.z - 0.8,
      allowUnarmedMagic: true,
    });
    const behindWall = makeCombatant("victim_wall", {
      x: wx,
      y: 0,
      z: wall.max.z + 0.8,
    });
    const upstairs = makeCombatant("victim_f2", {
      x: wx,
      y: 4.28,
      z: wall.min.z - 0.8,
    });
    const sameFloor = makeCombatant("victim_ok", {
      x: wx + 1.5,
      y: 0,
      z: wall.min.z - 0.8,
    });

    const outcome = performOwnerAreaAttack({
      phase: "PURGE_ACTIVE",
      attacker: owner,
      targets: [behindWall, upstairs, sameFloor],
      now: 10_000,
      allowExclusive: true,
      nextDroppedItemId: (s) => `drop_${s}`,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.hits.map((h) => h.target.sessionId)).toEqual(["victim_ok"]);
    expect(behindWall.hp).toBe(100);
    expect(upstairs.hp).toBe(100);
    expect(sameFloor.hp).toBeLessThan(100);

    // Bloqueado mientras el atacante esquiva
    const dodgingOwner = makeCombatant("owner2", { dodgeUntil: 20_000, allowUnarmedMagic: true });
    const blocked = performOwnerAreaAttack({
      phase: "PURGE_ACTIVE",
      attacker: dodgingOwner,
      targets: [sameFloor],
      now: 19_500,
      allowExclusive: true,
      nextDroppedItemId: (s) => s,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("DODGING");
    expect(OWNER_AREA_ATTACK_COOLDOWN_MS).toBeGreaterThan(0);
  });

  it("AUD-011: esquive rechaza en el aire, aplica gravedad si sale de losa, bloquea ataque y limpia al sentarse", async () => {
    vi.useFakeTimers();
    const { room, send, clients } = await roomHarness(["p1", "p2"]);
    room.state.phase = "PURGE_ACTIVE";
    const p1 = room.state.players.get("p1")!;

    // No permite esquivar en el aire
    p1.grounded = false;
    p1.y = 1.5;
    send("p1", CLIENT_MESSAGES.DODGE_INTENT, {});
    expect(p1.dodge).toBe(false);
    expect(clients.get("p1")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "DODGE_REJECTED" }),
    );

    // Esquivando en altura elevada desciende por gravedad al salir de soporte
    p1.x = 0;
    p1.z = 0;
    p1.y = 2.0;
    p1.velocityY = 0;
    p1.grounded = true;
    send("p1", CLIENT_MESSAGES.DODGE_INTENT, {});
    expect(p1.dodge).toBe(true);
    vi.advanceTimersByTime(MOVEMENT_TICK_MS * 3);
    expect(p1.y).toBeLessThan(2.0);

    // performAttack bloqueado mientras attacker.dodgeUntil > now
    const attacker = makeCombatant("a", { dodgeUntil: 5_000 });
    const victim = makeCombatant("v", { z: -1.2 });
    const atkRes = performAttack({
      phase: "PURGE_ACTIVE",
      attacker,
      target: victim,
      now: 4_800,
      nextDroppedItemId: (s) => s,
    });
    expect(atkRes.ok).toBe(false);
    expect(atkRes.reason).toMatch(/esquivas/i);

    // Sentarse reinicia dodgeUntil
    const seat = SEAT_POINTS[0];
    const sitter: SeatPlayerLike = {
      sessionId: "p1",
      x: seat.x,
      y: seat.y,
      z: seat.z,
      rotY: 0,
      velocityY: 0,
      grounded: true,
      isAlive: true,
      healingUntil: 0,
      crouch: false,
      dodge: true,
      dodgeUntil: 99_999,
      seatedSeatId: "",
      animState: "idle",
    };
    const seatRes = toggleSeat({ player: sitter, occupiedSeats: new Map(), requestedSeatId: seat.id });
    expect(seatRes.ok).toBe(true);
    expect(sitter.dodgeUntil).toBe(0);
  });

  it("AUD-026: SEAT_POINTS_BY_ID resiste claves de prototipo ('toString') y reconexión bloquea baneados y mantenimiento", async () => {
    expect(SEAT_POINTS_BY_ID["toString"]).toBeUndefined();
    expect(SEAT_POINTS_BY_ID["constructor"]).toBeUndefined();

    const p: SeatPlayerLike = {
      sessionId: "p1",
      x: 0,
      y: 0,
      z: 0,
      rotY: 0,
      velocityY: 0,
      grounded: true,
      isAlive: true,
      healingUntil: 0,
      crouch: false,
      dodge: false,
      seatedSeatId: "",
      animState: "idle",
    };
    const res = toggleSeat({ player: p, occupiedSeats: new Map(), requestedSeatId: "toString" });
    expect(res.ok).toBe(false);
    expect(res.code).toBe("SEAT_NOT_FOUND");

    // Reconexión rechaza a usuario baneado mientras estuvo desconectado
    const { room } = await roomHarness(["ana", "bea"]);
    room.state.phase = "PURGE_ACTIVE";
    const anaClient = {
      sessionId: "ana",
      ref: {},
      send: vi.fn(),
      leave: vi.fn(),
    } as unknown as Client;
    vi.spyOn(room, "allowReconnection").mockResolvedValue(anaClient);
    await userRepository.setBanStatus("ana@itla.edu.do", { banned: true, banReason: "Fraude" });

    await room.onLeave(anaClient, false);
    expect(anaClient.leave).toHaveBeenCalledWith(
      ROOM_CLOSE_CODES.BANNED,
      expect.stringMatching(/suspendida/i),
    );
    expect(room.state.players.has("ana")).toBe(false);
    expect(PLAYER_RECONNECT_TIMEOUT_S).toBe(30);
  });

  it("AUD-027: bloquea '/' e inyección en correos, IDOR en /api/users/:userId, rate-limit IP y TOCTOU OTP", async () => {
    expect(isValidEmailFormat("20200001/sub@itla.edu.do")).toBe(false);
    expect(isValidEmailFormat("a/b@itla.edu.do")).toBe(false);
    expect(isValidEmailFormat("20200001\\x@itla.edu.do")).toBe(false);
    expect(isValidEmailFormat("__proto__@itla.edu.do")).toBe(false);
    expect(isValidEmailFormat("a..b@itla.edu.do")).toBe(false);
    expect(isValidEmailFormat("20200001@itla.edu.do")).toBe(true);

    const { baseUrl, auth, sendSpy } = await startSecuredHttpServer({ authRateLimitMax: 4 });
    const aLogin = await otpLogin(baseUrl, "student.a@itla.edu.do", "Student A");
    const bLogin = await otpLogin(baseUrl, "student.b@itla.edu.do", "Student B");
    const adminLogin = await otpLogin(baseUrl, "admin.test@itla.edu.do", "Admin Test");

    // IDOR: A no puede leer perfil de B
    const idorRes = await fetch(`${baseUrl}/api/users/${encodeURIComponent("student.b@itla.edu.do")}`, {
      headers: { Authorization: `Bearer ${aLogin.token}` },
    });
    expect(idorRes.status).toBe(403);

    // Propietario sí puede leer su perfil
    const selfRes = await fetch(`${baseUrl}/api/users/${encodeURIComponent("student.a@itla.edu.do")}`, {
      headers: { Authorization: `Bearer ${aLogin.token}` },
    });
    expect(selfRes.status).toBe(200);
    expect(bLogin.token.length).toBeGreaterThan(0);

    // Admin también puede inspeccionar perfiles
    const adminRes = await fetch(`${baseUrl}/api/users/${encodeURIComponent("student.b@itla.edu.do")}`, {
      headers: { Authorization: `Bearer ${adminLogin.token}` },
    });
    expect(adminRes.status).toBe(200);

    // Path con '/' URL-encoded responde 400
    const badPathRes = await fetch(`${baseUrl}/api/users/${encodeURIComponent("bad/path@itla.edu.do")}`, {
      headers: { Authorization: `Bearer ${adminLogin.token}` },
    });
    expect(badPathRes.status).toBe(400);

    // TOCTOU en auth.requestCode: 2 llamadas concurrentes envían solo 1 correo y la 2da devuelve 429
    sendSpy.mockClear();
    const [r1, r2] = await Promise.all([
      auth.requestCode("toctou@itla.edu.do", 50_000),
      auth.requestCode("toctou@itla.edu.do", 50_001),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 429]);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Rate-limit por IP en /api/auth/request-code (max 4, ya se usaron 3 en los logins)
    const rlOk = await fetch(`${baseUrl}/api/auth/request-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "rate1@itla.edu.do" }),
    });
    expect(rlOk.status).toBe(200);

    const rlBlocked = await fetch(`${baseUrl}/api/auth/request-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "rate2@itla.edu.do" }),
    });
    expect(rlBlocked.status).toBe(429);
    expect(rlBlocked.headers.get("Retry-After")).toBeTruthy();
  });

  it("AUD-028: compañeros muertos en MERGE no votan ni son expulsados por timeout y permanecen unidos al equipo", () => {
    const players = new Map<string, TeamPlayerLike>([
      ["A", { sessionId: "A", teamId: "team_1", isAlive: true, immunityUntil: 0, teamsFormedCount: 0 }],
      ["A_dead", { sessionId: "A_dead", teamId: "team_1", isAlive: false, immunityUntil: 0, teamsFormedCount: 0 }],
      ["C", { sessionId: "C", teamId: "team_2", isAlive: true, immunityUntil: 0, teamsFormedCount: 0 }],
      ["C_dead", { sessionId: "C_dead", teamId: "team_2", isAlive: false, immunityUntil: 0, teamsFormedCount: 0 }],
    ]);
    const teams = new Map<string, TeamLike>([
      ["team_1", { id: "team_1", teamNumber: 1, name: "Equipo #1", points: 3, memberSessionIds: ["A", "A_dead"] }],
      ["team_2", { id: "team_2", teamNumber: 2, name: "Equipo #2", points: 3, memberSessionIds: ["C", "C_dead"] }],
    ]);
    const proposals = new Map<string, MergeProposalLike>();

    const created = createMergeProposal({
      proposals,
      teams,
      players,
      requesterSessionId: "A",
      targetSessionId: "C",
      now: 1000,
    });
    expect(created.ok).toBe(true);
    const prop = created.value!;
    expect(prop.pendingVoterIds).toEqual(["C"]);

    expect(voteMergeProposal({ proposals, teams, players, now: 1200, proposalId: prop.id, voterSessionId: "C", accept: true }).ok).toBe(true);
    const res = resolveMergeProposal({ teams, players, proposal: prop, now: 1300, phase: "PURGE_PAUSE" });
    expect(res.mergedTeamId).toBe("team_3");
    expect(prop.rejectedIds).toEqual([]);
    expect(teams.get("team_3")!.memberSessionIds.sort()).toEqual(["A", "A_dead", "C", "C_dead"]);
    expect(players.get("A_dead")!.teamId).toBe("team_3");
    expect(players.get("C_dead")!.teamId).toBe("team_3");
  });

  it("AUD-029: jerarquía de 6 roles intacta, rotación sin mochilas/botiquines y TTK 1v1 >= 10 s con cualquier arma", () => {
    expect(NPC_ROTATABLE_WEAPONS.length).toBeGreaterThanOrEqual(8);
    expect(NPC_ROTATABLE_WEAPONS.every((id) => !isNpcForbiddenItem(id) && ITEMS_CATALOG[id].damage <= 25)).toBe(true);

    // Jerarquía exacta de HP y multiplicadores de daño
    const serviceNpc = NPC_MODELS.find((m) => getNpcRole(m) === "service")!;
    const coordNpc = NPC_MODELS.find((m) => getNpcRole(m) === "coordinator")!;
    const teacherNpc = NPC_MODELS.find((m) => getNpcRole(m) === "teacher")!;
    const driverNpc = NPC_MODELS.find((m) => getNpcRole(m) === "driver")!;
    expect(getNpcRole("rosy_navarro")).toBe("rosy");
    expect(npcStats("rosy_navarro", "")).toMatchObject({ hp: 220, damageMultiplier: 1.0 });
    expect(npcStats(serviceNpc, "")).toMatchObject({ hp: 170, damageMultiplier: 0.75 });
    expect(npcStats(coordNpc, "")).toMatchObject({ hp: 150, damageMultiplier: 1.2 });
    expect(npcStats(teacherNpc, "")).toMatchObject({ hp: 105, damageMultiplier: 1.2 });
    expect(npcStats("rector_jimmy", "")).toMatchObject({ hp: 105, damageMultiplier: 1.5 });
    expect(npcStats(driverNpc, "")).toMatchObject({ hp: 85, damageMultiplier: 1.0 });

    for (const model of NPC_MODELS) {
      const stats = npcStats(model, "");
      for (const itemId of ITEM_IDS) {
        const item = ITEMS_CATALOG[itemId];
        if (item.kind !== "WEAPON") continue;
        const dmg = Math.max(1, Math.round(item.damage * stats.damageMultiplier));
        const cd = getNpcWeaponCooldownMs(model, "", itemId);
        const hits = Math.max(1, Math.ceil(BASE_HEALTH / dmg));
        const ttk = Math.max(1, hits - 1) * cd;
        expect(ttk).toBeGreaterThanOrEqual(10_000);
      }
    }
  });

  it("AUD-030: revivir NPC aliado en Enfermería restaura el maxHp de su rol", () => {
    const team = { id: "team_1", points: 10, memberSessionIds: ["rescuer", "npc_rosy"] };
    const rescuer: RevivePlayerLike = {
      sessionId: "rescuer",
      teamId: "team_1",
      x: 0,
      y: 0,
      z: 0,
      hp: 100,
      maxHp: 100,
      isAlive: true,
      revivesDone: 0,
      handItemId: "",
      pocketItemId: "",
      hasBackpack: false,
      backpackWeapons: [],
      backpackMedkits: 0,
    };
    const target: RevivePlayerLike = {
      ...rescuer,
      sessionId: "npc_rosy",
      npcModel: "rosy_navarro",
      isAlive: false,
      hp: 0,
      maxHp: 220,
    };

    applyRevive({ rescuer, target, team });
    expect(target.maxHp).toBe(220);
    expect(target.hp).toBe(220);
  });

  it("AUD-041, AUD-042, AUD-043 & AUD-048: ranking sin baneados, playersCount solo humanos, esquive NPC, mantenimiento Ranked y endurecimiento HTTP/SMTP", async () => {
    // 1) Ranking excluye cuentas baneadas + seguridad HTTP + JSON malformado + sin fuga 500
    const { baseUrl, repo, admin } = await startSecuredHttpServer();
    await repo.getOrCreateByEmail({ email: "clean1@itla.edu.do", displayName: "Clean One" });
    await repo.getOrCreateByEmail({ email: "banned1@itla.edu.do", displayName: "Banned One" });
    await repo.applyMatchResult({
      userId: "clean1@itla.edu.do",
      email: "clean1@itla.edu.do",
      xpGained: 100,
      kills: 2,
      deaths: 0,
      pointsEarned: 6,
      revivesDone: 0,
      teamsFormedCount: 0,
      uniqueToolsUsed: ["STONE"],
      won: true,
    });
    await repo.applyMatchResult({
      userId: "banned1@itla.edu.do",
      email: "banned1@itla.edu.do",
      xpGained: 999,
      kills: 20,
      deaths: 0,
      pointsEarned: 60,
      revivesDone: 0,
      teamsFormedCount: 0,
      uniqueToolsUsed: ["CHAIR"],
      won: true,
    });
    await repo.setBanStatus("banned1@itla.edu.do", { banned: true, banReason: "Hack" });

    const lb = await repo.getLeaderboard(10, "clean1@itla.edu.do");
    expect(lb.entries.map((e) => e.email)).toEqual(["clean1@itla.edu.do"]);

    const badJsonRes = await fetch(`${baseUrl}/api/auth/request-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(badJsonRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(badJsonRes.headers.get("X-Powered-By")).toBeNull();

    // Sin fuga de mensaje interno en 500
    vi.spyOn(admin, "getGameState").mockRejectedValueOnce(new Error("SENSITIVE_DB_URI_PASSWORD"));
    const err500 = await fetch(`${baseUrl}/api/game-state`);
    expect(err500.status).toBe(500);
    expect(await err500.text()).not.toContain("SENSITIVE_DB_URI_PASSWORD");

    // 2) playersCount solo cuenta humanos, esquive contra NPC emite feedback, reset attackStyle y mantenimiento anula Ranked
    vi.useFakeTimers();
    const { room, send, clients } = await roomHarness(["ana", "bea"]);
    room.state.phase = "PRE_PURGE";
    room.state.ranked = true;
    (room as unknown as { spawnNpcs: () => void }).spawnNpcs();
    (room as unknown as { syncPlayersCount: () => void }).syncPlayersCount();
    expect(room.state.playersCount).toBe(2);

    // Feedback al esquivar un ataque de NPC en Purga Activa (Plazoleta Central despejada)
    const ana = room.state.players.get("ana")!;
    const bea = room.state.players.get("bea")!;
    room.state.phase = "PURGE_ACTIVE";
    bea.x = -55;
    bea.z = 147;
    ana.x = -26;
    ana.y = 0;
    ana.z = 32;
    ana.rotY = 0;
    const npcHostile = room.state.players.get("npc:chofer")!;
    npcHostile.x = ana.x;
    npcHostile.y = 0;
    npcHostile.z = ana.z - 0.9;
    npcHostile.handItemId = "CHAIR";
    npcHostile.attackReadyAt = 0;
    (room as unknown as { tickNpcs: (n: number) => void }).tickNpcs(Date.now());
    vi.advanceTimersByTime(1200);
    npcHostile.x = ana.x;
    npcHostile.z = ana.z - 0.9;
    npcHostile.attackReadyAt = 0;
    send("ana", CLIENT_MESSAGES.DODGE_INTENT, {});
    expect(ana.dodge).toBe(true);
    (room as unknown as { tickNpcs: (n: number) => void }).tickNpcs(Date.now());
    expect(clients.get("ana")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.COMBAT_FEEDBACK,
      expect.objectContaining({ kind: "pickup", message: "¡Esquivado!" }),
    );
    vi.useRealTimers();

    // Mantenimiento cancela partida Ranked activa
    const disconnected = room.disconnectNonAdmins("Mantenimiento", (e) => e === "ana@itla.edu.do");
    expect(disconnected).toBe(1);
    expect(room.state.ranked).toBe(false);

    // resetMatchToLobby restablece attackStyle a "melee"
    ana.attackStyle = "magic_area";
    (room as unknown as { resetMatchToLobby: () => void }).resetMatchToLobby();
    expect(ana.attackStyle).toBe("melee");

    // 3) sanitizeYaw y sanitizeDisplayName BiDi
    expect(sanitizeYaw(Math.PI * 3, 0)).toBeCloseTo(Math.PI, 4);
    expect(sanitizeYaw(1e300, 0.5)).toBe(0.5);
    expect(sanitizeDisplayName("Ana\u202EMalo")).toBe("AnaMalo");

    // 4) sendViaSmtp rechaza servidor sin STARTTLS cuando explicitStartTls=true
    const fakeServer = net.createServer((sock) => {
      sock.write("220 fake-smtp ESMTP\r\n");
      sock.on("data", () => {
        sock.write("250-fake-smtp\r\n250 AUTH PLAIN LOGIN\r\n");
      });
    });
    await new Promise<void>((resolve) => fakeServer.listen(0, "127.0.0.1", () => resolve()));
    onTestFinished(async () => {
      await new Promise<void>((resolve) => fakeServer.close(() => resolve()));
    });
    const smtpAddr = fakeServer.address() as AddressInfo;
    expect(fakeServer instanceof EventEmitter).toBe(true);
    await expect(
      sendViaSmtp(
        { host: "127.0.0.1", port: smtpAddr.port, secure: false, explicitStartTls: true, user: "u", pass: "p" },
        { email: "noreply@itla.edu.do" },
        { to: "20200001@itla.edu.do", subject: "Test", text: "123456" },
      ),
    ).rejects.toThrow(/STARTTLS/i);
  });
});
