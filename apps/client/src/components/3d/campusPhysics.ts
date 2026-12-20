import { WALKABLE_MAX_STEP_UP_M, WALKABLE_RAY_ORIGIN_OFFSET_M } from "@purge/shared";
import { Box3, Matrix3, Mesh, Object3D, Raycaster, Vector3 } from "three";

/**
 * Registro ligero de mallas del campus ITLA cargadas desde los 4 `.glb`.
 *
 * Nomenclatura de Blender:
 * - Caminables (altura Y / raycast): Ground_Terrain, Roads_*, Walkways_Concrete,
 *   Bus_Stop_*, ANFI_Floor, ANFI_Bleachers, *_Floor1/2/3, *_Stairs, CANCHA_Floor, CANCHA_Bleachers.
 * - Paredes y estructura (colisión horizontal / cámara): *_Shell, ENV_*, ANFI_MuralWall.
 */
const WALKABLE_EXACT = new Set([
  "Ground_Terrain",
  "Walkways_Concrete",
  "Bus_Stop_Plaza",
  "ANFI_Floor",
  "ANFI_Bleachers",
  "CANCHA_Floor",
  "CANCHA_Bleachers",
]);

const WALKABLE_PREFIXES = ["Roads_", "Bus_Stop_Pad_"];
const WALKABLE_SUFFIXES = ["_Floor1", "_Floor2", "_Floor3", "_Stairs"];

const WALL_EXACT = new Set(["ANFI_MuralWall"]);
const WALL_PREFIXES = ["ENV_"];
const WALL_SUFFIXES = ["_Shell"];

export function isWalkableCampusMeshName(name: string): boolean {
  if (!name) return false;
  if (WALKABLE_EXACT.has(name)) return true;
  if (WALKABLE_PREFIXES.some((p) => name.startsWith(p))) return true;
  if (WALKABLE_SUFFIXES.some((s) => name.endsWith(s))) return true;
  return false;
}

export function isWallCampusMeshName(name: string): boolean {
  if (!name) return false;
  if (WALL_EXACT.has(name)) return true;
  if (WALL_PREFIXES.some((p) => name.startsWith(p))) return true;
  if (WALL_SUFFIXES.some((s) => name.endsWith(s))) return true;
  return false;
}

/**
 * Determina si una malla recibe sombra sin proyectarla (terreno, carreteras, pisos)
 * para mantener buen rendimiento en web y móvil.
 */
export function isFlatGroundMeshName(name: string): boolean {
  if (!name) return false;
  return (
    name === "Ground_Terrain" ||
    name === "Walkways_Concrete" ||
    name === "ANFI_Floor" ||
    name === "CANCHA_Floor" ||
    name === "CANCHA_Lines" ||
    name.startsWith("Roads_") ||
    name.startsWith("Road_Markings") ||
    name.startsWith("Bus_Stop_") ||
    name.startsWith("Roundabout_Islands_Grass")
  );
}

interface CachedMeshEntry {
  readonly mesh: Mesh;
  readonly box: Box3;
  readonly name: string;
}

const walkableSet = new Set<Mesh>();
const wallSet = new Set<Mesh>();
let walkableCache: Object3D[] = [];
let wallCache: Object3D[] = [];
let walkableEntries: CachedMeshEntry[] = [];
let wallEntries: CachedMeshEntry[] = [];
const candidateScratch: Object3D[] = [];
let dirty = false;

function buildEntries(set: Set<Mesh>): CachedMeshEntry[] {
  const entries: CachedMeshEntry[] = [];
  for (const mesh of set) {
    mesh.updateWorldMatrix(true, false);
    const box = new Box3().setFromObject(mesh);
    if (!box.isEmpty()) {
      entries.push({ mesh, box, name: mesh.name || mesh.parent?.name || "" });
    }
  }
  return entries;
}

function rebuildCaches(): void {
  if (!dirty) return;
  walkableCache = Array.from(walkableSet);
  wallCache = Array.from(wallSet);
  walkableEntries = buildEntries(walkableSet);
  wallEntries = buildEntries(wallSet);
  dirty = false;
}

