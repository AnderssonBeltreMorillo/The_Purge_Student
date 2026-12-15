import {
  computeLevelProgression,
  createDefaultPersistentUserStats,
  sanitizeAppearance,
  type CharacterAppearance,
  type PersistentUserStats,
  type UserProfileRecord,
} from "@purge/shared";
import { getFirestoreDb } from "../config/firebase.js";

export interface UserSessionInput {
  readonly userId?: string;
  readonly username: string;
}

export interface MatchResultInput {
  readonly userId: string;
  readonly username: string;
  readonly xpGained: number;
  readonly kills: number;
  readonly deaths: number;
  readonly pointsEarned: number;
  readonly revivesDone: number;
  readonly teamsFormedCount: number;
  readonly uniqueToolsUsed: readonly string[];
  readonly won: boolean;
  readonly appearance?: CharacterAppearance;
}

export interface UserRepository {
  getOrCreateUser(input: UserSessionInput): Promise<UserProfileRecord>;
  getUserById(userId: string): Promise<UserProfileRecord | null>;
  updateAppearance(userId: string, appearance: CharacterAppearance): Promise<UserProfileRecord | null>;
  applyMatchResult(input: MatchResultInput): Promise<UserProfileRecord | null>;
  getTopLeaderboard(limit?: number): Promise<UserProfileRecord[]>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function safeUsername(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ").slice(0, 24);
  return trimmed || "Jugador ITLA";
}

function makeUserId(): string {
  return `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeStats(raw: Partial<PersistentUserStats> | undefined): PersistentUserStats {
  const base = createDefaultPersistentUserStats();
  const uniqueToolsUsed = Array.isArray(raw?.uniqueToolsUsed)
    ? [...new Set(raw.uniqueToolsUsed.filter((v): v is string => typeof v === "string" && v.length > 0))].slice(0, 200)
    : base.uniqueToolsUsed;
  return {
    kills: Math.max(0, Math.floor(raw?.kills ?? base.kills)),
    deaths: Math.max(0, Math.floor(raw?.deaths ?? base.deaths)),
    matchesPlayed: Math.max(0, Math.floor(raw?.matchesPlayed ?? base.matchesPlayed)),
    wins: Math.max(0, Math.floor(raw?.wins ?? base.wins)),
    totalPoints: Math.max(0, Math.floor(raw?.totalPoints ?? base.totalPoints)),
    revivesDone: Math.max(0, Math.floor(raw?.revivesDone ?? base.revivesDone)),
    teamsFormedCount: Math.max(0, Math.floor(raw?.teamsFormedCount ?? base.teamsFormedCount)),
    uniqueToolsUsed,
  };
}

function toProfileRecord(doc: {
  userId: string;
  username: string;
  totalXp: number;
  appearance?: unknown;
  stats?: Partial<PersistentUserStats>;
}): UserProfileRecord {
  const progression = computeLevelProgression(doc.totalXp);
  return {
    userId: doc.userId,
    username: safeUsername(doc.username),
    level: progression.level,
    totalXp: progression.totalXp,
    xpIntoCurrentLevel: progression.xpIntoCurrentLevel,
    xpForNextLevel: progression.xpForNextLevel,
    appearance: sanitizeAppearance((doc.appearance ?? null) as Partial<CharacterAppearance> | null),
    stats: normalizeStats(doc.stats),
  };
}

interface StoredUserDoc {
  userId: string;
  username: string;
  totalXp: number;
  appearance: CharacterAppearance;
  stats: PersistentUserStats;
  createdAt: string;
  updatedAt: string;
}

export class InMemoryUserRepository implements UserRepository {
  private readonly users = new Map<string, StoredUserDoc>();

  async getOrCreateUser(input: UserSessionInput): Promise<UserProfileRecord> {
    const requestedId = input.userId?.trim();
    const username = safeUsername(input.username);
    if (requestedId) {
      const existing = this.users.get(requestedId);
      if (existing) {
        existing.username = username;
        existing.updatedAt = nowIso();
        return toProfileRecord(existing);
      }
      const created: StoredUserDoc = {
        userId: requestedId,
        username,
        totalXp: 0,
        appearance: sanitizeAppearance(null),
        stats: createDefaultPersistentUserStats(),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      this.users.set(created.userId, created);
      return toProfileRecord(created);
    }

    const created: StoredUserDoc = {
      userId: makeUserId(),
      username,
      totalXp: 0,
      appearance: sanitizeAppearance(null),
      stats: createDefaultPersistentUserStats(),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    this.users.set(created.userId, created);
    return toProfileRecord(created);
  }

  async getUserById(userId: string): Promise<UserProfileRecord | null> {
    const doc = this.users.get(userId);
    return doc ? toProfileRecord(doc) : null;
  }

  async updateAppearance(userId: string, appearance: CharacterAppearance): Promise<UserProfileRecord | null> {
    const doc = this.users.get(userId);
    if (!doc) return null;
    doc.appearance = sanitizeAppearance(appearance);
    doc.updatedAt = nowIso();
    return toProfileRecord(doc);
  }

  async applyMatchResult(input: MatchResultInput): Promise<UserProfileRecord | null> {
    const existing = this.users.get(input.userId);
    if (!existing) {
      // create if missing (defensive)
      const created: StoredUserDoc = {
        userId: input.userId,
        username: safeUsername(input.username),
        totalXp: Math.max(0, Math.floor(input.xpGained)),
        appearance: sanitizeAppearance(input.appearance ?? null),
        stats: {
          kills: Math.max(0, Math.floor(input.kills)),
          deaths: Math.max(0, Math.floor(input.deaths)),
          matchesPlayed: 1,
          wins: input.won ? 1 : 0,
          totalPoints: Math.max(0, Math.floor(input.pointsEarned)),
          revivesDone: Math.max(0, Math.floor(input.revivesDone)),
          teamsFormedCount: Math.max(0, Math.floor(input.teamsFormedCount)),
          uniqueToolsUsed: [...new Set(input.uniqueToolsUsed.filter((v) => v.length > 0))],
        },
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      this.users.set(created.userId, created);
      return toProfileRecord(created);
    }

    const mergedTools = new Set<string>([...existing.stats.uniqueToolsUsed, ...input.uniqueToolsUsed.filter((v) => v.length > 0)]);
    existing.username = safeUsername(input.username || existing.username);
    existing.totalXp += Math.max(0, Math.floor(input.xpGained));
    if (input.appearance) existing.appearance = sanitizeAppearance(input.appearance);
    existing.stats = {
      kills: existing.stats.kills + Math.max(0, Math.floor(input.kills)),
      deaths: existing.stats.deaths + Math.max(0, Math.floor(input.deaths)),
      matchesPlayed: existing.stats.matchesPlayed + 1,
      wins: existing.stats.wins + (input.won ? 1 : 0),
      totalPoints: existing.stats.totalPoints + Math.max(0, Math.floor(input.pointsEarned)),
      revivesDone: existing.stats.revivesDone + Math.max(0, Math.floor(input.revivesDone)),
      teamsFormedCount: existing.stats.teamsFormedCount + Math.max(0, Math.floor(input.teamsFormedCount)),
      uniqueToolsUsed: [...mergedTools].slice(0, 200),
    };
    existing.updatedAt = nowIso();
    return toProfileRecord(existing);
  }

  async getTopLeaderboard(limit = 10): Promise<UserProfileRecord[]> {
    const lim = Math.max(1, Math.min(50, Math.floor(limit)));
    return [...this.users.values()]
      .sort((a, b) => b.totalXp - a.totalXp || b.stats.wins - a.stats.wins || b.stats.kills - a.stats.kills)
      .slice(0, lim)
      .map((u) => toProfileRecord(u));
  }
}

export class FirestoreUserRepository implements UserRepository {
  constructor(private readonly collectionName = "users") {}

  private col() {
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    return db.collection(this.collectionName);
  }

  async getOrCreateUser(input: UserSessionInput): Promise<UserProfileRecord> {
    const username = safeUsername(input.username);
    const requestedId = input.userId?.trim();
    const col = this.col();

    if (requestedId) {
      const ref = col.doc(requestedId);
      const snap = await ref.get();
      if (snap.exists) {
        const data = snap.data() as Partial<StoredUserDoc> | undefined;
        await ref.set({ username, updatedAt: nowIso() }, { merge: true });
        return toProfileRecord({
          userId: requestedId,
          username,
          totalXp: Number(data?.totalXp ?? 0),
          appearance: data?.appearance,
          stats: data?.stats,
        });
      }
      const created: StoredUserDoc = {
        userId: requestedId,
        username,
        totalXp: 0,
        appearance: sanitizeAppearance(null),
        stats: createDefaultPersistentUserStats(),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      await ref.set(created);
      return toProfileRecord(created);
    }

    const userId = makeUserId();
    const ref = col.doc(userId);
    const created: StoredUserDoc = {
      userId,
      username,
      totalXp: 0,
      appearance: sanitizeAppearance(null),
      stats: createDefaultPersistentUserStats(),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    await ref.set(created);
    return toProfileRecord(created);
  }

  async getUserById(userId: string): Promise<UserProfileRecord | null> {
    const snap = await this.col().doc(userId).get();
    if (!snap.exists) return null;
    const data = snap.data() as Partial<StoredUserDoc> | undefined;
    return toProfileRecord({
      userId,
      username: String(data?.username ?? "Jugador ITLA"),
      totalXp: Number(data?.totalXp ?? 0),
      appearance: data?.appearance,
      stats: data?.stats,
    });
  }

  async updateAppearance(userId: string, appearance: CharacterAppearance): Promise<UserProfileRecord | null> {
    const ref = this.col().doc(userId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const clean = sanitizeAppearance(appearance);
    await ref.set({ appearance: clean, updatedAt: nowIso() }, { merge: true });
    const data = snap.data() as Partial<StoredUserDoc> | undefined;
    return toProfileRecord({
      userId,
      username: String(data?.username ?? "Jugador ITLA"),
      totalXp: Number(data?.totalXp ?? 0),
      appearance: clean,
      stats: data?.stats,
    });
  }

  async applyMatchResult(input: MatchResultInput): Promise<UserProfileRecord | null> {
    const ref = this.col().doc(input.userId);
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const base = snap.exists ? (snap.data() as Partial<StoredUserDoc>) : null;
      const prevStats = normalizeStats(base?.stats);
      const prevTools = new Set<string>(prevStats.uniqueToolsUsed);
      for (const t of input.uniqueToolsUsed) if (t) prevTools.add(t);
      const next: StoredUserDoc = {
        userId: input.userId,
        username: safeUsername(input.username || base?.username || "Jugador ITLA"),
        totalXp: Math.max(0, Math.floor(Number(base?.totalXp ?? 0))) + Math.max(0, Math.floor(input.xpGained)),
        appearance: sanitizeAppearance(input.appearance ?? (base?.appearance as Partial<CharacterAppearance> | null) ?? null),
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
        createdAt: typeof base?.createdAt === "string" ? base.createdAt : nowIso(),
        updatedAt: nowIso(),
      };
      tx.set(ref, next, { merge: true });
      return next;
    });

    return toProfileRecord(result);
  }

  async getTopLeaderboard(limit = 10): Promise<UserProfileRecord[]> {
    const lim = Math.max(1, Math.min(50, Math.floor(limit)));
    const snap = await this.col().orderBy("totalXp", "desc").limit(lim).get();
    return snap.docs.map((doc) => {
      const data = doc.data() as Partial<StoredUserDoc>;
      return toProfileRecord({
        userId: doc.id,
        username: String(data.username ?? "Jugador ITLA"),
        totalXp: Number(data.totalXp ?? 0),
        appearance: data.appearance,
        stats: data.stats,
      });
    });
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
