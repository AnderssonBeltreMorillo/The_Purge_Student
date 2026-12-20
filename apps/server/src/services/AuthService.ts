import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import {
  ALLOWED_EMAIL_DOMAIN,
  AUTH_TOKEN_TTL_MS,
  DISPLAY_NAME_MIN_LENGTH,
  OTP_EXPIRY_MS,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  extractMatricula,
  isAdminAccount,
  isAllowedInstitutionalEmail,
  normalizeEmail,
  parseAdminEmails,
  parseAllowedExtraEmails,
  sanitizeDisplayName,
  type AuthRequestCodeResponse,
  type AuthVerifyCodeResponse,
  type UserProfileRecord,
} from "@purge/shared";
import { userRepository as defaultUserRepository, type UserRepository } from "../repositories/index.js";
import { getFirestoreDb } from "../config/firebase.js";
import { createMailService, sendOtpEmail, type MailService } from "./MailService.js";

let ephemeralDevSecret: string | null = null;
let warnedDevSecret = false;
const OTP_MAX_STORE_ENTRIES = 10_000;
const REVOKED_TOKENS_COLLECTION = "revoked_tokens";

interface OtpRecord {
  codeHash: string;
  salt: string;
  expiresAt: number;
  attempts: number;
}

export interface AuthTokenPayload {
  readonly sub: string;
  readonly email: string;
  readonly matricula: string;
  readonly jti: string;
  readonly iat: number;
  readonly exp: number;
}

export interface AuthenticatedSession {
  readonly payload: AuthTokenPayload;
  readonly profile: UserProfileRecord;
  readonly isAdmin: boolean;
}

export function formatBanMessage(banReason?: string): string {
  const clean = banReason?.trim();
  return clean ? `Tu cuenta está suspendida: ${clean}` : "Tu cuenta está suspendida por un administrador.";
}

export type AuthActionResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly error: string; readonly retryAfterSeconds?: number };

export interface AuthServiceOptions {
  readonly userRepository?: UserRepository;
  readonly mailService?: MailService;
  readonly authSecret?: string;
  readonly allowedExtraEmails?: readonly string[];
  readonly adminEmails?: readonly string[];
  readonly getEnv?: () => NodeJS.ProcessEnv;
  readonly codeGenerator?: () => string;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

function hmacSha256Base64Url(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data, "utf8").digest("base64url");
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function defaultCodeGenerator(): string {
  return String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, "0");
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  return match ? match[1].trim() || null : null;
}

export class AuthService {
  private readonly users: UserRepository;
  private readonly mail: MailService;
  private readonly otpStore = new Map<string, OtpRecord>();
  private readonly lastSentByEmail = new Map<string, number>();
  private readonly inFlightOtpEmails = new Set<string>();
  private readonly revokedTokens = new Map<string, number>();
  private readonly getEnv: () => NodeJS.ProcessEnv;
  private readonly codeGenerator: () => string;
  private readonly explicitSecret?: string;
  private readonly explicitExtraEmails?: readonly string[];
  private readonly explicitAdminEmails?: readonly string[];

  constructor(options: AuthServiceOptions = {}) {
    this.users = options.userRepository ?? defaultUserRepository;
    this.mail = options.mailService ?? createMailService(options.getEnv ?? (() => process.env));
    this.getEnv = options.getEnv ?? (() => process.env);
    this.codeGenerator = options.codeGenerator ?? defaultCodeGenerator;
    this.explicitSecret = options.authSecret;
    this.explicitExtraEmails = options.allowedExtraEmails;
    this.explicitAdminEmails = options.adminEmails;
  }

  clearState(): void {
    this.otpStore.clear();
    this.lastSentByEmail.clear();
    this.inFlightOtpEmails.clear();
    this.revokedTokens.clear();
  }

  getAllowedExtraEmails(): readonly string[] {
    if (this.explicitExtraEmails) return this.explicitExtraEmails;
    return parseAllowedExtraEmails(this.getEnv().ALLOWED_EXTRA_EMAILS);
  }

  /** Lista normalizada de correos en `ADMIN_EMAILS`. Vacía => fail-closed (nadie es admin). */
  getAdminEmails(): readonly string[] {
    if (this.explicitAdminEmails !== undefined) {
      return this.explicitAdminEmails.map((e) => normalizeEmail(e)).filter(Boolean);
    }
    return parseAdminEmails(this.getEnv().ADMIN_EMAILS);
  }

