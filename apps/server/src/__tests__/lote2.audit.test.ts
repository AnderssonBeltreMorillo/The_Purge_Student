import {
  ALL_ORIENTED_COLLIDERS,
  BUS_INTERIOR_FLOOR_Y,
  BUS_ROUTE,
  CLIENT_MESSAGES,
  FURNITURE_COLLIDERS,
  MOVEMENT_TICK_MS,
  NPC_AI,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  SEAT_INTERACT_MAX_DISTANCE_M,
  SEAT_POINTS,
  SEAT_POINTS_BY_ID,
  SPAWN_PLAYER_POINTS,
  WALKABLE_SURFACES,
  WALL_COLLIDERS,
  campusSegmentFraction,
  circleIntersectsOBB,
  findNearestSeatPoint,
  getSeatFloorY,
  projectMotion,
  resolveCampusCollisions,
  resolveWalkableGroundY,
} from "@purge/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NpcAiService, type NpcActor } from "../services/NpcAiService.js";
import { standUpFromSeat, toggleSeat, type SeatPlayerLike } from "../services/SeatService.js";
import { roomHarness } from "./roomHarness.js";

afterEach(() => {
  vi.useRealTimers();
});

function makeSeatPlayer(id: string, overrides: Partial<SeatPlayerLike> = {}): SeatPlayerLike {
  return {
    sessionId: id,
    x: 0,
    y: 0,
    z: 0,
    rotY: 0,
    velocityY: 0,
    grounded: true,
    isAlive: true,
    healingUntil: 0,
    crouch: false,
    dodge: false,
    seatedSeatId: "",
    animState: "idle",
    ...overrides,
  };
}

