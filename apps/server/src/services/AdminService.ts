import {
  DEFAULT_MAINTENANCE_MESSAGE,
  isValidEmailFormat,
  normalizeEmail,
  type AdminAnnouncementPayload,
  type AdminConnectedPlayer,
  type AdminStatusResponse,
  type GameGlobalState,
  type UserProfileRecord,
} from "@purge/shared";
import { getFirestoreDb } from "../config/firebase.js";
import { userRepository as defaultUserRepository, type UserRepository } from "../repositories/index.js";
import {
  authService as defaultAuthService,
  extractBearerToken,
  formatBanMessage,
  type AuthService,
  type AuthenticatedSession,
} from "./AuthService.js";

export interface GameStateRepository {
  getState(): Promise<GameGlobalState>;
  setState(next: GameGlobalState): Promise<GameGlobalState>;
}

const DEFAULT_GAME_STATE: GameGlobalState = {
  gameEnabled: true,
  maintenanceMessage: DEFAULT_MAINTENANCE_MESSAGE,
};

function sanitizeGameState(raw?: Partial<GameGlobalState> | null): GameGlobalState {
  const gameEnabled = raw?.gameEnabled !== false;
  const rawMsg = typeof raw?.maintenanceMessage === "string" ? raw.maintenanceMessage.trim().slice(0, 240) : "";
  return {
    gameEnabled,
    maintenanceMessage: rawMsg || DEFAULT_MAINTENANCE_MESSAGE,
  };
}

export class InMemoryGameStateRepository implements GameStateRepository {
  private state: GameGlobalState = { ...DEFAULT_GAME_STATE };

  reset(): void {
    this.state = { ...DEFAULT_GAME_STATE };
  }

  async getState(): Promise<GameGlobalState> {
    return { ...this.state };
  }

  async setState(next: GameGlobalState): Promise<GameGlobalState> {
    this.state = sanitizeGameState(next);
    return { ...this.state };
  }
}

export class FirestoreGameStateRepository implements GameStateRepository {
  private static readonly CACHE_TTL_MS = 10_000;
  private cached: GameGlobalState | null = null;
  private cachedAtMs = 0;

  constructor(
    private readonly collectionName = "system_config",
    private readonly docId = "game_state",
  ) {}

  private docRef() {
    const db = getFirestoreDb();
    if (!db) throw new Error("Firestore no configurado");
    return db.collection(this.collectionName).doc(this.docId);
  }

  async getState(): Promise<GameGlobalState> {
    const now = Date.now();
    if (this.cached && now - this.cachedAtMs < FirestoreGameStateRepository.CACHE_TTL_MS) {
      return { ...this.cached };
    }
    const snap = await this.docRef().get();
    const state = snap.exists ? sanitizeGameState(snap.data() as Partial<GameGlobalState>) : { ...DEFAULT_GAME_STATE };
    this.cached = state;
    this.cachedAtMs = now;
    return { ...state };
  }

  async setState(next: GameGlobalState): Promise<GameGlobalState> {
    const clean = sanitizeGameState(next);
    await this.docRef().set(
      {
        gameEnabled: clean.gameEnabled,
        maintenanceMessage: clean.maintenanceMessage,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
    this.cached = clean;
    this.cachedAtMs = Date.now();
    return { ...clean };
  }
}

export function createGameStateRepository(): GameStateRepository {
  if (process.env.VITEST) {
    return new InMemoryGameStateRepository();
  }
  const db = getFirestoreDb();
  if (db) {
    console.log("[persistence] GameStateRepository: Firestore");
    return new FirestoreGameStateRepository();
  }
  console.log("[persistence] GameStateRepository: InMemory (sin Firebase)");
  return new InMemoryGameStateRepository();
}

/** Interfaz mínima que cada sala activa expone al Panel Director de Juego. */
export interface ManagedRoom {
  readonly roomId: string;
  getConnectedPlayers(): AdminConnectedPlayer[];
  broadcastAnnouncement(payload: AdminAnnouncementPayload): void;
  kickClient(
    matcher: { readonly sessionId?: string; readonly email?: string },
    reason: string,
    code: "KICKED" | "BANNED",
    isAdminEmail: (email: string) => boolean,
  ): number;
  disconnectNonAdmins(reason: string, isAdminEmail: (email: string) => boolean): number;
}

export type AdminAuthCheck =
  | { readonly ok: true; readonly session: AuthenticatedSession }
  | { readonly ok: false; readonly status: 401 | 403; readonly error: string };

export type AdminActionResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly error: string };

export interface AdminServiceOptions {
  readonly authService?: AuthService;
  readonly userRepository?: UserRepository;
  readonly gameStateRepository?: GameStateRepository;
}

export class AdminService {
  private readonly auth: AuthService;
  private readonly users: UserRepository;
  private readonly gameStateRepo: GameStateRepository;
  private readonly rooms = new Set<ManagedRoom>();

