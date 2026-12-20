import {
  DEFAULT_LEADERBOARD_LIMIT,
  buildLeaderboardResponse,
  computeLevelProgression,
  createDefaultPersistentUserStats,
  extractMatricula,
  isValidEmailFormat,
  normalizeEmail,
  sanitizeAppearance,
  sanitizeDisplayName,
  type BannedAccountSummary,
  type CharacterAppearance,
  type HeadToHeadRecord,
  type LeaderboardResponse,
  type PersistentUserStats,
  type UserProfileRecord,
} from "@purge/shared";
import { getFirestoreDb } from "../config/firebase.js";

export interface EmailUserInput {
  readonly email: string;
  readonly displayName?: string;
}

export interface MatchResultInput {
  readonly userId: string;
  readonly matchId?: string;
  readonly email?: string;
  readonly displayName?: string;
  /** Alias de `displayName` mantenido por compatibilidad. */
  readonly username?: string;
  readonly xpGained: number;
  readonly kills: number;
  readonly deaths: number;
  readonly pointsEarned: number;
  readonly revivesDone: number;
  readonly teamsFormedCount: number;
  readonly uniqueToolsUsed: readonly string[];
  readonly won: boolean;
  readonly appearance?: CharacterAppearance;
  readonly allowExclusive?: boolean;
}

