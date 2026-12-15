import {
  INITIAL_GAME_PHASE,
  ROOM_NAME,
  isGamePhase,
  type ClientMessageType,
  type GamePhase,
  type PlayerInputPayload,
  type SelectSeatPayload,
  type ToggleReadyPayload,
} from "@purge/shared";
import { Client, type Room } from "colyseus.js";

const DEFAULT_SERVER_URL = "ws://localhost:2567";

function normalizeServerUrl(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return DEFAULT_SERVER_URL;
  const withoutTrailingSlash = trimmed.replace(/\/+$/, "");
  if (withoutTrailingSlash.startsWith("https://")) {
    return `wss://${withoutTrailingSlash.slice("https://".length)}`;
  }
  if (withoutTrailingSlash.startsWith("http://")) {
    return `ws://${withoutTrailingSlash.slice("http://".length)}`;
  }
  return withoutTrailingSlash;
}

export const SERVER_URL = normalizeServerUrl(import.meta.env.VITE_SERVER_URL);

export type ConnectionStatus = "DISCONNECTED" | "CONNECTING" | "CONNECTED";

/** Snapshot de jugador para UI/render (cliente). */
export interface PlayerSnapshot {
  readonly sessionId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly teamId: string;
  readonly seatId: string;
  readonly isReady: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly zoneId: string;
  readonly inInfirmary: boolean;
  // Fase 2
  readonly outfitId: string;
  readonly bodyType: string;
  readonly hairstyleId: string;
  readonly skinColor: string;
  readonly beardId: string;
  readonly handItemId: string;
  readonly pocketItemId: string;
  readonly hasBackpack: boolean;
  readonly backpackWeapons: readonly string[];
  readonly backpackMedkits: number;
  // Fase 3
  readonly hp: number;
  readonly maxHp: number;
  readonly isAlive: boolean;
  readonly healingUntil: number;
  readonly lastAttackAt: number;
  readonly kills: number;
  readonly deaths: number;
  // Fase 4
  readonly pointsEarned: number;
  readonly revivesDone: number;
  readonly teamsFormedCount: number;
  readonly immunityUntil: number;
  readonly xpGained: number;
  readonly uniqueToolsCount: number;
  readonly level: number;
  readonly totalXp: number;
  readonly xpIntoCurrentLevel: number;
  readonly xpForNextLevel: number;
}

export interface WorldItemSnapshot {
  readonly id: string;
  readonly itemKey: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly isBackpack: boolean;
}

export interface CorpseSnapshot {
  readonly id: string;
  readonly playerSessionId: string;
  readonly displayName: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly outfitId: string;
  readonly bodyType: string;
  readonly hairstyleId: string;
  readonly skinColor: string;
  readonly beardId: string;
}

export interface TeamSnapshot {
  readonly id: string;
  readonly teamNumber: number;
  readonly name: string;
  readonly points: number;
  readonly memberSessionIds: readonly string[];
}

export interface MergeProposalSnapshot {
  readonly id: string;
  readonly requesterSessionId: string;
  readonly pendingVoterIds: readonly string[];
  readonly acceptedIds: readonly string[];
  readonly rejectedIds: readonly string[];
  readonly expiresAt: number;
}

export interface PurgeRoomSnapshot {
  readonly phase: GamePhase;
  readonly playersCount: number;
  readonly phaseEndsAt: number;
  readonly players: readonly PlayerSnapshot[];
  readonly worldItems: readonly WorldItemSnapshot[];
  readonly corpses: readonly CorpseSnapshot[];
  readonly teams: readonly TeamSnapshot[];
  readonly mergeProposals: readonly MergeProposalSnapshot[];
  readonly purgeCycleCount: number;
  readonly winnerType: "" | "SOLO" | "TEAM";
  readonly winnerId: string;
  readonly winnerName: string;
}

export interface PurgeRoomHandlers {
  readonly onStatus: (status: ConnectionStatus) => void;
  readonly onState: (snapshot: PurgeRoomSnapshot) => void;
  readonly onSessionId: (sessionId: string) => void;
  readonly onError: (message: string) => void;
  readonly onNotification?: (message: string) => void;
}

export interface JoinOptions {
  readonly userId?: string;
  readonly username?: string;
}

