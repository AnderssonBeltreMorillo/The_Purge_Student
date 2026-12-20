import {
  CLASSROOM_PROP_MODEL_URLS,
  FURNITURE_COLLIDERS,
  SEAT_POINTS,
  getSeatFloorY,
} from "@purge/shared";
import { memo, Suspense, useEffect, useMemo, useRef } from "react";
import { InstancedMesh, Material, Mesh, MeshStandardMaterial, Object3D, type BufferGeometry } from "three";
import { registerEnvMaterial, unregisterEnvMaterial } from "../../utils/envBinding";
import { preloadDracoGLTF, useDracoGLTF } from "../../utils/gltfLoader";

interface PropInstanceTransform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotationY: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
}

const DESK_BASE_W = 1.5;
const DESK_BASE_H = 0.75;
const DESK_BASE_D = 0.7;

const CLASSROOM_CHAIR_ZONE_RE = /^(Edificio_\d+_Piso|E3_Lab_Electronica|E4_Biblioteca_Estudios|Residencia_ITLA_Piso)/;

const DESK_INSTANCES: readonly PropInstanceTransform[] = FURNITURE_COLLIDERS.filter(
  (f) =>
    (f.building.startsWith("Edificio_") || f.building.startsWith("Residencia_")) &&
    f.width >= 1.1 &&
    f.width <= 2.0 &&
    f.depth >= 0.52 &&
    f.depth <= 0.95 &&
    f.height >= 0.65 &&
    f.height <= 0.88,
).map((f) => ({
  x: f.x,
  y: f.y - f.height * 0.5,
  z: f.z,
  rotationY: f.rotationY,
  sx: f.width / DESK_BASE_W,
  sy: f.height / DESK_BASE_H,
  sz: f.depth / DESK_BASE_D,
}));

const CHAIR_INSTANCES: readonly PropInstanceTransform[] = SEAT_POINTS.filter((s) =>
  CLASSROOM_CHAIR_ZONE_RE.test(s.zone),
).map((s) => ({
  x: s.x,
  y: getSeatFloorY(s),
  z: s.z,
  rotationY: s.facingYaw,
  sx: 1,
  sy: 1,
  sz: 1,
}));

function extractPropSubMeshes(scene: Object3D): Array<{ geometry: BufferGeometry; material: Material }> {
  const out: Array<{ geometry: BufferGeometry; material: Material }> = [];
  scene.updateMatrixWorld(true);
  scene.traverse((node) => {
    if (!(node instanceof Mesh) || !node.geometry) return;
    const geom = node.geometry.clone();
    geom.applyMatrix4(node.matrixWorld);
    const srcMat = Array.isArray(node.material) ? node.material[0] : node.material;
    const mat = srcMat.clone();
    if (mat instanceof MeshStandardMaterial) {
      registerEnvMaterial(mat, 0.88);
      mat.needsUpdate = true;
    }
    out.push({ geometry: geom, material: mat });
  });
  return out;
}

const InstancedFurnitureLayer = memo(function InstancedFurnitureLayer({
  url,
  instances,
  castShadow,
}: {
  readonly url: string;
  readonly instances: readonly PropInstanceTransform[];
  readonly castShadow: boolean;
}) {
  const gltf = useDracoGLTF(url);
  const subMeshes = useMemo(() => extractPropSubMeshes(gltf.scene), [gltf.scene]);
  const meshRefs = useRef<Array<InstancedMesh | null>>([]);

  useEffect(() => () => {
    for (const sub of subMeshes) {
      if (sub.material instanceof MeshStandardMaterial) {
        unregisterEnvMaterial(sub.material);
      }
      sub.geometry.dispose();
      sub.material.dispose();
    }
  }, [subMeshes]);

  useEffect(() => {
    const dummy = new Object3D();
    for (const inst of meshRefs.current) {
      if (!inst) continue;
      for (let i = 0; i < instances.length; i += 1) {
        const it = instances[i];
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.rotationY, 0);
        dummy.scale.set(it.sx, it.sy, it.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
    }
  }, [instances, subMeshes]);

  if (instances.length === 0) return null;

  return (
    <>
      {subMeshes.map((sub, idx) => (
        <instancedMesh
          key={`${url}-${idx}`}
          ref={(el) => {
            meshRefs.current[idx] = el;
          }}
          args={[sub.geometry, sub.material, instances.length]}
          castShadow={castShadow}
          receiveShadow
          frustumCulled={false}
          dispose={null}
        />
      ))}
    </>
  );
});

/**
 * Renderiza mesas de aula (`prop_classroom_desk.glb`) y sillas escolares azules (`prop_classroom_chair.glb`)
 * reales con `InstancedMesh` alineados exactamente sobre `FURNITURE_COLLIDERS` y `SEAT_POINTS`.
 */
export const InstancedClassroomFurniture = memo(function InstancedClassroomFurniture({
  enableShadows = true,
}: {
  readonly enableShadows?: boolean;
}) {
  return (
    <group name="CLASSROOM_FURNITURE_INSTANCED">
      <Suspense fallback={null}>
        <InstancedFurnitureLayer
          url={CLASSROOM_PROP_MODEL_URLS.desk}
          instances={DESK_INSTANCES}
          castShadow={enableShadows}
        />
        <InstancedFurnitureLayer
          url={CLASSROOM_PROP_MODEL_URLS.chair}
          instances={CHAIR_INSTANCES}
          castShadow={enableShadows}
        />
      </Suspense>
    </group>
  );
});

export function preloadClassroomFurnitureAssets(): void {
  preloadDracoGLTF(CLASSROOM_PROP_MODEL_URLS.desk);
  preloadDracoGLTF(CLASSROOM_PROP_MODEL_URLS.chair);
}
