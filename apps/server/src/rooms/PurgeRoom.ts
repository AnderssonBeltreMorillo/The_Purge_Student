import { Room, ServerError, type AuthContext, type Client } from "@colyseus/core";
import {
  getItemDefinition, isItemId, isNpcForbiddenItem, CLIENT_MESSAGES, SERVER_MESSAGES, BUS_SEAT_COUNT, BUS_SEATS_BY_ID, BASE_HEALTH,
  BUS_AUTO_START_COUNTDOWN_MS, INPUT_TIMEOUT_MS, ATTACK_ANIMATION_MS, REVIVE_POINTS_COST,
  PLAYER_RECONNECT_TIMEOUT_S, ROOM_CLOSE_CODES,
  DODGE_COOLDOWN_MS, DODGE_DURATION_MS, DODGE_SPEED_MPS, GRAVITY_MPS2, HIT_ANIMATION_MS, INJURED_HP_RATIO,
  OWNER_AREA_ATTACK_ANIM_MS, PICKUP_ANIMATION_MS, PLAYER_HEIGHT, PLAYER_RADIUS, clampToMapBounds, resolveCampusCollisions, resolveWalkableGroundY,
  type AttackIntentPayload, type ClientMessageType, type CombatFeedbackPayload,
  type ProjectilePayload, type KillFeedPayload, type PongPayload, type GiveMedkitPayload,
  type PickupItemPayload, type SeatTogglePayload, type SwapHandWithSlotPayload, type TeamMergeVotePayload,
  type TeamMergeRequestPayload, type ReviveTeammateRequestPayload,
  ROOM_NAME,
  DEFAULT_MAINTENANCE_MESSAGE,
  FREE_NPC_TEAM_ID,
  FREE_NPC_TEAM_NAME,
  OWNER_MAGIC_ATTACK_COOLDOWN_MS,
  computeLevelProgression,
  hasExclusiveAppearance,
  normalizeEmail,
  sanitizeAppearance,
  sanitizeDisplayName,
  NPC_CATALOG,
  NPC_MODELS,
  isNpcRecruited,
  npcStats,
  selectDynamicNpcSpawns,
  selectRotatedNpcWeapons,
  spawnPointKey,
  type AdminAnnouncementPayload,
  type AdminConnectedPlayer,
  type CharacterAppearance,
  type HeadToHeadSyncPayload,
  type ItemId,
  type NpcModel,
  type PlayerInputPayload,
  type SelectSeatPayload,
  type ToggleReadyPayload,
  type UserProfileRecord,
} from "@purge/shared";
import { MOVEMENT_TICK_MS, MOVEMENT_TICK_S, WALK_SPEED_MPS, getAudioZoneForPosition, isInsideInfirmary } from "@purge/shared";
import { ArraySchema } from "@colyseus/schema";
import { GameState } from "./schema/GameState.js";
import { PlayerState } from "./schema/PlayerState.js";
import { WorldItemState } from "./schema/WorldItemState.js";
import { CorpseState } from "./schema/CorpseState.js";
import {
  applySeatAssignments,
  areAllReady,
  assignBusSeats,
  buildDisembarkPlan,
  canStartMatch,
  evaluateBusStart,
  getTransitTotalDurationMs,
  shouldTriggerBusAutoCountdown,
} from "../services/BusLobbyService.js";
import { releaseSeatForSession, standUpFromSeat, toggleSeat } from "../services/SeatService.js";
import { applyMovementResult, sanitizeInput, simulateMovementTick } from "../services/MovementService.js";
import {
  dropActiveItem,
  equipBackpackFromHand,
  generateWorldLoot,
  pickupWorldItem,
  swapHandWithSlot,
} from "../services/InventoryService.js";
import { RoomAccessService, canControlRoom } from "../services/RoomAccessService.js";
import {
  awardKill,
  killPlayer,
  performAttack,
  performOwnerAreaAttack,
  resolveAttackTarget,
  type AttackResult,
  type CombatPlayerLike,
} from "../services/CombatService.js";
import { cancelMedkitUse, giveMedkit, startMedkitUse, tickMedkitHealing, type MedkitPlayerLike } from "../services/MedkitService.js";
import { TeamState } from "./schema/TeamState.js";
import { MergeProposalState } from "./schema/MergeProposalState.js";
import {
  disconnectFromTeams,
  createMergeProposal,
  getNpcRecruitVoteStatus,
  groupFreeNpcsIntoTeam,
  isNpcRecruitProposal,
  leaveTeamInLobby,
  proposalHasNpc,
  pruneIncompleteTeams,
  resolveMergeProposal,
  voteMergeProposal,
  type MergeProposalLike,
  type TeamLike,
  type TeamPlayerLike,
} from "../services/TeamService.js";
import { applyRevive, canRevive } from "../services/ReviveService.js";
import { countAliveSides, getAliveWinner, getNextPhase, getPhaseDurationMs } from "../services/MatchCycleService.js";
import { calculateMatchXp } from "../services/XpService.js";
import { PRE_PURGE_MS } from "@purge/shared";
import { NpcAiService } from "../services/NpcAiService.js";
import { authService, formatBanMessage, type AuthenticatedSession } from "../services/AuthService.js";
import { adminService, type ManagedRoom } from "../services/AdminService.js";
import { matchRepository, userRepository } from "../repositories/index.js";

/**
 * Sala autoritativa de The Purge Student ITLA.
 * Fase 1: lobby de bus, tránsito, despliegue en campus y movimiento autoritativo.
 */
export class PurgeRoom extends Room<GameState> implements ManagedRoom {
  /** Último input recibido por jugador (sessionId -> input). */
  private latestInputs = new Map<string, PlayerInputPayload>();
  /** Cola FIFO acotada de inputs por jugador para no perder pasos intermedios entre ticks. */
  private inputQueues = new Map<string, PlayerInputPayload[]>();
  /** Timer de transición BUS_TRANSIT -> PRE_PURGE. */
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  /** Intervalo de simulación de movimiento (20 Hz). */
  private movementInterval: ReturnType<typeof setInterval> | null = null;
  private lootSeq = 0;
  private nextTeamSeq = 1;
  private matchStartedAt = 0;
  private matchId = "";
  /** Historial de spawns de la partida anterior para rotar ubicaciones entre partidas consecutivas. */
  private previousMatchSpawns = new Map<string, string>();
  private previousNpcSpawns = new Map<NpcModel, string>();
  private previousNpcWeapons = new Map<NpcModel, ItemId>();
  /** Epoch ms en que el primer jugador marcó Listo en el bus (para cuenta regresiva de 25 s -> 10 s). */
  private firstReadyAt = 0;
  /** Sesiones expulsadas/baneadas/desconectadas por mantenimiento (nunca entran en ventana de reconexión). */
  private readonly kickedSessionIds = new Set<string>();
  /** Lock sincrónico de correos institucionales actualmente dentro de `onJoin` (evita doble sesión concurrente). */
  private readonly joiningEmails = new Set<string>();
  /** Instantánea de humanos que salieron antes de `MATCH_END` para no perder muertes/kills/XP en Ranked. */
  private readonly leftMatchParticipants = new Map<string, {
    readonly userId: string;
    readonly email: string;
    readonly matricula: string;
    readonly sessionId: string;
    readonly username: string;
    readonly teamId: string;
    readonly kills: number;
    readonly deaths: number;
    readonly pointsEarned: number;
    readonly revivesDone: number;
    readonly teamsFormedCount: number;
    readonly uniqueToolsUsed: string[];
    readonly npcBonusXp: number;
    readonly appearance: CharacterAppearance;
    readonly allowExclusive: boolean;
    readonly leftAlive: boolean;
  }>();
  private persistedMatchId = "";

  private readonly access = new RoomAccessService();
  private readonly npcAi = new NpcAiService();
  /** Sesiones verificadas como administradoras (`ADMIN_EMAILS`). Nunca confiar en flags del cliente. */
  private readonly adminSessionIds = new Set<string>();
  /** Asientos del campus (`SEAT_POINTS`) actualmente ocupados (`seatId -> sessionId`). */
  private readonly occupiedCampusSeats = new Map<string, string>();
  /** Índice de spawn asignado por orden secuencial de desembarque del autobús (`sessionId -> spawnIndex`). */
  private readonly disembarkSpawnIndex = new Map<string, number>();

  private isOwnerAdmin(sessionId: string): boolean {
    return this.adminSessionIds.has(sessionId);
  }

  private hasExclusiveActive(player: PlayerState): boolean {
    return !player.npcModel && this.isOwnerAdmin(player.sessionId) && hasExclusiveAppearance(player);
  }

  private listen<T>(type: ClientMessageType, handler: (client: Client, payload: T) => void): void {
    this.onMessage(type, (client, payload: T) => {
      if (!this.state.players.has(client.sessionId) || !this.access.allow(client.sessionId, type, Date.now())) return;
      if (!canControlRoom(type, this.state.phase, client.sessionId, this.state.hostSessionId, process.env.ALLOW_DEBUG_COMMANDS, {
        isAdmin: this.isOwnerAdmin(client.sessionId),
        nodeEnv: process.env.NODE_ENV,
      })) {
        client.send(SERVER_MESSAGES.ERROR, { code: "FORBIDDEN", message: "Acción no permitida." });
        return;
      }
      handler(client, payload);
    });
  }

