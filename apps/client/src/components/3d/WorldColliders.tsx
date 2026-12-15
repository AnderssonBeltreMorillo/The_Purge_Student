import { CAMPUS_COLLIDERS, ZONE_INFIRMARY_ED2, type AABB } from "@purge/shared";

function BoxCollider({ box, color, opacity = 1 }: { box: AABB; color: string; opacity?: number }): React.JSX.Element {
  const w = box.max.x - box.min.x;
  const h = box.max.y - box.min.y;
  const d = box.max.z - box.min.z;
  const cx = box.min.x + w / 2;
  const cy = box.min.y + h / 2;
  const cz = box.min.z + d / 2;
  return (
    <mesh position={[cx, cy, cz]} castShadow receiveShadow name={box.id}>
      <boxGeometry args={[w, h, d]} />
      <meshStandardMaterial color={color} transparent={opacity < 1} opacity={opacity} />
    </mesh>
  );
}

/** Render visual de los colliders del campus (coincide 1:1 con AABB de shared). */
export function WorldColliders(): React.JSX.Element {
  return (
    <group name="WORLD_COLLIDERS">
      {CAMPUS_COLLIDERS.map((box) => {
        const isPerimeter = box.id.startsWith("COLLIDER_PERIMETER");
        const isFacade = box.id.includes("FACADE");
        const isDesk = box.id.includes("DESK") || box.id.includes("BED");
        const color = isDesk ? "#8b5e3c" : isPerimeter ? "#64748b" : isFacade ? "#9ca3af" : "#cbd5e1";
        const opacity = isPerimeter ? 0.15 : 1;
        return <BoxCollider key={box.id} box={box} color={color} opacity={opacity} />;
      })}

      {/* Marcador visual de la zona de enfermería (no bloqueante) */}
      <mesh
        name={ZONE_INFIRMARY_ED2.id}
        position={[
          (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2,
          0.02,
          (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2,
        ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[ZONE_INFIRMARY_ED2.max.x - ZONE_INFIRMARY_ED2.min.x, ZONE_INFIRMARY_ED2.max.z - ZONE_INFIRMARY_ED2.min.z]} />
        <meshStandardMaterial color="#ef4444" transparent opacity={0.12} />
      </mesh>
    </group>
  );
}
