import { MEDKIT_HEAL, MEDKIT_USE_MS } from "./balance.js";

/** Tamaño de inventario de un objeto. */
export type ItemSize = "SMALL" | "LARGE";

/** Naturaleza de uso del objeto. */
export type ItemKind = "WEAPON" | "MEDICAL";

/** Categoría de peso físico (define cadencia y velocidad visual de golpe). */
export type ItemWeight = "LIGHT" | "MEDIUM" | "HEAVY";

/** Identificadores estables del catálogo (14 objetos + botiquín). */
export const ITEM_IDS = [
  // Pequeños
  "STONE",
  "ETHERNET_CABLE",
  "BOOK",
  "KEYBOARD",
  "PHOTO_CAMERA",
  "MECHATRONICS_TOOLS",
  // Botiquín
  "MEDKIT",
  // Grandes
  "BACKPACK",
  "BROOM",
  "MOP",
  "SMALL_TRASH_CAN",
  "LAPTOP",
  "ROBOT_ARM",
  "MONITOR",
  "CHAIR",
] as const;

export type ItemId = (typeof ITEM_IDS)[number];

/** Definición tipada de un objeto del catálogo. */
export interface ItemDefinition {
  /** Identificador estable. */
  readonly id: ItemId;
  /** Nombre visible en español. */
  readonly name: string;
  /** Arma o curación. */
  readonly kind: ItemKind;
  /** Tamaño para las reglas de inventario. */
  readonly size: ItemSize;
  /** Categoría de peso físico. */
  readonly weight: ItemWeight;
  /** Daño en HP (0 si no inflige daño). */
  readonly damage: number;
  /** Curación en HP (0 si no cura). */
  readonly heal: number;
  /** Alcance cuerpo a cuerpo en metros (0 si es de uso propio). */
  readonly rangeMeters: number;
  /** Alcance de lanzamiento en metros (Piedra o Libro). */
  readonly throwRangeMeters?: number;
  /** Cooldown entre golpes / duración de uso en milisegundos. */
  readonly cooldownMs: number;
  /** Duración equivalente en segundos (derivada de `cooldownMs`). */
  readonly useDurationSeconds: number;
}

/**
 * Catálogo exacto de los 14 objetos + botiquín.
 * Cualquier ajuste de daño, alcance, peso o cooldown se hace únicamente aquí.
 *
 * Categorías de peso:
 * - LIGHT  (450–650 ms): golpe rápido, daño bajo-medio.
 * - MEDIUM (750–950 ms): golpe moderado, daño medio.
 * - HEAVY  (1250–1600 ms): golpe lento, daño alto y mayor alcance.
 */