  override onCreate(): void {
    this.maxClients = BUS_SEAT_COUNT;
    this.setState(new GameState());
    adminService.registerRoom(this);
    this.startMovementLoop();
    this.listen(CLIENT_MESSAGES.PING, (client, sentAt: number) => {
      if (Number.isFinite(sentAt)) client.send(SERVER_MESSAGES.PONG, { sentAt, serverAt: Date.now() } satisfies PongPayload);
    });

    this.listen(CLIENT_MESSAGES.SELECT_SEAT, (client, payload: Partial<SelectSeatPayload>) => {
      this.handleSelectSeat(client, payload);
    });

    this.listen(CLIENT_MESSAGES.TOGGLE_READY, (client, payload: Partial<ToggleReadyPayload> | undefined) => {
      this.handleToggleReady(client, payload);
    });

    // Alias de conveniencia
    this.listen(CLIENT_MESSAGES.READY, (client, payload: Partial<ToggleReadyPayload> | undefined) => {
      this.handleToggleReady(client, payload);
    });

    this.listen(CLIENT_MESSAGES.START_MATCH_REQUEST, (client) => {
      this.handleStartMatchRequest(client);
    });

    this.listen(CLIENT_MESSAGES.PLAYER_INPUT, (client, payload: Partial<PlayerInputPayload>) => {
      this.handlePlayerInput(client, payload);
    });

    this.listen(CLIENT_MESSAGES.AUDIO_ZONE_CHANGE, (client, payload: { zoneId?: string }) => {
      // El servidor calcula la zona autoritativamente; este mensaje es opcional/informativo.
      // Lo ignoramos para evitar spoofing, pero mantenemos el handler para no romper clientes.
      void client;
      void payload;
    });

    this.listen(CLIENT_MESSAGES.UPDATE_CHARACTER_APPEARANCE, (client, payload: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || this.state.phase !== "LOBBY_BUS") return;
      const allowExclusive = this.isOwnerAdmin(client.sessionId);
      const raw = (payload ?? null) as Partial<CharacterAppearance> | null;
      if (!allowExclusive && hasExclusiveAppearance(raw)) {
        client.send(SERVER_MESSAGES.ERROR, {
          code: "EXCLUSIVE_SKIN_FORBIDDEN",
          message: "Las skins exclusivas están restringidas al propietario.",
        });
      }
      const next = sanitizeAppearance(raw, { allowExclusive });
      const changed =
        player.modelId !== next.modelId ||
        player.outfitId !== next.outfitId ||
        player.clothingColor !== next.clothingColor ||
        player.bodyType !== next.bodyType ||
        player.hairstyleId !== next.hairstyleId ||
        player.skinColor !== next.skinColor ||
        player.beardId !== next.beardId;
      player.modelId = next.modelId;
      player.outfitId = next.outfitId;
      player.clothingColor = next.clothingColor;
      player.bodyType = next.bodyType;
      player.hairstyleId = next.hairstyleId;
      player.skinColor = next.skinColor;
      player.beardId = next.beardId;
      if (changed && player.userId) {
        void userRepository.updateAppearance(player.userId, next, { allowExclusive }).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(`[${ROOM_NAME}] No se pudo persistir apariencia de ${player.userId}: ${message}`);
        });
      }
    });

    this.listen(CLIENT_MESSAGES.PICKUP_ITEM, (client, payload: Partial<PickupItemPayload>) => {
      this.handlePickupItem(client, payload);
    });

    this.listen(CLIENT_MESSAGES.EQUIP_BACKPACK_FROM_HAND, (client) => {
      this.handleEquipBackpackFromHand(client);
    });

    this.listen(CLIENT_MESSAGES.SWAP_HAND_WITH_SLOT, (client, payload: Partial<SwapHandWithSlotPayload>) => {
      this.handleSwapHand(client, payload);
    });

    this.listen(CLIENT_MESSAGES.DROP_ACTIVE_ITEM, (client) => {
      this.handleDropActiveItem(client);
    });

    this.listen(CLIENT_MESSAGES.SEAT_TOGGLE, (client, payload: Partial<SeatTogglePayload> | undefined) => {
      this.handleSeatToggle(client, payload);
    });

    this.listen(CLIENT_MESSAGES.ATTACK_INTENT, (client, payload: AttackIntentPayload) => {
      this.handleAttackIntent(client, payload);
    });

    this.listen(CLIENT_MESSAGES.DODGE_INTENT, (client) => {
      this.handleDodgeIntent(client);
    });

    this.listen(CLIENT_MESSAGES.MAGIC_AREA_ATTACK, (client) => {
      this.handleOwnerAreaAttack(client);
    });

    this.listen(CLIENT_MESSAGES.USE_MEDKIT_START, (client) => {
      this.handleUseMedkitStart(client);
    });

    this.listen(CLIENT_MESSAGES.USE_MEDKIT_CANCEL, (client) => {
      this.handleUseMedkitCancel(client);
    });

    this.listen(CLIENT_MESSAGES.GIVE_MEDKIT, (client, payload: Partial<GiveMedkitPayload>) => {
      this.handleGiveMedkit(client, payload);
    });

    this.listen(CLIENT_MESSAGES.DEBUG_START_PURGE, (client) => {
      this.handleDebugStartPurge(client);
    });

    this.listen(CLIENT_MESSAGES.DEBUG_SKIP_PHASE, (client) => {
      this.handleDebugSkipPhase(client);
    });
    this.listen(CLIENT_MESSAGES.TEAM_MERGE_REQUEST, (client, payload: Partial<TeamMergeRequestPayload>) => {
      this.handleTeamMergeRequest(client, payload);
    });
    this.listen(CLIENT_MESSAGES.TEAM_MERGE_VOTE, (client, payload: Partial<TeamMergeVotePayload>) => {
      this.handleTeamMergeVote(client, payload);
    });
    this.listen(CLIENT_MESSAGES.TEAM_LEAVE, (client) => {
      this.handleTeamLeave(client);
    });
    this.listen(CLIENT_MESSAGES.REVIVE_TEAMMATE_REQUEST, (client, payload: Partial<ReviveTeammateRequestPayload>) => {
      this.handleReviveTeammateRequest(client, payload);
    });
    this.listen(CLIENT_MESSAGES.RESET_MATCH_REQUEST, () => this.resetMatchToLobby());
  }

  override async onAuth(
    _client: Client,
    options?: Record<string, unknown>,
    context?: AuthContext,
  ): Promise<AuthenticatedSession> {
    const rawToken =
      typeof options?.token === "string" && options.token.trim().length > 0
        ? options.token.trim()
        : typeof context?.token === "string"
          ? context.token.trim()
          : "";
    if (!rawToken) {
      throw new ServerError(401, "Debes iniciar sesión con tu correo institucional @itla.edu.do.");
    }
    const session = await authService.authenticateToken(rawToken);
    if (!session) {
      throw new ServerError(401, "Sesión inválida o expirada. Inicia sesión nuevamente.");
    }
    if (session.profile.banned) {
      throw new ServerError(403, formatBanMessage(session.profile.banReason));
    }
    const gameState = await adminService.getGameState();
    if (!gameState.gameEnabled && !session.isAdmin) {
      throw new ServerError(503, gameState.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE);
    }
    return session;
  }

  override async onJoin(client: Client, options?: Record<string, unknown>, auth?: unknown): Promise<void> {
    if (this.state.phase !== "LOBBY_BUS") throw new ServerError(409, "El bus ya partió.");

    let session = auth as AuthenticatedSession | undefined;
    if (!session?.profile) {
      const rawToken = typeof options?.token === "string" ? options.token.trim() : "";
      const verified = rawToken ? await authService.authenticateToken(rawToken) : null;
      session = verified ?? undefined;
    }
    const profile: UserProfileRecord | undefined = session?.profile;
    if (!profile || !profile.email) {
      throw new ServerError(401, "Autenticación requerida. No se permite acceso como invitado.");
    }
    if (profile.banned) {
      throw new ServerError(403, formatBanMessage(profile.banReason));
    }
    const normalizedEmail = normalizeEmail(profile.email);
    const hasDuplicate = (): boolean =>
      [...this.state.players.values()].some(
        (p) => !p.npcModel && normalizeEmail(p.email) === normalizedEmail && p.sessionId !== client.sessionId,
      );
    if (this.joiningEmails.has(normalizedEmail) || hasDuplicate()) {
      throw new ServerError(409, "Esta cuenta institucional ya está conectada en la sala.");
    }
    this.joiningEmails.add(normalizedEmail);

    try {
      const gameState = await adminService.getGameState();
      if (!gameState.gameEnabled && !session?.isAdmin) {
        throw new ServerError(503, gameState.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE);
      }
      if (this.state.phase !== "LOBBY_BUS") {
        throw new ServerError(409, "El bus ya partió.");
      }
      if (hasDuplicate()) {
        throw new ServerError(409, "Esta cuenta institucional ya está conectada en la sala.");
      }

      const requestedDisplayName = typeof options?.displayName === "string" ? sanitizeDisplayName(options.displayName) : "";
      let activeProfile = profile;
      if (requestedDisplayName.length >= 2 && requestedDisplayName !== profile.displayName) {
        const updated = await userRepository.updateDisplayName(profile.email, requestedDisplayName);
        if (updated) activeProfile = updated;
      }

      if (this.state.phase !== "LOBBY_BUS") {
        throw new ServerError(409, "El bus ya partió.");
      }

      const player = new PlayerState(client.sessionId, activeProfile.displayName);
      player.userId = activeProfile.userId;
      player.email = activeProfile.email;
      player.matricula = activeProfile.matricula;
      player.displayName = activeProfile.displayName;
      player.level = activeProfile.level;
      player.totalXp = activeProfile.totalXp;
      player.xpIntoCurrentLevel = activeProfile.xpIntoCurrentLevel;
      player.xpForNextLevel = activeProfile.xpForNextLevel;

      const isAdmin = session?.isAdmin === true;
      if (isAdmin) this.adminSessionIds.add(client.sessionId);
      else this.adminSessionIds.delete(client.sessionId);

      const mergedAppearance = sanitizeAppearance({
        ...activeProfile.appearance,
        ...(options?.modelId !== undefined ? { modelId: options.modelId as CharacterAppearance["modelId"] } : {}),
        ...(options?.outfitId !== undefined ? { outfitId: options.outfitId as CharacterAppearance["outfitId"] } : {}),
        ...(options?.clothingColor !== undefined ? { clothingColor: options.clothingColor as CharacterAppearance["clothingColor"] } : {}),
      }, { allowExclusive: isAdmin });
      player.modelId = mergedAppearance.modelId;
      player.outfitId = mergedAppearance.outfitId;
      player.clothingColor = mergedAppearance.clothingColor;
      player.bodyType = mergedAppearance.bodyType;
      player.hairstyleId = mergedAppearance.hairstyleId;
      player.skinColor = mergedAppearance.skinColor;
      player.beardId = mergedAppearance.beardId;

      this.state.players.set(client.sessionId, player);
      this.latestInputs.set(client.sessionId, sanitizeInput(null));
      this.inputQueues.delete(client.sessionId);
      this.syncPlayersCount();
      this.syncLobbyRankedState();
      this.reassignSeats();

      void this.sendHeadToHeadSnapshot(client, activeProfile.email);
    } finally {
      this.joiningEmails.delete(normalizedEmail);
    }
  }

  private async sendHeadToHeadSnapshot(client: Client, email: string): Promise<void> {
    if (!email) return;
    try {
      const records = await userRepository.getHeadToHead(email);
      if (Object.keys(records).length === 0) return;
      client.send(SERVER_MESSAGES.HEAD_TO_HEAD_SYNC, { records, replace: true } satisfies HeadToHeadSyncPayload);
    } catch {
      // No bloquear ingreso si falla la consulta auxiliar de duelos.
    }
  }

  override async onLeave(client: Client, consented?: boolean): Promise<void> {
    const wasKicked = this.kickedSessionIds.delete(client.sessionId);
    const hasLiveTransport = Boolean((client as unknown as { ref?: unknown }).ref);
    if (
      !consented &&
      !wasKicked &&
      hasLiveTransport &&
      this.isGameplayPhase() &&
      this.state.players.has(client.sessionId) &&
      typeof this.allowReconnection === "function"
    ) {
      try {
        const reconnected = await this.allowReconnection(client, PLAYER_RECONNECT_TIMEOUT_S);
        const kickedAfterReconnect =
          this.kickedSessionIds.delete(client.sessionId) || this.kickedSessionIds.delete(reconnected.sessionId);
        const restored = this.state.players.get(reconnected.sessionId);
        if (kickedAfterReconnect) {
          if (typeof reconnected.leave === "function") {
            reconnected.leave(ROOM_CLOSE_CODES.KICKED, "Sesión finalizada por administración.");
          }
        } else if (restored) {
          const freshProfile = restored.email ? await userRepository.getUserByEmail(restored.email) : null;
          if (freshProfile?.banned) {
            const msg = formatBanMessage(freshProfile.banReason);
            reconnected.send(SERVER_MESSAGES.ERROR, { code: "BANNED", message: msg });
            if (typeof reconnected.leave === "function") reconnected.leave(ROOM_CLOSE_CODES.BANNED, msg);
          } else {
            const gameState = await adminService.getGameState();
            if (!gameState.gameEnabled && !this.isOwnerAdmin(reconnected.sessionId)) {
              const msg = gameState.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE;
              reconnected.send(SERVER_MESSAGES.ERROR, { code: "MAINTENANCE", message: msg });
              if (typeof reconnected.leave === "function") reconnected.leave(ROOM_CLOSE_CODES.MAINTENANCE, msg);
            } else {
              restored.inputReceivedAt = Date.now();
              this.inputQueues.delete(reconnected.sessionId);
              this.latestInputs.set(reconnected.sessionId, {
                ...sanitizeInput(null),
                seq: restored.lastProcessedSeq,
                yaw: restored.rotY,
              });
              void this.sendHeadToHeadSnapshot(reconnected, restored.email);
              return;
            }
          }
        }
      } catch {
        // Expiraron los 30 s sin reconexión: continuar con la limpieza completa.
      }
    }

    const leaving = this.state.players.get(client.sessionId);
    if (leaving) {
      this.releasePlayerSeat(leaving);
      const leftAlive = leaving.isAlive;
      if (this.isGameplayPhase() && leaving.isAlive) {
        const result: AttackResult = { ok: true };
        const victimPlain = this.toCombatPlayer(leaving);
        killPlayer(victimPlain, (suffix) => this.nextWorldItemId(suffix), result);
        this.applyCombatPlayer(leaving, victimPlain);
        this.placeRemains(result);
      }
      if (!leaving.npcModel && this.isGameplayPhase() && this.state.ranked && leaving.userId) {
        const allowExclusive = this.isOwnerAdmin(leaving.sessionId);
        this.leftMatchParticipants.set(leaving.sessionId, {
          userId: leaving.userId,
          email: leaving.email,
          matricula: leaving.matricula,
          sessionId: leaving.sessionId,
          username: leaving.displayName,
          teamId: leaving.teamId,
          kills: leaving.kills,
          deaths: leaving.deaths,
          pointsEarned: leaving.pointsEarned,
          revivesDone: leaving.revivesDone,
          teamsFormedCount: leaving.teamsFormedCount,
          uniqueToolsUsed: Array.from(leaving.uniqueToolsUsed),
          npcBonusXp: leaving.npcBonusXp,
          appearance: sanitizeAppearance({
            modelId: leaving.modelId as CharacterAppearance["modelId"] | undefined,
            outfitId: leaving.outfitId as CharacterAppearance["outfitId"] | undefined,
            clothingColor: leaving.clothingColor as CharacterAppearance["clothingColor"] | undefined,
            bodyType: leaving.bodyType as CharacterAppearance["bodyType"] | undefined,
            hairstyleId: leaving.hairstyleId as CharacterAppearance["hairstyleId"] | undefined,
            skinColor: leaving.skinColor as CharacterAppearance["skinColor"] | undefined,
            beardId: leaving.beardId as CharacterAppearance["beardId"] | undefined,
          }, { allowExclusive }),
          allowExclusive,
          leftAlive,
        });
      }
      const teams = this.getTeamsMap();
      const players = this.getTeamPlayersMap();
      const proposals = this.getMergeProposalsMap();
      const ready = disconnectFromTeams({ teams, players, proposals, sessionId: client.sessionId });
      this.state.players.delete(client.sessionId);
      this.access.leave(client.sessionId);
      this.syncTeamsToSchema(teams, players);
      for (const [id, record] of this.state.mergeProposals) {
        const proposal = proposals.get(id);
        if (proposal) this.applyMergeProposalPlainToState(record, proposal);
        else this.state.mergeProposals.delete(id);
      }
      for (const id of ready) this.resolveMergeProposalById(id);
    }

    releaseSeatForSession(client.sessionId, this.occupiedCampusSeats);
    this.disembarkSpawnIndex.delete(client.sessionId);
    this.adminSessionIds.delete(client.sessionId);
    this.latestInputs.delete(client.sessionId);
    this.inputQueues.delete(client.sessionId);
    this.syncPlayersCount();

    if (this.state.phase === "LOBBY_BUS") {
      this.syncLobbyRankedState();
      this.reassignSeats();
      this.tryStartFromLobby();
    } else if (this.state.phase === "BUS_TRANSIT") {
      const evalBus = evaluateBusStart(this.humanPlayers().map((p) => ({ sessionId: p.sessionId, teamId: p.teamId })));
      if (!evalBus.ok || (this.state.ranked && !evalBus.ranked)) {
        this.resetMatchToLobby();
      }
    }
    if (this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE") {
      this.checkVictoryCondition();
    }
  }

  override onDispose(): void {
    adminService.unregisterRoom(this);
    this.clearPhaseTimer();
    this.stopMovementLoop();
  }

  /* ------------------------------------------------------------------------ */
  /* Control de sala del Panel Director de Juego (ManagedRoom)                */
  /* ------------------------------------------------------------------------ */

  getConnectedPlayers(): AdminConnectedPlayer[] {
    const rid = this.roomId || ROOM_NAME;
    return this.humanPlayers().map((p) => ({
      roomId: rid,
      sessionId: p.sessionId,
      displayName: p.displayName,
      email: p.email,
      matricula: p.matricula,
      teamId: p.teamId,
      hp: p.hp,
      maxHp: p.maxHp,
      isAlive: p.isAlive,
      kills: p.kills,
    }));
  }

  broadcastAnnouncement(payload: AdminAnnouncementPayload): void {
    this.broadcast(SERVER_MESSAGES.ADMIN_ANNOUNCEMENT, payload);
  }

  kickClient(
    matcher: { readonly sessionId?: string; readonly email?: string },
    reason: string,
    code: "KICKED" | "BANNED",
    isAdminEmail: (email: string) => boolean,
  ): number {
    const targetEmail = matcher.email ? normalizeEmail(matcher.email) : "";
    const targetSession = matcher.sessionId?.trim() ?? "";
    let count = 0;

    for (const player of this.humanPlayers()) {
      const emailMatch = targetEmail.length > 0 && normalizeEmail(player.email) === targetEmail;
      const sessionMatch = targetSession.length > 0 && player.sessionId === targetSession;
      if (!emailMatch && !sessionMatch) continue;
      if (isAdminEmail(player.email)) continue;

      const client = this.clients.find((c) => c.sessionId === player.sessionId);
      if (client) {
        const closeCode = code === "BANNED" ? ROOM_CLOSE_CODES.BANNED : ROOM_CLOSE_CODES.KICKED;
        this.kickedSessionIds.add(player.sessionId);
        client.send(SERVER_MESSAGES.ERROR, { code, message: reason });
        if (typeof client.leave === "function") {
          client.leave(closeCode, reason);
        }
      }
      count += 1;
    }
    return count;
  }

  disconnectNonAdmins(reason: string, isAdminEmail: (email: string) => boolean): number {
    const victims = this.humanPlayers().filter((p) => !isAdminEmail(p.email));
    if (victims.length > 0 && this.state.ranked) {
      this.state.ranked = false;
    }
    let count = 0;
    for (const player of victims) {
      const client = this.clients.find((c) => c.sessionId === player.sessionId);
      if (client) {
        this.kickedSessionIds.add(player.sessionId);
        client.send(SERVER_MESSAGES.ERROR, { code: "MAINTENANCE", message: reason });
        if (typeof client.leave === "function") {
          client.leave(ROOM_CLOSE_CODES.MAINTENANCE, reason);
        }
      }
      count += 1;
    }
    return count;
  }

  /* ------------------------------------------------------------------------ */
  /* Handlers                                                                 */
  /* ------------------------------------------------------------------------ */

  private handleSelectSeat(client: Client, payload: Partial<SelectSeatPayload>): void {
    if (this.state.phase !== "LOBBY_BUS") return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    const seatId = typeof payload?.seatId === "string" ? payload.seatId : "";
    if (!seatId) return;

    // Solo permite seleccionar un asiento libre (o el propio).
    const takenByOther = [...this.state.players.values()].some(
      (p) => p.sessionId !== client.sessionId && p.seatId === seatId,
    );
    if (takenByOther) {
      client.send(SERVER_MESSAGES.ERROR, { code: "SEAT_TAKEN", message: "Ese asiento ya está ocupado." });
      return;
    }

    if (player.teamId || !Object.hasOwn(BUS_SEATS_BY_ID, seatId) || BUS_SEATS_BY_ID[seatId].slot !== 0) {
      client.send(SERVER_MESSAGES.ERROR, { code: "SEAT_INVALID", message: "Elige un asiento de pasillo libre como individual." });
      return;
    }

    player.seatId = seatId;
  }

  private handleToggleReady(client: Client, payload: Partial<ToggleReadyPayload> | undefined): void {
    if (this.state.phase !== "LOBBY_BUS") return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    const next = typeof payload?.ready === "boolean" ? payload.ready : !player.isReady;
    player.isReady = next;

    // Si todos están listos y hay cuórum, iniciamos automáticamente.
    this.tryStartFromLobby();
  }

  private handleStartMatchRequest(client: Client): void {
    if (this.state.phase !== "LOBBY_BUS") return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    // Marcar listo al solicitante y luego intentar iniciar.
    player.isReady = true;
    this.tryStartFromLobby(client);
  }

  private handlePlayerInput(client: Client, payload: Partial<PlayerInputPayload>): void {
    if (this.state.phase !== "PRE_PURGE" && this.state.phase !== "PURGE_ACTIVE" && this.state.phase !== "PURGE_PAUSE") {
      return;
    }
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive) return;

    const sanitized = sanitizeInput(payload);
    const previous = this.latestInputs.get(client.sessionId);
    const queue = this.inputQueues.get(client.sessionId) ?? [];
    const lastQueuedSeq = queue.length > 0 ? queue[queue.length - 1].seq : (previous?.seq ?? player.lastProcessedSeq);
    if (!Number.isSafeInteger(sanitized.seq) || sanitized.seq <= lastQueuedSeq) return;
    player.inputReceivedAt = Date.now();
    if (queue.length >= 6) {
      const mergedJump = Boolean(queue[queue.length - 1].jump || sanitized.jump);
      queue[queue.length - 1] = { ...sanitized, jump: mergedJump };
    } else {
      queue.push(sanitized);
    }
    this.inputQueues.set(client.sessionId, queue);
    this.latestInputs.set(client.sessionId, { ...sanitized, jump: sanitized.jump || !!previous?.jump });
  }

  /* ------------------------------------------------------------------------ */
  /* Flujo de fases                                                           */
  /* ------------------------------------------------------------------------ */

  private humanPlayers(): PlayerState[] {
    return [...this.state.players.values()].filter((p) => !p.npcModel);
  }

  private syncLobbyRankedState(): void {
    if (this.state.phase !== "LOBBY_BUS") return;
    const humans = this.humanPlayers().map((p) => ({ sessionId: p.sessionId, teamId: p.teamId }));
    this.state.ranked = canStartMatch(humans).ok;
  }

  private tickLobbyBusCountdown(now: number): void {
    if (this.state.phase !== "LOBBY_BUS") return;
    const humans = this.humanPlayers();
    const readyCount = humans.filter((p) => p.isReady).length;
    if (readyCount === 0) {
      this.firstReadyAt = 0;
      if (this.state.phaseEndsAt !== 0) this.state.phaseEndsAt = 0;
      return;
    }
    if (this.firstReadyAt === 0) this.firstReadyAt = now;

    if (this.state.mergeProposals.size > 0) {
      if (this.state.phaseEndsAt !== 0) this.state.phaseEndsAt = 0;
      return;
    }

    const canCountdown = shouldTriggerBusAutoCountdown({
      humans: humans.map((p) => ({ sessionId: p.sessionId, teamId: p.teamId, isReady: p.isReady })),
      firstReadyAt: this.firstReadyAt,
      now,
    });
    if (!canCountdown) {
      if (this.state.phaseEndsAt !== 0) this.state.phaseEndsAt = 0;
      return;
    }

    if (this.state.phaseEndsAt === 0) {
      this.state.phaseEndsAt = now + BUS_AUTO_START_COUNTDOWN_MS;
      this.broadcast(SERVER_MESSAGES.NOTIFICATION, {
        code: "BUS_AUTO_COUNTDOWN",
        message: "Cuenta regresiva iniciada: el bus partirá en 10 s.",
      });
    } else if (now >= this.state.phaseEndsAt) {
      this.beginBusTransit(true);
    }
  }

  private tryStartFromLobby(requester?: Client): void {
    if (this.state.phase !== "LOBBY_BUS") return;

    this.syncLobbyRankedState();
    if (this.state.mergeProposals.size) {
      this.state.phaseEndsAt = 0;
      return;
    }
    const players = this.humanPlayers();
    const evaluation = evaluateBusStart(players.map((p) => ({ sessionId: p.sessionId, teamId: p.teamId })));
    if (!evaluation.ok) {
      this.state.phaseEndsAt = 0;
      if (requester) {
        requester.send(SERVER_MESSAGES.ERROR, { code: "QUORUM_NOT_MET", message: evaluation.reason ?? "No se cumple el cuórum." });
      }
      return;
    }

    const now = Date.now();
    const readyCount = players.filter((p) => p.isReady).length;
    if (readyCount === 0) {
      this.firstReadyAt = 0;
      this.state.phaseEndsAt = 0;
      return;
    }
    if (this.firstReadyAt === 0) this.firstReadyAt = now;

    if (areAllReady(players)) {
      this.beginBusTransit(evaluation.ranked);
      return;
    }

    this.tickLobbyBusCountdown(now);
    if (requester && this.state.phase === "LOBBY_BUS") {
      requester.send(SERVER_MESSAGES.NOTIFICATION, {
        code: "WAITING_READY",
        message: this.state.phaseEndsAt > 0
          ? "Cuenta regresiva activa: el bus saldrá en 10 s."
          : "Faltan jugadores por marcar Listo.",
      });
    }
  }

  private releasePlayerSeat(player: PlayerState, nudgeForward = false): void {
    if (!player.seatedSeatId) return;
    standUpFromSeat(player, this.occupiedCampusSeats, { nudgeForward });
    this.refreshPlayerZone(player);
  }

  private handleSeatToggle(client: Client, payload: Partial<SeatTogglePayload> | undefined): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    const result = toggleSeat({
      player,
      occupiedSeats: this.occupiedCampusSeats,
      requestedSeatId: typeof payload?.seatId === "string" ? payload.seatId : undefined,
    });
    if (!result.ok) {
      client.send(SERVER_MESSAGES.ERROR, {
        code: result.code ?? "SEAT_REJECTED",
        message: result.reason ?? "No se pudo cambiar el estado del asiento.",
      });
      return;
    }

    // Limpia movimiento residual para que pulsar E al frenar no levante al instante en el siguiente tick.
    this.inputQueues.delete(client.sessionId);
    const prevInput = this.latestInputs.get(client.sessionId);
    this.latestInputs.set(client.sessionId, {
      ...sanitizeInput(null),
      seq: prevInput?.seq ?? player.lastProcessedSeq,
      yaw: player.rotY,
    });
    this.refreshPlayerZone(player);
  }

  private beginBusTransit(ranked = canStartMatch(this.humanPlayers().map((p) => ({ sessionId: p.sessionId, teamId: p.teamId }))).ok): void {
    this.clearPhaseTimer();
    void this.lock();
    this.firstReadyAt = 0;
    this.occupiedCampusSeats.clear();
    this.disembarkSpawnIndex.clear();
    this.leftMatchParticipants.clear();
    this.persistedMatchId = "";

    // Plan de desembarque secuencial uno a uno EXCLUSIVO para jugadores humanos (docentes nunca viajan en el bus).
    const humans = this.humanPlayers();
    const plan = buildDisembarkPlan(humans);
    const transitDurationMs = getTransitTotalDurationMs(plan);
    const now = Date.now();

    for (const p of this.state.players.values()) {
      p.disembarkOrder = -1;
      p.seatedSeatId = "";
    }
    for (const entry of plan) {
      const human = this.state.players.get(entry.sessionId);
      if (human && !human.npcModel) {
        human.disembarkOrder = entry.order;
        this.disembarkSpawnIndex.set(entry.sessionId, entry.spawnIndex);
      }
    }

    this.state.ranked = ranked;
    this.state.phase = "BUS_TRANSIT";
    this.state.busTransitStartedAt = now;
    this.state.phaseEndsAt = now + transitDurationMs;
    if (!this.matchId) {
      this.matchId = `match_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      this.matchStartedAt = now;
    }

    // Congelar inputs de movimiento residuales.
    this.inputQueues.clear();
    for (const key of this.latestInputs.keys()) {
      this.latestInputs.set(key, sanitizeInput(null));
    }

    this.phaseTimer = setTimeout(() => {
      this.beginPrePurge();
    }, transitDurationMs);
  }

  private beginPrePurge(): void {
    this.clearPhaseTimer();
    this.state.busTransitStartedAt = 0;
    this.occupiedCampusSeats.clear();
    this.leftMatchParticipants.clear();
    this.persistedMatchId = "";
    this.setPhase("PRE_PURGE", PRE_PURGE_MS);

    // Desplegar únicamente jugadores humanos en sus posiciones de inicio siguiendo el orden de desembarque.
    let fallbackIndex = 0;
    for (const player of this.state.players.values()) {
      if (player.npcModel) continue;
      const spawnIndex = this.disembarkSpawnIndex.get(player.sessionId) ?? fallbackIndex;
      player.applySpawn(spawnIndex);
      this.refreshPlayerZone(player);
      player.isReady = false;
      fallbackIndex += 1;
    }
    this.disembarkSpawnIndex.clear();

    this.spawnNpcs();
    this.spawnWorldLoot();
  }

  /* ------------------------------------------------------------------------ */
  /* Movimiento                                                               */
  /* ------------------------------------------------------------------------ */

  private startMovementLoop(): void {
    if (this.movementInterval) return;
    this.movementInterval = setInterval(() => {
      this.simulateMovementTickAll();
    }, MOVEMENT_TICK_MS);
  }

  private stopMovementLoop(): void {
    if (this.movementInterval) {
      clearInterval(this.movementInterval);
      this.movementInterval = null;
    }
  }

  private tickNpcs(now: number): void {
    if (this.state.phase !== "PRE_PURGE" && this.state.phase !== "PURGE_ACTIVE" && this.state.phase !== "PURGE_PAUSE") return;
    const npcs = [...this.state.players.values()].filter((p) => p.npcModel && p.isAlive);
    if (npcs.length === 0) return;
    const players = [...this.state.players.values()].filter((p) => p.isAlive);
    for (const npc of npcs) {
      // Si un docente está desarmado durante Purga/Pausa, puede recoger armas válidas (ej. CHAIR),
      // pero nunca BACKPACK ni MEDKIT (validado tanto aquí como en InventoryService).
      if (!npc.handItemId && this.state.phase !== "PRE_PURGE") {
        for (const worldItem of this.state.worldItems.values()) {
          if (isNpcForbiddenItem(worldItem.itemKey)) continue;
          const plainNpc = this.toInventoryPlayer(npc);
          const pick = pickupWorldItem(plainNpc, {
            id: worldItem.id,
            itemKey: worldItem.itemKey,
            x: worldItem.x,
            y: worldItem.y,
            z: worldItem.z,
            isBackpack: worldItem.isBackpack,
          });
          if (pick.ok) {
            this.applyInventoryPlayer(npc, plainNpc);
            this.state.worldItems.delete(worldItem.id);
            npc.pickup = true;
            npc.lastPickupAt = now;
            npc.pickupUntil = now + PICKUP_ANIMATION_MS;
            break;
          }
        }
      }

      const decision = this.npcAi.decide(npc as any, players as any, this.state.phase as any, now, this.state.worldItems.values() as any);
      this.latestInputs.set(npc.sessionId, decision.input);
      npc.inputReceivedAt = now;
      if (!decision.targetSessionId || this.state.phase !== "PURGE_ACTIVE") continue;
      const target = this.state.players.get(decision.targetSessionId);
      if (!target || !target.isAlive) continue;
      const attackerRecruited = isNpcRecruited(npc.teamId);
      const targetRecruited = isNpcRecruited(target.teamId);
      if (npc.teamId && npc.teamId === target.teamId) continue;
      if (!attackerRecruited && target.npcModel && !targetRecruited) continue;
      // Alinea yaw antes de validar el cono de ataque (tickNpcs corre antes de simulateMovementTickAll).
      npc.rotY = decision.input.yaw;
      const attackerPlain = this.toCombatPlayer(npc);
      const targetPlain = this.toCombatPlayer(target);
      const result = performAttack({
        phase: this.state.phase,
        attacker: attackerPlain,
        target: targetPlain,
        now,
        throwStone: false,
        nextDroppedItemId: (suffix) => this.nextWorldItemId(suffix),
      });
      if (!result.ok) continue;
      this.applyCombatPlayer(npc, attackerPlain);
      npc.animState = "attack";
      if (result.dodged) {
        const dodgedClient = this.clients.find((c) => c.sessionId === target.sessionId);
        this.feedback(dodgedClient, "pickup", 0, "¡Esquivado!");
        continue;
      }
      const wasHealing = target.healingUntil > 0;
      this.applyCombatPlayer(target, targetPlain);
      const targetClient = this.clients.find((c) => c.sessionId === target.sessionId);
      if ((result.damage ?? 0) > 0) {
        this.releasePlayerSeat(target);
        target.hit = true;
        target.lastHitAt = now;
        target.heavyHit = result.heavyHit === true;
        target.hitUntil = now + HIT_ANIMATION_MS;
      }
      this.feedback(targetClient, "damage", result.damage);
      if (wasHealing && !target.healingUntil && !result.killed) {
        targetClient?.send(SERVER_MESSAGES.ERROR, { code: "MEDKIT_INTERRUPTED", message: "Curación interrumpida por daño." });
      }
      if (!result.killed) continue;
      this.releasePlayerSeat(target);
      target.dead = true;
      target.diedMoving = target.wasMoving;
      target.animState = "dead";
      this.placeRemains(result);
      this.latestInputs.delete(target.sessionId);
      this.inputQueues.delete(target.sessionId);
      this.broadcast(SERVER_MESSAGES.KILL_FEED, {
        kind: "kill", actor: npc.displayName, target: target.displayName, itemId: npc.handItemId, at: now,
      } as KillFeedPayload);
      this.checkVictoryCondition();
      if ((this.state.phase as string) === "MATCH_END") return;
    }
  }

  private simulateMovementTickAll(): void {
    if (this.state.mergeProposals.size) this.resolveExpiredMergeProposals();
    if (this.state.phase === "LOBBY_BUS") {
      this.tickLobbyBusCountdown(Date.now());
      return;
    }
    if (this.state.phase !== "PRE_PURGE" && this.state.phase !== "PURGE_ACTIVE" && this.state.phase !== "PURGE_PAUSE") {
      return;
    }

    const now = Date.now();
    // Fallback de avance de fase por si el timeout no disparo (seguridad)
    if (this.state.phaseEndsAt > 0 && now >= this.state.phaseEndsAt && (this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE")) {
      this.advancePhase();
    }
    this.tickNpcs(now);

    for (const player of this.state.players.values()) {
      player.dead = !player.isAlive;
      if (!player.isAlive) continue;
      const isNpc = !!player.npcModel;
      const queue = !isNpc ? this.inputQueues.get(player.sessionId) : undefined;
      const queued = queue?.shift();
      const last = this.latestInputs.get(player.sessionId);
      const input = isNpc
        ? (last ?? { ...sanitizeInput(null), seq: player.lastProcessedSeq, yaw: player.rotY })
        : queued
          ? queued
          : (last && now - player.inputReceivedAt <= INPUT_TIMEOUT_MS
            ? last : { ...sanitizeInput(null), seq: player.lastProcessedSeq, yaw: player.rotY });
      if (!isNpc) {
        if (queued) {
          this.latestInputs.set(player.sessionId, { ...queued, jump: false });
        } else if (last?.jump) {
          this.latestInputs.set(player.sessionId, { ...last, jump: false });
        }
      }

      const dodging = !isNpc && player.dodgeUntil > now;
      player.dodge = dodging;

      // Si el jugador está sentado en un SEAT_POINT del campus:
      // - Al moverse o saltar, se levanta automáticamente liberando el asiento.
      // - Mientras permanece quieto, se mantiene anclado al asiento sin que muebles cercanos lo expulsen.
      if (player.seatedSeatId) {
        const wantsToMove = !isNpc && (Math.abs(input.moveX) > 0 || Math.abs(input.moveZ) > 0 || input.jump);
        if (wantsToMove || dodging) {
          this.releasePlayerSeat(player, true);
          player.lastProcessedSeq = input.seq;
          continue;
        } else {
          player.crouch = false;
          player.wasMoving = false;
          player.hit = now < player.hitUntil;
          player.pickup = now < player.pickupUntil;
          player.lastProcessedSeq = input.seq;
          player.animState = "seated";
          continue;
        }
      }

      let stepDist = 0;
      let running = false;

      if (dodging) {
        const dashStep = DODGE_SPEED_MPS * MOVEMENT_TICK_S;
        const resolved = resolveCampusCollisions(
          player.x + player.dodgeDirX * dashStep,
          player.y,
          player.z + player.dodgeDirZ * dashStep,
          PLAYER_RADIUS,
          PLAYER_HEIGHT,
        );
        const bounded = clampToMapBounds(resolved.x, resolved.z);
        stepDist = Math.hypot(bounded.x - player.x, bounded.z - player.z);
        const floorY = resolveWalkableGroundY(bounded.x, player.y, bounded.z);
        const nextVelY = player.y > floorY + 0.02 || !player.grounded
          ? player.velocityY - GRAVITY_MPS2 * MOVEMENT_TICK_S
          : 0;
        const rawNextY = player.y + nextVelY * MOVEMENT_TICK_S;
        if (rawNextY <= floorY + 0.02) {
          player.y = floorY;
          player.velocityY = 0;
          player.grounded = true;
        } else {
          player.y = rawNextY;
          player.velocityY = nextVelY;
          player.grounded = false;
        }
        player.x = bounded.x;
        player.z = bounded.z;
        player.crouch = false;
        player.lastProcessedSeq = input.seq;
        this.refreshPlayerZone(player);
      } else {
        const result = simulateMovementTick(player, input);
        stepDist = Math.hypot(result.x - player.x, result.z - player.z);
        const stepSpeed = stepDist / MOVEMENT_TICK_S;
        const crouched = !isNpc && input.crouch === true && result.grounded && !player.healingUntil;
        player.crouch = crouched;
        running = !crouched && (input.sprint || stepSpeed > WALK_SPEED_MPS * 1.05);
        applyMovementResult(player, result, input.seq);
      }

      const moving = stepDist > 0.001;
      player.wasMoving = moving;
      player.hit = now < player.hitUntil;
      player.pickup = now < player.pickupUntil;

      if (player.healingUntil) {
        const med = this.toMedkitPlayer(player);
        const medResult = tickMedkitHealing(med, now);
        const healed = med.hp - player.hp;
        this.applyMedkitPlayer(player, med);
        const client = this.clients.find((c) => c.sessionId === player.sessionId);
        if (medResult.completed) this.feedback(client, "heal", healed);
        else if (!medResult.ok && medResult.reason) {
          this.feedback(client, "miss", 0, medResult.reason);
          client?.send(SERVER_MESSAGES.ERROR, { code: "MEDKIT_CANCELLED", message: medResult.reason });
        }
      }
      const attackAnimMs = player.attackStyle === "magic_area"
        ? OWNER_AREA_ATTACK_ANIM_MS
        : isItemId(player.handItemId)
          ? Math.min(900, Math.max(ATTACK_ANIMATION_MS, Math.round(getItemDefinition(player.handItemId).cooldownMs * 0.6)))
          : player.attackStyle === "magic_unarmed"
            ? Math.round(OWNER_MAGIC_ATTACK_COOLDOWN_MS * 0.72)
            : ATTACK_ANIMATION_MS;
      const walkingBack = moving && !running && !player.crouch && input.moveZ < -0.15 && Math.abs(input.moveX) < 0.65;
      const injured = player.hp / Math.max(1, player.maxHp) <= INJURED_HP_RATIO;

      player.animState = player.healingUntil ? "heal"
        : dodging ? "dodge"
        : now - player.lastAttackAt < attackAnimMs ? "attack"
        : player.hit ? "hit"
        : player.pickup ? "pickup"
        : player.crouch ? (moving ? "crouch_walk" : "crouch_idle")
        : moving ? (running ? "run" : walkingBack ? (injured ? "walk_back_injured" : "walk_back") : "walk")
        : "idle";
    }
  }

  private refreshPlayerZone(player: PlayerState): void {
    const zone = getAudioZoneForPosition(player.x, player.y, player.z);
    player.zoneId = zone.id;
    player.inInfirmary = isInsideInfirmary(player.x, player.y, player.z);
  }

  /* ------------------------------------------------------------------------ */
  /* Fase 2: Inventario / Loot                                                */
  /* ------------------------------------------------------------------------ */

  private spawnNpcs(): void {
    if ([...this.state.players.values()].some((p) => !!p.npcModel)) return;
    this.npcAi.clear();
    const dynamicSpawns = selectDynamicNpcSpawns(this.previousNpcSpawns);
    const rotatedWeapons = selectRotatedNpcWeapons(this.previousNpcWeapons);
    const nextNpcSpawns = new Map<NpcModel, string>();
    const nextNpcWeapons = new Map<NpcModel, ItemId>();
    for (const model of NPC_MODELS) {
      const def = NPC_CATALOG[model];
      const stats = npcStats(model, false);
      const spawn = dynamicSpawns.get(model) ?? def.spawn;
      const pickedWeapon = rotatedWeapons.get(model) ?? def.weapon;
      const weaponId = isNpcForbiddenItem(pickedWeapon) ? def.weapon : pickedWeapon;
      const npc = new PlayerState(`npc:${model}`, def.displayName);
      npc.npcModel = model;
      npc.displayName = def.displayName;
      npc.animState = "idle";
      npc.zoneId = "AUDIO_ZONE_EXTERIOR";
      npc.x = spawn.x;
      npc.y = spawn.y;
      npc.z = spawn.z;
      npc.rotY = 0;
      npc.hp = stats.hp;
      npc.maxHp = stats.hp;
      npc.isAlive = true;
      npc.handItemId = weaponId;
      npc.npcBonusXp = 0;
      nextNpcSpawns.set(model, spawnPointKey(spawn));
      nextNpcWeapons.set(model, weaponId);
      // NPCs no cuentan en lobby/ready; aparecen desplegados en campus.
      this.state.players.set(npc.sessionId, npc);
      this.latestInputs.set(npc.sessionId, sanitizeInput(null));
      this.refreshPlayerZone(npc);
    }
    this.previousNpcSpawns = nextNpcSpawns;
    this.previousNpcWeapons = nextNpcWeapons;
    this.syncPlayersCount();
  }

  private spawnWorldLoot(): void {
    // Idempotente por partida: solo si no hay loot.
    if (this.state.worldItems.size > 0) return;
    const activeNpcCount = [...this.state.players.values()].filter((p) => Boolean(p.npcModel) && p.isAlive).length;
    const loot = generateWorldLoot(this.humanPlayers().length, {
      previousMatchSpawns: this.previousMatchSpawns,
      activeNpcCount,
    });
    const nextSpawns = new Map<string, string>();
    for (const item of loot) {
      this.state.worldItems.set(item.id, new WorldItemState(item.id, item.itemKey, item.x, item.y, item.z, item.isBackpack));
      nextSpawns.set(spawnPointKey(item), item.itemKey);
    }
    this.previousMatchSpawns = nextSpawns;
  }

  private handlePickupItem(client: Client, payload: Partial<PickupItemPayload>): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive || player.healingUntil) return;
    const worldItemId = typeof payload?.worldItemId === "string" ? payload.worldItemId : "";
    if (!worldItemId) return;
    const worldItem = this.state.worldItems.get(worldItemId);
    if (!worldItem) {
      client.send(SERVER_MESSAGES.ERROR, { code: "ITEM_NOT_FOUND", message: "Ese objeto ya no está disponible." });
      return;
    }

    const plainPlayer = this.toInventoryPlayer(player);
    const result = pickupWorldItem(
      plainPlayer,
      { id: worldItem.id, itemKey: worldItem.itemKey, x: worldItem.x, y: worldItem.y, z: worldItem.z, isBackpack: worldItem.isBackpack },
      { equipBackpack: payload.equipBackpack === true },
    );

    if (!result.ok) {
      client.send(SERVER_MESSAGES.ERROR, { code: "PICKUP_REJECTED", message: result.reason ?? "No se pudo recoger." });
      return;
    }

    this.applyInventoryPlayer(player, plainPlayer);
    this.state.worldItems.delete(worldItemId);
    const now = Date.now();
    player.pickup = true;
    player.lastPickupAt = now;
    player.pickupUntil = now + PICKUP_ANIMATION_MS;
    player.animState = "pickup";
    if (isItemId(worldItem.itemKey)) this.feedback(client, "pickup", 0, getItemDefinition(worldItem.itemKey).name);
  }

  private handleEquipBackpackFromHand(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive || player.healingUntil) return;
    const plain = this.toInventoryPlayer(player);
    const result = equipBackpackFromHand(plain);
    if (!result.ok) {
      client.send(SERVER_MESSAGES.ERROR, { code: "BACKPACK_EQUIP_REJECTED", message: result.reason ?? "No se pudo equipar la mochila." });
      return;
    }
    this.applyInventoryPlayer(player, plain);
  }

  private handleSwapHand(client: Client, payload: Partial<SwapHandWithSlotPayload>): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive || player.healingUntil) return;
    const slotKind = payload?.slotKind;
    if (slotKind !== "pocket" && slotKind !== "backpack_weapon" && slotKind !== "backpack_medkit") return;
    const slotIndex = typeof payload.slotIndex === "number" ? payload.slotIndex : 0;
    const plain = this.toInventoryPlayer(player);
    const result = swapHandWithSlot(plain, slotKind, slotIndex);
    if (!result.ok) {
      client.send(SERVER_MESSAGES.ERROR, { code: "SWAP_REJECTED", message: result.reason ?? "No se pudo intercambiar." });
      return;
    }
    this.applyInventoryPlayer(player, plain);
  }

  private handleDropActiveItem(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive || player.healingUntil) return;
    const plain = this.toInventoryPlayer(player);
    this.lootSeq += 1;
    const result = dropActiveItem(plain, `drop_${this.lootSeq}_${client.sessionId.slice(0, 4)}`);
    if (!result.ok || !result.value) {
      client.send(SERVER_MESSAGES.ERROR, { code: "DROP_REJECTED", message: result.reason ?? "No se pudo soltar." });
      return;
    }
    this.applyInventoryPlayer(player, plain);
    const d = result.value;
    this.state.worldItems.set(d.id, new WorldItemState(d.id, d.itemKey, d.x, d.y, d.z, d.isBackpack));
  }

  private toInventoryPlayer(player: PlayerState) {
    return {
      sessionId: player.sessionId,
      npcModel: player.npcModel,
      x: player.x,
      y: player.y,
      z: player.z,
      rotY: player.rotY,
      handItemId: player.handItemId,
      pocketItemId: player.pocketItemId,
      hasBackpack: player.hasBackpack,
      backpackWeapons: Array.from(player.backpackWeapons),
      backpackMedkits: player.backpackMedkits,
    };
  }

  private applyInventoryPlayer(player: PlayerState, plain: ReturnType<PurgeRoom["toInventoryPlayer"]>): void {
    player.handItemId = plain.handItemId;
    player.pocketItemId = plain.pocketItemId;
    player.hasBackpack = plain.hasBackpack;
    player.backpackMedkits = plain.backpackMedkits;
    player.backpackWeapons = new ArraySchema<string>(...plain.backpackWeapons);
  }

  private isGameplayPhase(): boolean {
    return this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE";
  }

  /* ------------------------------------------------------------------------ */
  /* Fase 3: Combate / Botiquines                                             */
  /* ------------------------------------------------------------------------ */

  private feedback(client: Client | undefined, kind: CombatFeedbackPayload["kind"], amount = 0, message = ""): void {
    client?.send(SERVER_MESSAGES.COMBAT_FEEDBACK, { kind, amount, message, at: Date.now() } satisfies CombatFeedbackPayload);
  }

  private placeRemains(result: AttackResult): void {
    const c = result.corpse;
    if (c) this.state.corpses.set(c.id, new CorpseState(c.id, c.playerSessionId, c.displayName, c.x, c.y, c.z, c.rotY, c));
    for (const d of result.droppedItems ?? []) {
      this.state.worldItems.set(d.id, new WorldItemState(d.id, d.itemKey, d.x, d.y, d.z, d.isBackpack));
    }
  }

  private handleDodgeIntent(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive) return;
    if (!player.grounded) {
      client.send(SERVER_MESSAGES.ERROR, { code: "DODGE_REJECTED", message: "Debes estar en el suelo para esquivar." });
      return;
    }
    const now = Date.now();
    if (player.healingUntil > 0) {
      client.send(SERVER_MESSAGES.ERROR, { code: "DODGE_REJECTED", message: "Cancela la curación para esquivar." });
      return;
    }
    if (now < player.dodgeReadyAt) {
      const secs = Math.max(1, Math.ceil((player.dodgeReadyAt - now) / 1000));
      client.send(SERVER_MESSAGES.ERROR, { code: "DODGE_COOLDOWN", message: `Esquive en enfriamiento (${secs} s).` });
      return;
    }
    this.releasePlayerSeat(player, true);
    player.dodge = true;
    player.crouch = false;
    player.dodgeUntil = now + DODGE_DURATION_MS;
    player.dodgeReadyAt = now + DODGE_COOLDOWN_MS;
    // Desplazamiento corto hacia atrás según la orientación actual (coincide con Dodging Back).
    player.dodgeDirX = Math.sin(player.rotY);
    player.dodgeDirZ = Math.cos(player.rotY);
    player.animState = "dodge";
  }

  private handleOwnerAreaAttack(client: Client): void {
    const attacker = this.state.players.get(client.sessionId);
    if (!attacker || !attacker.isAlive) return;
    const allowExclusive = this.hasExclusiveActive(attacker);
    const now = Date.now();

    const attackerPlain = this.toCombatPlayer(attacker);
    const targetPlains: CombatPlayerLike[] = [];
    for (const p of this.state.players.values()) {
      if (p.sessionId !== attacker.sessionId && p.isAlive) {
        targetPlains.push(this.toCombatPlayer(p));
      }
    }

    const outcome = performOwnerAreaAttack({
      phase: this.state.phase,
      attacker: attackerPlain,
      targets: targetPlains,
      now,
      allowExclusive,
      nextDroppedItemId: (suffix) => this.nextWorldItemId(suffix),
    });

    if (!outcome.ok) {
      client.send(SERVER_MESSAGES.ERROR, {
        code: outcome.code ?? "AREA_ATTACK_REJECTED",
        message: outcome.reason ?? "No se pudo ejecutar la onda expansiva.",
      });
      return;
    }

    this.applyCombatPlayer(attacker, attackerPlain);
    this.releasePlayerSeat(attacker, true);
    attacker.attackStyle = "magic_area";
    attacker.animState = "attack";

    let totalDealt = 0;
    for (const hit of outcome.hits) {
      const target = this.state.players.get(hit.target.sessionId);
      if (!target) continue;
      const targetClient = this.clients.find((c) => c.sessionId === target.sessionId);
      if (hit.dodged) {
        this.feedback(targetClient, "pickup", 0, "¡Esquivaste la onda!");
        continue;
      }
      const wasHealing = target.healingUntil > 0;
      this.releasePlayerSeat(target);
      this.applyCombatPlayer(target, hit.target);
      target.x = hit.target.x;
      target.z = hit.target.z;
      this.refreshPlayerZone(target);
      totalDealt += hit.damage;
      if (hit.damage > 0) {
        target.hit = true;
        target.lastHitAt = now;
        target.heavyHit = hit.heavyHit;
        target.hitUntil = now + HIT_ANIMATION_MS;
      }
      this.feedback(targetClient, "damage", hit.damage);
      if (wasHealing && !target.healingUntil && !hit.killed) {
        targetClient?.send(SERVER_MESSAGES.ERROR, { code: "MEDKIT_INTERRUPTED", message: "Curación interrumpida por daño." });
      }
      if (!hit.killed) continue;
      target.dead = true;
      target.diedMoving = target.wasMoving;
      target.animState = "dead";
      this.placeRemains(hit.result);
      awardKill(attacker, this.state.teams, this.state.players);
      if (this.state.ranked && !attacker.npcModel && !target.npcModel && attacker.email && target.email) {
        const killerEmail = normalizeEmail(attacker.email);
        const victimEmail = normalizeEmail(target.email);
        void userRepository.recordHeadToHeadKill(killerEmail, victimEmail).then((updated) => {
          if (!updated) return;
          client.send(SERVER_MESSAGES.HEAD_TO_HEAD_SYNC, {
            records: { [victimEmail]: updated.killer },
          } satisfies HeadToHeadSyncPayload);
          targetClient?.send(SERVER_MESSAGES.HEAD_TO_HEAD_SYNC, {
            records: { [killerEmail]: updated.victim },
          } satisfies HeadToHeadSyncPayload);
        }).catch(() => {});
      }
      this.latestInputs.delete(target.sessionId);
      this.inputQueues.delete(target.sessionId);
      this.broadcast(SERVER_MESSAGES.KILL_FEED, {
        kind: "kill", actor: attacker.displayName, target: target.displayName, itemId: "", at: now,
      } satisfies KillFeedPayload);
    }

    if (totalDealt > 0) this.feedback(client, "hit", totalDealt);
    else this.feedback(client, "miss", 0, "Onda expansiva activada.");
    this.checkVictoryCondition();
  }

  private handleAttackIntent(client: Client, payload: AttackIntentPayload): void {
    const attacker = this.state.players.get(client.sessionId);
    if (!attacker || !attacker.isAlive || !this.isGameplayPhase()) return;
    this.releasePlayerSeat(attacker, true);
    const itemId = attacker.handItemId;
    const throwStone = payload?.throwStone === true;
    if (!throwStone && itemId === "MEDKIT") {
      this.handleUseMedkitStart(client);
      return;
    }
    const explicit = payload?.targetSessionId;
    if (explicit !== undefined && (typeof explicit !== "string" || !explicit)) return;
    const allowUnarmedMagic = this.hasExclusiveActive(attacker);
    const attackerForResolve = Object.assign(this.toCombatPlayer(attacker), { allowUnarmedMagic });
    const target = resolveAttackTarget(attackerForResolve, this.state.players.values(), explicit, throwStone);
    if (explicit && !target) return this.feedback(client, "miss", 0, "Objetivo no disponible.");

    const now = Date.now();
    const attackerPlain = attackerForResolve;
    const targetPlain = target ? this.toCombatPlayer(target) : null;
    const result = performAttack({
      phase: this.state.phase, attacker: attackerPlain, target: targetPlain, now, throwStone,
      nextDroppedItemId: (suffix) => this.nextWorldItemId(suffix),
    });
    if (!result.ok) return this.feedback(client, "miss", 0, result.reason ?? "Sin impacto.");

    this.applyCombatPlayer(attacker, attackerPlain);
    attacker.attackStyle = result.attackStyle ?? "melee";
    attacker.animState = "attack";
    const d = result.thrownWorldItem;
    if (d) {
      this.state.worldItems.set(d.id, new WorldItemState(d.id, d.itemKey, d.x, d.y, d.z, d.isBackpack));
      this.broadcast(SERVER_MESSAGES.PROJECTILE, {
        worldItemId: d.id, itemId, from: { x: attacker.x, y: attacker.y + 1.3, z: attacker.z },
        to: { x: d.x, y: d.y, z: d.z },
      } satisfies ProjectilePayload);
    }
    if (!target || !targetPlain) return this.feedback(client, "miss", 0, result.reason);
    const targetClient = this.clients.find((c) => c.sessionId === target.sessionId);
    if (result.dodged) {
      this.feedback(client, "miss", 0, result.reason ?? "El objetivo esquivó el ataque.");
      this.feedback(targetClient, "pickup", 0, "¡Esquivado!");
      return;
    }
    const wasHealing = target.healingUntil > 0;
    if ((result.damage ?? 0) > 0 || result.killed) {
      this.releasePlayerSeat(target);
    }
    this.applyCombatPlayer(target, targetPlain);
    if ((result.damage ?? 0) > 0) {
      target.hit = true;
      target.lastHitAt = now;
      target.heavyHit = result.heavyHit === true;
      target.hitUntil = now + HIT_ANIMATION_MS;
    }
    this.feedback(client, "hit", result.damage);
    this.feedback(targetClient, "damage", result.damage);
    if (wasHealing && !target.healingUntil && !result.killed) {
      targetClient?.send(SERVER_MESSAGES.ERROR, { code: "MEDKIT_INTERRUPTED", message: "Curación interrumpida por daño." });
    }
    if (!result.killed) return;

    target.dead = true;
    target.diedMoving = target.wasMoving;
    target.animState = "dead";
    this.placeRemains(result);
    awardKill(attacker, this.state.teams, this.state.players);
    if (this.state.ranked && !attacker.npcModel && !target.npcModel && attacker.email && target.email) {
      const killerEmail = normalizeEmail(attacker.email);
      const victimEmail = normalizeEmail(target.email);
      void userRepository.recordHeadToHeadKill(killerEmail, victimEmail).then((updated) => {
        if (!updated) return;
        client.send(SERVER_MESSAGES.HEAD_TO_HEAD_SYNC, {
          records: { [victimEmail]: updated.killer },
        } satisfies HeadToHeadSyncPayload);
        targetClient?.send(SERVER_MESSAGES.HEAD_TO_HEAD_SYNC, {
          records: { [killerEmail]: updated.victim },
        } satisfies HeadToHeadSyncPayload);
      }).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[${ROOM_NAME}] Error actualizando headToHead: ${message}`);
      });
    }
    this.latestInputs.delete(target.sessionId);
    this.inputQueues.delete(target.sessionId);
    this.broadcast(SERVER_MESSAGES.KILL_FEED, {
      kind: "kill", actor: attacker.displayName, target: target.displayName, itemId, at: now,
    } satisfies KillFeedPayload);
    this.checkVictoryCondition();
  }

  private handleUseMedkitStart(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    this.releasePlayerSeat(player, true);
    const plain = this.toMedkitPlayer(player);
    const result = startMedkitUse(plain, Date.now(), this.state.phase);
    this.applyMedkitPlayer(player, plain);
    if (!result.ok) {
      client.send(SERVER_MESSAGES.ERROR, { code: "MEDKIT_START_REJECTED", message: result.reason ?? "No se pudo usar botiquín." });
      return;
    }
    this.inputQueues.delete(client.sessionId);
    const prevInput = this.latestInputs.get(client.sessionId);
    // Limpia movimiento residual en caché para que pulsar H justo al frenar no cancele la curación en el primer tick.
    this.latestInputs.set(client.sessionId, {
      ...sanitizeInput(null),
      seq: prevInput?.seq ?? player.lastProcessedSeq,
      yaw: prevInput?.yaw ?? player.rotY,
    });
    player.animState = "heal";
  }

  private handleUseMedkitCancel(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    const plain = this.toMedkitPlayer(player);
    const result = cancelMedkitUse(plain);
    this.applyMedkitPlayer(player, plain);
    if (result.ok) {
      player.animState = "idle";
      client.send(SERVER_MESSAGES.NOTIFICATION, { code: "MEDKIT_CANCELLED", message: "Curación cancelada." });
    }
  }

  private handleGiveMedkit(client: Client, payload: Partial<GiveMedkitPayload>): void {
    if (!this.isGameplayPhase()) return;
    const donor = this.state.players.get(client.sessionId);
    if (!donor) return;
    const targetId = typeof payload?.targetSessionId === "string" ? payload.targetSessionId : "";
    const receiver = targetId ? this.state.players.get(targetId) : null;
    if (!receiver) {
      client.send(SERVER_MESSAGES.ERROR, { code: "TARGET_NOT_FOUND", message: "Jugador objetivo no encontrado." });
      return;
    }
    const donorPlain = this.toMedkitPlayer(donor);
    const receiverPlain = this.toMedkitPlayer(receiver);
    const result = giveMedkit({ donor: donorPlain, receiver: receiverPlain, now: Date.now(), phase: this.state.phase });
    if (!result.ok) {
      client.send(SERVER_MESSAGES.ERROR, { code: "GIVE_MEDKIT_REJECTED", message: result.reason ?? "No se pudo entregar botiquín." });
      return;
    }
    this.applyMedkitPlayer(donor, donorPlain);
    this.applyMedkitPlayer(receiver, receiverPlain);
    client.send(SERVER_MESSAGES.NOTIFICATION, { code: "MEDKIT_GIVEN", message: `Entregaste un botiquín a ${receiver.displayName}.` });
    const targetClient = this.clients.find((cc) => cc.sessionId === receiver.sessionId);
    targetClient?.send(SERVER_MESSAGES.NOTIFICATION, { code: "MEDKIT_RECEIVED", message: `${donor.displayName} te entregó un botiquín.` });
  }

  private handleDebugStartPurge(client: Client): void {
    // Compat: adelanta a PURGE_ACTIVE desde PRE_PURGE
    if (this.state.phase !== "PRE_PURGE") {
      client.send(SERVER_MESSAGES.ERROR, { code: "DEBUG_PHASE", message: "Solo puedes activar la purga desde PRE_PURGE." });
      return;
    }
    this.setPhase("PURGE_ACTIVE", getPhaseDurationMs("PURGE_ACTIVE"));
  }

  private handleDebugSkipPhase(client: Client): void {
    if (this.state.phase === "MATCH_END" || this.state.phase === "LOBBY_BUS" || this.state.phase === "BUS_TRANSIT") {
      client.send(SERVER_MESSAGES.ERROR, { code: "DEBUG_PHASE", message: "No se puede adelantar esta fase." });
      return;
    }
    this.advancePhase();
  }

  private nextWorldItemId(suffix: string): string {
    this.lootSeq += 1;
    return `world_${this.lootSeq}_${suffix}`;
  }

  private getLeaderLevel(player: PlayerState): number {
    if (!player.npcModel || !isNpcRecruited(player.teamId)) return 1;
    const team = this.state.teams.get(player.teamId);
    if (team) {
      for (const id of team.memberSessionIds) {
        const member = this.state.players.get(id);
        if (member?.isAlive && !member.npcModel) return member.level;
      }
    }
    for (const member of this.state.players.values()) {
      if (member.isAlive && !member.npcModel && member.teamId === player.teamId) return member.level;
    }
    return 1;
  }

  private toCombatPlayer(player: PlayerState): CombatPlayerLike {
    return {
      sessionId: player.sessionId,
      displayName: player.displayName,
      x: player.x,
      y: player.y,
      z: player.z,
      rotY: player.rotY,
      hp: player.hp,
      maxHp: player.maxHp,
      isAlive: player.isAlive,
      lastAttackAt: player.lastAttackAt,
      attackReadyAt: player.attackReadyAt,
      healingUntil: player.healingUntil,
      kills: player.kills,
      deaths: player.deaths,
      uniqueToolsUsed: Array.from(player.uniqueToolsUsed),
      handItemId: player.handItemId,
      pocketItemId: player.pocketItemId,
      hasBackpack: player.hasBackpack,
      backpackWeapons: Array.from(player.backpackWeapons),
      backpackMedkits: player.backpackMedkits,
      modelId: player.modelId,
      outfitId: player.outfitId,
      clothingColor: player.clothingColor,
      bodyType: player.bodyType,
      hairstyleId: player.hairstyleId,
      skinColor: player.skinColor,
      beardId: player.beardId,
      teamId: player.teamId,
      immunityUntil: player.immunityUntil,
      pointsEarned: player.pointsEarned,
      npcModel: (player.npcModel || "") as NpcModel | "",
      npcBonusXp: player.npcBonusXp,
      leaderLevel: this.getLeaderLevel(player),
      allowUnarmedMagic: this.hasExclusiveActive(player),
      comboStep: player.comboStep,
      dodgeUntil: player.dodgeUntil,
      areaAttackReadyAt: player.areaAttackReadyAt,
      lastAreaAttackAt: player.lastAreaAttackAt,
      wasMoving: player.wasMoving,
    };
  }

  private applyCombatPlayer(player: PlayerState, plain: CombatPlayerLike): void {
    player.hp = plain.hp;
    player.maxHp = plain.maxHp;
    player.isAlive = plain.isAlive;
    player.dead = !plain.isAlive;
    player.lastAttackAt = plain.lastAttackAt;
    player.attackReadyAt = plain.attackReadyAt;
    player.kills = plain.kills;
    player.deaths = plain.deaths;
    player.healingUntil = plain.healingUntil;
    player.uniqueToolsUsed = new ArraySchema<string>(...plain.uniqueToolsUsed);
    player.handItemId = plain.handItemId;
    player.pocketItemId = plain.pocketItemId;
    player.hasBackpack = plain.hasBackpack;
    player.backpackMedkits = plain.backpackMedkits;
    player.backpackWeapons = new ArraySchema<string>(...plain.backpackWeapons);
    player.npcBonusXp = plain.npcBonusXp ?? player.npcBonusXp;
    player.comboStep = plain.comboStep ?? player.comboStep;
    player.areaAttackReadyAt = plain.areaAttackReadyAt ?? player.areaAttackReadyAt;
    player.lastAreaAttackAt = plain.lastAreaAttackAt ?? player.lastAreaAttackAt;
  }

  private toMedkitPlayer(player: PlayerState): MedkitPlayerLike {
    return {
      teamId: player.teamId,
      sessionId: player.sessionId,
      npcModel: player.npcModel,
      x: player.x,
      y: player.y,
      z: player.z,
      hp: player.hp,
      maxHp: player.maxHp,
      isAlive: player.isAlive,
      healingUntil: player.healingUntil,
      healingStartX: player.healingStartX,
      healingStartY: player.healingStartY,
      healingStartZ: player.healingStartZ,
      grounded: player.grounded,
      handItemId: player.handItemId,
      pocketItemId: player.pocketItemId,
      hasBackpack: player.hasBackpack,
      backpackMedkits: player.backpackMedkits,
    };
  }

  private applyMedkitPlayer(player: PlayerState, plain: MedkitPlayerLike): void {
    player.hp = plain.hp;
    player.maxHp = plain.maxHp;
    player.isAlive = plain.isAlive;
    player.healingUntil = plain.healingUntil;
    player.healingStartX = plain.healingStartX;
    player.healingStartY = plain.healingStartY ?? player.healingStartY;
    player.healingStartZ = plain.healingStartZ;
    player.handItemId = plain.handItemId;
    player.pocketItemId = plain.pocketItemId;
    player.hasBackpack = plain.hasBackpack;
    player.backpackMedkits = plain.backpackMedkits;
  }

  /* ------------------------------------------------------------------------ */
  /* Fase 4: Equipos / Revivir / Ciclo / Victoria                            */
  /* ------------------------------------------------------------------------ */

  private groupFreeNpcsForPurge(): void {
    const players = this.getTeamPlayersMap();
    const teams = this.getTeamsMap();
    const stale: string[] = [];
    this.state.mergeProposals.forEach((prop, id) => {
      if (proposalHasNpc(prop, players)) stale.push(id);
    });
    for (const id of stale) this.state.mergeProposals.delete(id);

    if (stale.length > 0) {
      const remainingProposals = this.getMergeProposalsMap();
      pruneIncompleteTeams(teams, players, remainingProposals);
    }
    groupFreeNpcsIntoTeam(teams, players);
    this.syncTeamsToSchema(teams, players);
  }

  private setPhase(phase: "PRE_PURGE" | "PURGE_ACTIVE" | "PURGE_PAUSE" | "MATCH_END", durationMs: number): void {
    this.clearPhaseTimer();
    this.state.phase = phase;
    this.state.phaseEndsAt = durationMs > 0 ? Date.now() + durationMs : 0;
    if (phase === "PURGE_ACTIVE") {
      this.state.purgeCycleCount += 1;
      this.groupFreeNpcsForPurge();
    }
    if (phase !== "MATCH_END" && durationMs > 0) {
      this.phaseTimer = setTimeout(() => this.advancePhase(), durationMs);
    }
  }

  private advancePhase(): void {
    if (this.state.phase === "MATCH_END" || this.state.phase === "LOBBY_BUS" || this.state.phase === "BUS_TRANSIT") return;
    const next = getNextPhase(this.state.phase as "PRE_PURGE" | "PURGE_ACTIVE" | "PURGE_PAUSE");
    if (!next) return;
    this.setPhase(next.phase, next.durationMs);
  }

  private resetMatchToLobby(): void {
    this.clearPhaseTimer();
    void this.unlock();
    this.state.phase = "LOBBY_BUS";
    this.state.phaseEndsAt = 0;
    this.state.busTransitStartedAt = 0;
    this.state.purgeCycleCount = 0;
    this.occupiedCampusSeats.clear();
    this.disembarkSpawnIndex.clear();
    this.leftMatchParticipants.clear();
    this.persistedMatchId = "";
    this.state.winnerType = "";
    this.state.winnerId = "";
    this.state.winnerName = "";
    this.state.teams.clear();
    this.state.mergeProposals.clear();
    this.state.worldItems.clear();
    this.state.corpses.clear();
    this.lootSeq = 0;
    this.nextTeamSeq = 1;
    this.matchStartedAt = 0;
    this.matchId = "";
    this.firstReadyAt = 0;
    this.inputQueues.clear();
    this.npcAi.clear();
    // Remove NPCs
    for (const [id, p] of this.state.players.entries()) {
      if (p.npcModel) {
        this.state.players.delete(id);
        this.latestInputs.delete(id);
      }
    }
    for (const p of this.state.players.values()) {
      p.animState = "seated"; p.attackStyle = "melee"; p.zoneId = "AUDIO_ZONE_BUS"; p.inInfirmary = false;
      p.lastProcessedSeq = 0; p.attackReadyAt = 0; p.inputReceivedAt = 0;
      p.hp = BASE_HEALTH; p.maxHp = BASE_HEALTH; p.isAlive = true; p.dead = false; p.diedMoving = false;
      p.kills = 0; p.deaths = 0; p.healingUntil = 0; p.healingStartX = 0; p.healingStartY = 0; p.healingStartZ = 0; p.lastAttackAt = 0;
      p.crouch = false; p.dodge = false; p.dodgeUntil = 0; p.dodgeReadyAt = 0;
      p.hit = false; p.lastHitAt = 0; p.heavyHit = false; p.hitUntil = 0;
      p.pickup = false; p.lastPickupAt = 0; p.pickupUntil = 0;
      p.comboStep = 0; p.areaAttackReadyAt = 0; p.lastAreaAttackAt = 0; p.wasMoving = false;
      p.pointsEarned = 0; p.revivesDone = 0; p.teamsFormedCount = 0; p.immunityUntil = 0; p.xpGained = 0; p.npcBonusXp = 0;
      p.handItemId = ""; p.pocketItemId = ""; p.hasBackpack = false; p.backpackMedkits = 0;
      p.backpackWeapons = new ArraySchema<string>();
      p.uniqueToolsUsed = new ArraySchema<string>();
      p.teamId = ""; p.isReady = false; p.seatedSeatId = ""; p.disembarkOrder = -1;
      // reset position to bus-ish neutral; actual bus seat will be reassigned
      p.x = 0; p.y = 0; p.z = 0; p.rotY = 0; p.velocityY = 0; p.grounded = true;
      this.latestInputs.set(p.sessionId, sanitizeInput(null));
    }
    this.syncPlayersCount();
    this.syncLobbyRankedState();
    this.reassignSeats();
  }

  private handleTeamMergeRequest(client: Client, payload: Partial<TeamMergeRequestPayload>): void {
    const requester = this.state.players.get(client.sessionId);
    const targetId = typeof payload?.targetSessionId === "string" ? payload.targetSessionId : "";
    const target = targetId ? this.state.players.get(targetId) : undefined;
    if (!requester || !target) return;
    if (!(this.state.phase === "LOBBY_BUS" || this.isGameplayPhase())) return;

    const proposals = this.getMergeProposalsMap();
    const teams = this.getTeamsMap();
    const players = this.getTeamPlayersMap();
    const result = createMergeProposal({
      proposals, teams, players,
      positions: this.isGameplayPhase() ? this.state.players : undefined,
      requesterSessionId: requester.sessionId,
      targetSessionId: target.sessionId,
      phase: this.state.phase as any,
      now: Date.now(),
    });
    if (!result.ok || !result.value) {
      client.send(SERVER_MESSAGES.ERROR, { code: "MERGE_REJECTED", message: result.reason ?? "No se pudo crear la propuesta." });
      return;
    }
    // sync proposal to schema
    const prop = result.value;
    const propState = new MergeProposalState(
      prop.id,
      prop.requesterSessionId,
      prop.expiresAt,
      prop.kind ?? "MERGE",
      prop.targetSessionId ?? target.sessionId,
    );
    propState.pendingVoterIds = new ArraySchema<string>(...prop.pendingVoterIds);
    propState.acceptedIds = new ArraySchema<string>(...prop.acceptedIds);
    propState.rejectedIds = new ArraySchema<string>(...prop.rejectedIds);
    this.state.mergeProposals.set(prop.id, propState);

    // Si no quedan votantes humanos pendientes (ej. jugador solo reclutando NPC), consolidar al instante.
    if (propState.pendingVoterIds.length === 0) {
      this.resolveMergeProposalById(propState.id);
      return;
    }

    // notify voters
    const npcRecruit = isNpcRecruitProposal(prop, players);
    for (const voterId of prop.pendingVoterIds) {
      const c = this.clients.find((cc) => cc.sessionId === voterId);
      c?.send(SERVER_MESSAGES.NOTIFICATION, {
        code: npcRecruit ? "NPC_RECRUIT_VOTE" : "TEAM_MERGE_INVITE",
        message: npcRecruit
          ? `${requester.displayName} quiere reclutar a ${target.displayName}. [Y] Aceptar / [N] Rechazar (10 s).`
          : `${requester.displayName} quiere formar equipo. Vota Aceptar/Rechazar.`,
      });
    }
    client.send(SERVER_MESSAGES.NOTIFICATION, {
      code: npcRecruit ? "NPC_RECRUIT_SENT" : "TEAM_MERGE_SENT",
      message: npcRecruit
        ? `Solicitud enviada al equipo para reclutar a ${target.displayName} (10 s).`
        : `Solicitud de equipo enviada a ${target.displayName}.`,
    });
  }

  private handleTeamMergeVote(client: Client, payload: Partial<TeamMergeVotePayload>): void {
    if (typeof payload?.accept !== "boolean") return;
    this.resolveExpiredMergeProposals();
    const proposalId = typeof payload?.proposalId === "string" ? payload.proposalId : "";
    const accept = payload?.accept === true;
    const propState = proposalId ? this.state.mergeProposals.get(proposalId) : undefined;
    if (!propState) return;
    const proposals = this.getMergeProposalsMap();
    // ensure map contains this one
    proposals.set(propState.id, this.mergeProposalToPlain(propState));
    const teams = this.getTeamsMap();
    const players = this.getTeamPlayersMap();
    const result = voteMergeProposal({
      proposals,
      teams,
      players,
      now: Date.now(),
      proposalId: propState.id,
      voterSessionId: client.sessionId,
      accept,
      phase: this.state.phase,
    });
    if (!result.ok || !result.value) {
      client.send(SERVER_MESSAGES.ERROR, { code: "MERGE_VOTE_REJECTED", message: result.reason ?? "No se pudo votar." });
      return;
    }
    const p = result.value;
    const npcRecruit = isNpcRecruitProposal(p, players);
    if (!accept && !npcRecruit) {
      this.syncTeamsToSchema(teams, players);
      if (this.state.phase === "LOBBY_BUS") this.reassignSeats();
    }
  }

  private handleTeamLeave(client: Client): void {
    const proposals = this.getMergeProposalsMap();
    const teams = this.getTeamsMap();
    const players = this.getTeamPlayersMap();
    const result = leaveTeamInLobby({
      teams,
      players,
      proposals,
      sessionId: client.sessionId,
      phase: this.state.phase as any,
    });
    if (!result.ok || !result.value) {
      client.send(SERVER_MESSAGES.ERROR, {
        code: "TEAM_LEAVE_REJECTED",
        message: result.reason ?? "No se pudo salir del equipo.",
      });
      return;
    }

    // Sincronizar propuestas limpias, equipos y asientos en LOBBY_BUS
    for (const id of [...this.state.mergeProposals.keys()]) {
      const updated = proposals.get(id);
      if (!updated) {
        this.state.mergeProposals.delete(id);
      } else {
        const s = this.state.mergeProposals.get(id);
        if (s) {
          s.pendingVoterIds = new ArraySchema<string>(...updated.pendingVoterIds);
          s.acceptedIds = new ArraySchema<string>(...updated.acceptedIds);
          s.rejectedIds = new ArraySchema<string>(...updated.rejectedIds);
        }
      }
    }
    this.syncTeamsToSchema(teams, players);
    for (const readyId of result.value.readyProposalIds) {
      this.resolveMergeProposalById(readyId);
    }
    this.syncLobbyRankedState();
    this.reassignSeats();
    client.send(SERVER_MESSAGES.NOTIFICATION, {
      code: "TEAM_LEFT",
      message: "Saliste de tu equipo y ahora juegas en solitario.",
    });
    this.tryStartFromLobby();
  }
    this.applyMergeProposalPlainToState(propState, p);

    // En reclutamiento NPC, resuelve de inmediato en cuanto haya mayoría o ya sea imposible alcanzarla.
    if (npcRecruit) {
      const voteState = getNpcRecruitVoteStatus(p, players);
      if (voteState.status !== "PENDING" || propState.pendingVoterIds.length === 0) {
        this.resolveMergeProposalById(propState.id);
      }
      return;
    }

    // if no pending voters, resolve now
    if (propState.pendingVoterIds.length === 0) {
      this.resolveMergeProposalById(propState.id);
    }
  }

  private resolveExpiredMergeProposals(): void {
    const now = Date.now();
    const toResolve: string[] = [];
    this.state.mergeProposals.forEach((p) => { if (p.expiresAt <= now) toResolve.push(p.id); });
    for (const id of toResolve) this.resolveMergeProposalById(id);
  }

  private resolveMergeProposalById(proposalId: string): void {
    const propState = this.state.mergeProposals.get(proposalId);
    if (!propState) return;
    const proposals = this.getMergeProposalsMap();
    proposals.set(propState.id, this.mergeProposalToPlain(propState));
    const teams = this.getTeamsMap();
    const players = this.getTeamPlayersMap();
    const proposal = proposals.get(propState.id)!;
    const npcRecruit = isNpcRecruitProposal(proposal, players);
    const targetNpc = proposal.targetSessionId ? this.state.players.get(proposal.targetSessionId) : undefined;
    const participantHumans = new Set<string>(
      [proposal.requesterSessionId, ...proposal.pendingVoterIds, ...proposal.acceptedIds, ...proposal.rejectedIds]
        .filter((id) => {
          const p = this.state.players.get(id);
          return Boolean(p && !p.npcModel);
        }),
    );

    let maxN = this.nextTeamSeq - 1;
    this.state.teams.forEach((t) => { if (t.teamNumber > maxN) maxN = t.teamNumber; });
    const reservedTeamNumber = maxN + 1;
    const res = resolveMergeProposal({ teams, players, proposal, now: Date.now(), phase: this.state.phase, reservedTeamNumber });
    if (res.mergedTeamId && !this.state.teams.has(res.mergedTeamId)) {
      this.nextTeamSeq = Math.max(this.nextTeamSeq, reservedTeamNumber + 1);
    }

    // sync teams to schema
    this.syncTeamsToSchema(teams, players);
    this.state.mergeProposals.delete(proposalId);

    if (npcRecruit && targetNpc) {
      const msg = res.mergedTeamId
        ? `${targetNpc.displayName} se unió a tu equipo.`
        : `Solicitud para reclutar a ${targetNpc.displayName} cancelada.`;
      const code = res.mergedTeamId ? "NPC_RECRUITED" : "NPC_RECRUIT_CANCELLED";
      for (const sid of participantHumans) {
        const c = this.clients.find((cc) => cc.sessionId === sid);
        c?.send(SERVER_MESSAGES.NOTIFICATION, { code, message: msg });
      }
    }

    if (this.state.phase === "LOBBY_BUS") {
      this.syncLobbyRankedState();
      this.reassignSeats();
      this.tryStartFromLobby();
    }
    this.checkVictoryCondition();
  }

  private handleReviveTeammateRequest(client: Client, payload: Partial<ReviveTeammateRequestPayload>): void {
    const rescuer = this.state.players.get(client.sessionId);
    const targetId = typeof payload?.targetSessionId === "string" ? payload.targetSessionId : "";
    const target = targetId ? this.state.players.get(targetId) : undefined;
    if (!rescuer || !target || rescuer.healingUntil) return;
    const teamState = rescuer.teamId ? this.state.teams.get(rescuer.teamId) : undefined;
    const rescuerPlain = this.toRevivePlayer(rescuer);
    const targetPlain = this.toRevivePlayer(target);
    const teamPlain = teamState ? { id: teamState.id, points: teamState.points, memberSessionIds: Array.from(teamState.memberSessionIds) } : null;
    const check = canRevive({ phase: this.state.phase, rescuer: rescuerPlain, target: targetPlain, team: teamPlain });
    if (!check.ok || !teamState || !teamPlain) {
      client.send(SERVER_MESSAGES.ERROR, { code: "REVIVE_REJECTED", message: check.reason ?? "No se pudo revivir." });
      return;
    }
    applyRevive({ rescuer: rescuerPlain, target: targetPlain, team: teamPlain });
    this.applyRevivePlayer(rescuer, rescuerPlain);
    this.applyRevivePlayer(target, targetPlain);
    teamState.points = teamPlain.points;
    target.dead = false;
    target.diedMoving = false;
    target.crouch = false;
    target.dodge = false;
    target.dodgeUntil = 0;
    target.hit = false;
    target.hitUntil = 0;
    target.animState = "idle";
    target.velocityY = 0;
    target.grounded = true;
    target.inputReceivedAt = 0;
    this.refreshPlayerZone(target);
    this.broadcast(SERVER_MESSAGES.KILL_FEED, {
      kind: "revive", actor: rescuer.displayName, target: target.displayName, itemId: "MEDKIT", at: Date.now(),
    } satisfies KillFeedPayload);
    client.send(SERVER_MESSAGES.NOTIFICATION, { code: "REVIVE_OK", message: `Reviviste a ${target.displayName} (-${REVIVE_POINTS_COST} pts).` });
    const targetClient = this.clients.find((c) => c.sessionId === target.sessionId);
    targetClient?.send(SERVER_MESSAGES.NOTIFICATION, { code: "REVIVED", message: `Has sido revivido por ${rescuer.displayName}.` });
  }

  private checkVictoryCondition(): void {
    if (!(this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE")) return;
    const humans = this.humanPlayers();

    if (!this.state.ranked) {
      // Modo Práctica (1 jugador humano vs NPCs del campus): no termina hasta caer el humano o vencer a todos los NPCs rivales.
      const aliveHumans = humans.filter((p) => p.isAlive);
      const npcs = [...this.state.players.values()].filter((p) => Boolean(p.npcModel));
      const humanTeamId = aliveHumans[0]?.teamId ?? "";
      const aliveRivalNpcs = npcs.filter((n) => n.isAlive && !(humanTeamId && n.teamId === humanTeamId));
      if (aliveHumans.length > 0 && (npcs.length === 0 || aliveRivalNpcs.length > 0)) return;

      if (aliveHumans.length === 0) {
        this.state.winnerType = "TEAM";
        this.state.winnerId = FREE_NPC_TEAM_ID;
        this.state.winnerName = FREE_NPC_TEAM_NAME;
      } else {
        const sole = aliveHumans[0];
        if (sole.teamId) {
          const team = this.state.teams.get(sole.teamId);
          this.state.winnerType = "TEAM";
          this.state.winnerId = sole.teamId;
          this.state.winnerName = team?.name ?? sole.displayName;
        } else {
          this.state.winnerType = "SOLO";
          this.state.winnerId = sole.sessionId;
          this.state.winnerName = sole.displayName;
        }
        sole.animState = "victory";
      }
      // Modo Práctica: NUNCA suma puntos, kills, victorias ni XP al ranking/historial persistente.
      for (const p of humans) p.xpGained = 0;
      this.clearPhaseTimer();
      this.state.mergeProposals.clear();
      this.state.phase = "MATCH_END";
      this.state.phaseEndsAt = 0;
      return;
    }

    const players = humans.map((p) => ({ sessionId: p.sessionId, teamId: p.teamId, isAlive: p.isAlive }));
    const aliveSides = countAliveSides(players);
    if (aliveSides > 1) return;
    const winner = getAliveWinner(players);
    this.state.winnerType = winner.winnerType;
    this.state.winnerId = winner.winnerId;
    if (winner.winnerType === "TEAM") {
      const team = winner.winnerId ? this.state.teams.get(winner.winnerId) : undefined;
      this.state.winnerName = team?.name ?? winner.winnerId;
    } else if (winner.winnerType === "SOLO") {
      const p = winner.winnerId ? this.state.players.get(winner.winnerId) : undefined;
      this.state.winnerName = p?.displayName ?? winner.winnerId;
    } else {
      this.state.winnerName = "";
    }
    // XP + persistencia (solo humanos en partidas ranked)
    for (const p of humans) {
      const isWinner = (winner.winnerType === "TEAM" && p.teamId !== "" && p.teamId === winner.winnerId) || (winner.winnerType === "SOLO" && p.sessionId === winner.winnerId);
      if (isWinner && p.isAlive) p.animState = "victory";
      p.xpGained = calculateMatchXp({ kills: p.kills, uniqueToolsUsed: Array.from(p.uniqueToolsUsed), teamsFormedCount: p.teamsFormedCount, revivesDone: p.revivesDone, npcBonusXp: p.npcBonusXp }, isWinner);
      const progression = computeLevelProgression(p.totalXp + p.xpGained);
      p.level = progression.level;
      p.totalXp = progression.totalXp;
      p.xpIntoCurrentLevel = progression.xpIntoCurrentLevel;
      p.xpForNextLevel = progression.xpForNextLevel;
    }
    this.clearPhaseTimer();
    this.state.mergeProposals.clear();
    this.state.phase = "MATCH_END";
    this.state.phaseEndsAt = 0;
    void this.persistMatchEnd().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[${ROOM_NAME}] Error persistiendo MATCH_END: ${message}`);
    });
  }

  private getTeamsMap(): Map<string, TeamLike> {
    const map = new Map<string, TeamLike>();
    this.state.teams.forEach((t) => { map.set(t.id, { id: t.id, teamNumber: t.teamNumber, name: t.name, points: t.points, memberSessionIds: Array.from(t.memberSessionIds) }); });
    return map;
  }
  private getTeamPlayersMap(): Map<string, TeamPlayerLike> {
    const map = new Map<string, TeamPlayerLike>();
    this.state.players.forEach((p) => {
      map.set(p.sessionId, {
        sessionId: p.sessionId,
        npcModel: p.npcModel,
        teamId: p.teamId,
        isAlive: p.isAlive,
        immunityUntil: p.immunityUntil,
        teamsFormedCount: p.teamsFormedCount,
      });
    });
    return map;
  }
  private getMergeProposalsMap(): Map<string, MergeProposalLike> {
    const map = new Map<string, MergeProposalLike>();
    this.state.mergeProposals.forEach((p) => { map.set(p.id, this.mergeProposalToPlain(p)); });
    return map;
  }
  private mergeProposalToPlain(p: MergeProposalState): MergeProposalLike {
    return {
      id: p.id,
      kind: p.kind || "MERGE",
      targetSessionId: p.targetSessionId || "",
      requesterSessionId: p.requesterSessionId,
      pendingVoterIds: Array.from(p.pendingVoterIds),
      acceptedIds: Array.from(p.acceptedIds),
      rejectedIds: Array.from(p.rejectedIds),
      expiresAt: p.expiresAt,
    };
  }
  private applyMergeProposalPlainToState(state: MergeProposalState, plain: MergeProposalLike): void {
    state.kind = plain.kind ?? state.kind;
    state.targetSessionId = plain.targetSessionId ?? state.targetSessionId;
    state.pendingVoterIds = new ArraySchema<string>(...plain.pendingVoterIds);
    state.acceptedIds = new ArraySchema<string>(...plain.acceptedIds);
    state.rejectedIds = new ArraySchema<string>(...plain.rejectedIds);
  }
  private syncTeamsToSchema(teams: Map<string, TeamLike>, players: Map<string, TeamPlayerLike>): void {
    // remove deleted
    const toDelete: string[] = [];
    this.state.teams.forEach((_t, id) => { if (!teams.has(id)) toDelete.push(id); });
    for (const id of toDelete) this.state.teams.delete(id);
    // upsert
    for (const [id, t] of teams.entries()) {
      let st = this.state.teams.get(id);
      if (!st) { st = new TeamState(t.id, t.teamNumber, t.name); this.state.teams.set(id, st); }
      st.name = t.name; st.teamNumber = t.teamNumber; st.points = t.points;
      st.memberSessionIds = new ArraySchema<string>(...t.memberSessionIds);
    }
    // sync player teamIds/teamsFormedCount/immunity
    for (const [sid, plain] of players.entries()) {
      const p = this.state.players.get(sid);
      if (!p) continue;
      p.teamId = plain.teamId;
      p.teamsFormedCount = plain.teamsFormedCount;
      p.immunityUntil = plain.immunityUntil;
    }
  }

  private toRevivePlayer(p: PlayerState) {
    return { sessionId: p.sessionId, npcModel: p.npcModel, teamId: p.teamId, x: p.x, y: p.y, z: p.z, hp: p.hp, maxHp: p.maxHp, isAlive: p.isAlive, revivesDone: p.revivesDone, handItemId: p.handItemId, pocketItemId: p.pocketItemId, hasBackpack: p.hasBackpack, backpackWeapons: Array.from(p.backpackWeapons), backpackMedkits: p.backpackMedkits };
  }
  private applyRevivePlayer(p: PlayerState, plain: ReturnType<PurgeRoom["toRevivePlayer"]>): void {
    p.x = plain.x; p.y = plain.y; p.z = plain.z; p.hp = plain.hp; p.maxHp = plain.maxHp; p.isAlive = plain.isAlive; p.revivesDone = plain.revivesDone;
    p.handItemId = plain.handItemId; p.pocketItemId = plain.pocketItemId; p.hasBackpack = plain.hasBackpack; p.backpackMedkits = plain.backpackMedkits;
    p.backpackWeapons = new ArraySchema<string>(...plain.backpackWeapons);
  }

  /* ------------------------------------------------------------------------ */
  /* Utilidades                                                               */
  /* ------------------------------------------------------------------------ */

  private reassignSeats(): void {
    const players = this.humanPlayers().map((p) => ({
      sessionId: p.sessionId,
      teamId: p.teamId,
    }));
    const assignments = assignBusSeats(players);
    applySeatAssignments(this.state.players, assignments);
  }

  private syncPlayersCount(): void {
    const humans = this.humanPlayers();
    this.state.playersCount = humans.length;
    this.state.hostSessionId = humans[0]?.sessionId ?? "";
  }

  private clearPhaseTimer(): void {
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
  }

  private async persistMatchEnd(): Promise<void> {
    if (!this.state.ranked) return;
    const endedAt = Date.now();
    const matchId = this.matchId || `match_${endedAt.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (!this.matchId) this.matchId = matchId;
    if (this.persistedMatchId === matchId) return;
    this.persistedMatchId = matchId;

    const startedAt = this.matchStartedAt || endedAt;
    const humans = this.humanPlayers();
    const winnerType = this.state.winnerType;
    const winnerId = this.state.winnerId;

    const activeIds = new Set(humans.map((p) => p.sessionId));
    const records: Array<{
      readonly userId: string;
      readonly email: string;
      readonly matricula: string;
      readonly sessionId: string;
      readonly username: string;
      readonly teamId: string;
      readonly kills: number;
      readonly deaths: number;
      readonly pointsEarned: number;
      readonly revivesDone: number;
      readonly teamsFormedCount: number;
      readonly uniqueToolsUsed: string[];
      readonly xpGained: number;
      readonly won: boolean;
      readonly appearance: CharacterAppearance;
      readonly allowExclusive: boolean;
    }> = [];

    for (const p of humans) {
      const won =
        (winnerType === "TEAM" && p.teamId !== "" && p.teamId === winnerId) ||
        (winnerType === "SOLO" && p.sessionId === winnerId);
      records.push({
        userId: p.userId,
        email: p.email,
        matricula: p.matricula,
        sessionId: p.sessionId,
        username: p.displayName,
        teamId: p.teamId,
        kills: p.kills,
        deaths: p.deaths,
        pointsEarned: p.pointsEarned,
        revivesDone: p.revivesDone,
        teamsFormedCount: p.teamsFormedCount,
        uniqueToolsUsed: Array.from(p.uniqueToolsUsed),
        xpGained: p.xpGained,
        won,
        allowExclusive: this.isOwnerAdmin(p.sessionId),
        appearance: sanitizeAppearance({
          modelId: p.modelId as CharacterAppearance["modelId"] | undefined,
          outfitId: p.outfitId as CharacterAppearance["outfitId"] | undefined,
          clothingColor: p.clothingColor as CharacterAppearance["clothingColor"] | undefined,
          bodyType: p.bodyType as CharacterAppearance["bodyType"] | undefined,
          hairstyleId: p.hairstyleId as CharacterAppearance["hairstyleId"] | undefined,
          skinColor: p.skinColor as CharacterAppearance["skinColor"] | undefined,
          beardId: p.beardId as CharacterAppearance["beardId"] | undefined,
        }, { allowExclusive: this.isOwnerAdmin(p.sessionId) }),
      });
    }

    for (const left of this.leftMatchParticipants.values()) {
      if (activeIds.has(left.sessionId)) continue;
      const won =
        !left.leftAlive &&
        ((winnerType === "TEAM" && left.teamId !== "" && left.teamId === winnerId) ||
          (winnerType === "SOLO" && left.sessionId === winnerId));
      const xpGained = calculateMatchXp(
        {
          kills: left.kills,
          uniqueToolsUsed: left.uniqueToolsUsed,
          teamsFormedCount: left.teamsFormedCount,
          revivesDone: left.revivesDone,
          npcBonusXp: left.npcBonusXp,
        },
        won,
      );
      records.push({
        userId: left.userId,
        email: left.email,
        matricula: left.matricula,
        sessionId: left.sessionId,
        username: left.username,
        teamId: left.teamId,
        kills: left.kills,
        deaths: left.deaths,
        pointsEarned: left.pointsEarned,
        revivesDone: left.revivesDone,
        teamsFormedCount: left.teamsFormedCount,
        uniqueToolsUsed: left.uniqueToolsUsed,
        xpGained,
        won,
        allowExclusive: left.allowExclusive,
        appearance: left.appearance,
      });
    }

    const playerStats = records.map(({ appearance: _a, allowExclusive: _e, ...rest }) => rest);

    await matchRepository.saveMatch({
      matchId,
      startedAt,
      endedAt,
      winnerType,
      winnerId,
      winnerName: this.state.winnerName,
      totalPlayers: playerStats.length,
      players: playerStats,
    });

    for (const p of records) {
      if (!p.userId) continue;
      await userRepository.applyMatchResult({
        matchId,
        userId: p.userId,
        email: p.email,
        displayName: p.username,
        username: p.username,
        xpGained: p.xpGained,
        kills: p.kills,
        deaths: p.deaths,
        pointsEarned: p.pointsEarned,
        revivesDone: p.revivesDone,
        teamsFormedCount: p.teamsFormedCount,
        uniqueToolsUsed: p.uniqueToolsUsed,
        won: p.won,
        allowExclusive: p.allowExclusive,
        appearance: p.appearance,
      });
    }
  }
}
