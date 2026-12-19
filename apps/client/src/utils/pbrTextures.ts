import { NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader } from "three";

export type PbrMaterialName = "asphalt" | "sidewalk" | "grass" | "concrete";

export interface PbrTextureSet {
  readonly map: Texture;
  readonly normalMap: Texture;
  readonly roughnessMap: Texture;
}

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
    base.anisotropy = 4;
    baseCache.set(baseKey, base);
  }
  if (repeatX === 1 && repeatY === 1) return base;
  const clone = base.clone();
  clone.wrapS = RepeatWrapping;
  clone.wrapT = RepeatWrapping;
  clone.repeat.set(repeatX, repeatY);
  clone.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
  clone.anisotropy = 4;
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

export function getPbrTextureSet(name: PbrMaterialName, repeatX = 1, repeatY = 1): PbrTextureSet {
  const key = `${name}|${repeatX}|${repeatY}`;
  const cached = setCache.get(key);
  if (cached) return cached;

  const set: PbrTextureSet = {
    map: loadTexture(`/textures/${name}/albedo.jpg`, true, repeatX, repeatY),
    normalMap: loadTexture(`/textures/${name}/normal.jpg`, false, repeatX, repeatY),
    roughnessMap: loadTexture(`/textures/${name}/roughness.jpg`, false, repeatX, repeatY),
  };
  setCache.set(key, set);
  return set;
}

export function preloadPbrTextures(): void {
  getPbrTextureSet("asphalt", 1, 1);
  getPbrTextureSet("sidewalk", 1, 1);
  getPbrTextureSet("grass", 1, 1);
  getPbrTextureSet("concrete", 1, 1);
}
