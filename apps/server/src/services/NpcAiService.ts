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
const actorGround = ({ x, y, z }: Vec3): Vec3 => ({ x, y: y + 0.6, z });
const canWalk = (a: Vec3, b: Vec3) => campusSegmentFraction(actorGround(a), actorGround(b), PLAYER_RADIUS) === 1;

// Rejillas de navegación por banda vertical compartidas entre salas, construidas a partir
// de AABBs, muros OBB y muebles de cada piso. Cada celda reserva el diámetro del actor.
const cell = 2 * PLAYER_RADIUS;
const cols = Math.floor((MAP_BOUNDS.max.x - MAP_BOUNDS.min.x) / cell);
const rows = Math.floor((MAP_BOUNDS.max.z - MAP_BOUNDS.min.z) / cell);
const column = (x: number) => Math.floor((x - MAP_BOUNDS.min.x) / cell);
const row = (z: number) => Math.floor((z - MAP_BOUNDS.min.z) / cell);

type NavBandId = 0 | 1 | 2 | 3;
interface NavGrid {
  readonly band: NavBandId;
  readonly footY: number;
  readonly blocked: Uint8Array;
}

const BAND_SPECS: Readonly<Record<NavBandId, { readonly minY: number; readonly maxY: number; readonly footY: number }>> = {
  0: { minY: 0.1, maxY: 1.6, footY: 0 },
  1: { minY: 3.68, maxY: 5.18, footY: 3.58 },
  2: { minY: 4.38, maxY: 5.88, footY: 4.28 },
  3: { minY: 7.18, maxY: 8.68, footY: 7.08 },
};

function floorBandForY(y: number): NavBandId {
  if (y < 2.6) return 0;
  if (y < 4.05) return 1;
  if (y < 6.2) return 2;
  return 3;
}

const navGridCache = new Map<NavBandId, NavGrid>();

