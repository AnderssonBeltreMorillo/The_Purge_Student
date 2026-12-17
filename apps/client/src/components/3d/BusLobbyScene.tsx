import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { Group } from "three";
import { BUS_SEATS, type BusSeatDefinition } from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { CharacterAvatar } from "./CharacterAvatar";
import type { PlayerSnapshot } from "../../network/ColyseusClient";

function BusSeatMesh({ seat, player, isMine }: { seat: BusSeatDefinition; player: PlayerSnapshot | null; isMine: boolean }): React.JSX.Element {
  const fabric = getProceduralTexture("fabricSeat", { repeatX: 1, repeatY: 1 });
  const accent = isMine ? "#22c55e" : player ? "#3b82f6" : "#64748b";
  return (
    <group position={[seat.position.x, 0, seat.position.z]} name={seat.id}>
      {/* Base / legs */}
      <mesh position={[0, 0.12, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.52, 0.08, 0.52]} />
        <meshStandardMaterial color="#4b5563" roughness={0.5} metalness={0.5} />
      </mesh>
      {/* Cushion */}
      <mesh position={[0, 0.3, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.56, 0.16, 0.56]} />
        <meshStandardMaterial map={fabric} color={accent} roughness={0.85} metalness={0.05} />
      </mesh>
      {/* Backrest */}
      <mesh position={[0, 0.72, 0.23]} castShadow receiveShadow>
        <boxGeometry args={[0.54, 0.72, 0.12]} />
        <meshStandardMaterial map={fabric} color={accent} roughness={0.85} metalness={0.05} />
      </mesh>
      {/* Headrest */}
      <mesh position={[0, 1.05, 0.23]} castShadow>
        <boxGeometry args={[0.36, 0.18, 0.12]} />
        <meshStandardMaterial color={isMine ? "#86efac" : player ? "#93c5fd" : "#94a3b8"} roughness={0.7} />
      </mesh>
      {/* Side supports */}
      <mesh position={[-0.28, 0.5, 0.08]} castShadow>
        <boxGeometry args={[0.05, 0.45, 0.34]} />
        <meshStandardMaterial color="#475569" roughness={0.55} metalness={0.35} />
      </mesh>
      <mesh position={[0.28, 0.5, 0.08]} castShadow>
        <boxGeometry args={[0.05, 0.45, 0.34]} />
        <meshStandardMaterial color="#475569" roughness={0.55} metalness={0.35} />
      </mesh>

      {player && (
        <group position={[0, 0.38, 0]} rotation={[0, seat.yaw, 0]}>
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

function RoadLines(): React.JSX.Element {
  const group1 = useRef<Group>(null);
  const group2 = useRef<Group>(null);
  const speed = 8;
  const loopLength = 40;

  useFrame((_state, delta) => {
    for (const g of [group1.current, group2.current]) {
      if (!g) continue;
      g.position.z += speed * delta;
      if (g.position.z > loopLength / 2) g.position.z -= loopLength;
    }
  });

  const stripeZs = useMemo(() => Array.from({ length: 12 }, (_, i) => -20 + i * 3.5), []);
  const poleZs = useMemo(() => Array.from({ length: 8 }, (_, i) => -18 + i * 5), []);

  const Segment = ({ innerRef, zOffset }: { innerRef: React.RefObject<Group | null>; zOffset: number }): React.JSX.Element => (
    <group ref={innerRef} position={[0, 0, zOffset]}>
      {/* Yellow dashed center line */}
      {stripeZs.map((z) => (
        <mesh key={`c-${z}`} position={[0, 0.03, z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[0.28, 1.6]} />
          <meshStandardMaterial color="#f2c94c" emissive="#f2c94c" emissiveIntensity={0.12} />
        </mesh>
      ))}
      {/* White edge lines */}
      {[-3.2, 3.2].map((x) => (
        <mesh key={`e-${x}`} position={[x, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[0.14, 40]} />
          <meshStandardMaterial color="#eef2f7" />
        </mesh>
      ))}

      {/* Sidewalks */}
      {[-5.1, 5.1].map((x) => (
        <mesh key={`sw-${x}`} position={[x, 0.12, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.2, 0.24, 40]} />
          <meshStandardMaterial color="#b8bec7" roughness={0.9} metalness={0.02} />
        </mesh>
      ))}
      {/* Curbs */}
      {[-4.05, 4.05].map((x) => (
        <mesh key={`cb-${x}`} position={[x, 0.08, 0]} receiveShadow>
          <boxGeometry args={[0.16, 0.2, 40]} />
          <meshStandardMaterial color="#9aa3ad" roughness={0.85} />
        </mesh>
      ))}

      {/* Light poles + stylized trees */}
      {poleZs.map((z, i) => {
        const side = i % 2 === 0 ? -1 : 1;
        const px = side * 6.1;
        return (
          <group key={`p-${z}`} position={[px, 0, z]}>
            <mesh position={[0, 2.2, 0]} castShadow>
              <cylinderGeometry args={[0.07, 0.09, 4.4, 8]} />
              <meshStandardMaterial color="#6b7280" roughness={0.45} metalness={0.7} />
            </mesh>
            <mesh position={[side * -0.4, 4.2, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
              <cylinderGeometry args={[0.04, 0.04, 0.8, 8]} />
              <meshStandardMaterial color="#6b7280" roughness={0.45} metalness={0.7} />
            </mesh>
            <mesh position={[side * -0.75, 4.1, 0]}>
              <boxGeometry args={[0.35, 0.12, 0.2]} />
              <meshStandardMaterial color="#fff6cc" emissive="#ffe9a3" emissiveIntensity={0.8} />
            </mesh>
          </group>
        );
      })}

      {/* Stylized trees outside sidewalk */}
      {poleZs.map((z, i) => {
        const side = i % 2 === 0 ? 1 : -1;
        const x = side * 7.6;
        const s = 0.85 + (i % 3) * 0.1;
        return (
          <group key={`t-${z}`} position={[x, 0, z + 1.2]} scale={s}>
            <mesh position={[0, 0.8, 0]} castShadow>
              <cylinderGeometry args={[0.12, 0.18, 1.6, 7]} />
              <meshStandardMaterial color="#6b4428" roughness={0.95} />
            </mesh>
            <mesh position={[0, 1.9, 0]} castShadow>
              <icosahedronGeometry args={[0.85, 0]} />
              <meshStandardMaterial color="#2f7a3a" roughness={1} flatShading />
            </mesh>
            <mesh position={[0.35, 2.2, 0.15]} castShadow>
              <icosahedronGeometry args={[0.55, 0]} />
              <meshStandardMaterial color="#419a4d" roughness={1} flatShading />
            </mesh>
          </group>
        );
      })}
    </group>
  );

  return (
    <group>
      <Segment innerRef={group1} zOffset={0} />
      <Segment innerRef={group2} zOffset={-40} />
    </group>
  );
}

function ItlaBus(): React.JSX.Element {
  const busMetal = getProceduralTexture("busMetal", { repeatX: 2, repeatY: 1 });
  const floorTex = getProceduralTexture("tileFloor", { repeatX: 2, repeatY: 6 });

  return (
    <group name="ITLA_BUS">
      {/* Side body panels (not a solid box, so interior remains visible) */}
      {([-1.56, 1.56] as const).map((x) => (
        <group key={`side-${x}`}>
          {/* lower blue/white body */}
          <mesh position={[x, 0.68, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.14, 0.9, 7.8]} />
            <meshStandardMaterial map={busMetal} color="#2e6fb5" roughness={0.35} metalness={0.25} />
          </mesh>
          <mesh position={[x, 0.4, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.16, 0.35, 7.84]} />
            <meshStandardMaterial color="#eef3f8" roughness={0.4} metalness={0.15} />
          </mesh>
          <mesh position={[x, 0.95, 0]} castShadow>
            <boxGeometry args={[0.17, 0.1, 7.86]} />
            <meshStandardMaterial color="#174b86" roughness={0.35} metalness={0.25} />
          </mesh>
          {/* upper panel above windows */}
          <mesh position={[x, 2.18, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.14, 0.5, 7.8]} />
            <meshStandardMaterial map={busMetal} color="#2e6fb5" roughness={0.35} metalness={0.25} />
          </mesh>
        </group>
      ))}

      {/* Roof */}
      <mesh position={[0, 2.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[3.1, 0.2, 7.7]} />
        <meshStandardMaterial color="#e6edf5" roughness={0.45} metalness={0.2} />
      </mesh>
      <mesh position={[0, 2.68, 0]} castShadow>
        <boxGeometry args={[2.5, 0.12, 6.6]} />
        <meshStandardMaterial color="#d7e2ee" roughness={0.5} metalness={0.2} />
      </mesh>

      {/* Front face */}
      <mesh position={[0, 1.35, -3.9]} castShadow receiveShadow>
        <boxGeometry args={[3.15, 2.2, 0.18]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.35} metalness={0.2} />
      </mesh>
      {/* Windshield frame + glass */}
      <mesh position={[0, 1.75, -3.98]}>
        <boxGeometry args={[2.62, 1.18, 0.04]} />
        <meshStandardMaterial color="#173f66" roughness={0.4} metalness={0.25} />
      </mesh>
      <mesh position={[0, 1.75, -4.01]}>
        <boxGeometry args={[2.45, 1.0, 0.05]} />
        <meshStandardMaterial color="#8fc5ff" transparent opacity={0.35} roughness={0.08} metalness={0.1} />
      </mesh>

      {/* Rear panel (camera side) - open/glass so lobby camera sees inside */}
      <mesh position={[0, 0.52, 3.9]} castShadow receiveShadow>
        <boxGeometry args={[3.15, 0.5, 0.18]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.35} metalness={0.2} />
      </mesh>
      <mesh position={[0, 2.28, 3.9]} castShadow>
        <boxGeometry args={[3.15, 0.38, 0.18]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.35} metalness={0.2} />
      </mesh>
      <mesh position={[-1.37, 1.42, 3.9]} castShadow>
        <boxGeometry args={[0.42, 1.35, 0.18]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.35} metalness={0.2} />
      </mesh>
      <mesh position={[1.37, 1.42, 3.9]} castShadow>
        <boxGeometry args={[0.42, 1.35, 0.18]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.35} metalness={0.2} />
      </mesh>
      <mesh position={[0, 1.45, 3.95]}>
        <boxGeometry args={[2.25, 1.2, 0.04]} />
        <meshStandardMaterial color="#8fc5ff" transparent opacity={0.18} roughness={0.08} metalness={0.1} />
      </mesh>

      {/* Side pillars */}
      {[-2.8, -1.6, -0.4, 0.8, 2.0, 3.1].map((z) => (
        <group key={`pillar-${z}`}>
          <mesh position={[-1.56, 1.52, z]} castShadow>
            <boxGeometry args={[0.12, 1.0, 0.18]} />
            <meshStandardMaterial color="#dbe5f0" roughness={0.45} metalness={0.2} />
          </mesh>
          <mesh position={[1.56, 1.52, z]} castShadow>
            <boxGeometry args={[0.12, 1.0, 0.18]} />
            <meshStandardMaterial color="#dbe5f0" roughness={0.45} metalness={0.2} />
          </mesh>
        </group>
      ))}

      {/* Side windows (tinted) */}
      {[-2.2, -1.0, 0.2, 1.4, 2.6].map((z) => (
        <group key={`win-${z}`}>
          <mesh position={[-1.62, 1.55, z]}>
            <boxGeometry args={[0.03, 0.9, 0.95]} />
            <meshStandardMaterial color="#8fc5ff" transparent opacity={0.28} roughness={0.08} metalness={0.1} />
          </mesh>
          <mesh position={[1.62, 1.55, z]}>
            <boxGeometry args={[0.03, 0.9, 0.95]} />
            <meshStandardMaterial color="#8fc5ff" transparent opacity={0.28} roughness={0.08} metalness={0.1} />
          </mesh>
        </group>
      ))}

      {/* Headlights / taillights */}
      <mesh position={[-1.05, 0.82, -4.0]}>
        <boxGeometry args={[0.55, 0.28, 0.06]} />
        <meshStandardMaterial color="#fff5c7" emissive="#ffe48a" emissiveIntensity={1.2} />
      </mesh>
      <mesh position={[1.05, 0.82, -4.0]}>
        <boxGeometry args={[0.55, 0.28, 0.06]} />
        <meshStandardMaterial color="#fff5c7" emissive="#ffe48a" emissiveIntensity={1.2} />
      </mesh>
      <mesh position={[-1.05, 0.9, 4.0]}>
        <boxGeometry args={[0.5, 0.22, 0.06]} />
        <meshStandardMaterial color="#ff6b6b" emissive="#ff3b3b" emissiveIntensity={0.9} />
      </mesh>
      <mesh position={[1.05, 0.9, 4.0]}>
        <boxGeometry args={[0.5, 0.22, 0.06]} />
        <meshStandardMaterial color="#ff6b6b" emissive="#ff3b3b" emissiveIntensity={0.9} />
      </mesh>

      {/* Wheels */}
      {([
        [-1.55, 0.28, -2.5], [1.55, 0.28, -2.5],
        [-1.55, 0.28, 2.5], [1.55, 0.28, 2.5],
      ] as const).map(([x, y, z], i) => (
        <group key={`wheel-${i}`} position={[x, y, z]} rotation={[0, 0, Math.PI / 2]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.42, 0.42, 0.34, 16]} />
            <meshStandardMaterial color="#1f2937" roughness={0.9} metalness={0.15} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[0.2, 0.2, 0.36, 12]} />
            <meshStandardMaterial color="#9ca3af" roughness={0.35} metalness={0.8} />
          </mesh>
        </group>
      ))}

      {/* Interior floor */}
      <mesh position={[0, 0.27, 0.1]} receiveShadow>
        <boxGeometry args={[2.9, 0.08, 7.2]} />
        <meshStandardMaterial map={floorTex} color="#9aa3ad" roughness={0.85} metalness={0.05} />
      </mesh>
      <mesh position={[0, 0.32, 0.1]} receiveShadow>
        <boxGeometry args={[0.75, 0.02, 6.8]} />
        <meshStandardMaterial color="#4b5563" roughness={0.9} />
      </mesh>

      {/* Driver dashboard / wheel */}
      <mesh position={[0, 0.85, -2.9]} castShadow receiveShadow>
        <boxGeometry args={[2.2, 0.8, 0.8]} />
        <meshStandardMaterial color="#2b3442" roughness={0.7} metalness={0.1} />
      </mesh>
      <mesh position={[0.45, 1.15, -2.55]} rotation={[Math.PI / 4, 0, 0]} castShadow>
        <torusGeometry args={[0.22, 0.035, 10, 24]} />
        <meshStandardMaterial color="#1f2937" roughness={0.6} metalness={0.2} />
      </mesh>
      <mesh position={[0, 1.05, -3.45]} castShadow>
        <boxGeometry args={[1.4, 0.18, 0.25]} />
        <meshStandardMaterial color="#111827" roughness={0.5} metalness={0.2} />
      </mesh>

      {/* Interior warm lights */}
      <pointLight position={[0, 2.2, -1.5]} intensity={0.9} distance={8} color="#ffe7b0" />
      <pointLight position={[0, 2.2, 1.8]} intensity={0.8} distance={8} color="#ffe7b0" />
      <pointLight position={[0, 2.1, -3.2]} intensity={0.35} distance={4} color="#fff1d6" />
    </group>
  );
}

function BusCamera(): null {
  const { camera } = useThree();
  useEffect(() => {
    camera.position.set(0.2, 2.2, 7.8);
    camera.lookAt(0, 0.9, 0);
  }, [camera]);
  return null;
}

function LookingForRivalIndicator({ show }: { show: boolean }): React.JSX.Element | null {
  const ref = useRef<Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    ref.current.position.y = 3.2 + Math.sin(state.clock.elapsedTime * 2.5) * 0.08;
    ref.current.rotation.y += 0.01;
  });
  if (!show) return null;
  return (
    <group ref={ref} position={[0, 3.2, -1]}>
      <mesh>
        <ringGeometry args={[0.25, 0.35, 32]} />
        <meshBasicMaterial color="#fbbf24" transparent opacity={0.9} />
      </mesh>
      <mesh position={[0, -0.55, 0]}>
        <planeGeometry args={[2.4, 0.4]} />
        <meshBasicMaterial color="#000" transparent opacity={0.0} />
      </mesh>
    </group>
  );
}

export function BusLobbyScene(): React.JSX.Element {
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const phase = useGameStore((s) => s.phase);
  const asphalt = getProceduralTexture("asphalt", { repeatX: 2, repeatY: 14 });
  const grass = getProceduralTexture("grass", { repeatX: 8, repeatY: 18 });

  const seatToPlayer = new Map<string, PlayerSnapshot>();
  for (const p of players) {
    if (p.seatId) seatToPlayer.set(p.seatId, p);
  }

  const showIndicator = phase === "LOBBY_BUS" && players.length < 2;

  return (
    <group name="BUS_LOBBY_SCENE">
      <BusCamera />

      {/* Moving road + surroundings */}
      <RoadLines />

      {/* Road base */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[8, 80]} />
        <meshStandardMaterial map={asphalt} color="#7b828b" roughness={0.96} metalness={0.03} />
      </mesh>

      {/* Grass shoulders far */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-13, -0.03, 0]} receiveShadow>
        <planeGeometry args={[12, 90]} />
        <meshStandardMaterial map={grass} color="#8eb56f" roughness={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[13, -0.03, 0]} receiveShadow>
        <planeGeometry args={[12, 90]} />
        <meshStandardMaterial map={grass} color="#8eb56f" roughness={1} />
      </mesh>

      <ItlaBus />

      {/* Seats (keep BUS_SEATS positions/IDs intact) */}
      {BUS_SEATS.map((seat) => {
        const player = seatToPlayer.get(seat.id) ?? null;
        const isMine = player?.sessionId === sessionId;
        return <BusSeatMesh key={seat.id} seat={seat} player={player} isMine={isMine} />;
      })}

      <LookingForRivalIndicator show={showIndicator} />
    </group>
  );
}
