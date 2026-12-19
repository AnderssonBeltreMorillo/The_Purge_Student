import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Client } from "@colyseus/core";
import {
  CLIENT_MESSAGES,
  DEFAULT_CHARACTER_APPEARANCE,
  EXCLUSIVE_OWNER_SKINS,
  OWNER_MAGIC_ATTACK_DAMAGE,
  OWNER_MODEL_ID,
  SERVER_MESSAGES,
  sanitizeAppearance,
} from "@purge/shared";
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

describe("Personaje y habilidades exclusivas del propietario (Andy_Von_Doom)", () => {
  it("expone hasExclusiveSkins=true solo a ADMIN_EMAILS y nunca permite skins exclusivas por defecto", async () => {
    const repo = new InMemoryUserRepository();
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      AUTH_SECRET: "exclusive-test-secret",
      ADMIN_EMAILS: "owner.test@itla.edu.do",
    };
    const auth = new AuthService({
      userRepository: repo,
      mailService: silentMail,
      getEnv: () => env,
      codeGenerator: () => "654321",
    });
    const admin = new AdminService({
      authService: auth,
      userRepository: repo,
      gameStateRepository: new InMemoryGameStateRepository(),
    });
    const app = createHttpApp({ authService: auth, adminService: admin, userRepository: repo });
    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    onTestFinished(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const doLogin = async (email: string, name: string) => {
      await fetch(`${baseUrl}/api/auth/request-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const res = await fetch(`${baseUrl}/api/auth/verify-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code: "654321", displayName: name }),
      });
      return (await res.json()) as { token: string; isAdmin: boolean; hasExclusiveSkins: boolean };
    };

    const owner = await doLogin("owner.test@itla.edu.do", "Director");
    const student = await doLogin("student.test@itla.edu.do", "Alumno");
    expect(owner.isAdmin).toBe(true);
    expect(owner.hasExclusiveSkins).toBe(true);
    expect(student.isAdmin).toBe(false);
    expect(student.hasExclusiveSkins).toBe(false);

    const meOwner = (await (await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    })).json()) as { isAdmin: boolean; hasExclusiveSkins: boolean };
    const meStudent = (await (await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${student.token}` },
    })).json()) as { isAdmin: boolean; hasExclusiveSkins: boolean };
    expect(meOwner.hasExclusiveSkins).toBe(true);
    expect(meStudent.hasExclusiveSkins).toBe(false);

    // sanitizeAppearance fail-closed por defecto
    for (const skin of EXCLUSIVE_OWNER_SKINS) {
      const blocked = sanitizeAppearance({ modelId: OWNER_MODEL_ID, outfitId: skin.id });
      expect(blocked.modelId).toBe(DEFAULT_CHARACTER_APPEARANCE.modelId);
      expect(blocked.outfitId).toBe(DEFAULT_CHARACTER_APPEARANCE.outfitId);
    }
  });

  it("impide a usuarios normales guardar o equipar owner_urban, owner_emerald y owner_shadow, y bloquea ataque sin arma", async () => {
    vi.stubEnv("ADMIN_EMAILS", "owner.test@itla.edu.do");
    vi.stubEnv("AUTH_SECRET", "exclusive-room-secret");

    const studentProfile = await userRepository.getOrCreateByEmail({
      email: "student.test@itla.edu.do",
      displayName: "Alumno",
    });
    const rivalProfile = await userRepository.getOrCreateByEmail({
      email: "rival.test@itla.edu.do",
      displayName: "Rival",
    });

    // 1) UserRepository rechaza guardar skins exclusivas sin permiso
    for (const skin of EXCLUSIVE_OWNER_SKINS) {
      const updated = await userRepository.updateAppearance(studentProfile.email, {
        ...DEFAULT_CHARACTER_APPEARANCE,
        modelId: OWNER_MODEL_ID,
        outfitId: skin.id,
      });
      expect(updated?.appearance.modelId).toBe(DEFAULT_CHARACTER_APPEARANCE.modelId);
      expect(updated?.appearance.outfitId).toBe(DEFAULT_CHARACTER_APPEARANCE.outfitId);
    }

    // 2) PurgeRoom rechaza equipar en onJoin y en UPDATE_CHARACTER_APPEARANCE
    const room = new PurgeRoom();
    const registrations = vi.spyOn(room, "onMessage");
    vi.spyOn(room, "lock").mockResolvedValue();
    vi.spyOn(room, "unlock").mockResolvedValue();
    vi.spyOn(room, "broadcast").mockImplementation(() => {});
    onTestFinished(() => room.onDispose());
    room.onCreate();

    const sClient = { sessionId: "s-student", send: vi.fn() } as unknown as Client;
    const rClient = { sessionId: "s-rival", send: vi.fn() } as unknown as Client;
    const sToken = authService.issueSessionToken(studentProfile);
    const rToken = authService.issueSessionToken(rivalProfile);

    const sAuth = await room.onAuth(sClient, { token: sToken });
    const rAuth = await room.onAuth(rClient, { token: rToken });
    room.clients.push(sClient, rClient);
    await room.onJoin(sClient, { token: sToken, modelId: OWNER_MODEL_ID, outfitId: "owner_emerald" }, sAuth);
    await room.onJoin(rClient, { token: rToken }, rAuth);

    const student = room.state.players.get("s-student")!;
    const rival = room.state.players.get("s-rival")!;
    expect(student.modelId).toBe(DEFAULT_CHARACTER_APPEARANCE.modelId);
    expect(student.outfitId).toBe(DEFAULT_CHARACTER_APPEARANCE.outfitId);

    const send = (client: Client, type: string, payload?: unknown) => {
      const entry = registrations.mock.calls.find(([msg]) => msg === type);
      if (!entry) throw new Error(`Missing handler ${type}`);
      entry[1](client, payload);
    };

    for (const skin of EXCLUSIVE_OWNER_SKINS) {
      send(sClient, CLIENT_MESSAGES.UPDATE_CHARACTER_APPEARANCE, {
        ...DEFAULT_CHARACTER_APPEARANCE,
        modelId: OWNER_MODEL_ID,
        outfitId: skin.id,
      });
      expect(student.modelId).toBe(DEFAULT_CHARACTER_APPEARANCE.modelId);
      expect(student.outfitId).toBe(DEFAULT_CHARACTER_APPEARANCE.outfitId);
    }
    expect(sClient.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "EXCLUSIVE_SKIN_FORBIDDEN" }),
    );

    // 3) Usuario normal NO puede atacar sin arma
    room.state.phase = "PURGE_ACTIVE";
    student.x = 0; student.z = 0; student.rotY = 0; student.handItemId = "";
    rival.x = 0; rival.z = -1.5; rival.hp = 100;
    send(sClient, CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: rival.sessionId });
    expect(rival.hp).toBe(100);
    expect(sClient.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.COMBAT_FEEDBACK,
      expect.objectContaining({ kind: "miss", message: "Equipa un utensilio para atacar." }),
    );
  });

  it("permite a ADMIN_EMAILS equipar las 3 skins exclusivas, atacar sin arma (mágico) y atacar con telequinesis con arma", async () => {
    vi.stubEnv("ADMIN_EMAILS", "owner.test@itla.edu.do");
    vi.stubEnv("AUTH_SECRET", "exclusive-room-secret");

    const ownerProfile = await userRepository.getOrCreateByEmail({
      email: "owner.test@itla.edu.do",
      displayName: "Director",
    });
    const rivalProfile = await userRepository.getOrCreateByEmail({
      email: "rival.test@itla.edu.do",
      displayName: "Rival",
    });

    const room = new PurgeRoom();
    const registrations = vi.spyOn(room, "onMessage");
    vi.spyOn(room, "lock").mockResolvedValue();
    vi.spyOn(room, "unlock").mockResolvedValue();
    vi.spyOn(room, "broadcast").mockImplementation(() => {});
    onTestFinished(() => room.onDispose());
    room.onCreate();

    const oClient = { sessionId: "s-owner", send: vi.fn() } as unknown as Client;
    const rClient = { sessionId: "s-rival", send: vi.fn() } as unknown as Client;
    const oToken = authService.issueSessionToken(ownerProfile);
    const rToken = authService.issueSessionToken(rivalProfile);

    const oAuth = await room.onAuth(oClient, { token: oToken });
    const rAuth = await room.onAuth(rClient, { token: rToken });
    room.clients.push(oClient, rClient);
    await room.onJoin(oClient, { token: oToken }, oAuth);
    await room.onJoin(rClient, { token: rToken }, rAuth);

    const owner = room.state.players.get("s-owner")!;
    const rival = room.state.players.get("s-rival")!;

    const send = (client: Client, type: string, payload?: unknown) => {
      const entry = registrations.mock.calls.find(([msg]) => msg === type);
      if (!entry) throw new Error(`Missing handler ${type}`);
      entry[1](client, payload);
    };

    // Probar las 3 skins exclusivas
    for (const skin of EXCLUSIVE_OWNER_SKINS) {
      send(oClient, CLIENT_MESSAGES.UPDATE_CHARACTER_APPEARANCE, {
        ...DEFAULT_CHARACTER_APPEARANCE,
        modelId: OWNER_MODEL_ID,
        outfitId: skin.id,
      });
      expect(owner.modelId).toBe(OWNER_MODEL_ID);
      expect(owner.outfitId).toBe(skin.id);
    }

    // 1) Ataque mágico sin arma exclusivo (con skin exclusiva activa)
    room.state.phase = "PURGE_ACTIVE";
    owner.x = 0; owner.z = 0; owner.rotY = 0; owner.handItemId = ""; owner.attackReadyAt = 0;
    rival.x = 0; rival.z = -2.0; rival.hp = 100;
    send(oClient, CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: rival.sessionId });
    expect(rival.hp).toBe(100 - OWNER_MAGIC_ATTACK_DAMAGE);
    expect(owner.attackStyle).toBe("magic_unarmed");
    expect(owner.animState).toBe("attack");

    // 2) Con arma equipada -> ataque telequinético con daño normal del arma
    owner.handItemId = "LAPTOP";
    owner.attackReadyAt = 0;
    rival.z = -1.5;
    const hpBeforeLaptop = rival.hp;
    send(oClient, CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: rival.sessionId });
    expect(rival.hp).toBe(hpBeforeLaptop - 25);
    expect(owner.attackStyle).toBe("telekinesis");
  });
});
