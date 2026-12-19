import {
  CAMPUS_COLLIDERS, MOVEMENT_TICK_MS, NPC_AI, NPC_CATALOG, NPC_MODELS,
  PLAYER_RADIUS, PURGE_PAUSE_MS, campusSegmentFraction, circleIntersectsAABB,
  npcStats, type NpcModel, type Vec3,
} from "@purge/shared";
import { describe, expect, it } from "vitest";
import { NpcAiService, type NpcActor } from "../services/NpcAiService.js";
import { applyMovementResult, simulateMovementTick } from "../services/MovementService.js";

const plaza = { x: 0, y: 0, z: 0 };
function bot(model: NpcModel, p: Vec3 = NPC_CATALOG[model].spawn) {
  return {
    ...p, sessionId: model, npcModel: model, teamId: "", rotY: 0, isAlive: true,
    handItemId: NPC_CATALOG[model].weapon, attackReadyAt: 0, immunityUntil: 0,
    lastProcessedSeq: 0, velocityY: 0, grounded: true, zoneId: "", inInfirmary: false,
  };
}

function human(x: number, z: number, teamId = ""): NpcActor {
  return { ...bot("alex"), sessionId: "humano", npcModel: "", teamId, x, z };
}

describe("IA de campus", () => {
  it("el chofer baja en la parada y permanece disponible para reclutar, sin atacar", () => {
    const ai = new NpcAiService();
    const driver = bot("chofer");
    const player = human(NPC_AI.driverExit.x, NPC_AI.driverExit.z);
    for (let now = 0; now <= NPC_AI.disembarkMs * 2; now += MOVEMENT_TICK_MS) {
      const { input, targetSessionId } = ai.decide(driver, [driver, player], "PRE_PURGE", now);
      expect(targetSessionId).toBeUndefined();
      applyMovementResult(driver, simulateMovementTick(driver, input), input.seq);
      if (now >= NPC_AI.disembarkMs) {
        expect(Math.hypot(driver.x - player.x, driver.z - player.z)).toBeLessThan(PLAYER_RADIUS);
        expect(input.moveZ).toBe(0);
      }
    }
  });

  it("retarda el ataque según la dificultad, respeta enfriamiento e inmunidad y esquiva", () => {
    const ai = new NpcAiService();
    const npc = bot("rosy_navarro", plaza);
    const enemy = human(0, -1);
    const actors = [npc, enemy];
    const { reactionMs } = npcStats(npc.npcModel, false);
    expect(ai.decide(npc, actors, "PURGE_ACTIVE", 0).targetSessionId).toBeUndefined();
    expect(ai.decide(npc, actors, "PURGE_ACTIVE", reactionMs - 1).targetSessionId).toBeUndefined();
    expect(ai.decide(npc, actors, "PURGE_ACTIVE", reactionMs).targetSessionId).toBe(enemy.sessionId);
    npc.attackReadyAt = reactionMs + NPC_AI.dodgeMs * 2;
    const first = ai.decide(npc, actors, "PURGE_ACTIVE", reactionMs);
    const second = ai.decide(npc, actors, "PURGE_ACTIVE", reactionMs + NPC_AI.dodgeMs);
    expect(first.targetSessionId).toBeUndefined();
    expect(first.input.moveX * second.input.moveX).toBeLessThan(0);
    const immune = { ...enemy, immunityUntil: npc.attackReadyAt + MOVEMENT_TICK_MS };
    expect(ai.decide(npc, [npc, immune], "PURGE_ACTIVE", npc.attackReadyAt).targetSessionId).toBeUndefined();
    expect(ai.decide(npc, actors, "PURGE_PAUSE", immune.immunityUntil).targetSessionId).toBeUndefined();
    ai.clear();
    expect(ai.decide(npc, actors, "PURGE_ACTIVE", immune.immunityUntil).targetSessionId).toBeUndefined();
  });

  it("los reclutados protegen al humano con reacción normal y nunca lo atacan", () => {
    const ai = new NpcAiService();
    const npc = bot("rector_jimmy", plaza);
    npc.teamId = "team";
    const actors = [npc, human(0, -1, npc.teamId), bot("alex", { ...plaza, z: -2 })];
    ai.decide(npc, actors, "PURGE_ACTIVE", 0);
    const fast = npcStats(npc.npcModel, false).reactionMs;
    expect(ai.decide(npc, actors, "PURGE_ACTIVE", fast).targetSessionId).toBeUndefined();
    const normal = npcStats(npc.npcModel, true).reactionMs;
    expect(ai.decide(npc, actors, "PURGE_ACTIVE", normal).targetSessionId).toBe("alex");
  });

  it("no ve a través de paredes ni golpea a otros NPC sin equipo", () => {
    const ai = new NpcAiService();
    const npc = bot("rosy_navarro", { x: 22, y: 0, z: 11 });
    const enemy = human(22, 9);
    expect(campusSegmentFraction(npc, enemy)).toBeLessThan(1);
    const actors = [npc, enemy, bot("james", { ...npc, z: 12 })];
    ai.decide(npc, actors, "PURGE_ACTIVE", 0);
    expect(ai.decide(npc, actors, "PURGE_ACTIVE", NPC_AI.memoryMs).targetSessionId).toBeUndefined();
  });

  it("limita los perseguidores simultáneos por objetivo", () => {
    const ai = new NpcAiService();
    const bots = NPC_MODELS.map((model) => bot(model, plaza));
    const actors = [...bots, human(1, 0)];
    for (const npc of bots) ai.decide(npc, actors, "PURGE_ACTIVE", 0);
    const hits = bots.filter((npc) => ai.decide(npc, actors, "PURGE_ACTIVE", NPC_AI.patrolWaitMs).targetSessionId);
    expect(hits).toHaveLength(NPC_AI.maxPursuers);
  });

  it("busca un arma cercana tras revivir en lugar de intentar atacar desarmado", () => {
    const ai = new NpcAiService();
    const npc = { ...bot("jody", plaza), handItemId: "", teamId: "team" };
    const loot = [{ ...plaza, x: 1, itemKey: "MEDKIT" }, { ...plaza, z: 5, itemKey: "MOP" }];
    const { input, targetSessionId } = ai.decide(npc, [npc], "PURGE_ACTIVE", 0, loot);
    expect(targetSessionId).toBeUndefined();
    expect(simulateMovementTick(npc, input).z).toBeGreaterThan(0);
  });

  it.each(NPC_MODELS)("puede salir del spawn de %s y escoltar hasta la plaza sin atravesar muros", (model) => {
    const ai = new NpcAiService();
    const npc = bot(model);
    npc.teamId = "team";
    const actors = [npc, human(plaza.x, plaza.z, npc.teamId)];
    for (let now = 0; now < PURGE_PAUSE_MS; now += MOVEMENT_TICK_MS) {
      const { input, targetSessionId } = ai.decide(npc, actors, "PURGE_PAUSE", now);
      if (targetSessionId) throw new Error("No se ataca durante la pausa");
      const result = simulateMovementTick(npc, input);
      if (CAMPUS_COLLIDERS.some((box) => circleIntersectsAABB(result.x, result.z, PLAYER_RADIUS - 1e-6, box))) {
        throw new Error("El NPC atravesó un collider");
      }
      applyMovementResult(npc, result, input.seq);
      if (Math.hypot(npc.x, npc.z) <= NPC_AI.followM) break;
    }
    expect(Math.hypot(npc.x, npc.z)).toBeLessThanOrEqual(NPC_AI.followM);
  });
});
