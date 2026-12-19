import { useGLTF } from "@react-three/drei";
import { memo, Suspense, useEffect, useMemo, useRef } from "react";
import { InstancedMesh, Material, Mesh, Object3D, type BufferGeometry } from "three";

export interface FoliagePlacement {
  readonly x: number;
  readonly y?: number;
  readonly z: number;
  readonly scale?: number;
  readonly yaw?: number;
}

const PALM_URL = "/models/palm.glb";
const TREE_URL = "/models/tree.glb";

function extractSubMeshes(scene: Object3D): Array<{ geometry: BufferGeometry; material: Material | Material[] }> {
  const result: Array<{ geometry: BufferGeometry; material: Material | Material[] }> = [];
  scene.updateMatrixWorld(true);
  scene.traverse((node) => {
    if (node instanceof Mesh && node.geometry) {
      result.push({ geometry: node.geometry, material: node.material });
    }
  });
  return result;
}

function InstancedGlbLayer({
  url,
  placements,
  castShadow = true,
}: {
  url: string;
  placements: readonly FoliagePlacement[];
  castShadow?: boolean;
}) {
  const gltf = useGLTF(url);
  const subMeshes = useMemo(() => extractSubMeshes(gltf.scene), [gltf]);
  const meshRefs = useRef<Array<InstancedMesh | null>>([]);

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
          args={[sub.geometry, sub.material as Material, placements.length]}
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
  placements: readonly FoliagePlacement[];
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
  placements: readonly FoliagePlacement[];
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
  useGLTF.preload(PALM_URL);
  useGLTF.preload(TREE_URL);
}
