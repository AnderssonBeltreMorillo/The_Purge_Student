import net from "node:net";
import tls from "node:tls";

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
}

export interface MailSendResult {
  readonly provider: "brevo" | "smtp" | "console";
}

export interface MailService {
  send(message: MailMessage): Promise<MailSendResult>;
}

export interface MailServiceDeps {
  readonly fetchImpl?: typeof fetch;
  readonly logger?: Pick<Console, "log" | "warn">;
  readonly smtpSender?: (config: SmtpConfig, from: ParsedFrom, message: MailMessage) => Promise<void>;
}

export interface ParsedFrom {
  readonly email: string;
  readonly name?: string;
}

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly explicitStartTls: boolean;
  readonly user?: string;
  readonly pass?: string;
}

function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function parseMailFrom(raw: string): ParsedFrom {
  const clean = stripHeaderBreaks(raw);
  const match = /^(.*)<([^<>]+)>$/.exec(clean);
  if (match) {
    const name = match[1].trim().replace(/^["']|["']$/g, "");
    const email = match[2].trim();
    return name ? { email, name } : { email };
  }
  return { email: clean };
}

function wrapBase64(value: string): string {
  const encoded = Buffer.from(value, "utf8").toString("base64");
  return encoded.replace(/.{1,76}/g, "$&\r\n").replace(/\r\n$/, "");
}

function encodeHeaderUtf8(value: string): string {
  const clean = stripHeaderBreaks(value);
  return /^[\x20-\x7E]*$/.test(clean)
    ? clean
    : `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

class SmtpLineReader {
  private buffer = "";
  private waiter: { resolve: (reply: { code: number; lines: string[] }) => void; reject: (err: Error) => void } | null = null;
  private lines: string[] = [];
  private closedError: Error | null = null;
  private socket: net.Socket | tls.TLSSocket;

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.attach(socket);
  }

  private readonly onData = (chunk: Buffer | string): void => {
    this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    while (true) {
      const idx = this.buffer.indexOf("\n");
      if (idx < 0) break;
      const line = this.buffer.slice(0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      this.lines.push(line);
      if (line.length >= 3 && (line.length === 3 || line[3] === " ")) {
        const code = Number.parseInt(line.slice(0, 3), 10);
        const reply = { code: Number.isFinite(code) ? code : 0, lines: this.lines };
        this.lines = [];
        if (this.waiter) {
          const w = this.waiter;
          this.waiter = null;
          w.resolve(reply);
        }
      }
    }
  };

  private readonly onError = (err: Error): void => {
    this.fail(err);
  };

  private readonly onClose = (): void => {
    this.fail(new Error("Conexión SMTP cerrada inesperadamente."));
  };

  private attach(socket: net.Socket | tls.TLSSocket): void {
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
  }

  detach(): void {
    this.socket.off("data", this.onData);
    this.socket.off("error", this.onError);
    this.socket.off("close", this.onClose);
  }

  replaceSocket(next: net.Socket | tls.TLSSocket): void {
    this.detach();
    this.socket = next;
    this.buffer = "";
    this.lines = [];
    this.closedError = null;
    this.attach(next);
  }

  fail(err: Error): void {
    if (!this.closedError) this.closedError = err;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(err);
    }
  }

  readReply(): Promise<{ code: number; lines: string[] }> {
    if (this.closedError) return Promise.reject(this.closedError);
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  async command(line: string, expectedCodes: readonly number[]): Promise<{ code: number; lines: string[] }> {
    const replyPromise = this.readReply();
    this.socket.write(`${line}\r\n`, "utf8");
    const reply = await replyPromise;
    if (!expectedCodes.includes(reply.code)) {
      throw new Error(`SMTP error (${reply.code}): ${reply.lines.join(" | ")}`);
    }
    return reply;
  }
}

export async function sendViaSmtp(config: SmtpConfig, from: ParsedFrom, message: MailMessage): Promise<void> {
  const timeoutMs = 15_000;
  let socket: net.Socket | tls.TLSSocket = config.secure
    ? tls.connect({ host: config.host, port: config.port, servername: config.host, rejectUnauthorized: true })
    : net.connect({ host: config.host, port: config.port });

  const reader = new SmtpLineReader(socket);
  const timer = setTimeout(() => {
    const err = new Error(`Tiempo de espera agotado conectando a SMTP ${config.host}:${config.port}.`);
    reader.fail(err);
    socket.destroy(err);
  }, timeoutMs);

  try {
    const greeting = await reader.readReply();
    if (greeting.code !== 220) {
      throw new Error(`SMTP saludo inválido (${greeting.code}): ${greeting.lines.join(" | ")}`);
    }

    let ehlo = await reader.command("EHLO purge-student-itla.local", [250]);
    const supportsStartTls = ehlo.lines.some((line) => /\bSTARTTLS\b/i.test(line));
    if (!config.secure && config.explicitStartTls) {
      if (!supportsStartTls) {
        throw new Error("El servidor SMTP no anunció STARTTLS; conexión abortada para proteger credenciales.");
      }
      await reader.command("STARTTLS", [220]);
      reader.detach();
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const upgraded = tls.connect({ socket, servername: config.host, rejectUnauthorized: true });
        upgraded.once("secureConnect", () => resolve(upgraded));
        upgraded.once("error", reject);
      });
      reader.replaceSocket(socket);
      ehlo = await reader.command("EHLO purge-student-itla.local", [250]);
    }

    if (config.user && config.pass) {
      const ehloText = ehlo.lines.join(" ").toUpperCase();
      if (ehloText.includes("AUTH") && ehloText.includes("PLAIN")) {
        const token = Buffer.from(`\0${config.user}\0${config.pass}`, "utf8").toString("base64");
        await reader.command(`AUTH PLAIN ${token}`, [235]);
      } else {
        await reader.command("AUTH LOGIN", [334]);
        await reader.command(Buffer.from(config.user, "utf8").toString("base64"), [334]);
        await reader.command(Buffer.from(config.pass, "utf8").toString("base64"), [235]);
      }
    }

    const fromEmail = stripHeaderBreaks(from.email);
    const toEmail = stripHeaderBreaks(message.to);
    const fromHeader = from.name ? `${encodeHeaderUtf8(from.name)} <${fromEmail}>` : fromEmail;

    await reader.command(`MAIL FROM:<${fromEmail}>`, [250]);
    await reader.command(`RCPT TO:<${toEmail}>`, [250, 251]);
    await reader.command("DATA", [354]);

    const mime = [
      `From: ${fromHeader}`,
      `To: <${toEmail}>`,
      `Subject: ${encodeHeaderUtf8(message.subject)}`,
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="utf-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase64(message.text),
      ".",
    ].join("\r\n");

    await reader.command(mime, [250]);
    try {
      await reader.command("QUIT", [221]);
    } catch {
      // Algunos servidores cierran inmediatamente tras recibir el mensaje.
    }
  } finally {
    clearTimeout(timer);
    reader.detach();
    if (!socket.destroyed) socket.end();
  }
}

async function sendViaBrevo(
  apiKey: string,
  from: ParsedFrom,
  message: MailMessage,
  fetchImpl: typeof fetch,
): Promise<void> {
  const res = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: from.name ? { email: from.email, name: from.name } : { email: from.email },
      to: [{ email: message.to }],
      subject: message.subject,
      textContent: message.text,
      ...(message.html ? { htmlContent: message.html } : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Brevo HTTP ${res.status}: ${body.slice(0, 240)}`);
  }
}

