import { describe, expect, it } from "vitest";
import { CAMPUS_COLLIDERS, PLAYER_RADIUS, ZONE_INFIRMARY_ED2 } from "@purge/shared";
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
      !b.id.startsWith("COLLIDER_PERIMETER") && b.max.y >= 2 && (b.max.x - b.min.x) > 2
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
});
