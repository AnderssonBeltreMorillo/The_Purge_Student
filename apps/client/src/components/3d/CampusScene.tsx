import { CAMPUS_MODEL_URLS } from "@purge/shared";
import { memo, Suspense, useEffect, useLayoutEffect, useMemo } from "react";
import { Mesh, type Object3D } from "three";
import { preloadCampusAndPropGlbs, useDracoGLTF } from "../../utils/gltfLoader";
import { isFlatGroundMeshName, registerCampusPhysicsRoot } from "./campusPhysics";
import { CorpsesLayer } from "./CorpsesLayer";
import { WorldItemsLayer } from "./WorldItemsLayer";

function configureCampusShadows(root: Object3D, enableShadows: boolean): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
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
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);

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
 * Carga los 4 `.glb` reales del campus ITLA centrados en `(0, 0, 0)` (Y-up).
 * Se reutiliza tanto en partida (`CampusScene`) como en el recorrido real del bus (`BusLobbyScene`).
 */
export const CampusModels = memo(function CampusModels({
  enableShadows = true,
  registerPhysics = true,
}: {
  readonly enableShadows?: boolean;
  readonly registerPhysics?: boolean;
}) {
  useEffect(() => {
    preloadCampusAndPropGlbs();
  }, []);

  return (
    <group name="ITLA_CAMPUS_GLBS" position={[0, 0, 0]}>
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
    </group>
  );
});

export function CampusScene(): React.JSX.Element {
  return (
    <group name="CAMPUS">
      <CampusModels enableShadows registerPhysics />
      <WorldItemsLayer />
      <CorpsesLayer />
    </group>
  );
}
