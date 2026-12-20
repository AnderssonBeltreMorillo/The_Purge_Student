import {
  ALL_ORIENTED_COLLIDERS, CAMPUS_COLLIDERS, MAP_BOUNDS, MOVEMENT_TICK_S, NPC_AI, NPC_CATALOG, NPC_MODELS,
  PICKUP_MAX_DISTANCE, PLAYER_RADIUS, SPAWN_LOOT_POINTS, SPRINT_SPEED_MPS, WALK_SPEED_MPS,
  campusSegmentFraction, circleIntersectsOBB, isNpcForbiddenItem, isNpcRecruited, npcStats, type AnimState, type GamePhase, type NpcModel, type NpcStats,
  type PlayerInputPayload, type Vec3,
} from "@purge/shared";
import { getWeaponFromHand } from "./CombatService.js";

export interface NpcActor extends Vec3 {
  readonly sessionId: string;
  readonly npcModel: NpcModel | "";
  readonly teamId: string;
  readonly isAlive: boolean;
  readonly rotY: number;
  readonly handItemId: string;
  readonly attackReadyAt: number;
  readonly immunityUntil: number;
  readonly animState?: AnimState;
  readonly level?: number;
}

interface Decision {
  input: PlayerInputPayload;
  targetSessionId?: string;
}
interface Memory {
  seq: number;
  home: Vec3;
  patrolIndex: number;
  waitUntil: number;
  route?: { goal: Vec3; waypoints: Vec3[]; refreshAt: number };
  target?: { id: string; reactAt: number; position: Vec3; seenAt: number };
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
const ground = ({ x, z }: Vec3): Vec3 => ({ x, y: 0.6, z });
const canWalk = (a: Vec3, b: Vec3) => campusSegmentFraction(ground(a), ground(b), PLAYER_RADIUS) === 1;

// Rejilla inmutable compartida entre salas, construida a partir de las mismas
// paredes (AABB + OBB) y 394 muebles de MovementService. Cada celda reserva el diámetro del actor.
const cell = 2 * PLAYER_RADIUS;
const cols = Math.floor((MAP_BOUNDS.max.x - MAP_BOUNDS.min.x) / cell);
const rows = Math.floor((MAP_BOUNDS.max.z - MAP_BOUNDS.min.z) / cell);
const blocked = new Uint8Array(cols * rows);
const point = (id: number): Vec3 => ({
  x: MAP_BOUNDS.min.x + (id % cols + .5) * cell, y: 0.6,
  z: MAP_BOUNDS.min.z + (Math.floor(id / cols) + .5) * cell,
});
const column = (x: number) => Math.floor((x - MAP_BOUNDS.min.x) / cell);
const row = (z: number) => Math.floor((z - MAP_BOUNDS.min.z) / cell);
for (const { min, max } of CAMPUS_COLLIDERS) {
  if (min.y > 1.6 || max.y < 0.1) continue;
  const left = Math.max(0, column(min.x - PLAYER_RADIUS));
  const right = Math.min(cols - 1, column(max.x + PLAYER_RADIUS));
  for (let r = Math.max(0, row(min.z - PLAYER_RADIUS)); r <= Math.min(rows - 1, row(max.z + PLAYER_RADIUS)); r++) {
    blocked.fill(1, r * cols + left, r * cols + right + 1);
  }
}
for (const obb of ALL_ORIENTED_COLLIDERS) {
  const minY = obb.y - obb.height * 0.5;
  const maxY = obb.y + obb.height * 0.5;
  if (minY > 1.6 || maxY < 0.1) continue;
  const rad = Math.hypot(obb.width * 0.5, obb.depth * 0.5) + PLAYER_RADIUS + cell;
  const left = Math.max(0, column(obb.x - rad));
  const right = Math.min(cols - 1, column(obb.x + rad));
  const top = Math.max(0, row(obb.z - rad));
  const bottom = Math.min(rows - 1, row(obb.z + rad));
  for (let r = top; r <= bottom; r++) {
    const pz = MAP_BOUNDS.min.z + (r + 0.5) * cell;
    const base = r * cols;
    for (let c = left; c <= right; c++) {
      if (blocked[base + c]) continue;
      const px = MAP_BOUNDS.min.x + (c + 0.5) * cell;
      if (circleIntersectsOBB(px, pz, PLAYER_RADIUS, obb)) blocked[base + c] = 1;
    }
  }
}
const patrol = SPAWN_LOOT_POINTS.filter((p) => !blocked[row(p.z) * cols + column(p.x)]);

function nearestCell(p: Vec3): number {
  let best = -1;
  let shortest = Infinity;
  for (let r = Math.max(0, row(p.z) - 2); r <= Math.min(rows - 1, row(p.z) + 2); r++) {
    for (let c = Math.max(0, column(p.x) - 2); c <= Math.min(cols - 1, column(p.x) + 2); c++) {
      const id = r * cols + c;
      if (blocked[id]) continue;
      const center = point(id);
      const d = distance(p, center);
      if (d < shortest && campusSegmentFraction(ground(p), center) === 1) {
        shortest = d;
        best = id;
      }
    }
  }
  return best;
}

/** BFS de cuatro vecinos solo al cambiar de ruta. Al suavizar atajos se
 * comprueba también el ancho del actor para no recortar las esquinas. */
function plan(start: Vec3, goal: Vec3): Vec3[] {
  const from = nearestCell(start), to = nearestCell(goal);
  if (from < 0 || to < 0) return [];
  const previous = new Int32Array(blocked.length).fill(-1);
  const queue = new Int32Array(blocked.length);
  let tail = 0;
  queue[tail++] = from;
  previous[from] = from;
  for (let head = 0; head < tail && previous[to] < 0; head++) {
    const id = queue[head];
    for (const next of [id - 1, id + 1, id - cols, id + cols]) {
      if (blocked[next] !== 0 || previous[next] !== -1) continue;
      if (Math.abs(next % cols - id % cols) > 1) continue;
      previous[next] = id;
      queue[tail++] = next;
    }
  }
  if (previous[to] < 0) return [];
  const path: Vec3[] = [];
  for (let id = to; id !== from; id = previous[id]) path.push(point(id));
  path.push(point(from));
  const route: Vec3[] = [];
  let current = start;
  while (path.length) {
    while (path.length > 1 && canWalk(current, path[path.length - 2])) path.pop();
    current = path.pop()!;
    route.push(current);
  }
  return route;
}

function navigate(memory: Memory, npc: NpcActor, goal: Vec3, now: number, speed: number, stop: number): Decision {
  const input = { seq: memory.seq, moveX: 0, moveZ: 0, yaw: npc.rotY, sprint: speed > WALK_SPEED_MPS, jump: false };
  let waypoint = goal;
  if (canWalk(npc, goal)) {
    memory.route = undefined;
    if (distance(npc, goal) <= stop) return { input };
  } else {
    const route = memory.route;
    if (!route || (now >= route.refreshAt && (distance(route.goal, goal) > cell || !route.waypoints.length))) {
      memory.route = { goal: ground(goal), waypoints: plan(npc, goal), refreshAt: now + NPC_AI.repathMs };
    }
    const waypoints = memory.route!.waypoints;
    while (waypoints.length && distance(npc, waypoints[0]) <= PLAYER_RADIUS / 2) waypoints.shift();
    waypoint = waypoints[0] ?? goal;
  }
  input.yaw = Math.atan2(npc.x - waypoint.x, npc.z - waypoint.z);
  input.moveZ = Math.min(speed, distance(npc, waypoint) / MOVEMENT_TICK_S) / (input.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS);
  return { input };
}

function nearest<T extends Vec3>(origin: Vec3, choices: Iterable<T>, allowed: (choice: T) => boolean): T | undefined {
  let best: T | undefined;
  let bestDistance = Infinity;
  for (const choice of choices) {
    const d = distance(origin, choice);
    if (d < bestDistance && allowed(choice)) {
      best = choice;
      bestDistance = d;
    }
  }
  return best;
}

/** Dirección unitaria determinista y opuesta para desempatar solapamientos exactos (d ≈ 0). */
function pairTieBreakUnit(idA: string, idB: string): [number, number] {
  const first = idA < idB ? idA : idB;
  const second = idA < idB ? idB : idA;
  const key = `${first}|${second}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const angle = ((hash >>> 0) % 360) * (Math.PI / 180);
  const sign = idA < idB ? 1 : -1;
  return [Math.cos(angle) * sign, Math.sin(angle) * sign];
}

/** Calcula una posición de formación en abanico detrás/a los lados del líder para evitar que los aliados se apilen. */
function formationSlot(npc: NpcActor, leader: NpcActor, actors: readonly NpcActor[]): { goal: Vec3; stop: number } {
  const allies = actors
    .filter((p) => p.isAlive && p.npcModel && p.teamId === npc.teamId)
    .sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  const index = Math.max(0, allies.findIndex((p) => p.sessionId === npc.sessionId));
  const count = Math.max(1, allies.length);

  // Abanico centrado detrás del líder (rotY=0 mira a -Z, espalda = +Z) entre 1.85 m y 2.15 m.
  const spread = count <= 1 ? 0 : Math.min(Math.PI * 1.2, (count - 1) * 0.95);
  const baseAngle = count <= 1 ? 0 : -spread / 2 + (spread * index) / (count - 1);
  const radius = index % 2 === 0 ? NPC_AI.formationMinM : NPC_AI.formationMaxM;
  const origin = ground(leader);
  const cos = Math.cos(leader.rotY);
  const sin = Math.sin(leader.rotY);

  const candidateAngles = [
    baseAngle,
    -baseAngle,
    baseAngle + Math.PI / 2,
    baseAngle - Math.PI / 2,
    baseAngle + Math.PI,
  ];

  let best: Vec3 | null = null;
  let bestDist = 0;
  for (const angle of candidateAngles) {
    const lx = Math.sin(angle) * radius;
    const lz = Math.cos(angle) * radius;
    const target: Vec3 = {
      x: origin.x + lx * cos + lz * sin,
      y: 0,
      z: origin.z - lx * sin + lz * cos,
    };
    const frac = campusSegmentFraction(origin, target, PLAYER_RADIUS);
    if (frac === 1) return { goal: target, stop: 0.25 };
    const safeDist = frac * radius - 0.12;
    if (safeDist >= NPC_AI.leaderSeparationM && safeDist > bestDist) {
      bestDist = safeDist;
      const ratio = safeDist / radius;
      best = {
        x: origin.x + (target.x - origin.x) * ratio,
        y: 0,
        z: origin.z + (target.z - origin.z) * ratio,
      };
    }
  }

  return best ? { goal: best, stop: 0.25 } : { goal: origin, stop: NPC_AI.formationMinM };
}

/** Aplica separación suave entre NPCs vivos (< 1.1 m) y respecto al líder aliado, respetando colliders. */
function applySeparation(
  decision: Decision,
  npc: NpcActor,
  actors: readonly NpcActor[],
  leader?: NpcActor,
): Decision {
  let sepX = 0;
  let sepZ = 0;

  for (const other of actors) {
    if (!other.isAlive || other.sessionId === npc.sessionId) continue;
    const isOtherNpc = Boolean(other.npcModel);
    const isLeader = leader !== undefined && other.sessionId === leader.sessionId;
    if (!isOtherNpc && !isLeader) continue;

    const minDist = isOtherNpc ? NPC_AI.separationM : NPC_AI.leaderSeparationM;
    const dx = npc.x - other.x;
    const dz = npc.z - other.z;
    const d = Math.hypot(dx, dz);
    if (d >= minDist) continue;

    const [ux, uz] = d > 1e-4 ? [dx / d, dz / d] : pairTieBreakUnit(npc.sessionId, other.sessionId);
    const overlap = (minDist - d) / minDist;
    // Mantiene un empuje mínimo sobre la deadzone para terminar de separar sin quedar atascados.
    const push = Math.max(overlap, 0.28) * WALK_SPEED_MPS * 0.95;
    sepX += ux * push;
    sepZ += uz * push;
  }

  const sepLen = Math.hypot(sepX, sepZ);
  if (sepLen <= 1e-4) return decision;

  // Evita empujar directamente contra un muro; si está bloqueado, desliza por la tangente o eje libre.
  const origin = ground(npc);
  const probeDist = 0.4;
  const dirX = sepX / sepLen;
  const dirZ = sepZ / sepLen;
  const clearance = (vx: number, vz: number) =>
    campusSegmentFraction(origin, { x: origin.x + vx * probeDist, y: 0, z: origin.z + vz * probeDist }, PLAYER_RADIUS);

  if (clearance(dirX, dirZ) < 0.5) {
    const candidates: ReadonlyArray<[number, number]> = [
      [-dirZ, dirX],
      [dirZ, -dirX],
      [dirX !== 0 ? Math.sign(dirX) : 0, 0],
      [0, dirZ !== 0 ? Math.sign(dirZ) : 0],
    ];
    let bestDir: [number, number] | null = null;
    let bestClear = 0.15;
    for (const [cx, cz] of candidates) {
      if (cx === 0 && cz === 0) continue;
      const c = clearance(cx, cz);
      if (c > bestClear) {
        bestClear = c;
        bestDir = [cx, cz];
      }
    }
    if (!bestDir) return decision;
    sepX = bestDir[0] * sepLen * bestClear;
    sepZ = bestDir[1] * sepLen * bestClear;
  }

  const { input } = decision;
  const maxSpeed = input.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
  const cos = Math.cos(input.yaw);
  const sin = Math.sin(input.yaw);

  // Suma velocidad deseada en mundo con la velocidad de separación y proyecta de vuelta a (moveX, moveZ).
  const baseVx = (input.moveX * cos - input.moveZ * sin) * maxSpeed;
  const baseVz = (-input.moveX * sin - input.moveZ * cos) * maxSpeed;
  let vx = baseVx + sepX;
  let vz = baseVz + sepZ;
  const total = Math.hypot(vx, vz);
  if (total > maxSpeed && total > 1e-4) {
    vx = (vx / total) * maxSpeed;
    vz = (vz / total) * maxSpeed;
  }

  let mx = (vx * cos - vz * sin) / maxSpeed;
  let mz = (-vx * sin - vz * cos) / maxSpeed;
  const mag = Math.hypot(mx, mz);
  if (mag > 1) {
    mx /= mag;
    mz /= mag;
  }

  return {
    ...decision,
    input: { ...input, moveX: mx, moveZ: mz },
  };
}

/** Memoria aislada por partida. Produce las mismas intenciones que un humano;
 * no modifica actores, HP, inventario, colisiones ni resultados de combate. */
export class NpcAiService {
  private readonly minds = new Map<string, Memory>();

  clear(): void {
    this.minds.clear();
  }

  private engaged(target: string, actors: readonly NpcActor[], now: number): number {
    let count = 0;
    for (const actor of actors) {
      if (!actor.npcModel || isNpcRecruited(actor.teamId) || !actor.isAlive) continue;
      const focus = this.minds.get(actor.sessionId)?.target;
      if (focus?.id === target && now - focus.seenAt < NPC_AI.memoryMs) count++;
    }
    return count;
  }

  private pursue(npc: NpcActor, actors: readonly NpcActor[], mem: Memory, stats: NpcStats,
    now: number, range: number, leader?: NpcActor): Decision | undefined {
    const recruited = isNpcRecruited(npc.teamId);
    const speed = stats.speed * SPRINT_SPEED_MPS;
    const rival = (p: NpcActor) => p.isAlive && p.sessionId !== npc.sessionId &&
      (!recruited ? !p.npcModel || isNpcRecruited(p.teamId) : p.teamId !== npc.teamId) &&
      (!leader || distance(leader, p) <= NPC_AI.allyLeashM);
    const enemy = nearest(npc, actors, (p) => rival(p) && distance(npc, p) <= stats.detectionM &&
      campusSegmentFraction({ x: npc.x, y: npc.y + 1.25, z: npc.z }, { x: p.x, y: p.y + 1.25, z: p.z }) === 1 &&
      (recruited || mem.target?.id === p.sessionId || this.engaged(p.sessionId, actors, now) < NPC_AI.maxPursuers));
    if (!enemy) {
      const last = mem.target;
      if (last && now - last.seenAt < NPC_AI.memoryMs && actors.some((p) => p.sessionId === last.id && rival(p))) {
        return navigate(mem, npc, last.position, now, speed, PLAYER_RADIUS);
      }
      mem.target = undefined;
      return;
    }
    if (mem.target?.id !== enemy.sessionId) {
      mem.target = { id: enemy.sessionId, reactAt: now + stats.reactionMs, position: ground(enemy), seenAt: now };
      mem.route = undefined;
    }
    mem.target.position = ground(enemy);
    mem.target.seenAt = now;
    const yaw = Math.atan2(npc.x - enemy.x, npc.z - enemy.z);
    const input = { seq: mem.seq, moveX: 0, moveZ: 0, yaw, sprint: true, jump: false };
    if (now < mem.target.reactAt) return { input };

    const d = distance(npc, enemy);
    if (Math.hypot(d, npc.y - enemy.y) <= range && now >= npc.attackReadyAt &&
        now >= npc.immunityUntil && now >= enemy.immunityUntil) {
      return { input, targetSessionId: enemy.sessionId };
    }
    if (d > range * 1.6 || !canWalk(npc, enemy)) return navigate(mem, npc, enemy, now, speed, 0);
    // Orbitar y guardar distancia durante la recuperación, manteniendo la mirada en el rival.
    const side = Math.floor((now - mem.target.reactAt) / NPC_AI.dodgeMs) % 2 ? 1 : -1;
    const forward = d > range * .85 ? 1 : d < range * .60 ? -1 : 0;
    const norm = Math.max(1, Math.hypot(forward, stats.evade));
    input.moveX = side * stats.evade * stats.speed / norm;
    input.moveZ = forward * stats.speed / norm;
    return { input };
  }

  decide(npc: NpcActor, actors: readonly NpcActor[], phase: GamePhase, now: number,
    loot: Iterable<Vec3 & { itemKey: string }> = []): Decision {
    const model = npc.npcModel;
    if (!model || !npc.isAlive || phase === "MATCH_END" || phase === "LOBBY_BUS" || phase === "BUS_TRANSIT") {
      this.minds.delete(npc.sessionId);
      return { input: { seq: 0, moveX: 0, moveZ: 0, yaw: npc.rotY, sprint: false, jump: false } };
    }
    let mem = this.minds.get(npc.sessionId);
    if (!mem) {
      mem = {
        seq: 0,
        home: ground(npc),
        patrolIndex: Math.floor(NPC_MODELS.indexOf(model) * patrol.length / NPC_MODELS.length),
        waitUntil: 0,
      };
      this.minds.set(npc.sessionId, mem);
    }
    mem.seq++;
    const recruited = isNpcRecruited(npc.teamId);
    const leader = recruited ? nearest(npc, actors, (p) => !p.npcModel && p.teamId === npc.teamId && p.isAlive) : undefined;
    const stats = npcStats(model, npc.teamId, leader?.level ?? 1);
    const speed = stats.speed * SPRINT_SPEED_MPS;
    const weapon = getWeaponFromHand(npc.handItemId);

    const finalize = (decision: Decision) => applySeparation(decision, npc, actors, leader);

    if (phase === "PURGE_ACTIVE" && weapon && (!leader || distance(npc, leader) <= NPC_AI.allyLeashM)) {
      const pursuit = this.pursue(npc, actors, mem, stats, now, weapon.rangeMeters, leader);
      if (pursuit) return finalize(pursuit);
    }
    mem.target = undefined;
    if (!weapon && phase !== "PRE_PURGE") {
      // Los docentes ignoran estrictamente BACKPACK y MEDKIT (exclusivos de humanos),
      // pero pueden buscar y recoger armas válidas como CHAIR, MOP, BROOM, etc.
      const pickup = nearest(npc, loot, (p) => !isNpcForbiddenItem(p.itemKey) && !!getWeaponFromHand(p.itemKey));
      if (pickup) return finalize(navigate(mem, npc, pickup, now, speed, PICKUP_MAX_DISTANCE / 2));
    }
    if (leader) {
      const slot = formationSlot(npc, leader, actors);
      const leaderSprinting = leader.animState === "run";
      const farFromLeader = distance(npc, leader) > NPC_AI.allyCatchupDistanceM;
      // Solo al seguir al líder: corre si el líder esprinta o si está a más de 3.5 m; la persecución hostil no cambia.
      const followSpeed = leaderSprinting || farFromLeader ? SPRINT_SPEED_MPS * NPC_AI.allySprintSpeed : speed;
      return finalize(navigate(mem, npc, slot.goal, now, followSpeed, slot.stop));
    }
    if (phase === "PRE_PURGE") {
      const home = model === "chofer" && distance(mem.home, NPC_CATALOG.chofer.spawn) <= 5
        ? NPC_AI.driverExit
        : mem.home;
      return finalize(navigate(mem, npc, home, now, WALK_SPEED_MPS, PLAYER_RADIUS / 2));
    }

    // Los spawns del campus ofrecen destinos dentro y fuera de los edificios;
    // cada modelo empieza en un punto diferente y recorre todo el circuito.
    if (distance(npc, patrol[mem.patrolIndex]) <= cell) {
      mem.patrolIndex = (mem.patrolIndex + 1) % patrol.length;
      mem.waitUntil = now + NPC_AI.patrolWaitMs;
    }
    const destination = now < mem.waitUntil ? npc : patrol[mem.patrolIndex];
    return finalize(navigate(mem, npc, destination, now, WALK_SPEED_MPS * stats.speed, PLAYER_RADIUS));
  }
}
