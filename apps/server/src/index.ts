import "dotenv/config";
import { createServer } from "node:http";
import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { DEFAULT_LEADERBOARD_LIMIT, ROOM_NAME } from "@purge/shared";
import cors from "cors";
import express from "express";
import { initFirebase } from "./config/firebase.js";
import { PurgeRoom } from "./rooms/PurgeRoom.js";
import { userRepository } from "./repositories/index.js";
import { authService, extractBearerToken } from "./services/AuthService.js";

const DEFAULT_PORT = 2567;
const rawPort = process.env.PORT ?? String(DEFAULT_PORT);
const port = Number.parseInt(rawPort, 10);

if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
  throw new Error(`PORT inválido: "${rawPort}". Debe ser un entero entre 1 y 65535.`);
}

if (process.env.NODE_ENV === "production" && !process.env.AUTH_SECRET?.trim()) {
  throw new Error("AUTH_SECRET es obligatorio cuando NODE_ENV=production.");
}

/** Orígenes permitidos para CORS: `CORS_ORIGIN` (preferido) o `CLIENT_ORIGIN` (compat), lista separada por comas. */
const corsOrigins = (process.env.CORS_ORIGIN ?? process.env.CLIENT_ORIGIN ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

const app = express();
app.use(
  cors({
    origin: corsOrigins.length > 0 ? corsOrigins : true,
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.use(express.json());

const firebase = initFirebase();

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "the-purge-student-api",
    room: ROOM_NAME,
    firebaseConfigured: firebase.configured,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.post("/api/auth/request-code", async (req, res) => {
  try {
    const body = (req.body ?? {}) as { email?: unknown };
    const email = typeof body.email === "string" ? body.email : "";
    const result = await authService.requestCode(email);
    if (!result.ok) {
      if (result.retryAfterSeconds) res.setHeader("Retry-After", String(result.retryAfterSeconds));
      res.status(result.status).json({ error: result.error, retryAfterSeconds: result.retryAfterSeconds });
      return;
    }
    res.status(result.status).json(result.data);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
});

app.post("/api/auth/verify-code", async (req, res) => {
  try {
    const body = (req.body ?? {}) as { email?: unknown; code?: unknown; displayName?: unknown };
    const email = typeof body.email === "string" ? body.email : "";
    const code = typeof body.code === "string" ? body.code : "";
    const displayName = typeof body.displayName === "string" ? body.displayName : undefined;
    const result = await authService.verifyCode(email, code, displayName);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(result.status).json(result.data);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
});

app.get("/api/auth/me", async (req, res) => {
  try {
    const token = extractBearerToken(req.headers.authorization);
    const session = await authService.authenticateToken(token);
    if (!session) {
      res.status(401).json({ error: "No autenticado." });
      return;
    }
    res.json({ profile: session.profile });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
});

app.post("/api/auth/logout", (req, res) => {
  const token = extractBearerToken(req.headers.authorization);
  authService.logout(token);
  res.json({ ok: true });
});

app.get("/api/users/:userId", async (req, res) => {
  try {
    const token = extractBearerToken(req.headers.authorization);
    const session = await authService.authenticateToken(token);
    if (!session) {
      res.status(401).json({ error: "No autenticado." });
      return;
    }
    const profile = await userRepository.getUserById(req.params.userId);
    if (!profile) {
      res.status(404).json({ error: "Usuario no encontrado" });
      return;
    }
    res.json({ profile });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
});

app.get("/api/leaderboard", async (req, res) => {
  try {
    const token = extractBearerToken(req.headers.authorization);
    const session = await authService.authenticateToken(token);
    if (!session) {
      res.status(401).json({ error: "Debes iniciar sesión para consultar el ranking." });
      return;
    }
    const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : DEFAULT_LEADERBOARD_LIMIT;
    const limit = Number.isFinite(limitRaw) ? limitRaw : DEFAULT_LEADERBOARD_LIMIT;
    const leaderboard = await userRepository.getLeaderboard(limit, session.profile.email);
    res.json(leaderboard);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
});

const httpServer = createServer(app);

const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

gameServer.define(ROOM_NAME, PurgeRoom);

gameServer.listen(port).then(() => {
  console.log(`[server] The Purge Student ITLA escuchando en el puerto ${port}`);
  console.log(`[server] Health check: http://localhost:${port}/health`);
  console.log(`[server] Sala registrada: ${ROOM_NAME}`);
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[server] No fue posible iniciar Colyseus: ${message}`);
  process.exitCode = 1;
});

function shutdown(signal: string): void {
  console.log(`[server] ${signal} recibido. Cerrando servidor...`);
  void gameServer.gracefullyShutdown(false).finally(() => {
    process.exit(0);
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
