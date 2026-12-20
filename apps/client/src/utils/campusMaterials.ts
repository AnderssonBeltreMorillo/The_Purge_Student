import {
  BufferAttribute,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";
import { getPbrTextureSet, type PbrMaterialName } from "./pbrTextures";

interface GeneratedPbrSet {
  readonly map: CanvasTexture;
  readonly normalMap: CanvasTexture;
  readonly roughnessMap: CanvasTexture;
}

const generatedCache = new Map<string, GeneratedPbrSet>();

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
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Genera mapas PBR (albedo + normal + roughness) para loseta/cerámica interior (`*_Floor1/2/3`).
 * Cuadrícula limpia de losetas 60x60 cm con juntas sutiles y brillo cerámico realista.
 */
function getCeramicTilePbr(darkPorcelain: boolean): GeneratedPbrSet {
  const key = darkPorcelain ? "ceramic_dark" : "ceramic_light";
  const cached = generatedCache.get(key);
  if (cached) return cached;

  const size = 256;
  const tiles = 2;
  const step = size / tiles;
  const grout = 4;

  // 1) Albedo
  const alb = makeCanvas(size);
  alb.ctx.fillStyle = darkPorcelain ? "#252930" : "#b8b3a8";
  alb.ctx.fillRect(0, 0, size, size);
  for (let ty = 0; ty < tiles; ty += 1) {
    for (let tx = 0; tx < tiles; tx += 1) {
      const shade = ((tx + ty) % 2 === 0 ? 1 : -1) * (darkPorcelain ? 5 : 4);
      const r = (darkPorcelain ? 62 : 228) + shade;
      const g = (darkPorcelain ? 66 : 224) + shade;
      const b = (darkPorcelain ? 73 : 215) + shade;
      alb.ctx.fillStyle = `rgb(${r},${g},${b})`;
      alb.ctx.fillRect(tx * step + grout / 2, ty * step + grout / 2, step - grout, step - grout);

      // Motas minerales sutiles para evitar superficie plástica lisa
      for (let i = 0; i < 65; i += 1) {
        const s = Math.sin((tx * 37 + ty * 71 + i) * 12.9898) * 43758.5453;
        const fx = s - Math.floor(s);
        const s2 = Math.sin((tx * 19 + ty * 53 + i) * 78.233) * 19341.231;
        const fy = s2 - Math.floor(s2);
        alb.ctx.fillStyle = darkPorcelain ? "rgba(255,255,255,0.035)" : "rgba(110,104,95,0.045)";
        alb.ctx.fillRect(tx * step + grout + fx * (step - grout * 2), ty * step + grout + fy * (step - grout * 2), 2, 2);
      }
    }
  }

  // 2) Normal map (juntas hundidas + ligero bisel de loseta)
  const norm = makeCanvas(size);
  norm.ctx.fillStyle = "rgb(128,128,255)";
  norm.ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < tiles; i += 1) {
    const pos = i * step;
    // Borde superior/inferior de junta en Y
    norm.ctx.fillStyle = "rgb(128,96,245)";
    norm.ctx.fillRect(0, pos, size, grout / 2 + 1);
    norm.ctx.fillStyle = "rgb(128,160,245)";
    norm.ctx.fillRect(0, (pos + step - grout / 2 - 1) % size, size, grout / 2 + 1);
    // Borde izquierdo/derecho de junta en X
    norm.ctx.fillStyle = "rgb(96,128,245)";
    norm.ctx.fillRect(pos, 0, grout / 2 + 1, size);
    norm.ctx.fillStyle = "rgb(160,128,245)";
    norm.ctx.fillRect((pos + step - grout / 2 - 1) % size, 0, grout / 2 + 1, size);
  }

  // 3) Roughness map (loseta semibrillante, junta mate)
  const rough = makeCanvas(size);
  rough.ctx.fillStyle = "rgb(235,235,235)"; // junta muy mate
  rough.ctx.fillRect(0, 0, size, size);
  rough.ctx.fillStyle = darkPorcelain ? "rgb(92,92,92)" : "rgb(108,108,108)";
  for (let ty = 0; ty < tiles; ty += 1) {
    for (let tx = 0; tx < tiles; tx += 1) {
      rough.ctx.fillRect(tx * step + grout / 2, ty * step + grout / 2, step - grout, step - grout);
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

/**
 * Genera mapas PBR para plafón de paneles acústicos de techo (`MAT_ITLA_Ceiling_*`).
 */
function getAcousticCeilingPbr(dark: boolean): GeneratedPbrSet {
  const key = dark ? "ceiling_dark" : "ceiling_light";
  const cached = generatedCache.get(key);
  if (cached) return cached;

  const size = 256;
  const cells = 2;
  const step = size / cells;
  const frame = 6;

  const alb = makeCanvas(size);
  alb.ctx.fillStyle = dark ? "#3b424c" : "#aeb5be";
  alb.ctx.fillRect(0, 0, size, size);
  for (let ty = 0; ty < cells; ty += 1) {
    for (let tx = 0; tx < cells; tx += 1) {
      alb.ctx.fillStyle = dark ? "#4a525e" : "#d8dde3";
      alb.ctx.fillRect(tx * step + frame / 2, ty * step + frame / 2, step - frame, step - frame);
      // Micro-perforación acústica
      alb.ctx.fillStyle = dark ? "rgba(18,22,28,0.28)" : "rgba(95,102,112,0.22)";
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
  rough.ctx.fillStyle = "rgb(150,150,150)"; // perfilería metálica T-bar
  rough.ctx.fillRect(0, 0, size, size);
  rough.ctx.fillStyle = "rgb(232,232,232)"; // fibra mineral acústica mate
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

/**
 * Proyecta UVs en coordenadas de mundo (metros reales / `metersPerTile`) según la normal del triángulo.
 * Garantiza texturizado PBR nítido sin estiramientos incluso en mallas sin UV de Blender.
 */
function applyWorldBoxUVs(geometry: BufferGeometry, worldMatrix: Matrix4, metersPerTile: number): void {
  const pos = geometry.getAttribute("position");
  if (!pos) return;

  // Asegurar geometría no-indexada o con normales listas; si está indexada calculamos normal por vértice/cara.
  if (!geometry.getAttribute("normal")) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.getAttribute("normal") as BufferAttribute;
  const count = pos.count;
  const uvs = new Float32Array(count * 2);

  const v = new Vector3();
  const n = new Vector3();
  const invScale = 1 / Math.max(0.25, metersPerTile);

  for (let i = 0; i < count; i += 1) {
    v.fromBufferAttribute(pos, i).applyMatrix4(worldMatrix);
    n.fromBufferAttribute(norm, i).transformDirection(worldMatrix);
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);

    if (ay >= ax && ay >= az) {
      uvs[i * 2] = v.x * invScale;
      uvs[i * 2 + 1] = v.z * invScale;
    } else if (az >= ax) {
      uvs[i * 2] = v.x * invScale;
      uvs[i * 2 + 1] = v.y * invScale;
    } else {
      uvs[i * 2] = v.z * invScale;
      uvs[i * 2 + 1] = v.y * invScale;
    }
  }

  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
}

interface MaterialRule {
  readonly pbr?: PbrMaterialName;
  readonly ceramic?: "light" | "dark";
  readonly ceiling?: "light" | "dark";
  readonly metersPerTile: number;
  readonly roughness: number;
  readonly metalness?: number;
  readonly envMapIntensity: number;
  readonly normalScale?: number;
  /** Multiplicador de color opcional sobre la textura PBR (null = conserva color base del GLB). */
  readonly tint?: string | null;
}

function resolveMaterialRule(matName: string, meshName: string): MaterialRule | null {
  const m = matName || "";
  const obj = meshName || "";

  if (m === "MAT_Road_Asphalt") {
    return { pbr: "asphalt", metersPerTile: 6.5, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.45, normalScale: 0.85, tint: "#d0d5dc" };
  }
  if (m === "MAT_Campus_Grass") {
    return { pbr: "grass", metersPerTile: 9.0, roughness: 0.96, metalness: 0.0, envMapIntensity: 0.4, normalScale: 0.85, tint: "#9ec282" };
  }
  if (m === "MAT_Walkway_Concrete" || m === "MAT_Concrete_Curb" || m === "MAT_ENV_Cobble_Paver") {
    return { pbr: "sidewalk", metersPerTile: 4.0, roughness: 0.86, metalness: 0.0, envMapIntensity: 0.65, normalScale: 0.75, tint: "#e3e6ea" };
  }
  if (
    m === "MAT_Cancha_Bleachers_Cement" ||
    m === "MAT_ANFI_Concrete_Raw" ||
    m === "MAT_ANFI_Stair_Conc" ||
    m === "MAT_ANFI_Wall_Conc" ||
    m === "MAT_ITLA_Stairs_Concrete" ||
    m === "MAT_ITLA_Roof_Concrete" ||
    m === "MAT_ENV_Bench_Conc" ||
    m === "MAT_ENV_Corp_Plinth"
  ) {
    return { pbr: "concrete", metersPerTile: 3.8, roughness: 0.84, metalness: 0.02, envMapIntensity: 0.68, normalScale: 0.8, tint: "#d9dde2" };
  }
  if (obj.startsWith("CANCHA_Floor") && !m) {
    // Losa de cemento pulido de la cancha
    return { pbr: "concrete", metersPerTile: 5.0, roughness: 0.46, metalness: 0.04, envMapIntensity: 0.82, normalScale: 0.45, tint: "#ced6de" };
  }
  if (
    m === "MAT_ITLA_Panel_OffWhite" ||
    m === "MAT_ITLA_Tower_White" ||
    m === "MAT_ITLA_Panel_Joint" ||
    m === "MAT_RES_Facade_Gray" ||
    m === "MAT_ENV_Corp_Concrete" ||
    m === "MAT_ITLA_Natural_Stone" ||
    m === "MAT_ITLA_Stone_Cap" ||
    m === "MAT_ITLA_Accent_Stone"
  ) {
    return { pbr: "concrete", metersPerTile: 5.5, roughness: 0.78, metalness: 0.03, envMapIntensity: 0.76, normalScale: 0.55, tint: null };
  }
  if (m === "MAT_ITLA_Floor_Tile") {
    return { ceramic: "light", metersPerTile: 1.2, roughness: 0.42, metalness: 0.04, envMapIntensity: 0.92, normalScale: 0.5, tint: "#ffffff" };
  }
  if (m === "MAT_E4_Porcelain_Dark") {
    return { ceramic: "dark", metersPerTile: 1.2, roughness: 0.36, metalness: 0.06, envMapIntensity: 1.05, normalScale: 0.5, tint: "#ffffff" };
  }
  if (m === "MAT_ITLA_Ceiling_Dark" || m === "MAT_ITLA_Ceiling_Slat") {
    return { ceiling: m === "MAT_ITLA_Ceiling_Dark" ? "dark" : "light", metersPerTile: 1.25, roughness: 0.86, metalness: 0.05, envMapIntensity: 0.52, normalScale: 0.65, tint: "#ffffff" };
  }
  if (m === "MAT_ITLA_Interior_White") {
    return { pbr: "concrete", metersPerTile: 4.5, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.58, normalScale: 0.25, tint: "#f2f0ea" };
  }
  if (m === "MAT_ANFI_Brick_Dark") {
    return { pbr: "sidewalk", metersPerTile: 3.0, roughness: 0.82, metalness: 0.02, envMapIntensity: 0.65, normalScale: 0.7, tint: "#7a5b4f" };
  }
  return null;
}

/** True si la malla corresponde a follaje geométrico low-poly reemplazado por `tree.glb`/`palm.glb`. */
export function isReplacedFoliageMesh(meshName: string, parentName: string, matName: string): boolean {
  if (
    meshName === "ENV_Trees" ||
    meshName === "ENV_Palms" ||
    parentName === "ENV_Trees" ||
    parentName === "ENV_Palms"
  ) {
    return true;
  }
  return matName.startsWith("MAT_ENV_Tree_") || matName.startsWith("MAT_ENV_Palm_");
}

/** True si la malla corresponde a cubos primitivos de mesas/sillas de aula reemplazados por GLBs instanciados. */
export function isReplacedClassroomCubeMesh(meshName: string, parentName: string, matName: string): boolean {
  const inProps = meshName.includes("_Props") || parentName.includes("_Props");
  if (!inProps) return false;
  return matName === "MAT_ITLA_Wood_Desk" || matName === "MAT_ITLA_Chair_Blue";
}

function tuneFallbackMaterial(mat: MeshStandardMaterial): void {
  const m = mat.name || "";
  if (m.includes("Glass")) {
    mat.roughness = m.includes("Frosted") ? 0.35 : 0.12;
    mat.metalness = 0.22;
    mat.envMapIntensity = 1.45;
  } else if (m.includes("Metal") || m.includes("Aluminum") || m.includes("Pole") || m.includes("HVAC")) {
    mat.roughness = 0.34;
    mat.metalness = 0.72;
    mat.envMapIntensity = 1.15;
  } else if (m.includes("Hedge") || m.includes("Flower")) {
    mat.roughness = 0.92;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.45;
  } else if (m.includes("Wood") || m.includes("Carpet") || m.includes("Curtain")) {
    mat.roughness = Math.max(mat.roughness, 0.72);
    mat.envMapIntensity = 0.65;
  } else {
    mat.roughness = Math.max(mat.roughness, 0.55);
    mat.envMapIntensity = 0.8;
  }
  mat.needsUpdate = true;
}

/**
 * Mejora in-place una escena clonada de cualquiera de los 4 `.glb` del campus:
 * 1) Oculta árboles/palmas low-poly y cubos primitivos de mesas/sillas de aula.
 * 2) Aplica texturas PBR reales (`asphalt`, `grass`, `concrete`, `sidewalk`), loseta cerámica y paneles acústicos
 *    con proyección UV en metros de mundo.
 * 3) Ajusta `roughness`/`metalness`/`envMapIntensity` para respuesta realista al HDRI `campus_day.hdr`.
 */
export function enhanceCampusScene(root: Object3D): void {
  root.updateMatrixWorld(true);

  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const meshName = node.name || "";
    const parentName = node.parent?.name || "";

    const mats: Material[] = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    const primaryMatName = mats[0]?.name || "";

    if (
      isReplacedFoliageMesh(meshName, parentName, primaryMatName) ||
      isReplacedClassroomCubeMesh(meshName, parentName, primaryMatName)
    ) {
      node.visible = false;
      node.castShadow = false;
      node.receiveShadow = false;
      return;
    }

    const rule = resolveMaterialRule(primaryMatName, meshName || parentName);
    if (rule) {
      // Clonar geometría antes de proyectar UVs en mundo para no mutar la caché de useGLTF.
      const geo = node.geometry.clone();
      applyWorldBoxUVs(geo, node.matrixWorld, rule.metersPerTile);
      node.geometry = geo;
    }

    const processMat = (raw: Material): Material => {
      if (!(raw instanceof MeshStandardMaterial)) return raw;
      const cloned = raw.clone();
      const matRule = resolveMaterialRule(cloned.name || "", meshName || parentName);

      if (!matRule) {
        tuneFallbackMaterial(cloned);
        return cloned;
      }

      if (matRule.pbr) {
        const set = getPbrTextureSet(matRule.pbr, 1, 1);
        cloned.map = set.map;
        cloned.normalMap = set.normalMap;
        cloned.roughnessMap = set.roughnessMap;
      } else if (matRule.ceramic) {
        const set = getCeramicTilePbr(matRule.ceramic === "dark");
        cloned.map = set.map;
        cloned.normalMap = set.normalMap;
        cloned.roughnessMap = set.roughnessMap;
      } else if (matRule.ceiling) {
        const set = getAcousticCeilingPbr(matRule.ceiling === "dark");
        cloned.map = set.map;
        cloned.normalMap = set.normalMap;
        cloned.roughnessMap = set.roughnessMap;
      }

      if (matRule.tint) {
        cloned.color = new Color(matRule.tint);
      } else {
        // Mezcla suave hacia blanco para que el albedo PBR se aprecie sin oscurecer el tono arquitectónico
        cloned.color.lerp(new Color("#ffffff"), 0.28);
      }

      cloned.roughness = matRule.roughness;
      if (matRule.metalness !== undefined) cloned.metalness = matRule.metalness;
      cloned.envMapIntensity = matRule.envMapIntensity;
      if (matRule.normalScale !== undefined) {
        cloned.normalScale = new Vector2(matRule.normalScale, matRule.normalScale);
      }
      cloned.needsUpdate = true;
      return cloned;
    };

    if (Array.isArray(node.material)) {
      node.material = node.material.map(processMat);
    } else if (node.material) {
      node.material = processMat(node.material);
    }
  });
}