export const ITEMS_CATALOG = {
  // ---------------------------- Ligeras (SMALL) ----------------------------
  STONE: {
    id: "STONE",
    name: "Piedra",
    kind: "WEAPON",
    size: "SMALL",
    weight: "LIGHT",
    damage: 12,
    heal: 0,
    rangeMeters: 1.5,
    throwRangeMeters: 8.0,
    cooldownMs: 480,
    useDurationSeconds: 0.48,
  },
  ETHERNET_CABLE: {
    id: "ETHERNET_CABLE",
    name: "Cable de Ethernet",
    kind: "WEAPON",
    size: "SMALL",
    weight: "LIGHT",
    damage: 14,
    heal: 0,
    rangeMeters: 2.6,
    cooldownMs: 520,
    useDurationSeconds: 0.52,
  },
  BOOK: {
    id: "BOOK",
    name: "Libro",
    kind: "WEAPON",
    size: "SMALL",
    weight: "LIGHT",
    damage: 15,
    heal: 0,
    rangeMeters: 1.6,
    throwRangeMeters: 1.6,
    cooldownMs: 560,
    useDurationSeconds: 0.56,
  },
  PHOTO_CAMERA: {
    id: "PHOTO_CAMERA",
    name: "Cámara de fotografía",
    kind: "WEAPON",
    size: "SMALL",
    weight: "LIGHT",
    damage: 17,
    heal: 0,
    rangeMeters: 1.6,
    cooldownMs: 620,
    useDurationSeconds: 0.62,
  },

  // ---------------------------- Medianas (SMALL) ---------------------------
  KEYBOARD: {
    id: "KEYBOARD",
    name: "Teclado",
    kind: "WEAPON",
    size: "SMALL",
    weight: "MEDIUM",
    damage: 20,
    heal: 0,
    rangeMeters: 1.7,
    cooldownMs: 760,
    useDurationSeconds: 0.76,
  },
  MECHATRONICS_TOOLS: {
    id: "MECHATRONICS_TOOLS",
    name: "Herramientas de mecatrónica",
    kind: "WEAPON",
    size: "SMALL",
    weight: "MEDIUM",
    damage: 22,
    heal: 0,
    rangeMeters: 1.7,
    cooldownMs: 800,
    useDurationSeconds: 0.8,
  },

  // ---------------------------- Botiquín -----------------------------------
  MEDKIT: {
    id: "MEDKIT",
    name: "Botiquín",
    kind: "MEDICAL",
    size: "SMALL",
    weight: "LIGHT",
    damage: 0,
    heal: MEDKIT_HEAL,
    rangeMeters: 0,
    cooldownMs: MEDKIT_USE_MS,
    useDurationSeconds: MEDKIT_USE_MS / 1000,
  },

  // ---------------------------- Grandes (LIGHT/MEDIUM) ---------------------
  BACKPACK: {
    id: "BACKPACK",
    name: "Mochila en mano",
    kind: "WEAPON",
    size: "LARGE",
    weight: "LIGHT",
    damage: 14,
    heal: 0,
    rangeMeters: 1.8,
    cooldownMs: 640,
    useDurationSeconds: 0.64,
  },
  BROOM: {
    id: "BROOM",
    name: "Escoba",
    kind: "WEAPON",
    size: "LARGE",
    weight: "MEDIUM",
    damage: 22,
    heal: 0,
    rangeMeters: 2.8,
    cooldownMs: 820,
    useDurationSeconds: 0.82,
  },
  MOP: {
    id: "MOP",
    name: "Trapeador",
    kind: "WEAPON",
    size: "LARGE",
    weight: "MEDIUM",
    damage: 22,
    heal: 0,
    rangeMeters: 2.8,
    cooldownMs: 840,
    useDurationSeconds: 0.84,
  },
  LAPTOP: {
    id: "LAPTOP",
    name: "Laptop",
    kind: "WEAPON",
    size: "LARGE",
    weight: "MEDIUM",
    damage: 25,
    heal: 0,
    rangeMeters: 1.8,
    cooldownMs: 880,
    useDurationSeconds: 0.88,
  },
  ROBOT_ARM: {
    id: "ROBOT_ARM",
    name: "Pata o brazo de robot",
    kind: "WEAPON",
    size: "LARGE",
    weight: "MEDIUM",
    damage: 29,
    heal: 0,
    rangeMeters: 2.2,
    cooldownMs: 940,
    useDurationSeconds: 0.94,
  },

  // ---------------------------- Pesadas (HEAVY) ----------------------------
  SMALL_TRASH_CAN: {
    id: "SMALL_TRASH_CAN",
    name: "Zafacón pequeño",
    kind: "WEAPON",
    size: "LARGE",
    weight: "HEAVY",
    damage: 32,
    heal: 0,
    rangeMeters: 2.0,
    cooldownMs: 1280,
    useDurationSeconds: 1.28,
  },
  MONITOR: {
    id: "MONITOR",
    name: "Monitor",
    kind: "WEAPON",
    size: "LARGE",
    weight: "HEAVY",
    damage: 38,
    heal: 0,
    rangeMeters: 2.1,
    cooldownMs: 1420,
    useDurationSeconds: 1.42,
  },
  CHAIR: {
    id: "CHAIR",
    name: "Silla",
    kind: "WEAPON",
    size: "LARGE",
    weight: "HEAVY",
    damage: 44,
    heal: 0,
    rangeMeters: 2.3,
    cooldownMs: 1560,
    useDurationSeconds: 1.56,
  },
} as const satisfies Record<ItemId, ItemDefinition>;

