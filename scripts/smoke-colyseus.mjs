import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "../apps/client/node_modules/colyseus.js/dist/colyseus.js";
import {
  BASE_HEALTH, BUS_TRANSIT_DURATION_MS, CLIENT_MESSAGES as C, SERVER_MESSAGES as S,
  MOVEMENT_TICK_MS, PICKUP_MAX_DISTANCE, POINTS_PER_SOLO_KILL, PRE_PURGE_MS, ROOM_NAME,
  XP_KILL, XP_UNIQUE_TOOL, XP_VICTORY, campusSegmentFraction, getItemDefinition, PLAYER_RADIUS,
} from "../packages/shared/dist/index.js";

const url = process.env.SERVER_URL ?? "ws://localhost:2567";
const rooms = [];
const feed = [], errors = [], feedback = [];
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
async function wait(label, condition, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    assert.ok(Date.now() < deadline, "Tiempo agotado: " + label + " " + JSON.stringify({ errors, feedback }));
    await sleep(MOVEMENT_TICK_MS / 2);
  }
}

async function join(name, roomId) {
  const client = new Client(url);
  const room = roomId
    ? await client.joinById(roomId, { username: name })
    : await client.create(ROOM_NAME, { username: name });
  rooms.push(room);
  room.onMessage(S.NOTIFICATION, () => {});
  room.onMessage(S.ERROR, (e) => errors.push(e));
  room.onMessage(S.COMBAT_FEEDBACK, (e) => feedback.push(e));
  room.onMessage(S.KILL_FEED, (e) => feed.push(e));
  return room;
}

async function run() {
  const health = await fetch(url.replace(/^ws/, "http") + "/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "ok");
  const a = await join("SmokeA");
  const b = await join("SmokeB", a.roomId);
  const me = () => a.state.players.get(a.sessionId);
  const other = () => a.state.players.get(b.sessionId);
  const phase = async (name, timeout) => {
    await wait(name, () => rooms.every((r) => r.state.phase === name), timeout);
    process.stdout.write(name + " ");
  };
  await wait("dos jugadores", () => a.state?.players?.size === 2);
  await phase("LOBBY_BUS");
  assert.equal(a.state.hostSessionId, a.sessionId);
  assert.notEqual(me().seatId, other().seatId);
  a.send(C.TOGGLE_READY, { ready: true });
  b.send(C.START_MATCH_REQUEST);
  await phase("BUS_TRANSIT");
  await phase("PRE_PURGE", BUS_TRANSIT_DURATION_MS + 5000);

  const loot = [...a.state.worldItems.values()].filter((it) => {
    const def = getItemDefinition(it.itemKey);
    return !it.isBackpack && def.damage && campusSegmentFraction(me(), it, PLAYER_RADIUS) === 1;
  }).sort((x,y) => distance(me(), x) - distance(me(), y))[0];
  assert.ok(loot, "Se necesita un utensilio accesible desde la parada");
  const weapon = getItemDefinition(loot.itemKey);
  let seq = 0;
  function input(point, moveZ) {
    const yaw = Math.atan2(me().x - point.x, me().z - point.z);
    a.send(C.PLAYER_INPUT, { moveX: 0, moveZ, yaw, seq: ++seq, sprint: true, jump: false });
  }
  async function approach(point, near) {
    const deadline = Date.now() + 10000;
    while (distance(me(), point) > near) {
      assert.ok(Date.now() < deadline, "Ruta bloqueada hacia " + point.x + ", " + point.z);
      input(point, 1);
      await sleep(MOVEMENT_TICK_MS);
    }
    input(point, 0);
    await wait("reconciliación", () => me().lastProcessedSeq === seq && me().animState === "idle");
  }
  await approach(loot, PICKUP_MAX_DISTANCE * 0.75);
  a.send(C.PICKUP_ITEM, { worldItemId: loot.id });
  await wait("recogida", () => me().handItemId === weapon.id);
  await approach(other(), weapon.rangeMeters * 0.75);
  const attack = () => a.send(C.ATTACK_INTENT, { targetSessionId: b.sessionId });
  attack();
  await wait("bloqueo pre-purga", () => feedback.some((e) => e.kind === "miss"));
  assert.equal(other().hp, BASE_HEALTH);
  // Ejecutar el reloj real por defecto, sin requerir backdoors en el servidor.
  if (process.env.SMOKE_FAST === "true") a.send(C.DEBUG_START_PURGE);
  await phase("PURGE_ACTIVE", PRE_PURGE_MS + 5000);
  for (let i = 0; i < Math.ceil(BASE_HEALTH / weapon.damage); i++) {
    if (i) await sleep(weapon.useDurationSeconds * 1000 + MOVEMENT_TICK_MS);
    const before = other().hp;
    attack();
    await wait("impacto", () => other().hp < before);
  }
  await phase("MATCH_END");
  assert.equal(a.state.winnerId, a.sessionId);
  assert.equal(me().kills, 1);
  assert.equal(me().pointsEarned, POINTS_PER_SOLO_KILL);
  assert.equal(me().xpGained, XP_KILL + XP_UNIQUE_TOOL + XP_VICTORY);
  assert.equal(a.state.corpses.size, 1);
  assert.equal(other().animState, "dead");
  assert.ok(feed.some((e) => e.kind === "kill" && e.itemId === weapon.id));
  assert.ok(feedback.some((e) => e.kind === "damage"));
  b.send(C.RESET_MATCH_REQUEST);
  await wait("reset ajeno rechazado", () => errors.some((e) => e.code === "FORBIDDEN"));
  assert.equal(a.state.phase, "MATCH_END");
  a.send(C.RESET_MATCH_REQUEST);
  await phase("LOBBY_BUS");
  assert.equal(a.state.worldItems.size + a.state.corpses.size, 0);
  assert.ok(other().isAlive && !me().kills && !me().handItemId);
  process.stdout.write("SMOKE_OK\n");
}

try {
  await run();
} finally {
  await Promise.allSettled(rooms.map((r) => r.leave()));
}
