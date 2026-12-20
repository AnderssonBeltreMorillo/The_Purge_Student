import { useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import {
  LOOT_MIN_Y,
  PICKUP_MAX_DISTANCE,
  SEAT_INTERACT_MAX_DISTANCE_M,
  findNearestSeatPoint,
  getItemDefinition,
  isItemId,
} from "@purge/shared";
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
  const setNearbySeat = useGameStore((s) => s.setNearbySeat);
  const nearbyRef = useRef<{ id: string; isBackpack: boolean; distance: number } | null>(null);
  const nearbySeatRef = useRef<{ seatId: string; zone: string; distance: number } | null>(null);
  const occupiedSeatsRef = useRef(new Set<string>());
  const lastSeatScanRef = useRef({ x: NaN, y: NaN, z: NaN, occSig: "", at: 0 });

  const canInteract = phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE";

  useFrame(() => {
    if (!canInteract) {
      if (nearbyRef.current) {
        nearbyRef.current = null;
        setNearbyPickup(null);
      }
      if (nearbySeatRef.current) {
        nearbySeatRef.current = null;
        setNearbySeat(null);
      }
      return;
    }
    const state = useGameStore.getState();
    const me = state.players.find((p) => p.sessionId === sessionId);
    if (!me || !me.isAlive) {
      if (nearbyRef.current) { nearbyRef.current = null; setNearbyPickup(null); }
      if (nearbySeatRef.current) { nearbySeatRef.current = null; setNearbySeat(null); }
      return;
    }

    // 1) Ítems recogibles cercanos (<= 2.0 m)
    let best: { id: string; label: string; isBackpack: boolean; distance: number } | null = null;
    for (const item of worldItems) {
      if (projectiles.some((p) => p.worldItemId === item.id)) continue;
      const dx = item.x - me.x;
      const dy = item.y - (me.y + LOOT_MIN_Y);
      const dz = item.z - me.z;
      const d = Math.hypot(dx, dz);
      if (Math.abs(dy) <= 1.65 && d <= PICKUP_MAX_DISTANCE && (!best || d < best.distance)) {
        best = {
          id: item.id,
          label: getLabel(item.itemKey, item.isBackpack),
          isBackpack: item.isBackpack || item.itemKey === "BACKPACK",
          distance: d,
        };
      }
    }

    const prev = nearbyRef.current?.id ?? null;
    const next = best?.id ?? null;
    if (prev !== next || (best && Math.abs((state.nearbyPickup?.distance ?? 0) - best.distance) > 0.05)) {
      nearbyRef.current = best ? { id: best.id, isBackpack: best.isBackpack, distance: best.distance } : null;
      setNearbyPickup(best ? { worldItemId: best.id, label: best.label, isBackpack: best.isBackpack, distance: best.distance } : null);
    }

    // 2) Asientos interactuables libres del campus (`SEAT_POINTS`, <= 2.2 m en el mismo piso)
    if (me.seatedSeatId) {
      if (nearbySeatRef.current) {
        nearbySeatRef.current = null;
        setNearbySeat(null);
      }
      return;
    }

    const occupiedSeats = occupiedSeatsRef.current;
    occupiedSeats.clear();
    let occSig = "";
    for (const p of state.players) {
      if (p.seatedSeatId) {
        occupiedSeats.add(p.seatedSeatId);
        occSig += p.seatedSeatId + ",";
      }
    }
    const now = performance.now();
    const last = lastSeatScanRef.current;
    const movedEnough =
      !Number.isFinite(last.x) ||
      Math.hypot(me.x - last.x, me.z - last.z) > 0.08 ||
      Math.abs(me.y - last.y) > 0.08;
    if (!movedEnough && occSig === last.occSig && now - last.at < 250) {
      return;
    }
    last.x = me.x;
    last.y = me.y;
    last.z = me.z;
    last.occSig = occSig;
    last.at = now;

    const nearestSeat = findNearestSeatPoint(me.x, me.y, me.z, occupiedSeats, SEAT_INTERACT_MAX_DISTANCE_M);
    const prevSeatId = nearbySeatRef.current?.seatId ?? null;
    const nextSeatId = nearestSeat?.seat.id ?? null;
    if (
      prevSeatId !== nextSeatId ||
      (nearestSeat && Math.abs((state.nearbySeat?.distance ?? 0) - nearestSeat.distance) > 0.08)
    ) {
      const nextSeatObj = nearestSeat
        ? { seatId: nearestSeat.seat.id, zone: nearestSeat.seat.zone, distance: nearestSeat.distance }
        : null;
      nearbySeatRef.current = nextSeatObj;
      setNearbySeat(nextSeatObj);
    }
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!canInteract || e.repeat || e.ctrlKey || e.altKey || e.metaKey || useGameStore.getState().modalOpen) return;
      const st = useGameStore.getState();
      const me = st.players.find((p) => p.sessionId === st.sessionId);
      if (!me || !me.isAlive) return;
      const near = nearbyRef.current;
      const seat = nearbySeatRef.current;

      if (e.code === "KeyE") {
        // Si ya está sentado, [E] siempre levanta del asiento.
        if (me.seatedSeatId) {
          purgeRoomClient.sendSeatToggle();
          return;
        }
        // Priorizar recoger ítem si está más cerca (no interferir con loot).
        if (near && (!seat || near.distance <= seat.distance + 0.15)) {
          purgeRoomClient.sendPickupItem(near.id, false);
          return;
        }
        if (seat) {
          purgeRoomClient.sendSeatToggle(seat.seatId);
        }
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
