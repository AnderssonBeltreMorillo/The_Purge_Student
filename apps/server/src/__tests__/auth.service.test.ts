import type { Client } from "@colyseus/core";
import {
  AUTH_TOKEN_TTL_MS,
  OTP_EXPIRY_MS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  extractMatricula,
} from "@purge/shared";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { InMemoryUserRepository } from "../repositories/UserRepository.js";
import { AuthService, authService } from "../services/AuthService.js";
import { createMailService, type MailMessage, type MailService } from "../services/MailService.js";
import { PurgeRoom } from "../rooms/PurgeRoom.js";
import { userRepository } from "../repositories/index.js";

vi.mock("../repositories/index.js", async () => {
  const { InMemoryMatchRepository } = await import("../repositories/MatchRepository.js");
  const { InMemoryUserRepository: MemUsers } = await import("../repositories/UserRepository.js");
  return { matchRepository: new InMemoryMatchRepository(), userRepository: new MemUsers() };
});

function createSpyMail(): { mail: MailService; sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    mail: {
      async send(message) {
        sent.push(message);
        return { provider: "console" };
      },
    },
  };
}

describe("AuthService OTP (@itla.edu.do)", () => {
  it("rechaza correos fuera de @itla.edu.do y acepta normalizados o en ALLOWED_EXTRA_EMAILS", async () => {
    const repo = new InMemoryUserRepository();
    const { mail } = createSpyMail();
    const service = new AuthService({
      userRepository: repo,
      mailService: mail,
      authSecret: "super-secret-test-key",
      allowedExtraEmails: ["admin@gmail.com"],
      codeGenerator: () => "123456",
    });

    for (const bad of ["", "sin-arroba", "user@gmail.com", "user@itla.edu.do.evil.com", "user@fake-itla.edu.do", "user@hotmail.com"]) {
      const res = await service.requestCode(bad, 1000);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.status).toBe(403);
    }

    const okItla = await service.requestCode("  20200001@ITLA.EDU.DO ", 1000);
    expect(okItla.ok).toBe(true);
    if (okItla.ok) {
      expect(okItla.data.email).toBe("20200001@itla.edu.do");
      expect(okItla.data.matricula).toBe("20200001");
      expect(okItla.data.isExistingUser).toBe(false);
    }

    const okAdmin = await service.requestCode("ADMIN@gmail.com", 1000);
    expect(okAdmin.ok).toBe(true);
  });

  it("extrae matrícula automáticamente del prefijo antes del @", () => {
    expect(extractMatricula("20200001@itla.edu.do")).toBe("20200001");
    expect(extractMatricula("  2024-1234@ITLA.EDU.DO ")).toBe("2024-1234");
    expect(extractMatricula("docente.prueba@itla.edu.do")).toBe("docente.prueba");
    expect(extractMatricula("invalido")).toBe("");
  });

  it("aplica cooldown de reenvío (60 s), expiración (10 min), máx. 5 intentos y uso único", async () => {
    const repo = new InMemoryUserRepository();
    const { mail } = createSpyMail();
    let nextCode = "482910";
    const service = new AuthService({
      userRepository: repo,
      mailService: mail,
      authSecret: "super-secret-test-key",
      codeGenerator: () => nextCode,
    });

    const t0 = 1_700_000_000_000;
    const req1 = await service.requestCode("20220001@itla.edu.do", t0);
    expect(req1.ok).toBe(true);

    // Cooldown 60 s
    const reqTooSoon = await service.requestCode("20220001@itla.edu.do", t0 + OTP_RESEND_COOLDOWN_MS - 1000);
    expect(reqTooSoon.ok).toBe(false);
    if (!reqTooSoon.ok) expect(reqTooSoon.status).toBe(429);

    // 5 intentos fallidos invalidan el código
    for (let i = 1; i < OTP_MAX_ATTEMPTS; i += 1) {
      const bad = await service.verifyCode("20220001@itla.edu.do", "000000", "Carlos", t0 + 1000);
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.status).toBe(401);
    }
    const fifth = await service.verifyCode("20220001@itla.edu.do", "000000", "Carlos", t0 + 1000);
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) expect(fifth.status).toBe(429);

    // Incluso el código correcto queda invalidado tras el 5to fallo
    const afterLock = await service.verifyCode("20220001@itla.edu.do", "482910", "Carlos", t0 + 2000);
    expect(afterLock.ok).toBe(false);

    // Reenvío después de 60 s funciona y expira a los 10 min
    nextCode = "654321";
    const t1 = t0 + OTP_RESEND_COOLDOWN_MS;
    expect((await service.requestCode("20220001@itla.edu.do", t1)).ok).toBe(true);
    const expired = await service.verifyCode("20220001@itla.edu.do", "654321", "Carlos", t1 + OTP_EXPIRY_MS);
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.status).toBe(400);

    // Flujo válido: crea usuario, emite token de 30 días y consume el OTP (uso único)
    nextCode = "777888";
    const t2 = t1 + OTP_EXPIRY_MS + 1000;
    expect((await service.requestCode("20220001@itla.edu.do", t2)).ok).toBe(true);
    const verified = await service.verifyCode("20220001@itla.edu.do", "777888", "Carlos Perez", t2 + 5000);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    expect(verified.data.profile.email).toBe("20220001@itla.edu.do");
    expect(verified.data.profile.matricula).toBe("20220001");
    expect(verified.data.profile.displayName).toBe("Carlos Perez");

    const reuse = await service.verifyCode("20220001@itla.edu.do", "777888", "Carlos Perez", t2 + 6000);
    expect(reuse.ok).toBe(false);

    // Token válido por 30 días, rechazado al expirar, al manipularse o tras logout
    const token = verified.data.token;
    expect(service.verifyToken(token, t2 + 5000)?.email).toBe("20220001@itla.edu.do");
    expect(service.verifyToken(`${token}x`, t2 + 5000)).toBeNull();
    expect(service.verifyToken(token, t2 + 5000 + AUTH_TOKEN_TTL_MS + 1000)).toBeNull();

    const otherSecretService = new AuthService({ userRepository: repo, mailService: mail, authSecret: "otra-clave" });
    expect(otherSecretService.verifyToken(token, t2 + 5000)).toBeNull();

    service.logout(token, t2 + 10_000);
    expect(service.verifyToken(token, t2 + 11_000)).toBeNull();
  });

  it("bloquea acceso como invitado en PurgeRoom.onAuth y onJoin, y permite token válido", async () => {
    if ("clear" in userRepository && typeof userRepository.clear === "function") userRepository.clear();
    authService.clearState();

    const room = new PurgeRoom();
    vi.spyOn(room, "lock").mockResolvedValue();
    vi.spyOn(room, "unlock").mockResolvedValue();
    vi.spyOn(room, "broadcast").mockImplementation(() => {});
    onTestFinished(() => room.onDispose());
    room.onCreate();

    const guest = { sessionId: "guest-1", send: vi.fn() } as unknown as Client;
    await expect(room.onAuth(guest, {})).rejects.toThrow(/iniciar sesión/i);
    await expect(room.onAuth(guest, { token: "token.invalido.aqui" })).rejects.toThrow(/inválida|expirada/i);
    await expect(room.onJoin(guest, { username: "Invitado" })).rejects.toThrow(/invitado|autenticación/i);

    const profile = await userRepository.getOrCreateByEmail({
      email: "20230444@itla.edu.do",
      displayName: "Laura",
    });
    const token = authService.issueSessionToken(profile);
    const client = { sessionId: "s-laura", send: vi.fn() } as unknown as Client;
    const auth = await room.onAuth(client, { token });
    await room.onJoin(client, { token }, auth);

    const player = room.state.players.get("s-laura");
    expect(player).toBeDefined();
    expect(player?.email).toBe("20230444@itla.edu.do");
    expect(player?.matricula).toBe("20230444");
    expect(player?.displayName).toBe("Laura");

    // Impide doble conexión simultánea de la misma cuenta
    const dupClient = { sessionId: "s-laura-2", send: vi.fn() } as unknown as Client;
    const dupAuth = await room.onAuth(dupClient, { token });
    await expect(room.onJoin(dupClient, { token }, dupAuth)).rejects.toThrow(/ya está conectada/i);
  });

  it("MailService usa Brevo, cae a SMTP si falla, consola solo en dev y error en producción sin proveedor", async () => {
    const fetchOk = vi.fn(async () => new Response(JSON.stringify({ messageId: "1" }), { status: 201 }));
    const brevoMail = createMailService(
      { BREVO_API_KEY: "xkeysib-test", MAIL_FROM: "Purge ITLA <noreply@itla.edu.do>" },
      { fetchImpl: fetchOk as unknown as typeof fetch },
    );
    expect((await brevoMail.send({ to: "20210001@itla.edu.do", subject: "OTP", text: "123456" })).provider).toBe("brevo");
    expect(fetchOk).toHaveBeenCalledTimes(1);

    const fetchFail = vi.fn(async () => new Response("error", { status: 500 }));
    const smtpSender = vi.fn(async () => {});
    const warn = vi.fn();
    const fallbackMail = createMailService(
      { BREVO_API_KEY: "xkeysib-test", MAIL_FROM: "noreply@itla.edu.do", SMTP_HOST: "smtp.example.com" },
      { fetchImpl: fetchFail as unknown as typeof fetch, smtpSender, logger: { log: vi.fn(), warn } },
    );
    expect((await fallbackMail.send({ to: "20210001@itla.edu.do", subject: "OTP", text: "123456" })).provider).toBe("smtp");
    expect(smtpSender).toHaveBeenCalledTimes(1);

    const log = vi.fn();
    const devMail = createMailService({ NODE_ENV: "development" }, { logger: { log, warn: vi.fn() } });
    expect((await devMail.send({ to: "20210001@itla.edu.do", subject: "OTP", text: "123456" })).provider).toBe("console");
    expect(log).toHaveBeenCalledTimes(1);

    const prodMail = createMailService({ NODE_ENV: "production" }, { logger: { log: vi.fn(), warn: vi.fn() } });
    await expect(prodMail.send({ to: "20210001@itla.edu.do", subject: "OTP", text: "123456" })).rejects.toThrow(/producción/i);
  });
});