describe("Auditoría Lote 2 — Mapa, física multi-piso, colisiones y bus", () => {
  it("AUD-012: elimina WALL_ED3_F2_17 y deja libre el corredor sur de E3 Piso 2 desde la escalera", () => {
    expect(WALL_COLLIDERS.some((w) => w.id === "WALL_ED3_F2_17")).toBe(false);

    const stairsHi = WALKABLE_SURFACES.find((s) => s.id === "E3_Stairs_S1_HI");
    expect(stairsHi).toBeDefined();

    // Verificar por BFS en E3 Piso 2 (banda 4.38..5.88 m) desde el desembarco superior de E3_Stairs_S1_HI hacia el aula sur (SEAT_E3_158).
    const southSeat = SEAT_POINTS_BY_ID.SEAT_E3_158 ?? SEAT_POINTS.find((s) => s.id.startsWith("SEAT_E3_") && getSeatFloorY(s) > 4.2);
    expect(southSeat).toBeDefined();

    const step = 0.55;
    const floor2WallObs = WALL_COLLIDERS.filter(
      (o) => o.y - o.height * 0.5 <= 5.88 && o.y + o.height * 0.5 >= 4.38,
    );
    const key = (gx: number, gz: number) => `${gx},${gz}`;
    const toGrid = (x: number, z: number): [number, number] => [Math.round(x / step), Math.round(z / step)];
    const topX = stairsHi!.x + Math.cos(stairsHi!.rotationY) * (stairsHi!.width * 0.5 + 0.6);
    const topZ = stairsHi!.z - Math.sin(stairsHi!.rotationY) * (stairsHi!.width * 0.5 + 0.6);
    expect(resolveWalkableGroundY(topX, 4.35, topZ)).toBeCloseTo(4.28, 2);
    const startG = toGrid(topX, topZ);
    const goalG = toGrid(southSeat!.x, southSeat!.z);
    const goalWorldX = southSeat!.x;
    const goalWorldZ = southSeat!.z;

    const visited = new Set<string>([key(startG[0], startG[1])]);
    const queue: Array<[number, number]> = [startG];
    let reached = false;
    for (let head = 0; head < queue.length && head < 25_000; head += 1) {
      const [gx, gz] = queue[head];
      const wx = gx * step;
      const wz = gz * step;
      if (Math.hypot(wx - goalWorldX, wz - goalWorldZ) <= 2.2) {
        reached = true;
        break;
      }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = gx + dx;
        const nz = gz + dz;
        const k = key(nx, nz);
        if (visited.has(k)) continue;
        visited.add(k);
        const cx = nx * step;
        const cz = nz * step;
        if (Math.hypot(cx - stairsHi!.x, cz - stairsHi!.z) > 65) continue;
        const gy = resolveWalkableGroundY(cx, 4.35, cz);
        if (Math.abs(gy - 4.28) > 0.25) continue;
        if (floor2WallObs.some((o) => circleIntersectsOBB(cx, cz, PLAYER_RADIUS, o))) continue;
        queue.push([nx, nz]);
      }
    }
    expect(reached).toBe(true);
    expect(Math.hypot(goalG[0] * step - southSeat!.x, goalG[1] * step - southSeat!.z)).toBeLessThan(1);
  });

  it("AUD-013: restaura 120 escritorios E5/E6/E7, orienta los 192 asientos hacia -X y desbloquea los 8 de E6_F1", () => {
    const e567Furn = FURNITURE_COLLIDERS.filter((f) => /^FURN_E[567]_/.test(f.id));
    expect(e567Furn).toHaveLength(144);

    // Filtro idéntico a DESK_INSTANCES de InstancedClassroomFurniture.tsx
    const deskInstances = e567Furn.filter(
      (f) => f.width >= 1.1 && f.width <= 2.0 && f.depth >= 0.52 && f.depth <= 0.95 && f.height >= 0.65 && f.height <= 0.88,
    );
    expect(deskInstances).toHaveLength(120);

    const e567Seats = SEAT_POINTS.filter((s) => /^SEAT_E[567]_/.test(s.id));
    expect(e567Seats).toHaveLength(192);
    for (const s of e567Seats) {
      const fx = -Math.sin(s.facingYaw);
      expect(fx).toBeLessThan(-0.95);
    }

    const e6F1Seats = [
      "SEAT_E6_366", "SEAT_E6_367", "SEAT_E6_370", "SEAT_E6_371",
      "SEAT_E6_374", "SEAT_E6_375", "SEAT_E6_378", "SEAT_E6_379",
    ];
    for (const seatId of e6F1Seats) {
      const seat = SEAT_POINTS_BY_ID[seatId];
      expect(seat).toBeDefined();
      const baseY = getSeatFloorY(seat);
      const backX = seat.x + Math.sin(seat.facingYaw) * 0.5;
      const backZ = seat.z + Math.cos(seat.facingYaw) * 0.5;
      expect(resolveCampusCollisions(backX, baseY, backZ, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);

      const res = toggleSeat({
        player: makeSeatPlayer("e6_tester", { x: backX, y: baseY, z: backZ }),
        occupiedSeats: new Map(),
        requestedSeatId: seat.id,
      });
      expect(res.ok).toBe(true);
    }
  });

  it("AUD-014: soporta plataformas de E4_Auditorio_4 (0.24..0.88) y parches de Residencia Piso 2 y 3", () => {
    expect(BUS_INTERIOR_FLOOR_Y).toBeCloseTo(0.77, 2);

    const aud4Seats = SEAT_POINTS.filter((s) => s.zone === "E4_Auditorio_4");
    expect(aud4Seats).toHaveLength(50);
    const tierHeights = new Set<number>();
    for (const s of aud4Seats) {
      const floorY = getSeatFloorY(s);
      tierHeights.add(Number(floorY.toFixed(2)));
      const sampled = resolveWalkableGroundY(s.x, floorY + 0.15, s.z);
      expect(sampled).toBeCloseTo(floorY, 2);
    }
    expect([...tierHeights].sort((a, b) => a - b)).toEqual([0.24, 0.4, 0.56, 0.72, 0.88]);

    const stepSurfaces = WALKABLE_SURFACES.filter((s) => s.id.startsWith("E4_AUD4_STEP_"));
    expect(stepSurfaces).toHaveLength(20);

    const resF2Patches = WALKABLE_SURFACES.filter((s) => s.id.startsWith("RES_F2_SLAB_PATCH_"));
    const resF3Patches = WALKABLE_SURFACES.filter((s) => s.id.startsWith("RES_F3_SLAB_PATCH_"));
    expect(resF2Patches.length).toBeGreaterThan(0);
    expect(resF3Patches.length).toBeGreaterThan(0);
    for (const patch of resF2Patches) {
      expect(resolveWalkableGroundY(patch.x, 3.65, patch.z)).toBeCloseTo(3.58, 2);
    }
    for (const patch of resF3Patches) {
      expect(resolveWalkableGroundY(patch.x, 7.15, patch.z)).toBeCloseTo(7.08, 2);
    }
  });

  it("AUD-015: bloquea sentarse a través de muros (LOS) y elige salida libre al levantarse frente a escritorio", () => {
    // Elegir un asiento real adyacente a un muro sólido del Piso 1
    let testedWallBlock = false;
    for (const seat of SEAT_POINTS) {
      const floorY = getSeatFloorY(seat);
      if (Math.abs(floorY) > 0.25) continue;
      for (const wall of WALL_COLLIDERS) {
        if (wall.y - wall.height * 0.5 > floorY + 1.2 || wall.y + wall.height * 0.5 < floorY + 0.5) continue;
        if (Math.hypot(wall.x - seat.x, wall.z - seat.z) > 1.8) continue;
        // Probar lado opuesto al muro desde el asiento
        const dirX = wall.x - seat.x;
        const dirZ = wall.z - seat.z;
        const len = Math.hypot(dirX, dirZ);
        if (len < 0.2) continue;
        const beyondDist = Math.min(SEAT_INTERACT_MAX_DISTANCE_M - 0.1, len + Math.max(wall.width, wall.depth) * 0.25 + 0.35);
        const testX = seat.x + (dirX / len) * beyondDist;
        const testZ = seat.z + (dirZ / len) * beyondDist;
        const blockedRes = toggleSeat({
          player: makeSeatPlayer("wall_sit", { x: testX, y: floorY, z: testZ }),
          occupiedSeats: new Map(),
          requestedSeatId: seat.id,
        });
        if (!blockedRes.ok && blockedRes.code === "SEAT_BLOCKED") {
          const nearest = findNearestSeatPoint(testX, floorY, testZ, new Set(), SEAT_INTERACT_MAX_DISTANCE_M);
          expect(nearest?.seat.id).not.toBe(seat.id);
          testedWallBlock = true;
          break;
        }
      }
      if (testedWallBlock) break;
    }
    expect(testedWallBlock).toBe(true);

    // Al levantarse de una silla de estudio que mira contra su escritorio, debe salir al espacio libre (no chocar)
    const dormStudySeat = SEAT_POINTS.find((s) => s.zone.startsWith("Residencia_ITLA_") && !s.zone.includes("Cama"));
    expect(dormStudySeat).toBeDefined();
    const baseY = getSeatFloorY(dormStudySeat!);
    const occupied = new Map<string, string>();
    const player = makeSeatPlayer("stand_safe", { x: dormStudySeat!.x, y: baseY, z: dormStudySeat!.z });
    expect(toggleSeat({ player, occupiedSeats: occupied, requestedSeatId: dormStudySeat!.id }).ok).toBe(true);
    expect(standUpFromSeat(player, occupied, { nudgeForward: true })).toBe(true);
    expect(resolveCampusCollisions(player.x, player.y, player.z, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
  });

  it("AUD-016: bloquea rayos verticales entre losas F1<->F2 fuera de escaleras y separa pisos en NpcAiService", () => {
    // Elegir un punto sólido sobre losa de Piso 2 fuera de huecos de escalera
    const f2Slab = WALKABLE_SURFACES.find((s) => s.kind === "slab" && s.id.includes("_F2_SLAB_") && Math.abs(s.yStart - 4.28) < 0.05);
    expect(f2Slab).toBeDefined();
    let solidX = f2Slab!.x;
    let solidZ = f2Slab!.z;
    // Ajustar ligeramente si el centro coincidiera con un muro OBB vertical
    if (campusSegmentFraction({ x: solidX, y: 1.25, z: solidZ }, { x: solidX, y: 5.5, z: solidZ }) === 1) {
      for (const offset of [0.8, -0.8, 1.5, -1.5]) {
        if (Math.abs(resolveWalkableGroundY(f2Slab!.x + offset, 4.35, f2Slab!.z) - 4.28) < 0.05) {
          solidX = f2Slab!.x + offset;
          solidZ = f2Slab!.z;
          break;
        }
      }
    }
    expect(campusSegmentFraction({ x: solidX, y: 1.25, z: solidZ }, { x: solidX, y: 5.5, z: solidZ })).toBeLessThan(1);

    // Dentro del hueco de escalera abierto la visión vertical debe mantenerse libre (sin muro bloqueando)
    const stairHi = WALKABLE_SURFACES.find((s) => /^E\d_Stairs_S\d_HI$/.test(s.id));
    expect(stairHi).toBeDefined();
    expect(
      campusSegmentFraction(
        { x: stairHi!.x, y: 3.1, z: stairHi!.z },
        { x: stairHi!.x, y: 4.5, z: stairHi!.z },
      ),
    ).toBe(1);

    // NpcAiService en Piso 1 NO adquiere ni persigue a un enemigo encima suyo en Piso 2
    const ai = new NpcAiService();
    const npcFloor1: NpcActor = {
      sessionId: "npc_f1",
      npcModel: "werner_olmos",
      teamId: "",
      isAlive: true,
      x: solidX,
      y: 0.08,
      z: solidZ,
      rotY: 0,
      handItemId: "BOOK",
      attackReadyAt: 0,
      immunityUntil: 0,
      animState: "idle",
      level: 1,
    };
    const humanFloor2: NpcActor = {
      sessionId: "hum_f2",
      npcModel: "",
      teamId: "T1",
      isAlive: true,
      x: solidX + 0.5,
      y: 4.28,
      z: solidZ,
      rotY: 0,
      handItemId: "",
      attackReadyAt: 0,
      immunityUntil: 0,
      animState: "idle",
      level: 1,
    };
    const decision = ai.decide(npcFloor1, [npcFloor1, humanFloor2], "PURGE_ACTIVE", 10_000);
    expect(decision.targetSessionId).toBeUndefined();
  });

  it("AUD-033: procesa ráfaga de inputs FIFO sin sobrescribir pasos y libera asiento sin paso doble", async () => {
    // projectMotion re-colisiona tras actualizar Y al subir un desnivel
    const stairLo = WALKABLE_SURFACES.find((s) => s.kind === "ramp" && s.id.includes("_Stairs_"));
    expect(stairLo).toBeDefined();
    const stepped = projectMotion(
      { x: stairLo!.x, y: 0.08, z: stairLo!.z, velocityY: 0, grounded: true },
      { seq: 1, moveX: 0, moveZ: 0.3, yaw: 0, sprint: false, jump: false },
    );
    expect(Number.isFinite(stepped.y)).toBe(true);

    vi.useFakeTimers();
    const { room, send } = await roomHarness(["ana", "bea"]);
    send("ana", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    send("bea", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    vi.advanceTimersByTime(15_000);
    expect(room.state.phase).toBe("PRE_PURGE");

    const ana = room.state.players.get("ana")!;
    // Ubicar a ana en espacio abierto seguro y enviar 3 inputs consecutivos en un mismo tick
    ana.x = -50.0;
    ana.y = 0.06;
    ana.z = 128.0;
    ana.velocityY = 0;
    ana.grounded = true;
    const startZ = ana.z;
    send("ana", CLIENT_MESSAGES.PLAYER_INPUT, { seq: 101, moveX: 0, moveZ: 1, yaw: 0, sprint: false, jump: false });
    send("ana", CLIENT_MESSAGES.PLAYER_INPUT, { seq: 102, moveX: 0, moveZ: 1, yaw: 0, sprint: false, jump: false });
    send("ana", CLIENT_MESSAGES.PLAYER_INPUT, { seq: 103, moveX: 0, moveZ: 1, yaw: 0, sprint: false, jump: false });

    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    const after1TickZ = ana.z;
    expect(ana.lastProcessedSeq).toBe(101);
    expect(after1TickZ).toBeLessThan(startZ);

    vi.advanceTimersByTime(MOVEMENT_TICK_MS * 2);
    expect(ana.lastProcessedSeq).toBe(103);
    expect(ana.z).toBeLessThan(after1TickZ - 0.15);

    // Sentar a ana en un asiento libre y verificar que al moverse su asiento se libera con 1 transición limpia
    const extSeat = SEAT_POINTS.find((s) => s.zone === "Campus_Pasillos")!;
    ana.x = extSeat.x - Math.sin(extSeat.facingYaw) * 0.7;
    ana.y = getSeatFloorY(extSeat);
    ana.z = extSeat.z - Math.cos(extSeat.facingYaw) * 0.7;
    send("ana", CLIENT_MESSAGES.SEAT_TOGGLE, { seatId: extSeat.id });
    expect(ana.seatedSeatId).toBe(extSeat.id);

    send("ana", CLIENT_MESSAGES.PLAYER_INPUT, { seq: 104, moveX: 0, moveZ: 1, yaw: 0, sprint: false, jump: false });
    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    expect(ana.seatedSeatId).toBe("");
    expect(ana.lastProcessedSeq).toBe(104);
  });

  it("AUD-034, AUD-035 y AUD-044: alinea driverExit/spawns en explanada, libera jardín E3-E4 y elimina dimensiones 0", () => {
    expect(NPC_AI.driverExit).toEqual(BUS_ROUTE.driverExit);
    expect(
      resolveCampusCollisions(
        BUS_ROUTE.driverExit.x,
        BUS_ROUTE.driverExit.y,
        BUS_ROUTE.driverExit.z,
        PLAYER_RADIUS,
        PLAYER_HEIGHT,
      ).collided,
    ).toBe(false);

    expect(SPAWN_PLAYER_POINTS.length).toBeGreaterThanOrEqual(20);
    for (const sp of SPAWN_PLAYER_POINTS.slice(0, 20)) {
      expect(sp.x).toBeGreaterThanOrEqual(-52);
      expect(sp.x).toBeLessThanOrEqual(-38);
      expect(sp.z).toBeGreaterThanOrEqual(123);
      expect(sp.z).toBeLessThanOrEqual(135);
      expect(resolveWalkableGroundY(sp.x, 0.2, sp.z)).toBeGreaterThanOrEqual(0);
      expect(resolveCampusCollisions(sp.x, 0.06, sp.z, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
    }

    for (let i = 27; i <= 30; i += 1) {
      expect(WALL_COLLIDERS.some((w) => w.id === `WALL_GARDEN_E3E4_${i}`)).toBe(false);
    }
    for (let i = 1; i <= 4; i += 1) {
      expect(FURNITURE_COLLIDERS.some((f) => f.id === `FURN_ENV_GARDEN_0${i}`)).toBe(true);
    }

    const invalidDims = ALL_ORIENTED_COLLIDERS.filter(
      (b) => !Number.isFinite(b.width) || !Number.isFinite(b.depth) || !Number.isFinite(b.height) || b.width <= 0 || b.depth <= 0 || b.height <= 0,
    );
    expect(invalidDims).toHaveLength(0);
  });
});
