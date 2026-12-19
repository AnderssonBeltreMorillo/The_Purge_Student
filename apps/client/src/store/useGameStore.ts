import {
  DEFAULT_LEADERBOARD_LIMIT,
  INITIAL_GAME_PHASE,
  PROJECTILE_FLIGHT_MS,
  type AuthMeResponse,
  type AuthRequestCodeResponse,
  type AuthVerifyCodeResponse,
  type CombatFeedbackPayload,
  type GamePhase,
  type KillFeedPayload,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type ProjectilePayload,
  type UserProfileRecord,
} from "@purge/shared";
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

interface RequestCodeOutcome {
  readonly ok: boolean;
  readonly error?: string;
  readonly resendCooldownSeconds?: number;
  readonly retryAfterSeconds?: number;
  readonly isExistingUser?: boolean;
}

interface VerifyCodeOutcome {
  readonly ok: boolean;
  readonly error?: string;
}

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
  // Autenticación OTP (@itla.edu.do) y ranking
  readonly authToken: string;
  readonly authReady: boolean;
  readonly authLoading: boolean;
  readonly profile: UserProfileRecord | null;
  readonly leaderboard: readonly LeaderboardEntry[];
  readonly leaderboardTotal: number;
  readonly currentUserRank: number | null;
  readonly currentUserEntry: LeaderboardEntry | null;
  readonly isCurrentUserPinned: boolean;
  readonly leaderboardLoading: boolean;
  readonly hasJoinedBus: boolean;
  readonly restoreSession: () => Promise<void>;
  readonly requestOtpCode: (email: string) => Promise<RequestCodeOutcome>;
  readonly verifyOtpCode: (email: string, code: string, displayName?: string) => Promise<VerifyCodeOutcome>;
  readonly logout: () => Promise<void>;
  readonly refreshLeaderboard: (limit?: number) => Promise<void>;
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

const AUTH_TOKEN_KEY = "purge_auth_token";
const LEGACY_KEYS = ["purge_user_id", "purge_username"];

function httpBaseFromWs(wsUrl: string): string {
  if (wsUrl.startsWith("wss://")) return `https://${wsUrl.slice("wss://".length)}`;
  if (wsUrl.startsWith("ws://")) return `http://${wsUrl.slice("ws://".length)}`;
  return wsUrl;
}

