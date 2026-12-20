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

export const DEFAULT_MAINTENANCE_MESSAGE =
  "El servidor está en mantenimiento temporalmente. Vuelve a intentarlo en unos minutos.";
export const ADMIN_ANNOUNCEMENT_DURATION_MS = 8_000;

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
const SAFE_EMAIL_LOCAL_RE = /^[a-z0-9.!#$%&'*+=?^_`{|}~-]+$/;
const SAFE_EMAIL_DOMAIN_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const EMAIL_FORMAT_RE = /^[^\s@\\/]+@[^\s@\\/]+\.[^\s@\\/]+$/;

/** Normaliza un correo electrónico (trim + minúsculas). */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Valida formato básico de correo electrónico sin espacios ni caracteres de control. */
export function isValidEmailFormat(raw: string): boolean {
  const email = normalizeEmail(raw);
  if (email.length === 0 || email.length > 254) return false;
  if (
    CONTROL_AND_BIDI_RE.test(email) ||
    email.includes("/") ||
    email.includes("\\") ||
    !EMAIL_FORMAT_RE.test(email)
  ) {
    CONTROL_AND_BIDI_RE.lastIndex = 0;
    return false;
  }
  CONTROL_AND_BIDI_RE.lastIndex = 0;

  const atIdx = email.indexOf("@");
  if (atIdx <= 0 || atIdx !== email.lastIndexOf("@")) return false;
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (local.length === 0 || local.length > 64 || domain.length === 0 || domain.length > 253) {
    return false;
  }
  if (
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    local === "__proto__" ||
    (local.startsWith("__") && local.endsWith("__")) ||
    !SAFE_EMAIL_LOCAL_RE.test(local)
  ) {
    return false;
  }
  if (domain.includes("..") || !SAFE_EMAIL_DOMAIN_RE.test(domain)) {
    return false;
  }
  const labels = domain.split(".");
  return labels.every(
    (label) => label.length >= 1 && label.length <= 63 && !label.startsWith("-") && !label.endsWith("-"),
  );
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

/** Parsea `ADMIN_EMAILS` (separados por comas). Fail-closed: vacío si no está definido. */
export function parseAdminEmails(raw: string | undefined): string[] {
  return parseAllowedExtraEmails(raw);
}

/**
 * Validación estricta de administrador (fail-closed):
 * - `adminEmails` no vacío
 * - `email` normalizado coincide exactamente con una entrada de `adminEmails`
 * - `matricula` coincide exactamente con el prefijo antes de `@` de ese correo
 */
export function isAdminAccount(
  account: { readonly email?: string | null; readonly matricula?: string | null } | null | undefined,
  adminEmails: Iterable<string>,
): boolean {
  if (!account?.email || !account?.matricula) return false;
  const email = normalizeEmail(account.email);
  if (!isValidEmailFormat(email)) return false;
  const expectedMatricula = extractMatricula(email);
  if (!expectedMatricula || account.matricula.trim().toLowerCase() !== expectedMatricula) return false;

  for (const rawAdmin of adminEmails) {
    const admin = normalizeEmail(rawAdmin);
    if (isValidEmailFormat(admin) && admin === email) return true;
  }
  return false;
}

/** Limpia y acota el nombre visible del jugador. */
export function sanitizeDisplayName(raw: string, fallback = ""): string {
  const cleanRaw = typeof raw === "string"
    ? raw.replace(CONTROL_AND_BIDI_RE, "").trim().replace(/\s+/g, " ").slice(0, DISPLAY_NAME_MAX_LENGTH)
    : "";
  if (cleanRaw.length > 0) return cleanRaw;
  return typeof fallback === "string"
    ? fallback.replace(CONTROL_AND_BIDI_RE, "").trim().replace(/\s+/g, " ").slice(0, DISPLAY_NAME_MAX_LENGTH)
    : "";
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
