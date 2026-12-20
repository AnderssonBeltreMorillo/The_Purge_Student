import { BASE_HEALTH, XP_KILL } from "./balance.js";
import { ITEM_IDS, ITEMS_CATALOG, type ItemId } from "./items.catalog.js";
import {
  ALL_ORIENTED_COLLIDERS,
  BUS_ROUTE,
  CAMPUS_COLLIDERS,
  SPAWN_BACKPACK_POINTS,
  SPAWN_LOOT_POINTS,
  circleIntersectsAABB,
  circleIntersectsOBB,
  prioritizeRotatedSpawns,
  shuffleFisherYates,
  spawnPointKey,
  type Vec3,
} from "./map.js";

/** Categoría jerárquica de rol para cada NPC del campus. */
export type NpcRole = "rosy" | "service" | "coordinator" | "teacher" | "rector" | "driver";

/** Configuración de combate. killXp es la recompensa TOTAL, no un plus sobre XP_KILL. */
export interface NpcStats {
  readonly difficulty: "normal" | "ultra";
  readonly hp: number;
  readonly killXp: number;
  readonly damageMultiplier: number;
  readonly attackCooldownMultiplier: number;
  readonly reactionMs: number;
  readonly detectionM: number;
  readonly speed: number;
  readonly evade: number;
}

/**
 * Jerarquía exacta por rol y balance jugable ("Difícil jugable"):
 * - Rosy Navarro (Transportación): máxima vida (220 HP), daño normal (1.00x).
 * - Personal de servicio / mayordomía: vida alta (170 HP), golpes débiles (0.75x).
 * - Encargados de carrera: vida alta (150 HP), golpes fuertes (1.20x).
 * - Maestros: vida media-baja (105 HP, más fáciles de matar que los encargados), golpes fuertes (1.20x).
 * - Rector Jimmy: vida igual a maestros (105 HP), daño +25% sobre el nivel Fuerte (1.50x).
 * - Chofer(es): vida baja (85 HP), golpes medios (1.00x).
 * Velocidad tope <= 4.25 m/s (0.785 × 5.4 m/s) y TTK 1v1 contra 100 HP >= 10 s.
 */
const alliedBase: NpcStats = {
  difficulty: "normal", hp: BASE_HEALTH, killXp: XP_KILL, damageMultiplier: 0.5, attackCooldownMultiplier: 2.6,
  reactionMs: 650, detectionM: 10, speed: 0.58, evade: 0.22,
};
const rosy: NpcStats = {
  difficulty: "ultra", hp: 220, killXp: 180, damageMultiplier: 1.0, attackCooldownMultiplier: 3.3,
  reactionMs: 240, detectionM: 16, speed: 0.77, evade: 0.55,
};
const service: NpcStats = {
  difficulty: "ultra", hp: 170, killXp: 110, damageMultiplier: 0.75, attackCooldownMultiplier: 2.8,
  reactionMs: 420, detectionM: 13, speed: 0.66, evade: 0.35,
};
const coordinator: NpcStats = {
  difficulty: "ultra", hp: 150, killXp: 150, damageMultiplier: 1.2, attackCooldownMultiplier: 4.25,
  reactionMs: 320, detectionM: 15, speed: 0.72, evade: 0.45,
};
const teacher: NpcStats = {
  difficulty: "normal", hp: 105, killXp: 85, damageMultiplier: 1.2, attackCooldownMultiplier: 4.25,
  reactionMs: 580, detectionM: 11, speed: 0.62, evade: 0.25,
};
const rector: NpcStats = {
  difficulty: "ultra", hp: 105, killXp: 250, damageMultiplier: 1.5, attackCooldownMultiplier: 4.25,
  reactionMs: 260, detectionM: 16, speed: 0.75, evade: 0.5,
};
const driver: NpcStats = {
  difficulty: "ultra", hp: 85, killXp: 75, damageMultiplier: 1.0, attackCooldownMultiplier: 3.45,
  reactionMs: 380, detectionM: 13, speed: 0.68, evade: 0.35,
};

const STATS_BY_ROLE: Readonly<Record<NpcRole, NpcStats>> = {
  rosy,
  service,
  coordinator,
  teacher,
  rector,
  driver,
};

