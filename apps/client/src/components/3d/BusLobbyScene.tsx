import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { Group } from "three";
import { BUS_SEATS, type BusSeatDefinition } from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { CharacterAvatar } from "./CharacterAvatar";
import type { PlayerSnapshot } from "../../network/ColyseusClient";

function BusSeatMesh({ seat, player, isMine }: { seat: BusSeatDefinition; player: PlayerSnapshot | null; isMine: boolean }): React.JSX.Element {
  const color = isMine ? "#22c55e" : player ? "#3b82f6" : "#475569";
  return (
    <group position={[seat.position.x, 0, seat.position.z]} name={seat.id}>
      <mesh position={[0, 0.25, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.55, 0.1, 0.55]} />
        <meshStandardMaterial color={color} />
      </mesh>
      <mesh position={[0, 0.65, 0.23]} castShadow>
        <boxGeometry args={[0.55, 0.7, 0.1]} />
        <meshStandardMaterial color={color} />
      </mesh>
      {player && (
        <group position={[0, 0.3, 0]} rotation={[0, seat.yaw, 0]}>
          <CharacterAvatar
            name={player.displayName}
            isLocal={isMine}
            outfitId={player.outfitId}
            bodyType={player.bodyType}
            hairstyleId={player.hairstyleId}
            skinColor={player.skinColor}
            beardId={player.beardId}
            hasBackpack={player.hasBackpack}
            handItemId={player.handItemId}
            pose="seated"
          />
        </group>
      )}
    </group>
  );
}

