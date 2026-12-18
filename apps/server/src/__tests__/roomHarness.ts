import type { Client } from "@colyseus/core";
import type { ClientMessageType } from "@purge/shared";
import { onTestFinished, vi } from "vitest";
import { PurgeRoom } from "../rooms/PurgeRoom.js";

// Ni siquiera una máquina con credenciales de Render debe escribir partidas de prueba.
vi.mock("../repositories/index.js", async () => {
  const { InMemoryMatchRepository } = await import("../repositories/MatchRepository.js");
  const { InMemoryUserRepository } = await import("../repositories/UserRepository.js");
  return { matchRepository: new InMemoryMatchRepository(), userRepository: new InMemoryUserRepository() };
});

/** Usa los handlers y esquemas reales; sustituye transporte y matchmaking por dobles locales. */
export async function roomHarness(ids: readonly string[]) {
  const room = new PurgeRoom();
  const registrations = vi.spyOn(room, "onMessage");
  vi.spyOn(room, "lock").mockResolvedValue();
  vi.spyOn(room, "unlock").mockResolvedValue();
  vi.spyOn(room, "broadcast").mockImplementation(() => {});
  onTestFinished(() => room.onDispose());
  room.onCreate();
  const clients = new Map<string, Client>();
  for (const sessionId of ids) {
    const client = { sessionId, send: vi.fn() } as unknown as Client;
    clients.set(sessionId, client);
    room.clients.push(client);
    await room.onJoin(client, { username: sessionId });
  }
  function send(id: string, type: ClientMessageType, payload?: unknown): void {
    const entry = registrations.mock.calls.find(([message]) => message === type);
    const client = clients.get(id);
    if (!entry || !client) throw new Error(`Mensaje o sesión desconocidos: ${type}, ${id}`);
    entry[1](client, payload);
  }
  function leave(id: string): void {
    const client = clients.get(id);
    if (!client) throw new Error(`Sesión desconocida: ${id}`);
    room.clients.splice(room.clients.indexOf(client), 1);
    clients.delete(id);
    room.onLeave(client);
  }
  return { room, clients, send, leave };
}