export interface UserRepository {
  getOrCreateByEmail(input: EmailUserInput): Promise<UserProfileRecord>;
  getUserByEmail(email: string): Promise<UserProfileRecord | null>;
  getUserById(userId: string): Promise<UserProfileRecord | null>;
  updateDisplayName(userIdOrEmail: string, displayName: string): Promise<UserProfileRecord | null>;
  updateAppearance(
    userIdOrEmail: string,
    appearance: CharacterAppearance,
    options?: { readonly allowExclusive?: boolean },
  ): Promise<UserProfileRecord | null>;
  setBanStatus(
    userIdOrEmail: string,
    params: { readonly banned: boolean; readonly banReason?: string },
  ): Promise<UserProfileRecord | null>;
  getBannedUsers(): Promise<BannedAccountSummary[]>;
  applyMatchResult(input: MatchResultInput): Promise<UserProfileRecord | null>;
  getLeaderboard(limit?: number, currentUserIdOrEmail?: string | null): Promise<LeaderboardResponse>;
  recordHeadToHeadKill(
    killerEmail: string,
    victimEmail: string,
  ): Promise<{ readonly killer: HeadToHeadRecord; readonly victim: HeadToHeadRecord } | null>;
  getHeadToHead(email: string): Promise<Record<string, HeadToHeadRecord>>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeStats(
  raw: Partial<PersistentUserStats> | undefined,
  flat?: Partial<{
    totalKills: number;
    totalDeaths: number;
    matchesPlayed: number;
    wins: number;
    totalPoints: number;
  }>,
): PersistentUserStats {
  const base = createDefaultPersistentUserStats();
  const uniqueToolsUsed = Array.isArray(raw?.uniqueToolsUsed)
    ? [...new Set(raw.uniqueToolsUsed.filter((v): v is string => typeof v === "string" && v.length > 0))].slice(0, 200)
    : base.uniqueToolsUsed;
  return {
    kills: Math.max(0, Math.floor(raw?.kills ?? flat?.totalKills ?? base.kills)),
    deaths: Math.max(0, Math.floor(raw?.deaths ?? flat?.totalDeaths ?? base.deaths)),
    matchesPlayed: Math.max(0, Math.floor(raw?.matchesPlayed ?? flat?.matchesPlayed ?? base.matchesPlayed)),
    wins: Math.max(0, Math.floor(raw?.wins ?? flat?.wins ?? base.wins)),
    totalPoints: Math.max(0, Math.floor(raw?.totalPoints ?? flat?.totalPoints ?? base.totalPoints)),
    revivesDone: Math.max(0, Math.floor(raw?.revivesDone ?? base.revivesDone)),
    teamsFormedCount: Math.max(0, Math.floor(raw?.teamsFormedCount ?? base.teamsFormedCount)),
    uniqueToolsUsed,
  };
}

interface StoredUserDoc {
  userId: string;
  email: string;
  matricula: string;
  displayName: string;
  username?: string;
  xp: number;
  totalXp: number;
  level: number;
  totalPoints: number;
  totalKills: number;
  totalDeaths: number;
  matchesPlayed: number;
  wins: number;
  banned: boolean;
  banReason: string;
  bannedAt?: string;
  appearance: CharacterAppearance;
  stats: PersistentUserStats;
  createdAt: string;
  updatedAt: string;
}

function buildStoredDoc(params: {
  email: string;
  displayName: string;
  xp: number;
  banned?: boolean;
  banReason?: string;
  bannedAt?: string;
  appearance?: unknown;
  allowExclusive?: boolean;
  stats: PersistentUserStats;
  createdAt: string;
  updatedAt: string;
}): StoredUserDoc {
  const email = normalizeEmail(params.email);
  const matricula = extractMatricula(email);
  const displayName = sanitizeDisplayName(params.displayName, matricula || "Estudiante ITLA");
  const progression = computeLevelProgression(params.xp);
  const stats = normalizeStats(params.stats);
  const banned = params.banned === true;
  const banReason = banned ? (params.banReason ?? "").trim().slice(0, 200) : "";
  return {
    userId: email,
    email,
    matricula,
    displayName,
    username: displayName,
    xp: progression.totalXp,
    totalXp: progression.totalXp,
    level: progression.level,
    totalPoints: stats.totalPoints,
    totalKills: stats.kills,
    totalDeaths: stats.deaths,
    matchesPlayed: stats.matchesPlayed,
    wins: stats.wins,
    banned,
    banReason,
    ...(banned && params.bannedAt ? { bannedAt: params.bannedAt } : {}),
    appearance: sanitizeAppearance(
      (params.appearance ?? null) as Partial<CharacterAppearance> | null,
      { allowExclusive: params.allowExclusive === true },
    ),
    stats,
    createdAt: params.createdAt,
    updatedAt: params.updatedAt,
  };
}

function toProfileRecord(raw: Partial<StoredUserDoc> & { userId: string }): UserProfileRecord {
  const email = normalizeEmail(raw.email || (raw.userId.includes("@") ? raw.userId : ""));
  const matricula = raw.matricula?.trim() || extractMatricula(email);
  const displayName = sanitizeDisplayName(
    raw.displayName || raw.username || "",
    matricula || "Estudiante ITLA",
  );
  const xpValue = Number(raw.xp ?? raw.totalXp ?? 0);
  const progression = computeLevelProgression(xpValue);
  const stats = normalizeStats(raw.stats, {
    totalKills: typeof raw.totalKills === "number" ? raw.totalKills : undefined,
    totalDeaths: typeof raw.totalDeaths === "number" ? raw.totalDeaths : undefined,
    matchesPlayed: typeof raw.matchesPlayed === "number" ? raw.matchesPlayed : undefined,
    wins: typeof raw.wins === "number" ? raw.wins : undefined,
    totalPoints: typeof raw.totalPoints === "number" ? raw.totalPoints : undefined,
  });
  const banned = raw.banned === true;
  const banReason = banned && typeof raw.banReason === "string" && raw.banReason.trim()
    ? raw.banReason.trim()
    : undefined;
  return {
    userId: email || raw.userId,
    email,
    matricula,
    displayName,
    username: displayName,
    level: progression.level,
    xp: progression.totalXp,
    totalXp: progression.totalXp,
    xpIntoCurrentLevel: progression.xpIntoCurrentLevel,
    xpForNextLevel: progression.xpForNextLevel,
    totalPoints: stats.totalPoints,
    totalKills: stats.kills,
    totalDeaths: stats.deaths,
    matchesPlayed: stats.matchesPlayed,
    wins: stats.wins,
    banned,
    ...(banReason ? { banReason } : {}),
    // Lectura desde BD: los filtros de escritura garantizan que solo admins persisten exclusivas.
    appearance: sanitizeAppearance((raw.appearance ?? null) as Partial<CharacterAppearance> | null, { allowExclusive: true }),
    stats,
  };
}

function toBannedSummary(raw: Partial<StoredUserDoc> & { userId: string }): BannedAccountSummary {
  const email = normalizeEmail(raw.email || raw.userId);
  const matricula = raw.matricula?.trim() || extractMatricula(email);
  const displayName = sanitizeDisplayName(raw.displayName || raw.username || "", matricula || "Estudiante ITLA");
  return {
    userId: email || raw.userId,
    email,
    matricula,
    displayName,
    banReason: typeof raw.banReason === "string" ? raw.banReason.trim() : "",
    ...(typeof raw.bannedAt === "string" && raw.bannedAt ? { bannedAt: raw.bannedAt } : {}),
  };
}

export class InMemoryUserRepository implements UserRepository {
  private readonly users = new Map<string, StoredUserDoc>();
  private readonly headToHead = new Map<string, Map<string, HeadToHeadRecord>>();
  private readonly processedMatchKeys = new Set<string>();

