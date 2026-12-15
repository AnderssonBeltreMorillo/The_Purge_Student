import { Room, type Client } from "@colyseus/core";
import {
  CLIENT_MESSAGES,
  ROOM_NAME,
  computeLevelProgression,
  sanitizeAppearance,
  type CharacterAppearance,
  type PlayerInputPayload,
  type SelectSeatPayload,
  type ToggleReadyPayload,
} from "@purge/shared";
import { MOVEMENT_TICK_MS, getAudioZoneForPosition, isInsideInfirmary } from "@purge/shared";
import { ArraySchema } from "@colyseus/schema";
import { GameState } from "./schema/GameState.js";
import { PlayerState } from "./schema/PlayerState.js";
import { WorldItemState } from "./schema/WorldItemState.js";
import { CorpseState } from "./schema/CorpseState.js";
import {
  applySeatAssignments,
  areAllReady,
  assignBusSeats,
  canStartMatch,
} from "../services/BusLobbyService.js";
import { applyMovementResult, sanitizeInput, simulateMovementTick } from "../services/MovementService.js";
import {
  dropActiveItem,
  equipBackpackFromHand,
  generateWorldLoot,
  pickupWorldItem,
  swapHandWithSlot,
} from "../services/InventoryService.js";
import { performAttack, type CombatPlayerLike } from "../services/CombatService.js";
import { cancelMedkitUse, giveMedkit, startMedkitUse, tickMedkitHealing, type MedkitPlayerLike } from "../services/MedkitService.js";
import { TeamState } from "./schema/TeamState.js";
import { MergeProposalState } from "./schema/MergeProposalState.js";
import { createMergeProposal, resolveMergeProposal, voteMergeProposal, type MergeProposalLike, type TeamLike, type TeamPlayerLike } from "../services/TeamService.js";
import { applyRevive, canRevive } from "../services/ReviveService.js";
import { countAliveSides, getAliveWinner, getNextPhase, getPhaseDurationMs } from "../services/MatchCycleService.js";
import { calculateMatchXp } from "../services/XpService.js";
import { PRE_PURGE_MS, TEAM_KILL_POINTS } from "@purge/shared";
import { matchRepository, userRepository } from "../repositories/index.js";

const BUS_TRANSIT_DURATION_MS = 6_000;
const MAX_PLAYERS = 32;

/**
 * Sala autoritativa de The Purge Student ITLA.
 * Fase 1: lobby de bus, tránsito, despliegue en campus y movimiento autoritativo.
 */
export class PurgeRoom extends Room<GameState> {
  /** Último input recibido por jugador (sessionId -> input). */
  private latestInputs = new Map<string, PlayerInputPayload>();
  /** Timer de transición BUS_TRANSIT -> PRE_PURGE. */
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  /** Intervalo de simulación de movimiento (20 Hz). */
  private movementInterval: ReturnType<typeof setInterval> | null = null;
  private lootSeq = 0;
  private nextTeamSeq = 1;
  private matchStartedAt = 0;
  private matchId = "";