  constructor(options: AdminServiceOptions = {}) {
    this.auth = options.authService ?? defaultAuthService;
    this.users = options.userRepository ?? defaultUserRepository;
    this.gameStateRepo = options.gameStateRepository ?? createGameStateRepository();
  }

  registerRoom(room: ManagedRoom): void {
    this.rooms.add(room);
  }

  unregisterRoom(room: ManagedRoom): void {
    this.rooms.delete(room);
  }

  clearRooms(): void {
    this.rooms.clear();
  }

  async resetStateForTests(): Promise<void> {
    this.rooms.clear();
    if (this.gameStateRepo instanceof InMemoryGameStateRepository) {
      this.gameStateRepo.reset();
    } else {
      await this.gameStateRepo.setState({ ...DEFAULT_GAME_STATE });
    }
  }

  /**
   * Valida estrictamente el token Bearer para `/api/admin/*`.
   * Fail-closed: nunca lee headers alternativos ni secretos estáticos.
   */
  async assertAdminFromAuthHeader(authHeader: string | undefined, now = Date.now()): Promise<AdminAuthCheck> {
    const token = extractBearerToken(authHeader);
    if (!token) {
      return { ok: false, status: 401, error: "Token de autenticación requerido." };
    }
    const session = await this.auth.authenticateToken(token, now);
    if (!session) {
      return { ok: false, status: 401, error: "Sesión inválida o expirada." };
    }
    if (session.profile.banned) {
      return { ok: false, status: 403, error: formatBanMessage(session.profile.banReason) };
    }
    if (!session.isAdmin) {
      return { ok: false, status: 403, error: "Acceso denegado: se requieren permisos de administrador." };
    }
    return { ok: true, session };
  }

  async getGameState(): Promise<GameGlobalState> {
    return this.gameStateRepo.getState();
  }

  getConnectedPlayers(): AdminConnectedPlayer[] {
    const list: AdminConnectedPlayer[] = [];
    for (const room of this.rooms) {
      list.push(...room.getConnectedPlayers());
    }
    return list;
  }

  private resolveTargetEmail(input: { sessionId?: string; email?: string }): string {
    if (typeof input.email === "string" && input.email.trim()) {
      return normalizeEmail(input.email);
    }
    const sid = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    if (!sid) return "";
    const match = this.getConnectedPlayers().find((p) => p.sessionId === sid);
    return match ? normalizeEmail(match.email) : "";
  }

  async getStatus(): Promise<AdminStatusResponse> {
    const [gameState, bannedAccounts] = await Promise.all([
      this.gameStateRepo.getState(),
      this.users.getBannedUsers(),
    ]);
    return {
      gameEnabled: gameState.gameEnabled,
      maintenanceMessage: gameState.maintenanceMessage,
      connectedPlayers: this.getConnectedPlayers(),
      bannedAccounts,
    };
  }

  async setGameState(input: {
    readonly gameEnabled: boolean;
    readonly maintenanceMessage?: string;
  }): Promise<AdminActionResult<{ readonly state: GameGlobalState; readonly disconnectedCount: number }>> {
    if (typeof input.gameEnabled !== "boolean") {
      return { ok: false, status: 400, error: "gameEnabled debe ser booleano." };
    }
    const current = await this.gameStateRepo.getState();
    const nextMessage =
      typeof input.maintenanceMessage === "string" && input.maintenanceMessage.trim().length > 0
        ? input.maintenanceMessage.trim().slice(0, 240)
        : current.maintenanceMessage;
    const saved = await this.gameStateRepo.setState({
      gameEnabled: input.gameEnabled,
      maintenanceMessage: nextMessage,
    });

    let disconnectedCount = 0;
    if (!saved.gameEnabled) {
      const checkAdmin = (email: string) => this.auth.isAdminEmail(email);
      for (const room of this.rooms) {
        disconnectedCount += room.disconnectNonAdmins(saved.maintenanceMessage, checkAdmin);
      }
    }

    return { ok: true, status: 200, data: { state: saved, disconnectedCount } };
  }

