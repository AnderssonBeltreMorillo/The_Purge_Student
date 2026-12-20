import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACTION_BURST_LIMIT, ACTION_WINDOW_MS, CAMPUS_COLLIDERS, CLIENT_MESSAGES as C, MOVEMENT_TICK_MS, INPUT_TIMEOUT_MS,
  SERVER_MESSAGES as S, ZONE_INFIRMARY_ED2, campusSegmentFraction, getCampusLocationLabel,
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

  it("habilita los dos atajos solo para admins verificados con ALLOW_DEBUG_COMMANDS=true y nunca en producción", async () => {
    vi.stubEnv("ALLOW_DEBUG_COMMANDS", "true");
    vi.stubEnv("ADMIN_EMAILS", "a@itla.edu.do,b@itla.edu.do");
    const { room, send, clients } = await roomHarness(["a", "b", "c"]);
    room.state.phase = "PRE_PURGE";

    // No admin es rechazado incluso con ALLOW_DEBUG_COMMANDS="true"
    send("c", C.DEBUG_START_PURGE);
    expect(room.state.phase).toBe("PRE_PURGE");
    expect(clients.get("c")!.send).toHaveBeenCalledWith(S.ERROR, expect.objectContaining({ code: "FORBIDDEN" }));

    // Admins verificados funcionan fuera de producción
    send("a", C.DEBUG_START_PURGE);
    expect(room.state.phase).toBe("PURGE_ACTIVE");
    send("b", C.DEBUG_SKIP_PHASE);
    expect(room.state.phase).toBe("PURGE_PAUSE");

    // En producción quedan estrictamente deshabilitados aunque sea admin
    vi.stubEnv("NODE_ENV", "production");
    send("a", C.DEBUG_SKIP_PHASE);
    expect(room.state.phase).toBe("PURGE_PAUSE");
    expect(clients.get("a")!.send).toHaveBeenCalledWith(S.ERROR, expect.objectContaining({ code: "FORBIDDEN" }));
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
    expect(getCampusLocationLabel(-108, 0, 120)).toMatch(/Calle ITLA/);
    expect(getCampusLocationLabel(-55, 0, 147)).toBe("Primera Rotonda ITLA");
    expect(getCampusLocationLabel(-26, 0, 32)).toBe("Plazoleta Central");
    expect(getCampusLocationLabel(-49.5, 0, 127)).toBe("Parada de Bus ITLA");
    const infX = (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2;
    const infZ = (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2;
    expect(getCampusLocationLabel(infX, 0, infZ)).toMatch(/Enfermería/);

    // Segmento libre en la plazoleta = 1; segmento cruzando un muro real del campus < 1.
    expect(campusSegmentFraction({ x: -26, y: 1.5, z: 32 }, { x: -22, y: 1.5, z: 32 }, 0.2)).toBe(1);
    const wall = CAMPUS_COLLIDERS.find((b) => b.id.startsWith("ED") && b.max.y >= 2 && b.max.x - b.min.x > 2)!;
    const wx = (wall.min.x + wall.max.x) / 2;
    const blocked = campusSegmentFraction(
      { x: wx, y: 1.5, z: wall.max.z + 2 },
      { x: wx, y: 1.5, z: wall.min.z - 2 },
      0.2,
    );
    expect(blocked).toBeGreaterThan(0);
    expect(blocked).toBeLessThan(1);
  });
});