interface PlayerStateLike {
  sessionId?: string;
  userId?: string;
  displayName?: string;
  teamId?: string;
  seatId?: string;
  isReady?: boolean;
  x?: number;
  y?: number;
  z?: number;
  rotY?: number;
  zoneId?: string;
  inInfirmary?: boolean;
  outfitId?: string;
  bodyType?: string;
  hairstyleId?: string;
  skinColor?: string;
  beardId?: string;
  handItemId?: string;
  pocketItemId?: string;
  hasBackpack?: boolean;
  backpackWeapons?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[];
  backpackMedkits?: number;
  hp?: number;
  maxHp?: number;
  isAlive?: boolean;
  healingUntil?: number;
  lastAttackAt?: number;
  kills?: number;
  deaths?: number;
  pointsEarned?: number;
  revivesDone?: number;
  teamsFormedCount?: number;
  immunityUntil?: number;
  xpGained?: number;
  uniqueToolsUsed?: { length?: number; forEach?: (cb: (v: string) => void) => void } | string[];
  level?: number;
  totalXp?: number;
  xpIntoCurrentLevel?: number;
  xpForNextLevel?: number;
}

interface WorldItemLike {
  id?: string;
  itemKey?: string;
  x?: number;
  y?: number;
  z?: number;
  isBackpack?: boolean;
}

interface CorpseLike {
  id?: string;
  playerSessionId?: string;
  displayName?: string;
  x?: number;
  y?: number;
  z?: number;
  rotY?: number;
  outfitId?: string;
  bodyType?: string;
  hairstyleId?: string;
  skinColor?: string;
  beardId?: string;
}

interface TeamLike { id?: string; teamNumber?: number; name?: string; points?: number; memberSessionIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; }
interface MergeProposalLike { id?: string; requesterSessionId?: string; pendingVoterIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; acceptedIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; rejectedIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; expiresAt?: number; }
interface PurgeRoomStateLike {
  phase?: GamePhase;
  playersCount?: number;
  phaseEndsAt?: number;
  players?: { forEach?: (cb: (p: PlayerStateLike, key: string) => void) => void };
  worldItems?: { forEach?: (cb: (it: WorldItemLike, key: string) => void) => void };
  corpses?: { forEach?: (cb: (c: CorpseLike, key: string) => void) => void };
  teams?: { forEach?: (cb: (t: TeamLike, key: string) => void) => void };
  mergeProposals?: { forEach?: (cb: (p: MergeProposalLike, key: string) => void) => void };
  purgeCycleCount?: number;
  winnerType?: "" | "SOLO" | "TEAM";
  winnerId?: string;
  winnerName?: string;
}

function toStringArray(value: PlayerStateLike["backpackWeapons"]): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (typeof value.toArray === "function") return value.toArray().filter((v): v is string => typeof v === "string");
  const out: string[] = [];
  if (typeof value.forEach === "function") {
    value.forEach((v) => { if (typeof v === "string") out.push(v); });
  }
  return out;
}

function toPlayerSnapshot(p: PlayerStateLike, key: string): PlayerSnapshot {
  return {
    sessionId: typeof p.sessionId === "string" && p.sessionId ? p.sessionId : key,
    userId: typeof p.userId === "string" ? p.userId : "",
    displayName: typeof p.displayName === "string" ? p.displayName : "Jugador",
    teamId: typeof p.teamId === "string" ? p.teamId : "",
    seatId: typeof p.seatId === "string" ? p.seatId : "",
    isReady: p.isReady === true,
    x: typeof p.x === "number" ? p.x : 0,
    y: typeof p.y === "number" ? p.y : 0,
    z: typeof p.z === "number" ? p.z : 0,
    rotY: typeof p.rotY === "number" ? p.rotY : 0,
    zoneId: typeof p.zoneId === "string" ? p.zoneId : "AUDIO_ZONE_BUS",
    inInfirmary: p.inInfirmary === true,
    outfitId: typeof p.outfitId === "string" ? p.outfitId : "itla_uniform",
    bodyType: typeof p.bodyType === "string" ? p.bodyType : "standard",
    hairstyleId: typeof p.hairstyleId === "string" ? p.hairstyleId : "short",
    skinColor: typeof p.skinColor === "string" ? p.skinColor : "#C69066",
    beardId: typeof p.beardId === "string" ? p.beardId : "none",
    handItemId: typeof p.handItemId === "string" ? p.handItemId : "",
    pocketItemId: typeof p.pocketItemId === "string" ? p.pocketItemId : "",
    hasBackpack: p.hasBackpack === true,
    backpackWeapons: toStringArray(p.backpackWeapons),
    backpackMedkits: typeof p.backpackMedkits === "number" ? p.backpackMedkits : 0,
    hp: typeof p.hp === "number" ? p.hp : 100,
    maxHp: typeof p.maxHp === "number" ? p.maxHp : 100,
    isAlive: typeof p.isAlive === "boolean" ? p.isAlive : true,
    healingUntil: typeof p.healingUntil === "number" ? p.healingUntil : 0,
    lastAttackAt: typeof p.lastAttackAt === "number" ? p.lastAttackAt : 0,
    kills: typeof p.kills === "number" ? p.kills : 0,
    deaths: typeof p.deaths === "number" ? p.deaths : 0,
    pointsEarned: typeof p.pointsEarned === "number" ? p.pointsEarned : 0,
    revivesDone: typeof p.revivesDone === "number" ? p.revivesDone : 0,
    teamsFormedCount: typeof p.teamsFormedCount === "number" ? p.teamsFormedCount : 0,
    immunityUntil: typeof p.immunityUntil === "number" ? p.immunityUntil : 0,
    xpGained: typeof p.xpGained === "number" ? p.xpGained : 0,
    uniqueToolsCount: Array.isArray(p.uniqueToolsUsed) ? p.uniqueToolsUsed.length : (typeof p.uniqueToolsUsed?.length === "number" ? p.uniqueToolsUsed.length : 0),
    level: typeof p.level === "number" ? p.level : 1,
    totalXp: typeof p.totalXp === "number" ? p.totalXp : 0,
    xpIntoCurrentLevel: typeof p.xpIntoCurrentLevel === "number" ? p.xpIntoCurrentLevel : 0,
    xpForNextLevel: typeof p.xpForNextLevel === "number" ? p.xpForNextLevel : 200,
  };
}

