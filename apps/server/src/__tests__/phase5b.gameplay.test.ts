import {
  BUS_DISEMBARK_STEP_MS,
  BUS_DOOR_OPEN_DURATION_MS,
  BUS_DRIVE_DURATION_MS,
  BUS_ROUTE,
  CHAIR_SPAWN_MIN_COUNT,
  CLIENT_MESSAGES,
  MOVEMENT_TICK_MS,
  NPC_MODELS,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  SEAT_INTERACT_MAX_DISTANCE_M,
  SEAT_POINTS,
  SERVER_MESSAGES,
  getMatchChairCount,
  getSeatFloorY,
  resolveCampusCollisions,
} from "@purge/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDisembarkPlan, getTransitTotalDurationMs } from "../services/BusLobbyService.js";
import {
  equipBackpackFromHand,
  generateWorldLoot,
  pickupWorldItem,
  type InventoryPlayerLike,
  type WorldItemLike,
} from "../services/InventoryService.js";
import {
  giveMedkit,
  giveMedkitToPlayer,
  startMedkitUse,
  tickMedkitHealing,
  type MedkitPlayerLike,
} from "../services/MedkitService.js";
import { NpcAiService, type NpcActor } from "../services/NpcAiService.js";
import { standUpFromSeat, toggleSeat } from "../services/SeatService.js";
import { WorldItemState } from "../rooms/schema/WorldItemState.js";
import { roomHarness } from "./roomHarness.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("Fase 5B: desembarque uno a uno, asientos del campus, sillas CHAIR y restricciones a docentes", () => {
  it("planifica desembarque secuencial uno a uno solo para humanos y excluye docentes del bus", async () => {
    vi.useFakeTimers();

    // 1) Servicio puro: filtra NPCs y escalona humanos cada BUS_DISEMBARK_STEP_MS (500 ms) tras recorrido + apertura Door_Front.
    const plan = buildDisembarkPlan([
      { sessionId: "npc:alex", teamId: "", seatId: "SEAT_R_01", npcModel: "alex" },
      { sessionId: "h3", teamId: "", seatId: "SEAT_L_05" },
      { sessionId: "h1", teamId: "", seatId: "SEAT_R_01" },
      { sessionId: "h2", teamId: "", seatId: "SEAT_L_01" },
    ]);
    expect(plan).toHaveLength(3);
    expect(plan.map((e) => e.sessionId)).toEqual(["h1", "h2", "h3"]);
    expect(plan.map((e) => e.order)).toEqual([0, 1, 2]);
    expect(plan[0].startOffsetMs).toBe(BUS_DRIVE_DURATION_MS + BUS_DOOR_OPEN_DURATION_MS);
    expect(plan[1].startOffsetMs - plan[0].startOffsetMs).toBe(BUS_DISEMBARK_STEP_MS);
    expect(plan[2].startOffsetMs - plan[1].startOffsetMs).toBe(BUS_DISEMBARK_STEP_MS);

    // Ruta del bus sin recortar por la isla de Primera Rotonda (-55.108, 146.974, radio isla ~13.65 m).
    for (const pt of BUS_ROUTE.entry.slice(7)) {
      expect(Math.hypot(pt.x - (-55.108), pt.z - 146.974)).toBeGreaterThanOrEqual(14.0);
    }

    // 2) Integración en PurgeRoom: durante LOBBY_BUS y BUS_TRANSIT no hay NPCs; solo humanos bajan del bus.
    const { room, send } = await roomHarness(["ana", "bea", "cam"]);
    expect([...room.state.players.values()].every((p) => !p.npcModel)).toBe(true);

    send("ana", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    send("bea", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    send("cam", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });

    expect(room.state.phase).toBe("BUS_TRANSIT");
    expect(room.state.busTransitStartedAt).toBeGreaterThan(0);
    // Ningún docente sube ni viaja en el bus.
    expect([...room.state.players.values()].some((p) => Boolean(p.npcModel))).toBe(false);

    const orders = ["ana", "bea", "cam"]
      .map((id) => room.state.players.get(id)!.disembarkOrder)
      .sort((a, b) => a - b);
    expect(orders).toEqual([0, 1, 2]);

    const expectedTransitMs = getTransitTotalDurationMs(plan);
    vi.advanceTimersByTime(expectedTransitMs + 50);

    expect(room.state.phase).toBe("PRE_PURGE");
    // Al finalizar el desembarque, los humanos quedan en el campus (disembarkOrder = -1)
    // y los 20 docentes aparecen directamente en sus spawns del campus.
    for (const id of ["ana", "bea", "cam"]) {
      const p = room.state.players.get(id)!;
      expect(p.disembarkOrder).toBe(-1);
      expect(p.seatedSeatId).toBe("");
    }
    const npcs = [...room.state.players.values()].filter((p) => Boolean(p.npcModel));
    expect(npcs).toHaveLength(NPC_MODELS.length);
    expect(npcs.every((n) => n.disembarkOrder === -1 && n.seatId === "")).toBe(true);
  });

  it("permite sentarse/levantarse en SEAT_POINTS, bloquea asiento ocupado y libera al moverse, recibir daño o desconectarse", async () => {
    vi.useFakeTimers();
    const { room, send, leave, clients } = await roomHarness(["ana", "bea", "cam"]);
    room.state.phase = "PURGE_ACTIVE";
    const ana = room.state.players.get("ana")!;
    const bea = room.state.players.get("bea")!;

    // Asiento real de Piso 1 del campus
    const seat = SEAT_POINTS.find((s) => s.zone === "Corredor_E1_E2_BancoX") ?? SEAT_POINTS[0];
    const seatFloorY = getSeatFloorY(seat);

    // 1) Rechaza si está lejos (> 2.2 m)
    ana.x = seat.x + 6;
    ana.y = seatFloorY;
    ana.z = seat.z;
    send("ana", CLIENT_MESSAGES.SEAT_TOGGLE, { seatId: seat.id });
    expect(ana.seatedSeatId).toBe("");
    expect(clients.get("ana")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "SEAT_TOO_FAR" }),
    );

    // 2) Sentarse cerca del asiento
    ana.x = seat.x + 0.8;
    ana.y = seatFloorY;
    ana.z = seat.z;
    send("ana", CLIENT_MESSAGES.SEAT_TOGGLE, { seatId: seat.id });
    expect(ana.seatedSeatId).toBe(seat.id);
    expect(ana.animState).toBe("seated");
    expect(ana.x).toBeCloseTo(seat.x, 3);
    expect(ana.y).toBeCloseTo(seatFloorY, 3);
    expect(ana.z).toBeCloseTo(seat.z, 3);
    expect(ana.rotY).toBeCloseTo(seat.facingYaw, 3);

    // 3) Otro jugador no puede sentarse en el mismo asiento ya ocupado
    bea.x = seat.x + 0.5;
    bea.y = seatFloorY;
    bea.z = seat.z;
    send("bea", CLIENT_MESSAGES.SEAT_TOGGLE, { seatId: seat.id });
    expect(bea.seatedSeatId).toBe("");
    expect(clients.get("bea")!.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.ERROR,
      expect.objectContaining({ code: "SEAT_OCCUPIED" }),
    );

    // 4) Se libera automáticamente al presionar movimiento
    send("ana", CLIENT_MESSAGES.PLAYER_INPUT, { seq: 1, moveZ: 1, moveX: 0, yaw: 0, sprint: false, jump: false });
    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    expect(ana.seatedSeatId).toBe("");
    expect(ana.animState).not.toBe("seated");

    // Ahora bea sí puede ocupar ese asiento
    bea.x = seat.x + 0.4;
    bea.y = seatFloorY;
    bea.z = seat.z;
    send("bea", CLIENT_MESSAGES.SEAT_TOGGLE, { seatId: seat.id });
    expect(bea.seatedSeatId).toBe(seat.id);

    // 5) Se libera automáticamente al recibir daño (atacante de frente al asiento sin obstáculo)
    const fx = -Math.sin(seat.facingYaw);
    const fz = -Math.cos(seat.facingYaw);
    ana.handItemId = "BOOK";
    ana.x = bea.x + fx * 0.9;
    ana.y = bea.y;
    ana.z = bea.z + fz * 0.9;
    ana.rotY = Math.atan2(ana.x - bea.x, ana.z - bea.z);
    send("ana", CLIENT_MESSAGES.ATTACK_INTENT, { targetSessionId: "bea" });
    expect(bea.hp).toBeLessThan(100);
    expect(bea.seatedSeatId).toBe("");

    // 6) Se libera automáticamente al desconectarse
    bea.x = seat.x + 0.4;
    bea.y = seatFloorY;
    bea.z = seat.z;
    send("bea", CLIENT_MESSAGES.SEAT_TOGGLE, { seatId: seat.id });
    expect(bea.seatedSeatId).toBe(seat.id);
    leave("bea");

    // Tras desconectarse bea, ana puede sentarse en ese mismo asiento sin bloqueo
    ana.x = seat.x + 0.5;
    ana.y = seatFloorY;
    ana.z = seat.z;
    send("ana", CLIENT_MESSAGES.SEAT_TOGGLE, { seatId: seat.id });
    expect(ana.seatedSeatId).toBe(seat.id);

    // 7) Rechaza asiento en piso distinto
    const floor2Seat = SEAT_POINTS.find((s) => s.y > 4.2)!;
    const occupied = new Map<string, string>();
    const wrongFloor = toggleSeat({
      player: {
        sessionId: "p1",
        x: floor2Seat.x,
        y: 0,
        z: floor2Seat.z,
        rotY: 0,
        velocityY: 0,
        grounded: true,
        isAlive: true,
        healingUntil: 0,
        crouch: false,
        dodge: false,
        seatedSeatId: "",
        animState: "idle",
      },
      occupiedSeats: occupied,
      requestedSeatId: floor2Seat.id,
    });
    expect(wrongFloor.ok).toBe(false);
    expect(wrongFloor.code).toBe("SEAT_TOO_FAR");

    // 8) Gradas Cancha (35) y Anfiteatro (32) calibradas sin hundir pies en el escalón inferior y bancos exteriores sentables desde el frente.
    const canchaSeat = SEAT_POINTS.find((s) => s.id === "SEAT_CANCHA_T5_035")!;
    expect(canchaSeat.y).toBeCloseTo(2.26, 2);
    expect(getSeatFloorY(canchaSeat)).toBeCloseTo(1.82, 2);
    const anfiSeat = SEAT_POINTS.find((s) => s.id === "SEAT_ANFI_T1_001")!;
    expect(anfiSeat.y).toBeCloseTo(-1.2, 2);
    expect(getSeatFloorY(anfiSeat)).toBeCloseTo(-1.6, 2);

    const extBenchSeat = SEAT_POINTS.find((s) => s.zone === "Campus_Pasillos")!;
    const fxFront = -Math.sin(extBenchSeat.facingYaw);
    const fzFront = -Math.cos(extBenchSeat.facingYaw);
    const frontStandX = extBenchSeat.x + fxFront * 0.75;
    const frontStandZ = extBenchSeat.z + fzFront * 0.75;
    expect(resolveCampusCollisions(frontStandX, 0, frontStandZ, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
    expect(Math.hypot(frontStandX - extBenchSeat.x, frontStandZ - extBenchSeat.z)).toBeLessThanOrEqual(SEAT_INTERACT_MAX_DISTANCE_M);
    const benchSit = toggleSeat({
      player: {
        sessionId: "p_bench",
        x: frontStandX,
        y: 0,
        z: frontStandZ,
        rotY: 0,
        velocityY: 0,
        grounded: true,
        isAlive: true,
        healingUntil: 0,
        crouch: false,
        dodge: false,
        seatedSeatId: "",
        animState: "idle",
      },
      occupiedSeats: new Map(),
      requestedSeatId: extBenchSeat.id,
    });
    expect(benchSit.ok).toBe(true);
    expect(benchSit.action).toBe("SIT");

    // 9) Todos los asientos de dormitorios de Residencia_ITLA (sillas de estudio y bordes de cama en Piso 1, 2 y 3) permiten sentarse y levantarse libres.
    const dormSeats = SEAT_POINTS.filter((s) => s.id.startsWith("SEAT_RES_DORM_"));
    expect(dormSeats).toHaveLength(56);
    for (const dSeat of dormSeats) {
      const baseFloorY = getSeatFloorY(dSeat);
      const seatPlayer = {
        sessionId: "dorm_tester",
        x: dSeat.x,
        y: baseFloorY,
        z: dSeat.z,
        rotY: 0,
        velocityY: 0,
        grounded: true,
        isAlive: true,
        healingUntil: 0,
        crouch: false,
        dodge: false,
        seatedSeatId: "",
        animState: "idle" as const,
      };
      const occ = new Map<string, string>();
      const sitRes = toggleSeat({ player: seatPlayer, occupiedSeats: occ, requestedSeatId: dSeat.id });
      expect(sitRes.ok).toBe(true);
      expect(standUpFromSeat(seatPlayer, occ, { nudgeForward: true })).toBe(true);
      expect(seatPlayer.y).toBeCloseTo(baseFloorY, 2);
      if (dSeat.zone.startsWith("Residencia_ITLA_Cama_")) {
        expect(resolveCampusCollisions(seatPlayer.x, seatPlayer.y, seatPlayer.z, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
      } else {
        // Silla de estudio mira hacia el escritorio; retroceder hacia el pasillo de la habitación debe quedar completamente libre
        const backX = dSeat.x + Math.sin(dSeat.facingYaw) * 0.45;
        const backZ = dSeat.z + Math.cos(dSeat.facingYaw) * 0.45;
        expect(resolveCampusCollisions(backX, baseFloorY, backZ, PLAYER_RADIUS, PLAYER_HEIGHT).collided).toBe(false);
      }
    }
  });

  it("escala dinámicamente la cantidad de sillas CHAIR según jugadores humanos + docentes activos", async () => {
    // Mínimo funcional en práctica sin docentes y escalado lineal jugadores + docentes
    expect(getMatchChairCount(1, 0)).toBe(CHAIR_SPAWN_MIN_COUNT);
    expect(getMatchChairCount(1, 20)).toBe(21);
    expect(getMatchChairCount(4, 20)).toBe(24);
    expect(getMatchChairCount(10, 20)).toBe(30);

    const lootSmall = generateWorldLoot(2, { activeNpcCount: 5 });
    const lootFull = generateWorldLoot(4, { activeNpcCount: 20 });
    const chairsSmall = lootSmall.filter((i) => i.itemKey === "CHAIR");
    const chairsFull = lootFull.filter((i) => i.itemKey === "CHAIR");
    expect(chairsSmall).toHaveLength(getMatchChairCount(2, 5));
    expect(chairsFull).toHaveLength(getMatchChairCount(4, 20));
    expect(chairsFull.length).toBeGreaterThan(chairsSmall.length);

    // En sala real al iniciar PRE_PURGE: el total de CHAIR coincide con humanos + docentes activos
    vi.useFakeTimers();
    const { room, send } = await roomHarness(["ana", "bea"]);
    send("ana", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    send("bea", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    vi.advanceTimersByTime(15_000);
    expect(room.state.phase).toBe("PRE_PURGE");
    const roomChairs = [...room.state.worldItems.values()].filter((w) => w.itemKey === "CHAIR");
    expect(roomChairs).toHaveLength(getMatchChairCount(2, NPC_MODELS.length));
  });

  it("prohíbe a los docentes recoger/usar BACKPACK y MEDKIT pero permite recoger y usar CHAIR", async () => {
    const npcInv: InventoryPlayerLike = {
      sessionId: "npc:alex",
      npcModel: "alex",
      x: 0,
      y: 0,
      z: 0,
      rotY: 0,
      handItemId: "",
      pocketItemId: "",
      hasBackpack: false,
      backpackWeapons: [],
      backpackMedkits: 0,
    };

    const bag: WorldItemLike = { id: "w_bag", itemKey: "BACKPACK", x: 0.4, y: 0.35, z: 0, isBackpack: true };
    const med: WorldItemLike = { id: "w_med", itemKey: "MEDKIT", x: 0.5, y: 0.35, z: 0, isBackpack: false };
    const chair: WorldItemLike = { id: "w_chair", itemKey: "CHAIR", x: 0.6, y: 0.35, z: 0, isBackpack: false };

    // 1) InventoryService bloquea BACKPACK y MEDKIT para NPC, pero permite CHAIR
    expect(pickupWorldItem(npcInv, bag, { equipBackpack: false }).ok).toBe(false);
    expect(pickupWorldItem(npcInv, bag, { equipBackpack: true }).ok).toBe(false);
    expect(pickupWorldItem(npcInv, med).ok).toBe(false);
    expect(npcInv.hasBackpack).toBe(false);
    expect(npcInv.handItemId).toBe("");

    expect(pickupWorldItem(npcInv, chair).ok).toBe(true);
    expect(npcInv.handItemId).toBe("CHAIR");
    expect(equipBackpackFromHand({ ...npcInv, handItemId: "BACKPACK" }).ok).toBe(false);

    // 2) MedkitService bloquea autocuración, curación y entrega de botiquín a/desde NPCs
    const npcMed: MedkitPlayerLike = {
      sessionId: "npc:alex",
      npcModel: "alex",
      teamId: "team_1",
      x: 0,
      y: 0,
      z: 0,
      hp: 50,
      maxHp: 100,
      isAlive: true,
      healingUntil: 0,
      healingStartX: 0,
      healingStartZ: 0,
      handItemId: "MEDKIT",
      pocketItemId: "",
      hasBackpack: false,
      backpackMedkits: 0,
    };
    const humanDonor: MedkitPlayerLike = {
      ...npcMed,
      sessionId: "human_1",
      npcModel: "",
      x: 0.5,
    };
    expect(startMedkitUse(npcMed, 1000, "PURGE_ACTIVE").ok).toBe(false);
    expect(tickMedkitHealing({ ...npcMed, healingUntil: 2000 }, 2500).ok).toBe(false);
    expect(giveMedkit({ donor: humanDonor, receiver: { ...npcMed, handItemId: "" }, now: 1000, phase: "PURGE_ACTIVE" }).ok).toBe(false);
    expect(giveMedkit({ donor: npcMed, receiver: { ...humanDonor, handItemId: "" }, now: 1000, phase: "PURGE_ACTIVE" }).ok).toBe(false);
    expect(giveMedkitToPlayer({ ...npcMed, handItemId: "" })).toBe(false);

    // 3) NpcAiService ignora BACKPACK y MEDKIT y camina hacia CHAIR
    const ai = new NpcAiService();
    const unarmedNpc: NpcActor = {
      sessionId: "npc:alex",
      npcModel: "alex",
      teamId: "team_npcs",
      x: -26,
      y: 0,
      z: 32,
      rotY: 0,
      isAlive: true,
      handItemId: "",
      attackReadyAt: 0,
      immunityUntil: 0,
    };
    const lootNear = [
      { x: -26, y: 0.35, z: 33, itemKey: "BACKPACK" },
      { x: -26, y: 0.35, z: 34, itemKey: "MEDKIT" },
      { x: -26, y: 0.35, z: 27, itemKey: "CHAIR" }, // hacia -Z
    ];
    const dec = ai.decide(unarmedNpc, [unarmedNpc], "PURGE_ACTIVE", 0, lootNear);
    // yaw apunta hacia -Z (~0 rad) en dirección a CHAIR, no hacia +Z (BACKPACK/MEDKIT)
    expect(Math.abs(dec.input.yaw)).toBeLessThan(0.35);
    expect(dec.input.moveZ).toBeGreaterThan(0);

    // 4) En PurgeRoom, un docente desarmado junto a BACKPACK, MEDKIT y CHAIR recoge solo CHAIR
    vi.useFakeTimers();
    const { room, send } = await roomHarness(["ana", "bea"]);
    send("ana", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    send("bea", CLIENT_MESSAGES.TOGGLE_READY, { ready: true });
    vi.advanceTimersByTime(15_000);
    room.state.phase = "PURGE_ACTIVE";

    const alex = room.state.players.get("npc:alex")!;
    alex.handItemId = "";
    alex.x = -26;
    alex.y = 0;
    alex.z = 32;
    room.state.worldItems.clear();
    room.state.worldItems.set("t_bag", new WorldItemState("t_bag", "BACKPACK", -26, 0.35, 32.3, true));
    room.state.worldItems.set("t_med", new WorldItemState("t_med", "MEDKIT", -26, 0.35, 32.4, false));
    room.state.worldItems.set("t_chair", new WorldItemState("t_chair", "CHAIR", -26, 0.35, 32.5, false));

    vi.advanceTimersByTime(MOVEMENT_TICK_MS);
    expect(alex.handItemId).toBe("CHAIR");
    expect(alex.hasBackpack).toBe(false);
    expect(room.state.worldItems.has("t_bag")).toBe(true);
    expect(room.state.worldItems.has("t_med")).toBe(true);
    expect(room.state.worldItems.has("t_chair")).toBe(false);
  });
});
