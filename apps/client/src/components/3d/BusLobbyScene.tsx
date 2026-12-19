import { useFrame, useThree } from "@react-three/fiber";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { Group, MathUtils, PerspectiveCamera, TorusGeometry } from "three";
import { BUS_AISLE_WIDTH, BUS_INTERIOR_BOUNDS, BUS_SEATS, BUS_TRANSIT_DURATION_MS } from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { MixamoAvatar } from "./MixamoAvatar";
import { bake, PaintedMesh, Sign, useOwnedGeometry, type ModelBuilder } from "./LowPoly";
import { island, palm, streetlight } from "./StreetProps";

const sides = [-1, 1];
const blue = "#0951a7";
const navy = "#102b51";
const white = "#f6faff";
const amber = "#ffa929";
const trim = "#6cc6ee";
const halfWidth = BUS_INTERIOR_BOUNDS.max.x;
const nose = BUS_INTERIOR_BOUNDS.min.z;
const tail = BUS_INTERIOR_BOUNDS.max.z;
const length = tail - nose;
const floor = 0.34;

function seat(m: ModelBuilder, color: string) {
  m.box("#283754", [0, -0.051, 0], [0.417, 0.316, 0.316]);
  m.box(navy, [0, 0.092, 0], [0.586, 0.124, 0.557]);
  m.box(color, [0, 0.164, -0.02], [0.554, 0.093, 0.524]);
  m.box(navy, [0, 0.592, 0.226], [0.572, 0.877, 0.14], [0.081, 0, 0]);
  m.box(color, [0, 0.609, 0.142], [0.495, 0.762, 0.094], [0.081, 0, 0]);
  m.box(trim, [0, 0.765, 0.096], [0.478, 0.034, 0.018]);
  m.box("#d4e7f2", [0, 0.976, 0.166], [0.424, 0.156, 0.154], [0.081, 0, 0]);
  m.box(navy, [0, 0.98, 0.087], [0.187, 0.037, 0.01]);
}

const upholstery = {
  empty: bake((m) => seat(m, "#2a669f")),
  occupied: bake((m) => seat(m, "#3378be")),
  local: bake((m) => seat(m, "#16bba8")),
};

function drawBus(m: ModelBuilder) {
  m.box(navy, [0, floor - 0.073, 0], [halfWidth * 2, 0.146, length]);
  m.box("#415977", [0, floor + 0.004, 0], [BUS_AISLE_WIDTH, 0.008, length]);
  m.box(white, [0, 2.638, 0], [halfWidth * 2, 0.126, length]);
  m.box("#bccee2", [0, 2.767, 0], [3.08, 0.158, length - 0.84]);
  m.box("#d6e2ee", [0, 1.421, tail], [halfWidth * 2, 2.214, 0.14]);
  m.box(blue, [0, 1.26, tail + 0.071], [halfWidth * 2, 2.069, 0.05]);
  m.box(navy, [0, 1.55, tail + 0.107], [3.51, 1.042, 0.04]);
  m.box(navy, [0, 1.27, tail - 0.086], [0.982, 1.817, 0.052]);
  m.box("#294e7c", [0, 1.64, tail - 0.12], [0.81, 0.81, 0.03]);
  for (const s of sides) {
    const x = (halfWidth - 0.055) * s;
    m.box(amber, [s * BUS_AISLE_WIDTH / 2, floor + 0.011, 0], [0.038, 0.011, length]);
    m.box(blue, [x, 0.718, 0], [0.158, 0.956, length]);
    m.box(white, [x, 0.864, 0], [0.164, 0.384, length]);
    m.box(trim, [x, 0.612, 0], [0.17, 0.062, length]);
    m.box(navy, [x, 1.16, 0], [0.183, 0.08, length]);
    m.box(blue, [x, 2.373, 0], [0.159, 0.405, length]);
    m.box(white, [x - s * 0.18, 2.376, 0], [0.387, 0.206, length]);
    m.box(navy, [x - s * 0.37, 2.384, 0], [0.047, 0.222, length]);
    m.box(amber, [s * 0.627, 2.304, 0], [0.04, 0.04, length - 0.57]);
    m.box("#fffbd6", [s * 0.888, 2.544, 0], [0.12, 0.073, length - 0.63]);
    for (let i = 0; i <= 7; i++) {
      const z = nose + i * length / 7;
      m.box(navy, [x, 1.705, z], [0.132, 1.094, 0.126]);
      m.box(white, [x - s * 0.075, 1.694, z], [0.035, 1.088, 0.072]);
      if (i > 0 && i < 7) {
        m.box("#6c84a5", [s * 0.627, 2.44, z], [0.039, 0.274, 0.042]);
        m.box(navy, [s * 0.627, 2.196, z - 0.19], [0.037, 0.184, 0.038]);
        m.shape(new TorusGeometry(0.083, 0.017, 4, 8), amber, [s * 0.627, 2.061, z - 0.19], [1, 1, 1]);
      }
    }
    m.box("#e44341", [s * 1.669, 0.709, tail + 0.109], [0.34, 0.249, 0.04]);
    for (const z of [-2.81, 2.81]) {
      m.tube("#161f31", [x, 0.44, z], 0.44, 0.44, 0.328, [0, 0, Math.PI / 2], 16);
      m.tube("#afc7db", [x, 0.44, z], 0.253, 0.253, 0.359, [0, 0, Math.PI / 2], 12);
      m.tube(navy, [x, 0.44, z], 0.132, 0.132, 0.37, [0, 0, Math.PI / 2]);
    }
  }
}

