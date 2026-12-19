import { BASE_HEALTH, XP_KILL } from "./balance.js";
import type { ItemId } from "./items.catalog.js";
import type { Vec3 } from "./map.js";

/** Configuración de combate. killXp es la recompensa TOTAL, no un plus sobre XP_KILL. */
export interface NpcStats {
  readonly difficulty: "normal" | "ultra";
  readonly hp: number;
  readonly killXp: number;
  readonly damageMultiplier: number;
  readonly reactionMs: number;
  readonly detectionM: number;
  readonly speed: number;
  readonly evade: number;
}

const normal: NpcStats = {
  difficulty: "normal", hp: BASE_HEALTH, killXp: XP_KILL, damageMultiplier: 1,
  reactionMs: 620, detectionM: 11, speed: 0.72, evade: 0.22,
};
const coordinator: NpcStats = {
  difficulty: "ultra", hp: 200, killXp: 125, damageMultiplier: 1.55,
  reactionMs: 180, detectionM: 22, speed: 0.97, evade: 0.78,
};
const rosy: NpcStats = {
  ...coordinator, hp: 300, killXp: 180, damageMultiplier: 1.8, reactionMs: 100, speed: 1, evade: 0.94,
};
const rector: NpcStats = {
  ...coordinator, hp: 250, killXp: 250, damageMultiplier: 1.7, reactionMs: 130, speed: 1, evade: 0.89,
};
const driver: NpcStats = {
  ...coordinator, hp: 155, killXp: 85, damageMultiplier: 1.4, reactionMs: 250, detectionM: 16, speed: 0.93, evade: 0.64,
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

export const NPC_AI = {
  repathMs: 600, memoryMs: 2300, patrolWaitMs: 1400, dodgeMs: 410,
  allyLeashM: 12, followM: 2.4, maxPursuers: 3,
  driverExit: { x: -42, y: 0, z: 51 }, disembarkMs: 1100,
} as const;
