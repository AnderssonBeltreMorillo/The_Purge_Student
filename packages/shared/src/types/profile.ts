import { DEFAULT_LEADERBOARD_LIMIT, MAX_LEADERBOARD_LIMIT, normalizeEmail } from "../constants/auth.js";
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

/** Registro persistente de enfrentamiento directo (Fulano vs Tú) en partidas ranked. */
export interface HeadToHeadRecord {
  readonly wins: number;
  readonly losses: number;
  readonly updatedAt?: string;
}

export type HeadToHeadMap = Readonly<Record<string, HeadToHeadRecord>>;

/** Payload sincronizado por la sala al conectarse o al registrar una baja humano vs humano en ranked. */
export interface HeadToHeadSyncPayload {
  readonly records: HeadToHeadMap;
  /** True si reemplaza el mapa completo; false si hace merge incremental. */
  readonly replace?: boolean;
}

/** Perfil persistente completo del usuario indexado por correo institucional único. */
export interface UserProfileRecord {
  readonly userId: string;
  readonly email: string;
  readonly matricula: string;
  readonly displayName: string;
  /** Alias de `displayName` mantenido por compatibilidad. */
  readonly username: string;
  readonly level: number;
  readonly xp: number;
  /** Alias de `xp` mantenido por compatibilidad. */
  readonly totalXp: number;
  readonly xpIntoCurrentLevel: number;
  readonly xpForNextLevel: number;
  readonly totalPoints: number;
  readonly totalKills: number;
  readonly totalDeaths: number;
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly banned: boolean;
  readonly banReason?: string;
  readonly appearance: CharacterAppearance;
  readonly stats: PersistentUserStats;
  readonly headToHead?: HeadToHeadMap;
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

/** Métricas usadas para el ordenamiento estricto del ranking (nunca alfabético). */
export interface RankableMetrics {
  readonly points: number;
  readonly kills: number;
  readonly deaths: number;
  readonly xp: number;
}

/**
 * Orden obligatorio del ranking (NUNCA usa nombre ni orden alfabético):
 * 1. Mayor cantidad de puntos
 * 2. Mayor cantidad de kills
 * 3. Menor cantidad de muertes
 * 4. Mayor XP
 */
export function compareRankable(a: RankableMetrics, b: RankableMetrics): number {
  if (b.points !== a.points) return b.points - a.points;
  if (b.kills !== a.kills) return b.kills - a.kills;
  if (a.deaths !== b.deaths) return a.deaths - b.deaths;
  if (b.xp !== a.xp) return b.xp - a.xp;
  return 0;
}

export interface RankedItem<T> {
  readonly rank: number;
  readonly item: T;
  readonly isCurrent: boolean;
}

export interface RankedSlice<T> {
  readonly top: readonly RankedItem<T>[];
  readonly pinned: RankedItem<T> | null;
  readonly total: number;
}

/**
 * Ordena una lista con `compareRankable` y devuelve el Top `limit` más la fila anclada
 * del usuario actual si quedó fuera del Top visible.
 */
export function buildRankedSlice<T extends RankableMetrics>(
  items: readonly T[],
  limit: number,
  isCurrent: (item: T) => boolean,
): RankedSlice<T> {
  const safeLimit = Math.max(1, Math.min(MAX_LEADERBOARD_LIMIT, Math.floor(Number.isFinite(limit) ? limit : DEFAULT_LEADERBOARD_LIMIT)));
  const sorted = [...items].sort(compareRankable);
  const top: RankedItem<T>[] = [];
  let pinned: RankedItem<T> | null = null;

  for (let i = 0; i < sorted.length; i += 1) {
    const item = sorted[i];
    const current = isCurrent(item);
    const ranked: RankedItem<T> = { rank: i + 1, item, isCurrent: current };
    if (i < safeLimit) {
      top.push(ranked);
    } else if (current && !pinned) {
      pinned = ranked;
    }
  }

  return { top, pinned, total: sorted.length };
}

/** Fila pública de la tabla de clasificación global. */
export interface LeaderboardEntry {
  readonly rank: number;
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly matricula: string;
  readonly totalPoints: number;
  readonly totalKills: number;
  readonly totalDeaths: number;
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly xp: number;
  readonly level: number;
}

/** Respuesta de `GET /api/leaderboard`. */
export interface LeaderboardResponse {
  readonly entries: readonly LeaderboardEntry[];
  readonly totalPlayers: number;
  readonly currentUserRank: number | null;
  readonly currentUserEntry: LeaderboardEntry | null;
  readonly isCurrentUserPinned: boolean;
}

function toLeaderboardEntry(profile: UserProfileRecord, rank: number): LeaderboardEntry {
  return {
    rank,
    userId: profile.userId,
    displayName: profile.displayName,
    email: profile.email,
    matricula: profile.matricula,
    totalPoints: profile.totalPoints,
    totalKills: profile.totalKills,
    totalDeaths: profile.totalDeaths,
    matchesPlayed: profile.matchesPlayed,
    wins: profile.wins,
    xp: profile.xp,
    level: profile.level,
  };
}

/** Construye la respuesta del ranking global respetando el orden estricto puntos -> kills -> muertes -> XP. */
export function buildLeaderboardResponse(
  profiles: readonly UserProfileRecord[],
  limit = DEFAULT_LEADERBOARD_LIMIT,
  currentUserIdOrEmail?: string | null,
): LeaderboardResponse {
  const safeLimit = Math.max(1, Math.min(MAX_LEADERBOARD_LIMIT, Math.floor(Number.isFinite(limit) ? limit : DEFAULT_LEADERBOARD_LIMIT)));
  const target = currentUserIdOrEmail ? normalizeEmail(currentUserIdOrEmail) : "";
  const eligible = profiles.filter((p) => !p.banned);
  const sorted = [...eligible].sort((a, b) =>
    compareRankable(
      { points: a.totalPoints, kills: a.totalKills, deaths: a.totalDeaths, xp: a.xp },
      { points: b.totalPoints, kills: b.totalKills, deaths: b.totalDeaths, xp: b.xp },
    ),
  );

  const entries: LeaderboardEntry[] = [];
  let currentUserEntry: LeaderboardEntry | null = null;
  let currentUserRank: number | null = null;
  let isCurrentUserPinned = false;

  for (let i = 0; i < sorted.length; i += 1) {
    const profile = sorted[i];
    const rank = i + 1;
    const isMatch =
      target.length > 0 &&
      (normalizeEmail(profile.email) === target || normalizeEmail(profile.userId) === target);

    if (i < safeLimit) {
      const entry = toLeaderboardEntry(profile, rank);
      entries.push(entry);
      if (isMatch) {
        currentUserEntry = entry;
        currentUserRank = rank;
        isCurrentUserPinned = false;
      }
    } else if (isMatch) {
      currentUserEntry = toLeaderboardEntry(profile, rank);
      currentUserRank = rank;
      isCurrentUserPinned = true;
    }
  }

  return {
    entries,
    totalPlayers: sorted.length,
    currentUserRank,
    currentUserEntry,
    isCurrentUserPinned,
  };
}

/* -------------------------------------------------------------------------- */
/* Contratos REST de autenticación OTP                                        */
/* -------------------------------------------------------------------------- */

export interface AuthRequestCodePayload {
  readonly email: string;
}

export interface AuthRequestCodeResponse {
  readonly ok: true;
  readonly email: string;
  readonly matricula: string;
  readonly expiresInSeconds: number;
  readonly resendCooldownSeconds: number;
  readonly isExistingUser: boolean;
}

export interface AuthVerifyCodePayload {
  readonly email: string;
  readonly code: string;
  readonly displayName?: string;
}

export interface GameGlobalState {
  readonly gameEnabled: boolean;
  readonly maintenanceMessage: string;
}

export interface AuthVerifyCodeResponse {
  readonly ok: true;
  readonly token: string;
  readonly expiresAt: string;
  readonly profile: UserProfileRecord;
  readonly isAdmin: boolean;
  readonly hasExclusiveSkins: boolean;
  readonly gameState?: GameGlobalState;
}

export interface AuthMeResponse {
  readonly profile: UserProfileRecord;
  readonly isAdmin: boolean;
  readonly hasExclusiveSkins: boolean;
  readonly gameState?: GameGlobalState;
}

/* -------------------------------------------------------------------------- */
/* Contratos REST del Panel Director de Juego (/api/admin/*)                  */
/* -------------------------------------------------------------------------- */

export interface AdminConnectedPlayer {
  readonly roomId: string;
  readonly sessionId: string;
  readonly displayName: string;
  readonly email: string;
  readonly matricula: string;
  readonly teamId: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly isAlive: boolean;
  readonly kills: number;
}

export interface BannedAccountSummary {
  readonly userId: string;
  readonly email: string;
  readonly matricula: string;
  readonly displayName: string;
  readonly banReason: string;
  readonly bannedAt?: string;
}

export interface AdminStatusResponse {
  readonly gameEnabled: boolean;
  readonly maintenanceMessage: string;
  readonly connectedPlayers: readonly AdminConnectedPlayer[];
  readonly bannedAccounts: readonly BannedAccountSummary[];
}

export interface AdminGameStatePayload {
  readonly gameEnabled: boolean;
  readonly maintenanceMessage?: string;
}

export interface AdminAnnouncePayload {
  readonly message: string;
}

export interface AdminKickPayload {
  readonly sessionId?: string;
  readonly email?: string;
  readonly reason?: string;
}

export interface AdminBanPayload {
  readonly sessionId?: string;
  readonly email?: string;
  readonly reason?: string;
}

export interface AdminUnbanPayload {
  readonly email: string;
}
