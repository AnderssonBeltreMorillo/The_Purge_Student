import { CAMPUS_BUILDINGS, CAMPUS_COLLIDERS, CAMPUS_ROADS, MAP_BOUNDS } from "@purge/shared";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { getPbrTextureSet, preloadPbrTextures } from "../../utils/pbrTextures";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { CampusBuilding } from "./CampusBuilding";
import { CorpsesLayer } from "./CorpsesLayer";
import { InstancedPalms, InstancedTrees, type FoliagePlacement } from "./InstancedFoliage";
import { bake, PaintedMesh, Sign } from "./LowPoly";
import { bench, island, streetlight } from "./StreetProps";
import { WorldItemsLayer } from "./WorldItemsLayer";

const buildings = CAMPUS_BUILDINGS.filter((b) => b.rooms.length);
const roundabouts = CAMPUS_COLLIDERS.filter((c) => c.id.startsWith("COL_ROTONDA_"));
const stop = CAMPUS_COLLIDERS.find((c) => c.id === "COL_BUS_STOP")!;

// Detalles rígidos de calles, aceras, bancas, luminarias, parada e islas (sin follaje geométrico).
const grounds = bake((m) => {
  CAMPUS_ROADS.forEach(({ width, depth, x, z }, i) => {
    const alongZ = depth > width;
    const length = Math.max(width, depth);
    const span = Math.min(width, depth);
    m.at([x, 0.008 + i * 0.001, z], alongZ ? 0 : Math.PI / 2, () => {
      for (const s of [-1, 1]) m.box("#b5c2cf", [s * (span / 2 - 0.32), 0.008, 0], [0.14, 0.01, length - 0.8]);
      const marks = Math.floor((length - 1.2) / 2.2);
      const from = -(marks - 1) * 1.1;
      for (let j = 0; j < marks; j += 1) m.box("#e5dc58", [0, 0.01, from + j * 2.2], [0.18, 0.006, 0.95]);
      for (const s of [-1, 1]) m.box("#9aa4ae", [s * (span / 2 + 0.45), 0.024, 0], [0.62, 0.048, length]);
    });
  });

  // West parking lines
  for (let i = 0; i < 8; i += 1) m.box("#e5eaef", [-52, 0.014, -2 + i * 5.2], [8.5, 0.004, 0.12]);
  m.box("#e5eaef", [-52, 0.014, 40], [8.5, 0.004, 0.12]);

  // Bus stop shelter frame
  const [bx, bz] = [(stop.min.x + stop.max.x) / 2, (stop.min.z + stop.max.z) / 2];
  m.box("#8a8f96", [bx, 0.015, bz], [3.6, 0.05, 8]);
  m.box("#245fa0", [bx, 1.4, bz], [0.2, 2.8, 6.8]);
  m.box("#245fa0", [bx - 1.2, 1.4, bz], [0.2, 2.8, 0.2]);
  m.box("#245fa0", [bx - 1.2, 1.4, bz + 3.2], [0.2, 2.8, 0.2]);
  m.box("#7bc8e8", [bx - 0.5, 2.0, bz], [1.2, 1.2, 6.2]);

  [[-26, 4, 1], [-26, -4, -1], [26, 4, 1], [26, -4, -1], [-6, 20, 1], [6, 20, -1], [-6, -20, 1], [6, -20, -1], [-44, 18, 1], [-44, -18, -1], [44, 18, 1], [44, -18, -1]]
    .forEach(([x, z, side]) => streetlight(m, x, z, side));
  [[-3, 4, 0], [3, -4, Math.PI], [-18, 4, 0], [18, -4, Math.PI]]
    .forEach(([x, z, r]) => bench(m, x, z, r));
  [[-35, -40], [-35, 18], [0, -56], [0, 56]]
    .forEach(([x, z]) => { m.at([x, 0, z], 0, () => island(m, 2.1)); });
});

