/**
 * Catálogo cerrado de personalización de personaje (Mixamo GLB + ropa sincronizada).
 * Fuente de verdad compartida para cliente y servidor.
 */

export const PLAYABLE_CHARACTER_MODELS = [
  { id: "alex", label: "Alex", description: "Chaqueta urbana" },
  { id: "james", label: "James", description: "Sudadera casual" },
  { id: "leonard", label: "Leonard", description: "Suéter ITLA" },
  { id: "roth", label: "Roth", description: "Camisa ITLA" },
  { id: "jody", label: "Jody", description: "Chaqueta deportiva" },
  { id: "louise", label: "Louise", description: "Traje ejecutivo" },
  { id: "megan", label: "Megan", description: "Camisa casual" },
] as const;

export type PlayableModelId = (typeof PLAYABLE_CHARACTER_MODELS)[number]["id"];

export const OUTFIT_OPTIONS = [
  { id: "itla_uniform", label: "Uniforme ITLA", primary: "#2563eb", secondary: "#1e293b" },
  { id: "casual_hoodie", label: "Casual Urbano", primary: "#64748b", secondary: "#1e293b" },
  { id: "lab_coat", label: "Laboratorio", primary: "#e2e8f0", secondary: "#334155" },
  { id: "streetwear", label: "Streetwear", primary: "#8b5cf6", secondary: "#312e81" },
  { id: "original", label: "Original", primary: "", secondary: "" },
] as const;

export type OutfitId = (typeof OUTFIT_OPTIONS)[number]["id"];

export const CLOTHING_COLORS = [
  { id: "", label: "Color del estilo" },
  { id: "#2563eb", label: "Azul ITLA" },
  { id: "#dc2626", label: "Rojo" },
  { id: "#16a34a", label: "Verde" },
  { id: "#f59e0b", label: "Ámbar" },
  { id: "#9333ea", label: "Morado" },
  { id: "#0891b2", label: "Cian" },
  { id: "#f8fafc", label: "Blanco" },
  { id: "#334155", label: "Grafito" },
] as const;

export type ClothingColor = (typeof CLOTHING_COLORS)[number]["id"];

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
  readonly modelId: PlayableModelId;
  readonly outfitId: OutfitId;
  readonly clothingColor: ClothingColor;
  readonly bodyType: BodyType;
  readonly hairstyleId: HairstyleId;
  readonly skinColor: SkinColor;
  readonly beardId: BeardId;
}

export const DEFAULT_CHARACTER_APPEARANCE: CharacterAppearance = {
  modelId: "alex",
  outfitId: "itla_uniform",
  clothingColor: "",
  bodyType: "standard",
  hairstyleId: "short",
  skinColor: "#C69066",
  beardId: "none",
};

export function isPlayableModelId(v: unknown): v is PlayableModelId {
  return typeof v === "string" && PLAYABLE_CHARACTER_MODELS.some((m) => m.id === v);
}
export function isOutfitId(v: unknown): v is OutfitId {
  return typeof v === "string" && OUTFIT_OPTIONS.some((o) => o.id === v);
}
export function isClothingColor(v: unknown): v is ClothingColor {
  return typeof v === "string" && CLOTHING_COLORS.some((c) => c.id === v);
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

/** Resuelve los colores de prenda superior (camisa/chaqueta) e inferior (pantalón) a partir de outfitId y clothingColor. */
export function resolveClothingPalette(
  outfitId: string | undefined,
  clothingColor: string | undefined,
): { readonly top: string | null; readonly bottom: string | null } {
  const outfit = OUTFIT_OPTIONS.find((o) => o.id === outfitId) ?? OUTFIT_OPTIONS[0];
  const customTop = isClothingColor(clothingColor) && clothingColor !== "" ? clothingColor : null;
  const top = customTop ?? (outfit.primary || null);
  const bottom = outfit.secondary || null;
  return { top, bottom };
}

export function sanitizeAppearance(input: Partial<CharacterAppearance> | null | undefined): CharacterAppearance {
  return {
    modelId: isPlayableModelId(input?.modelId) ? input.modelId : DEFAULT_CHARACTER_APPEARANCE.modelId,
    outfitId: isOutfitId(input?.outfitId) ? input.outfitId : DEFAULT_CHARACTER_APPEARANCE.outfitId,
    clothingColor: isClothingColor(input?.clothingColor) ? input.clothingColor : DEFAULT_CHARACTER_APPEARANCE.clothingColor,
    bodyType: isBodyType(input?.bodyType) ? input.bodyType : DEFAULT_CHARACTER_APPEARANCE.bodyType,
    hairstyleId: isHairstyleId(input?.hairstyleId) ? input.hairstyleId : DEFAULT_CHARACTER_APPEARANCE.hairstyleId,
    skinColor: isSkinColor(input?.skinColor) ? input.skinColor : DEFAULT_CHARACTER_APPEARANCE.skinColor,
    beardId: isBeardId(input?.beardId) ? input.beardId : DEFAULT_CHARACTER_APPEARANCE.beardId,
  };
}
