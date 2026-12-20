import {
  ALLY_SCALING_MAX_LEVEL, BASE_HEALTH, CAMPUS_COLLIDERS, FREE_NPC_TEAM_ID, MOVEMENT_TICK_MS,
  NPC_AI, NPC_CATALOG, NPC_MODELS, PLAYER_RADIUS, PURGE_PAUSE_MS, SPRINT_SPEED_MPS,
  campusSegmentFraction, circleIntersectsAABB, getItemDefinition, npcStats,
  selectDynamicNpcSpawns, spawnPointKey, type NpcModel, type Vec3,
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
    const wall = CAMPUS_COLLIDERS.find((b) => b.id.startsWith("ED") && b.max.y >= 2 && b.max.x - b.min.x > 2)!;
    const wx = (wall.min.x + wall.max.x) / 2;
    const npc = bot("rosy_navarro", { x: wx, y: 0, z: wall.max.z + 1.0 });
    const enemy = human(wx, wall.min.z - 1.0);
    expect(campusSegmentFraction({ x: npc.x, y: 0.6, z: npc.z }, { x: enemy.x, y: 0.6, z: enemy.z })).toBeLessThan(1);
    const actors = [npc, enemy, bot("james", { ...npc, z: npc.z + 1.2 })];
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

  it("separa NPCs que arrancan en la misma posición o siguen al mismo líder (mín. 0.9 m) y mantiene spawns separados", () => {
    // 1) Spawns iniciales de los 13 NPCs a >= 1.5 m entre sí
    for (let i = 0; i < NPC_MODELS.length; i += 1) {
      for (let j = i + 1; j < NPC_MODELS.length; j += 1) {
        const a = NPC_CATALOG[NPC_MODELS[i]].spawn;
        const b = NPC_CATALOG[NPC_MODELS[j]].spawn;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(1.5);
      }
    }

    // 2) Dos NPCs aliados apilados en la misma coordenada siguiendo al mismo líder
    const ai = new NpcAiService();
    const leader = human(plaza.x, plaza.z, "team");
    const first = { ...bot("alex", plaza), teamId: "team" };
    const second = { ...bot("james", plaza), teamId: "team" };
    const actors = [leader, first, second];

    for (let now = 0; now < 4000; now += MOVEMENT_TICK_MS) {
      const d1 = ai.decide(first, actors, "PRE_PURGE", now);
      const d2 = ai.decide(second, actors, "PRE_PURGE", now);
      const r1 = simulateMovementTick(first, d1.input);
      const r2 = simulateMovementTick(second, d2.input);
      applyMovementResult(first, r1, d1.input.seq);
      applyMovementResult(second, r2, d2.input.seq);
    }

    expect(Math.hypot(first.x - second.x, first.z - second.z)).toBeGreaterThanOrEqual(0.9);
    expect(Math.hypot(first.x - leader.x, first.z - leader.z)).toBeGreaterThanOrEqual(0.9);
    expect(Math.hypot(second.x - leader.x, second.z - leader.z)).toBeGreaterThanOrEqual(0.9);

    // 3) Dos NPCs sin equipo apilados en la misma posición durante pausa
    const ai2 = new NpcAiService();
    const soloA = bot("jody", plaza);
    const soloB = bot("megan", plaza);
    const soloActors = [soloA, soloB];
    for (let now = 0; now < 2500; now += MOVEMENT_TICK_MS) {
      const dA = ai2.decide(soloA, soloActors, "PURGE_PAUSE", now);
      const dB = ai2.decide(soloB, soloActors, "PURGE_PAUSE", now);
      applyMovementResult(soloA, simulateMovementTick(soloA, dA.input), dA.input.seq);
      applyMovementResult(soloB, simulateMovementTick(soloB, dB.input), dB.input.seq);
    }
    expect(Math.hypot(soloA.x - soloB.x, soloA.z - soloB.z)).toBeGreaterThanOrEqual(0.9);
  });

  it("hace correr al NPC aliado cuando el líder esprinta o está a >3.5 m, y vuelve a caminar al estar cerca", () => {
    const ai = new NpcAiService();
    const leader: NpcActor = { ...human(0, 0, "team"), animState: "run" };
    const ally = { ...bot("alex", { x: 0, y: 0, z: 2.8 }), teamId: "team" };

    // 1) Líder esprintando -> aliado corre (sprint = true, paso > walk)
    const runDecision = ai.decide(ally, [leader, ally], "PRE_PURGE", 0);
    expect(runDecision.input.sprint).toBe(true);
    const runStep = simulateMovementTick(ally, runDecision.input);
    expect(Math.hypot(runStep.x - ally.x, runStep.z - ally.z)).toBeGreaterThan(3.2 * (MOVEMENT_TICK_MS / 1000));

    // 2) Líder detenido pero aliado a > 3.5 m -> aliado corre para alcanzarlo
    const idleLeader: NpcActor = { ...leader, animState: "idle" };
    const farAlly = { ...bot("alex", { x: 0, y: 0, z: 5.0 }), teamId: "team" };
    const catchupDecision = ai.decide(farAlly, [idleLeader, farAlly], "PRE_PURGE", 100);
    expect(catchupDecision.input.sprint).toBe(true);

    // 3) Líder caminando y aliado a <= 3.5 m -> aliado vuelve a caminar (sprint = false)
    const walkLeader: NpcActor = { ...leader, animState: "walk" };
    const nearAlly = { ...bot("alex", { x: 0, y: 0, z: 2.8 }), teamId: "team" };
    const walkDecision = ai.decide(nearAlly, [walkLeader, nearAlly], "PRE_PURGE", 200);
    expect(walkDecision.input.sprint).toBe(false);
  });

  it("escala los stats del NPC aliado según el nivel del líder con tope y ataca rivales en Purga", () => {
    const lvl1 = npcStats("alex", "team_1", 1);
    const lvl10 = npcStats("alex", "team_1", 10);
    const lvlMax = npcStats("alex", "team_1", ALLY_SCALING_MAX_LEVEL);
    const lvlOver = npcStats("alex", "team_1", 99);

    expect(lvl10.damageMultiplier).toBeGreaterThan(lvl1.damageMultiplier);
    expect(lvl10.attackCooldownMultiplier).toBeLessThan(lvl1.attackCooldownMultiplier);
    expect(lvl10.reactionMs).toBeLessThan(lvl1.reactionMs);
    expect(lvlMax.damageMultiplier).toBeGreaterThan(lvl10.damageMultiplier);
    expect(lvlOver).toEqual(lvlMax);

    const ai = new NpcAiService();
    const highLeader: NpcActor = { ...human(0, 0, "team_1"), level: 15 };
    const ally = { ...bot("alex", { x: 0, y: 0, z: -0.5 }), teamId: "team_1" };
    const rivalNpc = { ...bot("james", { x: 0, y: 0, z: -1.6 }), teamId: FREE_NPC_TEAM_ID };
    const fastReaction = npcStats("alex", "team_1", 15).reactionMs;
    expect(fastReaction).toBeLessThan(lvl1.reactionMs);

    ai.decide(ally, [highLeader, ally, rivalNpc], "PURGE_ACTIVE", 0);
    expect(ai.decide(ally, [highLeader, ally, rivalNpc], "PURGE_ACTIVE", fastReaction).targetSessionId).toBe("james");
  });

  it("aplica perfil 'Difícil jugable' al equipo de NPCs libres (<= 4.25 m/s, TTK >= 10 s y sin fuego amigo)", () => {
    for (const model of NPC_MODELS) {
      const base = npcStats(model, false);
      const team = npcStats(model, FREE_NPC_TEAM_ID);
      expect(team.speed * SPRINT_SPEED_MPS).toBeLessThanOrEqual(4.25);
      expect(team.reactionMs).toBeLessThanOrEqual(base.reactionMs);
      expect(team.detectionM).toBeGreaterThanOrEqual(base.detectionM);

      const weapon = getItemDefinition(NPC_CATALOG[model].weapon);
      const dmg = Math.max(1, Math.round(weapon.damage * team.damageMultiplier));
      const hitsToKill = Math.ceil(BASE_HEALTH / dmg);
      const cooldownS = (weapon.cooldownMs * team.attackCooldownMultiplier) / 1000;
      const ttkS = (hitsToKill - 1) * cooldownS;
      expect(ttkS).toBeGreaterThanOrEqual(10);
    }

    const ai = new NpcAiService();
    const a = { ...bot("rosy_navarro", plaza), teamId: FREE_NPC_TEAM_ID };
    const b = { ...bot("rector_jimmy", { x: 0, y: 0, z: -1 }), teamId: FREE_NPC_TEAM_ID };
    ai.decide(a, [a, b], "PURGE_ACTIVE", 0);
    expect(ai.decide(a, [a, b], "PURGE_ACTIVE", 5000).targetSessionId).toBeUndefined();
  });

  it("selecciona spawns dinámicos de NPCs sin colisiones, separados >= 1.5 m y rotados entre partidas", () => {
    const first = selectDynamicNpcSpawns(undefined, () => 0.3);
    expect(first.size).toBe(NPC_MODELS.length);
    const prev = new Map<NpcModel, string>();
    const pts = [...first.entries()];
    for (let i = 0; i < pts.length; i += 1) {
      const [model, p] = pts[i];
      prev.set(model, spawnPointKey(p));
      expect(CAMPUS_COLLIDERS.some((box) => circleIntersectsAABB(p.x, p.z, PLAYER_RADIUS, box))).toBe(false);
      for (let j = i + 1; j < pts.length; j += 1) {
        expect(Math.hypot(p.x - pts[j][1].x, p.z - pts[j][1].z)).toBeGreaterThanOrEqual(1.5);
      }
    }

    const second = selectDynamicNpcSpawns(prev, () => 0.3);
    const unchanged = NPC_MODELS.filter((m) => spawnPointKey(second.get(m)!) === prev.get(m)).length;
    expect(unchanged).toBe(0);
  });
});