const campusPalms: readonly FoliagePlacement[] = [
  { x: -20, z: 0, scale: 0.95, yaw: 0.2 },
  { x: 20, z: 0, scale: 0.98, yaw: 1.4 },
  { x: -8, z: 30, scale: 1.05, yaw: 2.3 },
  { x: 8, z: 30, scale: 1.02, yaw: 3.1 },
  { x: 36, z: -30, scale: 1.1, yaw: 0.9 },
  { x: 36, z: 34, scale: 1.08, yaw: 4.0 },
  { x: -50, z: -30, scale: 1.02, yaw: 5.1 },
  // Palmeras sobre las islas decorativas y rotondas
  { x: -35, y: 1.02, z: -40, scale: 0.92, yaw: 0.6 },
  { x: -35, y: 1.02, z: 18, scale: 0.92, yaw: 2.0 },
  { x: 0, y: 1.02, z: -56, scale: 0.95, yaw: 3.5 },
  { x: 0, y: 1.02, z: 56, scale: 0.95, yaw: 1.2 },
  { x: -35, y: 1.1, z: 45, scale: 1.05, yaw: 0.4 },
  { x: 42, y: 1.1, z: 46, scale: 0.95, yaw: 2.2 },
  { x: 42, y: 1.1, z: -46, scale: 0.95, yaw: 4.5 },
];

const campusTrees: readonly FoliagePlacement[] = [
  { x: -8, z: -12, scale: 0.95, yaw: 0.4 },
  { x: -4, z: 12, scale: 0.9, yaw: 1.7 },
  { x: 8, z: 12, scale: 0.92, yaw: 2.8 },
  { x: 8, z: -12, scale: 0.96, yaw: 4.1 },
  { x: 0, z: 16, scale: 1.08, yaw: 0.8 },
  { x: 0, z: -16, scale: 1.05, yaw: 3.4 },
  { x: -26, z: 0, scale: 0.95, yaw: 5.2 },
  { x: -22, z: -46, scale: 1.05, yaw: 1.1 },
  { x: 22, z: -46, scale: 1.02, yaw: 2.5 },
  { x: -20, z: 46, scale: 1.0, yaw: 3.9 },
  { x: 20, z: 46, scale: 1.04, yaw: 5.0 },
  { x: 45, z: -4, scale: 0.88, yaw: 1.9 },
  { x: 45, z: 8, scale: 0.88, yaw: 4.6 },
];

function CampusPbrSurfaces() {
  const asphaltLong = useMemo(() => getPbrTextureSet("asphalt", 2, 24), []);
  const asphaltShort = useMemo(() => getPbrTextureSet("asphalt", 2, 6), []);
  const sidewalkNS = useMemo(() => getPbrTextureSet("sidewalk", 1.8, 26), []);
  const sidewalkEW = useMemo(() => getPbrTextureSet("sidewalk", 32, 1.5), []);
  const sidewalkPlaza = useMemo(() => getPbrTextureSet("sidewalk", 5, 4), []);
  const asphaltParking = useMemo(() => getPbrTextureSet("asphalt", 2.5, 10), []);

  return (
    <group name="CAMPUS_PBR_SURFACES">
      {/* Roads with real PBR asphalt */}
      {CAMPUS_ROADS.map((r, i) => {
        const alongZ = r.depth > r.width;
        const length = Math.max(r.width, r.depth);
        const span = Math.min(r.width, r.depth);
        const tex = length > 40 ? asphaltLong : asphaltShort;
        return (
          <mesh
            key={`road-${r.name}-${i}`}
            position={[r.x, 0.005 + i * 0.001, r.z]}
            rotation={[-Math.PI / 2, 0, alongZ ? 0 : Math.PI / 2]}
            receiveShadow
          >
            <planeGeometry args={[span, length]} />
            <meshStandardMaterial
              map={tex.map}
              normalMap={tex.normalMap}
              roughnessMap={tex.roughnessMap}
              roughness={0.92}
            />
          </mesh>
        );
      })}

      {/* West parking asphalt */}
      <mesh position={[-52, 0.008, 18]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[10, 46]} />
        <meshStandardMaterial
          map={asphaltParking.map}
          normalMap={asphaltParking.normalMap}
          roughnessMap={asphaltParking.roughnessMap}
          roughness={0.9}
        />
      </mesh>

      {/* Pedestrian walkways & Plaza Central with real PBR concrete pavers */}
      <mesh position={[0, 0.011, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[4.2, 70]} />
        <meshStandardMaterial map={sidewalkNS.map} normalMap={sidewalkNS.normalMap} roughnessMap={sidewalkNS.roughnessMap} roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[90, 3.4]} />
        <meshStandardMaterial map={sidewalkEW.map} normalMap={sidewalkEW.normalMap} roughnessMap={sidewalkEW.roughnessMap} roughness={0.85} />
      </mesh>
      <mesh position={[-30, 0.011, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[3.2, 60]} />
        <meshStandardMaterial map={sidewalkNS.map} normalMap={sidewalkNS.normalMap} roughnessMap={sidewalkNS.roughnessMap} roughness={0.85} />
      </mesh>
      <mesh position={[26, 0.011, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[3.2, 60]} />
        <meshStandardMaterial map={sidewalkNS.map} normalMap={sidewalkNS.normalMap} roughnessMap={sidewalkNS.roughnessMap} roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.013, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[12, 8]} />
        <meshStandardMaterial map={sidewalkPlaza.map} normalMap={sidewalkPlaza.normalMap} roughnessMap={sidewalkPlaza.roughnessMap} roughness={0.84} />
      </mesh>
    </group>
  );
}

function Residence() {
  const concrete = useMemo(() => getPbrTextureSet("concrete", 3, 2), []);
  const geo = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-4, -10);
    shape.quadraticCurveTo(6, -8, 5, 0);
    shape.quadraticCurveTo(4, 8, -4, 10);
    shape.quadraticCurveTo(-7, 6, -5, 0);
    shape.quadraticCurveTo(-7, -6, -4, -10);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 5.5, bevelEnabled: false, curveSegments: 24 });
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  return <group position={[52, 0, -20]}>
    <mesh geometry={geo} castShadow receiveShadow>
      <meshStandardMaterial
        color="#e28a3a"
        map={concrete.map}
        normalMap={concrete.normalMap}
        roughnessMap={concrete.roughnessMap}
        roughness={0.76}
        metalness={0.05}
      />
    </mesh>
    {[-6, -2, 2, 6].map((z, i) => (
      <mesh key={i} position={[0.5, 2.8, z]}>
        <boxGeometry args={[8.8, 1.2, 0.4]} />
        <meshPhysicalMaterial color="#3c6e5c" roughness={0.08} metalness={0.4} clearcoat={0.9} transparent opacity={0.78} />
      </mesh>
    ))}
    <Sign text="RESIDENCIA ESTUDIANTIL" position={[0, 6.2, 10.2]} yaw={0} width={6.2} height={0.7} color="#b85d1e" />
  </group>;
}

