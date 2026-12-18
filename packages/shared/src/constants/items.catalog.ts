import { MEDKIT_HEAL, MEDKIT_USE_MS } from "./balance.js";

/** Tamaño de inventario de un objeto. */
export type ItemSize = "SMALL" | "LARGE";

/** Naturaleza de uso del objeto. */
export type ItemKind = "WEAPON" | "MEDICAL";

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
  /** Daño en HP (0 si no inflige daño). */
  readonly damage: number;
  /** Curación en HP (0 si no cura). */
  readonly heal: number;
  /** Alcance cuerpo a cuerpo en metros (0 si es de uso propio). */
  readonly rangeMeters: number;
  /** Alcance de lanzamiento en metros (Piedra o Libro). */
  readonly throwRangeMeters?: number;
  /** Duración del ataque/uso en segundos. */
  readonly useDurationSeconds: number;
}

/**
 * Catálogo exacto de los 14 objetos + botiquín.
 * Cualquier ajuste de daño, alcance o duración se hace únicamente aquí.
 */
export const ITEMS_CATALOG = {
  // ---------------------------- Pequeños -----------------------------------
  STONE: {
    id: "STONE",
    name: "Piedra",
    kind: "WEAPON",
    size: "SMALL",
    damage: 15,
    heal: 0,
    rangeMeters: 1.5,
    throwRangeMeters: 8.0,
    useDurationSeconds: 0.9,
  },
  ETHERNET_CABLE: {
    id: "ETHERNET_CABLE",
    name: "Cable de Ethernet",
    kind: "WEAPON",
    size: "SMALL",
    damage: 16,
    heal: 0,
    rangeMeters: 2.6,
    useDurationSeconds: 0.8,
  },
  BOOK: {
    id: "BOOK",
    name: "Libro",
    kind: "WEAPON",
    size: "SMALL",
    damage: 18,
    heal: 0,
    rangeMeters: 1.6,
    throwRangeMeters: 1.6,
    useDurationSeconds: 0.8,
  },
  KEYBOARD: {
    id: "KEYBOARD",
    name: "Teclado",
    kind: "WEAPON",
    size: "SMALL",
    damage: 20,
    heal: 0,
    rangeMeters: 1.7,
    useDurationSeconds: 0.9,
  },
  PHOTO_CAMERA: {
    id: "PHOTO_CAMERA",
    name: "Cámara de fotografía",
    kind: "WEAPON",
    size: "SMALL",
    damage: 22,
    heal: 0,
    rangeMeters: 1.6,
    useDurationSeconds: 1.0,
  },
  MECHATRONICS_TOOLS: {
    id: "MECHATRONICS_TOOLS",
    name: "Herramientas de mecatrónica",
    kind: "WEAPON",
    size: "SMALL",
    damage: 25,
    heal: 0,
    rangeMeters: 1.7,
    useDurationSeconds: 1.0,
  },

  // ---------------------------- Botiquín -----------------------------------
  MEDKIT: {
    id: "MEDKIT",
    name: "Botiquín",
    kind: "MEDICAL",
    size: "SMALL",
    damage: 0,
    heal: MEDKIT_HEAL,
    rangeMeters: 0,
    useDurationSeconds: MEDKIT_USE_MS / 1000,
  },

  // ------------------------------ Grandes ----------------------------------
  BACKPACK: {
    id: "BACKPACK",
    name: "Mochila en mano",
    kind: "WEAPON",
    size: "LARGE",
    damage: 15,
    heal: 0,
    rangeMeters: 1.8,
    useDurationSeconds: 1.1,
  },
  BROOM: {
    id: "BROOM",
    name: "Escoba",
    kind: "WEAPON",
    size: "LARGE",
    damage: 22,
    heal: 0,
    rangeMeters: 2.8,
    useDurationSeconds: 1.0,
  },
  MOP: {
    id: "MOP",
    name: "Trapeador",
    kind: "WEAPON",
    size: "LARGE",
    damage: 22,
    heal: 0,
    rangeMeters: 2.8,
    useDurationSeconds: 1.0,
  },
  SMALL_TRASH_CAN: {
    id: "SMALL_TRASH_CAN",
    name: "Zafacón pequeño",
    kind: "WEAPON",
    size: "LARGE",
    damage: 26,
    heal: 0,
    rangeMeters: 1.9,
    useDurationSeconds: 1.2,
  },
  LAPTOP: {
    id: "LAPTOP",
    name: "Laptop",
    kind: "WEAPON",
    size: "LARGE",
    damage: 28,
    heal: 0,
    rangeMeters: 1.8,
    useDurationSeconds: 1.1,
  },
  ROBOT_ARM: {
    id: "ROBOT_ARM",
    name: "Pata o brazo de robot",
    kind: "WEAPON",
    size: "LARGE",
    damage: 35,
    heal: 0,
    rangeMeters: 2.2,
    useDurationSeconds: 1.4,
  },
  MONITOR: {
    id: "MONITOR",
    name: "Monitor",
    kind: "WEAPON",
    size: "LARGE",
    damage: 38,
    heal: 0,
    rangeMeters: 1.8,
    useDurationSeconds: 1.6,
  },
  CHAIR: {
    id: "CHAIR",
    name: "Silla",
    kind: "WEAPON",
    size: "LARGE",
    damage: 40,
    heal: 0,
    rangeMeters: 2.1,
    useDurationSeconds: 1.7,
  },
} as const satisfies Record<ItemId, ItemDefinition>;

/** Lista completa del catálogo (15 elementos: 14 objetos + botiquín). */
export const ITEMS: readonly ItemDefinition[] = Object.freeze(
  Object.values(ITEMS_CATALOG) as ItemDefinition[],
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
