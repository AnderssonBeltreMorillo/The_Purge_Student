/**
 * Constantes y validadores compartidos de autenticación institucional OTP.
 * Única fuente de verdad para cliente y servidor.
 */

export const ALLOWED_EMAIL_DOMAIN = "itla.edu.do";
export const OTP_LENGTH = 6;
export const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutos
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 segundos
export const OTP_MAX_ATTEMPTS = 5;
export const AUTH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días

export const DISPLAY_NAME_MIN_LENGTH = 2;
export const DISPLAY_NAME_MAX_LENGTH = 24;

export const DEFAULT_LEADERBOARD_LIMIT = 10;
export const MAX_LEADERBOARD_LIMIT = 50;

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normaliza un correo electrónico (trim + minúsculas). */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Valida formato básico de correo electrónico sin espacios ni caracteres de control. */
export function isValidEmailFormat(raw: string): boolean {
  const email = normalizeEmail(raw);
  if (email.length === 0 || email.length > 254) return false;
  return EMAIL_FORMAT_RE.test(email);
}

/** Extrae la matrícula/prefijo antes del `@` (ej. `20200001@itla.edu.do` -> `20200001`). */
export function extractMatricula(raw: string): string {
  const email = normalizeEmail(raw);
  const at = email.indexOf("@");
  if (at <= 0) return "";
  return email.slice(0, at);
}

/** Verifica si el correo pertenece a `@itla.edu.do` o a la lista opcional de correos extra permitidos. */
export function isAllowedInstitutionalEmail(
  raw: string,
  extraAllowedEmails: Iterable<string> = [],
): boolean {
  const email = normalizeEmail(raw);
  if (!isValidEmailFormat(email)) return false;
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1);
  if (domain === ALLOWED_EMAIL_DOMAIN) return true;
  for (const extra of extraAllowedEmails) {
    if (normalizeEmail(extra) === email) return true;
  }
  return false;
}

/** Parsea una lista de correos permitidos extra separada por comas o punto y coma. */
export function parseAllowedExtraEmails(raw: string | undefined): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const part of raw.split(/[,;\n]/)) {
    const email = normalizeEmail(part);
    if (isValidEmailFormat(email)) out.add(email);
  }
  return [...out];
}

/** Limpia y acota el nombre visible del jugador. */
export function sanitizeDisplayName(raw: string, fallback = ""): string {
  const clean = raw.trim().replace(/\s+/g, " ").slice(0, DISPLAY_NAME_MAX_LENGTH);
  if (clean.length > 0) return clean;
  return fallback.trim().replace(/\s+/g, " ").slice(0, DISPLAY_NAME_MAX_LENGTH);
}

/** Abrevia un correo largo para pantallas compactas conservando la matrícula. */
export function abbreviateEmail(email: string): string {
  const clean = normalizeEmail(email);
  if (!clean) return "—";
  const at = clean.indexOf("@");
  if (at <= 0) return clean;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (domain === ALLOWED_EMAIL_DOMAIN) return `${local}@itla…`;
  return clean.length > 22 ? `${clean.slice(0, 19)}…` : clean;
}