  override onCreate(): void {
    this.maxClients = MAX_PLAYERS;
    this.setState(new GameState());

    this.onMessage(CLIENT_MESSAGES.SELECT_SEAT, (client, payload: Partial<SelectSeatPayload>) => {
      this.handleSelectSeat(client, payload);
    });

    this.onMessage(CLIENT_MESSAGES.TOGGLE_READY, (client, payload: Partial<ToggleReadyPayload> | undefined) => {
      this.handleToggleReady(client, payload);
    });

    // Alias de conveniencia
    this.onMessage(CLIENT_MESSAGES.READY, (client, payload: Partial<ToggleReadyPayload> | undefined) => {
      this.handleToggleReady(client, payload);
    });

    this.onMessage(CLIENT_MESSAGES.START_MATCH_REQUEST, (client) => {
      this.handleStartMatchRequest(client);
    });

    this.onMessage(CLIENT_MESSAGES.PLAYER_INPUT, (client, payload: Partial<PlayerInputPayload>) => {
      this.handlePlayerInput(client, payload);
    });

    this.onMessage(CLIENT_MESSAGES.AUDIO_ZONE_CHANGE, (client, payload: { zoneId?: string }) => {
      // El servidor calcula la zona autoritativamente; este mensaje es opcional/informativo.
      // Lo ignoramos para evitar spoofing, pero mantenemos el handler para no romper clientes.
      void client;
      void payload;
    });

    this.onMessage(CLIENT_MESSAGES.UPDATE_CHARACTER_APPEARANCE, (client, payload: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const next = sanitizeAppearance((payload ?? null) as Parameters<typeof sanitizeAppearance>[0]);
      player.outfitId = next.outfitId;
      player.bodyType = next.bodyType;
      player.hairstyleId = next.hairstyleId;
      player.skinColor = next.skinColor;
      player.beardId = next.beardId;
      if (player.userId) {
        void userRepository.updateAppearance(player.userId, next).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(`[${ROOM_NAME}] No se pudo persistir apariencia de ${player.userId}: ${message}`);
        });
      }
    });

    this.onMessage(CLIENT_MESSAGES.PICKUP_ITEM, (client, payload: { worldItemId?: string; equipBackpack?: boolean }) => {
      this.handlePickupItem(client, payload);
    });

    this.onMessage(CLIENT_MESSAGES.EQUIP_BACKPACK_FROM_HAND, (client) => {
      this.handleEquipBackpackFromHand(client);
    });

    this.onMessage(CLIENT_MESSAGES.SWAP_HAND_WITH_SLOT, (client, payload: { slotKind?: "pocket" | "backpack_weapon" | "backpack_medkit"; slotIndex?: number }) => {
      this.handleSwapHand(client, payload);
    });

    this.onMessage(CLIENT_MESSAGES.DROP_ACTIVE_ITEM, (client) => {
      this.handleDropActiveItem(client);
    });

    this.onMessage(CLIENT_MESSAGES.ATTACK_INTENT, (client, payload: { throwStone?: boolean; targetSessionId?: string }) => {
      this.handleAttackIntent(client, payload);
    });

    this.onMessage(CLIENT_MESSAGES.USE_MEDKIT_START, (client) => {
      this.handleUseMedkitStart(client);
    });

    this.onMessage(CLIENT_MESSAGES.USE_MEDKIT_CANCEL, (client) => {
      this.handleUseMedkitCancel(client);
    });

    this.onMessage(CLIENT_MESSAGES.GIVE_MEDKIT, (client, payload: { targetSessionId?: string }) => {
      this.handleGiveMedkit(client, payload);
    });

    this.onMessage(CLIENT_MESSAGES.DEBUG_START_PURGE, (client) => {
      this.handleDebugStartPurge(client);
    });

    this.onMessage(CLIENT_MESSAGES.DEBUG_SKIP_PHASE, (client) => {
      this.handleDebugSkipPhase(client);
    });
    this.onMessage(CLIENT_MESSAGES.TEAM_MERGE_REQUEST, (client, payload: { targetSessionId?: string }) => {
      this.handleTeamMergeRequest(client, payload);
    });
    this.onMessage(CLIENT_MESSAGES.TEAM_MERGE_VOTE, (client, payload: { proposalId?: string; accept?: boolean }) => {
      this.handleTeamMergeVote(client, payload);
    });
    this.onMessage(CLIENT_MESSAGES.REVIVE_TEAMMATE_REQUEST, (client, payload: { targetSessionId?: string }) => {
      this.handleReviveTeammateRequest(client, payload);
    });
    this.onMessage(CLIENT_MESSAGES.RESET_MATCH_REQUEST, (client) => {
      this.handleResetMatchRequest(client);
    });

    console.log(`[${ROOM_NAME}] Sala creada. Fase inicial: ${this.state.phase}`);
  }

  override async onJoin(client: Client, options?: Record<string, unknown>): Promise<void> {
    const requestedName = typeof options?.username === "string" ? options.username : "";
    const requestedUserId = typeof options?.userId === "string" ? options.userId : undefined;
    const player = new PlayerState(client.sessionId, this.buildDisplayName(client, requestedName));
    this.state.players.set(client.sessionId, player);
    this.latestInputs.set(client.sessionId, sanitizeInput(null));
    this.syncPlayersCount();

    if (this.state.phase === "LOBBY_BUS") {
      this.reassignSeats();
    } else if (this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE") {
      // Incorporación tardía: spawnea en campus.
      player.applySpawn(this.state.players.size - 1);
      this.refreshPlayerZone(player);
    }

    void this.hydratePlayerProfile(client.sessionId, requestedUserId, requestedName).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[${ROOM_NAME}] No se pudo cargar perfil de ${client.sessionId}: ${message}`);
    });

    console.log(`[${ROOM_NAME}] ${client.sessionId} conectado. Jugadores: ${this.state.playersCount}`);
  }

  override onLeave(client: Client): void {
    const leaving = this.state.players.get(client.sessionId);
    if (leaving) {
      if (leaving.teamId) {
        const team = this.state.teams.get(leaving.teamId);
        if (team) {
          const members = Array.from(team.memberSessionIds).filter((id) => id !== client.sessionId);
          team.memberSessionIds = new ArraySchema<string>(...members);
          if (team.memberSessionIds.length <= 1) {
            team.memberSessionIds.forEach((remId) => {
              const rem = this.state.players.get(remId);
              if (rem) rem.teamId = "";
            });
            this.state.teams.delete(team.id);
          }
        }
      }
      const toResolve: string[] = [];
      this.state.mergeProposals.forEach((p) => {
        const involved = p.requesterSessionId === client.sessionId || p.pendingVoterIds.includes(client.sessionId) || p.acceptedIds.includes(client.sessionId) || p.rejectedIds.includes(client.sessionId);
        if (involved) {
          p.pendingVoterIds = new ArraySchema<string>(...Array.from(p.pendingVoterIds).filter((id) => id !== client.sessionId));
          p.acceptedIds = new ArraySchema<string>(...Array.from(p.acceptedIds).filter((id) => id !== client.sessionId));
          p.rejectedIds = new ArraySchema<string>(...Array.from(p.rejectedIds).filter((id) => id !== client.sessionId));
          if (p.requesterSessionId === client.sessionId || p.pendingVoterIds.length === 0) {
            toResolve.push(p.id);
          }
        }
      });
      for (const id of toResolve) {
        const prop = this.state.mergeProposals.get(id);
        if (!prop) continue;
        if (prop.requesterSessionId === client.sessionId) {
          this.state.mergeProposals.delete(id);
        } else if (prop.pendingVoterIds.length === 0) {
          this.resolveMergeProposalById(id);
        }
      }
    }

    this.state.players.delete(client.sessionId);
    this.latestInputs.delete(client.sessionId);
    this.syncPlayersCount();

    if (this.state.phase === "LOBBY_BUS") {
      this.reassignSeats();
    }
    if (this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE") {
      this.checkVictoryCondition();
    }

    console.log(`[${ROOM_NAME}] ${client.sessionId} desconectado. Jugadores: ${this.state.playersCount}`);
  }

  override onDispose(): void {
    this.clearPhaseTimer();
    this.stopMovementLoop();
  }

  /* ------------------------------------------------------------------------ */
  /* Handlers                                                                 */
  /* ------------------------------------------------------------------------ */

  private handleSelectSeat(client: Client, payload: Partial<SelectSeatPayload>): void {
    if (this.state.phase !== "LOBBY_BUS") return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    const seatId = typeof payload.seatId === "string" ? payload.seatId : "";
    if (!seatId) return;

    // Solo permite seleccionar un asiento libre (o el propio).
    const takenByOther = [...this.state.players.values()].some(
      (p) => p.sessionId !== client.sessionId && p.seatId === seatId,
    );
    if (takenByOther) {
      client.send("error", { code: "SEAT_TAKEN", message: "Ese asiento ya está ocupado." });
      return;
    }

    // Validamos que el asiento exista.
    // (Importación lazy-safe: usamos el orden conocido; validación simple por prefijo/formato)
    if (!/^SEAT_[LR]_\d{2}$/.test(seatId)) {
      client.send("error", { code: "SEAT_INVALID", message: "Asiento inválido." });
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
    this.latestInputs.set(client.sessionId, sanitized);
  }

  /* ------------------------------------------------------------------------ */
  /* Flujo de fases                                                           */
  /* ------------------------------------------------------------------------ */

  private tryStartFromLobby(requester?: Client): void {
    if (this.state.phase !== "LOBBY_BUS") return;

    const players = [...this.state.players.values()];
    const quorum = canStartMatch(players.map((p) => ({ sessionId: p.sessionId, teamId: p.teamId })));
    if (!quorum.ok) {
      if (requester) {
        requester.send("error", { code: "QUORUM_NOT_MET", message: quorum.reason ?? "No se cumple el cuórum." });
      }
      return;
    }

    if (!areAllReady(players)) {
      // Si se pidió inicio explícito pero no todos están listos, no forzamos; informamos.
      if (requester) {
        requester.send("notification", {
          code: "WAITING_READY",
          message: "Faltan jugadores por marcar Listo.",
        });
      }
      return;
    }

    this.beginBusTransit();
  }

  private beginBusTransit(): void {
    this.clearPhaseTimer();
    this.stopMovementLoop();

    this.state.phase = "BUS_TRANSIT";
    this.state.phaseEndsAt = Date.now() + BUS_TRANSIT_DURATION_MS;
    if (!this.matchId) {
      this.matchId = `match_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      this.matchStartedAt = Date.now();
    }

    // Congelar inputs de movimiento residuales.
    for (const key of this.latestInputs.keys()) {
      this.latestInputs.set(key, sanitizeInput(null));
    }

    console.log(`[${ROOM_NAME}] Cuórum cumplido. BUS_TRANSIT por ${BUS_TRANSIT_DURATION_MS}ms.`);

    this.phaseTimer = setTimeout(() => {
      this.beginPrePurge();
    }, BUS_TRANSIT_DURATION_MS);
  }

  private beginPrePurge(): void {
    this.clearPhaseTimer();
    this.setPhase("PRE_PURGE", PRE_PURGE_MS);

    // Desplegar jugadores en puntos de spawn.
    let index = 0;
    for (const player of this.state.players.values()) {
      player.applySpawn(index);
      this.refreshPlayerZone(player);
      player.isReady = false;
      index += 1;
    }

    this.spawnWorldLoot();
    this.startMovementLoop();
    console.log(`[${ROOM_NAME}] PRE_PURGE iniciada. Jugadores desplegados: ${this.state.playersCount}`);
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

  private simulateMovementTickAll(): void {
    if (this.state.phase !== "PRE_PURGE" && this.state.phase !== "PURGE_ACTIVE" && this.state.phase !== "PURGE_PAUSE") {
      return;
    }

    const now = Date.now();
    this.resolveExpiredMergeProposals();
    // Fallback de avance de fase por si el timeout no disparó (seguridad)
    if (this.state.phaseEndsAt > 0 && now >= this.state.phaseEndsAt && (this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE")) {
      this.advancePhase();
    }
    for (const player of this.state.players.values()) {
      if (!player.isAlive) continue;
      const input = this.latestInputs.get(player.sessionId) ?? sanitizeInput(null);
      const result = simulateMovementTick(player, input);
      applyMovementResult(player, result, input.seq);

      // Fase 3: verificar curación en tick (completa o cancela por movimiento)
      const med = this.toMedkitPlayer(player);
      const medResult = tickMedkitHealing(med, now);
      if (medResult.completed || medResult.reason || player.healingUntil !== med.healingUntil) {
        this.applyMedkitPlayer(player, med);
        if (medResult.completed) {
          const client = this.clients.find((c) => c.sessionId === player.sessionId);
          client?.send("notification", { code: "MEDKIT_USED", message: `Botiquín usado (+50 HP). Vida: ${player.hp}/${player.maxHp}` });
        } else if (medResult.reason && !medResult.ok) {
          const client = this.clients.find((c) => c.sessionId === player.sessionId);
          client?.send("notification", { code: "MEDKIT_CANCELLED", message: medResult.reason });
        }
      } else {
        // keep in sync (healingUntil/start pos)
        this.applyMedkitPlayer(player, med);
      }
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

  private spawnWorldLoot(): void {
    // Idempotente por partida: solo si no hay loot.
    if (this.state.worldItems.size > 0) return;
    const loot = generateWorldLoot(this.state.playersCount);
    for (const item of loot) {
      this.state.worldItems.set(item.id, new WorldItemState(item.id, item.itemKey, item.x, item.y, item.z, item.isBackpack));
    }
    console.log(`[${ROOM_NAME}] Loot generado: ${loot.length} items (${loot.filter((i) => i.isBackpack).length} mochilas).`);
  }

  private handlePickupItem(client: Client, payload: { worldItemId?: string; equipBackpack?: boolean }): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive) return;
    const worldItemId = typeof payload?.worldItemId === "string" ? payload.worldItemId : "";
    if (!worldItemId) return;
    const worldItem = this.state.worldItems.get(worldItemId);
    if (!worldItem) {
      client.send("error", { code: "ITEM_NOT_FOUND", message: "Ese objeto ya no está disponible." });
      return;
    }

    const plainPlayer = this.toInventoryPlayer(player);
    const result = pickupWorldItem(
      plainPlayer,
      { id: worldItem.id, itemKey: worldItem.itemKey, x: worldItem.x, y: worldItem.y, z: worldItem.z, isBackpack: worldItem.isBackpack },
      { equipBackpack: payload.equipBackpack === true },
    );

    if (!result.ok) {
      client.send("error", { code: "PICKUP_REJECTED", message: result.reason ?? "No se pudo recoger." });
      return;
    }

    this.applyInventoryPlayer(player, plainPlayer);
    this.state.worldItems.delete(worldItemId);
  }

  private handleEquipBackpackFromHand(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive) return;
    const plain = this.toInventoryPlayer(player);
    const result = equipBackpackFromHand(plain);
    if (!result.ok) {
      client.send("error", { code: "BACKPACK_EQUIP_REJECTED", message: result.reason ?? "No se pudo equipar la mochila." });
      return;
    }
    this.applyInventoryPlayer(player, plain);
  }

  private handleSwapHand(client: Client, payload: { slotKind?: "pocket" | "backpack_weapon" | "backpack_medkit"; slotIndex?: number }): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive) return;
    const slotKind = payload?.slotKind;
    if (slotKind !== "pocket" && slotKind !== "backpack_weapon" && slotKind !== "backpack_medkit") return;
    const slotIndex = typeof payload.slotIndex === "number" ? payload.slotIndex : 0;
    const plain = this.toInventoryPlayer(player);
    const result = swapHandWithSlot(plain, slotKind, slotIndex);
    if (!result.ok) {
      client.send("error", { code: "SWAP_REJECTED", message: result.reason ?? "No se pudo intercambiar." });
      return;
    }
    this.applyInventoryPlayer(player, plain);
  }

  private handleDropActiveItem(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.isAlive) return;
    const plain = this.toInventoryPlayer(player);
    this.lootSeq += 1;
    const result = dropActiveItem(plain, `drop_${this.lootSeq}_${client.sessionId.slice(0, 4)}`);
    if (!result.ok || !result.value) {
      client.send("error", { code: "DROP_REJECTED", message: result.reason ?? "No se pudo soltar." });
      return;
    }
    this.applyInventoryPlayer(player, plain);
    const d = result.value;
    this.state.worldItems.set(d.id, new WorldItemState(d.id, d.itemKey, d.x, d.y, d.z, d.isBackpack));
  }

  private toInventoryPlayer(player: PlayerState) {
    return {
      sessionId: player.sessionId,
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

  private handleAttackIntent(client: Client, payload: { throwStone?: boolean; targetSessionId?: string }): void {
    if (this.state.phase !== "PURGE_ACTIVE") {
      client.send("error", { code: "ATTACK_PHASE", message: "Solo puedes atacar durante la Purga Activa." });
      return;
    }
    const attacker = this.state.players.get(client.sessionId);
    if (!attacker || !attacker.isAlive) return;

    const target = this.resolveAttackTarget(attacker, payload?.targetSessionId, payload?.throwStone === true);
    if (!target) {
      client.send("error", { code: "NO_TARGET", message: "No hay objetivo válido en rango." });
      return;
    }

    const now = Date.now();
    const attackerPlain = this.toCombatPlayer(attacker);
    const targetPlain = this.toCombatPlayer(target);
    const result = performAttack({
      phase: this.state.phase,
      attacker: attackerPlain,
      target: targetPlain,
      now,
      throwStone: payload?.throwStone === true,
      nextDroppedItemId: (suffix) => this.nextWorldItemId(suffix),
    });

    if (!result.ok) {
      client.send("error", { code: "ATTACK_REJECTED", message: result.reason ?? "Ataque rechazado." });
      return;
    }

    this.applyCombatPlayer(attacker, attackerPlain);
    this.applyCombatPlayer(target, targetPlain);

    if (result.thrownStoneWorldItem) {
      const d = result.thrownStoneWorldItem;
      this.state.worldItems.set(d.id, new WorldItemState(d.id, d.itemKey, d.x, d.y, d.z, d.isBackpack));
    }

    if (result.killed && result.corpse) {
      const c = result.corpse;
      this.state.corpses.set(c.id, new CorpseState(c.id, c.playerSessionId, c.displayName, c.x, c.y, c.z, c.rotY, c));
      for (const d of result.droppedItems ?? []) {
        this.state.worldItems.set(d.id, new WorldItemState(d.id, d.itemKey, d.x, d.y, d.z, d.isBackpack));
      }

      // Fase 4: puntos por baja
      if (result.pointsAwardedPerMember && attacker.teamId) {
        const team = this.state.teams.get(attacker.teamId);
        if (team) {
          team.points += TEAM_KILL_POINTS;
          team.memberSessionIds.forEach((memberId) => {
            const member = this.state.players.get(memberId);
            if (member) member.pointsEarned += TEAM_KILL_POINTS;
          });
        } else {
          attacker.pointsEarned += TEAM_KILL_POINTS;
        }
      }
      // Solo: CombatService ya sumó +6 a pointsEarned del atacante.

      // detener movimiento del eliminado
      this.latestInputs.set(target.sessionId, sanitizeInput(null));
      const targetClient = this.clients.find((cc) => cc.sessionId === target.sessionId);
      targetClient?.send("notification", { code: "ELIMINATED", message: "Has sido eliminado. Modo espectador." });
      client.send("notification", { code: "KILL", message: `Eliminaste a ${target.displayName}.` });

      this.checkVictoryCondition();
    } else {
      const targetClient = this.clients.find((cc) => cc.sessionId === target.sessionId);
      targetClient?.send("notification", { code: "HIT", message: `Recibiste ${result.damage ?? 0} de daño. HP: ${target.hp}/${target.maxHp}` });
    }
  }

  private resolveAttackTarget(attacker: PlayerState, targetSessionId?: string, throwStone = false): PlayerState | null {
    if (typeof targetSessionId === "string" && targetSessionId) {
      const t = this.state.players.get(targetSessionId);
      if (t && t.isAlive && t.sessionId !== attacker.sessionId) return t;
    }

    // Elegir objetivo vivo más cercano en rango y dentro de cono frontal.
    const hand = attacker.handItemId;
    const range = throwStone && hand === "STONE" ? 8.0 : this.getHandRange(hand);

    let best: { p: PlayerState; d: number } | null = null;
    const fx = -Math.sin(attacker.rotY);
    const fz = -Math.cos(attacker.rotY);
    for (const p of this.state.players.values()) {
      if (p.sessionId === attacker.sessionId || !p.isAlive) continue;
      const dx = p.x - attacker.x;
      const dz = p.z - attacker.z;
      const d = Math.hypot(dx, dz);
      if (d > range + 0.5) continue;
      const dot = d === 0 ? 1 : (dx / d) * fx + (dz / d) * fz;
      if (dot < 0.2 && d > 1.0) continue; // roughly in front
      if (!best || d < best.d) best = { p, d };
    }
    return best?.p ?? null;
  }

  private getHandRange(handItemId: string): number {
    const ranges: Record<string, number> = {
      STONE: 1.5, ETHERNET_CABLE: 2.6, BOOK: 1.6, KEYBOARD: 1.7, PHOTO_CAMERA: 1.6, MECHATRONICS_TOOLS: 1.7,
      BACKPACK: 1.8, BROOM: 2.8, MOP: 2.8, SMALL_TRASH_CAN: 1.9, LAPTOP: 1.8, ROBOT_ARM: 2.2, MONITOR: 1.8, CHAIR: 2.1,
    };
    return ranges[handItemId] ?? 1.5;
  }

  private handleUseMedkitStart(client: Client): void {
    if (!this.isGameplayPhase()) return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    const plain = this.toMedkitPlayer(player);
    const result = startMedkitUse(plain, Date.now());
    this.applyMedkitPlayer(player, plain);
    if (!result.ok) {
      client.send("error", { code: "MEDKIT_START_REJECTED", message: result.reason ?? "No se pudo usar botiquín." });
      return;
    }
    client.send("notification", { code: "MEDKIT_START", message: "Usando botiquín... (3s)" });
  }

  private handleUseMedkitCancel(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    const plain = this.toMedkitPlayer(player);
    const result = cancelMedkitUse(plain);
    this.applyMedkitPlayer(player, plain);
    if (result.ok) {
      client.send("notification", { code: "MEDKIT_CANCELLED", message: "Curación cancelada." });
    }
  }

  private handleGiveMedkit(client: Client, payload: { targetSessionId?: string }): void {
    if (!this.isGameplayPhase()) return;
    const donor = this.state.players.get(client.sessionId);
    if (!donor) return;
    const targetId = typeof payload?.targetSessionId === "string" ? payload.targetSessionId : "";
    const receiver = targetId ? this.state.players.get(targetId) : null;
    if (!receiver) {
      client.send("error", { code: "TARGET_NOT_FOUND", message: "Jugador objetivo no encontrado." });
      return;
    }
    const donorPlain = this.toMedkitPlayer(donor);
    const receiverPlain = this.toMedkitPlayer(receiver);
    const result = giveMedkit({ donor: donorPlain, receiver: receiverPlain, now: Date.now() });
    if (!result.ok) {
      client.send("error", { code: "GIVE_MEDKIT_REJECTED", message: result.reason ?? "No se pudo entregar botiquín." });
      return;
    }
    this.applyMedkitPlayer(donor, donorPlain);
    this.applyMedkitPlayer(receiver, receiverPlain);
    client.send("notification", { code: "MEDKIT_GIVEN", message: `Entregaste un botiquín a ${receiver.displayName}.` });
    const targetClient = this.clients.find((cc) => cc.sessionId === receiver.sessionId);
    targetClient?.send("notification", { code: "MEDKIT_RECEIVED", message: `${donor.displayName} te entregó un botiquín.` });
  }

  private handleDebugStartPurge(client: Client): void {
    // Compat: adelanta a PURGE_ACTIVE desde PRE_PURGE
    if (this.state.phase !== "PRE_PURGE") {
      client.send("error", { code: "DEBUG_PHASE", message: "Solo puedes activar la purga desde PRE_PURGE." });
      return;
    }
    this.setPhase("PURGE_ACTIVE", getPhaseDurationMs("PURGE_ACTIVE"));
    console.log(`[${ROOM_NAME}] DEBUG_START_PURGE activado por ${client.sessionId}.`);
  }

  private handleDebugSkipPhase(client: Client): void {
    if (this.state.phase === "MATCH_END" || this.state.phase === "LOBBY_BUS" || this.state.phase === "BUS_TRANSIT") {
      client.send("error", { code: "DEBUG_PHASE", message: "No se puede adelantar esta fase." });
      return;
    }
    this.advancePhase();
  }

  private handleResetMatchRequest(_client: Client): void {
    if (this.state.phase !== "MATCH_END") return;
    this.resetMatchToLobby();
  }

  private nextWorldItemId(suffix: string): string {
    this.lootSeq += 1;
    return `world_${this.lootSeq}_${suffix}`;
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
      healingUntil: player.healingUntil,
      kills: player.kills,
      deaths: player.deaths,
      uniqueToolsUsed: Array.from(player.uniqueToolsUsed),
      handItemId: player.handItemId,
      pocketItemId: player.pocketItemId,
      hasBackpack: player.hasBackpack,
      backpackWeapons: Array.from(player.backpackWeapons),
      backpackMedkits: player.backpackMedkits,
      outfitId: player.outfitId,
      bodyType: player.bodyType,
      hairstyleId: player.hairstyleId,
      skinColor: player.skinColor,
      beardId: player.beardId,
      teamId: player.teamId,
      immunityUntil: player.immunityUntil,
      pointsEarned: player.pointsEarned,
    };
  }

  private applyCombatPlayer(player: PlayerState, plain: CombatPlayerLike): void {
    player.hp = plain.hp;
    player.maxHp = plain.maxHp;
    player.isAlive = plain.isAlive;
    player.lastAttackAt = plain.lastAttackAt;
    player.kills = plain.kills;
    player.deaths = plain.deaths;
    player.healingUntil = plain.healingUntil;
    player.uniqueToolsUsed = new ArraySchema<string>(...plain.uniqueToolsUsed);
    player.handItemId = plain.handItemId;
    player.pocketItemId = plain.pocketItemId;
    player.hasBackpack = plain.hasBackpack;
    player.backpackMedkits = plain.backpackMedkits;
    player.backpackWeapons = new ArraySchema<string>(...plain.backpackWeapons);
    player.pointsEarned = plain.pointsEarned ?? player.pointsEarned;
  }

  private toMedkitPlayer(player: PlayerState): MedkitPlayerLike {
    return {
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      z: player.z,
      hp: player.hp,
      maxHp: player.maxHp,
      isAlive: player.isAlive,
      healingUntil: player.healingUntil,
      healingStartX: player.healingStartX,
      healingStartZ: player.healingStartZ,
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
    player.healingStartZ = plain.healingStartZ;
    player.handItemId = plain.handItemId;
    player.pocketItemId = plain.pocketItemId;
    player.hasBackpack = plain.hasBackpack;
    player.backpackMedkits = plain.backpackMedkits;
  }

  /* ------------------------------------------------------------------------ */
  /* Fase 4: Equipos / Revivir / Ciclo / Victoria                            */
  /* ------------------------------------------------------------------------ */

  private setPhase(phase: "PRE_PURGE" | "PURGE_ACTIVE" | "PURGE_PAUSE" | "MATCH_END", durationMs: number): void {
    this.clearPhaseTimer();
    this.state.phase = phase;
    this.state.phaseEndsAt = durationMs > 0 ? Date.now() + durationMs : 0;
    if (phase === "PURGE_ACTIVE") this.state.purgeCycleCount += 1;
    if (phase !== "MATCH_END" && durationMs > 0) {
      this.phaseTimer = setTimeout(() => this.advancePhase(), durationMs);
    }
  }

  private advancePhase(): void {
    if (this.state.phase === "MATCH_END" || this.state.phase === "LOBBY_BUS" || this.state.phase === "BUS_TRANSIT") return;
    const next = getNextPhase(this.state.phase as "PRE_PURGE" | "PURGE_ACTIVE" | "PURGE_PAUSE");
    if (!next) return;
    this.setPhase(next.phase, next.durationMs);
    console.log(`[${ROOM_NAME}] Fase -> ${next.phase}`);
  }

  private resetMatchToLobby(): void {
    this.clearPhaseTimer();
    this.stopMovementLoop();
    this.state.phase = "LOBBY_BUS";
    this.state.phaseEndsAt = 0;
    this.state.purgeCycleCount = 0;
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
    let index = 0;
    for (const p of this.state.players.values()) {
      p.hp = 100; p.maxHp = 100; p.isAlive = true; p.kills = 0; p.deaths = 0; p.healingUntil = 0; p.lastAttackAt = 0;
      p.pointsEarned = 0; p.revivesDone = 0; p.teamsFormedCount = 0; p.immunityUntil = 0; p.xpGained = 0;
      p.handItemId = ""; p.pocketItemId = ""; p.hasBackpack = false; p.backpackMedkits = 0;
      p.backpackWeapons = new ArraySchema<string>();
      p.uniqueToolsUsed = new ArraySchema<string>();
      p.teamId = ""; p.isReady = false;
      // reset position to bus-ish neutral; actual bus seat will be reassigned
      p.x = 0; p.y = 0; p.z = 0; p.rotY = 0; p.velocityY = 0; p.grounded = true;
      this.latestInputs.set(p.sessionId, sanitizeInput(null));
      index++;
    }
    this.reassignSeats();
  }

  private handleTeamMergeRequest(client: Client, payload: { targetSessionId?: string }): void {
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
      requesterSessionId: requester.sessionId,
      targetSessionId: target.sessionId,
      now: Date.now(),
    });
    if (!result.ok || !result.value) {
      client.send("error", { code: "MERGE_REJECTED", message: result.reason ?? "No se pudo crear la propuesta." });
      return;
    }
    // sync proposal to schema
    const prop = result.value;
    const propState = new MergeProposalState(prop.id, prop.requesterSessionId, prop.expiresAt);
    propState.pendingVoterIds = new ArraySchema<string>(...prop.pendingVoterIds);
    propState.acceptedIds = new ArraySchema<string>(...prop.acceptedIds);
    propState.rejectedIds = new ArraySchema<string>(...prop.rejectedIds);
    this.state.mergeProposals.set(prop.id, propState);

    // notify voters
    for (const voterId of prop.pendingVoterIds) {
      const c = this.clients.find((cc) => cc.sessionId === voterId);
      c?.send("notification", { code: "TEAM_MERGE_INVITE", message: `${requester.displayName} quiere formar equipo. Vota Aceptar/Rechazar.` });
    }
    client.send("notification", { code: "TEAM_MERGE_SENT", message: `Solicitud de equipo enviada a ${target.displayName}.` });
  }

  private handleTeamMergeVote(client: Client, payload: { proposalId?: string; accept?: boolean }): void {
    const proposalId = typeof payload?.proposalId === "string" ? payload.proposalId : "";
    const accept = payload?.accept === true;
    const propState = proposalId ? this.state.mergeProposals.get(proposalId) : undefined;
    if (!propState) return;
    const proposals = this.getMergeProposalsMap();
    // ensure map contains this one
    proposals.set(propState.id, this.mergeProposalToPlain(propState));
    const result = voteMergeProposal({ proposals, proposalId: propState.id, voterSessionId: client.sessionId, accept });
    if (!result.ok || !result.value) {
      client.send("error", { code: "MERGE_VOTE_REJECTED", message: result.reason ?? "No se pudo votar." });
      return;
    }
    const p = result.value;
    this.applyMergeProposalPlainToState(propState, p);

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
    let maxN = this.nextTeamSeq - 1;
    this.state.teams.forEach((t) => { if (t.teamNumber > maxN) maxN = t.teamNumber; });
    const reservedTeamNumber = maxN + 1;
    const res = resolveMergeProposal({ teams, players, proposal, now: Date.now(), phase: this.state.phase, reservedTeamNumber });
    if (res.mergedTeamId) this.nextTeamSeq = Math.max(this.nextTeamSeq, reservedTeamNumber + 1);

    // sync teams to schema
    this.syncTeamsToSchema(teams, players);
    this.state.mergeProposals.delete(proposalId);

    if (this.state.phase === "LOBBY_BUS") {
      this.reassignSeats();
    }
    this.checkVictoryCondition();
  }

  private handleReviveTeammateRequest(client: Client, payload: { targetSessionId?: string }): void {
    const rescuer = this.state.players.get(client.sessionId);
    const targetId = typeof payload?.targetSessionId === "string" ? payload.targetSessionId : "";
    const target = targetId ? this.state.players.get(targetId) : undefined;
    if (!rescuer || !target) return;
    const teamState = rescuer.teamId ? this.state.teams.get(rescuer.teamId) : undefined;
    const rescuerPlain = this.toRevivePlayer(rescuer);
    const targetPlain = this.toRevivePlayer(target);
    const teamPlain = teamState ? { id: teamState.id, points: teamState.points, memberSessionIds: Array.from(teamState.memberSessionIds) } : null;
    const check = canRevive({ phase: this.state.phase, rescuer: rescuerPlain, target: targetPlain, team: teamPlain });
    if (!check.ok || !teamState || !teamPlain) {
      client.send("error", { code: "REVIVE_REJECTED", message: check.reason ?? "No se pudo revivir." });
      return;
    }
    applyRevive({ rescuer: rescuerPlain, target: targetPlain, team: teamPlain });
    this.applyRevivePlayer(rescuer, rescuerPlain);
    this.applyRevivePlayer(target, targetPlain);
    teamState.points = teamPlain.points;
    client.send("notification", { code: "REVIVE_OK", message: `Reviviste a ${target.displayName} (-7 pts).` });
    const targetClient = this.clients.find((c) => c.sessionId === target.sessionId);
    targetClient?.send("notification", { code: "REVIVED", message: `Has sido revivido por ${rescuer.displayName}.` });
  }

  private checkVictoryCondition(): void {
    if (!(this.state.phase === "PRE_PURGE" || this.state.phase === "PURGE_ACTIVE" || this.state.phase === "PURGE_PAUSE")) return;
    const players = [...this.state.players.values()].map((p) => ({ sessionId: p.sessionId, teamId: p.teamId, isAlive: p.isAlive }));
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
    // XP + persistencia
    for (const p of this.state.players.values()) {
      const isWinner = (winner.winnerType === "TEAM" && p.teamId !== "" && p.teamId === winner.winnerId) || (winner.winnerType === "SOLO" && p.sessionId === winner.winnerId);
      p.xpGained = calculateMatchXp({ kills: p.kills, uniqueToolsUsed: Array.from(p.uniqueToolsUsed), teamsFormedCount: p.teamsFormedCount, revivesDone: p.revivesDone }, isWinner);
      const progression = computeLevelProgression(p.totalXp + p.xpGained);
      p.level = progression.level;
      p.totalXp = progression.totalXp;
      p.xpIntoCurrentLevel = progression.xpIntoCurrentLevel;
      p.xpForNextLevel = progression.xpForNextLevel;
    }
    this.clearPhaseTimer();
    this.state.phase = "MATCH_END";
    this.state.phaseEndsAt = 0;
    console.log(`[${ROOM_NAME}] MATCH_END. Ganador: ${this.state.winnerType} ${this.state.winnerName}`);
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
    this.state.players.forEach((p) => { map.set(p.sessionId, { sessionId: p.sessionId, teamId: p.teamId, isAlive: p.isAlive, immunityUntil: p.immunityUntil, teamsFormedCount: p.teamsFormedCount }); });
    return map;
  }
  private getMergeProposalsMap(): Map<string, MergeProposalLike> {
    const map = new Map<string, MergeProposalLike>();
    this.state.mergeProposals.forEach((p) => { map.set(p.id, this.mergeProposalToPlain(p)); });
    return map;
  }
  private mergeProposalToPlain(p: MergeProposalState): MergeProposalLike {
    return { id: p.id, requesterSessionId: p.requesterSessionId, pendingVoterIds: Array.from(p.pendingVoterIds), acceptedIds: Array.from(p.acceptedIds), rejectedIds: Array.from(p.rejectedIds), expiresAt: p.expiresAt };
  }
  private applyMergeProposalPlainToState(state: MergeProposalState, plain: MergeProposalLike): void {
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
    return { sessionId: p.sessionId, teamId: p.teamId, x: p.x, y: p.y, z: p.z, hp: p.hp, maxHp: p.maxHp, isAlive: p.isAlive, revivesDone: p.revivesDone, handItemId: p.handItemId, pocketItemId: p.pocketItemId, hasBackpack: p.hasBackpack, backpackWeapons: Array.from(p.backpackWeapons), backpackMedkits: p.backpackMedkits };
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
    const players = [...this.state.players.values()].map((p) => ({
      sessionId: p.sessionId,
      teamId: p.teamId,
    }));
    const assignments = assignBusSeats(players);
    applySeatAssignments(this.state.players, assignments);
  }

  private syncPlayersCount(): void {
    this.state.playersCount = this.state.players.size;
  }

  private clearPhaseTimer(): void {
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
  }

  private buildDisplayName(client: Client, preferredName?: string): string {
    const clean = (preferredName ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
    if (clean) return clean;
    const shortId = client.sessionId.slice(0, 4).toUpperCase();
    return `Jugador ${shortId}`;
  }

  private async hydratePlayerProfile(sessionId: string, requestedUserId: string | undefined, requestedName: string): Promise<void> {
    const player = this.state.players.get(sessionId);
    if (!player) return;
    const profile = await userRepository.getOrCreateUser({
      userId: requestedUserId,
      username: requestedName || player.displayName,
    });
    const current = this.state.players.get(sessionId);
    if (!current) return;
    current.userId = profile.userId;
    current.displayName = profile.username;
    current.outfitId = profile.appearance.outfitId;
    current.bodyType = profile.appearance.bodyType;
    current.hairstyleId = profile.appearance.hairstyleId;
    current.skinColor = profile.appearance.skinColor;
    current.beardId = profile.appearance.beardId;
    current.level = profile.level;
    current.totalXp = profile.totalXp;
    current.xpIntoCurrentLevel = profile.xpIntoCurrentLevel;
    current.xpForNextLevel = profile.xpForNextLevel;
  }

  private async persistMatchEnd(): Promise<void> {
    const endedAt = Date.now();
    const matchId = this.matchId || `match_${endedAt.toString(36)}`;
    const startedAt = this.matchStartedAt || endedAt;
    const players = [...this.state.players.values()];
    const winnerType = this.state.winnerType;
    const winnerId = this.state.winnerId;

    const playerStats = players.map((p) => {
      const won = (winnerType === "TEAM" && p.teamId !== "" && p.teamId === winnerId) || (winnerType === "SOLO" && p.sessionId === winnerId);
      return {
        userId: p.userId,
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
      };
    });

    await matchRepository.saveMatch({
      matchId,
      startedAt,
      endedAt,
      winnerType,
      winnerId,
      winnerName: this.state.winnerName,
      totalPlayers: players.length,
      players: playerStats,
    });

    for (const p of playerStats) {
      if (!p.userId) continue;
      const src = players.find((pp) => pp.sessionId === p.sessionId);
      await userRepository.applyMatchResult({
        userId: p.userId,
        username: p.username,
        xpGained: p.xpGained,
        kills: p.kills,
        deaths: p.deaths,
        pointsEarned: p.pointsEarned,
        revivesDone: p.revivesDone,
        teamsFormedCount: p.teamsFormedCount,
        uniqueToolsUsed: p.uniqueToolsUsed,
        won: p.won,
        appearance: {
          outfitId: (src?.outfitId ?? "itla_uniform") as CharacterAppearance["outfitId"],
          bodyType: (src?.bodyType ?? "standard") as CharacterAppearance["bodyType"],
          hairstyleId: (src?.hairstyleId ?? "short") as CharacterAppearance["hairstyleId"],
          skinColor: (src?.skinColor ?? "#C69066") as CharacterAppearance["skinColor"],
          beardId: (src?.beardId ?? "none") as CharacterAppearance["beardId"],
        },
      });
    }
  }
}
