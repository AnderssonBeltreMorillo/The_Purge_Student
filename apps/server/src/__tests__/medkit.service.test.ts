import { describe, expect, it } from "vitest";
import { giveMedkit, startMedkitUse, tickMedkitHealing, type MedkitPlayerLike } from "../services/MedkitService.js";

function makePlayer(overrides: Partial<MedkitPlayerLike> = {}): MedkitPlayerLike {
  return {
    sessionId: "p1",
    x: 0, y: 0, z: 0,
    hp: 50, maxHp: 100, isAlive: true,
    healingUntil: 0, healingStartX: 0, healingStartZ: 0,
    handItemId: "MEDKIT",
    pocketItemId: "",
    hasBackpack: false,
    backpackMedkits: 0,
    ...overrides,
  };
}

describe("MedkitService", () => {
  it("cura +50 HP con tope 100 y consume botiquín", () => {
    const p = makePlayer({ hp: 60, handItemId: "MEDKIT" });
    const start = startMedkitUse(p, 1000);
    expect(start.ok).toBe(true);
    expect(p.healingUntil).toBe(4000);

    // antes de completar
    const mid = tickMedkitHealing(p, 2500);
    expect(mid.completed).toBe(false);
    expect(p.hp).toBe(60);

    const done = tickMedkitHealing(p, 4000);
    expect(done.completed).toBe(true);
    expect(p.hp).toBe(100); // tope
    expect(p.handItemId).toBe("");
    expect(p.healingUntil).toBe(0);
  });

  it("cancela al moverse (sin gastar botiquín) y puede cancelarse por daño externo", () => {
    const p = makePlayer({ hp: 50, handItemId: "MEDKIT", x: 0, z: 0 });
    const start = startMedkitUse(p, 1000);
    expect(start.ok).toBe(true);

    // simula movimiento
    p.x = 1;
    const tick = tickMedkitHealing(p, 2000);
    expect(tick.ok).toBe(false);
    expect(p.healingUntil).toBe(0);
    expect(p.handItemId).toBe("MEDKIT"); // no consumido
    expect(p.hp).toBe(50);

    // daño externo: el combate pone healingUntil=0
    const p2 = makePlayer({ hp: 50, pocketItemId: "MEDKIT", handItemId: "" });
    startMedkitUse(p2, 1000);
    p2.healingUntil = 0; // daño recibido
    const tick2 = tickMedkitHealing(p2, 4000);
    expect(tick2.completed).toBe(false);
    expect(p2.pocketItemId).toBe("MEDKIT");
    expect(p2.hp).toBe(50);
  });

  it("transfiere botiquín a <=2m si receptor tiene espacio y rechaza casos inválidos", () => {
    const donor = makePlayer({ sessionId: "donor", handItemId: "MEDKIT", x: 0, z: 0 });
    const receiver = makePlayer({ sessionId: "recv", handItemId: "", pocketItemId: "", hasBackpack: false, x: 1.5, z: 0, hp: 80 });

    const ok = giveMedkit({ donor, receiver, now: 0 });
    expect(ok.ok).toBe(true);
    expect(donor.handItemId).toBe("");
    expect(receiver.handItemId).toBe("MEDKIT");

    // demasiado lejos
    const donor2 = makePlayer({ sessionId: "d2", handItemId: "MEDKIT", x: 0, z: 0 });
    const far = makePlayer({ sessionId: "r2", x: 3, z: 0 });
    const badDist = giveMedkit({ donor: donor2, receiver: far, now: 0 });
    expect(badDist.ok).toBe(false);

    // sin espacio
    const donor3 = makePlayer({ sessionId: "d3", handItemId: "MEDKIT", x: 0, z: 0 });
    const full = makePlayer({ sessionId: "r3", x: 1, z: 0, handItemId: "STONE", pocketItemId: "BOOK", hasBackpack: false });
    const noSpace = giveMedkit({ donor: donor3, receiver: full, now: 0 });
    expect(noSpace.ok).toBe(false);
  });
});