function drawFront(m: ModelBuilder) {
  m.box(blue, [0, 0.712, nose], [3.936, 0.935, 0.25]);
  m.box(navy, [0, 0.335, nose - 0.142], [3.936, 0.199, 0.076]);
  m.box(white, [0, 0.936, nose - 0.126], [3.923, 0.259, 0.063]);
  m.box(navy, [0, 2.354, nose], [3.946, 0.453, 0.202]);
  m.box(navy, [0, 1.631, nose], [0.05, 1.114, 0.121]);
  for (const s of sides) {
    m.box("#fff2b4", [s * 1.421, 0.727, nose - 0.152], [0.65, 0.213, 0.073]);
    m.box(amber, [s * 1.756, 0.723, nose - 0.164], [0.083, 0.22, 0.061]);
    m.box(navy, [s * 2.073, 2.107, nose], [0.441, 0.069, 0.079]);
    m.box(navy, [s * 2.236, 1.932, nose], [0.17, 0.438, 0.178]);
    m.box("#a0c6db", [s * 2.236, 1.932, nose + 0.09], [0.14, 0.346, 0.025]);
  }
  for (let i = 0; i < 3; i++) m.box(navy, [0, 0.529 + i * 0.093, nose - 0.137], [1.826, 0.047, 0.042]);
  m.box("#2d3e51", [-0.64, 0.984, nose + 0.309], [2.42, 0.477, 0.616]);
  m.shape(new TorusGeometry(0.236, 0.03, 5, 16), navy, [-1.08, 1.241, nose + 0.717], [1, 1, 1], [-0.754, 0, 0]);
}

const Chassis = memo(function Chassis({ transit }: { transit: boolean }) {
  const body = useOwnedGeometry(useMemo(() => bake(drawBus), []));
  const front = useOwnedGeometry(useMemo(() => bake(drawFront), []));
  return (
    <group name="ITLA_BUS">
      <PaintedMesh geometry={body} />
      <Sign text="ITLA   /   CAMPUS" position={[0, 2.212, tail - 0.16]} yaw={Math.PI} width={2.94} height={0.484} color={navy} ink="#8ef4ff" />
      <Sign text="ITLA" position={[0, 1.554, tail + 0.137]} width={1.68} height={0.75} color={navy} />
      {sides.map((s) => (
        <group key={s}>
          <Sign text="ITLA    •    TRANSPORTE ESTUDIANTIL" position={[s * (halfWidth + 0.036), 0.867, 0]} yaw={s * Math.PI / 2} width={4.07} height={0.36} color={white} ink={blue} />
          <mesh position={[s * (halfWidth - 0.06), 1.679, 0]}>
            <boxGeometry args={[0.017, 1.001, length]} />
            <meshBasicMaterial color="#64b8e7" transparent opacity={0.15} depthWrite={false} />
          </mesh>
        </group>
      ))}
      {transit && (
        <>
          <PaintedMesh geometry={front} />
          <Sign text="ITLA    •    LA CALETA" position={[0, 2.36, nose - 0.11]} yaw={Math.PI} width={2.92} height={0.398} color={navy} ink="#ffe9a0" />
          <mesh position={[0, 1.639, nose]}>
            <boxGeometry args={[3.822, 1.03, 0.027]} />
            <meshBasicMaterial color="#5ca8d6" transparent opacity={0.37} depthWrite={false} />
          </mesh>
        </>
      )}
    </group>
  );
});

