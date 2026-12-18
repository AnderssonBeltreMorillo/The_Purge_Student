import { Client } from "../apps/client/node_modules/colyseus.js/dist/colyseus.js";

const url = process.env.SERVER_URL ?? "ws://localhost:2567";
const client1 = new Client(url);
const client2 = new Client(url);

function waitForPhase(room, phase, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${phase}, last=${room.state?.phase}`)), timeoutMs);
    const check = () => {
      if (room.state?.phase === phase) {
        clearTimeout(t);
        room.state?.off?.("change", check);
        resolve(room.state.phase);
      }
    };
    // colyseus.js state onChange
    room.onStateChange((state) => {
      if (state.phase === phase) { clearTimeout(t); resolve(state.phase); }
    });
    check();
  });
}

async function main() {
  const joinOpts1 = { username: "SmokeA", userId: "smoke-a" };
  const joinOpts2 = { username: "SmokeB", userId: "smoke-b" };

  const room1 = await client1.joinOrCreate("purge_room", joinOpts1);
  console.log("c1 joined", room1.sessionId, "phase=", room1.state.phase);
  const room2 = await client2.joinOrCreate("purge_room", joinOpts2);
  console.log("c2 joined", room2.sessionId, "phase=", room2.state.phase);

  // initial phase should be LOBBY_BUS (or already in progress if reused)
  console.log("initial phase:", room1.state.phase);

  // ensure both ready
  room1.send("toggle_ready", { isReady: true });
  room2.send("toggle_ready", { isReady: true });

  // request start
  room1.send("start_match_request", {});

  // wait for PRE_PURGE (server may go BUS_TRANSIT -> PRE_PURGE)
  const seen = [];
  room1.onStateChange((s) => { if (!seen.includes(s.phase)) { seen.push(s.phase); console.log("phase->", s.phase); } });

  // wait for PRE_PURGE
  await waitForPhase(room1, "PRE_PURGE", 20000);
  console.log("reached PRE_PURGE");

  // force/debug to PURGE_ACTIVE if needed
  room1.send("debug_start_purge", {});

  await waitForPhase(room1, "PURGE_ACTIVE", 10000);
  console.log("reached PURGE_ACTIVE");

  // small settle
  await new Promise(r => setTimeout(r, 1000));
  console.log("phases_seen=", seen.join(","));
  console.log("players=", room1.state.players?.size ?? room1.state.playersCount);

  await room1.leave();
  await room2.leave();
  console.log("SMOKE_OK");
}

main().catch((e) => {
  console.error("SMOKE_FAIL", e?.stack || e?.message || e);
  process.exit(1);
});