/** Lista completa del catálogo (15 elementos: 14 objetos + botiquín). */
export const ITEMS: readonly ItemDefinition[] = Object.freeze(
  ITEM_IDS.map((id) => ITEMS_CATALOG[id] as ItemDefinition),
);

/** Total de elementos del catálogo. Debe ser siempre 15. */
export const TOTAL_ITEMS = ITEMS.length;

/** Objetos pequeños (incluye el botiquín). */
export const SMALL_ITEMS: readonly ItemDefinition[] = Object.freeze(
  ITEMS.filter((item) => item.size === "SMALL"),
);

/** Objetos grandes. */
export const LARGE_ITEMS: readonly ItemDefinition[] = Object.freeze(
  ITEMS.filter((item) => item.size === "LARGE"),
);

/** Objetos que infligen daño. */
export const WEAPONS: readonly ItemDefinition[] = Object.freeze(
  ITEMS.filter((item) => item.kind === "WEAPON"),
);

/** Recupera la definición de un objeto por su identificador. */
export function getItemDefinition(id: ItemId): ItemDefinition {
  return ITEMS_CATALOG[id];
}

export function isItemId(value: unknown): value is ItemId {
  return typeof value === "string" && Object.hasOwn(ITEMS_CATALOG, value);
}

/** Rutas públicas de los 15 modelos `.glb` reales de armas e ítems (Draco local). */
export const ITEM_MODEL_URLS = {
  STONE: "/models/props/weapon_stone.glb",
  ETHERNET_CABLE: "/models/props/weapon_ethernet_cable.glb",
  BOOK: "/models/props/weapon_book.glb",
  KEYBOARD: "/models/props/weapon_keyboard.glb",
  PHOTO_CAMERA: "/models/props/weapon_photo_camera.glb",
  MECHATRONICS_TOOLS: "/models/props/weapon_mechatronics_tools.glb",
  MEDKIT: "/models/props/item_medkit.glb",
  BACKPACK: "/models/props/item_backpack.glb",
  BROOM: "/models/props/weapon_broom.glb",
  MOP: "/models/props/weapon_mop.glb",
  SMALL_TRASH_CAN: "/models/props/weapon_small_trash_can.glb",
  LAPTOP: "/models/props/weapon_laptop.glb",
  ROBOT_ARM: "/models/props/weapon_robot_arm.glb",
  MONITOR: "/models/props/weapon_monitor.glb",
  CHAIR: "/models/props/weapon_plastic_chair.glb",
} as const satisfies Record<ItemId, string>;

export const ITEM_MODEL_URL_LIST: readonly string[] = Object.freeze(
  ITEM_IDS.map((id) => ITEM_MODEL_URLS[id]),
);

export function getItemModelUrl(id: ItemId): string {
  return ITEM_MODEL_URLS[id];
}

/** Modelo `.glb` oficial del autobús universitario del ITLA. */
export const ITLA_BUS_MODEL_URL = "/models/props/itla_bus.glb";

/** Modelos `.glb` reales del campus ITLA centrados en `(0, 0, 0)` (Y-up). */
export const CAMPUS_MODEL_URLS = {
  ground: "/models/campus/itla_campus_ground.glb",
  buildingsMain: "/models/campus/itla_buildings_main.glb",
  buildingsSecondary: "/models/campus/itla_buildings_secondary.glb",
  environment: "/models/campus/itla_campus_env.glb",
} as const;

export const CAMPUS_MODEL_URL_LIST: readonly string[] = Object.freeze(
  Object.values(CAMPUS_MODEL_URLS),
);

/** Modelos `.glb` reales de mobiliario de aula (instanciados sobre `FURNITURE_COLLIDERS` y `SEAT_POINTS`). */
export const CLASSROOM_PROP_MODEL_URLS = {
  desk: "/models/props/prop_classroom_desk.glb",
  chair: "/models/props/prop_classroom_chair.glb",
} as const;
