import {
  ADMIN_ANNOUNCEMENT_DURATION_MS,
  DEFAULT_LEADERBOARD_LIMIT,
  DEFAULT_MAINTENANCE_MESSAGE,
  INITIAL_GAME_PHASE,
  PROJECTILE_FLIGHT_MS,
  type AdminAnnouncementPayload,
  type AuthMeResponse,
  type AuthRequestCodeResponse,
  type AuthVerifyCodeResponse,
  type CombatFeedbackPayload,
  type GameGlobalState,
  type GamePhase,
  type HeadToHeadRecord,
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

export interface NearbySeatPrompt {
  readonly seatId: string;
  readonly zone: string;
  readonly distance: number;
}

export interface HudToast {
  readonly id: string;
  readonly kind: "error" | "info";
  readonly message: string;
  readonly updatedAt: number;
}

function spectatorTargets(players: readonly PlayerSnapshot[], id: string | null): PlayerSnapshot[] {
  const me = players.find((p) => p.sessionId === id);
  if (!me || me.isAlive) return [];
  const alive = players.filter((p) => p.isAlive && !p.npcModel);
  const allies = alive.filter((p) => me.teamId && p.teamId === me.teamId);
  return allies.length ? allies : alive;
}

const emptyEvents = {
  feedback: null, killFeed: [], projectiles: [], spectateId: null, nearbyPickup: null, nearbySeat: null,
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
  readonly sessionId: string | null;
  readonly error: string | null;
  readonly notification: string | null;
  readonly toasts: readonly HudToast[];
  readonly headToHead: Readonly<Record<string, HeadToHeadRecord>>;
  readonly pushToast: (kind: "error" | "info", message: string, durationMs?: number) => void;
  readonly clearToasts: () => void;
  readonly serverUrl: string;
  readonly audioEnabled: boolean;
  readonly audioVolume: number;
  readonly nearbyPickup: NearbyPickupPrompt | null;
  readonly nearbySeat: NearbySeatPrompt | null;
  readonly touchMode: boolean;
  readonly pointerLocked: boolean;
  readonly freeCamera: boolean;
  // Autenticación OTP (@itla.edu.do), admin y ranking
  readonly authToken: string;
  readonly authReady: boolean;
  readonly authLoading: boolean;
  readonly profile: UserProfileRecord | null;
  readonly isAdmin: boolean;
  readonly hasExclusiveSkins: boolean;
  readonly gameEnabled: boolean;
  readonly maintenanceMessage: string;
  readonly announcement: AdminAnnouncementPayload | null;
  readonly adminPanelOpen: boolean;
  readonly leaderboard: readonly LeaderboardEntry[];
  readonly leaderboardTotal: number;
  readonly currentUserRank: number | null;
  readonly currentUserEntry: LeaderboardEntry | null;
  readonly isCurrentUserPinned: boolean;
  readonly leaderboardLoading: boolean;
  readonly hasJoinedBus: boolean;
  readonly restoreSession: () => Promise<void>;
  readonly refreshGameState: () => Promise<void>;
  readonly requestOtpCode: (email: string) => Promise<RequestCodeOutcome>;
  readonly verifyOtpCode: (email: string, code: string, displayName?: string) => Promise<VerifyCodeOutcome>;
  readonly logout: () => Promise<void>;
  readonly refreshLeaderboard: (limit?: number) => Promise<void>;
  readonly connect: () => Promise<void>;
  readonly disconnect: () => Promise<void>;
  readonly setAdminPanelOpen: (open: boolean) => void;
  readonly toggleAdminPanel: () => void;
  readonly dismissAnnouncement: () => void;
  readonly setAudioEnabled: (enabled: boolean) => void;
  readonly setAudioVolume: (volume: number) => void;
  readonly dismissNotification: () => void;
  readonly setNearbyPickup: (p: NearbyPickupPrompt | null) => void;
  readonly setNearbySeat: (s: NearbySeatPrompt | null) => void;
  readonly setTouchMode: (enabled: boolean) => void;
  readonly setPointerLocked: (locked: boolean) => void;
  readonly setFreeCamera: (active: boolean) => void;
}

let notificationTimer: ReturnType<typeof setTimeout> | null = null;
let errorTimer: ReturnType<typeof setTimeout> | null = null;
let announcementTimer: ReturnType<typeof setTimeout> | null = null;
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

function toastKey(kind: "error" | "info", message: string): string {
  return `${kind}:${message.trim().toLowerCase()}`;
}

function clearAllToastTimers(): void {
  for (const t of toastTimers.values()) clearTimeout(t);
  toastTimers.clear();
  if (notificationTimer) {
    clearTimeout(notificationTimer);
    notificationTimer = null;
  }
  if (errorTimer) {
    clearTimeout(errorTimer);
    errorTimer = null;
  }
  if (announcementTimer) {
    clearTimeout(announcementTimer);
    announcementTimer = null;
  }
}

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
  ranked: false,
  playersCount: 0,
  phaseEndsAt: 0,
  busTransitStartedAt: 0,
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
  toasts: [],
  headToHead: {},
  pushToast: (kind, rawMessage, durationMs) => {
    const message = rawMessage.trim();
    if (!message) return;
    const id = toastKey(kind, message);
    const now = Date.now();
    const prevTimer = toastTimers.get(id);
    if (prevTimer) clearTimeout(prevTimer);
    set((s) => {
      const existingIndex = s.toasts.findIndex((t) => t.id === id);
      const nextToast: HudToast = { id, kind, message, updatedAt: now };
      const nextList = existingIndex >= 0
        ? s.toasts.map((t, idx) => (idx === existingIndex ? nextToast : t))
        : [...s.toasts.slice(-2), nextToast];
      return {
        toasts: nextList,
        ...(kind === "error" ? { error: message } : { notification: message }),
      };
    });
    const ttl = durationMs ?? (kind === "error" ? 4500 : 3500);
    toastTimers.set(id, setTimeout(() => {
      toastTimers.delete(id);
      set((s) => {
        const remaining = s.toasts.filter((t) => t.id !== id);
        return {
          toasts: remaining,
          ...(kind === "error" && s.error === message ? { error: null } : {}),
          ...(kind === "info" && s.notification === message ? { notification: null } : {}),
        };
      });
    }, ttl));
  },
  clearToasts: () => {
    clearAllToastTimers();
    const { status, hasJoinedBus } = get();
    // Conservar `error` al regresar desconectado al LoginScreen (kick, ban, mantenimiento o caída de red).
    if (status === "CONNECTED" && hasJoinedBus) {
      set({ toasts: [], error: null, notification: null });
    } else {
      set({ toasts: [], notification: null });
    }
  },
  serverUrl: purgeRoomClient.url,
  audioEnabled: false,
  audioVolume: 0.6,
  touchMode: navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches,
  pointerLocked: false,
  freeCamera: false,
  authToken: initialToken,
  authReady: initialToken.length === 0,
  authLoading: false,
  profile: null,
  isAdmin: false,
  hasExclusiveSkins: false,
  gameEnabled: true,
  maintenanceMessage: DEFAULT_MAINTENANCE_MESSAGE,
  announcement: null,
  adminPanelOpen: false,
  leaderboard: [],
  leaderboardTotal: 0,
  currentUserRank: null,
  currentUserEntry: null,
  isCurrentUserPinned: false,
  leaderboardLoading: false,
  hasJoinedBus: false,

  refreshGameState: async () => {
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/game-state`);
      if (!res.ok) return;
      const data = (await res.json()) as GameGlobalState;
      set({
        gameEnabled: data.gameEnabled !== false,
        maintenanceMessage: data.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE,
      });
    } catch {
      // mantener estado actual si no hay red
    }
  },

  restoreSession: async () => {
    void get().refreshGameState();
    const token = get().authToken || loadStoredToken();
    if (!token) {
      set({ authToken: "", profile: null, isAdmin: false, hasExclusiveSkins: false, adminPanelOpen: false, authReady: true, authLoading: false });
      return;
    }
    set({ authLoading: true });
    try {
      const base = httpBaseFromWs(get().serverUrl);
      const res = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        const parsed = res.status === 403 ? await parseErrorMessage(res, "Cuenta suspendida.") : null;
        saveStoredToken("");
        set({
          authToken: "",
          profile: null,
          isAdmin: false,
          hasExclusiveSkins: false,
          adminPanelOpen: false,
          authReady: true,
          authLoading: false,
          error: parsed ? parsed.message : null,
        });
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AuthMeResponse;
      set({
        authToken: token,
        profile: data.profile,
        isAdmin: data.isAdmin === true,
        hasExclusiveSkins: data.isAdmin === true && data.hasExclusiveSkins === true,
        ...(data.gameState ? {
          gameEnabled: data.gameState.gameEnabled !== false,
          maintenanceMessage: data.gameState.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE,
        } : {}),
        authReady: true,
        authLoading: false,
        error: null,
      });
    } catch (error) {
      set({
        profile: null,
        isAdmin: false,
        hasExclusiveSkins: false,
        adminPanelOpen: false,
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
        isAdmin: data.isAdmin === true,
        hasExclusiveSkins: data.isAdmin === true && data.hasExclusiveSkins === true,
        ...(data.gameState ? {
          gameEnabled: data.gameState.gameEnabled !== false,
          maintenanceMessage: data.gameState.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE,
        } : {}),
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
    clearAllToastTimers();
    set({
      ...emptyEvents,
      modalOpen: false,
      pingMs: null,
      clockOffsetMs: 0,
      hostSessionId: "",
      status: "DISCONNECTED",
      playersCount: 0,
      phase: INITIAL_GAME_PHASE,
      ranked: false,
      phaseEndsAt: 0,
      busTransitStartedAt: 0,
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
      isAdmin: false,
      hasExclusiveSkins: false,
      adminPanelOpen: false,
      announcement: null,
      headToHead: {},
      toasts: [],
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
      if (res.status === 401 || res.status === 403) {
        const parsed = res.status === 403 ? await parseErrorMessage(res, "Cuenta suspendida.") : null;
        saveStoredToken("");
        set({
          authToken: "",
          profile: null,
          isAdmin: false,
          hasExclusiveSkins: false,
          adminPanelOpen: false,
          leaderboardLoading: false,
          ...(parsed?.message ? { error: parsed.message } : {}),
        });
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

    const { authToken, profile, gameEnabled, isAdmin, maintenanceMessage } = get();
    if (!authToken || !profile) {
      set({ error: "Debes iniciar sesión con tu correo institucional @itla.edu.do." });
      return;
    }
    if (!gameEnabled && !isAdmin) {
      set({ error: maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE });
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
        const isAuthError = /sesión inválida|expirada|autenticación requerida|iniciar sesión|suspendida|401/i.test(message);
        if (isAuthError) {
          saveStoredToken("");
          clearAllToastTimers();
          set({ authToken: "", profile: null, isAdmin: false, hasExclusiveSkins: false, adminPanelOpen: false, hasJoinedBus: false, error: message, notification: null, toasts: [] });
          return;
        }
        if (/mantenimiento|503/i.test(message)) {
          void get().refreshGameState();
        }
        get().pushToast("error", message, 4500);
        if (errorTimer) clearTimeout(errorTimer);
        errorTimer = setTimeout(() => set({ error: null }), 4500);
      },
      onNotification: (message) => {
        get().pushToast("info", message, 3500);
        if (notificationTimer) clearTimeout(notificationTimer);
        notificationTimer = setTimeout(() => set({ notification: null }), 3500);
      },
      onAnnouncement: (payload) => {
        set({ announcement: payload });
        if (announcementTimer) clearTimeout(announcementTimer);
        announcementTimer = setTimeout(() => set({ announcement: null }), ADMIN_ANNOUNCEMENT_DURATION_MS);
      },
      onHeadToHead: (payload) => {
        set((s) => ({
          headToHead: payload.replace
            ? { ...payload.records }
            : { ...s.headToHead, ...payload.records },
        }));
      },
      onKicked: (reason) => {
        const msg = reason.includes("expulsado") ? reason : `Fuiste expulsado de la sala: ${reason}`;
        clearAllToastTimers();
        set({
          ...emptyEvents,
          hasJoinedBus: false,
          modalOpen: false,
          status: "DISCONNECTED",
          phase: INITIAL_GAME_PHASE,
          ranked: false,
          sessionId: null,
          players: [],
          pingMs: null,
          error: msg,
          notification: null,
          toasts: [],
        });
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
    clearAllToastTimers();
    set({
      ...emptyEvents, modalOpen: false, pingMs: null, clockOffsetMs: 0, hostSessionId: "",
      status: "DISCONNECTED",
      playersCount: 0,
      phase: INITIAL_GAME_PHASE,
      ranked: false,
      phaseEndsAt: 0,
      busTransitStartedAt: 0,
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
      announcement: null,
      headToHead: {},
      toasts: [],
    });
    if (get().authToken) {
      void get().restoreSession().then(() => get().refreshLeaderboard());
    }
  },

  setAdminPanelOpen: (open) => set((s) => ({ adminPanelOpen: s.isAdmin ? open : false })),
  toggleAdminPanel: () => set((s) => ({ adminPanelOpen: s.isAdmin ? !s.adminPanelOpen : false })),
  dismissAnnouncement: () => set({ announcement: null }),
  setAudioEnabled: (enabled) => set({ audioEnabled: enabled }),
  setAudioVolume: (volume) => set({ audioVolume: Math.max(0, Math.min(1, volume)) }),
  dismissNotification: () => set({ notification: null }),
  setNearbyPickup: (p) => set({ nearbyPickup: p }),
  setNearbySeat: (s) => set({ nearbySeat: s }),
  setTouchMode: (enabled) => set({ touchMode: enabled }),
  setPointerLocked: (locked) => set({ pointerLocked: locked }),
  setFreeCamera: (active) => set({ freeCamera: active }),
}));
