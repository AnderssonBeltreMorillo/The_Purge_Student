import { useFrame } from "@react-three/fiber";
import { memo, useRef } from "react";
import { RingGeometry, type Group } from "three";
import { isItemId, LOOT_MIN_Y } from "@purge/shared";
import type { WorldItemSnapshot } from "../../network/ColyseusClient";
import { getItemModel, highlightColor, ItemModel } from "./ItemModel";

const halo = new RingGeometry(0.28, 0.322, 20);
const shadow = new RingGeometry(0.256, 0.35, 20);

export const InteractiveItem = memo(function InteractiveItem({ item }: { item: WorldItemSnapshot }) {
  const ref = useRef<Group>(null);
  const root = useRef<Group>(null);
  const id = item.isBackpack ? "BACKPACK" : item.itemKey;
  const bottom = isItemId(id) ? getItemModel(id).boundingBox?.min.y ?? 0 : 0;
  const y = Math.max(item.y, LOOT_MIN_Y) - bottom * 1.105;
  useFrame(({ clock, camera }) => {
    if (!ref.current || !root.current) return;
    const dx = camera.position.x - item.x;
    const dz = camera.position.z - item.z;
    const near = dx * dx + dz * dz < 40 * 40;
    root.current.visible = near;
    if (!near) return;
    const t = clock.elapsedTime;
    ref.current.rotation.y = t * 1.23 + item.z;
    ref.current.position.y = y + 0.046 * (1 + Math.sin(t * 2 + item.x));
  });

  return (
    <group ref={root} position={[item.x, 0, item.z]} name={`WORLD_ITEM_${item.id}`}>
      <group ref={ref} position={[0, y, 0]}>
        <ItemModel itemId={id} outline />
      </group>
      <mesh geometry={shadow} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.029, 0]}>
        <meshBasicMaterial color="#101d37" />
      </mesh>
      <mesh geometry={halo} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.034, 0]}>
        <meshBasicMaterial color={highlightColor(id)} toneMapped={false} />
      </mesh>
    </group>
  );
}, (a, b) => a.item.id === b.item.id && a.item.itemKey === b.item.itemKey && a.item.isBackpack === b.item.isBackpack
  && a.item.x === b.item.x && a.item.y === b.item.y && a.item.z === b.item.z);