function loadStoredToken(): string {
  try {
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
    return localStorage.getItem(AUTH_TOKEN_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

function saveStoredToken(token: string): void {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
    else localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // ignore storage quota errors
  }
}

async function parseErrorMessage(res: Response, fallback: string): Promise<{ message: string; retryAfterSeconds?: number }> {
  try {
    const body = (await res.json()) as { error?: unknown; retryAfterSeconds?: unknown };
    const message = typeof body.error === "string" && body.error.trim() ? body.error : fallback;
    const retryAfterSeconds = typeof body.retryAfterSeconds === "number" ? body.retryAfterSeconds : undefined;
    return { message, retryAfterSeconds };
  } catch {
    return { message: fallback };
  }
}

const initialToken = loadStoredToken();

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
  authToken: initialToken,
  authReady: initialToken.length === 0,
  authLoading: false,
  profile: null,
  leaderboard: [],
  leaderboardTotal: 0,
  currentUserRank: null,
  currentUserEntry: null,
  isCurrentUserPinned: false,
  leaderboardLoading: false,
  hasJoinedBus: false,

  restoreSession: async () => {
    const token = get().authToken || loadStoredToken();
    if (!token) {
      set({ authToken: "", profile: null, authReady: true, authLoading: false });
      return;
    }
    set({ authLoading: true });
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        saveStoredToken("");
        set({ authToken: "", profile: null, authReady: true, authLoading: false });
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AuthMeResponse;
      set({ authToken: token, profile: data.profile, authReady: true, authLoading: false, error: null });
    } catch (error) {
      set({
        profile: null,
        authReady: true,
        authLoading: false,
        error: error instanceof Error ? `No se pudo verificar la sesión: ${error.message}` : "No se pudo verificar la sesión.",
      });
    }
  },

  requestOtpCode: async (email) => {
    set({ authLoading: true, error: null });
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/auth/request-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const parsed = await parseErrorMessage(res, "No se pudo enviar el código.");
        set({ authLoading: false, error: parsed.message });
        return { ok: false, error: parsed.message, retryAfterSeconds: parsed.retryAfterSeconds };
      }
      const data = (await res.json()) as AuthRequestCodeResponse;
      set({ authLoading: false, error: null });
      return {
        ok: true,
        resendCooldownSeconds: data.resendCooldownSeconds,
        isExistingUser: data.isExistingUser,
      };
    } catch (error) {
      const message = error instanceof Error ? `Error de conexión: ${error.message}` : "Error de conexión.";
      set({ authLoading: false, error: message });
      return { ok: false, error: message };
    }
  },

  verifyOtpCode: async (email, code, displayName) => {
    set({ authLoading: true, error: null });
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/auth/verify-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code, displayName: displayName?.trim() || undefined }),
      });
      if (!res.ok) {
        const parsed = await parseErrorMessage(res, "No se pudo verificar el código.");
        set({ authLoading: false, error: parsed.message });
        return { ok: false, error: parsed.message };
      }
      const data = (await res.json()) as AuthVerifyCodeResponse;
      saveStoredToken(data.token);
      set({
        authToken: data.token,
        profile: data.profile,
        authReady: true,
        authLoading: false,
        error: null,
      });
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? `Error de conexión: ${error.message}` : "Error de conexión.";
      set({ authLoading: false, error: message });
      return { ok: false, error: message };
    }
  },

  logout: async () => {
    const token = get().authToken;
    saveStoredToken("");
    if (token) {
      const base = httpBaseFromWs(get().serverUrl);
      await fetch(`${base}/api/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    await purgeRoomClient.disconnect();
    set({
      ...emptyEvents,
      modalOpen: false,
      pingMs: null,
      clockOffsetMs: 0,
      hostSessionId: "",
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
      authToken: "",
      profile: null,
      authReady: true,
      authLoading: false,
      leaderboard: [],
      leaderboardTotal: 0,
      currentUserRank: null,
      currentUserEntry: null,
      isCurrentUserPinned: false,
      error: null,
      notification: null,
    });
  },

  refreshLeaderboard: async (limit = DEFAULT_LEADERBOARD_LIMIT) => {
    const token = get().authToken;
    if (!token) return;
    set({ leaderboardLoading: true });
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/leaderboard?limit=${Math.max(1, Math.floor(limit))}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        saveStoredToken("");
        set({ authToken: "", profile: null, leaderboardLoading: false });
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as LeaderboardResponse;
      set({
        leaderboard: data.entries ?? [],
        leaderboardTotal: data.totalPlayers ?? 0,
        currentUserRank: data.currentUserRank ?? null,
        currentUserEntry: data.currentUserEntry ?? null,
        isCurrentUserPinned: data.isCurrentUserPinned === true,
        leaderboardLoading: false,
      });
    } catch {
      set({ leaderboardLoading: false });
    }
  },

  connect: async () => {
    const currentStatus = get().status;
    if (currentStatus === "CONNECTING" || currentStatus === "CONNECTED") return;

    const { authToken, profile } = get();
    if (!authToken || !profile) {
      set({ error: "Debes iniciar sesión con tu correo institucional @itla.edu.do." });
      return;
    }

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
        const isAuthError = /sesión inválida|expirada|autenticación requerida|iniciar sesión|401/i.test(message);
        if (isAuthError) {
          saveStoredToken("");
          set({ authToken: "", profile: null, hasJoinedBus: false, error: message, notification: null });
          return;
        }
        set({ error: message, notification: null });
        if (errorTimer) clearTimeout(errorTimer);
        errorTimer = setTimeout(() => set({ error: null }), 4000);
      },
      onNotification: (message) => {
        set({ notification: message, error: null });
        if (notificationTimer) clearTimeout(notificationTimer);
        notificationTimer = setTimeout(() => set({ notification: null }), 3500);
      },
    }, {
      token: authToken,
      displayName: profile.displayName,
      modelId: profile.appearance.modelId,
      outfitId: profile.appearance.outfitId,
      clothingColor: profile.appearance.clothingColor,
    });

    if (useGameStore.getState().status === "CONNECTED") {
      set({ hasJoinedBus: true });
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
    if (get().authToken) {
      void get().restoreSession().then(() => get().refreshLeaderboard());
    }
  },

  setAudioEnabled: (enabled) => set({ audioEnabled: enabled }),
  setAudioVolume: (volume) => set({ audioVolume: Math.max(0, Math.min(1, volume)) }),
  dismissNotification: () => set({ notification: null }),
  setNearbyPickup: (p) => set({ nearbyPickup: p }),
  setTouchMode: (enabled) => set({ touchMode: enabled }),
  setPointerLocked: (locked) => set({ pointerLocked: locked }),
}));