  clear(): void {
    this.users.clear();
    this.headToHead.clear();
    this.processedMatchKeys.clear();
  }

  async getOrCreateByEmail(input: EmailUserInput): Promise<UserProfileRecord> {
    const email = normalizeEmail(input.email);
    if (!email || !isValidEmailFormat(email)) throw new Error("Correo inválido.");
    const matricula = extractMatricula(email);
    const requestedName = input.displayName ? sanitizeDisplayName(input.displayName) : "";
    const existing = this.users.get(email);
    const now = nowIso();

    if (existing) {
      if (requestedName) {
        existing.displayName = requestedName;
        existing.username = requestedName;
        existing.updatedAt = now;
      }
      return toProfileRecord(existing);
    }

    const created = buildStoredDoc({
      email,
      displayName: requestedName || matricula,
      xp: 0,
      stats: createDefaultPersistentUserStats(),
      createdAt: now,
      updatedAt: now,
    });
    this.users.set(email, created);
    return toProfileRecord(created);
  }

  async getUserByEmail(email: string): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(email);
    if (!key || !isValidEmailFormat(key)) return null;
    const doc = this.users.get(key);
    return doc ? toProfileRecord(doc) : null;
  }

  async getUserById(userId: string): Promise<UserProfileRecord | null> {
    return this.getUserByEmail(userId);
  }

