import {
  CanvasTexture,
  Color,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";
import { applyGlassLook, registerEnvMaterial, unregisterEnvMaterial } from "./envBinding";
import { applyWorldBoxUVs, getPbrTextureSet, type PbrMaterialName } from "./pbrTextures";

interface GeneratedPbrSet {
  readonly map: CanvasTexture;
  readonly normalMap: CanvasTexture;
  readonly roughnessMap: CanvasTexture;
}

const generatedCache = new Map<string, GeneratedPbrSet>();
let cleanPlasterAlbedo: CanvasTexture | null = null;

function getCleanWhitePlasterMap(): CanvasTexture {
  if (cleanPlasterAlbedo) return cleanPlasterAlbedo;
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  ctx.fillStyle = "#f6f8fb";
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const h = ((x * 73856093) ^ (y * 19349663)) & 255;
      const v = 244 + (h % 10);
      ctx.fillStyle = `rgb(${v},${Math.min(255, v + 2)},${Math.min(255, v + 5)})`;
      ctx.fillRect(x, y, 4, 4);
    }
  }
  cleanPlasterAlbedo = finalizeTexture(canvas, true);
  return cleanPlasterAlbedo;
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  return { canvas, ctx };
}

function finalizeTexture(canvas: HTMLCanvasElement, isColor: boolean): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Paneles acústicos de plafón (perforación + perfilería T-bar). Poly Haven no publica un equivalente CC0 directo. */
function getAcousticCeilingPbr(dark: boolean): GeneratedPbrSet {
  const key = dark ? "ceiling_dark" : "ceiling_light";
  const cached = generatedCache.get(key);
  if (cached) return cached;

  const size = 256;
  const cells = 2;
  const step = size / cells;
  const frame = 6;

  const alb = makeCanvas(size);
  alb.ctx.fillStyle = dark ? "#3b424c" : "#dfe5ed";
  alb.ctx.fillRect(0, 0, size, size);
  for (let ty = 0; ty < cells; ty += 1) {
    for (let tx = 0; tx < cells; tx += 1) {
      alb.ctx.fillStyle = dark ? "#4a525e" : "#f2f5f9";
      alb.ctx.fillRect(tx * step + frame / 2, ty * step + frame / 2, step - frame, step - frame);
      alb.ctx.fillStyle = dark ? "rgba(18,22,28,0.28)" : "rgba(130,145,165,0.14)";
      for (let py = frame + 4; py < step - frame; py += 8) {
        for (let px = frame + 4; px < step - frame; px += 8) {
          alb.ctx.fillRect(tx * step + px, ty * step + py, 2, 2);
        }
      }
    }
  }

  const norm = makeCanvas(size);
  norm.ctx.fillStyle = "rgb(128,128,255)";
  norm.ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < cells; i += 1) {
    const pos = i * step;
    norm.ctx.fillStyle = "rgb(128,158,245)";
    norm.ctx.fillRect(0, pos, size, frame / 2);
    norm.ctx.fillStyle = "rgb(158,128,245)";
    norm.ctx.fillRect(pos, 0, frame / 2, size);
  }

  const rough = makeCanvas(size);
  rough.ctx.fillStyle = "rgb(150,150,150)";
  rough.ctx.fillRect(0, 0, size, size);
  rough.ctx.fillStyle = "rgb(232,232,232)";
  for (let ty = 0; ty < cells; ty += 1) {
    for (let tx = 0; tx < cells; tx += 1) {
      rough.ctx.fillRect(tx * step + frame / 2, ty * step + frame / 2, step - frame, step - frame);
    }
  }

  const set: GeneratedPbrSet = {
    map: finalizeTexture(alb.canvas, true),
    normalMap: finalizeTexture(norm.canvas, false),
    roughnessMap: finalizeTexture(rough.canvas, false),
  };
  generatedCache.set(key, set);
  return set;
}

interface MaterialRule {
  readonly pbr?: PbrMaterialName;
  readonly cleanWhitePlaster?: boolean;
  readonly ceiling?: "light" | "dark";
  /** Lado en metros de un tile de textura (UVs cúbicas en espacio mundial). */
  readonly tileMeters: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly envMapIntensity: number;
  readonly normalScale: number;
  readonly aoIntensity?: number;
  readonly emissive?: string;
  readonly emissiveIntensity?: number;
  /** Color multiplicador del albedo; `null` conserva el color base del GLB mezclado hacia blanco. */
  readonly tint: string | null;
}

const concreteRule = (tile: number, tint: string | null, rough = 0.84): MaterialRule => ({
  pbr: "concrete", tileMeters: tile, roughness: rough, metalness: 0.02, envMapIntensity: 0.7, normalScale: 0.8, tint,
});