const travel = 60;
const arrival = -travel - 13;
const Boulevard = memo(function Boulevard() {
  const route = useOwnedGeometry(useMemo(() => bake((m) => {
    for (const s of sides) {
      m.box("#d6dbe0", [s * 6.47, 0.046, -30], [2.99, 0.091, 154]);
      m.box(white, [s * 4.619, 0.009, -30], [0.087, 0.018, 154]);
      for (let i = 0; i < 14; i++) {
        const z = 27 - i * 8;
        palm(m, s * 9.305, z, 3.92 + (i % 4) * 0.48);
        if (i % 2) streetlight(m, s * 7.62, z + 3, s);
        m.box(i % 2 ? "#bed2df" : "#f3e4c7", [s * 20, 2.878, z], [8.414, 5.756, 7.615]);
        m.box(blue, [s * 20, 5.816, z], [8.65, 0.41, 7.809]);
        m.box("#5c91ad", [s * 15.777, 3.829, z], [0.15, 1.404, 6.735]);
      }
    }
    for (let i = 0; i < 24; i++) m.box(amber, [-2.75, 0.016, 25 - i * 4], [0.14, 0.01, 2.14]);
    m.at([0, 0, arrival], 0, () => {
      m.tube("#526477", [0, -0.047, 0], 10, 10, 0.122, undefined, 32);
      island(m, 4.72);
      m.box(blue, [0, 1.763, 2.25], [5.59, 1.943, 0.45]);
    });
  }), []));
  return (
    <>
      <mesh position={[0, 0, -30]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[10, 154]} />
        <meshStandardMaterial map={getProceduralTexture("asphalt", { repeatX: 1, repeatY: 15 })} />
      </mesh>
      <mesh position={[0, -0.028, -30]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[230, 265]} />
        <meshStandardMaterial color="#8abf67" />
      </mesh>
      <PaintedMesh geometry={route} />
      <Sign text="ITLA" position={[0, 1.772, arrival + 2.49]} width={5.39} height={1.892} color={blue} />
    </>
  );
});

export function BusLobbyScene() {
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const transit = useGameStore((s) => s.phase === "BUS_TRANSIT");
  const ends = useGameStore((s) => s.phaseEndsAt);
  const passengers = new Map(players.map((p) => [p.seatId, p]));
  const route = useRef<Group>(null);
  const { camera, size } = useThree();
  const portrait = size.width / size.height < 1;

  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = transit ? (portrait ? 68 : 45) : (portrait ? 75 : 60);
    camera.updateProjectionMatrix();
  }, [camera, transit, portrait]);

  useFrame(({ clock }) => {
    if (!route.current) return;
    if (!transit) {
      route.current.position.z = 0;
      const distance = Math.max(1.659, 1.982 / ((size.width / size.height) * (portrait ? 0.763 : 0.577)));
      camera.position.set(0.04 * Math.sin(clock.elapsedTime * 0.41), 2.241, BUS_SEATS[0].position.z - distance);
      camera.lookAt(0, 1.25, 0.383);
      return;
    }
    const now = Date.now() + useGameStore.getState().clockOffsetMs;
    const progress = MathUtils.clamp(1 - (ends - now) / BUS_TRANSIT_DURATION_MS, 0, 1);
    const orbit = 0.51 + progress * 2.34;
    route.current.position.z = travel * MathUtils.smoothstep(progress, 0, 1);
    camera.position.set(Math.sin(orbit) * (portrait ? 13 : 6.83), 2.13 + progress ** 2 * 5.788, -Math.cos(orbit) * (portrait ? 15 : 11.75));
    camera.lookAt(0, 1.253, -(progress ** 3) * 4.2);
  });

  return (
    <group name="BUS_LOBBY_SCENE">
      <group ref={route}><Boulevard /></group>
      <Chassis transit={transit} />
      <pointLight position={[0, 2.28, -2.897]} intensity={5.37} distance={6} color="#ffebcf" />
      {BUS_SEATS.map(({ id, position, yaw }) => {
        const player = passengers.get(id);
        const mine = player?.sessionId === sessionId;
        return (
          <group key={id} name={id} position={[position.x, 0, position.z]} rotation={[0, yaw, 0]}
            onClick={(event) => {
              event.stopPropagation();
              if (!player && !transit && !useGameStore.getState().modalOpen) purgeRoomClient.sendSelectSeat({ seatId: id });
            }}>
            <group position={[0, position.y, 0]}>
              <PaintedMesh geometry={mine ? upholstery.local : player ? upholstery.occupied : upholstery.empty} />
            </group>
            {player && (
              <group position={[0, floor, -0.082]}>
                <MixamoAvatar
                  model={player.modelId}
                  name={transit ? "" : player.displayName}
                  isLocal={mine}
                  state="seated"
                  outfitId={player.outfitId}
                  clothingColor={player.clothingColor}
                  hasBackpack={player.hasBackpack}
                  item={player.handItemId}
                  disableThrottle
                />
              </group>
            )}
          </group>
        );
      })}
    </group>
  );
}