  async updateDisplayName(userIdOrEmail: string, displayName: string): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(userIdOrEmail);
    if (!key || !isValidEmailFormat(key)) return null;
    const doc = this.users.get(key);
    if (!doc) return null;
    const clean = sanitizeDisplayName(displayName);
    if (!clean) return toProfileRecord(doc);
    doc.displayName = clean;
    doc.username = clean;
    doc.updatedAt = nowIso();
    return toProfileRecord(doc);
  }

  async updateAppearance(
    userIdOrEmail: string,
    appearance: CharacterAppearance,
    options?: { readonly allowExclusive?: boolean },
  ): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(userIdOrEmail);
    if (!key || !isValidEmailFormat(key)) return null;
    const doc = this.users.get(key);
    if (!doc) return null;
    const next = sanitizeAppearance(appearance, { allowExclusive: options?.allowExclusive === true });
    if (JSON.stringify(doc.appearance) === JSON.stringify(next)) {
      return toProfileRecord(doc);
    }
    doc.appearance = next;
    doc.updatedAt = nowIso();
    return toProfileRecord(doc);
  }

  async setBanStatus(
    userIdOrEmail: string,
    params: { readonly banned: boolean; readonly banReason?: string },
  ): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(userIdOrEmail);
    if (!key || !isValidEmailFormat(key)) return null;
    const now = nowIso();
    const existing = this.users.get(key);
    if (!existing) {
      if (!params.banned) return null;
      const created = buildStoredDoc({
        email: key,
        displayName: extractMatricula(key) || "Estudiante ITLA",
        xp: 0,
        banned: true,
        banReason: params.banReason ?? "",
        bannedAt: now,
        stats: createDefaultPersistentUserStats(),
        createdAt: now,
        updatedAt: now,
      });
      this.users.set(key, created);
      return toProfileRecord(created);
    }
    existing.banned = params.banned === true;
    existing.banReason = existing.banned ? (params.banReason ?? "").trim().slice(0, 200) : "";
    existing.bannedAt = existing.banned ? now : undefined;
    existing.updatedAt = now;
    return toProfileRecord(existing);
  }

  async getBannedUsers(): Promise<BannedAccountSummary[]> {
    return [...this.users.values()]
      .filter((doc) => doc.banned === true)
      .map((doc) => toBannedSummary(doc));
  }

  async applyMatchResult(input: MatchResultInput): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(input.email || input.userId);
    if (!key || !isValidEmailFormat(key)) return null;
    const existing = this.users.get(key);
    if (input.matchId) {
      const dedupeKey = `${key}::${input.matchId}`;
      if (this.processedMatchKeys.has(dedupeKey)) {
        return existing ? toProfileRecord(existing) : null;
      }
      this.processedMatchKeys.add(dedupeKey);
    }
    const now = nowIso();
    const prevStats = existing ? normalizeStats(existing.stats) : createDefaultPersistentUserStats();
    const mergedTools = new Set<string>([
      ...prevStats.uniqueToolsUsed,
      ...input.uniqueToolsUsed.filter((v) => v.length > 0),
    ]);
    const nextStats: PersistentUserStats = {
      kills: prevStats.kills + Math.max(0, Math.floor(input.kills)),
      deaths: prevStats.deaths + Math.max(0, Math.floor(input.deaths)),
      matchesPlayed: prevStats.matchesPlayed + 1,
      wins: prevStats.wins + (input.won ? 1 : 0),
      totalPoints: prevStats.totalPoints + Math.max(0, Math.floor(input.pointsEarned)),
      revivesDone: prevStats.revivesDone + Math.max(0, Math.floor(input.revivesDone)),
      teamsFormedCount: prevStats.teamsFormedCount + Math.max(0, Math.floor(input.teamsFormedCount)),
      uniqueToolsUsed: [...mergedTools].slice(0, 200),
    };
    const nextName = input.displayName || input.username || existing?.displayName || extractMatricula(key);
    const next = buildStoredDoc({
      email: key,
      displayName: nextName,
      xp: (existing?.xp ?? 0) + Math.max(0, Math.floor(input.xpGained)),
      banned: existing?.banned === true,
      banReason: existing?.banReason,
      bannedAt: existing?.bannedAt,
      appearance: input.appearance ?? existing?.appearance,
      allowExclusive: input.allowExclusive === true,
      stats: nextStats,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    this.users.set(key, next);
    return toProfileRecord(next);
  }

  async getLeaderboard(
    limit = DEFAULT_LEADERBOARD_LIMIT,
    currentUserIdOrEmail?: string | null,
  ): Promise<LeaderboardResponse> {
    const profiles = [...this.users.values()]
      .filter((doc) => doc.email.length > 0 && doc.banned !== true)
      .map((doc) => toProfileRecord(doc));
    return buildLeaderboardResponse(profiles, limit, currentUserIdOrEmail);
  }

  async recordHeadToHeadKill(
    killerEmail: string,
    victimEmail: string,
  ): Promise<{ readonly killer: HeadToHeadRecord; readonly victim: HeadToHeadRecord } | null> {
    const killerKey = normalizeEmail(killerEmail);
    const victimKey = normalizeEmail(victimEmail);
    if (!killerKey || !victimKey || killerKey === victimKey || !isValidEmailFormat(killerKey) || !isValidEmailFormat(victimKey)) return null;
    const updatedAt = nowIso();

    let killerMap = this.headToHead.get(killerKey);
    if (!killerMap) {
      killerMap = new Map();
      this.headToHead.set(killerKey, killerMap);
    }
    const prevKiller = killerMap.get(victimKey) ?? { wins: 0, losses: 0 };
    const nextKiller: HeadToHeadRecord = {
      wins: prevKiller.wins + 1,
      losses: prevKiller.losses,
      updatedAt,
    };
    killerMap.set(victimKey, nextKiller);

    let victimMap = this.headToHead.get(victimKey);
    if (!victimMap) {
      victimMap = new Map();
      this.headToHead.set(victimKey, victimMap);
    }
    const prevVictim = victimMap.get(killerKey) ?? { wins: 0, losses: 0 };
    const nextVictim: HeadToHeadRecord = {
      wins: prevVictim.wins,
      losses: prevVictim.losses + 1,
      updatedAt,
    };
    victimMap.set(killerKey, nextVictim);

    return { killer: nextKiller, victim: nextVictim };
  }

  async getHeadToHead(email: string): Promise<Record<string, HeadToHeadRecord>> {
    const key = normalizeEmail(email);
    if (!key || !isValidEmailFormat(key)) return {};
    const map = this.headToHead.get(key);
    if (!map) return {};
    const out: Record<string, HeadToHeadRecord> = {};
    for (const [rival, rec] of map.entries()) {
      out[rival] = { wins: rec.wins, losses: rec.losses, ...(rec.updatedAt ? { updatedAt: rec.updatedAt } : {}) };
    }
    return out;
  }
}

