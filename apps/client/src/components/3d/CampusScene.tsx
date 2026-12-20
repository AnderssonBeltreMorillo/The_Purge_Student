import { CAMPUS_MODEL_URLS } from "@purge/shared";
import { memo, Suspense, useEffect, useLayoutEffect, useMemo } from "react";
import { Mesh, type Object3D } from "three";
import { enhanceCampusScene } from "../../utils/campusMaterials";
import { preloadCampusAndPropGlbs, useDracoGLTF } from "../../utils/gltfLoader";
import campusFoliageData from "./campusFoliage.json";
import { isFlatGroundMeshName, registerCampusPhysicsRoot } from "./campusPhysics";
import { CorpsesLayer } from "./CorpsesLayer";
import { InstancedClassroomFurniture } from "./InstancedClassroomFurniture";
import { InstancedPalms, InstancedTrees, type FoliagePlacement } from "./InstancedFoliage";
import { WorldItemsLayer } from "./WorldItemsLayer";

interface RawFoliageItem {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly trunkH: number;
}

const rawFoliage = campusFoliageData as {
  readonly trees: readonly RawFoliageItem[];
  readonly palms: readonly RawFoliageItem[];
};

// Escalas calibradas a las alturas nativas de tree.glb (~4.54 m) y palm.glb (~4.96 m)
// para conservar la proporción natural del campus ITLA.
const CAMPUS_TREES: readonly FoliagePlacement[] = rawFoliage.trees.map((t, i) => ({
  x: t.x,
  y: t.y,
  z: t.z,
  scale: Number(Math.max(0.95, Math.min(1.65, (t.trunkH * 1.95) / 4.54)).toFixed(2)),
  yaw: (i * 2.39996) % (Math.PI * 2),
}));

const CAMPUS_PALMS: readonly FoliagePlacement[] = rawFoliage.palms.map((p, i) => ({
  x: p.x,
  y: p.y,
  z: p.z,
  scale: Number(Math.max(1.1, Math.min(1.9, (p.trunkH * 1.15) / 4.96)).toFixed(2)),
  yaw: (i * 1.9182) % (Math.PI * 2),
}));

function configureCampusShadows(root: Object3D, enableShadows: boolean): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh) || !node.visible) return;
    const name = node.name || node.parent?.name || "";
    const flatGround = isFlatGroundMeshName(name);
    node.receiveShadow = enableShadows;
    node.castShadow = enableShadows && !flatGround;
  });
}

const CampusGlbLayer = memo(function CampusGlbLayer({
  url,
  name,
  enableShadows,
  registerPhysics,
}: {
  readonly url: string;
  readonly name: string;
  readonly enableShadows: boolean;
  readonly registerPhysics: boolean;
}) {
  const gltf = useDracoGLTF(url);
  const { scene, dispose } = useMemo(() => {
    const cloned = gltf.scene.clone(true);
    const cleanup = enhanceCampusScene(cloned);
    return { scene: cloned, dispose: cleanup };
  }, [gltf.scene]);

  useEffect(() => dispose, [dispose]);

  useLayoutEffect(() => {
    configureCampusShadows(scene, enableShadows);
  }, [scene, enableShadows]);

  useEffect(() => {
    if (!registerPhysics) return;
    return registerCampusPhysicsRoot(scene);
  }, [scene, registerPhysics]);

  return <primitive object={scene} name={name} dispose={null} />;
});

/**
 * Carga los 4 `.glb` reales del campus ITLA centrados en `(0, 0, 0)` (Y-up) con texturas PBR reales,
 * árboles/palmas instanciados (`/models/tree.glb`, `/models/palm.glb`) y mesas/sillas reales de aula.
 */
export const CampusModels = memo(function CampusModels({
  enableShadows = true,
  registerPhysics = true,
  includeInteriors = true,
}: {
  readonly enableShadows?: boolean;
  readonly registerPhysics?: boolean;
  readonly includeInteriors?: boolean;
}) {
  useEffect(() => {
    preloadCampusAndPropGlbs();
  }, []);

  return (
    <group name="ITLA_CAMPUS_GLBS" position={[0, 0, 0]}>
      {/* Iluminación de rebote suave en interiores de aulas y pasillos */}
      <ambientLight intensity={0.28} color="#eef4fc" />
      <Suspense fallback={null}>
        <CampusGlbLayer
          url={CAMPUS_MODEL_URLS.ground}
          name="CAMPUS_GROUND"
          enableShadows={enableShadows}
          registerPhysics={registerPhysics}
        />
        <CampusGlbLayer
          url={CAMPUS_MODEL_URLS.buildingsMain}
          name="CAMPUS_BUILDINGS_MAIN"
          enableShadows={enableShadows}
          registerPhysics={registerPhysics}
        />
        <CampusGlbLayer
          url={CAMPUS_MODEL_URLS.buildingsSecondary}
          name="CAMPUS_BUILDINGS_SECONDARY"
          enableShadows={enableShadows}
          registerPhysics={registerPhysics}
        />
        <CampusGlbLayer
          url={CAMPUS_MODEL_URLS.environment}
          name="CAMPUS_ENVIRONMENT"
          enableShadows={enableShadows}
          registerPhysics={registerPhysics}
        />
      </Suspense>
      <InstancedTrees placements={CAMPUS_TREES} />
      <InstancedPalms placements={CAMPUS_PALMS} />
      {includeInteriors && <InstancedClassroomFurniture enableShadows={enableShadows} />}
    </group>
  );
});

export function CampusScene(): React.JSX.Element {
  return (
    <group name="CAMPUS">
      <WorldItemsLayer />
      <CorpsesLayer />
    </group>
  );
}
