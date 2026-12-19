import { describe, expect, it } from "vitest";
import { computeLevelProgression } from "@purge/shared";
import { InMemoryMatchRepository } from "../repositories/MatchRepository.js";
import { InMemoryUserRepository } from "../repositories/UserRepository.js";

describe("profile persistence / XP progression", () => {
  it("calcula progresión con fórmula 200 * N (acumulativa por nivel)", () => {
    expect(computeLevelProgression(0)).toEqual({ level: 1, totalXp: 0, xpIntoCurrentLevel: 0, xpForNextLevel: 200 });
    expect(computeLevelProgression(199)).toEqual({ level: 1, totalXp: 199, xpIntoCurrentLevel: 199, xpForNextLevel: 200 });
    expect(computeLevelProgression(200)).toEqual({ level: 2, totalXp: 200, xpIntoCurrentLevel: 0, xpForNextLevel: 400 });
    // nivel 1->2 = 200, nivel 2->3 = 400 => total 600 para llegar a nivel 3
    expect(computeLevelProgression(600)).toEqual({ level: 3, totalXp: 600, xpIntoCurrentLevel: 0, xpForNextLevel: 600 });
    expect(computeLevelProgression(601)).toEqual({ level: 3, totalXp: 601, xpIntoCurrentLevel: 1, xpForNextLevel: 600 });
  });

  it("acumula stats por correo único, extrae matrícula y deduplica uniqueToolsUsed", async () => {
    const repo = new InMemoryUserRepository();
    const user = await repo.getOrCreateByEmail({ email: "  20210853@ITLA.EDU.DO ", displayName: "Ana" });
    expect(user.email).toBe("20210853@itla.edu.do");
    expect(user.matricula).toBe("20210853");
    expect(user.displayName).toBe("Ana");

    const afterFirst = await repo.applyMatchResult({
      userId: user.userId,
      email: user.email,
      displayName: "Ana",
      xpGained: 120,
      kills: 2,
      deaths: 1,
      pointsEarned: 9,
      revivesDone: 1,
      teamsFormedCount: 1,
      uniqueToolsUsed: ["STONE", "BOOK", "STONE"],
      won: false,
    });

    expect(afterFirst).not.toBeNull();
    expect(afterFirst?.totalXp).toBe(120);
    expect(afterFirst?.level).toBe(1);
    expect(afterFirst?.stats.kills).toBe(2);
    expect(afterFirst?.stats.deaths).toBe(1);
    expect(afterFirst?.stats.matchesPlayed).toBe(1);
    expect(afterFirst?.stats.wins).toBe(0);
    expect(afterFirst?.stats.totalPoints).toBe(9);
    expect(afterFirst?.stats.revivesDone).toBe(1);
    expect(afterFirst?.stats.teamsFormedCount).toBe(1);
    expect([...(afterFirst?.stats.uniqueToolsUsed ?? [])].sort()).toEqual(["BOOK", "STONE"]);

    const afterSecond = await repo.applyMatchResult({
      userId: user.userId,
      username: "Ana",
      xpGained: 100, // total 220 => sube a nivel 2
      kills: 1,
      deaths: 0,
      pointsEarned: 6,
      revivesDone: 0,
      teamsFormedCount: 0,
      uniqueToolsUsed: ["BOOK", "CHAIR"],
      won: true,
    });

    expect(afterSecond?.totalXp).toBe(220);
    expect(afterSecond?.level).toBe(2);
    expect(afterSecond?.xpIntoCurrentLevel).toBe(20);
    expect(afterSecond?.xpForNextLevel).toBe(400);
    expect(afterSecond?.stats.kills).toBe(3);
    expect(afterSecond?.stats.deaths).toBe(1);
    expect(afterSecond?.stats.matchesPlayed).toBe(2);
    expect(afterSecond?.stats.wins).toBe(1);
    expect(afterSecond?.stats.totalPoints).toBe(15);
    expect(afterSecond?.totalPoints).toBe(15);
    expect(afterSecond?.totalKills).toBe(3);
    expect(afterSecond?.totalDeaths).toBe(1);
    expect(afterSecond?.matchesPlayed).toBe(2);
    expect(afterSecond?.wins).toBe(1);
    expect(afterSecond?.xp).toBe(220);
    expect([...(afterSecond?.stats.uniqueToolsUsed ?? [])].sort()).toEqual(["BOOK", "CHAIR", "STONE"]);
  });

  it("guarda match + player_stats en MATCH_END (flujo de persistencia)", async () => {
    const users = new InMemoryUserRepository();
    const matches = new InMemoryMatchRepository();
    const u1 = await users.getOrCreateByEmail({ email: "20210001@itla.edu.do", displayName: "Ana" });
    const u2 = await users.getOrCreateByEmail({ email: "20210002@itla.edu.do", displayName: "Beto" });

    const matchInput = {
      matchId: "match_test_1",
      startedAt: 1000,
      endedAt: 2000,
      winnerType: "SOLO" as const,
      winnerId: "session-u1",
      winnerName: "Ana",
      totalPlayers: 2,
      players: [
        {
          userId: u1.userId,
          sessionId: "session-u1",
          username: "Ana",
          teamId: "",
          kills: 1,
          deaths: 0,
          pointsEarned: 6,
          revivesDone: 0,
          teamsFormedCount: 0,
          uniqueToolsUsed: ["STONE"],
          xpGained: 150,
          won: true,
        },
        {
          userId: u2.userId,
          sessionId: "session-u2",
          username: "Beto",
          teamId: "",
          kills: 0,
          deaths: 1,
          pointsEarned: 0,
          revivesDone: 0,
          teamsFormedCount: 0,
          uniqueToolsUsed: ["BOOK", "BOOK"],
          xpGained: 25,
          won: false,
        },
      ],
    };

    await matches.saveMatch(matchInput);
    for (const p of matchInput.players) {
      await users.applyMatchResult({
        userId: p.userId,
        username: p.username,
        xpGained: p.xpGained,
        kills: p.kills,
        deaths: p.deaths,
        pointsEarned: p.pointsEarned,
        revivesDone: p.revivesDone,
        teamsFormedCount: p.teamsFormedCount,
        uniqueToolsUsed: p.uniqueToolsUsed,
        won: p.won,
      });
    }

    expect(matches.matches).toHaveLength(1);
    expect(matches.matches[0].matchId).toBe("match_test_1");
    expect(matches.matches[0].players).toHaveLength(2);

    const ana = await users.getUserByEmail("20210001@itla.edu.do");
    const beto = await users.getUserByEmail("20210002@itla.edu.do");
    expect(ana?.totalXp).toBe(150);
    expect(ana?.stats.wins).toBe(1);
    expect(ana?.stats.matchesPlayed).toBe(1);
    expect(beto?.totalXp).toBe(25);
    expect(beto?.stats.deaths).toBe(1);
    expect(beto?.stats.uniqueToolsUsed).toEqual(["BOOK"]); // sin duplicados
  });
});