function readSmtpConfig(env: NodeJS.ProcessEnv): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim();
  if (!host) return null;
  const parsedPort = Number.parseInt(env.SMTP_PORT?.trim() || "587", 10);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 587;
  const rawSecure = env.SMTP_SECURE?.trim().toLowerCase();
  const secure = rawSecure === "true" || (rawSecure !== "false" && port === 465);
  const explicitStartTls = rawSecure !== "false";
  const user = env.SMTP_USER?.trim() || undefined;
  const pass = env.SMTP_PASS?.trim() || undefined;
  return { host, port, secure, explicitStartTls, user, pass };
}

/**
 * Crea el servicio de correo con prioridad:
 * 1) Brevo HTTP (`BREVO_API_KEY` + `MAIL_FROM`)
 * 2) SMTP (`SMTP_*` + `MAIL_FROM`)
 * 3) Consola únicamente si `NODE_ENV !== "production"`
 */
export function createMailService(
  getEnv: NodeJS.ProcessEnv | (() => NodeJS.ProcessEnv) = () => process.env,
  deps: MailServiceDeps = {},
): MailService {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const logger = deps.logger ?? console;
  const smtpSender = deps.smtpSender ?? sendViaSmtp;
  const resolveEnv = typeof getEnv === "function" ? getEnv : () => getEnv;

  return {
    async send(message: MailMessage): Promise<MailSendResult> {
      const env = resolveEnv();
      const brevoKey = env.BREVO_API_KEY?.trim();
      const mailFromRaw = env.MAIL_FROM?.trim();
      const smtpConfig = readSmtpConfig(env);
      const isProduction = env.NODE_ENV === "production";

      if (brevoKey && mailFromRaw) {
        const from = parseMailFrom(mailFromRaw);
        try {
          await sendViaBrevo(brevoKey, from, message, fetchImpl);
          return { provider: "brevo" };
        } catch (error) {
          if (smtpConfig) {
            const detail = error instanceof Error ? error.message : String(error);
            logger.warn(`[mail] Falló Brevo (${detail}); usando respaldo SMTP.`);
            await smtpSender(smtpConfig, from, message);
            return { provider: "smtp" };
          }
          throw error;
        }
      }

      if (smtpConfig && mailFromRaw) {
        const from = parseMailFrom(mailFromRaw);
        await smtpSender(smtpConfig, from, message);
        return { provider: "smtp" };
      }

      if (!isProduction) {
        logger.log(`[mail:console] Para: ${message.to} | Asunto: ${message.subject}\n${message.text}`);
        return { provider: "console" };
      }

      throw new Error(
        "Servicio de correo no configurado en producción. Define BREVO_API_KEY + MAIL_FROM o SMTP_HOST + MAIL_FROM.",
      );
    },
  };
}