/** Identificadores de variante visual aplicada en cliente sobre un modelo GLB base. */
export type NpcVisualVariant =
  | "chofer_polo_navy"
  | "chofer_sport_black"
  | "chofer_shirt_gray"
  | "chofer_sweater_green"
  | "chofer_shirt_wine"
  | "rosy_alt"
  | "genao_bald";

export interface NpcCatalogEntry {
  readonly displayName: string;
  readonly role: NpcRole;
  readonly spawn: Vec3;
  readonly weapon: ItemId;
  readonly hostile: NpcStats;
  readonly allied: NpcStats;
  /** Nombre del archivo `.glb` base en `/models/characters/`. */
  readonly baseModel: string;
  /** Variante visual específica (solo para los 7 NPCs variantes). */
  readonly variant?: NpcVisualVariant;
}

function entry(
  displayName: string,
  role: NpcRole,
  x: number,
  z: number,
  weapon: ItemId,
  baseModel?: string,
  variant?: NpcVisualVariant,
): NpcCatalogEntry {
  const hostile = STATS_BY_ROLE[role];
  return {
    displayName,
    role,
    spawn: { x, y: 0, z } satisfies Vec3,
    weapon,
    hostile,
    allied: { ...alliedBase, hp: hostile.hp, killXp: hostile.killXp },
    baseModel: baseModel ?? "",
    ...(variant ? { variant } : {}),
  };
}

/** Catálogo completo de 20 NPCs del campus real del ITLA (13 base + 7 variantes). */
export const NPC_CATALOG = {
  rosy_navarro: entry("Rosy Navarro", "rosy", -3, 32, "BROOM", "rosy_navarro"),
  rector_jimmy: entry("Rector Jimmy Rosario", "rector", -57, 8, "MOP", "rector_jimmy"),
  francisco_genao: entry("Francisco Genao", "coordinator", -23, 110, "BROOM", "francisco_genao"),
  werner_olmos: entry("Werner Olmos", "coordinator", -3, 90, "MOP", "werner_olmos"),
  virginia_mercedes_rymer: entry("Virginia Mercedes Rymer", "coordinator", -70, 101, "BROOM", "virginia_mercedes_rymer"),
  chofer: entry("Chofer", "driver", -51.5, 129.8, "KEYBOARD", "chofer"),
  // 5 choferes adicionales con atuendos distintos reemplazando la camisa habitual
  chofer_ruta_2: entry("Ramón Peguero", "driver", -42, 58, "KEYBOARD", "chofer", "chofer_polo_navy"),
  chofer_ruta_3: entry("Dionisio Vargas", "driver", -38, 18, "KEYBOARD", "chofer", "chofer_sport_black"),
  chofer_ruta_4: entry("Kelvin Santana", "driver", 0, 126, "KEYBOARD", "chofer", "chofer_shirt_gray"),
  chofer_ruta_5: entry("Eusebio Mejía", "driver", -18, -18, "KEYBOARD", "chofer", "chofer_sweater_green"),
  chofer_ruta_6: entry("Héctor Polanco", "driver", 28, 20, "KEYBOARD", "chofer", "chofer_shirt_wine"),
  // Personal de servicio / mayordomía (variantes)
  variante_rosy: entry("Camila Almonte", "service", 11, 8, "BROOM", "rosy_navarro", "rosy_alt"),
  variante_genao: entry("Roberto Alcántara", "service", 40, 76, "BROOM", "francisco_genao", "genao_bald"),
  // 7 maestros
  alex: entry("Docente Alex", "teacher", -58, 63, "KEYBOARD", "alex"),
  james: entry("Docente James", "teacher", 36, 102, "ETHERNET_CABLE", "james"),
  jody: entry("Docente Jody", "teacher", -35, -14, "PHOTO_CAMERA", "jody"),
  leonard: entry("Docente Leonard", "teacher", 33, 131, "KEYBOARD", "leonard"),
  louise: entry("Docente Louise", "teacher", 64, -1, "PHOTO_CAMERA", "louise"),
  megan: entry("Docente Megan", "teacher", 78, -13, "ETHERNET_CABLE", "megan"),
  roth: entry("Docente Roth", "teacher", -26, 18, "KEYBOARD", "roth"),
} as const satisfies Record<string, NpcCatalogEntry>;

