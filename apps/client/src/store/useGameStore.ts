import { DEFAULT_CHARACTER_APPEARANCE, INITIAL_GAME_PHASE, PROJECTILE_FLIGHT_MS, XP_PER_LEVEL_BASE,
  type CombatFeedbackPayload, type KillFeedPayload, type ProjectilePayload, type GamePhase, type UserProfileRecord } from "@purge/shared";
import { create } from "zustand";
import {
  purgeRoomClient,
  type ConnectionStatus,
  type CorpseSnapshot,
  type MergeProposalSnapshot,
  type PlayerSnapshot,
  type PurgeRoomSnapshot,
  type TeamSnapshot,
  type WorldItemSnapshot,
} from "../network/ColyseusClient";

export interface NearbyPickupPrompt {
  readonly worldItemId: string;
  readonly label: string;
  readonly isBackpack: boolean;
  readonly distance: number;
}

function spectatorTargets(players: readonly PlayerSnapshot[], id: string | null): PlayerSnapshot[] {
  const me = players.find((p) => p.sessionId === id);
  if (!me || me.isAlive) return [];
  const alive = players.filter((p) => p.isAlive && !p.npcModel);
  const allies = alive.filter((p) => me.teamId && p.teamId === me.teamId);
  return allies.length ? allies : alive;
}

const emptyEvents = {
  feedback: null, killFeed: [], projectiles: [], spectateId: null, nearbyPickup: null,
};

interface GameStore {
  readonly hostSessionId: string;
  readonly pingMs: number | null;
  readonly clockOffsetMs: number;
  readonly spectateId: string | null;
  readonly cycleSpectator: () => void;
  readonly modalOpen: boolean;
  readonly feedback: CombatFeedbackPayload | null;
  readonly killFeed: readonly KillFeedPayload[];
  readonly projectiles: readonly ProjectilePayload[];
  readonly status: ConnectionStatus;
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
  readonly sessionId: string | null;
  readonly error: string | null;
  readonly notification: string | null;
  readonly serverUrl: string;
  readonly audioEnabled: boolean;
  readonly audioVolume: number;
  readonly nearbyPickup: NearbyPickupPrompt | null;
  readonly touchMode: boolean;
  readonly pointerLocked: boolean;
  // Fase 5A
  readonly userId: string;
  readonly username: string;
  readonly profile: UserProfileRecord | null;
  readonly leaderboard: readonly UserProfileRecord[];
  readonly leaderboardLoading: boolean;
  readonly profileLoading: boolean;
  readonly hasJoinedBus: boolean;
  readonly setUsername: (name: string) => void;
  readonly bootstrapProfile: () => Promise<void>;
  readonly refreshLeaderboard: () => Promise<void>;
  readonly connect: () => Promise<void>;
  readonly disconnect: () => Promise<void>;
  readonly setAudioEnabled: (enabled: boolean) => void;
  readonly setAudioVolume: (volume: number) => void;
  readonly dismissNotification: () => void;
  readonly setNearbyPickup: (p: NearbyPickupPrompt | null) => void;
  readonly setTouchMode: (enabled: boolean) => void;
  readonly setPointerLocked: (locked: boolean) => void;
}

let notificationTimer: ReturnType<typeof setTimeout> | null = null;
let errorTimer: ReturnType<typeof setTimeout> | null = null;

const USER_ID_KEY = "purge_user_id";
const USERNAME_KEY = "purge_username";

function httpBaseFromWs(wsUrl: string): string {
  if (wsUrl.startsWith("wss://")) return `https://${wsUrl.slice("wss://".length)}`;
  if (wsUrl.startsWith("ws://")) return `http://${wsUrl.slice("ws://".length)}`;
  return wsUrl;
}

function loadStoredIdentity(): { userId: string; username: string } {
  try {
    return {
      userId: localStorage.getItem(USER_ID_KEY) ?? "",
      username: localStorage.getItem(USERNAME_KEY) ?? "",
    };
  } catch {
    return { userId: "", username: "" };
  }
}

function saveIdentity(userId: string, username: string): void {
  try {
    localStorage.setItem(USER_ID_KEY, userId);
    localStorage.setItem(USERNAME_KEY, username);
  } catch {
    // ignore
  }
}

const stored = loadStoredIdentity();

