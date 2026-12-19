import { useGLTF } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Group, MathUtils, Mesh, PerspectiveCamera } from "three";
import { BUS_INTERIOR_BOUNDS, BUS_SEATS, BUS_TRANSIT_DURATION_MS, ITEMS } from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { getPbrTextureSet, preloadPbrTextures } from "../../utils/pbrTextures";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { InstancedPalms, preloadFoliageAssets, type FoliagePlacement } from "./InstancedFoliage";
import { getItemModel } from "./ItemModel";
import { MixamoAvatar, preloadMixamoAssets } from "./MixamoAvatar";
import { bake, PaintedMesh, Sign, useOwnedGeometry, type ModelBuilder } from "./LowPoly";
import { island, streetlight } from "./StreetProps";

const BUS_MODEL_URL = "/models/bus.glb";
const sides = [-1, 1];
const blue = "#0c56b0";
const navy = "#122949";
const charcoal = "#1f2c3d";
const white = "#f4f8fc";
const amber = "#ffaa2b";
const trim = "#5cc3ee";
const halfWidth = BUS_INTERIOR_BOUNDS.max.x;
const nose = BUS_INTERIOR_BOUNDS.min.z;
const tail = BUS_INTERIOR_BOUNDS.max.z;
const floor = 0.34;

/** Asiento ergonómico clickeable con color dinámico (libre/ocupado/propio). */
function seat(m: ModelBuilder, color: string, accent: string) {
  m.tube("#283754", [-0.16, -0.04, 0.04], 0.026, 0.032, 0.3, undefined, 8);
  m.tube("#283754", [0.16, -0.04, 0.04], 0.026, 0.032, 0.3, undefined, 8);
  m.box("#1c273b", [0, -0.18, 0.04], [0.42, 0.03, 0.28]);
  m.box(navy, [0, 0.095, 0.02], [0.56, 0.09, 0.52]);
  m.box(color, [0, 0.155, -0.01], [0.52, 0.085, 0.48]);
  m.tube(color, [0, 0.155, -0.245], 0.045, 0.045, 0.52, [0, 0, Math.PI / 2], 10);
  m.box(navy, [0, 0.57, 0.22], [0.55, 0.82, 0.105], [0.095, 0, 0]);
  m.box(color, [0, 0.585, 0.155], [0.47, 0.72, 0.085], [0.095, 0, 0]);
  for (const s of sides) {
    m.tube(color, [s * 0.235, 0.575, 0.15], 0.045, 0.045, 0.72, [0.095, 0, 0], 8);
    m.box("#22324a", [s * 0.275, 0.27, 0.08], [0.032, 0.18, 0.04]);
    m.box(charcoal, [s * 0.275, 0.37, -0.01], [0.055, 0.042, 0.34]);
    m.tube(charcoal, [s * 0.275, 0.37, -0.18], 0.022, 0.022, 0.055, [0, 0, Math.PI / 2], 8);
  }
  m.box(accent, [0, 0.745, 0.108], [0.44, 0.032, 0.018], [0.095, 0, 0]);
  m.box("#d8e8f3", [0, 0.96, 0.16], [0.38, 0.145, 0.115], [0.085, 0, 0]);
  m.tube("#d8e8f3", [0, 1.03, 0.165], 0.055, 0.055, 0.38, [0, 0, Math.PI / 2], 10);
  m.box(navy, [0, 0.965, 0.10], [0.16, 0.032, 0.012], [0.085, 0, 0]);
}

const upholstery = {
  empty: bake((m) => seat(m, "#2b68a3", trim)),
  occupied: bake((m) => seat(m, "#357ec6", "#8fe0ff")),
  local: bake((m) => seat(m, "#14b8a6", "#a7f3d0")),
};

const BusGlbModel = memo(function BusGlbModel({ transit }: { transit: boolean }) {
  const gltf = useGLTF(BUS_MODEL_URL);

  useLayoutEffect(() => {
    gltf.scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    const front = gltf.scene.getObjectByName("Bus_Front");
    if (front) front.visible = transit;
  }, [gltf, transit]);

  return <primitive object={gltf.scene} dispose={null} />;
});

