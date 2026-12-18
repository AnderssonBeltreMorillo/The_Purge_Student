import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACTION_BURST_LIMIT, ACTION_WINDOW_MS, CLIENT_MESSAGES as C, MOVEMENT_TICK_MS, INPUT_TIMEOUT_MS,
  SERVER_MESSAGES as S, campusSegmentFraction, getCampusLocationLabel,
} from "@purge/shared";
import { RoomAccessService } from "../services/RoomAccessService.js";
import { roomHarness } from "./roomHarness.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Control autoritativo de la sala", () => {
  it.each([undefined, "false", "TRUE", "1"])("rechaza ambos atajos con ALLOW_DEBUG_COMMANDS=%s", async (flag) => {
    vi.stubEnv("ALLOW_DEBUG_COMMANDS", flag);
    const { room, send, clients } = await roomHarness(["a", "b"]);
    room.state.phase = "PRE_PURGE";
    send("a", C.DEBUG_START_PURGE);
    send("b", C.DEBUG_SKIP_PHASE);
    for (const client of clients.values()) {
      expect(client.send).toHaveBeenCalledWith(S.ERROR, expect.objectContaining({ code: "FORBIDDEN" }));
    }
    expect(room.state.phase).toBe("PRE_PURGE");
  });

  it("habilita los dos atajos solo con el valor exacto true", async () => {
    vi.stubEnv("ALLOW_DEBUG_COMMANDS", "true");
    const { room, send } = await roomHarness(["a", "b"]);
    room.state.phase = "PRE_PURGE";
    send("a", C.DEBUG_START_PURGE);
    expect(room.state.phase).toBe("PURGE_ACTIVE");
    send("b", C.DEBUG_SKIP_PHASE);
    expect(room.state.phase).toBe("PURGE_PAUSE");
  });

  it("solo el primer conectado que sigue en la sala puede reiniciar y solo al final", async () => {
    const { room, send, leave } = await roomHarness(["z", "b", "a"]);
    expect(room.state.hostSessionId).toBe("z");
    room.state.phase = "PURGE_ACTIVE";
    send("z", C.RESET_MATCH_REQUEST);
    expect(room.state.phase).toBe("PURGE_ACTIVE");
    room.state.phase = "MATCH_END";
    send("b", C.RESET_MATCH_REQUEST);
    expect(room.state.phase).toBe("MATCH_END");
    leave("z");
    expect(room.state.hostSessionId).toBe("b");
    send("b", C.RESET_MATCH_REQUEST);
    expect(room.state.phase).toBe("LOBBY_BUS");
  });

  it.each([C.ATTACK_INTENT, C.PICKUP_ITEM, C.DROP_ACTIVE_ITEM, C.TEAM_MERGE_REQUEST, C.TEAM_MERGE_VOTE,
    C.USE_MEDKIT_START, C.GIVE_MEDKIT, C.REVIVE_TEAMMATE_REQUEST, C.START_MATCH_REQUEST])(
    "limita %s por sesión con ventana móvil y libera al salir", (type) => {
      const service = new RoomAccessService();
      for (let i = 0; i < ACTION_BURST_LIMIT; i++) expect(service.allow("a", type, i)).toBe(true);
      expect(service.allow("a", type, ACTION_WINDOW_MS - 1)).toBe(false);
      expect(service.allow("b", type, ACTION_WINDOW_MS - 1)).toBe(true);
      expect(service.allow("a", type, ACTION_WINDOW_MS)).toBe(true);
      expect(service.allow("a", type, ACTION_WINDOW_MS)).toBe(false);
      service.leave("a");
      expect(service.allow("a", type, ACTION_WINDOW_MS)).toBe(true);
    },
  );

  it("aplica el límite en el handler sin saturar al cliente con errores", async () => {
    vi.useFakeTimers();
    const { room, send, clients } = await roomHarness(["a", "b"]);
    room.state.phase = "PRE_PURGE";
    for (let i = 0; i < ACTION_BURST_LIMIT * 2; i++) send("a", C.PICKUP_ITEM, { worldItemId: "inexistente" });
    expect(clients.get("a")!.send).toHaveBeenCalledTimes(ACTION_BURST_LIMIT);
  });

  it("confirma la última secuencia simulada, ignora inputs obsoletos y frena al perder señal", async () => {
    vi.useFakeTimers();
    const { room, send } = await roomHarness(["a", "b"]);
    room.state.phase = "PRE_PURGE";
    const a = room.state.players.get("a")!;
    send("a", C.PLAYER_INPUT, { seq: 2, moveZ: 1, sprint: true });
    send("a", C.PLAYER_INPUT, { seq: 1, moveZ: -1 });
    expect(a.lastProcessedSeq).toBe(0);
    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    expect(a.lastProcessedSeq).toBe(2);
    expect(a.z).toBeLessThan(0);
    expect(a.animState).toBe("run");
    vi.advanceTimersByTime(INPUT_TIMEOUT_MS);
    expect(a.animState).toBe("idle");
    expect(a.lastProcessedSeq).toBe(2);
  });

  it("distingue vías, zonas y edificios y recorta la cámara solo ante sólidos", () => {
    expect(getCampusLocationLabel(-63, 0, 1)).toMatch(/Panamericana/);
    expect(getCampusLocationLabel(42, 0, -46)).toBe("Rotonda NE");
    expect(getCampusLocationLabel(0, 0, 0)).toBe("Plazoleta");
    expect(getCampusLocationLabel(30, 0, 30)).toMatch(/Baños/);
    expect(getCampusLocationLabel(-24, 0, 30)).toMatch(/Enfermería/);
    const segment = (z: number) => campusSegmentFraction({ x: -14, y: 1.5, z }, { x: -18, y: 1.5, z }, 0.2);
    expect(segment(22)).toBe(1);
    expect(segment(16)).toBeCloseTo(0.45);
  });
});
