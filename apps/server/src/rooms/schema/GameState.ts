import { MapSchema, Schema, type } from "@colyseus/schema";
import { INITIAL_GAME_PHASE, type GamePhase } from "@purge/shared";
import { PlayerState } from "./PlayerState.js";
import { WorldItemState } from "./WorldItemState.js";
import { CorpseState } from "./CorpseState.js";
import { TeamState } from "./TeamState.js";
import { MergeProposalState } from "./MergeProposalState.js";

/**
 * Estado autoritativo sincronizado de `purge_room`.
 */
export class GameState extends Schema {
  /** Fase actual del flujo de partida (inicia en `LOBBY_BUS`). */
  @type("string") phase: GamePhase = INITIAL_GAME_PHASE;

  @type("string") hostSessionId = "";

  /** Cantidad de jugadores conectados a la sala. */
  @type("number") playersCount = 0;

  /** Epoch ms en que termina la fase actual (0 = sin temporizador). */
  @type("number") phaseEndsAt = 0;

  /** Epoch ms en que inició el tránsito del autobús (sincroniza recorrido y desembarque uno a uno). */
  @type("number") busTransitStartedAt = 0;

  /** Jugadores conectados indexados por sessionId. */
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();

  /** Objetos físicos en el mundo (loot/drops). */
  @type({ map: WorldItemState }) worldItems = new MapSchema<WorldItemState>();

  /** Cadáveres persistentes (nunca se eliminan). */
  @type({ map: CorpseState }) corpses = new MapSchema<CorpseState>();

  // Fase 4
  @type({ map: TeamState }) teams = new MapSchema<TeamState>();
  @type({ map: MergeProposalState }) mergeProposals = new MapSchema<MergeProposalState>();
  @type("number") purgeCycleCount = 0;
  /** True solo en partidas competitivas con >= 2 estudiantes humanos en bandos rivales. */
  @type("boolean") ranked = false;
  @type("string") winnerType: "" | "SOLO" | "TEAM" = "";
  @type("string") winnerId = "";
  @type("string") winnerName = "";
}