function Politecnico() {
  const concrete = useMemo(() => getPbrTextureSet("concrete", 2, 2), []);
  const blocks = [
    { pos: [50, 0, 42] as [number, number, number], size: [8, 5.5, 6] as [number, number, number] },
    { pos: [54, 0, 50] as [number, number, number], size: [7, 4.8, 5] as [number, number, number] },
  ];
  return <group>
    {blocks.map((b, i) => (
      <group key={i} position={b.pos}>
        <mesh castShadow receiveShadow position={[0, b.size[1] / 2, 0]}>
          <boxGeometry args={b.size} />
          <meshStandardMaterial color="#c94a3a" map={concrete.map} normalMap={concrete.normalMap} roughnessMap={concrete.roughnessMap} roughness={0.78} />
        </mesh>
        <mesh position={[0, b.size[1] - 0.8, b.size[2] / 2 + 0.02]}>
          <boxGeometry args={[b.size[0] - 1, 1, 0.08]} />
          <meshStandardMaterial color="#8f3a2f" roughness={0.7} />
        </mesh>
        {[-1, 0, 1].map((k) => (
          <mesh key={k} position={[k * 2, 2.2, b.size[2] / 2 + 0.03]}>
            <boxGeometry args={[1.1, 1.6, 0.06]} />
            <meshPhysicalMaterial color="#5c9ab8" transparent opacity={0.7} roughness={0.08} metalness={0.4} clearcoat={0.85} />
          </mesh>
        ))}
      </group>
    ))}
    <Sign text="POLITÉCNICO ITLA" position={[52, 6.4, 53]} yaw={0} width={5.2} height={0.7} color="#a63d31" />
  </group>;
}