function buildNavGrid(band: NavBandId): NavGrid {
  const { minY: bandMinY, maxY: bandMaxY, footY } = BAND_SPECS[band];
  const blocked = new Uint8Array(cols * rows);
  for (const { min, max } of CAMPUS_COLLIDERS) {
    if (min.y > bandMaxY || max.y < bandMinY) continue;
    const left = Math.max(0, column(min.x - PLAYER_RADIUS));
    const right = Math.min(cols - 1, column(max.x + PLAYER_RADIUS));
    for (let r = Math.max(0, row(min.z - PLAYER_RADIUS)); r <= Math.min(rows - 1, row(max.z + PLAYER_RADIUS)); r++) {
      blocked.fill(1, r * cols + left, r * cols + right + 1);
    }
  }
  for (const obb of ALL_ORIENTED_COLLIDERS) {
    const minY = obb.y - obb.height * 0.5;
    const maxY = obb.y + obb.height * 0.5;
    if (minY > bandMaxY || maxY < bandMinY) continue;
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
  return { band, footY, blocked };
}

function getNavGrid(y: number): NavGrid {
  const band = floorBandForY(y);
  let grid = navGridCache.get(band);
  if (!grid) {
    grid = buildNavGrid(band);
    navGridCache.set(band, grid);
  }
  return grid;
}

const point = (id: number, footY: number): Vec3 => ({
  x: MAP_BOUNDS.min.x + (id % cols + .5) * cell, y: footY,
  z: MAP_BOUNDS.min.z + (Math.floor(id / cols) + .5) * cell,
});

const basePatrol = SPAWN_LOOT_POINTS.filter(
  (p) => p.y < 2.6 && !getNavGrid(0).blocked[row(p.z) * cols + column(p.x)],
);
const patrolByBand: Readonly<Record<NavBandId, readonly Vec3[]>> = {
  0: basePatrol,
  1: SPAWN_LOOT_POINTS.filter((p) => floorBandForY(p.y) === 1 && !getNavGrid(p.y).blocked[row(p.z) * cols + column(p.x)]),
  2: SPAWN_LOOT_POINTS.filter((p) => floorBandForY(p.y) === 2 && !getNavGrid(p.y).blocked[row(p.z) * cols + column(p.x)]),
  3: SPAWN_LOOT_POINTS.filter((p) => floorBandForY(p.y) === 3 && !getNavGrid(p.y).blocked[row(p.z) * cols + column(p.x)]),
};

function patrolListForY(y: number): readonly Vec3[] {
  const list = patrolByBand[floorBandForY(y)];
  return list.length > 0 ? list : basePatrol;
}

function nearestCell(p: Vec3, grid: NavGrid): number {
  let best = -1;
  let shortest = Infinity;
  const projectedP: Vec3 = { x: p.x, y: grid.footY, z: p.z };
  for (let r = Math.max(0, row(p.z) - 2); r <= Math.min(rows - 1, row(p.z) + 2); r++) {
    for (let c = Math.max(0, column(p.x) - 2); c <= Math.min(cols - 1, column(p.x) + 2); c++) {
      const id = r * cols + c;
      if (grid.blocked[id]) continue;
      const center = point(id, grid.footY);
      const d = distance(projectedP, center);
      if (d < shortest && canWalk(projectedP, center)) {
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
  const grid = getNavGrid(start.y);
  const from = nearestCell(start, grid);
  const to = nearestCell(goal, grid);
  if (from < 0 || to < 0) return [];
  const previous = new Int32Array(grid.blocked.length).fill(-1);
  const queue = new Int32Array(grid.blocked.length);
  let tail = 0;
  queue[tail++] = from;
  previous[from] = from;
  for (let head = 0; head < tail && previous[to] < 0; head++) {
    const id = queue[head];
    for (const next of [id - 1, id + 1, id - cols, id + cols]) {
      if (grid.blocked[next] !== 0 || previous[next] !== -1) continue;
      if (Math.abs(next % cols - id % cols) > 1) continue;
      previous[next] = id;
      queue[tail++] = next;
    }
  }
  if (previous[to] < 0) return [];
  const path: Vec3[] = [];
  for (let id = to; id !== from; id = previous[id]) path.push(point(id, grid.footY));
  path.push(point(from, grid.footY));
  const route: Vec3[] = [];
  let current: Vec3 = { x: start.x, y: grid.footY, z: start.z };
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
      memory.route = { goal: { x: goal.x, y: goal.y, z: goal.z }, waypoints: plan(npc, goal), refreshAt: now + NPC_AI.repathMs };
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
  const origin = actorGround(leader);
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
      y: leader.y,
      z: origin.z - lx * sin + lz * cos,
    };
    const frac = campusSegmentFraction(origin, actorGround(target), PLAYER_RADIUS);
    if (frac === 1) return { goal: target, stop: 0.25 };
    const safeDist = frac * radius - 0.12;
    if (safeDist >= NPC_AI.leaderSeparationM && safeDist > bestDist) {
      bestDist = safeDist;
      const ratio = safeDist / radius;
      best = {
        x: origin.x + (target.x - origin.x) * ratio,
        y: leader.y,
        z: origin.z + (target.z - origin.z) * ratio,
      };
    }
  }

  return best ? { goal: best, stop: 0.25 } : { goal: { x: leader.x, y: leader.y, z: leader.z }, stop: NPC_AI.formationMinM };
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
    if (Math.abs(npc.y - other.y) > 2.2) continue;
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
  const origin = actorGround(npc);
  const probeDist = 0.4;
  const dirX = sepX / sepLen;
  const dirZ = sepZ / sepLen;
  const clearance = (vx: number, vz: number) =>
    campusSegmentFraction(origin, { x: origin.x + vx * probeDist, y: origin.y, z: origin.z + vz * probeDist }, PLAYER_RADIUS);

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
    const enemy = nearest(npc, actors, (p) => rival(p) && Math.abs(npc.y - p.y) <= 3.2 &&
      distance(npc, p) <= stats.detectionM &&
      campusSegmentFraction({ x: npc.x, y: npc.y + 1.25, z: npc.z }, { x: p.x, y: p.y + 1.25, z: p.z }) === 1 &&
      (recruited || mem.target?.id === p.sessionId || this.engaged(p.sessionId, actors, now) < NPC_AI.maxPursuers));
    if (!enemy) {
      const last = mem.target;
      if (last && now - last.seenAt < NPC_AI.memoryMs &&
          actors.some((p) => p.sessionId === last.id && rival(p) && Math.abs(npc.y - p.y) <= 3.2)) {
        return navigate(mem, npc, last.position, now, speed, PLAYER_RADIUS);
      }
      mem.target = undefined;
      return;
    }
    if (mem.target?.id !== enemy.sessionId) {
      mem.target = { id: enemy.sessionId, reactAt: now + stats.reactionMs, position: { x: enemy.x, y: enemy.y, z: enemy.z }, seenAt: now };
      mem.route = undefined;
    }
    mem.target.position = { x: enemy.x, y: enemy.y, z: enemy.z };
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
    const patrol = patrolListForY(npc.y);
    if (!mem) {
      mem = {
        seq: 0,
        home: { x: npc.x, y: npc.y, z: npc.z },
        patrolIndex: Math.floor(NPC_MODELS.indexOf(model) * patrol.length / NPC_MODELS.length),
        waitUntil: 0,
      };
      this.minds.set(npc.sessionId, mem);
    }
    if (mem.patrolIndex >= patrol.length) mem.patrolIndex = 0;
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