function resolveMaterialRule(matName: string, objName: string): MaterialRule | null {
  const m = matName || "";

  // Cancha: cemento pulido liso (prioridad por nombre de malla, el material base viene vacío en el GLB).
  if (objName.startsWith("CANCHA_Floor")) {
    return { pbr: "polished_concrete", tileMeters: 4.5, roughness: 0.55, metalness: 0.04, envMapIntensity: 0.95, normalScale: 0.4, tint: "#d7dde3" };
  }

  if (m === "MAT_Road_Asphalt") {
    return { pbr: "asphalt", tileMeters: 6.5, roughness: 0.94, metalness: 0, envMapIntensity: 0.45, normalScale: 0.85, tint: "#d0d5dc" };
  }
  if (m === "MAT_Campus_Grass") {
    return { pbr: "grass", tileMeters: 9, roughness: 0.96, metalness: 0, envMapIntensity: 0.4, normalScale: 0.85, tint: "#9ec282" };
  }
  if (m === "MAT_Walkway_Concrete" || m === "MAT_Concrete_Curb") {
    return { pbr: "sidewalk", tileMeters: 4, roughness: 0.86, metalness: 0, envMapIntensity: 0.65, normalScale: 0.75, tint: "#e3e6ea" };
  }
  if (m === "MAT_ANFI_Brick_Dark" || m === "MAT_ENV_Cobble_Paver") {
    return { pbr: "brick_paver", tileMeters: 2.6, roughness: 0.88, metalness: 0.01, envMapIntensity: 0.6, normalScale: 0.9, tint: m === "MAT_ANFI_Brick_Dark" ? "#a98f86" : "#cfc6bd" };
  }
  if (
    m === "MAT_Cancha_Bleachers_Cement" || m === "MAT_ANFI_Concrete_Raw" || m === "MAT_ANFI_Stair_Conc" ||
    m === "MAT_ANFI_Wall_Conc" || m === "MAT_ITLA_Stairs_Concrete" || m === "MAT_ITLA_Roof_Concrete" ||
    m === "MAT_ENV_Bench_Conc" || m === "MAT_ENV_Corp_Plinth"
  ) {
    return concreteRule(3.8, "#d9dde2");
  }
  if (
    m === "MAT_ITLA_Panel_OffWhite" || m === "MAT_ITLA_Tower_White" || m === "MAT_ITLA_Panel_Joint" ||
    m === "MAT_ENV_Corp_Concrete" || m === "MAT_ITLA_Interior_White"
  ) {
    return {
      pbr: "facade_plaster",
      cleanWhitePlaster: true,
      tileMeters: 3.2,
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.82,
      normalScale: 0.24,
      aoIntensity: 0.18,
      tint: "#f5f8fc",
      emissive: "#f2f5f9",
      emissiveIntensity: 0.06,
    };
  }
  if (m === "MAT_RES_Facade_Gray") {
    return {
      pbr: "facade_plaster",
      cleanWhitePlaster: true,
      tileMeters: 3.2,
      roughness: 0.8,
      metalness: 0.02,
      envMapIntensity: 0.75,
      normalScale: 0.26,
      aoIntensity: 0.22,
      tint: "#cfd6df",
    };
  }
  if (m === "MAT_ITLA_Natural_Stone" || m === "MAT_ITLA_Stone_Cap" || m === "MAT_ITLA_Accent_Stone") {
    return { pbr: "stone", tileMeters: 2.4, roughness: 0.9, metalness: 0.01, envMapIntensity: 0.6, normalScale: 1.0, tint: "#d8d2c8" };
  }
  if (m === "MAT_ITLA_Floor_Tile") {
    return { pbr: "tile_light", tileMeters: 2.4, roughness: 0.55, metalness: 0.04, envMapIntensity: 1.0, normalScale: 0.5, aoIntensity: 0.8, tint: "#ffffff" };
  }
  if (m === "MAT_E4_Porcelain_Dark") {
    return { pbr: "tile_dark", tileMeters: 2.4, roughness: 0.5, metalness: 0.06, envMapIntensity: 1.1, normalScale: 0.5, aoIntensity: 0.8, tint: "#4c525b" };
  }
  if (
    m === "MAT_ITLA_Wood_Dark" || m === "MAT_ITLA_Wood_Desk" || m === "MAT_E4_Wood_Slat_Dark" ||
    m === "MAT_E4_Armrest_Wood" || m === "MAT_E4_Shelf_DarkWood" || m === "MAT_ENV_Bench_Wood" ||
    m === "MAT_RES_Dorm_Wood" || m === "MAT_RES_Closet_Wood" || m === "MAT_RES_Nightstand_Wood"
  ) {
    const tint =
      m === "MAT_ENV_Bench_Wood" || m === "MAT_ITLA_Wood_Desk"
        ? "#c49a6c"
        : m === "MAT_RES_Dorm_Wood"
          ? "#c79766"
          : m === "MAT_RES_Nightstand_Wood"
            ? "#ab7b4e"
            : m === "MAT_RES_Closet_Wood"
              ? "#7a5134"
              : "#6b4a33";
    return { pbr: "wood", tileMeters: 1.6, roughness: 0.68, metalness: 0.02, envMapIntensity: 0.6, normalScale: 0.7, tint };
  }
  if (m === "MAT_ITLA_Ceiling_Dark" || m === "MAT_ITLA_Ceiling_Slat") {
    return {
      ceiling: "light",
      tileMeters: 1.25,
      roughness: 0.82,
      metalness: 0.04,
      envMapIntensity: 0.65,
      normalScale: 0.45,
      tint: "#eef2f6",
      emissive: "#dbe4f0",
      emissiveIntensity: 0.14,
    };
  }
  return null;
}