export type NpcModel = keyof typeof NPC_CATALOG;
export const NPC_MODELS = Object.freeze(Object.keys(NPC_CATALOG) as NpcModel[]);
export const NEW_NPC_MODELS = Object.freeze([
  "chofer_ruta_2",
  "chofer_ruta_3",
  "chofer_ruta_4",
  "chofer_ruta_5",
  "chofer_ruta_6",
  "variante_rosy",
  "variante_genao",
] as const satisfies readonly NpcModel[]);
export const NAMED_NPC_MODELS = Object.freeze([
  "rosy_navarro",
  "rector_jimmy",
  "francisco_genao",
  "werner_olmos",
  "virginia_mercedes_rymer",
  "chofer",
  ...NEW_NPC_MODELS,
] as const);
export type NamedNpcModel = (typeof NAMED_NPC_MODELS)[number];
export const isNamedNpcModel = (value: unknown): value is NamedNpcModel =>
  typeof value === "string" && (NAMED_NPC_MODELS as readonly string[]).includes(value);
export const NPC_ANIMATIONS_URL = "/models/animations.glb";
export const npcModelUrl = (model: NpcModel): string => `/models/characters/${NPC_CATALOG[model].baseModel || model}.glb`;
export const characterModelUrl = npcModelUrl;
export const getNpcVisualVariant = (model: string): NpcVisualVariant | undefined =>
  isNpcModel(model) ? (NPC_CATALOG[model] as NpcCatalogEntry).variant : undefined;
export const isNpcModel = (value: unknown): value is NpcModel =>
  typeof value === "string" && Object.hasOwn(NPC_CATALOG, value);

/** Equipo único que agrupa a los NPCs vivos que quedan libres al iniciar la Purga. */
export const FREE_NPC_TEAM_ID = "team_npcs";
export const FREE_NPC_TEAM_NAME = "Docentes del ITLA";
export const isFreeNpcTeamId = (teamId: string | undefined): boolean => teamId === FREE_NPC_TEAM_ID;
/** True únicamente si el NPC fue reclutado por un equipo humano (no libre ni en `team_npcs`). */
export const isNpcRecruited = (teamId: string | undefined): boolean =>
  typeof teamId === "string" && teamId.trim() !== "" && teamId !== FREE_NPC_TEAM_ID;

/** Mínimo de NPCs vivos que deben permanecer libres (sin equipo humano) en el campus. */
export const MIN_FREE_NPCS = 2;

/** Factor máximo de velocidad del equipo unificado de NPCs libres (0.785 × 5.4 = 4.239 m/s <= 4.25 m/s). */
export const FREE_NPC_TEAM_MAX_SPEED_FACTOR = 0.785;

/** Nivel máximo que otorga bonificación de escalado a NPCs aliados. */
export const ALLY_SCALING_MAX_LEVEL = 21;

/** Escala gradualmente los stats de un NPC aliado según el nivel del jugador líder (con tope justo). */
export function scaleAlliedNpcStats(base: NpcStats, leaderLevel = 1): NpcStats {
  const safeLevel = Number.isFinite(leaderLevel) ? Math.floor(leaderLevel) : 1;
  const bonus = Math.max(0, Math.min(ALLY_SCALING_MAX_LEVEL - 1, safeLevel - 1));
  if (bonus === 0) return base;
  const t = bonus / (ALLY_SCALING_MAX_LEVEL - 1);
  return {
    ...base,
    damageMultiplier: Number((base.damageMultiplier * (1 + t * 0.65)).toFixed(3)),
    attackCooldownMultiplier: Number((base.attackCooldownMultiplier * (1 - t * 0.35)).toFixed(3)),
    reactionMs: Math.max(220, Math.round(base.reactionMs * (1 - t * 0.55))),
    detectionM: Number((base.detectionM + t * 4).toFixed(2)),
    evade: Number(Math.min(0.65, base.evade + t * 0.25).toFixed(3)),
  };
}