function toSnapshot(state: PurgeRoomStateLike | undefined): PurgeRoomSnapshot {
  const players: PlayerSnapshot[] = [];
  const map = state?.players;
  if (map && typeof map.forEach === "function") {
    map.forEach((p: PlayerStateLike, key: string) => {
      players.push(toPlayerSnapshot(p, key));
    });
  }
  const worldItems: WorldItemSnapshot[] = [];
  const wi = state?.worldItems;
  if (wi && typeof wi.forEach === "function") {
    wi.forEach((it: WorldItemLike, key: string) => {
      worldItems.push({
        id: typeof it.id === "string" && it.id ? it.id : key,
        itemKey: typeof it.itemKey === "string" ? it.itemKey : "STONE",
        x: typeof it.x === "number" ? it.x : 0,
        y: typeof it.y === "number" ? it.y : 0,
        z: typeof it.z === "number" ? it.z : 0,
        isBackpack: it.isBackpack === true,
      });
    });
  }
  const corpses: CorpseSnapshot[] = [];
  const cs = state?.corpses;
  if (cs && typeof cs.forEach === "function") {
    cs.forEach((c: CorpseLike, key: string) => {
      corpses.push({
        id: typeof c.id === "string" && c.id ? c.id : key,
        playerSessionId: typeof c.playerSessionId === "string" ? c.playerSessionId : "",
        displayName: typeof c.displayName === "string" ? c.displayName : "Jugador",
        x: typeof c.x === "number" ? c.x : 0,
        y: typeof c.y === "number" ? c.y : 0,
        z: typeof c.z === "number" ? c.z : 0,
        rotY: typeof c.rotY === "number" ? c.rotY : 0,
        outfitId: typeof c.outfitId === "string" ? c.outfitId : "itla_uniform",
        bodyType: typeof c.bodyType === "string" ? c.bodyType : "standard",
        hairstyleId: typeof c.hairstyleId === "string" ? c.hairstyleId : "short",
        skinColor: typeof c.skinColor === "string" ? c.skinColor : "#C69066",
        beardId: typeof c.beardId === "string" ? c.beardId : "none",
      });
    });
  }
  const teams: TeamSnapshot[] = [];
  const ts = state?.teams;
  if (ts && typeof ts.forEach === "function") {
    ts.forEach((t: TeamLike, key: string) => {
      teams.push({
        id: typeof t.id === "string" && t.id ? t.id : key,
        teamNumber: typeof t.teamNumber === "number" ? t.teamNumber : 0,
        name: typeof t.name === "string" ? t.name : "Equipo",
        points: typeof t.points === "number" ? t.points : 0,
        memberSessionIds: toStringArray(t.memberSessionIds),
      });
    });
  }
  const mergeProposals: MergeProposalSnapshot[] = [];
  const mp = state?.mergeProposals;
  if (mp && typeof mp.forEach === "function") {
    mp.forEach((pr: MergeProposalLike, key: string) => {
      mergeProposals.push({
        id: typeof pr.id === "string" && pr.id ? pr.id : key,
        requesterSessionId: typeof pr.requesterSessionId === "string" ? pr.requesterSessionId : "",
        pendingVoterIds: toStringArray(pr.pendingVoterIds),
        acceptedIds: toStringArray(pr.acceptedIds),
        rejectedIds: toStringArray(pr.rejectedIds),
        expiresAt: typeof pr.expiresAt === "number" ? pr.expiresAt : 0,
      });
    });
  }
  return {
    phase: isGamePhase(state?.phase) ? state.phase : INITIAL_GAME_PHASE,
    playersCount: typeof state?.playersCount === "number" ? state.playersCount : players.length,
    phaseEndsAt: typeof state?.phaseEndsAt === "number" ? state.phaseEndsAt : 0,
    players,
    worldItems,
    corpses,
    teams,
    mergeProposals,
    purgeCycleCount: typeof state?.purgeCycleCount === "number" ? state.purgeCycleCount : 0,
    winnerType: state?.winnerType === "TEAM" || state?.winnerType === "SOLO" ? state.winnerType : "",
    winnerId: typeof state?.winnerId === "string" ? state.winnerId : "",
    winnerName: typeof state?.winnerName === "string" ? state.winnerName : "",
  };
}