export function registerCampusPhysicsRoot(root: Object3D): () => void {
  const addedWalkable: Mesh[] = [];
  const addedWalls: Mesh[] = [];

  root.traverse((node) => {
    if (!(node instanceof Mesh) || !node.visible) return;
    // Evaluar tanto el nombre de la malla como el de su padre inmediato (glTF puede dividir sub-mallas).
    const name = node.name || node.parent?.name || "";
    const parentName = node.parent?.name || "";
    const isWalkable = isWalkableCampusMeshName(name) || isWalkableCampusMeshName(parentName);
    const isWall = isWallCampusMeshName(name) || isWallCampusMeshName(parentName);

    if (isWalkable) {
      walkableSet.add(node);
      addedWalkable.push(node);
    }
    if (isWall) {
      wallSet.add(node);
      addedWalls.push(node);
    }
  });

  if (addedWalkable.length > 0 || addedWalls.length > 0) {
    dirty = true;
  }

  return () => {
    for (const m of addedWalkable) walkableSet.delete(m);
    for (const m of addedWalls) wallSet.delete(m);
    dirty = true;
  };
}

export function getCampusWalkableMeshes(): readonly Object3D[] {
  rebuildCaches();
  return walkableCache;
}

export function getCampusWallMeshes(): readonly Object3D[] {
  rebuildCaches();
  return wallCache;
}

const downRaycaster = new Raycaster();
const downOrigin = new Vector3();
const downDir = new Vector3(0, -1, 0);
const normalMat = new Matrix3();
const worldNormal = new Vector3();

/**
 * Raycast vertical descendente contra mallas caminables cargadas del campus.
 * Lanza el rayo desde `currentY + 1.8 m` (`WALKABLE_RAY_ORIGIN_OFFSET_M`) y selecciona
 * la superficie caminable (normal hacia arriba) más alta alcanzable dentro de
 * `currentY + maxStepUp` (`>= 0.65 m`), evitando hundirse en escalones de gradas y escaleras.
 */
export function sampleWalkableHeight(
  x: number,
  currentY: number,
  z: number,
  maxStepUp: number = WALKABLE_MAX_STEP_UP_M,
): number | null {
  rebuildCaches();
  if (walkableEntries.length === 0) return null;

  const originY = currentY + WALKABLE_RAY_ORIGIN_OFFSET_M;
  const minY = originY - (WALKABLE_RAY_ORIGIN_OFFSET_M + 4.2);

  // Broadphase AABB en XZ+Y para filtrar ~95% de las mallas antes de lanzar el raycast por triángulos.
  candidateScratch.length = 0;
  for (let i = 0; i < walkableEntries.length; i += 1) {
    const e = walkableEntries[i];
    if (
      x < e.box.min.x - 0.05 ||
      x > e.box.max.x + 0.05 ||
      z < e.box.min.z - 0.05 ||
      z > e.box.max.z + 0.05 ||
      e.box.max.y < minY ||
      e.box.min.y > originY + 0.05
    ) {
      continue;
    }
    candidateScratch.push(e.mesh);
  }
  if (candidateScratch.length === 0) return null;

  downOrigin.set(x, originY, z);
  downRaycaster.set(downOrigin, downDir);
  downRaycaster.near = 0.01;
  downRaycaster.far = WALKABLE_RAY_ORIGIN_OFFSET_M + 4.2;

  const hits = downRaycaster.intersectObjects(candidateScratch, false);
  let bestY = -Infinity;
  const maxAllowedY = currentY + maxStepUp + 0.03;

  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i];
    if (hit.point.y > maxAllowedY) continue;
    if (hit.face) {
      normalMat.getNormalMatrix(hit.object.matrixWorld);
      worldNormal.copy(hit.face.normal).applyMatrix3(normalMat).normalize();
      // Descartar paredes verticales (particiones interiores dentro de *_Floor1/2/3 o contrahuellas).
      if (worldNormal.y < 0.45) continue;
    }
    if (hit.point.y > bestY) {
      bestY = hit.point.y;
    }
  }

  return bestY === -Infinity ? null : bestY;
}

const camRaycaster = new Raycaster();
const camHitTmp = new Vector3();

/**
 * Raycast 3D contra paredes/estructuras del campus (`*_Shell`, `ENV_*`, `ANFI_MuralWall`, `*_Floor*`)
 * con pre-filtrado por AABB mundial para evitar que la cámara atraviese paredes, losas o terreno exterior.
 */