const FOLIAGE_MAT_RE = /^MAT_ENV_(Tree|Palm)_/;

/** Materiales de mesas y sillas de aula (cubos primitivos) reemplazados por `prop_classroom_*.glb` instanciados. */
const CLASSROOM_CUBE_MATS = new Set(["MAT_ITLA_Wood_Desk", "MAT_ITLA_Chair_Blue"]);

export function isFoliageMaterialName(name: string): boolean {
  return FOLIAGE_MAT_RE.test(name);
}

/** True si el nombre del material es un vidrio (ventanas, torres de escalera, sala de estudios, marquesinas). */
export function isGlassMaterialName(name: string): boolean {
  return /glass/i.test(name);
}

function tuneFallbackMaterial(mat: MeshStandardMaterial, objName: string): void {
  const m = mat.name || "";
  const isInterior = /(_Floor\d+|_Props|_Stairs)/i.test(objName);

  if (m === "MAT_ITLA_Blue" || m === "MAT_ITLA_Banner_Blue" || m === "MAT_E4_Library_Blue") {
    mat.color = new Color("#1d4ed8");
    mat.roughness = 0.42;
    mat.metalness = 0.12;
    registerEnvMaterial(mat, 0.95);
  } else if (m === "MAT_E4_Seat_RoyalBlue") {
    mat.color = new Color("#2563eb");
    mat.roughness = 0.52;
    mat.metalness = 0.05;
    registerEnvMaterial(mat, 0.8);
  } else if (m === "MAT_ITLA_Metal_Rail" || (isInterior && m === "MAT_ITLA_Aluminum_Dark")) {
    // Detalles, zócalos y marcos interiores / barandales en azul institucional ITLA
    mat.color = new Color("#1d4ed8");
    mat.roughness = 0.36;
    mat.metalness = 0.45;
    registerEnvMaterial(mat, 1.05);
  } else if (m.includes("Metal") || m.includes("Aluminum") || m.includes("Pole") || m.includes("HVAC") || m.includes("Mullion")) {
    mat.roughness = 0.34;
    mat.metalness = 0.72;
    registerEnvMaterial(mat, 1.15);
  } else if (m.includes("Hedge") || m.includes("Flower")) {
    mat.roughness = 0.92;
    mat.metalness = 0;
    registerEnvMaterial(mat, 0.45);
  } else if (
    m === "MAT_RES_Mattress_White" || m === "MAT_RES_Pillow_White" ||
    m === "MAT_RES_Blanket_Blue" || m === "MAT_RES_Chair_Fabric" || m === "MAT_RES_Sofa_Slate"
  ) {
    mat.roughness = 0.88;
    mat.metalness = 0;
    registerEnvMaterial(mat, 0.45);
  } else if (m === "MAT_RES_Lamp_Shade") {
    mat.roughness = 0.72;
    mat.metalness = 0;
    mat.emissive = new Color("#ffdca3");
    mat.emissiveIntensity = 0.35;
    registerEnvMaterial(mat, 0.55);
  } else if (m.includes("Carpet") || m.includes("Curtain")) {
    mat.roughness = Math.max(mat.roughness, 0.8);
    registerEnvMaterial(mat, 0.55);
  } else {
    mat.roughness = Math.max(mat.roughness, 0.55);
    registerEnvMaterial(mat, 0.8);
  }
  mat.needsUpdate = true;
}

/** Proyecta UVs en metros de mundo por grupo de material (cada material usa su propia escala de tile). */
function projectGroupUVs(node: Mesh, mats: readonly Material[], objName: string): BufferGeometry {
  const geometry: BufferGeometry = node.geometry.clone();
  const ruleFor = (mat: Material | undefined) => resolveMaterialRule(mat?.name || "", objName);

  if (Array.isArray(node.material) && geometry.groups.length > 0) {
    for (const group of geometry.groups) {
      const rule = ruleFor(mats[group.materialIndex ?? 0]);
      if (rule) applyWorldBoxUVs(geometry, rule.tileMeters, node.matrixWorld, { start: group.start, count: group.count });
    }
  } else {
    const rule = ruleFor(mats[0]);
    if (rule) applyWorldBoxUVs(geometry, rule.tileMeters, node.matrixWorld);
  }
  node.geometry = geometry;
  return geometry;
}

