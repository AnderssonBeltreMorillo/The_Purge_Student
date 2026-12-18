import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import type { Group, Mesh } from "three";
import { getItemDefinition } from "@purge/shared";
import type { WorldItemSnapshot } from "../../network/ColyseusClient";

function ItemMesh({ itemKey, isBackpack }: { itemKey: string; isBackpack: boolean }): React.JSX.Element {
  if (isBackpack || itemKey === "BACKPACK") {
    return (
      <mesh castShadow>
        <boxGeometry args={[0.42, 0.5, 0.22]} />
        <meshStandardMaterial color="#8b5a2b" emissive="#f59e0b" emissiveIntensity={0.35} />
      </mesh>
    );
  }
  if (itemKey === "MEDKIT") {
    return (
      <group>
        <mesh castShadow>
          <boxGeometry args={[0.34, 0.22, 0.24]} />
          <meshStandardMaterial color="#ef4444" emissive="#ff6b6b" emissiveIntensity={0.35} />
        </mesh>
        <mesh position={[0, 0.12, 0]}>
          <boxGeometry args={[0.16, 0.03, 0.06]} />
          <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.2} />
        </mesh>
        <mesh position={[0, 0.12, 0]}>
          <boxGeometry args={[0.06, 0.03, 0.16]} />
          <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.2} />
        </mesh>
      </group>
    );
  }
  // Armas/utensilios genéricos por tamaño
  const def = getItemDefinition(itemKey as never);
  const large = def.size === "LARGE";
  const dims: [number, number, number] =
    itemKey === "BROOM" || itemKey === "MOP" ? [0.08, 1.2, 0.08] :
    itemKey === "MONITOR" ? [0.5, 0.35, 0.1] :
    itemKey === "LAPTOP" ? [0.45, 0.05, 0.32] :
    itemKey === "CHAIR" ? [0.45, 0.55, 0.45] :
    itemKey === "SMALL_TRASH_CAN" ? [0.35, 0.45, 0.35] :
    itemKey === "ROBOT_ARM" ? [0.18, 0.8, 0.18] :
    large ? [0.35, 0.35, 0.35] : [0.2, 0.2, 0.2];
  const color =
    itemKey === "STONE" ? "#78716c" :
    itemKey === "BOOK" ? "#2563eb" :
    itemKey === "KEYBOARD" ? "#334155" :
    itemKey === "ETHERNET_CABLE" ? "#22c55e" :
    itemKey === "PHOTO_CAMERA" ? "#111827" :
    "#9ca3af";
  return (
    <mesh castShadow>
      <boxGeometry args={dims} />
      <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.25} />
    </mesh>
  );
}

export function InteractiveItem({ item, label: _label }: { item: WorldItemSnapshot; label?: string }): React.JSX.Element {
  const ref = useRef<Group>(null);
  const ringRef = useRef<Mesh>(null);
  const ringOuterRef = useRef<Mesh>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (ref.current) {
      ref.current.rotation.y += 0.012;
      // Flota visible desde y=0.30 (base) con bob suave.
      ref.current.position.y = 0.34 + Math.sin(t * 2.0 + item.x * 0.7) * 0.05;
    }
    if (ringRef.current) {
      const mat = ringRef.current.material as { opacity?: number };
      if (typeof mat.opacity === "number") mat.opacity = 0.75 + Math.sin(t * 2.4) * 0.15;
      const s = 1 + Math.sin(t * 2.4) * 0.04;
      ringRef.current.scale.set(s, s, s);
    }
    if (ringOuterRef.current) {
      const mat = ringOuterRef.current.material as { opacity?: number };
      if (typeof mat.opacity === "number") mat.opacity = 0.35 + Math.sin(t * 2.4) * 0.08;
    }
  });

  const accent = item.isBackpack ? "#f59e0b" : item.itemKey === "MEDKIT" ? "#ff5a5a" : "#7dd3fc";

  return (
    <group position={[item.x, 0, item.z]} name={`WORLD_ITEM_${item.id}`}>
      <group ref={ref} position={[0, 0.34, 0]}>
        <ItemMesh itemKey={item.itemKey} isBackpack={item.isBackpack} />
      </group>
      {/* Anillo luminoso en el suelo (y=0.04) con contraste en pisos claros/oscuros */}
      <mesh ref={ringOuterRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.041, 0]}>
        <ringGeometry args={[0.36, 0.46, 28]} />
        <meshBasicMaterial color="#0b1220" transparent opacity={0.4} depthWrite={false} />
      </mesh>
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
        <ringGeometry args={[0.22, 0.36, 28]} />
        <meshBasicMaterial color={accent} transparent opacity={0.9} depthWrite={false} />
      </mesh>
      <pointLight position={[0, 0.45, 0]} intensity={0.55} distance={2.2} color={accent} />
    </group>
  );
}
