import { ArraySchema, Schema, type } from "@colyseus/schema";
import { BASE_HEALTH, XP_PER_LEVEL_BASE, type AnimState, type AttackStyle, type NpcModel, DEFAULT_CHARACTER_APPEARANCE, getSpawnPoint } from "@purge/shared";

/**
 * Estado autoritativo de un jugador sincronizado por Colyseus.
 * Fase 1-3: identidad, lobby, transform, apariencia, inventario y combate.
 */
export class PlayerState extends Schema {
  @type("string") sessionId = "";
  /** Solo el servidor asigna modelos de personal del campus. Vacío = humano. */
  @type("string") npcModel: NpcModel | "" = "";
  /** ID persistente (correo normalizado en Firestore). "" en NPCs. */
  @type("string") userId = "";
  /** Correo institucional verificado (ej. 20200001@itla.edu.do). "" en NPCs. */
  @type("string") email = "";
  /** Matrícula extraída del prefijo del correo. "" en NPCs. */
  @type("string") matricula = "";
  @type("string") displayName = "";
  /** "" = sin equipo (jugador individual). */
  @type("string") teamId = "";
  /** "" = sin asiento asignado en el bus. */
  @type("string") seatId = "";
  /** Orden secuencial de bajada del autobús (0..N solo humanos durante BUS_TRANSIT; -1 fuera de tránsito / NPCs). */
  @type("number") disembarkOrder = -1;
  /** ID del asiento del campus (`SEAT_POINTS`) ocupado actualmente; "" si está de pie. */
  @type("string") seatedSeatId = "";
  @type("boolean") isReady = false;

  @type("number") x = 0;
  @type("number") y = 0;
  @type("number") z = 0;
  /** Yaw en radianes. */
  @type("number") rotY = 0;

  /** Zona de audio/ubicación actual (ej. AUDIO_ZONE_EXTERIOR). */
  @type("string") zoneId = "AUDIO_ZONE_BUS";

  /** True si está dentro de ZONE_INFIRMARY_ED2. */
  @type("boolean") inInfirmary = false;

  // ---- Apariencia (Mixamo GLB + ropa sincronizada) ----
  @type("string") modelId: string = DEFAULT_CHARACTER_APPEARANCE.modelId;
  @type("string") outfitId: string = DEFAULT_CHARACTER_APPEARANCE.outfitId;
  @type("string") clothingColor: string = DEFAULT_CHARACTER_APPEARANCE.clothingColor;
  @type("string") bodyType: string = DEFAULT_CHARACTER_APPEARANCE.bodyType;
  @type("string") hairstyleId: string = DEFAULT_CHARACTER_APPEARANCE.hairstyleId;
  @type("string") skinColor: string = DEFAULT_CHARACTER_APPEARANCE.skinColor;
  @type("string") beardId: string = DEFAULT_CHARACTER_APPEARANCE.beardId;

  // ---- Inventario (Fase 2) ----
  @type("string") handItemId: string = "";
  @type("string") pocketItemId: string = "";
  @type("boolean") hasBackpack = false;
  @type(["string"]) backpackWeapons = new ArraySchema<string>();
  @type("number") backpackMedkits = 0;

  // ---- Combate (Fase 3) ----
  @type("number") hp: number = BASE_HEALTH;
  @type("number") maxHp: number = BASE_HEALTH;
  @type("boolean") isAlive = true;
  @type("number") lastAttackAt = 0;
  @type("number") healingUntil = 0;
  @type("number") kills = 0;
  @type("number") deaths = 0;
  @type(["string"]) uniqueToolsUsed = new ArraySchema<string>();

  // ---- Fase 4 ----
  @type("number") pointsEarned = 0;
  @type("number") revivesDone = 0;
  @type("number") teamsFormedCount = 0;
  @type("number") immunityUntil = 0;
  @type("number") xpGained = 0;

  // ---- Persistencia / Progresión (Fase 5A) ----
  @type("number") level = 1;
  @type("number") totalXp = 0;
  @type("number") xpIntoCurrentLevel = 0;
  @type("number") xpForNextLevel: number = XP_PER_LEVEL_BASE;

  @type("number") velocityY = 0;
  @type("boolean") grounded = true;
  @type("number") lastProcessedSeq = 0;
  @type("string") animState: AnimState = "seated";
  @type("string") attackStyle: AttackStyle = "melee";

  // ---- Combate y movilidad Bloque 2 (sincronizados) ----
  @type("boolean") crouch = false;
  @type("boolean") dodge = false;
  @type("number") dodgeUntil = 0;
  @type("number") dodgeReadyAt = 0;
  @type("boolean") hit = false;
  @type("number") lastHitAt = 0;
  @type("boolean") heavyHit = false;
  @type("boolean") dead = false;
  @type("boolean") diedMoving = false;
  @type("number") comboStep = 0;
  @type("boolean") pickup = false;
  @type("number") lastPickupAt = 0;
  @type("number") areaAttackReadyAt = 0;
  @type("number") lastAreaAttackAt = 0;

  attackReadyAt = 0;
  npcBonusXp = 0;
  inputReceivedAt = 0;
  /** Posición al iniciar canalización de botiquín (server-only). */
  healingStartX = 0;
  healingStartY = 0;
  healingStartZ = 0;
  /** Estado auxiliar server-only para esquive, impacto, recogida y muerte en movimiento. */
  dodgeDirX = 0;
  dodgeDirZ = 0;
  hitUntil = 0;
  pickupUntil = 0;
  wasMoving = false;

  constructor(sessionId: string, displayName: string) {
    super();
    this.sessionId = sessionId;
    this.displayName = displayName;
  }

  /** Coloca al jugador en un punto de spawn del campus mirando hacia el campus (-Z). */
  applySpawn(index: number): void {
    const p = getSpawnPoint(index);
    this.animState = "idle";
    this.seatedSeatId = "";
    this.disembarkOrder = -1;
    this.x = p.x;
    this.y = p.y;
    this.z = p.z;
    this.rotY = 0;
    this.velocityY = 0;
    this.grounded = true;
  }
}
