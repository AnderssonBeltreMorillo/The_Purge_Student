import { buildRankedSlice, compareRankable } from "@purge/shared";
import { describe, expect, it } from "vitest";
import { InMemoryUserRepository } from "../repositories/UserRepository.js";

describe("Leaderboard y ordenamiento estricto", () => {
  it("ordena estrictamente por puntos -> kills -> menos muertes -> XP (nunca alfabético)", async () => {
    const repo = new InMemoryUserRepository();

    const seed = async (email: string, displayName: string, points: number, kills: number, deaths: number, xp: number) => {
      await repo.getOrCreateByEmail({ email, displayName });
      await repo.applyMatchResult({
        userId: email,
        email,
        displayName,
        pointsEarned: points,
        kills,
        deaths,
        xpGained: xp,
        revivesDone: 0,
        teamsFormedCount: 0,
        uniqueToolsUsed: [],
        won: false,
      });
    };

    // Nombres intencionalmente invertidos alfabéticamente (Zaira vs Aaron) para probar que NO ordena por nombre.
    await seed("20210001@itla.edu.do", "Aaron", 12, 10, 0, 900); // menos puntos
    await seed("20210002@itla.edu.do", "Zaira", 15, 2, 5, 100);  // #1 por puntos
    await seed("20210003@itla.edu.do", "Beto", 10, 4, 0, 800);   // empata pts, menos kills que Yamil
    await seed("20210004@itla.edu.do", "Yamil", 10, 5, 3, 200);  // #3 por kills
    await seed("20210005@itla.edu.do", "Carlos", 10, 4, 2, 999); // empata pts/kills, más muertes que Beto
    await seed("20210006@itla.edu.do", "Daniel", 8, 2, 1, 300);  // empata pts/kills/muertes, menos XP que Wendy
    await seed("20210007@itla.edu.do", "Wendy", 8, 2, 1, 500);   // gana a Daniel por XP
    // Empate total: debe conservar orden de inserción (Zeta antes que Alfa), nunca alfabético.
    await seed("20210008@itla.edu.do", "Zeta", 3, 1, 1, 100);
    await seed("20210009@itla.edu.do", "Alfa", 3, 1, 1, 100);

    const board = await repo.getLeaderboard(20, "20210002@itla.edu.do");
    expect(board.entries.map((e) => e.displayName)).toEqual([
      "Zaira",
      "Aaron",
      "Yamil",
      "Beto",
      "Carlos",
      "Wendy",
      "Daniel",
      "Zeta",
      "Alfa",
    ]);
    expect(board.entries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(board.isCurrentUserPinned).toBe(false);
    expect(board.currentUserRank).toBe(1);
    expect(board.currentUserEntry?.matricula).toBe("20210002");

    expect(
      compareRankable({ points: 10, kills: 2, deaths: 1, xp: 100 }, { points: 10, kills: 2, deaths: 1, xp: 100 }),
    ).toBe(0);
  });

  it("ancla al usuario autenticado fuera del Top visible con su rango real", async () => {
    const repo = new InMemoryUserRepository();
    for (let i = 1; i <= 18; i += 1) {
      const code = String(20240000 + i);
      const email = `${code}@itla.edu.do`;
      await repo.getOrCreateByEmail({ email, displayName: `Jugador ${code}` });
      // i = 1 tiene más puntos (180), i = 18 tiene menos puntos (10)
      await repo.applyMatchResult({
        userId: email,
        email,
        displayName: `Jugador ${code}`,
        pointsEarned: (19 - i) * 10,
        kills: 19 - i,
        deaths: 1,
        xpGained: (19 - i) * 50,
        revivesDone: 0,
        teamsFormedCount: 0,
        uniqueToolsUsed: [],
        won: i === 1,
      });
    }

    const outside = await repo.getLeaderboard(10, "20240017@itla.edu.do");
    expect(outside.totalPlayers).toBe(18);
    expect(outside.entries).toHaveLength(10);
    expect(outside.entries.some((e) => e.email === "20240017@itla.edu.do")).toBe(false);
    expect(outside.isCurrentUserPinned).toBe(true);
    expect(outside.currentUserRank).toBe(17);
    expect(outside.currentUserEntry).toMatchObject({
      rank: 17,
      matricula: "20240017",
      email: "20240017@itla.edu.do",
      totalPoints: 20,
      totalKills: 2,
    });

    const inside = await repo.getLeaderboard(10, "20240003@itla.edu.do");
    expect(inside.isCurrentUserPinned).toBe(false);
    expect(inside.currentUserRank).toBe(3);
    expect(inside.currentUserEntry?.rank).toBe(3);
  });

  it("buildRankedSlice devuelve Top 10 y fila anclada para tabla de fin de partida", () => {
    const items = Array.from({ length: 14 }, (_, idx) => ({
      id: `p${idx + 1}`,
      name: idx === 0 ? "Zzz" : `Aaa${idx}`,
      points: (14 - idx) * 3,
      kills: 14 - idx,
      deaths: idx % 2,
      xp: (14 - idx) * 100,
    }));
    const slice = buildRankedSlice(items, 10, (x) => x.id === "p13");
    expect(slice.total).toBe(14);
    expect(slice.top).toHaveLength(10);
    expect(slice.top[0].item.name).toBe("Zzz");
    expect(slice.pinned).not.toBeNull();
    expect(slice.pinned?.rank).toBe(13);
    expect(slice.pinned?.item.id).toBe("p13");
    expect(slice.pinned?.isCurrent).toBe(true);
  });
});