  /** Valida estrictamente que `email` y `matricula` coincidan exactamente con `ADMIN_EMAILS` y no esté baneada. */
  isAdminProfile(profile: Pick<UserProfileRecord, "email" | "matricula" | "banned"> | null | undefined): boolean {
    if (!profile || profile.banned) return false;
    return isAdminAccount(profile, this.getAdminEmails());
  }

  isAdminEmail(rawEmail: string): boolean {
    const email = normalizeEmail(rawEmail);
    return isAdminAccount({ email, matricula: extractMatricula(email) }, this.getAdminEmails());
  }

  private resolveSecret(): string {
    const configured = (this.explicitSecret ?? this.getEnv().AUTH_SECRET ?? "").trim();
    if (configured.length > 0) return configured;
    if (this.getEnv().NODE_ENV === "production") {
      throw new Error("AUTH_SECRET es obligatorio en producción.");
    }
    if (!warnedDevSecret) {
      warnedDevSecret = true;
      console.warn("[auth] AUTH_SECRET no definido; usando clave aleatoria efímera para desarrollo.");
    }
    if (!ephemeralDevSecret) {
      ephemeralDevSecret = randomBytes(32).toString("hex");
    }
    return ephemeralDevSecret;
  }

  private hashOtp(email: string, salt: string, code: string): string {
    return createHmac("sha256", this.resolveSecret())
      .update(`otp:${email}:${salt}:${code}`, "utf8")
      .digest("hex");
  }

  private pruneRevoked(now: number): void {
    for (const [jti, expMs] of this.revokedTokens.entries()) {
      if (expMs <= now) this.revokedTokens.delete(jti);
    }
  }

  private pruneOtpState(now: number): void {
    for (const [key, rec] of this.otpStore.entries()) {
      if (now >= rec.expiresAt) this.otpStore.delete(key);
    }
    for (const [key, sentAt] of this.lastSentByEmail.entries()) {
      if (now - sentAt >= OTP_RESEND_COOLDOWN_MS && !this.otpStore.has(key)) {
        this.lastSentByEmail.delete(key);
      }
    }
    while (this.otpStore.size > OTP_MAX_STORE_ENTRIES) {
      const oldest = this.otpStore.keys().next().value;
      if (oldest === undefined) break;
      this.otpStore.delete(oldest);
    }
  }

  isEmailAllowed(rawEmail: string): boolean {
    return isAllowedInstitutionalEmail(rawEmail, this.getAllowedExtraEmails());
  }