export async function sendOtpEmail(
  mailService: MailService,
  params: { to: string; code: string; expiresMinutes: number },
): Promise<MailSendResult> {
  const { to, code, expiresMinutes } = params;
  return mailService.send({
    to,
    subject: `Tu código de acceso a The Purge Student ITLA: ${code}`,
    text: [
      "Hola estudiante,",
      "",
      `Tu código de verificación de 6 dígitos para The Purge Student ITLA es: ${code}`,
      "",
      `Este código expira en ${expiresMinutes} minutos y solo puede usarse una vez.`,
      "Si no solicitaste este acceso, ignora este mensaje.",
    ].join("\n"),
    html: [
      '<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:12px;">',
      '<p style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#38bdf8;margin:0;">The Purge Student ITLA</p>',
      '<h2 style="margin:8px 0 16px;color:#ffffff;">Código de verificación</h2>',
      '<p style="margin:0 0 16px;line-height:1.5;">Usa el siguiente código de 6 dígitos para iniciar sesión con tu cuenta institucional:</p>',
      `<div style="font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center;padding:16px;background:#020617;border:1px solid #38bdf8;border-radius:8px;color:#38bdf8;">${code}</div>`,
      `<p style="margin:16px 0 0;font-size:12px;color:#94a3b8;">Este código expira en ${expiresMinutes} minutos. Si no lo solicitaste, ignora este correo.</p>`,
      "</div>",
    ].join(""),
  });
}