  announce(
    rawMessage: string,
    actorName?: string,
    now = Date.now(),
  ): AdminActionResult<{ readonly deliveredRooms: number; readonly payload: AdminAnnouncementPayload }> {
    const message = typeof rawMessage === "string" ? rawMessage.trim().slice(0, 240) : "";
    if (!message) {
      return { ok: false, status: 400, error: "El anuncio no puede estar vacío." };
    }
    const payload: AdminAnnouncementPayload = {
      message,
      ...(actorName?.trim() ? { from: actorName.trim() } : {}),
      at: now,
    };
    let deliveredRooms = 0;
    for (const room of this.rooms) {
      room.broadcastAnnouncement(payload);
      deliveredRooms += 1;
    }
    return { ok: true, status: 200, data: { deliveredRooms, payload } };
  }

  kick(input: {
    readonly sessionId?: string;
    readonly email?: string;
    readonly reason?: string;
  }): AdminActionResult<{ readonly kickedCount: number }> {
    const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
    const email = typeof input.email === "string" ? normalizeEmail(input.email) : "";
    if (!sessionId && !email) {
      return { ok: false, status: 400, error: "Debes indicar sessionId o email." };
    }

    const targetEmail = this.resolveTargetEmail({ sessionId, email });
    if (targetEmail && this.auth.isAdminEmail(targetEmail)) {
      return { ok: false, status: 400, error: "No se puede expulsar a una cuenta administradora." };
    }

    const reason = (input.reason?.trim() || "Fuiste expulsado de la sala").slice(0, 200);
    const checkAdmin = (candidate: string) => this.auth.isAdminEmail(candidate);
    let kickedCount = 0;
    for (const room of this.rooms) {
      kickedCount += room.kickClient(
        { sessionId: sessionId || undefined, email: targetEmail || email || undefined },
        reason,
        "KICKED",
        checkAdmin,
      );
    }

    return { ok: true, status: 200, data: { kickedCount } };
  }

  async ban(input: {
    readonly sessionId?: string;
    readonly email?: string;
    readonly reason?: string;
  }): Promise<AdminActionResult<{ readonly profile: UserProfileRecord; readonly disconnectedCount: number }>> {
    const targetEmail = this.resolveTargetEmail(input);
    if (!targetEmail || !isValidEmailFormat(targetEmail)) {
      return { ok: false, status: 400, error: "Debes indicar un correo válido o sessionId conectado." };
    }

    if (this.auth.isAdminEmail(targetEmail)) {
      return { ok: false, status: 400, error: "No se puede banear a una cuenta administradora." };
    }

    const reason = (input.reason?.trim() || "Incumplimiento de las normas del campus.").slice(0, 200);
    const profile = await this.users.setBanStatus(targetEmail, { banned: true, banReason: reason });
    if (!profile) {
      return { ok: false, status: 404, error: "Cuenta no encontrada." };
    }

    const checkAdmin = (candidate: string) => this.auth.isAdminEmail(candidate);
    let disconnectedCount = 0;
    for (const room of this.rooms) {
      disconnectedCount += room.kickClient(
        { sessionId: input.sessionId?.trim() || undefined, email: targetEmail },
        formatBanMessage(reason),
        "BANNED",
        checkAdmin,
      );
    }

    return { ok: true, status: 200, data: { profile, disconnectedCount } };
  }

  async unban(rawEmail: string): Promise<AdminActionResult<{ readonly profile: UserProfileRecord }>> {
    const email = normalizeEmail(typeof rawEmail === "string" ? rawEmail : "");
    if (!email || !isValidEmailFormat(email)) {
      return { ok: false, status: 400, error: "Correo inválido." };
    }
    const profile = await this.users.setBanStatus(email, { banned: false, banReason: "" });
    if (!profile) {
      return { ok: false, status: 404, error: "Cuenta no encontrada." };
    }
    return { ok: true, status: 200, data: { profile } };
  }
}

export const adminService = new AdminService();
