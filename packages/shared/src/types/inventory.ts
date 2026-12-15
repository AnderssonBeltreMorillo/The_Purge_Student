import type { ItemId } from "../constants/items.catalog.js";

/**
 * Tipos de inventario (Fase 2).
 */

/** Estado de inventario de un jugador (autoritativo en servidor, reflejado en cliente). */
export interface InventoryState {
  /** Objeto en mano derecha (cualquier tamaño). */
  readonly handItemId: ItemId | "";
  /** Bolsillo (solo objetos SMALL). Disponible sin mochila. */
  readonly pocketItemId: ItemId | "";
  /** Si la mochila está equipada en la espalda. */
  readonly hasBackpack: boolean;
  /** Hasta 3 utensilios/armas (cualquier tamaño) dentro de la mochila. */
  readonly backpackWeapons: readonly ItemId[];
  /** Cantidad de botiquines dentro de la mochila (0..5). */
  readonly backpackMedkitsCount: number;
}

/** Objeto físico en el mundo (loot / drop). */
export interface WorldItem {
  readonly id: string;
  readonly itemKey: ItemId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** True si este world item representa una mochila equipable/recogible. */
  readonly isBackpack: boolean;
}

export type InventorySlotKind = "hand" | "pocket" | "backpack_weapon" | "backpack_medkit";

export interface SwapHandWithSlotPayload {
  /** Slot con el que se intercambia la mano. */
  readonly slotKind: "pocket" | "backpack_weapon" | "backpack_medkit";
  /** Índice dentro de backpackWeapons cuando slotKind=backpack_weapon. */
  readonly slotIndex?: number;
}

export interface PickupItemPayload {
  readonly worldItemId: string;
  /** Si es mochila: true = equipar directo a espalda. */
  readonly equipBackpack?: boolean;
}