/**
 * Mejora in-place una escena clonada de cualquiera de los 4 `.glb` del campus:
 * 1) UVs cúbicas en espacio mundial (metros reales) sobre todas las mallas arquitectónicas.
 * 2) `MeshStandardMaterial` con `map`, `normalMap`, `roughnessMap` y `aoMap` (Poly Haven CC0, `RepeatWrapping`).
 * 3) Vidrios con reflejo real (`roughness 0.08`, `metalness 0.25`, `envMapIntensity 1.5`).
 * 4) Oculta por material los árboles/palmas low-poly y los cubos de mesas/sillas de aula (reemplazados por GLBs instanciados).
 * Devuelve una función `dispose()` para liberar las geometrías, materiales y registros de `envBinding`.
 */
export function enhanceCampusScene(root: Object3D): () => void {
  root.updateMatrixWorld(true);
  const ownedGeometries: BufferGeometry[] = [];
  const ownedMaterials: Material[] = [];
  const registeredEnvMats: MeshStandardMaterial[] = [];

  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const meshName = node.name || "";
    const parentName = node.parent?.name || "";
    const objName = meshName || parentName;
    const inProps = (meshName.includes("_Props") || parentName.includes("_Props")) && !objName.startsWith("RES_");

    const mats: Material[] = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];

    // Malla completa de follaje (ENV_Trees / ENV_Palms): se oculta entera (la reemplazan tree.glb / palm.glb).
    if (mats.length > 0 && mats.every((m) => isFoliageMaterialName(m?.name || ""))) {
      node.visible = false;
      return;
    }

    ownedGeometries.push(projectGroupUVs(node, mats, objName));

    const processMat = (raw: Material | null): Material | null => {
      if (!raw || !(raw instanceof MeshStandardMaterial)) return raw;
      const cloned = raw.clone();
      ownedMaterials.push(cloned);
      const name = cloned.name || "";

      // Ocultar por material (no por malla): conserva pizarras, auditorio, laboratorios, etc.
      if (isFoliageMaterialName(name) || (inProps && CLASSROOM_CUBE_MATS.has(name))) {
        cloned.visible = false;
        return cloned;
      }

      if (isGlassMaterialName(name)) {
        applyGlassLook(cloned, /frosted/i.test(name));
        registeredEnvMats.push(cloned);
        return cloned;
      }

      const rule = resolveMaterialRule(name, objName);
      if (!rule) {
        tuneFallbackMaterial(cloned, objName);
        registeredEnvMats.push(cloned);
        return cloned;
      }

      if (rule.pbr) {
        const set = getPbrTextureSet(rule.pbr, 1, 1, Boolean(rule.cleanWhitePlaster));
        cloned.map = rule.cleanWhitePlaster ? getCleanWhitePlasterMap() : set.map;
        cloned.normalMap = set.normalMap;
        cloned.roughnessMap = set.roughnessMap;
        if (set.aoMap) {
          cloned.aoMap = set.aoMap;
          cloned.aoMapIntensity = rule.aoIntensity ?? 1;
        }
      } else if (rule.ceiling) {
        const set = getAcousticCeilingPbr(rule.ceiling === "dark");
        cloned.map = set.map;
        cloned.normalMap = set.normalMap;
        cloned.roughnessMap = set.roughnessMap;
      }

      if (rule.tint) cloned.color = new Color(rule.tint);
      else cloned.color.lerp(new Color("#ffffff"), 0.3);

      if (rule.emissive) {
        cloned.emissive = new Color(rule.emissive);
        cloned.emissiveIntensity = rule.emissiveIntensity ?? 0.08;
      }

      cloned.roughness = rule.roughness;
      cloned.metalness = rule.metalness;
      cloned.normalScale = new Vector2(rule.normalScale, rule.normalScale);
      registerEnvMaterial(cloned, rule.envMapIntensity);
      registeredEnvMats.push(cloned);
      cloned.needsUpdate = true;
      return cloned;
    };

    if (Array.isArray(node.material)) {
      node.material = node.material.map((m) => processMat(m) ?? m);
    } else if (node.material) {
      node.material = processMat(node.material) ?? node.material;
    }
  });

  return () => {
    for (const mat of registeredEnvMats) unregisterEnvMaterial(mat);
    for (const mat of ownedMaterials) mat.dispose();
    for (const geo of ownedGeometries) geo.dispose();
  };
}
