import { BASE_HEALTH, XP_KILL } from "./balance.js";
import type { ItemId } from "./items.catalog.js";
import type { Vec3 } from "./map.js";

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

const normal: NpcStats = {
  difficulty: "normal", hp: BASE_HEALTH, killXp: XP_KILL, damageMultiplier: 0.45, attackCooldownMultiplier: 2.4,
  reactionMs: 680, detectionM: 9, speed: 0.56, evade: 0.2,
};
const coordinator: NpcStats = {
  difficulty: "ultra", hp: 200, killXp: 125, damageMultiplier: 0.55, attackCooldownMultiplier: 2.3,
  reactionMs: 360, detectionM: 13, speed: 0.68, evade: 0.45,
};
const rosy: NpcStats = {
  ...coordinator, hp: 300, killXp: 180, damageMultiplier: 0.68, attackCooldownMultiplier: 2.2,
  reactionMs: 260, detectionM: 14, speed: 0.73, evade: 0.55,
};
const rector: NpcStats = {
  ...coordinator, hp: 250, killXp: 250, damageMultiplier: 0.64, attackCooldownMultiplier: 2.2,
  reactionMs: 300, detectionM: 14, speed: 0.71, evade: 0.5,
};
const driver: NpcStats = {
  ...coordinator, hp: 155, killXp: 85, damageMultiplier: 0.55, attackCooldownMultiplier: 2.4,
  reactionMs: 420, detectionM: 11, speed: 0.64, evade: 0.35,
};

function entry(displayName: string, x: number, z: number, weapon: ItemId, hostile: NpcStats = normal) {
  return { displayName, spawn: { x, y: 0, z } satisfies Vec3, weapon, hostile, allied: normal } as const;
}

/** El identificador es también el nombre del GLB, sin extensión. Un docente por modelo. */
export const NPC_CATALOG = {
  rosy_navarro: entry("Rosy Navarro", 16, -19, "BROOM", rosy),
  rector_jimmy: entry("Rector Jimmy Rosario", -30, -14, "MOP", rector),
  francisco_genao: entry("Francisco Genao", 20, 16, "BROOM", coordinator),
  werner_olmos: entry("Werner Olmos", 24, 29, "MOP", coordinator),
  virginia_mercedes_rymer: entry("Virginia Mercedes Rymer", -21, 22, "BROOM", coordinator),
  chofer: entry("Chofer", -43, 48, "KEYBOARD", driver),
  alex: entry("Docente Alex", 13, 25, "KEYBOARD"),
  james: entry("Docente James", -34, 21, "ETHERNET_CABLE"),
  jody: entry("Docente Jody", -39, -23, "PHOTO_CAMERA"),
  leonard: entry("Docente Leonard", 11, -25, "KEYBOARD"),
  louise: entry("Docente Louise", 49, 6, "PHOTO_CAMERA"),
  megan: entry("Docente Megan", 43, 26, "ETHERNET_CABLE"),
  roth: entry("Docente Roth", -8, -3, "KEYBOARD"),
} as const;

export type NpcModel = keyof typeof NPC_CATALOG;
export const NPC_MODELS = Object.freeze(Object.keys(NPC_CATALOG) as NpcModel[]);
export const NAMED_NPC_MODELS = Object.freeze([
  "rosy_navarro",
  "rector_jimmy",
  "francisco_genao",
  "werner_olmos",
  "virginia_mercedes_rymer",
  "chofer",
] as const);
export type NamedNpcModel = (typeof NAMED_NPC_MODELS)[number];
export const isNamedNpcModel = (value: unknown): value is NamedNpcModel =>
  typeof value === "string" && (NAMED_NPC_MODELS as readonly string[]).includes(value);
export const NPC_ANIMATIONS_URL = "/models/animations.glb";
export const npcModelUrl = (model: NpcModel): string => `/models/characters/${model}.glb`;
export const characterModelUrl = npcModelUrl;
export const isNpcModel = (value: unknown): value is NpcModel =>
  typeof value === "string" && Object.hasOwn(NPC_CATALOG, value);
export const npcStats = (model: NpcModel, allied: boolean): NpcStats =>
  NPC_CATALOG[model][allied ? "allied" : "hostile"];

/** Mínimo de NPCs vivos que deben permanecer libres (sin equipo) en el campus. */
export const MIN_FREE_NPCS = 2;

export const NPC_AI = {
  repathMs: 600, memoryMs: 2300, patrolWaitMs: 1400, dodgeMs: 410,
  allyLeashM: 12, followM: 2.4, allyCatchupDistanceM: 3.5, allySprintSpeed: 1, maxPursuers: 3,
  separationM: 1.1, leaderSeparationM: 1.1, formationMinM: 1.85, formationMaxM: 2.15,
  driverExit: { x: -42, y: 0, z: 51 }, disembarkMs: 1100,
} as const;
