import { describe, expect, it } from "vitest";
import {
  ALL_ORIENTED_COLLIDERS,
  BUS_ROUTE,
  CAMPUS_COLLIDERS,
  FURNITURE_COLLIDERS,
  ITEM_IDS,
  ITEM_MODEL_URLS,
  MAP_BOUNDS,
  NPC_CATALOG,
  NPC_MODELS,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  SEAT_POINTS,
  SPAWN_BACKPACK_POINTS,
  SPAWN_LOOT_POINTS,
  SPAWN_PLAYER_POINTS,
  WALKABLE_SURFACES,
  WALL_COLLIDERS,
  ZONE_INFIRMARY_ED2,
  circleIntersectsAABB,
  circleIntersectsOBB,
  getSeatFloorY,
  resolveCampusCollisions,
  resolveWalkableGroundY,
} from "@purge/shared";
import {
  clampDisplacement,
  sanitizeInput,
  simulateMovementTick,
  type MovablePlayerState,
} from "../services/MovementService.js";

function makePlayer(overrides: Partial<MovablePlayerState> = {}): MovablePlayerState {
  return {
    x: 0,
    y: 0,
    z: 0,
    rotY: 0,
    velocityY: 0,
    grounded: true,
    zoneId: "AUDIO_ZONE_EXTERIOR",
    inInfirmary: false,
    lastProcessedSeq: 0,
    ...overrides,
  };
}

