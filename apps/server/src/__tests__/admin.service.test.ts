import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Client } from "@colyseus/core";
import { SERVER_MESSAGES } from "@purge/shared";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createHttpApp } from "../httpApp.js";
import { userRepository } from "../repositories/index.js";
import { InMemoryUserRepository } from "../repositories/UserRepository.js";
import { PurgeRoom } from "../rooms/PurgeRoom.js";
import { AdminService, InMemoryGameStateRepository, adminService } from "../services/AdminService.js";
import { AuthService, authService } from "../services/AuthService.js";
import type { MailService } from "../services/MailService.js";

vi.mock("../repositories/index.js", async () => {
  const { InMemoryMatchRepository } = await import("../repositories/MatchRepository.js");
  const { InMemoryUserRepository: MemUsers } = await import("../repositories/UserRepository.js");
  return { matchRepository: new InMemoryMatchRepository(), userRepository: new MemUsers() };
});

const silentMail: MailService = {
  async send() {
    return { provider: "console" };
  },
};

afterEach(async () => {
  vi.unstubAllEnvs();
  authService.clearState();
  await adminService.resetStateForTests();
  if ("clear" in userRepository && typeof userRepository.clear === "function") {
    userRepository.clear();
  }
});

async function startTestHttpServer(options: { adminEmails?: string } = {}) {
  const repo = new InMemoryUserRepository();
  const gameStateRepo = new InMemoryGameStateRepository();
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    AUTH_SECRET: "test-auth-secret-key",
    ...(options.adminEmails !== undefined ? { ADMIN_EMAILS: options.adminEmails } : {}),
  };
  const auth = new AuthService({
    userRepository: repo,
    mailService: silentMail,
    getEnv: () => env,
    codeGenerator: () => "123456",
  });
  const admin = new AdminService({
    authService: auth,
    userRepository: repo,
    gameStateRepository: gameStateRepo,
  });
  const app = createHttpApp({ authService: auth, adminService: admin, userRepository: repo });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  onTestFinished(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { baseUrl, repo, gameStateRepo, auth, admin };
}

async function loginViaOtp(baseUrl: string, email: string, displayName: string) {
  const req = await fetch(`${baseUrl}/api/auth/request-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  expect(req.status).toBe(200);
  const ver = await fetch(`${baseUrl}/api/auth/verify-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code: "123456", displayName }),
  });
  expect(ver.status).toBe(200);
  return (await ver.json()) as { token: string; isAdmin: boolean; profile: { email: string; matricula: string } };
}

