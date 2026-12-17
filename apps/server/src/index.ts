import "dotenv/config";
import { createServer } from "node:http";
import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ROOM_NAME } from "@purge/shared";
import cors from "cors";
import express from "express";
import { initFirebase } from "./config/firebase.js";
import { PurgeRoom } from "./rooms/PurgeRoom.js";
import { userRepository } from "./repositories/index.js";

const DEFAULT_PORT = 2567;
const rawPort = process.env.PORT ?? String(DEFAULT_PORT);
const port = Number.parseInt(rawPort, 10);

if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
  throw new Error(`PORT inválido: "${rawPort}". Debe ser un entero entre 1 y 65535.`);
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

app.post("/api/users/session", async (req, res) => {
  try {
    const body = (req.body ?? {}) as { userId?: unknown; username?: unknown };
    const username = typeof body.username === "string" ? body.username : "";
    const userId = typeof body.userId === "string" ? body.userId : undefined;
    if (!username.trim() && !userId) {
      res.status(400).json({ error: "username requerido" });
      return;
    }
    const profile = await userRepository.getOrCreateUser({ userId, username: username || "Jugador ITLA" });
    res.json({ profile });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
});

app.get("/api/users/:userId", async (req, res) => {
  try {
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
    const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : 10;
    const entries = await userRepository.getTopLeaderboard(Number.isFinite(limitRaw) ? limitRaw : 10);
    res.json({ entries });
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