describe("MovementService", () => {
  it("rechaza exceso de velocidad / teletransporte recortando el desplazamiento", () => {
    const current = { x: 0, z: 0 };
    const target = { x: 100, z: 0 }; // intento de teletransporte
    const clamped = clampDisplacement(current.x, current.z, target.x, target.z);

    expect(clamped.rejectedTeleport).toBe(true);
    expect(clamped.x).toBeLessThan(1); // máximo por tick es muy pequeño (~0.4m)
    expect(clamped.z).toBe(0);

    // También a través de simulateMovementTick: un input normal no puede mover 100m.
    const player = makePlayer({ x: 0, z: 0 });
    const before = { x: player.x, z: player.z };
    const result = simulateMovementTick(player, {
      moveX: 0,
      moveZ: 1,
      yaw: 0,
      sprint: true,
      jump: false,
      seq: 1,
    });
    const dist = Math.hypot(result.x - before.x, result.z - before.z);
    expect(dist).toBeLessThanOrEqual(0.5); // <= sprint_speed * tick * margen
    expect(result.rejectedTeleport).toBe(false);
  });

  it("resuelve colisión contra muros AABB (no atraviesa collider sólido)", () => {
    // Usa un collider interior real (no perímetro) para evitar interacción con clamp de bounds
    const wall = CAMPUS_COLLIDERS.find((b) =>
      b.id.startsWith("ED") && b.max.y >= 2 && (b.max.x - b.min.x) > 2
    ) ?? CAMPUS_COLLIDERS[0];
    // Colocar jugador justo al sur del muro, centrado en X, y mover hacia -Z (norte) contra el muro
    const startX = (wall.min.x + wall.max.x) / 2;
    const startZ = wall.max.z + PLAYER_RADIUS + 0.05;
    const player = makePlayer({ x: startX, y: 0, z: startZ, rotY: 0 });
    const result = simulateMovementTick(player, {
      moveX: 0,
      moveZ: 1, // forward (hacia -Z)
      yaw: 0,
      sprint: true,
      jump: false,
      seq: 1,
    });

    // No debe cruzar la cara sur del muro
    expect(result.z).toBeGreaterThanOrEqual(wall.max.z + PLAYER_RADIUS - 0.08);
    expect(result.collided).toBe(true);
  });

  it("detecta la zona de enfermería del Edificio 2", () => {
    const centerX = (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2;
    const centerZ = (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2;
    const player = makePlayer({ x: centerX, y: 0, z: centerZ }); // dentro de ZONE_INFIRMARY_ED2
    const result = simulateMovementTick(player, {
      moveX: 0,
      moveZ: 0,
      yaw: 0,
      sprint: false,
      jump: false,
      seq: 1,
    });

    expect(result.zoneId).toBe("AUDIO_ZONE_INFIRMARY");
    expect(result.inInfirmary).toBe(true);
  });

  it("sanitiza input inválido sin romper la simulación", () => {
    const sanitized = sanitizeInput({
      moveX: 999,
      moveZ: -999,
      yaw: Number.NaN,
      sprint: true,
      jump: false,
      seq: 3.7,
    });
    expect(sanitized.moveX).toBe(1);
    expect(sanitized.moveZ).toBe(-1);
    expect(Number.isFinite(sanitized.yaw)).toBe(true);
    expect(sanitized.seq).toBe(3);

    const player = makePlayer();
    const result = simulateMovementTick(player, { moveX: "bad" as unknown as number, moveZ: undefined, yaw: undefined, sprint: false, jump: false, seq: 1 });
    expect(Number.isFinite(result.x)).toBe(true);
    expect(Number.isFinite(result.z)).toBe(true);
  });

  it("integra las cajas orientadas de muebles (incluidos bancos exteriores y mostrador E4) sin bloquear otros pisos", () => {
    expect(FURNITURE_COLLIDERS.length).toBeGreaterThanOrEqual(430);
    expect(SEAT_POINTS.length).toBeGreaterThan(600);
    expect(WALL_COLLIDERS.length).toBeGreaterThan(500);
    expect(WALKABLE_SURFACES.length).toBeGreaterThan(50);
    expect(BUS_ROUTE.entry.length).toBeGreaterThan(5);
    expect(Object.keys(ITEM_MODEL_URLS)).toHaveLength(ITEM_IDS.length);

    // Edificio 4 Piso 2: puerta de Sala de Estudios y pasillo junto al mostrador curvo despejados (>= 1.4 m) y puertas sin vidrio cruzado.
    expect(resolveCampusCollisions(10.35, 4.28, 13.85, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
    expect(resolveCampusCollisions(12.20, 4.28, 14.50, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
    expect(resolveCampusCollisions(8.42, 4.28, -9.20, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
    expect(resolveCampusCollisions(12.50, 4.28, -17.80, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);

    // Bancos exteriores de madera/concreto (ENV_Benches) bloquean atravesarlos, pero permiten acercarse por el frente para [E].
    const extBenches = FURNITURE_COLLIDERS.filter((f) => /^FURN_ENV_(BENCH|CONC_E1E2|GARDEN)_/.test(f.id));
    expect(extBenches.length).toBeGreaterThanOrEqual(35);
    for (const bench of extBenches) {
      const hitCenter = simulateMovementTick(
        makePlayer({ x: bench.x, y: 0, z: bench.z, rotY: 0 }),
        { moveX: 0, moveZ: 0, yaw: 0, sprint: false, jump: false, seq: 1 },
      );
      expect(hitCenter.collided).toBe(true);
    }

    // Toma un mueble real de Piso 1 y comprueba que empuja fuera a un jugador en y=0,
    // pero un jugador en Piso 2 (y=4.28) no queda bloqueado por muebles de Piso 1.
    const deskF1 = FURNITURE_COLLIDERS.find((f) => f.y < 2 && f.width >= 1 && f.depth >= 0.5)!;
    expect(deskF1).toBeDefined();
    const resF1 = simulateMovementTick(
      makePlayer({ x: deskF1.x, y: 0, z: deskF1.z, rotY: 0 }),
      { moveX: 0, moveZ: 0, yaw: 0, sprint: false, jump: false, seq: 1 },
    );
    expect(resF1.collided).toBe(true);

    const deskF2 = FURNITURE_COLLIDERS.find((f) => f.y > 4.2 && f.width >= 1 && f.depth >= 0.5)!;
    expect(deskF2).toBeDefined();
    // Un jugador en Piso 1 debajo de un mueble de Piso 2 no colisiona con ese mueble.
    expect(deskF2.y - deskF2.height * 0.5).toBeGreaterThan(3.5);
  });

  it("calcula elevaciones caminables para escaleras, piso 2, gradas de cancha y foso/gradas del anfiteatro", () => {
    expect(resolveWalkableGroundY(-26, 0, 32)).toBe(0);
    expect(resolveWalkableGroundY(-0.8, -1.5, -29.6)).toBeCloseTo(-1.6, 1);
    const stairRamp = WALKABLE_SURFACES.find((s) => s.id === "E1_Stairs_S1_LO")!;
    expect(stairRamp).toBeDefined();
    const midY = resolveWalkableGroundY(stairRamp.x, 1.0, stairRamp.z);
    expect(midY).toBeGreaterThan(0.5);
    expect(midY).toBeLessThan(2.3);

    // Subir escalón a escalón por CANCHA_Bleachers hasta la grada superior (3.11 m) sin hundirse en el concreto.
    let canchaY = 0;
    for (let id = 19; id <= 29; id += 1) {
      const step = WALKABLE_SURFACES.find((s) => s.id === `CANCHA_STEP_${id}`)!;
      expect(step).toBeDefined();
      canchaY = resolveWalkableGroundY(step.x, canchaY, step.z);
      expect(canchaY).toBeGreaterThanOrEqual(step.yStart - 0.05);
    }
    expect(canchaY).toBeCloseTo(3.11, 2);

    // Subir escaleras completas de E5 (LO -> LAND -> HI -> Piso 2 a 4.28 m) sin caer al piso 1.
    let e5Y = 0.08;
    for (const [x, z] of [
      [47.48, 75.17],
      [47.4, 76.0],
      [47.33, 76.53],
      [47.2, 78.0],
      [48.3, 78.75],
      [49.4, 78.2],
      [49.55, 77.3],
      [49.64, 76.7],
      [49.7, 75.8],
      [49.8, 75.0],
    ]) {
      const nextY = resolveWalkableGroundY(x, e5Y, z);
      expect(nextY).toBeGreaterThanOrEqual(e5Y - 0.05);
      e5Y = nextY;
    }
    expect(e5Y).toBeCloseTo(4.28, 2);

    // Subir desde el foso del anfiteatro por ANFI_Bleachers hasta el pasillo superior sin hundirse.
    let anfiY = -1.6;
    for (const x of [-3.8, -4.4, -5.0, -5.6, -6.2, -6.8]) {
      const nextY = resolveWalkableGroundY(x, anfiY, -30.5);
      expect(nextY).toBeGreaterThanOrEqual(anfiY);
      anfiY = nextY;
    }
    expect(anfiY).toBeGreaterThanOrEqual(0);
  });

  it("permite subir y luego bajar completamente las escaleras de E1–E7 y Residencia ITLA sin bloqueo en boca superior", () => {
    const worldPointOnSurface = (
      s: { x: number; z: number; rotationY: number },
      lx: number,
      lz: number,
    ) => {
      const c = Math.cos(s.rotationY);
      const sn = Math.sin(s.rotationY);
      return { x: s.x + lx * c + lz * sn, z: s.z - lx * sn + lz * c };
    };

    const flights: Array<readonly [string, string, number, number]> = [
      ["E1", "S1", 0.08, 4.28],
      ["E2", "S1", 0.08, 4.28],
      ["E3", "S1", 0.08, 4.28],
      ["E4", "S1", 0.08, 4.28],
      ["E5", "S1", 0.08, 4.28],
      ["E6", "S1", 0.08, 4.28],
      ["E7", "S1", 0.08, 4.28],
      ["RES", "S1", 0.08, 3.58],
      ["RES", "S2", 3.58, 7.08],
    ];

    for (const [prefix, seg, baseY, topY] of flights) {
      const lo = WALKABLE_SURFACES.find((w) => w.id === `${prefix}_Stairs_${seg}_LO`)!;
      const land = WALKABLE_SURFACES.find((w) => w.id === `${prefix}_Stairs_${seg}_LAND`)!;
      const hi = WALKABLE_SURFACES.find((w) => w.id === `${prefix}_Stairs_${seg}_HI`)!;
      expect(lo && land && hi).toBeTruthy();

      const waypoints: Array<{ x: number; z: number }> = [];
      for (let t = -0.9; t <= 1.01; t += 0.2) waypoints.push(worldPointOnSurface(lo, t * (lo.width * 0.5), 0));
      waypoints.push({ x: land.x, z: land.z });
      for (let t = -1.0; t <= 1.25; t += 0.2) waypoints.push(worldPointOnSurface(hi, t * (hi.width * 0.5), 0));

      // Subir completo sin colisión ni caída
      let yUp = baseY;
      for (const pt of waypoints) {
        const col = resolveCampusCollisions(pt.x, yUp, pt.z, PLAYER_RADIUS, PLAYER_HEIGHT);
        expect(Math.hypot(col.x - pt.x, col.z - pt.z)).toBeLessThan(0.05);
        yUp = resolveWalkableGroundY(pt.x, yUp, pt.z);
      }
      expect(yUp).toBeCloseTo(topY, 1);

      // Bajar completo desde la boca superior (Piso 2 / Piso 3) hasta el nivel inferior sin quedar trabado arriba
      let yDown = topY;
      for (const pt of [...waypoints].reverse()) {
        const col = resolveCampusCollisions(pt.x, yDown, pt.z, PLAYER_RADIUS, PLAYER_HEIGHT);
        expect(Math.hypot(col.x - pt.x, col.z - pt.z)).toBeLessThan(0.05);
        const nextY = resolveWalkableGroundY(pt.x, yDown, pt.z);
        expect(nextY).toBeLessThanOrEqual(yDown + 0.05);
        yDown = nextY;
      }
      expect(yDown).toBeLessThanOrEqual(baseY + 0.25);
    }
  });

  it("todos los spawns (jugadores, NPCs, mochilas y loot) están dentro del mapa y libres de muros y muebles", () => {
    const f1Oriented = ALL_ORIENTED_COLLIDERS.filter(
      (o) => o.y - o.height * 0.5 <= 1.6 && o.y + o.height * 0.5 >= 0.1,
    );
    const allSpawns = [
      ...SPAWN_PLAYER_POINTS,
      ...SPAWN_BACKPACK_POINTS,
      ...SPAWN_LOOT_POINTS,
      ...NPC_MODELS.map((m) => NPC_CATALOG[m].spawn),
    ];
    for (const p of allSpawns) {
      expect(p.x).toBeGreaterThan(MAP_BOUNDS.min.x);
      expect(p.x).toBeLessThan(MAP_BOUNDS.max.x);
      expect(p.z).toBeGreaterThan(MAP_BOUNDS.min.z);
      expect(p.z).toBeLessThan(MAP_BOUNDS.max.z);
      expect(CAMPUS_COLLIDERS.some((b) => circleIntersectsAABB(p.x, p.z, PLAYER_RADIUS, b))).toBe(false);
      expect(f1Oriented.some((o) => circleIntersectsOBB(p.x, p.z, PLAYER_RADIUS, o))).toBe(false);
    }
  });

  it("equipa Residencia_ITLA (pisos 1, 2 y 3) con mobiliario de dormitorio filtrado por piso sin bloquear escaleras", () => {
    const resFurn = FURNITURE_COLLIDERS.filter((f) => f.building === "Residencia_ITLA");
    const dormFurn = resFurn.filter((f) => f.id.startsWith("FURN_RES_DORM_"));
    expect(dormFurn).toHaveLength(112); // 28 habitaciones x 4 muebles (clóset, mesita, cama, escritorio)

    // Piso 1 (8 habs = 32 + 7 lobby/patio = 39), Piso 2 (10 habs = 40), Piso 3 (10 habs = 40)
    expect(resFurn.filter((f) => f.y < 3.4)).toHaveLength(39);
    expect(resFurn.filter((f) => f.y >= 3.4 && f.y < 6.9)).toHaveLength(40);
    expect(resFurn.filter((f) => f.y >= 6.9)).toHaveLength(40);

    // Filtrado vertical por piso: una habitación de Piso 2 (sobre el lobby abierto de Piso 1) bloquea en 3.58 y no en 0.08 ni en 12.0
    const f2Sample = dormFurn.find((f) => f.id === "FURN_RES_DORM_045")!;
    expect(f2Sample).toBeDefined();
    expect(resolveCampusCollisions(f2Sample.x, 0.08, f2Sample.z, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
    expect(resolveCampusCollisions(f2Sample.x, 3.58, f2Sample.z, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(true);
    expect(resolveCampusCollisions(f2Sample.x, 12.0, f2Sample.z, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);

    // 56 puntos de asiento en dormitorios (28 sillas de estudio + 28 bordes de cama) sobre suelo transitable exacto
    const dormSeats = SEAT_POINTS.filter((s) => s.id.startsWith("SEAT_RES_DORM_"));
    expect(dormSeats).toHaveLength(56);
    expect(dormSeats.filter((s) => s.zone.startsWith("Residencia_ITLA_Piso"))).toHaveLength(28);
    expect(dormSeats.filter((s) => s.zone.startsWith("Residencia_ITLA_Cama_Piso"))).toHaveLength(28);

    for (const s of dormSeats) {
      const floorY = getSeatFloorY(s);
      const expectedWalkableY = floorY < 1 ? 0 : floorY;
      expect(resolveWalkableGroundY(s.x, floorY + 0.2, s.z)).toBeCloseTo(expectedWalkableY, 2);
    }
  });
});