const Chassis = memo(function Chassis({ transit }: { transit: boolean }) {
  return (
    <group name="ITLA_BUS">
      <Suspense fallback={null}>
        <BusGlbModel transit={transit} />
      </Suspense>
      <Sign text="ITLA   /   CAMPUS" position={[0, 2.212, tail - 0.16]} yaw={Math.PI} width={2.94} height={0.484} color={navy} ink="#8ef4ff" />
      <Sign text="ITLA" position={[0, 1.56, tail + 0.15]} width={1.68} height={0.74} color={navy} />
      {sides.map((s) => (
        <Sign
          key={s}
          text="ITLA    •    TRANSPORTE ESTUDIANTIL"
          position={[s * (halfWidth + 0.032), 0.90, 0]}
          yaw={s * Math.PI / 2}
          width={4.07}
          height={0.28}
          color={white}
          ink={blue}
        />
      ))}
      {transit && (
        <Sign text="ITLA    •    LA CALETA" position={[0, 2.38, nose - 0.155]} yaw={Math.PI} width={2.92} height={0.38} color={navy} ink="#ffe9a0" />
      )}
    </group>
  );
});

const travel = 60;
const arrival = -travel - 13;

const boulevardPalms: readonly FoliagePlacement[] = (() => {
  const out: FoliagePlacement[] = [];
  for (const s of sides) {
    for (let i = 0; i < 14; i += 1) {
      const z = 27 - i * 8;
      out.push({ x: s * 9.3, z, scale: 0.88 + (i % 4) * 0.11, yaw: (i * 1.1 + (s > 0 ? 0.5 : 2.1)) });
    }
  }
  out.push({ x: 0, y: 1.02, z: arrival, scale: 1.05, yaw: 0.4 });
  return out;
})();

const Boulevard = memo(function Boulevard() {
  const asphalt = useMemo(() => getPbrTextureSet("asphalt", 2, 26), []);
  const grass = useMemo(() => getPbrTextureSet("grass", 26, 30), []);
  const sidewalk = useMemo(() => getPbrTextureSet("sidewalk", 1.5, 42), []);

  const route = useOwnedGeometry(useMemo(() => bake((m) => {
    for (const s of sides) {
      m.box(white, [s * 4.619, 0.009, -30], [0.087, 0.018, 154]);
      for (let i = 0; i < 14; i += 1) {
        const z = 27 - i * 8;
        if (i % 2) streetlight(m, s * 7.62, z + 3, s);
        m.box(i % 2 ? "#bed2df" : "#f3e4c7", [s * 20, 2.878, z], [8.414, 5.756, 7.615]);
        m.box(blue, [s * 20, 5.816, z], [8.65, 0.41, 7.809]);
        m.box("#5c91ad", [s * 15.777, 3.829, z], [0.15, 1.404, 6.735]);
      }
    }
    for (let i = 0; i < 24; i += 1) m.box(amber, [-2.75, 0.016, 25 - i * 4], [0.14, 0.01, 2.14]);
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
        <meshStandardMaterial map={asphalt.map} normalMap={asphalt.normalMap} roughnessMap={asphalt.roughnessMap} roughness={0.92} />
      </mesh>
      {sides.map((s) => (
        <mesh key={`walk-${s}`} position={[s * 6.47, 0.046, -30]} receiveShadow>
          <boxGeometry args={[2.99, 0.091, 154]} />
          <meshStandardMaterial map={sidewalk.map} normalMap={sidewalk.normalMap} roughnessMap={sidewalk.roughnessMap} roughness={0.85} />
        </mesh>
      ))}
      <mesh position={[0, -0.028, -30]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[230, 265]} />
        <meshStandardMaterial map={grass.map} normalMap={grass.normalMap} roughnessMap={grass.roughnessMap} roughness={0.95} />
      </mesh>
      <PaintedMesh geometry={route} />
      <InstancedPalms placements={boulevardPalms} />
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

  useEffect(() => {
    // Precarga todos los GLB, animaciones, follaje, texturas PBR y geometrías de ítems durante el lobby del bus.
    useGLTF.preload(BUS_MODEL_URL);
    preloadMixamoAssets();
    preloadFoliageAssets();
    preloadPbrTextures();
    for (const item of ITEMS) getItemModel(item.id);
    getProceduralTexture("tileFloor", { repeatX: 6, repeatY: 6 });
  }, []);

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
                  attackStyle={player.attackStyle}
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

useGLTF.preload(BUS_MODEL_URL);