describe("Panel Director de Juego (AdminService + /api/admin/* + PurgeRoom)", () => {
  it("fail-closed: con ADMIN_EMAILS vacío nadie es admin (isAdmin: false y 403 en /api/admin/*) y sin token responde 401", async () => {
    const { baseUrl } = await startTestHttpServer({ adminEmails: "" });

    // 401 sin token
    const noToken = await fetch(`${baseUrl}/api/admin/status`);
    expect(noToken.status).toBe(401);

    // Logueado como estudiante válido -> isAdmin debe ser false y no exponer ADMIN_EMAILS
    const login = await loginViaOtp(baseUrl, "admin.test@itla.edu.do", "Admin Test");
    expect(login.isAdmin).toBe(false);
    expect(JSON.stringify(login)).not.toContain("ADMIN_EMAILS");

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${login.token}` },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { isAdmin: boolean };
    expect(me.isAdmin).toBe(false);

    for (const [method, path, body] of [
      ["GET", "/api/admin/status", undefined],
      ["POST", "/api/admin/game-state", { gameEnabled: false }],
      ["POST", "/api/admin/announce", { message: "Hola" }],
      ["POST", "/api/admin/kick", { email: "student.test@itla.edu.do" }],
      ["POST", "/api/admin/ban", { email: "student.test@itla.edu.do" }],
      ["POST", "/api/admin/unban", { email: "student.test@itla.edu.do" }],
    ] as const) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${login.token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(res.status).toBe(403);
    }
  });

  it("permite acceso solo al correo exacto en ADMIN_EMAILS con matrícula coincidente y devuelve 403 a otros usuarios", async () => {
    const { baseUrl, auth } = await startTestHttpServer({ adminEmails: "  ADMIN.TEST@itla.edu.do , director.test@itla.edu.do " });

    const adminLogin = await loginViaOtp(baseUrl, "admin.test@itla.edu.do", "Director");
    const studentLogin = await loginViaOtp(baseUrl, "student.test@itla.edu.do", "Estudiante");
    const lookalikeLogin = await loginViaOtp(baseUrl, "admin.test2@itla.edu.do", "Similar");

    expect(adminLogin.isAdmin).toBe(true);
    expect(studentLogin.isAdmin).toBe(false);
    expect(lookalikeLogin.isAdmin).toBe(false);

    const studentAdminRes = await fetch(`${baseUrl}/api/admin/status`, {
      headers: { Authorization: `Bearer ${studentLogin.token}` },
    });
    expect(studentAdminRes.status).toBe(403);

    const lookalikeAdminRes = await fetch(`${baseUrl}/api/admin/status`, {
      headers: { Authorization: `Bearer ${lookalikeLogin.token}` },
    });
    expect(lookalikeAdminRes.status).toBe(403);

    // Token con matrícula alterada respecto al prefijo del correo -> rechazado (401)
    const mismatchedToken = auth.issueSessionToken({
      userId: "admin.test@itla.edu.do",
      email: "admin.test@itla.edu.do",
      matricula: "otra.matricula",
    });
    const mismatchedRes = await fetch(`${baseUrl}/api/admin/status`, {
      headers: { Authorization: `Bearer ${mismatchedToken}` },
    });
    expect(mismatchedRes.status).toBe(401);

    // Admin exacto -> 200
    const adminRes = await fetch(`${baseUrl}/api/admin/status`, {
      headers: { Authorization: `Bearer ${adminLogin.token}` },
    });
    expect(adminRes.status).toBe(200);
    const status = (await adminRes.json()) as { gameEnabled: boolean; connectedPlayers: unknown[]; bannedAccounts: unknown[] };
    expect(status.gameEnabled).toBe(true);
    expect(Array.isArray(status.connectedPlayers)).toBe(true);
    expect(Array.isArray(status.bannedAccounts)).toBe(true);
  });

  it("rechaza con 400 kick y ban contra una cuenta en ADMIN_EMAILS", async () => {
    const { baseUrl, admin } = await startTestHttpServer({ adminEmails: "admin.test@itla.edu.do" });
    const adminLogin = await loginViaOtp(baseUrl, "admin.test@itla.edu.do", "Director");

    const kickAdmin = await fetch(`${baseUrl}/api/admin/kick`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminLogin.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin.test@itla.edu.do", reason: "prueba" }),
    });
    expect(kickAdmin.status).toBe(400);

    const banAdmin = await fetch(`${baseUrl}/api/admin/ban`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminLogin.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin.test@itla.edu.do", reason: "prueba" }),
    });
    expect(banAdmin.status).toBe(400);

    // También si se intenta apuntar por sessionId de un admin conectado
    const fakeRoom = {
      roomId: "r1",
      getConnectedPlayers: () => [{
        roomId: "r1", sessionId: "s-admin", displayName: "Director", email: "admin.test@itla.edu.do",
        matricula: "admin.test", teamId: "", hp: 100, maxHp: 100, isAlive: true, kills: 0,
      }],
      broadcastAnnouncement: vi.fn(),
      kickClient: vi.fn(() => 0),
      disconnectNonAdmins: vi.fn(() => 0),
    };
    admin.registerRoom(fakeRoom);
    const kickBySid = await fetch(`${baseUrl}/api/admin/kick`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminLogin.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s-admin" }),
    });
    expect(kickBySid.status).toBe(400);
    expect(fakeRoom.kickClient).not.toHaveBeenCalled();
  });

  it("bloquea salas para no-admin con gameEnabled=false (permitiendo admin), entrega announce y ejecuta kick/ban/unban persistidos", async () => {
    vi.stubEnv("ADMIN_EMAILS", "admin.test@itla.edu.do");
    vi.stubEnv("AUTH_SECRET", "test-room-admin-secret");

    const room = new PurgeRoom();
    vi.spyOn(room, "lock").mockResolvedValue();
    vi.spyOn(room, "unlock").mockResolvedValue();
    const broadcastSpy = vi.spyOn(room, "broadcast").mockImplementation(() => {});
    onTestFinished(() => room.onDispose());
    room.onCreate();

    const adminProfile = await userRepository.getOrCreateByEmail({ email: "admin.test@itla.edu.do", displayName: "Director" });
    const studentProfile = await userRepository.getOrCreateByEmail({ email: "student.test@itla.edu.do", displayName: "Alumno" });
    const adminToken = authService.issueSessionToken(adminProfile);
    const studentToken = authService.issueSessionToken(studentProfile);

    const adminClient = { sessionId: "s-admin", send: vi.fn(), leave: vi.fn() } as unknown as Client;
    const studentClient = { sessionId: "s-student", send: vi.fn(), leave: vi.fn() } as unknown as Client;

    const adminAuth = await room.onAuth(adminClient, { token: adminToken });
    const studentAuth = await room.onAuth(studentClient, { token: studentToken });
    room.clients.push(adminClient, studentClient);
    await room.onJoin(adminClient, { token: adminToken }, adminAuth);
    await room.onJoin(studentClient, { token: studentToken }, studentAuth);

    // 1) Announce entrega el mensaje a la sala activa
    const ann = adminService.announce("La purga comenzará en 10 segundos", "Director");
    expect(ann.ok).toBe(true);
    expect(broadcastSpy).toHaveBeenCalledWith(
      SERVER_MESSAGES.ADMIN_ANNOUNCEMENT,
      expect.objectContaining({ message: "La purga comenzará en 10 segundos", from: "Director" }),
    );

    // 2) Kick expulsa al estudiante con aviso y no al admin
    const kicked = adminService.kick({ sessionId: "s-student", reason: "Conducta" });
    expect(kicked.ok).toBe(true);
    if (kicked.ok) expect(kicked.data.kickedCount).toBe(1);
    expect(studentClient.send).toHaveBeenCalledWith(SERVER_MESSAGES.ERROR, expect.objectContaining({ code: "KICKED", message: "Conducta" }));
    expect(studentClient.leave).toHaveBeenCalled();
    expect(adminClient.leave).not.toHaveBeenCalled();

    // 3) gameEnabled=false desconecta no-admin, bloquea nuevas entradas no-admin y permite admin
    const off = await adminService.setGameState({ gameEnabled: false, maintenanceMessage: "Mantenimiento ITLA" });
    expect(off.ok).toBe(true);
    expect(studentClient.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "MAINTENANCE", message: "Mantenimiento ITLA" }),
    );
    expect(adminClient.leave).not.toHaveBeenCalled();

    const newStudent = { sessionId: "s-student-2", send: vi.fn() } as unknown as Client;
    await expect(room.onAuth(newStudent, { token: studentToken })).rejects.toThrow(/Mantenimiento ITLA/);
    const reAuthAdmin = await room.onAuth(adminClient, { token: adminToken });
    expect(reAuthAdmin.isAdmin).toBe(true);

    // Encender de nuevo permite volver a entrar
    await adminService.setGameState({ gameEnabled: true });
    await expect(room.onAuth(newStudent, { token: studentToken })).resolves.toMatchObject({ isAdmin: false });

    // 4) Ban persiste en UserRepository, desconecta y bloquea request-code, verify-code y onAuth
    const banned = await adminService.ban({ email: "student.test@itla.edu.do", reason: "Uso de trampas" });
    expect(banned.ok).toBe(true);
    const statusAfterBan = await adminService.getStatus();
    expect(statusAfterBan.bannedAccounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ email: "student.test@itla.edu.do", matricula: "student.test", banReason: "Uso de trampas" }),
      ]),
    );

    const blockedOtp = await authService.requestCode("student.test@itla.edu.do");
    expect(blockedOtp.ok).toBe(false);
    if (!blockedOtp.ok) {
      expect(blockedOtp.status).toBe(403);
      expect(blockedOtp.error).toContain("Uso de trampas");
    }
    const blockedVerify = await authService.verifyCode("student.test@itla.edu.do", "123456");
    expect(blockedVerify.ok).toBe(false);
    if (!blockedVerify.ok) {
      expect(blockedVerify.status).toBe(403);
      expect(blockedVerify.error).toContain("Uso de trampas");
    }
    await expect(room.onAuth(newStudent, { token: studentToken })).rejects.toThrow(/Uso de trampas/);

    // 5) Unban limpia banReason y reactiva acceso
    const unbanned = await adminService.unban("student.test@itla.edu.do");
    expect(unbanned.ok).toBe(true);
    const statusAfterUnban = await adminService.getStatus();
    expect(statusAfterUnban.bannedAccounts).toHaveLength(0);
    await expect(room.onAuth(newStudent, { token: studentToken })).resolves.toMatchObject({ isAdmin: false });
  });
});