/** Perfil "Difícil jugable" del equipo único de NPCs libres en Purga (velocidad <= 4.25 m/s, TTK 1v1 >= 10 s). */
export function freeTeamNpcStats(base: NpcStats): NpcStats {
  return {
    ...base,
    reactionMs: Math.max(200, Math.round(base.reactionMs * 0.85)),
    detectionM: Math.min(18, base.detectionM + 2),
    speed: Math.min(FREE_NPC_TEAM_MAX_SPEED_FACTOR, Number((base.speed + 0.03).toFixed(3))),
    evade: Number(Math.min(0.62, base.evade + 0.06).toFixed(3)),
  };
}

export const npcStats = (
  model: NpcModel,
  alliedOrTeamId: boolean | string,
  leaderLevel = 1,
): NpcStats => {
  const entryDef = NPC_CATALOG[model];
  if (typeof alliedOrTeamId === "string") {
    if (isNpcRecruited(alliedOrTeamId)) return scaleAlliedNpcStats(entryDef.allied, leaderLevel);
    if (isFreeNpcTeamId(alliedOrTeamId)) return freeTeamNpcStats(entryDef.hostile);
    return entryDef.hostile;
  }
  return alliedOrTeamId ? scaleAlliedNpcStats(entryDef.allied, leaderLevel) : entryDef.hostile;
};

/** Ítems estrictamente prohibidos para docentes/NPCs (exclusivos de jugadores humanos). */
export const NPC_FORBIDDEN_ITEMS: ReadonlySet<ItemId> = new Set<ItemId>(["BACKPACK", "MEDKIT"]);

/** True si un objeto está prohibido para docentes/NPCs (mochilas y botiquines). */
export function isNpcForbiddenItem(itemKey: string): boolean {
  return itemKey === "BACKPACK" || itemKey === "MEDKIT";
}

/** Armas elegibles para rotación aleatoria de NPCs entre partidas (calibradas <= 25 daño, nunca BACKPACK ni MEDKIT). */
export const NPC_ROTATABLE_WEAPONS: readonly ItemId[] = Object.freeze(
  ITEM_IDS.filter(
    (id) =>
      ITEMS_CATALOG[id].kind === "WEAPON" &&
      !isNpcForbiddenItem(id) &&
      ITEMS_CATALOG[id].damage <= 25,
  ),
);

/** Tiempo mínimo garantizado (ms) para eliminar 1v1 a un estudiante con 100 HP por un NPC hostil. */
export const NPC_MIN_HOSTILE_TTK_MS = 10_000;

/**
 * Calcula el cooldown real de ataque de un NPC aplicando su multiplicador de rol y garantizando
 * un TTK 1v1 >= `NPC_MIN_HOSTILE_TTK_MS` (10 s) contra `BASE_HEALTH` cuando actúa como hostil.
 */
export function getNpcWeaponCooldownMs(
  model: NpcModel,
  teamId: string,
  weaponId: ItemId,
  leaderLevel = 1,
): number {
  const item = ITEMS_CATALOG[weaponId];
  const stats = npcStats(model, teamId, leaderLevel);
  const baseCooldown = Math.max(1, Math.round(item.cooldownMs * stats.attackCooldownMultiplier));
  if (isNpcRecruited(teamId)) return baseCooldown;

  const hitDamage = Math.max(1, Math.round(item.damage * stats.damageMultiplier));
  const hitsToKill = Math.max(1, Math.ceil(BASE_HEALTH / hitDamage));
  const intervalsToKill = Math.max(1, hitsToKill - 1);
  const minCooldownForTtk = Math.ceil(NPC_MIN_HOSTILE_TTK_MS / intervalsToKill);
  return Math.max(baseCooldown, minCooldownForTtk);
}

/** Devuelve el rol jerárquico asignado a un NPC del catálogo. */
export function getNpcRole(model: NpcModel): NpcRole {
  return NPC_CATALOG[model].role;
}

/**
 * Rota aleatoriamente el arma equipada inicial de cada NPC entre partidas,
 * evitando repetir el arma previa del mismo NPC y excluyendo siempre BACKPACK y MEDKIT.
 */