export function raycastCampusCameraWalls(
  origin: Vector3,
  direction: Vector3,
  maxDistance: number,
): number | null {
  rebuildCaches();
  if (wallEntries.length === 0 && walkableEntries.length === 0) return null;

  camRaycaster.set(origin, direction);
  camRaycaster.near = 0.01;
  camRaycaster.far = maxDistance;
  const maxDistSq = maxDistance * maxDistance;

  let closest: number | null = null;
  if (wallEntries.length > 0) {
    candidateScratch.length = 0;
    for (let i = 0; i < wallEntries.length; i += 1) {
      const e = wallEntries[i];
      if (
        e.box.containsPoint(origin) ||
        (camRaycaster.ray.intersectBox(e.box, camHitTmp) !== null &&
          camHitTmp.distanceToSquared(origin) <= maxDistSq)
      ) {
        candidateScratch.push(e.mesh);
      }
    }
    if (candidateScratch.length > 0) {
      const wallHits = camRaycaster.intersectObjects(candidateScratch, false);
      if (wallHits.length > 0) closest = wallHits[0].distance;
    }
  }

  // Comprobar muros interiores/losas en *_Floor1/2/3 y suelo exterior si la cámara apunta hacia abajo.
  if (walkableEntries.length > 0) {
    const downward = direction.y < -0.04;
    candidateScratch.length = 0;
    for (let i = 0; i < walkableEntries.length; i += 1) {
      const e = walkableEntries[i];
      const n = e.name;
      const isInteriorFloor = n.includes("_Floor") || n.includes("_Stairs") || n.includes("Bleachers");
      if (!isInteriorFloor && !downward) continue;
      if (
        e.box.containsPoint(origin) ||
        (camRaycaster.ray.intersectBox(e.box, camHitTmp) !== null &&
          camHitTmp.distanceToSquared(origin) <= maxDistSq)
      ) {
        candidateScratch.push(e.mesh);
      }
    }
    if (candidateScratch.length > 0) {
      const floorHits = camRaycaster.intersectObjects(candidateScratch, false);
      for (let i = 0; i < floorHits.length; i += 1) {
        const h = floorHits[i];
        const n = h.object.name || h.object.parent?.name || "";
        const isInteriorFloor = n.includes("_Floor") || n.includes("_Stairs") || n.includes("Bleachers");
        const isExteriorGround =
          n === "Ground_Terrain" ||
          n === "Walkways_Concrete" ||
          n === "Bus_Stop_Plaza" ||
          n === "ANFI_Floor" ||
          n.startsWith("Roads_");
        if (!isInteriorFloor) {
          if (!downward || !isExteriorGround || h.distance <= 0.35) continue;
          if (h.face && h.face.normal.y <= 0.45) continue;
        } else if (
          (n.includes("_Stairs") || n.includes("Bleachers")) &&
          h.distance < 1.15 &&
          h.face &&
          h.face.normal.y > 0.7
        ) {
          // Ignorar huellas horizontales cercanas de escalones/gradas del propio apoyo para evitar tirones.
          continue;
        }
        if (closest === null || h.distance < closest) {
          closest = h.distance;
        }
        break;
      }
    }
  }
  return closest;
}

const shadowFocusXZ = { x: -52.2, z: 129.2 };
type ShadowTargetListener = (x: number, z: number) => void;
const shadowTargetListeners = new Set<ShadowTargetListener>();

/** Suscribe una cámara de sombra direccional para actualizarse en el mismo frame sin retraso. */
export function subscribeShadowTarget(listener: ShadowTargetListener): () => void {
  shadowTargetListeners.add(listener);
  listener(shadowFocusXZ.x, shadowFocusXZ.z);
  return () => {
    shadowTargetListeners.delete(listener);
  };
}

/** Actualiza el punto focal (x, z) que sigue la cámara de sombras solar cada frame. */
export function setShadowTargetXZ(x: number, z: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return;
  shadowFocusXZ.x = x;
  shadowFocusXZ.z = z;
  for (const listener of shadowTargetListeners) {
    listener(x, z);
  }
}

/** Obtiene el punto focal actual (x, z) para la cámara ortográfica de sombras del jugador. */
export function getShadowTargetXZ(): { readonly x: number; readonly z: number } {
  return shadowFocusXZ;
}