export class FirestoreUserRepository implements UserRepository {
  private static readonly LEADERBOARD_CACHE_TTL_MS = 15_000;
  private leaderboardCache: { fetchedAtMs: number; profiles: UserProfileRecord[] } | null = null;

  constructor(private readonly collectionName = "users") {}

  private col() {
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    return db.collection(this.collectionName);
  }

  private invalidateLeaderboardCache(): void {
    this.leaderboardCache = null;
  }

  async getOrCreateByEmail(input: EmailUserInput): Promise<UserProfileRecord> {
    const email = normalizeEmail(input.email);
    if (!email || !isValidEmailFormat(email)) throw new Error("Correo inválido.");
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    const matricula = extractMatricula(email);
    const requestedName = input.displayName ? sanitizeDisplayName(input.displayName) : "";
    const ref = this.col().doc(email);
    const now = nowIso();

    const stored = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const data = snap.data() as Partial<StoredUserDoc> | undefined;
        const mergedName = requestedName || data?.displayName || data?.username || matricula;
        const normalized = buildStoredDoc({
          email,
          displayName: mergedName,
          xp: Number(data?.xp ?? data?.totalXp ?? 0),
          banned: data?.banned === true,
          banReason: typeof data?.banReason === "string" ? data.banReason : "",
          bannedAt: typeof data?.bannedAt === "string" ? data.bannedAt : undefined,
          appearance: data?.appearance,
          allowExclusive: true,
          stats: normalizeStats(data?.stats, {
            totalKills: typeof data?.totalKills === "number" ? data.totalKills : undefined,
            totalDeaths: typeof data?.totalDeaths === "number" ? data.totalDeaths : undefined,
            matchesPlayed: typeof data?.matchesPlayed === "number" ? data.matchesPlayed : undefined,
            wins: typeof data?.wins === "number" ? data.wins : undefined,
            totalPoints: typeof data?.totalPoints === "number" ? data.totalPoints : undefined,
          }),
          createdAt: typeof data?.createdAt === "string" ? data.createdAt : now,
          updatedAt: now,
        });
        tx.set(ref, normalized, { merge: true });
        return normalized;
      }

