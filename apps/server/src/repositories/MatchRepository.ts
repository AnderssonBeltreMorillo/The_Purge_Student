import { PURGE_ACTIVE_DURATION_MS, PURGE_PAUSE_DURATION_MS } from "@purge/shared";
import { getFirestoreDb } from "../config/firebase.js";

export interface MatchPlayerStatsInput {
  readonly userId: string;
  readonly email?: string;
  readonly matricula?: string;
  readonly sessionId: string;
  readonly username: string;
  readonly teamId: string;
  readonly kills: number;
  readonly deaths: number;
  readonly pointsEarned: number;
  readonly revivesDone: number;
  readonly teamsFormedCount: number;
  readonly uniqueToolsUsed: readonly string[];
  readonly xpGained: number;
  readonly won: boolean;
}

export interface MatchRecordInput {
  readonly matchId: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly winnerType: "" | "SOLO" | "TEAM";
  readonly winnerId: string;
  readonly winnerName: string;
  readonly totalPlayers: number;
  readonly players: readonly MatchPlayerStatsInput[];
}

export interface MatchRepository {
  saveMatch(input: MatchRecordInput): Promise<void>;
}

export class InMemoryMatchRepository implements MatchRepository {
  public readonly matches: MatchRecordInput[] = [];
  async saveMatch(input: MatchRecordInput): Promise<void> {
    this.matches.push(input);
  }
}

export class FirestoreMatchRepository implements MatchRepository {
  constructor(private readonly collectionName = "matches") {}

  async saveMatch(input: MatchRecordInput): Promise<void> {
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    const ref = db.collection(this.collectionName).doc(input.matchId);
    const payload = {
      matchId: input.matchId,
      startedAt: new Date(input.startedAt).toISOString(),
      endedAt: new Date(input.endedAt).toISOString(),
      winnerType: input.winnerType,
      winnerId: input.winnerId,
      winnerName: input.winnerName,
      totalPlayers: input.totalPlayers,
      purgeDurationSeconds: Math.round(PURGE_ACTIVE_DURATION_MS / 1000),
      pauseDurationSeconds: Math.round(PURGE_PAUSE_DURATION_MS / 1000),
    };
    await ref.set(payload, { merge: true });

    const batch = db.batch();
    for (const p of input.players) {
      const pRef = ref.collection("player_stats").doc(p.userId || p.sessionId);
      batch.set(pRef, {
        userId: p.userId,
        email: p.email ?? "",
        matricula: p.matricula ?? "",
        sessionId: p.sessionId,
        username: p.username,
        teamId: p.teamId,
        kills: p.kills,
        deaths: p.deaths,
        pointsEarned: p.pointsEarned,
        revivesDone: p.revivesDone,
        teamsFormedCount: p.teamsFormedCount,
        uniqueToolsUsed: [...p.uniqueToolsUsed],
        xpGained: p.xpGained,
        won: p.won,
      }, { merge: true });
    }
    await batch.commit();
  }
}

export function createMatchRepository(): MatchRepository {
  const db = getFirestoreDb();
  if (db) {
    console.log("[persistence] MatchRepository: Firestore");
    return new FirestoreMatchRepository();
  }
  console.log("[persistence] MatchRepository: InMemory (sin Firebase)");
  return new InMemoryMatchRepository();
}
