import {
  CAMPUS_COLLIDERS,
  CLIENT_MESSAGES,
  COMBO_STEPS,
  CROUCH_SPEED_MPS,
  DEFAULT_CHARACTER_APPEARANCE,
  DODGE_COOLDOWN_MS,
  DODGE_DURATION_MS,
  MOVEMENT_TICK_MS,
  OWNER_AREA_ATTACK_COOLDOWN_MS,
  OWNER_AREA_ATTACK_DAMAGE,
  OWNER_AREA_ATTACK_RADIUS_M,
  OWNER_MODEL_ID,
  PLAYER_RADIUS,
  PURGE_ACTIVE_MS,
  SERVER_MESSAGES,
  WALK_SPEED_MPS,
  circleIntersectsAABB,
} from "@purge/shared";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { roomHarness } from "./roomHarness.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Bloque 2: combate, esquive, agacharse, combo y onda expansiva exclusiva", () => {
  it("rechaza la onda expansiva (magic_area) para usuarios normales sin causar daño ni empuje", async () => {
    vi.stubEnv("ADMIN_EMAILS", "owner.test@itla.edu.do");
    vi.stubEnv("AUTH_SECRET", "bloque2-test-secret");

    const { room, send, clients } = await roomHarness(["student.a", "student.b"]);
    const attacker = room.state.players.get("student.a")!;
    const rival = room.state.players.get("student.b")!;
    room.state.phase = "PURGE_ACTIVE";
    attacker.x = 0; attacker.z = 0;
    rival.x = 2.0; rival.z = 0; rival.hp = 100;

    send("student.a", CLIENT_MESSAGES.MAGIC_AREA_ATTACK, {});

    expect(rival.hp).toBe(100);
    expect(rival.x).toBe(2.0);
    expect(rival.z).toBe(0);
    expect(clients.get("student.a")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "EXCLUSIVE_ABILITY_FORBIDDEN" }),
    );
  });

  it("permite a ADMIN_EMAILS ejecutar la onda expansiva: daña 15 HP, empuja rivales <= 5.0 m respetando colisiones y exige cooldown de 12 s", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    vi.stubEnv("ADMIN_EMAILS", "owner.test@itla.edu.do");
    vi.stubEnv("AUTH_SECRET", "bloque2-test-secret");

    const { room, send, clients } = await roomHarness(["owner.test", "rival.near", "rival.far"]);
    const internals = room as unknown as {
      spawnNpcs: () => void;
      setPhase: (phase: "PRE_PURGE" | "PURGE_ACTIVE" | "PURGE_PAUSE" | "MATCH_END", durationMs: number) => void;
    };

    // Equipar skin exclusiva de propietario
    send("owner.test", CLIENT_MESSAGES.UPDATE_CHARACTER_APPEARANCE, {
      ...DEFAULT_CHARACTER_APPEARANCE,
      modelId: OWNER_MODEL_ID,
      outfitId: "owner_emerald",
    });

    room.state.phase = "PRE_PURGE";
    internals.spawnNpcs();
    internals.setPhase("PURGE_ACTIVE", PURGE_ACTIVE_MS);

    const owner = room.state.players.get("owner.test")!;
    const nearRival = room.state.players.get("rival.near")!;
    const farRival = room.state.players.get("rival.far")!;
    const enemyNpc = room.state.players.get("npc:alex")!;

    // Alejar otros NPCs para aislar la prueba en la plaza central libre de muros.
    for (const p of room.state.players.values()) {
      if (p.npcModel && p.sessionId !== enemyNpc.sessionId) {
        p.x = 55; p.z = 55;
      }
    }

    owner.x = 0; owner.z = 0; owner.hp = 100;
    nearRival.x = 2.0; nearRival.z = 0; nearRival.hp = 100;
    enemyNpc.x = 0; enemyNpc.z = -3.0; enemyNpc.hp = 100;
    farRival.x = OWNER_AREA_ATTACK_RADIUS_M + 2.0; farRival.z = 0; farRival.hp = 100;

    send("owner.test", CLIENT_MESSAGES.MAGIC_AREA_ATTACK, {});

    // 15 HP de daño solo a los objetivos dentro de 5.0 m
    expect(nearRival.hp).toBe(100 - OWNER_AREA_ATTACK_DAMAGE);
    expect(enemyNpc.hp).toBe(100 - OWNER_AREA_ATTACK_DAMAGE);
    expect(farRival.hp).toBe(100);
    expect(owner.attackStyle).toBe("magic_area");
    expect(owner.animState).toBe("attack");
    expect(owner.lastAreaAttackAt).toBeGreaterThan(0);

    // Empuje radial hacia afuera desde (0, 0)
    expect(nearRival.x).toBeGreaterThan(2.5);
    expect(enemyNpc.z).toBeLessThan(-3.5);
    expect(farRival.x).toBe(OWNER_AREA_ATTACK_RADIUS_M + 2.0);

    // Ningún objetivo empujado queda dentro de un collider del mapa
    for (const target of [nearRival, enemyNpc]) {
      const collides = CAMPUS_COLLIDERS.some((c) => circleIntersectsAABB(target.x, target.z, PLAYER_RADIUS, c));
      expect(collides).toBe(false);
    }

    // Cooldown de 12 s: rechaza inmediatamente después
    const hpAfterFirst = nearRival.hp;
    nearRival.x = 2.0; nearRival.z = 0;
    vi.advanceTimersByTime(OWNER_AREA_ATTACK_COOLDOWN_MS - 1000);
    send("owner.test", CLIENT_MESSAGES.MAGIC_AREA_ATTACK, {});
    expect(nearRival.hp).toBe(hpAfterFirst);
    expect(clients.get("owner.test")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "AREA_ATTACK_COOLDOWN", message: expect.stringMatching(/Onda expansiva en enfriamiento/i) }),
    );

    // Al completar los 12 s vuelve a estar disponible
    vi.advanceTimersByTime(1100);
    send("owner.test", CLIENT_MESSAGES.MAGIC_AREA_ATTACK, {});
    expect(nearRival.hp).toBe(hpAfterFirst - OWNER_AREA_ATTACK_DAMAGE);
  });

  it("el esquive (dodge) evita daño durante su ventana de evasión y respeta el cooldown de 2.5 s", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });

    const { room, send, clients } = await roomHarness(["dodger", "attacker"]);
    const dodger = room.state.players.get("dodger")!;
    const attacker = room.state.players.get("attacker")!;
    room.state.phase = "PURGE_ACTIVE";

    dodger.x = 0; dodger.z = 0; dodger.rotY = 0; dodger.hp = 100;
    attacker.x = 0; attacker.z = -1.2; attacker.rotY = Math.PI; attacker.handItemId = "LAPTOP";

    // Ejecutar esquive
    send("dodger", CLIENT_MESSAGES.DODGE_INTENT, {});
    expect(dodger.dodge).toBe(true);
    expect(dodger.animState).toBe("dodge");
    expect(dodger.dodgeReadyAt - Date.now()).toBeGreaterThanOrEqual(DODGE_COOLDOWN_MS - 50);

    // Golpe durante la ventana de evasión (~350 ms) NO debe hacer daño
    send("attacker", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "dodger" });
    expect(dodger.hp).toBe(100);
    expect(clients.get("attacker")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.COMBAT_FEEDBACK,
      expect.objectContaining({ kind: "miss", message: expect.stringMatching(/esquivó/i) }),
    );
    expect(clients.get("dodger")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.COMBAT_FEEDBACK,
      expect.objectContaining({ kind: "pickup", message: "¡Esquivado!" }),
    );

    // Al avanzar el tick de simulación, el jugador se desplaza hacia atrás y al terminar la ventana vuelve a ser vulnerable
    vi.advanceTimersByTime(DODGE_DURATION_MS + MOVEMENT_TICK_MS);
    expect(dodger.dodge).toBe(false);
    expect(dodger.z).toBeGreaterThan(0.5);

    // Intentar esquivar de nuevo antes de 2.5 s debe rechazarse
    const prevReadyAt = dodger.dodgeReadyAt;
    send("dodger", CLIENT_MESSAGES.DODGE_INTENT, {});
    expect(dodger.dodge).toBe(false);
    expect(dodger.dodgeReadyAt).toBe(prevReadyAt);

    // Después de expirar la ventana de evasión, un ataque sí impacta
    attacker.x = dodger.x;
    attacker.z = dodger.z - 1.2;
    attacker.attackReadyAt = 0;
    send("attacker", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "dodger" });
    expect(dodger.hp).toBeLessThan(100);
    expect(dodger.hit).toBe(true);

    // Después del cooldown completo de 2.5 s puede volver a esquivar
    vi.advanceTimersByTime(DODGE_COOLDOWN_MS);
    send("dodger", CLIENT_MESSAGES.DODGE_INTENT, {});
    expect(dodger.dodge).toBe(true);
  });

  it("sincroniza agacharse (crouch), retroceso herido y el ciclo de combo de 4 golpes (comboStep)", async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });

    const { room, send } = await roomHarness(["fighter", "dummy"]);
    const fighter = room.state.players.get("fighter")!;
    const dummy = room.state.players.get("dummy")!;
    room.state.phase = "PURGE_ACTIVE";
    fighter.x = 0; fighter.z = 0; fighter.rotY = 0; fighter.handItemId = "STONE";
    dummy.x = 0; dummy.z = -1.2; dummy.hp = 100;

    // 1) Agacharse quieto -> crouch=true y animState="crouch_idle"
    send("fighter", CLIENT_MESSAGES.PLAYER_INPUT, {
      moveX: 0, moveZ: 0, sprint: false, crouch: true, jump: false, yaw: 0, seq: 1,
    });
    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    expect(fighter.crouch).toBe(true);
    expect(fighter.animState).toBe("crouch_idle");

    // 2) Agachado caminando -> animState="crouch_walk" y velocidad reducida (CROUCH_SPEED_MPS < WALK_SPEED_MPS)
    const startZ = fighter.z;
    send("fighter", CLIENT_MESSAGES.PLAYER_INPUT, {
      moveX: 0, moveZ: 1, sprint: true, crouch: true, jump: false, yaw: 0, seq: 2,
    });
    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    const crouchDist = Math.abs(fighter.z - startZ);
    expect(fighter.crouch).toBe(true);
    expect(fighter.animState).toBe("crouch_walk");
    expect(crouchDist).toBeCloseTo(CROUCH_SPEED_MPS * (MOVEMENT_TICK_MS / 1000), 2);
    expect(crouchDist).toBeLessThan(WALK_SPEED_MPS * (MOVEMENT_TICK_MS / 1000) * 0.7);

    // 3) De pie y herido (<= 35% HP) retrocediendo -> animState="walk_back_injured"
    fighter.hp = 30;
    send("fighter", CLIENT_MESSAGES.PLAYER_INPUT, {
      moveX: 0, moveZ: -1, sprint: false, crouch: false, jump: false, yaw: 0, seq: 3,
    });
    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    expect(fighter.crouch).toBe(false);
    expect(fighter.animState).toBe("walk_back_injured");

    // 4) Combo de 4 golpes consecutivos: comboStep cicla 0 -> 1 -> 2 -> 3 -> 0
    send("fighter", CLIENT_MESSAGES.PLAYER_INPUT, {
      moveX: 0, moveZ: 0, sprint: false, crouch: false, jump: false, yaw: 0, seq: 4,
    });
    fighter.x = 0; fighter.z = 0; fighter.rotY = 0;
    dummy.x = 0; dummy.z = -1.2; dummy.hp = 500; dummy.maxHp = 500;
    const seenSteps: number[] = [];
    for (let i = 0; i < COMBO_STEPS + 1; i += 1) {
      fighter.attackReadyAt = 0;
      send("fighter", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "dummy" });
      seenSteps.push(fighter.comboStep);
      vi.advanceTimersByTime(300);
    }
    expect(seenSteps).toEqual([0, 1, 2, 3, 0]);
  });
});
