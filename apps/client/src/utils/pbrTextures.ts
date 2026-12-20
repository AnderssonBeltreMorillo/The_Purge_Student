import {
  Float32BufferAttribute,
  Matrix4,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  type BufferGeometry,
} from "three";

export type PbrMaterialName =
  | "asphalt"
  | "sidewalk"
  | "grass"
  | "concrete"
  | "facade_plaster"
  | "tile_light"
  | "tile_dark"
  | "wood"
  | "stone"
  | "brick_paver"
  | "polished_concrete";

export interface PbrTextureSet {
  readonly map: Texture;
  readonly normalMap: Texture;
  readonly roughnessMap: Texture;
  /** Mapa de oclusión ambiental (solo si Poly Haven lo publica para ese material). */
  readonly aoMap?: Texture;
}

/** Sets que incluyen `ao.jpg` descargado desde Poly Haven (ver `scripts/download-polyhaven-textures.mjs`). */
const SETS_WITH_AO: ReadonlySet<PbrMaterialName> = new Set<PbrMaterialName>([
  "facade_plaster",
  "tile_light",
  "tile_dark",
]);

const loader = new TextureLoader();
const baseCache = new Map<string, Texture>();
const setCache = new Map<string, PbrTextureSet>();

function loadTexture(url: string, isColor: boolean, repeatX: number, repeatY: number): Texture {
  const baseKey = `${url}|${isColor ? "srgb" : "lin"}`;
  let base = baseCache.get(baseKey);
  if (!base) {
    base = loader.load(url);
    base.wrapS = RepeatWrapping;
    base.wrapT = RepeatWrapping;
    base.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
    base.anisotropy = 8;
    baseCache.set(baseKey, base);
  }
  if (repeatX === 1 && repeatY === 1) return base;
  const clone = base.clone();
  clone.wrapS = RepeatWrapping;
  clone.wrapT = RepeatWrapping;
  clone.repeat.set(repeatX, repeatY);
  clone.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
  clone.anisotropy = 8;
  // Re-sync image once base texture finishes loading if cloned before decode completes.
  if (!base.image) {
    loader.load(url, (loaded) => {
      clone.image = loaded.image;
      clone.needsUpdate = true;
    });
  } else {
    clone.needsUpdate = true;
  }
  return clone;
}

/**
 * Devuelve el set PBR (`albedo` + `normal` + `roughness` + `ao` si existe) con `RepeatWrapping`.
 * Con UVs en espacio mundial (`applyWorldBoxUVs`) se usa `repeat = 1`: la escala la define `tileMeters`.
 * `skipAlbedo` evita descargar `albedo.jpg` cuando se sustituye por un mapa procedural limpio (ej. `facade_plaster`).
 */
export function getPbrTextureSet(
  name: PbrMaterialName,
  repeatX = 1,
  repeatY = 1,
  skipAlbedo = false,
): PbrTextureSet {
  const key = `${name}|${repeatX}|${repeatY}|${skipAlbedo ? "noalbedo" : "full"}`;
  const cached = setCache.get(key);
  if (cached) return cached;

  const set: PbrTextureSet = {
    map: skipAlbedo ? null! : loadTexture(`/textures/${name}/albedo.jpg`, true, repeatX, repeatY),
    normalMap: loadTexture(`/textures/${name}/normal.jpg`, false, repeatX, repeatY),
    roughnessMap: loadTexture(`/textures/${name}/roughness.jpg`, false, repeatX, repeatY),
    ...(SETS_WITH_AO.has(name)
      ? { aoMap: loadTexture(`/textures/${name}/ao.jpg`, false, repeatX, repeatY) }
      : {}),
  };
  setCache.set(key, set);
  return set;
}

export function preloadPbrTextures(): void {
  const names: PbrMaterialName[] = [
    "asphalt", "sidewalk", "grass", "concrete",
    "facade_plaster", "tile_light", "tile_dark", "wood", "stone", "brick_paver", "polished_concrete",
  ];
  for (const name of names) getPbrTextureSet(name, 1, 1, name === "facade_plaster");
}

const tmpPos = new Vector3();
const tmpNormal = new Vector3();
const IDENTITY = new Matrix4();

/**
 * Proyección cúbica (box mapping) de UVs en espacio de mundo y en metros reales:
 * cada vértice usa el plano dominante de su normal (suelo = XZ, fachadas = XY o ZY),
 * y `tileMeters` es el lado en metros de UN tile de textura. Evita texturas estiradas
 * o "color liso" en mallas sin UV (muros curvos, gradas, escaleras, etc.).
 *
 * `range` limita la proyección a un grupo de geometría (`start`, `count` en índices o vértices)
 * para mallas multi-material donde cada material tiene su propia escala.
 */
export function applyWorldBoxUVs(
  geometry: BufferGeometry,
  tileMeters: number,
  matrixWorld: Matrix4 = IDENTITY,
  range?: { readonly start: number; readonly count: number },
): void {
  const pos = geometry.getAttribute("position");
  if (!pos) return;
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const invTile = 1 / Math.max(0.1, tileMeters);

  let uvAttr = geometry.getAttribute("uv");
  if (!uvAttr || uvAttr.count !== pos.count) {
    uvAttr = new Float32BufferAttribute(new Float32Array(pos.count * 2), 2);
    geometry.setAttribute("uv", uvAttr);
  }
  const uv = uvAttr.array as Float32Array;
  const index = geometry.getIndex();

  const writeVertex = (i: number): void => {
    tmpPos.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
    tmpNormal.fromBufferAttribute(normal, i).transformDirection(matrixWorld);
    const ax = Math.abs(tmpNormal.x);
    const ay = Math.abs(tmpNormal.y);
    const az = Math.abs(tmpNormal.z);
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = tmpPos.x;
      v = tmpPos.z;
    } else if (az >= ax) {
      u = tmpPos.x;
      v = tmpPos.y;
    } else {
      u = tmpPos.z;
      v = tmpPos.y;
    }
    uv[i * 2] = u * invTile;
    uv[i * 2 + 1] = v * invTile;
  };

  if (range) {
    const end = range.start + range.count;
    for (let k = range.start; k < end; k += 1) writeVertex(index ? index.getX(k) : k);
  } else {
    for (let i = 0; i < pos.count; i += 1) writeVertex(i);
  }
  uvAttr.needsUpdate = true;
}