      const created = buildStoredDoc({
        email,
        displayName: requestedName || matricula,
        xp: 0,
        stats: createDefaultPersistentUserStats(),
        createdAt: now,
        updatedAt: now,
      });
      tx.set(ref, created);
      return created;
    });

    this.invalidateLeaderboardCache();
    return toProfileRecord(stored);
  }

  async getUserByEmail(email: string): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(email);
    if (!key || !isValidEmailFormat(key)) return null;
    const snap = await this.col().doc(key).get();
    if (!snap.exists) return null;
    const data = snap.data() as Partial<StoredUserDoc> | undefined;
    return toProfileRecord({ ...(data ?? {}), userId: snap.id });
  }

  async getUserById(userId: string): Promise<UserProfileRecord | null> {
    return this.getUserByEmail(userId);
  }

  async updateDisplayName(userIdOrEmail: string, displayName: string): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(userIdOrEmail);
    if (!key || !isValidEmailFormat(key)) return null;
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    const ref = this.col().doc(key);
    const clean = sanitizeDisplayName(displayName);

    const updated = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const data = snap.data() as Partial<StoredUserDoc> | undefined;
      if (!clean || clean === data?.displayName) {
        return toProfileRecord({ ...(data ?? {}), userId: snap.id });
      }
      tx.set(ref, { displayName: clean, username: clean, updatedAt: nowIso() }, { merge: true });
      return toProfileRecord({ ...(data ?? {}), userId: snap.id, displayName: clean, username: clean });
    });

    if (updated) this.invalidateLeaderboardCache();
    return updated;
  }

  async updateAppearance(
    userIdOrEmail: string,
    appearance: CharacterAppearance,
    options?: { readonly allowExclusive?: boolean },
  ): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(userIdOrEmail);
    if (!key || !isValidEmailFormat(key)) return null;
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    const ref = this.col().doc(key);
    const clean = sanitizeAppearance(appearance, { allowExclusive: options?.allowExclusive === true });

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const data = snap.data() as Partial<StoredUserDoc> | undefined;
      const existingAppearance = sanitizeAppearance(data?.appearance, { allowExclusive: options?.allowExclusive === true });
      if (JSON.stringify(existingAppearance) === JSON.stringify(clean)) {
        return toProfileRecord({ ...(data ?? {}), userId: snap.id, appearance: existingAppearance });
      }
      tx.set(ref, { appearance: clean, updatedAt: nowIso() }, { merge: true });
      return toProfileRecord({ ...(data ?? {}), userId: snap.id, appearance: clean });
    });
  }

  async setBanStatus(
    userIdOrEmail: string,
    params: { readonly banned: boolean; readonly banReason?: string },
  ): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(userIdOrEmail);
    if (!key || !isValidEmailFormat(key)) return null;
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    const ref = this.col().doc(key);
    const now = nowIso();
    const banned = params.banned === true;
    const banReason = banned ? (params.banReason ?? "").trim().slice(0, 200) : "";

    const updated = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        if (!banned) return null;
        const created = buildStoredDoc({
          email: key,
          displayName: extractMatricula(key) || "Estudiante ITLA",
          xp: 0,
          banned: true,
          banReason,
          bannedAt: now,
          stats: createDefaultPersistentUserStats(),
          createdAt: now,
          updatedAt: now,
        });
        tx.set(ref, created);
        return toProfileRecord(created);
      }

      const data = snap.data() as Partial<StoredUserDoc> | undefined;
      const patch = {
        banned,
        banReason,
        bannedAt: banned ? now : "",
        updatedAt: now,
      };
      tx.set(ref, patch, { merge: true });
      return toProfileRecord({ ...(data ?? {}), ...patch, userId: snap.id });
    });

    if (updated) this.invalidateLeaderboardCache();
    return updated;
  }

  async getBannedUsers(): Promise<BannedAccountSummary[]> {
    const snap = await this.col().where("banned", "==", true).get();
    return snap.docs.map((doc) => {
      const data = doc.data() as Partial<StoredUserDoc>;
      return toBannedSummary({ ...data, userId: doc.id });
    });
  }

  async applyMatchResult(input: MatchResultInput): Promise<UserProfileRecord | null> {
    const key = normalizeEmail(input.email || input.userId);
    if (!key || !isValidEmailFormat(key)) return null;
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    const ref = this.col().doc(key);

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const rawData = snap.exists ? (snap.data() as Record<string, unknown>) : null;
      const base = rawData as Partial<StoredUserDoc> | null;
      const recentMatchIds = Array.isArray(rawData?.recentMatchIds)
        ? rawData.recentMatchIds.filter((id): id is string => typeof id === "string")
        : [];
      if (input.matchId && recentMatchIds.includes(input.matchId) && base) {
        return { ...(base as StoredUserDoc), userId: key };
      }

      const prevStats = normalizeStats(base?.stats, {
        totalKills: typeof base?.totalKills === "number" ? base.totalKills : undefined,
        totalDeaths: typeof base?.totalDeaths === "number" ? base.totalDeaths : undefined,
        matchesPlayed: typeof base?.matchesPlayed === "number" ? base.matchesPlayed : undefined,
        wins: typeof base?.wins === "number" ? base.wins : undefined,
        totalPoints: typeof base?.totalPoints === "number" ? base.totalPoints : undefined,
      });
      const prevTools = new Set<string>(prevStats.uniqueToolsUsed);
      for (const t of input.uniqueToolsUsed) if (t) prevTools.add(t);
      const now = nowIso();
      const next = buildStoredDoc({
        email: key,
        displayName: input.displayName || input.username || base?.displayName || base?.username || extractMatricula(key),
        xp: Math.max(0, Math.floor(Number(base?.xp ?? base?.totalXp ?? 0))) + Math.max(0, Math.floor(input.xpGained)),
        banned: base?.banned === true,
        banReason: typeof base?.banReason === "string" ? base.banReason : "",
        bannedAt: typeof base?.bannedAt === "string" ? base.bannedAt : undefined,
        appearance: input.appearance ?? base?.appearance,
        allowExclusive: input.allowExclusive === true,
        stats: {
          kills: prevStats.kills + Math.max(0, Math.floor(input.kills)),
          deaths: prevStats.deaths + Math.max(0, Math.floor(input.deaths)),
          matchesPlayed: prevStats.matchesPlayed + 1,
          wins: prevStats.wins + (input.won ? 1 : 0),
          totalPoints: prevStats.totalPoints + Math.max(0, Math.floor(input.pointsEarned)),
          revivesDone: prevStats.revivesDone + Math.max(0, Math.floor(input.revivesDone)),
          teamsFormedCount: prevStats.teamsFormedCount + Math.max(0, Math.floor(input.teamsFormedCount)),
          uniqueToolsUsed: [...prevTools].slice(0, 200),
        },
        createdAt: typeof base?.createdAt === "string" ? base.createdAt : now,
        updatedAt: now,
      });
      const nextRecent = input.matchId ? [...recentMatchIds, input.matchId].slice(-25) : recentMatchIds;
      tx.set(ref, { ...next, ...(nextRecent.length > 0 ? { recentMatchIds: nextRecent } : {}) }, { merge: true });
      return next;
    });

    this.invalidateLeaderboardCache();
    return toProfileRecord(result);
  }

  async getLeaderboard(
    limit = DEFAULT_LEADERBOARD_LIMIT,
    currentUserIdOrEmail?: string | null,
  ): Promise<LeaderboardResponse> {
    const now = Date.now();
    if (!this.leaderboardCache || now - this.leaderboardCache.fetchedAtMs >= FirestoreUserRepository.LEADERBOARD_CACHE_TTL_MS) {
      let snap;
      try {
        snap = await this.col().orderBy("totalPoints", "desc").limit(500).get();
      } catch {
        snap = await this.col().get();
      }
      const profiles: UserProfileRecord[] = [];
      for (const doc of snap.docs) {
        const data = doc.data() as Partial<StoredUserDoc>;
        if (data.banned === true) continue;
        const email = normalizeEmail(typeof data.email === "string" ? data.email : "");
        if (!email) continue;
        profiles.push(toProfileRecord({ ...data, userId: doc.id, email }));
      }
      this.leaderboardCache = { fetchedAtMs: now, profiles };
    }

    const profiles = [...this.leaderboardCache.profiles];
    const target = currentUserIdOrEmail ? normalizeEmail(currentUserIdOrEmail) : "";
    if (target && isValidEmailFormat(target) && !profiles.some((p) => normalizeEmail(p.email) === target)) {
      const me = await this.getUserByEmail(target);
      if (me && !me.banned) profiles.push(me);
    }
    return buildLeaderboardResponse(profiles, limit, currentUserIdOrEmail);
  }

  async recordHeadToHeadKill(
    killerEmail: string,
    victimEmail: string,
  ): Promise<{ readonly killer: HeadToHeadRecord; readonly victim: HeadToHeadRecord } | null> {
    const killerKey = normalizeEmail(killerEmail);
    const victimKey = normalizeEmail(victimEmail);
    if (!killerKey || !victimKey || killerKey === victimKey || !isValidEmailFormat(killerKey) || !isValidEmailFormat(victimKey)) return null;
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");

    const killerRef = this.col().doc(killerKey).collection("head_to_head").doc(victimKey);
    const victimRef = this.col().doc(victimKey).collection("head_to_head").doc(killerKey);
    const updatedAt = nowIso();

    return db.runTransaction(async (tx) => {
      const [kSnap, vSnap] = await Promise.all([tx.get(killerRef), tx.get(victimRef)]);
      const kData = kSnap.exists ? (kSnap.data() as Partial<HeadToHeadRecord>) : {};
      const vData = vSnap.exists ? (vSnap.data() as Partial<HeadToHeadRecord>) : {};
      const killer: HeadToHeadRecord = {
        wins: Math.max(0, Math.floor(Number(kData.wins ?? 0))) + 1,
        losses: Math.max(0, Math.floor(Number(kData.losses ?? 0))),
        updatedAt,
      };
      const victim: HeadToHeadRecord = {
        wins: Math.max(0, Math.floor(Number(vData.wins ?? 0))),
        losses: Math.max(0, Math.floor(Number(vData.losses ?? 0))) + 1,
        updatedAt,
      };
      tx.set(killerRef, killer, { merge: true });
      tx.set(victimRef, victim, { merge: true });
      return { killer, victim };
    });
  }

  async getHeadToHead(email: string): Promise<Record<string, HeadToHeadRecord>> {
    const key = normalizeEmail(email);
    if (!key || !isValidEmailFormat(key)) return {};
    const snap = await this.col().doc(key).collection("head_to_head").get();
    const out: Record<string, HeadToHeadRecord> = {};
    for (const doc of snap.docs) {
      const data = doc.data() as Partial<HeadToHeadRecord>;
      const rival = normalizeEmail(doc.id);
      if (!rival) continue;
      out[rival] = {
        wins: Math.max(0, Math.floor(Number(data.wins ?? 0))),
        losses: Math.max(0, Math.floor(Number(data.losses ?? 0))),
        ...(typeof data.updatedAt === "string" && data.updatedAt ? { updatedAt: data.updatedAt } : {}),
      };
    }
    return out;
  }
}

export function createUserRepository(): UserRepository {
  const db = getFirestoreDb();
  if (db) {
    console.log("[persistence] UserRepository: Firestore");
    return new FirestoreUserRepository();
  }
  console.log("[persistence] UserRepository: InMemory (sin Firebase)");
  return new InMemoryUserRepository();
}