function MountedSign({
  text,
  position,
  yaw = 0,
  width = 3,
  height = 0.7,
  color = "#0d3888",
}: {
  text: string;
  position: [number, number, number];
  yaw?: number;
  width?: number;
  height?: number;
  color?: string;
}) {
  const [x, y, z] = position;
  const postHeight = Math.max(0.4, y - height / 2);
  const postOffset = Math.max(0.45, width / 2 - 0.35);
  return (
    <group position={[x, 0, z]} rotation={[0, yaw, 0]}>
      <mesh position={[0, y, -0.05]} castShadow receiveShadow>
        <boxGeometry args={[width + 0.14, height + 0.14, 0.09]} />
        <meshStandardMaterial color="#1e293b" roughness={0.6} metalness={0.3} />
      </mesh>
      <Sign text={text} position={[0, y, 0.005]} yaw={0} width={width} height={height} color={color} />
      {[-1, 1].map((s) => (
        <group key={s} position={[s * postOffset, 0, -0.05]}>
          <mesh position={[0, postHeight / 2, 0]} castShadow>
            <cylinderGeometry args={[0.055, 0.065, postHeight, 8]} />
            <meshStandardMaterial color="#64748b" roughness={0.45} metalness={0.5} />
          </mesh>
          <mesh position={[0, 0.09, 0]} receiveShadow>
            <boxGeometry args={[0.26, 0.18, 0.26]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function BusStop() {
  const [bx, bz] = [(stop.min.x + stop.max.x) / 2, (stop.min.z + stop.max.z) / 2];
  return <group position={[bx, 0, bz]}>
    <mesh position={[-0.45, 2.78, 0]} castShadow>
      <boxGeometry args={[0.16, 0.72, 5.9]} />
      <meshStandardMaterial color="#164e8c" roughness={0.55} />
    </mesh>
    <Sign text="PARADA TRANSPORTE ITLA" position={[-0.36, 2.78, 0]} yaw={Math.PI / 2} width={5.6} height={0.62} color="#1f67b3" />
    <mesh position={[0, 0.45, 0]} castShadow><boxGeometry args={[1.8, 0.5, 0.5]} /><meshStandardMaterial color="#8a6a4a" /></mesh>
  </group>;
}

function Signs() {
  return <group name="LABELS">
    <MountedSign text="Av. Panamericana" position={[-63.9, 2.4, 0]} yaw={Math.PI / 2} width={4.4} height={0.8} />
    <MountedSign text="ITLA Rd" position={[0, 2.4, 63.9]} yaw={Math.PI} width={3.0} height={0.8} />
    <MountedSign text="Plaza Central" position={[0, 1.15, 0]} yaw={0} width={3.2} height={0.65} color="#3f7a4a" />
    <MountedSign text="Parqueo" position={[-52, 1.35, -2]} yaw={Math.PI / 2} width={2.4} height={0.6} color="#475569" />
    <MountedSign text="Cancha ITLA" position={[52, 2.4, 22]} yaw={-Math.PI / 2} width={3.4} height={0.7} color="#2f7d4f" />
  </group>;
}

export function CampusScene() {
  const grass = useMemo(() => getPbrTextureSet("grass", 28, 28), []);
  const concrete = useMemo(() => getPbrTextureSet("concrete", 2, 1), []);

  useLayoutEffect(() => {
    preloadPbrTextures();
    getProceduralTexture("tileFloor", { repeatX: 6, repeatY: 6 });
  }, []);

  return (
    <group name="CAMPUS">
      {/* Main terrain with real PBR grass */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[MAP_BOUNDS.max.x - MAP_BOUNDS.min.x, MAP_BOUNDS.max.z - MAP_BOUNDS.min.z]} />
        <meshStandardMaterial map={grass.map} normalMap={grass.normalMap} roughnessMap={grass.roughnessMap} roughness={0.95} />
      </mesh>
      <CampusPbrSurfaces />
      <PaintedMesh geometry={grounds} />
      {roundabouts.map((b) => {
        const cx = (b.min.x + b.max.x) / 2;
        const cz = (b.min.z + b.max.z) / 2;
        return <group key={b.id} position={[cx, 0, cz]}>
          <mesh position={[0, 0.45, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[2.6, 2.9, 0.9, 24]} />
            <meshStandardMaterial map={concrete.map} normalMap={concrete.normalMap} roughnessMap={concrete.roughnessMap} color="#d6d2c8" roughness={0.85} />
          </mesh>
          <mesh position={[0, 0.95, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[1.6, 2.2, 0.4, 24]} />
            <meshStandardMaterial map={grass.map} normalMap={grass.normalMap} roughness={0.95} />
          </mesh>
        </group>;
      })}
      <InstancedPalms placements={campusPalms} />
      <InstancedTrees placements={campusTrees} />
      {buildings.map((b) => <CampusBuilding key={b.id} building={b} />)}
      <Residence />
      <Politecnico />
      <BusStop />
      <Signs />
      <WorldItemsLayer />
      <CorpsesLayer />
    </group>
  );
}
