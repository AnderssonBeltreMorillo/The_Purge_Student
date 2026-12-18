import { describe, expect, it } from "vitest";
import { BUS_SEATS_BY_ID, BUS_SEAT_COUNT } from "@purge/shared";
import {
  assignBusSeats,
  canStartMatch,
  countRivalSides,
} from "../services/BusLobbyService.js";

describe("BusLobbyService", () => {
  it("asigna asientos contiguos a un equipo y deja solo al miembro impar (equipo de 3)", () => {
    const players = [
      { sessionId: "p1", teamId: "Equipo #1" },
      { sessionId: "p2", teamId: "Equipo #1" },
      { sessionId: "p3", teamId: "Equipo #1" },
    ];

    const assignments = assignBusSeats(players);
    expect(assignments).toHaveLength(3);

    const byPlayer = new Map(assignments.map((a) => [a.sessionId, a.seatId]));
    const s1 = byPlayer.get("p1");
    const s2 = byPlayer.get("p2");
    const s3 = byPlayer.get("p3");
    expect(s1).toBeTruthy();
    expect(s2).toBeTruthy();
    expect(s3).toBeTruthy();

    const seat1 = BUS_SEATS_BY_ID[s1!];
    const seat2 = BUS_SEATS_BY_ID[s2!];
    const seat3 = BUS_SEATS_BY_ID[s3!];

    // Los dos primeros del equipo deben quedar contiguos: mismo lado y misma fila, slots 0 y 1.
    expect(seat1.side).toBe(seat2.side);
    expect(seat1.row).toBe(seat2.row);
    expect(Math.abs(seat1.slot - seat2.slot)).toBe(1);

    // El tercer miembro (impar) no debe quedar contiguo a un rival; en este caso queda solo
    // (el asiento sobrante del par no se asigna a nadie).
    const assignedSeatIds = new Set(assignments.map((a) => a.seatId));
    const sameRowSideAsThird = Object.values(BUS_SEATS_BY_ID).filter(
      (s) => s.side === seat3.side && s.row === seat3.row,
    );
    const neighbor = sameRowSideAsThird.find((s) => s.id !== seat3.id);
    expect(neighbor).toBeTruthy();
    expect(assignedSeatIds.has(neighbor!.id)).toBe(false);
  });

  it("asigna equipos de 1 y 5: pares contiguos y un sobrante impar", () => {
    const players = [
      { sessionId: "solo", teamId: "Equipo #1" }, // equipo de 1 (impar)
      { sessionId: "t5a", teamId: "Equipo #2" },
      { sessionId: "t5b", teamId: "Equipo #2" },
      { sessionId: "t5c", teamId: "Equipo #2" },
      { sessionId: "t5d", teamId: "Equipo #2" },
      { sessionId: "t5e", teamId: "Equipo #2" },
    ];

    const assignments = assignBusSeats(players);
    const byPlayer = new Map(assignments.map((a) => [a.sessionId, a.seatId]));

    // Equipo de 5 => dos pares contiguos + 1 impar.
    const team2Seats = ["t5a", "t5b", "t5c", "t5d", "t5e"].map((id) => BUS_SEATS_BY_ID[byPlayer.get(id)!]);
    // contar pares contiguos dentro del equipo
    let contiguousPairs = 0;
    const used = new Set<string>();
    for (const s of team2Seats) {
      if (used.has(s.id)) continue;
      const pair = team2Seats.find(
        (o) => !used.has(o.id) && o.id !== s.id && o.side === s.side && o.row === s.row && Math.abs(o.slot - s.slot) === 1,
      );
      if (pair) {
        contiguousPairs += 1;
        used.add(s.id);
        used.add(pair.id);
      }
    }
    expect(contiguousPairs).toBe(2); // 2 pares
    expect(team2Seats.length - used.size).toBe(1); // 1 impar

    // Equipo de 1 queda solo (su asiento vecino no asignado a otro equipo).
    const soloSeat = BUS_SEATS_BY_ID[byPlayer.get("solo")!];
    const assignedSeatIds = new Set(assignments.map((a) => a.seatId));
    const soloNeighbor = Object.values(BUS_SEATS_BY_ID).find(
      (s) => s.side === soloSeat.side && s.row === soloSeat.row && s.id !== soloSeat.id,
    );
    expect(soloNeighbor).toBeTruthy();
    expect(assignedSeatIds.has(soloNeighbor!.id)).toBe(false);
  });

  it("asigna jugadores individuales en asientos sin emparejarlos con rivales", () => {
    const players = [
      { sessionId: "a", teamId: "" },
      { sessionId: "b", teamId: "" },
      { sessionId: "c", teamId: "" },
    ];
    const assignments = assignBusSeats(players);
    expect(assignments).toHaveLength(3);

    const assignedSeatIds = new Set(assignments.map((a) => a.seatId));
    // Ningún individual debe compartir par con otro (todos son rivales entre sí).
    for (const a of assignments) {
      const seat = BUS_SEATS_BY_ID[a.seatId];
      const neighbor = Object.values(BUS_SEATS_BY_ID).find(
        (s) => s.side === seat.side && s.row === seat.row && s.id !== seat.id,
      );
      expect(neighbor).toBeTruthy();
      // el vecino no debe estar asignado a otro jugador individual
      expect(assignedSeatIds.has(neighbor!.id)).toBe(false);
    }
  });

  it("bloquea el inicio cuando solo hay 1 bando", () => {
    const soloTeam = [
      { sessionId: "p1", teamId: "Equipo #1" },
      { sessionId: "p2", teamId: "Equipo #1" },
    ];
    const oneIndividual = [{ sessionId: "p1", teamId: "" }];

    expect(canStartMatch(soloTeam).ok).toBe(false);
    expect(countRivalSides(soloTeam).sides).toBe(1);

    expect(canStartMatch(oneIndividual).ok).toBe(false);
    expect(countRivalSides(oneIndividual).sides).toBe(1);
  });

  it("permite iniciar con 2 bandos rivales (equipo vs individual, 2 equipos, 2 individuales)", () => {
    expect(
      canStartMatch([
        { sessionId: "p1", teamId: "Equipo #1" },
        { sessionId: "p2", teamId: "" },
      ]).ok,
    ).toBe(true);

    expect(
      canStartMatch([
        { sessionId: "p1", teamId: "Equipo #1" },
        { sessionId: "p2", teamId: "Equipo #2" },
      ]).ok,
    ).toBe(true);

    expect(
      canStartMatch([
        { sessionId: "p1", teamId: "" },
        { sessionId: "p2", teamId: "" },
      ]).ok,
    ).toBe(true);
  });

  it("prioriza impares para solitarios y al llenarse no deja jugadores sin asiento", () => {
    const solos = Array.from({ length: BUS_SEAT_COUNT }, (_, i) => ({ sessionId: String(i), teamId: "" }));
    const all = assignBusSeats(solos);
    expect(new Set(all.map((a) => a.seatId)).size).toBe(BUS_SEAT_COUNT);
    expect(all.slice(0, BUS_SEAT_COUNT / 2).every((a) => BUS_SEATS_BY_ID[a.seatId].slot === 0)).toBe(true);
    const mixed = assignBusSeats(solos.map((p, i) => ({ ...p, teamId: i < 15 ? String(Math.floor(i / 5)) : "" })));
    expect(new Set(mixed.map((a) => a.seatId)).size).toBe(BUS_SEAT_COUNT);
    expect(mixed.slice(0, 15).filter((a) => BUS_SEATS_BY_ID[a.seatId].slot === 0)).toHaveLength(9);
  });
});
