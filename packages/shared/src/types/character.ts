/**
 * Catálogo cerrado de personalización de personaje (Fase 2).
 * Fuente de verdad compartida para cliente y servidor.
 */

export const OUTFIT_OPTIONS = [
  { id: "itla_uniform", label: "Uniforme ITLA", primary: "#1e3a8a", secondary: "#f8fafc" },
  { id: "casual_hoodie", label: "Casual Hoodie", primary: "#475569", secondary: "#0f172a" },
  { id: "lab_coat", label: "Bata Laboratorio", primary: "#e2e8f0", secondary: "#38bdf8" },
  { id: "streetwear", label: "Streetwear", primary: "#7c3aed", secondary: "#fbbf24" },
] as const;

export type OutfitId = (typeof OUTFIT_OPTIONS)[number]["id"];

export const BODY_TYPE_OPTIONS = [
  { id: "slim", label: "Slim", torsoScale: 0.85, legScale: 0.95 },
  { id: "standard", label: "Standard", torsoScale: 1, legScale: 1 },
  { id: "broad", label: "Broad", torsoScale: 1.15, legScale: 1.02 },
] as const;

export type BodyType = (typeof BODY_TYPE_OPTIONS)[number]["id"];

export const HAIRSTYLE_OPTIONS = [
  { id: "none", label: "Sin cabello" },
  { id: "short", label: "Corto" },
  { id: "curly", label: "Rizado" },
  { id: "ponytail", label: "Coleta" },
  { id: "fade", label: "Fade" },
] as const;

export type HairstyleId = (typeof HAIRSTYLE_OPTIONS)[number]["id"];

export const SKIN_COLORS = [
  "#F5D0B0",
  "#E0B48C",
  "#C69066",
  "#9A6842",
  "#6F472C",
  "#4A2E1E",
] as const;

export type SkinColor = (typeof SKIN_COLORS)[number];

export const BEARD_OPTIONS = [
  { id: "none", label: "Sin barba" },
  { id: "stubble", label: "Barba corta" },
  { id: "short_beard", label: "Barba media" },
  { id: "full_beard", label: "Barba completa" },
] as const;

export type BeardId = (typeof BEARD_OPTIONS)[number]["id"];

export interface CharacterAppearance {
  readonly outfitId: OutfitId;
  readonly bodyType: BodyType;
  readonly hairstyleId: HairstyleId;
  readonly skinColor: SkinColor;
  readonly beardId: BeardId;
}

export const DEFAULT_CHARACTER_APPEARANCE: CharacterAppearance = {
  outfitId: "itla_uniform",
  bodyType: "standard",
  hairstyleId: "short",
  skinColor: "#C69066",
  beardId: "none",
};

export function isOutfitId(v: unknown): v is OutfitId {
  return typeof v === "string" && OUTFIT_OPTIONS.some((o) => o.id === v);
}
export function isBodyType(v: unknown): v is BodyType {
  return typeof v === "string" && BODY_TYPE_OPTIONS.some((o) => o.id === v);
}
export function isHairstyleId(v: unknown): v is HairstyleId {
  return typeof v === "string" && HAIRSTYLE_OPTIONS.some((o) => o.id === v);
}
export function isSkinColor(v: unknown): v is SkinColor {
  return typeof v === "string" && (SKIN_COLORS as readonly string[]).includes(v);
}
export function isBeardId(v: unknown): v is BeardId {
  return typeof v === "string" && BEARD_OPTIONS.some((o) => o.id === v);
}

export function sanitizeAppearance(input: Partial<CharacterAppearance> | null | undefined): CharacterAppearance {
  return {
    outfitId: isOutfitId(input?.outfitId) ? input.outfitId : DEFAULT_CHARACTER_APPEARANCE.outfitId,
    bodyType: isBodyType(input?.bodyType) ? input.bodyType : DEFAULT_CHARACTER_APPEARANCE.bodyType,
    hairstyleId: isHairstyleId(input?.hairstyleId) ? input.hairstyleId : DEFAULT_CHARACTER_APPEARANCE.hairstyleId,
    skinColor: isSkinColor(input?.skinColor) ? input.skinColor : DEFAULT_CHARACTER_APPEARANCE.skinColor,
    beardId: isBeardId(input?.beardId) ? input.beardId : DEFAULT_CHARACTER_APPEARANCE.beardId,
  };
}
