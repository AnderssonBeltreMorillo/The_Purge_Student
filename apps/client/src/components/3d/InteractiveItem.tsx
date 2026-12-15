import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import type { Group } from "three";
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

export function InteractiveItem({ item }: { item: WorldItemSnapshot }): React.JSX.Element {
  const ref = useRef<Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    ref.current.rotation.y += 0.01;
    const pulse = 1 + Math.sin(state.clock.elapsedTime * 2.5) * 0.04;
    ref.current.scale.setScalar(pulse);
    ref.current.position.y = item.y + Math.sin(state.clock.elapsedTime * 2 + item.x) * 0.04;
  });

  return (
    <group ref={ref} position={[item.x, item.y, item.z]} name={`WORLD_ITEM_${item.id}`}>
      {/* Glow ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.28, 0.42, 24]} />
        <meshBasicMaterial color={item.isBackpack ? "#f59e0b" : item.itemKey === "MEDKIT" ? "#f87171" : "#60a5fa"} transparent opacity={0.75} />
      </mesh>
      <ItemMesh itemKey={item.itemKey} isBackpack={item.isBackpack} />
    </group>
  );
}
