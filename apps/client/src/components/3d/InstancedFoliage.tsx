import { useGLTF } from "@react-three/drei";
import { memo, Suspense, useEffect, useMemo, useRef } from "react";
import {
  Box3,
  DoubleSide,
  InstancedMesh,
  Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  type BufferGeometry,
} from "three";
import { registerEnvMaterial, unregisterEnvMaterial } from "../../utils/envBinding";
import { DRACO_DECODER_PATH } from "../../utils/gltfLoader";

export interface FoliagePlacement {
  readonly x: number;
  readonly y?: number;
  readonly z: number;
  readonly scale?: number;
  readonly yaw?: number;
}

const PALM_URL = "/models/palm.glb";
const TREE_URL = "/models/tree.glb";

interface BakedSubMesh {
  readonly geometry: BufferGeometry;
  readonly material: Material | Material[];
}

function tuneFoliageMaterial(src: Material, nodeName: string): Material {
  const mat = src.clone();
  if (mat instanceof MeshStandardMaterial) {
    const isLeaves = /leaves|canopy|foliage/i.test(`${mat.name} ${nodeName}`);
    if (isLeaves) {
      // Recorte alfa limpio (alphaTest): evita triángulos sueltos por BLEND y proyecta sombra frondosa.
      mat.transparent = false;
      mat.alphaTest = 0.42;
      mat.depthWrite = true;
      mat.side = DoubleSide;
      mat.roughness = 0.78;
      registerEnvMaterial(mat, 0.58);
    } else {
      mat.transparent = false;
      mat.side = DoubleSide;
      mat.roughness = Math.max(mat.roughness, 0.85);
      registerEnvMaterial(mat, 0.48);
    }
    mat.needsUpdate = true;
  }
  return mat;
}

/**
 * Extrae todas las sub-mallas aplicando su `matrixWorld` relativa al root y nivelando la base exacta a `Y = 0`
 * para que cada árbol o palma apoye limpio sobre el suelo sin flotar ni desalinear su copa.
 */
function extractGroundedSubMeshes(scene: Object3D): BakedSubMesh[] {
  const raw: Array<{ geometry: BufferGeometry; material: Material | Material[] }> = [];
  scene.updateMatrixWorld(true);
  const bounds = new Box3();

  scene.traverse((node) => {
    if (!(node instanceof Mesh) || !node.geometry) return;
    const geom = node.geometry.clone();
    geom.applyMatrix4(node.matrixWorld);
    geom.computeBoundingBox();
    if (geom.boundingBox) bounds.union(geom.boundingBox);

    const material = Array.isArray(node.material)
      ? node.material.map((m) => tuneFoliageMaterial(m, node.name))
      : tuneFoliageMaterial(node.material, node.name);
    raw.push({ geometry: geom, material });
  });

  const minY = Number.isFinite(bounds.min.y) ? bounds.min.y : 0;
  if (Math.abs(minY) > 1e-4) {
    for (const item of raw) {
      item.geometry.translate(0, -minY, 0);
      item.geometry.computeBoundingBox();
      item.geometry.computeBoundingSphere();
    }
  }

  return raw;
}

function InstancedGlbLayer({
  url,
  placements,
  castShadow = true,
}: {
  readonly url: string;
  readonly placements: readonly FoliagePlacement[];
  readonly castShadow?: boolean;
}) {
  const gltf = useGLTF(url, DRACO_DECODER_PATH);
  const subMeshes = useMemo(() => extractGroundedSubMeshes(gltf.scene), [gltf.scene]);
  const meshRefs = useRef<Array<InstancedMesh | null>>([]);

  useEffect(() => () => {
    for (const sub of subMeshes) {
      sub.geometry.dispose();
      const mats = Array.isArray(sub.material) ? sub.material : [sub.material];
      for (const m of mats) {
        if (m instanceof MeshStandardMaterial) unregisterEnvMaterial(m);
        m.dispose();
      }
    }
  }, [subMeshes]);

  useEffect(() => {
    const dummy = new Object3D();
    for (const inst of meshRefs.current) {
      if (!inst) continue;
      for (let i = 0; i < placements.length; i += 1) {
        const p = placements[i];
        const s = p.scale ?? 1;
        dummy.position.set(p.x, p.y ?? 0, p.z);
        dummy.rotation.set(0, p.yaw ?? ((i * 1.6180339) % (Math.PI * 2)), 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
    }
  }, [placements, subMeshes]);

  if (placements.length === 0) return null;

  return (
    <>
      {subMeshes.map((sub, idx) => (
        <instancedMesh
          key={`${url}-${idx}`}
          ref={(el) => {
            meshRefs.current[idx] = el;
          }}
          args={[sub.geometry, sub.material, placements.length]}
          castShadow={castShadow}
          receiveShadow
          frustumCulled={false}
          dispose={null}
        />
      ))}
    </>
  );
}

export const InstancedPalms = memo(function InstancedPalms({
  placements,
}: {
  readonly placements: readonly FoliagePlacement[];
}) {
  return (
    <Suspense fallback={null}>
      <InstancedGlbLayer url={PALM_URL} placements={placements} />
    </Suspense>
  );
});

export const InstancedTrees = memo(function InstancedTrees({
  placements,
}: {
  readonly placements: readonly FoliagePlacement[];
}) {
  return (
    <Suspense fallback={null}>
      <InstancedGlbLayer url={TREE_URL} placements={placements} />
    </Suspense>
  );
});

let foliagePreloaded = false;
export function preloadFoliageAssets(): void {
  if (foliagePreloaded) return;
  foliagePreloaded = true;
  useGLTF.preload(PALM_URL, DRACO_DECODER_PATH);
  useGLTF.preload(TREE_URL, DRACO_DECODER_PATH);
}
