import { MEDKIT_USE_MS } from "@purge/shared";
import { describe, expect, it } from "vitest";
import { giveMedkit, startMedkitUse, tickMedkitHealing, type MedkitPlayerLike } from "../services/MedkitService.js";

function makePlayer(overrides: Partial<MedkitPlayerLike> = {}): MedkitPlayerLike {
  return {
    sessionId: "p1", teamId: "team_1",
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
    const start = startMedkitUse(p, 1000, "PURGE_ACTIVE");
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
    const start = startMedkitUse(p, 1000, "PURGE_ACTIVE");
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
    startMedkitUse(p2, 1000, "PURGE_ACTIVE");
    p2.healingUntil = 0; // daño recibido
    const tick2 = tickMedkitHealing(p2, 4000);
    expect(tick2.completed).toBe(false);
    expect(p2.pocketItemId).toBe("MEDKIT");
    expect(p2.hp).toBe(50);
  });

  it("transfiere botiquín a <=2m si receptor tiene espacio y rechaza casos inválidos", () => {
    const donor = makePlayer({ sessionId: "donor", handItemId: "MEDKIT", x: 0, z: 0 });
    const receiver = makePlayer({ sessionId: "recv", handItemId: "", pocketItemId: "", hasBackpack: false, x: 1.5, z: 0, hp: 80 });

    const ok = giveMedkit({ donor, receiver, now: 0, phase: "PURGE_ACTIVE" });
    expect(ok.ok).toBe(true);
    expect(donor.handItemId).toBe("");
    expect(receiver.handItemId).toBe("MEDKIT");

    // demasiado lejos
    const donor2 = makePlayer({ sessionId: "d2", handItemId: "MEDKIT", x: 0, z: 0 });
    const far = makePlayer({ sessionId: "r2", x: 3, z: 0 });
    const badDist = giveMedkit({ donor: donor2, receiver: far, now: 0, phase: "PURGE_ACTIVE" });
    expect(badDist.ok).toBe(false);

    // sin espacio
    const donor3 = makePlayer({ sessionId: "d3", handItemId: "MEDKIT", x: 0, z: 0 });
    const full = makePlayer({ sessionId: "r3", x: 1, z: 0, handItemId: "STONE", pocketItemId: "BOOK", hasBackpack: false });
    const noSpace = giveMedkit({ donor: donor3, receiver: full, now: 0, phase: "PURGE_ACTIVE" });
    expect(noSpace.ok).toBe(false);
  });

  it.each(["PURGE_ACTIVE", "PURGE_PAUSE"] as const)("permite entregar a 2 m y aplicar tras 3 s en %s", (phase) => {
    const donor = makePlayer();
    const receiver = makePlayer({ sessionId: "p2", x: 2, handItemId: "BOOK", hasBackpack: true });
    expect(giveMedkit({ phase, donor, receiver, now: 0 }).ok).toBe(true);
    expect(receiver.backpackMedkits).toBe(1);
    expect(receiver.pocketItemId).toBe("");
    expect(startMedkitUse(receiver, 100, phase).ok).toBe(true);
    expect(tickMedkitHealing(receiver, 3099).completed).toBe(false);
    expect(tickMedkitHealing(receiver, 3100).completed).toBe(true);
    expect(receiver.hp).toBe(100);
    expect(receiver.backpackMedkits).toBe(0);
  });

  it("no transfiere a rivales, al bolsillo de un portador de mochila ni fuera de fase", () => {
    const donor = makePlayer();
    const receiver = makePlayer({ sessionId: "p2", teamId: "team_2", handItemId: "" });
    expect(giveMedkit({ phase: "PURGE_ACTIVE", donor, receiver, now: 0 }).ok).toBe(false);
    receiver.teamId = donor.teamId;
    expect(giveMedkit({ phase: "PRE_PURGE", donor, receiver, now: 0 }).ok).toBe(false);
    expect(startMedkitUse(donor, 0, "PRE_PURGE").ok).toBe(false);
    receiver.hasBackpack = true;
    receiver.handItemId = "CHAIR";
    receiver.backpackMedkits = 5;
    expect(giveMedkit({ phase: "PURGE_PAUSE", donor, receiver, now: 0 }).ok).toBe(false);
    expect(receiver.pocketItemId).toBe("");
    expect(donor.handItemId).toBe("MEDKIT");
  });

  it("saltar o intentar entregar interrumpe o impide acciones incompatibles con la canalización", () => {
    const donor = makePlayer({ grounded: true });
    const receiver = makePlayer({ sessionId: "p2", handItemId: "", grounded: true });
    expect(startMedkitUse(donor, 10, "PURGE_PAUSE").ok).toBe(true);
    expect(giveMedkit({ phase: "PURGE_PAUSE", donor, receiver, now: 11 }).ok).toBe(false);
    donor.y = 0.2;
    donor.grounded = false;
    expect(tickMedkitHealing(donor, 12).ok).toBe(false);
    expect(donor.healingUntil).toBe(0);
    expect(donor.handItemId).toBe("MEDKIT");
    expect(startMedkitUse(donor, 13, "PURGE_ACTIVE").ok).toBe(false);
  });

  it("permite curarse en Piso 2 (4.28 m), Piso 3 (7.08 m) y anfiteatro hundido (-1.60 m) si grounded=true, y cancela si cae", () => {
    for (const elevation of [4.28, 7.08, -1.6]) {
      const p = makePlayer({ y: elevation, grounded: true });
      expect(startMedkitUse(p, 100, "PURGE_ACTIVE").ok).toBe(true);
      expect(tickMedkitHealing(p, 100 + MEDKIT_USE_MS)).toEqual({ ok: true, completed: true });
      expect(p.hp).toBe(100);
    }

    const climber = makePlayer({ y: 4.28, grounded: true });
    expect(startMedkitUse(climber, 200, "PURGE_ACTIVE").ok).toBe(true);
    climber.y = 4.1; // bajó > 0.05 m durante canalización
    expect(tickMedkitHealing(climber, 250).ok).toBe(false);
    expect(climber.healingUntil).toBe(0);
    expect(climber.handItemId).toBe("MEDKIT");
  });
});