export const useGameStore = create<GameStore>((set, get) => ({
  ...emptyEvents,
  hostSessionId: "",
  modalOpen: false,
  pingMs: null,
  clockOffsetMs: 0,
  cycleSpectator: () => set(({ players, sessionId, spectateId }) => {
    const targets = spectatorTargets(players, sessionId);
    const i = targets.findIndex((p) => p.sessionId === spectateId);
    return { spectateId: targets[(i + 1) % targets.length]?.sessionId ?? null };
  }),
  status: "DISCONNECTED",
  phase: INITIAL_GAME_PHASE,
  playersCount: 0,
  phaseEndsAt: 0,
  players: [],
  worldItems: [],
  corpses: [],
  teams: [],
  mergeProposals: [],
  purgeCycleCount: 0,
  winnerType: "",
  winnerId: "",
  winnerName: "",
  sessionId: null,
  error: null,
  notification: null,
  serverUrl: purgeRoomClient.url,
  audioEnabled: false,
  audioVolume: 0.6,
  touchMode: navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches,
  pointerLocked: false,
  userId: stored.userId,
  username: stored.username,
  profile: null,
  leaderboard: [],
  leaderboardLoading: false,
  profileLoading: false,
  hasJoinedBus: false,

  setUsername: (name) => set({ username: name.slice(0, 24) }),

  bootstrapProfile: async () => {
    const { username, userId } = get();
    const name = username.trim() || "Jugador ITLA";
    set({ profileLoading: true });
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/users/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: userId || undefined, username: name }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { profile: UserProfileRecord };
      const profile = data.profile;
      saveIdentity(profile.userId, profile.username);
      set({ profile, userId: profile.userId, username: profile.username, profileLoading: false });
    } catch (error) {
      // Fallback local-only profile so UI still works offline/without DB.
      const fallback: UserProfileRecord = {
        userId: userId || "",
        username: name,
        level: 1,
        totalXp: 0,
        xpIntoCurrentLevel: 0,
        xpForNextLevel: XP_PER_LEVEL_BASE,
        appearance: { ...DEFAULT_CHARACTER_APPEARANCE },
        stats: { kills: 0, deaths: 0, matchesPlayed: 0, wins: 0, totalPoints: 0, revivesDone: 0, teamsFormedCount: 0, uniqueToolsUsed: [] },
      };
      set({ profile: fallback, profileLoading: false, error: error instanceof Error ? `Perfil local: ${error.message}` : null });
      if (errorTimer) clearTimeout(errorTimer);
      errorTimer = setTimeout(() => set({ error: null }), 3000);
    }
  },

  refreshLeaderboard: async () => {
    set({ leaderboardLoading: true });
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/leaderboard?limit=10`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { entries: UserProfileRecord[] };
      set({ leaderboard: data.entries ?? [], leaderboardLoading: false });
    } catch {
      set({ leaderboardLoading: false });
    }
  },

  connect: async () => {
    const currentStatus = get().status;
    if (currentStatus === "CONNECTING" || currentStatus === "CONNECTED") return;

    const { username, userId, profile } = get();
    const name = username.trim() || "Jugador ITLA";

    set({ status: "CONNECTING", error: null, notification: null });

    await purgeRoomClient.connect({
      onStatus: (status) => set(status === "DISCONNECTED"
        ? { status, ...emptyEvents, hasJoinedBus: false, modalOpen: false, phase: INITIAL_GAME_PHASE, sessionId: null, players: [], pingMs: null }
        : { status }),
      onSessionId: (sessionId) => set({ sessionId }),
      onFeedback: (feedback) => set({ feedback }),
      onFeed: (entry) => set((s) => ({ killFeed: [entry, ...s.killFeed].slice(0, 4) })),
      onPing: (pingMs, clockOffsetMs) => set({ pingMs, clockOffsetMs }),
      onProjectile: (shot) => {
        set((s) => ({ projectiles: [...s.projectiles, shot] }));
        window.setTimeout(() => set((s) => ({
          projectiles: s.projectiles.filter((p) => p !== shot),
        })), PROJECTILE_FLIGHT_MS);
      },
      onState: (snapshot: PurgeRoomSnapshot) => set((s) => {
        const targets = spectatorTargets(snapshot.players, s.sessionId);
        const spectateId = targets.find((p) => p.sessionId === s.spectateId)?.sessionId ?? targets[0]?.sessionId ?? null;
        return snapshot.phase === "LOBBY_BUS" && s.phase !== snapshot.phase
          ? { ...snapshot, ...emptyEvents, modalOpen: false }
          : { ...snapshot, spectateId };
      }),
      onError: (message) => {
        set({ error: message, notification: null });
        if (errorTimer) clearTimeout(errorTimer);
        errorTimer = setTimeout(() => set({ error: null }), 3500);
      },
      onNotification: (message) => {
        set({ notification: message, error: null });
        if (notificationTimer) clearTimeout(notificationTimer);
        notificationTimer = setTimeout(() => set({ notification: null }), 3500);
      },
    }, {
      userId: userId || undefined,
      username: name,
      modelId: profile?.appearance.modelId,
      outfitId: profile?.appearance.outfitId,
      clothingColor: profile?.appearance.clothingColor,
    });

    // If connected, mark joined and refresh profile for latest stats/level
    if (useGameStore.getState().status === "CONNECTED") {
      set({ hasJoinedBus: true });
      void get().bootstrapProfile();
    }
  },

  disconnect: async () => {
    await purgeRoomClient.disconnect();
    set({
      ...emptyEvents, modalOpen: false, pingMs: null, clockOffsetMs: 0, hostSessionId: "",
      status: "DISCONNECTED",
      playersCount: 0,
      phase: INITIAL_GAME_PHASE,
      phaseEndsAt: 0,
      players: [],
      worldItems: [],
      corpses: [],
      teams: [],
      mergeProposals: [],
      purgeCycleCount: 0,
      winnerType: "",
      winnerId: "",
      winnerName: "",
      sessionId: null,
      hasJoinedBus: false,
    });
  },

  setAudioEnabled: (enabled) => set({ audioEnabled: enabled }),
  setAudioVolume: (volume) => set({ audioVolume: Math.max(0, Math.min(1, volume)) }),
  dismissNotification: () => set({ notification: null }),
  setNearbyPickup: (p) => set({ nearbyPickup: p }),
  setTouchMode: (enabled) => set({ touchMode: enabled }),
  setPointerLocked: (locked) => set({ pointerLocked: locked }),
}));