function Road({ moving }: { moving: boolean }): React.JSX.Element {
  const group = useRef<Group>(null);
  const stripes = useMemo(() => Array.from({ length: 14 }, (_, i) => i), []);

  useFrame((_state, delta) => {
    if (!group.current || !moving) return;
    group.current.position.z += delta * 8;
    if (group.current.position.z > 4) {
      group.current.position.z = 0;
    }
  });

  return (
    <group>
      {/* Asfalto */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.2, 0]} receiveShadow>
        <planeGeometry args={[18, 80]} />
        <meshStandardMaterial color="#2b2f36" />
      </mesh>
      {/* Aceras */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-7.5, -1.18, 0]} receiveShadow>
        <planeGeometry args={[3, 80]} />
        <meshStandardMaterial color="#6b7280" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[7.5, -1.18, 0]} receiveShadow>
        <planeGeometry args={[3, 80]} />
        <meshStandardMaterial color="#6b7280" />
      </mesh>
      {/* Líneas y postes en movimiento */}
      <group ref={group}>
        {stripes.map((i) => (
          <group key={i} position={[0, 0, -40 + i * 6]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.17, 0]}>
              <planeGeometry args={[0.35, 2.2]} />
              <meshStandardMaterial color="#facc15" />
            </mesh>
            {/* Postes/árboles laterales */}
            <mesh position={[-6.2, 0.2, 0]} castShadow>
              <cylinderGeometry args={[0.12, 0.14, 2.8, 8]} />
              <meshStandardMaterial color="#64748b" />
            </mesh>
            <mesh position={[-6.2, 1.7, 0]} castShadow>
              <sphereGeometry args={[0.9, 8, 8]} />
              <meshStandardMaterial color="#2f855a" />
            </mesh>
            <mesh position={[6.2, 0.2, 1.5]} castShadow>
              <cylinderGeometry args={[0.12, 0.14, 2.8, 8]} />
              <meshStandardMaterial color="#64748b" />
            </mesh>
            <mesh position={[6.2, 1.7, 1.5]} castShadow>
              <sphereGeometry args={[0.9, 8, 8]} />
              <meshStandardMaterial color="#2f855a" />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

function BusShell({ vibrating }: { vibrating: boolean }): React.JSX.Element {
  const ref = useRef<Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    if (vibrating) {
      ref.current.position.y = Math.sin(state.clock.elapsedTime * 28) * 0.01;
      ref.current.rotation.z = Math.sin(state.clock.elapsedTime * 18) * 0.002;
    } else {
      ref.current.position.y = Math.sin(state.clock.elapsedTime * 6) * 0.003;
      ref.current.rotation.z = 0;
    }
  });

  return (
    <group ref={ref} name="BUS_ITLA">
      {/* Piso del bus */}
      <mesh position={[0, 0, 0]} receiveShadow>
        <boxGeometry args={[4.2, 0.2, 8.6]} />
        <meshStandardMaterial color="#1f2937" />
      </mesh>
      {/* Techo */}
      <mesh position={[0, 2.7, 0]}>
        <boxGeometry args={[4.2, 0.15, 8.6]} />
        <meshStandardMaterial color="#d1d5db" />
      </mesh>
      {/* Paredes laterales */}
      <mesh position={[-2.05, 1.3, 0]}>
        <boxGeometry args={[0.1, 2.6, 8.6]} />
        <meshStandardMaterial color="#e5e7eb" transparent opacity={0.35} />
      </mesh>
      <mesh position={[2.05, 1.3, 0]}>
        <boxGeometry args={[0.1, 2.6, 8.6]} />
        <meshStandardMaterial color="#e5e7eb" transparent opacity={0.35} />
      </mesh>
      {/* Frente */}
      <mesh position={[0, 1.3, -4.25]}>
        <boxGeometry args={[4.2, 2.6, 0.1]} />
        <meshStandardMaterial color="#93c5fd" transparent opacity={0.25} />
      </mesh>
      {/* Atrás */}
      <mesh position={[0, 1.3, 4.25]}>
        <boxGeometry args={[4.2, 2.6, 0.1]} />
        <meshStandardMaterial color="#e5e7eb" transparent opacity={0.35} />
      </mesh>
      {/* Pasillo (marcador visual) */}
      <mesh position={[0, 0.11, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.9, 7.8]} />
        <meshStandardMaterial color="#374151" />
      </mesh>
      {/* Cabina */}
      <mesh position={[0, 0.7, -3.3]} castShadow>
        <boxGeometry args={[2.4, 0.9, 1.2]} />
        <meshStandardMaterial color="#111827" />
      </mesh>
      <mesh position={[0.7, 1.1, -3.1]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.25, 0.25, 0.08, 16]} />
        <meshStandardMaterial color="#0f172a" />
      </mesh>
      {/* Letrero ITLA */}
      <mesh position={[0, 2.2, -4.2]}>
        <boxGeometry args={[2.2, 0.35, 0.05]} />
        <meshStandardMaterial color="#1d4ed8" />
      </mesh>
    </group>
  );
}

export function BusLobbyScene(): React.JSX.Element {
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const phase = useGameStore((s) => s.phase);
  const moving = phase === "BUS_TRANSIT";
  const { camera } = useThree();

  useEffect(() => {
    camera.position.set(0.3, 2.4, 7.5);
    camera.lookAt(0, 0.8, 0);
  }, [camera]);

  const seatOwner = useMemo(() => {
    const map = new Map<string, PlayerSnapshot>();
    for (const p of players) {
      if (p.seatId) map.set(p.seatId, p);
    }
    return map;
  }, [players]);

  return (
    <group>
      <ambientLight intensity={0.85} />
      <hemisphereLight args={["#cfe8ff", "#3f3f46", 0.6]} />
      <directionalLight position={[6, 10, 4]} intensity={1.2} castShadow />

      <Road moving={moving} />
      <BusShell vibrating={moving} />

      {BUS_SEATS.map((seat) => {
        const occupant = seatOwner.get(seat.id) ?? null;
        return (
          <BusSeatMesh
            key={seat.id}
            seat={seat}
            player={occupant}
            isMine={occupant?.sessionId === sessionId}
          />
        );
      })}
    </group>
  );
}
