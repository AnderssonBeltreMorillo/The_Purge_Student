import type { CharacterAppearance } from "./character.js";

/** Estadísticas persistentes acumuladas del usuario (Firestore). */
export interface PersistentUserStats {
  readonly kills: number;
  readonly deaths: number;
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly totalPoints: number;
  readonly revivesDone: number;
  readonly teamsFormedCount: number;
  readonly uniqueToolsUsed: readonly string[];
}

/** Perfil persistente completo del usuario. */
export interface UserProfileRecord {
  readonly userId: string;
  readonly username: string;
  readonly level: number;
  readonly totalXp: number;
  readonly xpIntoCurrentLevel: number;
  readonly xpForNextLevel: number;
  readonly appearance: CharacterAppearance;
  readonly stats: PersistentUserStats;
}

export function createDefaultPersistentUserStats(): PersistentUserStats {
  return {
    kills: 0,
    deaths: 0,
    matchesPlayed: 0,
    wins: 0,
    totalPoints: 0,
    revivesDone: 0,
    teamsFormedCount: 0,
    uniqueToolsUsed: [],
  };
}
