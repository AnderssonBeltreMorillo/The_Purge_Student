import { useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { getItemDefinition, isItemId, PICKUP_MAX_DISTANCE } from "@purge/shared";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";
import { InteractiveItem } from "./InteractiveItem";

function getLabel(itemKey: string, isBackpack: boolean): string {
  if (isBackpack || itemKey === "BACKPACK") return "Mochila";
  return isItemId(itemKey) ? getItemDefinition(itemKey).name : itemKey;
}

export function WorldItemsLayer(): React.JSX.Element {
  const worldItems = useGameStore((s) => s.worldItems);
  const projectiles = useGameStore((s) => s.projectiles);
  const sessionId = useGameStore((s) => s.sessionId);
  const phase = useGameStore((s) => s.phase);
  const setNearbyPickup = useGameStore((s) => s.setNearbyPickup);
  const nearbyRef = useRef<{ id: string; isBackpack: boolean } | null>(null);

  const canInteract = phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE";

  useFrame(() => {
    if (!canInteract) {
      if (nearbyRef.current) {
        nearbyRef.current = null;
        setNearbyPickup(null);
      }
      return;
    }
    const me = useGameStore.getState().players.find((p) => p.sessionId === sessionId);
    if (!me || !me.isAlive) {
      if (nearbyRef.current) { nearbyRef.current = null; setNearbyPickup(null); }
      return;
    }

    let best: { id: string; label: string; isBackpack: boolean; distance: number } | null = null;
    for (const item of worldItems) {
      if (projectiles.some((p) => p.worldItemId === item.id)) continue;
      const dx = item.x - me.x;
      const dz = item.z - me.z;
      const d = Math.hypot(dx, dz);
      if (d <= PICKUP_MAX_DISTANCE && (!best || d < best.distance)) {
        best = { id: item.id, label: getLabel(item.itemKey, item.isBackpack), isBackpack: item.isBackpack || item.itemKey === "BACKPACK", distance: d };
      }
    }

    const prev = nearbyRef.current?.id ?? null;
    const next = best?.id ?? null;
    if (prev !== next || (best && Math.abs((useGameStore.getState().nearbyPickup?.distance ?? 0) - best.distance) > 0.05)) {
      nearbyRef.current = best ? { id: best.id, isBackpack: best.isBackpack } : null;
      setNearbyPickup(best ? { worldItemId: best.id, label: best.label, isBackpack: best.isBackpack, distance: best.distance } : null);
    }
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canInteract || e.repeat || useGameStore.getState().modalOpen) return;
      const me = useGameStore.getState().players.find((p) => p.sessionId === useGameStore.getState().sessionId);
      if (!me || !me.isAlive) return;
      const near = nearbyRef.current;
      if (e.code === "KeyE" && near) {
        purgeRoomClient.sendPickupItem(near.id, false);
      }
      if (e.code === "KeyF" && near?.isBackpack) {
        purgeRoomClient.sendPickupItem(near.id, true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canInteract]);

  return (
    <group name="WORLD_ITEMS">
      {worldItems.filter((item) => !projectiles.some((p) => p.worldItemId === item.id)).map((item) => (
        <InteractiveItem key={item.id} item={item} />
      ))}
    </group>
  );
}