export function selectRotatedNpcWeapons(
  previousByModel?: ReadonlyMap<NpcModel, ItemId>,
  rng: () => number = Math.random,
): Map<NpcModel, ItemId> {
  const result = new Map<NpcModel, ItemId>();
  const pool = shuffleFisherYates(NPC_ROTATABLE_WEAPONS, rng);
  let cursor = 0;

  for (const model of NPC_MODELS) {
    const prev = previousByModel?.get(model);
    let picked = pool[cursor % pool.length];
    if (prev && picked === prev && pool.length > 1) {
      picked = pool[(cursor + 1) % pool.length];
    }
    if (prev && picked === prev && pool.length > 2) {
      const alt = pool.find((w) => w !== prev && !isNpcForbiddenItem(w));
      if (alt) picked = alt;
    }
    result.set(model, isNpcForbiddenItem(picked) ? NPC_CATALOG[model].weapon : picked);
    cursor += 1;
  }
  return result;
}

export const NPC_AI = {
  repathMs: 600, memoryMs: 2300, patrolWaitMs: 1400, dodgeMs: 410,
  allyLeashM: 12, followM: 2.4, allyCatchupDistanceM: 3.5, allySprintSpeed: 1, maxPursuers: 3,
  separationM: 1.1, leaderSeparationM: 1.1, formationMinM: 1.85, formationMaxM: 2.15,
  spawnMinSeparationM: 1.5,
  driverExit: BUS_ROUTE.driverExit, disembarkMs: 1100,
} as const;

const NPC_SPAWN_CLEARANCE_M = 0.45;
const FLOOR1_ORIENTED_COLLIDERS = ALL_ORIENTED_COLLIDERS.filter(
  (o) => o.y - o.height * 0.5 <= 1.6 && o.y + o.height * 0.5 >= 0.1,
);

/** Pool deduplicado de todos los puntos transitables válidos del campus para spawns dinámicos de NPCs. */
function buildNpcSpawnPool(): Vec3[] {
  const seen = new Set<string>();
  const pool: Vec3[] = [];
  const raw: Vec3[] = [
    ...NPC_MODELS.map((m) => NPC_CATALOG[m].spawn),
    ...SPAWN_LOOT_POINTS,
    ...SPAWN_BACKPACK_POINTS,
  ];
  for (const p of raw) {
    const candidate: Vec3 = { x: p.x, y: 0, z: p.z };
    const key = spawnPointKey(candidate);
    if (seen.has(key)) continue;
    if (CAMPUS_COLLIDERS.some((box) => circleIntersectsAABB(candidate.x, candidate.z, NPC_SPAWN_CLEARANCE_M, box))) {
      continue;
    }
    if (FLOOR1_ORIENTED_COLLIDERS.some((obb) => circleIntersectsOBB(candidate.x, candidate.z, NPC_SPAWN_CLEARANCE_M, obb))) {
      continue;
    }
    seen.add(key);
    pool.push(candidate);
  }
  return pool;
}

const VALID_NPC_SPAWN_POOL: readonly Vec3[] = Object.freeze(buildNpcSpawnPool());

/**
 * Selecciona aleatoriamente las posiciones iniciales de los 20 NPCs rotando respecto a la partida anterior,
 * garantizando separación mínima de `1.5 m` entre NPCs y 0 colisiones con muros.
 */
export function selectDynamicNpcSpawns(
  previousByModel?: ReadonlyMap<NpcModel, string>,
  rng: () => number = Math.random,
): Map<NpcModel, Vec3> {
  const previousUsed = new Set<string>(previousByModel ? previousByModel.values() : []);
  const orderedPool = prioritizeRotatedSpawns(VALID_NPC_SPAWN_POOL, previousUsed, rng);
  const models = shuffleFisherYates(NPC_MODELS, rng);
  const assigned = new Map<NpcModel, Vec3>();
  const chosen: Vec3[] = [];

  const canPlace = (p: Vec3) =>
    chosen.every((other) => Math.hypot(p.x - other.x, p.z - other.z) >= NPC_AI.spawnMinSeparationM);

  for (const model of models) {
    const prevKey = previousByModel?.get(model);
    let pick = orderedPool.find((p) => spawnPointKey(p) !== prevKey && canPlace(p));
    if (!pick) pick = orderedPool.find((p) => canPlace(p));
    if (!pick) pick = { ...NPC_CATALOG[model].spawn };
    assigned.set(model, { x: pick.x, y: 0, z: pick.z });
    chosen.push(pick);
  }
  return assigned;
}
