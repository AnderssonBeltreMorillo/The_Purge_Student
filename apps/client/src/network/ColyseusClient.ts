import {
  INITIAL_GAME_PHASE, BASE_HEALTH, XP_PER_LEVEL_BASE, PING_INTERVAL_MS,
  DEFAULT_CHARACTER_APPEARANCE,
  CLIENT_MESSAGES, ROOM_CLOSE_CODES, SERVER_MESSAGES,
  type AdminAnnouncementPayload, type AttackIntentPayload, type AnimState, type AttackStyle,
  type CombatFeedbackPayload, type HeadToHeadSyncPayload, type KillFeedPayload,
  type MergeProposalKind, type ProjectilePayload,
  type PongPayload, type SwapHandWithSlotPayload,
  ROOM_NAME,
  isGamePhase,
  isNpcModel, isAvatarModelId, type AvatarModelId, type NpcModel,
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

export type ConnectionStatus = "DISCONNECTED" | "CONNECTING" | "RECONNECTING" | "CONNECTED";

/** Snapshot de jugador para UI/render (cliente). */
export interface PlayerSnapshot {
  readonly npcModel: NpcModel | "";
  readonly sessionId: string;
  readonly userId: string;
  readonly email: string;
  readonly matricula: string;
  readonly displayName: string;
  readonly teamId: string;
  readonly seatId: string;
  readonly disembarkOrder: number;
  readonly seatedSeatId: string;
  readonly isReady: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly animState: AnimState;
  readonly attackStyle: AttackStyle;
  readonly lastProcessedSeq: number;
  readonly grounded: boolean;
  readonly velocityY: number;
  readonly zoneId: string;
  readonly inInfirmary: boolean;
  // Fase 2 / Mixamo + Exclusivo
  readonly modelId: AvatarModelId;
  readonly outfitId: string;
  readonly clothingColor: string;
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
  // Bloque 2: combate, esquive, agacharse, combo y onda expansiva
  readonly crouch: boolean;
  readonly dodge: boolean;
  readonly dodgeUntil: number;
  readonly dodgeReadyAt: number;
  readonly hit: boolean;
  readonly lastHitAt: number;
  readonly heavyHit: boolean;
  readonly dead: boolean;
  readonly diedMoving: boolean;
  readonly comboStep: number;
  readonly pickup: boolean;
  readonly lastPickupAt: number;
  readonly areaAttackReadyAt: number;
  readonly lastAreaAttackAt: number;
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
  readonly npcModel: NpcModel | "";
  readonly id: string;
  readonly playerSessionId: string;
  readonly displayName: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly modelId: AvatarModelId;
  readonly outfitId: string;
  readonly clothingColor: string;
  readonly bodyType: string;
  readonly hairstyleId: string;
  readonly skinColor: string;
  readonly beardId: string;
  readonly diedMoving: boolean;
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
  readonly kind: MergeProposalKind;
  readonly targetSessionId: string;
  readonly requesterSessionId: string;
  readonly pendingVoterIds: readonly string[];
  readonly acceptedIds: readonly string[];
  readonly rejectedIds: readonly string[];
  readonly expiresAt: number;
}

export interface PurgeRoomSnapshot {
  readonly hostSessionId: string;
  readonly phase: GamePhase;
  readonly ranked: boolean;
  readonly playersCount: number;
  readonly phaseEndsAt: number;
  readonly busTransitStartedAt: number;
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
  readonly onFeedback: (feedback: CombatFeedbackPayload) => void;
  readonly onFeed: (entry: KillFeedPayload) => void;
  readonly onProjectile: (shot: ProjectilePayload) => void;
  readonly onPing: (pingMs: number, clockOffsetMs: number) => void;
  readonly onStatus: (status: ConnectionStatus) => void;
  readonly onState: (snapshot: PurgeRoomSnapshot) => void;
  readonly onSessionId: (sessionId: string) => void;
  readonly onError: (message: string) => void;
  readonly onNotification?: (message: string) => void;
  readonly onAnnouncement?: (payload: AdminAnnouncementPayload) => void;
  readonly onHeadToHead?: (payload: HeadToHeadSyncPayload) => void;
  readonly onKicked?: (reason: string) => void;
}

export interface JoinOptions {
  readonly token: string;
  readonly displayName?: string;
  readonly modelId?: AvatarModelId;
  readonly outfitId?: string;
  readonly clothingColor?: string;
}

interface PlayerStateLike {
  npcModel?: string;
  sessionId?: string;
  userId?: string;
  email?: string;
  matricula?: string;
  displayName?: string;
  teamId?: string;
  seatId?: string;
  disembarkOrder?: number;
  seatedSeatId?: string;
  isReady?: boolean;
  x?: number;
  y?: number;
  z?: number;
  rotY?: number;
  animState?: AnimState;
  attackStyle?: AttackStyle;
  lastProcessedSeq?: number;
  grounded?: boolean;
  velocityY?: number;
  zoneId?: string;
  inInfirmary?: boolean;
  modelId?: string;
  outfitId?: string;
  clothingColor?: string;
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
  crouch?: boolean;
  dodge?: boolean;
  dodgeUntil?: number;
  dodgeReadyAt?: number;
  hit?: boolean;
  lastHitAt?: number;
  heavyHit?: boolean;
  dead?: boolean;
  diedMoving?: boolean;
  comboStep?: number;
  pickup?: boolean;
  lastPickupAt?: number;
  areaAttackReadyAt?: number;
  lastAreaAttackAt?: number;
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
  npcModel?: string;
  id?: string;
  playerSessionId?: string;
  displayName?: string;
  x?: number;
  y?: number;
  z?: number;
  rotY?: number;
  modelId?: string;
  outfitId?: string;
  clothingColor?: string;
  bodyType?: string;
  hairstyleId?: string;
  skinColor?: string;
  beardId?: string;
  diedMoving?: boolean;
}

interface TeamLike { id?: string; teamNumber?: number; name?: string; points?: number; memberSessionIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; }
interface MergeProposalLike { id?: string; kind?: string; targetSessionId?: string; requesterSessionId?: string; pendingVoterIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; acceptedIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; rejectedIds?: { forEach?: (cb: (v: string) => void) => void; toArray?: () => string[] } | string[]; expiresAt?: number; }
interface PurgeRoomStateLike {
  hostSessionId?: string;
  phase?: GamePhase;
  ranked?: boolean;
  playersCount?: number;
  phaseEndsAt?: number;
  busTransitStartedAt?: number;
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
    npcModel: isNpcModel(p.npcModel) ? p.npcModel : "",
    sessionId: typeof p.sessionId === "string" && p.sessionId ? p.sessionId : key,
    userId: typeof p.userId === "string" ? p.userId : "",
    email: typeof p.email === "string" ? p.email : "",
    matricula: typeof p.matricula === "string" ? p.matricula : "",
    displayName: typeof p.displayName === "string" ? p.displayName : "Jugador",
    teamId: typeof p.teamId === "string" ? p.teamId : "",
    seatId: typeof p.seatId === "string" ? p.seatId : "",
    disembarkOrder: typeof p.disembarkOrder === "number" ? p.disembarkOrder : -1,
    seatedSeatId: typeof p.seatedSeatId === "string" ? p.seatedSeatId : "",
    isReady: p.isReady === true,
    x: typeof p.x === "number" ? p.x : 0,
    y: typeof p.y === "number" ? p.y : 0,
    z: typeof p.z === "number" ? p.z : 0,
    rotY: typeof p.rotY === "number" ? p.rotY : 0,
    animState: p.animState ?? "idle",
    attackStyle:
      p.attackStyle === "magic_unarmed" ||
      p.attackStyle === "telekinesis" ||
      p.attackStyle === "magic_area"
        ? p.attackStyle
        : "melee",
    lastProcessedSeq: p.lastProcessedSeq ?? 0,
    grounded: p.grounded ?? true,
    velocityY: p.velocityY ?? 0,
    zoneId: typeof p.zoneId === "string" ? p.zoneId : "AUDIO_ZONE_BUS",
    inInfirmary: p.inInfirmary === true,
    modelId: isAvatarModelId(p.modelId) ? p.modelId : DEFAULT_CHARACTER_APPEARANCE.modelId,
    outfitId: typeof p.outfitId === "string" ? p.outfitId : DEFAULT_CHARACTER_APPEARANCE.outfitId,
    clothingColor: typeof p.clothingColor === "string" ? p.clothingColor : DEFAULT_CHARACTER_APPEARANCE.clothingColor,
    bodyType: typeof p.bodyType === "string" ? p.bodyType : DEFAULT_CHARACTER_APPEARANCE.bodyType,
    hairstyleId: typeof p.hairstyleId === "string" ? p.hairstyleId : DEFAULT_CHARACTER_APPEARANCE.hairstyleId,
    skinColor: typeof p.skinColor === "string" ? p.skinColor : DEFAULT_CHARACTER_APPEARANCE.skinColor,
    beardId: typeof p.beardId === "string" ? p.beardId : DEFAULT_CHARACTER_APPEARANCE.beardId,
    handItemId: typeof p.handItemId === "string" ? p.handItemId : "",
    pocketItemId: typeof p.pocketItemId === "string" ? p.pocketItemId : "",
    hasBackpack: p.hasBackpack === true,
    backpackWeapons: toStringArray(p.backpackWeapons),
    backpackMedkits: typeof p.backpackMedkits === "number" ? p.backpackMedkits : 0,
    hp: typeof p.hp === "number" ? p.hp : BASE_HEALTH,
    maxHp: typeof p.maxHp === "number" ? p.maxHp : BASE_HEALTH,
    isAlive: typeof p.isAlive === "boolean" ? p.isAlive : true,
    healingUntil: typeof p.healingUntil === "number" ? p.healingUntil : 0,
    lastAttackAt: typeof p.lastAttackAt === "number" ? p.lastAttackAt : 0,
    kills: typeof p.kills === "number" ? p.kills : 0,
    deaths: typeof p.deaths === "number" ? p.deaths : 0,
    crouch: p.crouch === true,
    dodge: p.dodge === true,
    dodgeUntil: typeof p.dodgeUntil === "number" ? p.dodgeUntil : 0,
    dodgeReadyAt: typeof p.dodgeReadyAt === "number" ? p.dodgeReadyAt : 0,
    hit: p.hit === true,
    lastHitAt: typeof p.lastHitAt === "number" ? p.lastHitAt : 0,
    heavyHit: p.heavyHit === true,
    dead: p.dead === true,
    diedMoving: p.diedMoving === true,
    comboStep: typeof p.comboStep === "number" ? p.comboStep : 0,
    pickup: p.pickup === true,
    lastPickupAt: typeof p.lastPickupAt === "number" ? p.lastPickupAt : 0,
    areaAttackReadyAt: typeof p.areaAttackReadyAt === "number" ? p.areaAttackReadyAt : 0,
    lastAreaAttackAt: typeof p.lastAreaAttackAt === "number" ? p.lastAreaAttackAt : 0,
    pointsEarned: typeof p.pointsEarned === "number" ? p.pointsEarned : 0,
    revivesDone: typeof p.revivesDone === "number" ? p.revivesDone : 0,
    teamsFormedCount: typeof p.teamsFormedCount === "number" ? p.teamsFormedCount : 0,
    immunityUntil: typeof p.immunityUntil === "number" ? p.immunityUntil : 0,
    xpGained: typeof p.xpGained === "number" ? p.xpGained : 0,
    uniqueToolsCount: Array.isArray(p.uniqueToolsUsed) ? p.uniqueToolsUsed.length : (typeof p.uniqueToolsUsed?.length === "number" ? p.uniqueToolsUsed.length : 0),
    level: typeof p.level === "number" ? p.level : 1,
    totalXp: typeof p.totalXp === "number" ? p.totalXp : 0,
    xpIntoCurrentLevel: typeof p.xpIntoCurrentLevel === "number" ? p.xpIntoCurrentLevel : 0,
    xpForNextLevel: typeof p.xpForNextLevel === "number" ? p.xpForNextLevel : XP_PER_LEVEL_BASE,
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
        npcModel: isNpcModel(c.npcModel) ? c.npcModel : "",
        id: typeof c.id === "string" && c.id ? c.id : key,
        playerSessionId: typeof c.playerSessionId === "string" ? c.playerSessionId : "",
        displayName: typeof c.displayName === "string" ? c.displayName : "Jugador",
        x: typeof c.x === "number" ? c.x : 0,
        y: typeof c.y === "number" ? c.y : 0,
        z: typeof c.z === "number" ? c.z : 0,
        rotY: typeof c.rotY === "number" ? c.rotY : 0,
        modelId: isAvatarModelId(c.modelId) ? c.modelId : DEFAULT_CHARACTER_APPEARANCE.modelId,
        outfitId: typeof c.outfitId === "string" ? c.outfitId : DEFAULT_CHARACTER_APPEARANCE.outfitId,
        clothingColor: typeof c.clothingColor === "string" ? c.clothingColor : DEFAULT_CHARACTER_APPEARANCE.clothingColor,
        bodyType: typeof c.bodyType === "string" ? c.bodyType : DEFAULT_CHARACTER_APPEARANCE.bodyType,
        hairstyleId: typeof c.hairstyleId === "string" ? c.hairstyleId : DEFAULT_CHARACTER_APPEARANCE.hairstyleId,
        skinColor: typeof c.skinColor === "string" ? c.skinColor : DEFAULT_CHARACTER_APPEARANCE.skinColor,
        beardId: typeof c.beardId === "string" ? c.beardId : DEFAULT_CHARACTER_APPEARANCE.beardId,
        diedMoving: c.diedMoving === true,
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
        kind: pr.kind === "NPC_RECRUIT" ? "NPC_RECRUIT" : "MERGE",
        targetSessionId: typeof pr.targetSessionId === "string" ? pr.targetSessionId : "",
        requesterSessionId: typeof pr.requesterSessionId === "string" ? pr.requesterSessionId : "",
        pendingVoterIds: toStringArray(pr.pendingVoterIds),
        acceptedIds: toStringArray(pr.acceptedIds),
        rejectedIds: toStringArray(pr.rejectedIds),
        expiresAt: typeof pr.expiresAt === "number" ? pr.expiresAt : 0,
      });
    });
  }
  return {
    hostSessionId: state?.hostSessionId ?? "",
    phase: isGamePhase(state?.phase) ? state.phase : INITIAL_GAME_PHASE,
    ranked: state?.ranked === true,
    playersCount: typeof state?.playersCount === "number" ? state.playersCount : players.length,
    phaseEndsAt: typeof state?.phaseEndsAt === "number" ? state.phaseEndsAt : 0,
    busTransitStartedAt: typeof state?.busTransitStartedAt === "number" ? state.busTransitStartedAt : 0,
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
  private reconnectionToken: string | null = null;
  private lastPhase: GamePhase = INITIAL_GAME_PHASE;
  private kickedByServer = false;
  private reconnecting = false;
  private connectGeneration = 0;

  constructor(url: string = SERVER_URL) {
    this.url = url;
  }

  get sessionId(): string | null {
    return this.room?.sessionId ?? null;
  }

  get connectedRoom(): Room<PurgeRoomStateLike> | null {
    return this.room;
  }

  private attachRoom(room: Room<PurgeRoomStateLike>, handlers: PurgeRoomHandlers): void {
    this.room = room;
    this.leavingIntentionally = false;
    this.kickedByServer = false;
    this.reconnectionToken = typeof room.reconnectionToken === "string" ? room.reconnectionToken : null;
    handlers.onSessionId(room.sessionId);

    const emitState = (state: PurgeRoomStateLike | undefined): void => {
      const snap = toSnapshot(state);
      this.lastPhase = snap.phase;
      handlers.onState(snap);
    };

    room.onStateChange((state) => emitState(state));
    emitState(room.state);
    handlers.onStatus("CONNECTED");

    room.onMessage(SERVER_MESSAGES.COMBAT_FEEDBACK, handlers.onFeedback);
    room.onMessage(SERVER_MESSAGES.KILL_FEED, handlers.onFeed);
    room.onMessage(SERVER_MESSAGES.PROJECTILE, handlers.onProjectile);
    room.onMessage(SERVER_MESSAGES.PONG, ({ sentAt, serverAt }: PongPayload) => {
      const receivedAt = Date.now();
      handlers.onPing(receivedAt - sentAt, serverAt - Math.round((sentAt + receivedAt) / 2));
    });
    const ping = () => this.send(CLIENT_MESSAGES.PING, Date.now());
    ping();
    const timer = window.setInterval(ping, PING_INTERVAL_MS);

    room.onMessage(SERVER_MESSAGES.ERROR, (payload: { code?: string; message?: string }) => {
      if (payload?.code === "KICKED" || payload?.code === "BANNED" || payload?.code === "MAINTENANCE") {
        this.kickedByServer = true;
        this.reconnectionToken = null;
      }
      if (payload && typeof payload.message === "string") {
        handlers.onError(payload.message);
      }
    });
    room.onMessage(SERVER_MESSAGES.NOTIFICATION, (payload: { message?: string }) => {
      if (payload && typeof payload.message === "string") {
        handlers.onNotification?.(payload.message);
      }
    });
    room.onMessage(SERVER_MESSAGES.ADMIN_ANNOUNCEMENT, (payload: AdminAnnouncementPayload) => {
      if (payload && typeof payload.message === "string") {
        handlers.onAnnouncement?.(payload);
      }
    });
    room.onMessage(SERVER_MESSAGES.HEAD_TO_HEAD_SYNC, (payload: HeadToHeadSyncPayload) => {
      if (payload && payload.records) {
        handlers.onHeadToHead?.(payload);
      }
    });

    room.onError((code, message) => {
      handlers.onError(`Error de sala (${code}): ${message ?? "desconocido"}`);
    });

    room.onLeave((code) => {
      window.clearInterval(timer);
      if (this.room && this.room !== room) return;
      this.room = null;
      if (this.leavingIntentionally) return;

      const isKickClose = code === ROOM_CLOSE_CODES.KICKED;
      const isNoReconnectClose =
        isKickClose ||
        code === ROOM_CLOSE_CODES.BANNED ||
        code === ROOM_CLOSE_CODES.MAINTENANCE ||
        code === 1000 ||
        this.kickedByServer;

      if (isKickClose) {
        this.reconnectionToken = null;
        handlers.onKicked?.("Fuiste expulsado de la sala");
        handlers.onStatus("DISCONNECTED");
        return;
      }

      if (isNoReconnectClose) {
        this.reconnectionToken = null;
        handlers.onStatus("DISCONNECTED");
        return;
      }

      const inGameplay =
        this.lastPhase === "PRE_PURGE" ||
        this.lastPhase === "PURGE_ACTIVE" ||
        this.lastPhase === "PURGE_PAUSE";

      if (inGameplay && this.reconnectionToken && !this.reconnecting) {
        void this.attemptTemporaryReconnect(this.reconnectionToken, handlers, this.connectGeneration);
        return;
      }

      this.reconnectionToken = null;
      handlers.onError("Se perdió la conexión con la sala del ITLA.");
      handlers.onStatus("DISCONNECTED");
    });
  }

  private async attemptTemporaryReconnect(
    token: string,
    handlers: PurgeRoomHandlers,
    generation: number,
  ): Promise<void> {
    this.reconnecting = true;
    handlers.onStatus("RECONNECTING");
    handlers.onNotification?.("Conexión perdida · Reconectando a tu partida...");
    const delays = [1200, 2500, 4000, 5000, 6000];
    try {
      const client = new Client(this.url);
      for (const waitMs of delays) {
        if (generation !== this.connectGeneration || this.leavingIntentionally || this.kickedByServer) return;
        await new Promise((resolve) => window.setTimeout(resolve, waitMs));
        if (generation !== this.connectGeneration || this.leavingIntentionally || this.kickedByServer) return;
        try {
          const resumed = await client.reconnect<PurgeRoomStateLike>(token);
          if (generation !== this.connectGeneration || this.leavingIntentionally || this.kickedByServer) {
            void resumed.leave(true).catch(() => {});
            return;
          }
          this.reconnecting = false;
          this.attachRoom(resumed, handlers);
          handlers.onNotification?.("Reconectado a tu partida.");
          return;
        } catch {
          // Seguir intentando dentro de la ventana de 30 s.
        }
      }
    } finally {
      this.reconnecting = false;
    }
    if (generation !== this.connectGeneration || this.leavingIntentionally) return;
    this.reconnectionToken = null;
    handlers.onError("Se perdió la conexión con la partida.");
    handlers.onStatus("DISCONNECTED");
  }

  async connect(handlers: PurgeRoomHandlers, options: JoinOptions): Promise<void> {
    if (this.room || this.reconnecting) return;
    if (!options.token || !options.token.trim()) {
      handlers.onStatus("DISCONNECTED");
      handlers.onError("Debes iniciar sesión con tu correo institucional @itla.edu.do.");
      return;
    }
    const generation = ++this.connectGeneration;
    this.leavingIntentionally = false;
    handlers.onStatus("CONNECTING");
    try {
      const client = new Client(this.url);
      const room = await client.joinOrCreate<PurgeRoomStateLike>(ROOM_NAME, options);
      if (generation !== this.connectGeneration || this.leavingIntentionally) {
        void room.leave(true).catch(() => {});
        return;
      }
      this.attachRoom(room, handlers);
    } catch (error) {
      if (generation !== this.connectGeneration || this.leavingIntentionally) return;
      this.room = null;
      this.reconnectionToken = null;
      handlers.onStatus("DISCONNECTED");
      handlers.onError(error instanceof Error ? error.message : String(error));
    }
  }

  async disconnect(): Promise<void> {
    this.connectGeneration += 1;
    this.leavingIntentionally = true;
    this.reconnecting = false;
    this.reconnectionToken = null;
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
    this.send(CLIENT_MESSAGES.SELECT_SEAT, payload);
  }
  sendToggleReady(payload: ToggleReadyPayload): void {
    this.send(CLIENT_MESSAGES.TOGGLE_READY, payload);
  }
  sendStartMatchRequest(): void {
    this.send(CLIENT_MESSAGES.START_MATCH_REQUEST);
  }
  sendPlayerInput(payload: PlayerInputPayload): void {
    this.send(CLIENT_MESSAGES.PLAYER_INPUT, payload);
  }
  sendUpdateAppearance(payload: unknown): void { this.send(CLIENT_MESSAGES.UPDATE_CHARACTER_APPEARANCE, payload); }
  sendPickupItem(worldItemId: string, equipBackpack = false): void { this.send(CLIENT_MESSAGES.PICKUP_ITEM, { worldItemId, equipBackpack }); }
  sendEquipBackpackFromHand(): void { this.send(CLIENT_MESSAGES.EQUIP_BACKPACK_FROM_HAND, {}); }
  sendSwapHandWithSlot(slotKind: SwapHandWithSlotPayload["slotKind"], slotIndex = 0): void {
    this.send(CLIENT_MESSAGES.SWAP_HAND_WITH_SLOT, { slotKind, slotIndex });
  }
  sendDropActiveItem(): void { this.send(CLIENT_MESSAGES.DROP_ACTIVE_ITEM, {}); }
  sendSeatToggle(seatId?: string): void {
    this.send(CLIENT_MESSAGES.SEAT_TOGGLE, seatId ? { seatId } : {});
  }

  // Fase 3 / Bloque 2
  sendAttackIntent(payload: AttackIntentPayload = {}): void {
    this.send(CLIENT_MESSAGES.ATTACK_INTENT, payload);
  }
  sendDodgeIntent(): void {
    this.send(CLIENT_MESSAGES.DODGE_INTENT, {});
  }
  sendOwnerAreaAttack(): void {
    this.send(CLIENT_MESSAGES.MAGIC_AREA_ATTACK, {});
  }
  sendUseMedkitStart(): void { this.send(CLIENT_MESSAGES.USE_MEDKIT_START, {}); }
  sendUseMedkitCancel(): void { this.send(CLIENT_MESSAGES.USE_MEDKIT_CANCEL, {}); }
  sendGiveMedkit(targetSessionId: string): void { this.send(CLIENT_MESSAGES.GIVE_MEDKIT, { targetSessionId }); }

  // Fase 4
  sendTeamMergeRequest(targetSessionId: string): void { this.send(CLIENT_MESSAGES.TEAM_MERGE_REQUEST, { targetSessionId }); }
  sendTeamMergeVote(proposalId: string, accept: boolean): void { this.send(CLIENT_MESSAGES.TEAM_MERGE_VOTE, { proposalId, accept }); }
  sendTeamLeave(): void { this.send(CLIENT_MESSAGES.TEAM_LEAVE, {}); }
  sendReviveTeammate(targetSessionId: string): void { this.send(CLIENT_MESSAGES.REVIVE_TEAMMATE_REQUEST, { targetSessionId }); }
  sendResetMatchRequest(): void { this.send(CLIENT_MESSAGES.RESET_MATCH_REQUEST, {}); }
}

export const purgeRoomClient = new ColyseusRoomClient();
