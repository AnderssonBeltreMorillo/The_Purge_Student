import { type MeshStandardMaterial, type Texture } from "three";

/**
 * En three >= r163 `material.envMapIntensity` solo se aplica si el material tiene `envMap` propio
 * (con `scene.environment` se usa `scene.environmentIntensity`). Este registro asigna el HDRI real
 * (`scene.environment`) a los materiales que necesitan reflejo calibrado (vidrio, metal, cerámica).
 */
let sharedEnvironment: Texture | null = null;
const registered = new Set<MeshStandardMaterial>();

export function registerEnvMaterial(material: MeshStandardMaterial, intensity: number): void {
  material.envMapIntensity = intensity;
  registered.add(material);
  if (sharedEnvironment && material.envMap !== sharedEnvironment) {
    material.envMap = sharedEnvironment;
    material.needsUpdate = true;
  }
}

export function setSharedEnvironment(texture: Texture | null): void {
  if (texture === sharedEnvironment) return;
  sharedEnvironment = texture;
  for (const material of registered) {
    material.envMap = texture;
    material.needsUpdate = true;
  }
}

export function unregisterEnvMaterial(material: MeshStandardMaterial): void {
  registered.delete(material);
}

/** Vidrio realista: casi espejo suave con reflejo IBL intenso. */
export function applyGlassLook(material: MeshStandardMaterial, frosted = false): void {
  material.roughness = frosted ? 0.3 : 0.08;
  material.metalness = 0.25;
  if (!frosted) {
    material.transparent = true;
    material.opacity = Math.min(material.opacity, 0.72);
    material.depthWrite = false;
  }
  registerEnvMaterial(material, 1.5);
  material.needsUpdate = true;
}