export class ColyseusRoomClient {
  readonly url: string;
  private room: Room<PurgeRoomStateLike> | null = null;
  private leavingIntentionally = false;

  constructor(url: string = SERVER_URL) {
    this.url = url;
  }

  get sessionId(): string | null {
    return this.room?.sessionId ?? null;
  }

  get connectedRoom(): Room<PurgeRoomStateLike> | null {
    return this.room;
  }

  async connect(handlers: PurgeRoomHandlers, options: JoinOptions = {}): Promise<void> {
    if (this.room) return;
    handlers.onStatus("CONNECTING");
    try {
      const client = new Client(this.url);
      const room = await client.joinOrCreate<PurgeRoomStateLike>(ROOM_NAME, options);
      this.room = room;
      this.leavingIntentionally = false;
      handlers.onSessionId(room.sessionId);

      const emitState = (state: PurgeRoomStateLike | undefined): void => {
        handlers.onState(toSnapshot(state));
      };

      room.onStateChange((state) => emitState(state));
      emitState(room.state);
      handlers.onStatus("CONNECTED");

      room.onMessage("error", (payload: { message?: string }) => {
        if (payload && typeof payload.message === "string") {
          handlers.onError(payload.message);
        }
      });
      room.onMessage("notification", (payload: { message?: string }) => {
        if (payload && typeof payload.message === "string") {
          handlers.onNotification?.(payload.message);
        }
      });

      room.onError((code, message) => {
        handlers.onError(`Error de sala (${code}): ${message ?? "desconocido"}`);
      });

      room.onLeave(() => {
        this.room = null;
        if (!this.leavingIntentionally) {
          handlers.onStatus("DISCONNECTED");
        }
      });
    } catch (error) {
      this.room = null;
      handlers.onStatus("DISCONNECTED");
      handlers.onError(error instanceof Error ? error.message : String(error));
    }
  }

  async disconnect(): Promise<void> {
    this.leavingIntentionally = true;
    const room = this.room;
    this.room = null;
    if (room) {
      await room.leave(true);
    }
  }

  send(type: ClientMessageType, payload?: unknown): void {
    if (!this.room) return;
    this.room.send(type, payload);
  }

  sendSelectSeat(payload: SelectSeatPayload): void {
    this.send("select_seat", payload);
  }
  sendToggleReady(payload: ToggleReadyPayload): void {
    this.send("toggle_ready", payload);
  }
  sendStartMatchRequest(): void {
    this.send("start_match_request");
  }
  sendPlayerInput(payload: PlayerInputPayload): void {
    this.send("player_input", payload);
  }
  sendUpdateAppearance(payload: unknown): void { this.send("update_character_appearance", payload); }
  sendPickupItem(worldItemId: string, equipBackpack = false): void { this.send("pickup_item", { worldItemId, equipBackpack }); }
  sendEquipBackpackFromHand(): void { this.send("equip_backpack_from_hand", {}); }
  sendSwapHandWithSlot(slotKind: "pocket" | "backpack_weapon" | "backpack_medkit", slotIndex = 0): void {
    this.send("swap_hand_with_slot", { slotKind, slotIndex });
  }
  sendDropActiveItem(): void { this.send("drop_active_item", {}); }

  // Fase 3
  sendAttackIntent(payload: { throwStone?: boolean; targetSessionId?: string } = {}): void {
    this.send("attack_intent", payload);
  }
  sendUseMedkitStart(): void { this.send("use_medkit_start", {}); }
  sendUseMedkitCancel(): void { this.send("use_medkit_cancel", {}); }
  sendGiveMedkit(targetSessionId: string): void { this.send("give_medkit", { targetSessionId }); }
  sendDebugStartPurge(): void { this.send("debug_start_purge", {}); }

  // Fase 4
  sendTeamMergeRequest(targetSessionId: string): void { this.send("team_merge_request", { targetSessionId }); }
  sendTeamMergeVote(proposalId: string, accept: boolean): void { this.send("team_merge_vote", { proposalId, accept }); }
  sendReviveTeammate(targetSessionId: string): void { this.send("revive_teammate_request", { targetSessionId }); }
  sendDebugSkipPhase(): void { this.send("debug_skip_phase", {}); }
  sendResetMatchRequest(): void { this.send("reset_match_request", {}); }
}

export const purgeRoomClient = new ColyseusRoomClient();