  async requestCode(rawEmail: string, now = Date.now()): Promise<AuthActionResult<AuthRequestCodeResponse>> {
    this.pruneOtpState(now);
    const email = normalizeEmail(rawEmail);
    if (!this.isEmailAllowed(email)) {
      return {
        ok: false,
        status: 403,
        error: `Solo se permiten correos institucionales @${ALLOWED_EMAIL_DOMAIN}.`,
      };
    }

    if (this.inFlightOtpEmails.has(email)) {
      return {
        ok: false,
        status: 429,
        error: "Ya se está procesando una solicitud para este correo.",
        retryAfterSeconds: 5,
      };
    }

    const lastSent = this.lastSentByEmail.get(email);
    if (lastSent !== undefined && now - lastSent < OTP_RESEND_COOLDOWN_MS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - lastSent)) / 1000));
      return {
        ok: false,
        status: 429,
        error: `Espera ${retryAfterSeconds} s antes de solicitar otro código.`,
        retryAfterSeconds,
      };
    }

    this.inFlightOtpEmails.add(email);
    const previousLastSent = lastSent;
    this.lastSentByEmail.set(email, now);

    try {
      const existing = await this.users.getUserByEmail(email);
      if (existing?.banned) {
        if (previousLastSent === undefined) this.lastSentByEmail.delete(email);
        else this.lastSentByEmail.set(email, previousLastSent);
        return {
          ok: false,
          status: 403,
          error: formatBanMessage(existing.banReason),
        };
      }

      const code = this.codeGenerator();
      if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
        throw new Error(`El generador OTP devolvió un código inválido de longitud ${code.length}.`);
      }

      const salt = randomBytes(16).toString("hex");
      const codeHash = this.hashOtp(email, salt, code);
      const expiresMinutes = Math.round(OTP_EXPIRY_MS / 60_000);

      try {
        await sendOtpEmail(this.mail, { to: email, code, expiresMinutes });
      } catch (error) {
        if (previousLastSent === undefined) this.lastSentByEmail.delete(email);
        else this.lastSentByEmail.set(email, previousLastSent);
        console.error("[auth] Error al enviar código OTP:", error);
        return {
          ok: false,
          status: 503,
          error: "No se pudo enviar el código de verificación. Intenta nuevamente en unos minutos.",
        };
      }

      this.otpStore.set(email, {
        codeHash,
        salt,
        expiresAt: now + OTP_EXPIRY_MS,
        attempts: 0,
      });

      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          email,
          matricula: extractMatricula(email),
          expiresInSeconds: Math.round(OTP_EXPIRY_MS / 1000),
          resendCooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
          isExistingUser: existing !== null,
        },
      };
    } finally {
      this.inFlightOtpEmails.delete(email);
    }
  }

  async verifyCode(
    rawEmail: string,
    rawCode: string,
    rawDisplayName?: string,
    now = Date.now(),
  ): Promise<AuthActionResult<AuthVerifyCodeResponse>> {
    this.pruneOtpState(now);
    const email = normalizeEmail(rawEmail);
    const code = rawCode.trim();

    if (!this.isEmailAllowed(email)) {
      return {
        ok: false,
        status: 403,
        error: `Solo se permiten correos institucionales @${ALLOWED_EMAIL_DOMAIN}.`,
      };
    }

    const existing = await this.users.getUserByEmail(email);
    if (existing?.banned) {
      this.otpStore.delete(email);
      return {
        ok: false,
        status: 403,
        error: formatBanMessage(existing.banReason),
      };
    }

    const record = this.otpStore.get(email);
    if (!record) {
      return {
        ok: false,
        status: 400,
        error: "No hay un código activo para este correo. Solicita uno nuevo.",
      };
    }

    if (now >= record.expiresAt) {
      this.otpStore.delete(email);
      return {
        ok: false,
        status: 400,
        error: "El código ha expirado. Solicita uno nuevo.",
      };
    }

    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      this.otpStore.delete(email);
      return {
        ok: false,
        status: 429,
        error: "Demasiados intentos fallidos. Solicita un nuevo código.",
      };
    }

    if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
      record.attempts += 1;
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        this.otpStore.delete(email);
        return { ok: false, status: 429, error: "Demasiados intentos fallidos. Solicita un nuevo código." };
      }
      return { ok: false, status: 401, error: `Código incorrecto. Debe tener ${OTP_LENGTH} dígitos.` };
    }

    const candidateHash = this.hashOtp(email, record.salt, code);
    if (!safeEqualStrings(candidateHash, record.codeHash)) {
      record.attempts += 1;
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        this.otpStore.delete(email);
        return {
          ok: false,
          status: 429,
          error: "Demasiados intentos fallidos. Solicita un nuevo código.",
        };
      }
      const remaining = OTP_MAX_ATTEMPTS - record.attempts;
      return {
        ok: false,
        status: 401,
        error: `Código incorrecto. Te quedan ${remaining} intento${remaining === 1 ? "" : "s"}.`,
      };
    }

    const trimmedName = typeof rawDisplayName === "string" ? sanitizeDisplayName(rawDisplayName) : "";
    if (trimmedName.length > 0 && trimmedName.length < DISPLAY_NAME_MIN_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `El nombre debe tener al menos ${DISPLAY_NAME_MIN_LENGTH} caracteres.`,
      };
    }

    this.otpStore.delete(email);

    const profile = await this.users.getOrCreateByEmail({
      email,
      displayName: trimmedName || undefined,
    });
    if (profile.banned) {
      return {
        ok: false,
        status: 403,
        error: formatBanMessage(profile.banReason),
      };
    }
    const token = this.issueSessionToken(profile, now);
    const expiresAt = new Date(now + AUTH_TOKEN_TTL_MS).toISOString();
    const isAdmin = this.isAdminProfile(profile);

    return {
      ok: true,
      status: 200,
      data: { ok: true, token, expiresAt, profile, isAdmin, hasExclusiveSkins: isAdmin },
    };
  }

  issueSessionToken(user: { userId: string; email: string; matricula?: string }, now = Date.now()): string {
    const email = normalizeEmail(user.email);
    const payload: AuthTokenPayload = {
      sub: email || user.userId,
      email,
      matricula: user.matricula?.trim() || extractMatricula(email),
      jti: randomUUID(),
      iat: Math.floor(now / 1000),
      exp: Math.floor((now + AUTH_TOKEN_TTL_MS) / 1000),
    };
    const headerPart = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payloadPart = base64UrlEncode(JSON.stringify(payload));
    const signature = hmacSha256Base64Url(this.resolveSecret(), `${headerPart}.${payloadPart}`);
    return `${headerPart}.${payloadPart}.${signature}`;
  }

  verifyToken(token: string | undefined | null, now = Date.now()): AuthTokenPayload | null {
    if (typeof token !== "string") return null;
    const parts = token.trim().split(".");
    if (parts.length !== 3 || parts.some((p) => p.length === 0)) return null;
    const [headerPart, payloadPart, signature] = parts;

    let secret: string;
    try {
      secret = this.resolveSecret();
    } catch {
      return null;
    }

    const expectedSig = hmacSha256Base64Url(secret, `${headerPart}.${payloadPart}`);
    if (!safeEqualStrings(signature, expectedSig)) return null;

    try {
      const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8")) as { alg?: unknown };
      if (header.alg !== "HS256") return null;
      const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as Partial<AuthTokenPayload>;
      if (
        typeof payload.sub !== "string" ||
        typeof payload.email !== "string" ||
        typeof payload.jti !== "string" ||
        typeof payload.iat !== "number" ||
        typeof payload.exp !== "number"
      ) {
        return null;
      }
      if (payload.exp * 1000 <= now) return null;
      this.pruneRevoked(now);
      if (this.revokedTokens.has(payload.jti)) return null;
      return {
        sub: payload.sub,
        email: normalizeEmail(payload.email),
        matricula: typeof payload.matricula === "string" ? payload.matricula : extractMatricula(payload.email),
        jti: payload.jti,
        iat: payload.iat,
        exp: payload.exp,
      };
    } catch {
      return null;
    }
  }

  async authenticateToken(token: string | undefined | null, now = Date.now()): Promise<AuthenticatedSession | null> {
    const payload = this.verifyToken(token, now);
    if (!payload) return null;
    if (!this.isEmailAllowed(payload.email)) return null;

    const db = process.env.VITEST ? null : getFirestoreDb();
    if (db) {
      try {
        const revokedSnap = await db.collection(REVOKED_TOKENS_COLLECTION).doc(payload.jti).get();
        if (revokedSnap.exists) {
          this.revokedTokens.set(payload.jti, payload.exp * 1000);
          return null;
        }
      } catch (error) {
        console.warn("[auth] No se pudo verificar lista de tokens revocados en Firestore:", error);
      }
    }

    const profile = await this.users.getUserByEmail(payload.email);
    if (!profile) return null;
    const expectedMatricula = extractMatricula(profile.email);
    if (!expectedMatricula || payload.matricula.trim().toLowerCase() !== expectedMatricula || profile.matricula.trim().toLowerCase() !== expectedMatricula) {
      return null;
    }
    const isAdmin = this.isAdminProfile(profile);
    return { payload, profile, isAdmin };
  }

  logout(token: string | undefined | null, now = Date.now()): void {
    this.pruneRevoked(now);
    const payload = this.verifyToken(token, now);
    if (payload) {
      const expiresAtMs = payload.exp * 1000;
      this.revokedTokens.set(payload.jti, expiresAtMs);
      const db = process.env.VITEST ? null : getFirestoreDb();
      if (db) {
        void db.collection(REVOKED_TOKENS_COLLECTION).doc(payload.jti).set(
          {
            email: payload.email,
            expiresAtMs,
            revokedAt: new Date(now).toISOString(),
          },
          { merge: true },
        ).catch((error: unknown) => {
          console.warn("[auth] No se pudo persistir la revocación de sesión en Firestore:", error);
        });
      }
    }
  }
}

export const authService = new AuthService();
