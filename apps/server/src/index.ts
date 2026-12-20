import "dotenv/config";
import { createServer } from "node:http";
import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ROOM_NAME } from "@purge/shared";
import { initFirebase } from "./config/firebase.js";
import { createHttpApp } from "./httpApp.js";
import { PurgeRoom } from "./rooms/PurgeRoom.js";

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
if (process.env.NODE_ENV === "production" && corsOrigins.length === 0) {
  corsOrigins.push("https://the-purge-student.onrender.com");
}

const firebase = initFirebase();
const app = createHttpApp({
  firebaseConfigured: firebase.configured,
  corsOrigins,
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
