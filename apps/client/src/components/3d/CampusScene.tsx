import { CAMPUS_BUILDINGS, CAMPUS_COLLIDERS, CAMPUS_ROADS, MAP_BOUNDS } from "@purge/shared";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { CampusBuilding } from "./CampusBuilding";
import { bake, PaintedMesh, Sign } from "./LowPoly";
import { bench, island, palm, streetlight } from "./StreetProps";
import { WorldItemsLayer } from "./WorldItemsLayer";
import { CorpsesLayer } from "./CorpsesLayer";

const buildings = CAMPUS_BUILDINGS.filter((b) => b.rooms.length);
const roundabouts = CAMPUS_COLLIDERS.filter((c) => c.id.startsWith("COL_ROTONDA_"));
const stop = CAMPUS_COLLIDERS.find((c) => c.id === "COL_BUS_STOP")!;

const grounds = bake((m) => {
  // main roads
  CAMPUS_ROADS.forEach(({ width, depth, x, z }, i) => {
    const alongZ = depth > width;
    const length = Math.max(width, depth), span = Math.min(width, depth);
    m.at([x, 0.002 + i * 0.001, z], alongZ ? 0 : Math.PI / 2, () => {
      m.box("#505f70", [0, 0, 0], [span, 0.004, length]);
      m.box("#475666", [0, 0.003, 0], [Math.max(0.8, span - 0.6), 0.004, length]);
      for (const s of [-1, 1]) m.box("#9aa9b8", [s * (span / 2 - 0.32), 0.005, 0], [0.13, 0.005, length - 0.8]);
      const marks = Math.floor((length - 1.2) / 2.2);
      const from = -(marks - 1) * 1.1;
      for (let j = 0; j < marks; j++) m.box("#dbe355", [0, 0.006, from + j * 2.2], [0.18, 0.003, 0.9]);
      for (const s of [-1, 1]) m.box("#8f7b5e", [s * (span / 2 + 0.55), 0.018, 0], [0.72, 0.036, length], [0, 0, s * 0.16]);
    });
  });
  // plaza / green areas
  m.box("#8fb07a", [0, 0.001, 0], [18, 0.004, 12]); // central plaza lawn
  m.box("#9fc28a", [0, 0.002, 0], [10, 0.004, 6]);
  // pedestrian paths
  m.box("#d8d1c2", [0, 0.006, 0], [4.2, 0.004, 70]); // north-south central walk
  m.box("#d8d1c2", [0, 0.006, 0], [90, 0.004, 3.4]); // east-west central walk
  m.box("#d8d1c2", [-30, 0.006, 0], [3.2, 0.004, 60]);
  m.box("#d8d1c2", [26, 0.006, 0], [3.2, 0.004, 60]);
  // west parking
  m.box("#656f7b", [-52, 0.004, 18], [10, 0.004, 46]);
  for (let i=0;i<8;i++) m.box("#d9dee3", [-52, 0.007, -2 + i*5.2], [8.5, 0.002, 0.12]);
  m.box("#d9dee3", [-52, 0.007, 40], [8.5, 0.002, 0.12]);
  // bus stop
  const [bx, bz] = [(stop.min.x + stop.max.x) / 2, (stop.min.z + stop.max.z) / 2];
  m.box("#8a8f96", [bx, 0.01, bz], [3.6, 0.04, 8]);
  m.box("#2f6fb0", [bx, 1.4, bz], [0.2, 2.8, 6.8]);
  m.box("#2f6fb0", [bx-1.2, 1.4, bz], [0.2, 2.8, 0.2]);
  m.box("#2f6fb0", [bx-1.2, 1.4, bz+3.2], [0.2, 2.8, 0.2]);
  m.box("#7bc8e8", [bx-0.5, 2.0, bz], [1.2, 1.2, 6.2]);

  const green = (x: number, z: number, s: number) => { m.box("#6ea05e", [x, 0.16 * s, z], [1.05 * s, 0.32 * s, 1.05 * s]); m.box("#89bc72", [x, 0.4 * s, z], [0.72 * s, 0.32 * s, 0.72 * s]); };
  [[-8,-12,1],[-4,12,1],[8,12,1],[8,-12,1],[0,16,1.2],[0,-16,1.2],[-26,0,1],[-22,-34,1],[22,-34,1],[-20,36,1],[20,36,1],[40,-8,0.9],[40,18,0.9]].forEach(([x,z,s]) => green(x,z,s));
  [[-20,0,4],[20,0,4],[-8,30,4.5],[8,30,4.5],[36,-30,4.8],[36,34,4.8],[-50,-30,4.5]].forEach(([x,z,h]) => palm(m, x, z, h));
  [[-26,4,1],[-26,-4,-1],[26,4,1],[26,-4,-1],[-6,20,1],[6,20,-1],[-6,-20,1],[6,-20,-1],[-44,18,1],[-44,-18,-1],[44,18,1],[44,-18,-1]].forEach(([x,z,side])=>streetlight(m,x,z,side));
  [[-3,4,0],[3,-4,Math.PI],[-18,4,0],[18,-4,Math.PI]].forEach(([x,z,r])=>bench(m,x,z,r));
  [[-35,-40],[-35,18],[0,-56],[0,56]].forEach(([x, z]) => { m.at([x,0,z],0,()=>island(m,2.1)); });
});

// (landmark helper removed)

function Residence() {
  // curved orange residence east of ED4
  const geo = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-4, -10);
    shape.quadraticCurveTo(6, -8, 5, 0);
    shape.quadraticCurveTo(4, 8, -4, 10);
    shape.quadraticCurveTo(-7, 6, -5, 0);
    shape.quadraticCurveTo(-7, -6, -4, -10);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 5.5, bevelEnabled: false, curveSegments: 24 });
    g.rotateX(-Math.PI/2);
    return g;
  }, []);
  return <group position={[52,0,-20]}>
    <mesh geometry={geo} castShadow receiveShadow>
      <meshStandardMaterial color="#e28a3a" roughness={0.72} metalness={0.05} />
    </mesh>
    {/* windows band */}
    {[-6,-2,2,6].map((z,i)=>(
      <mesh key={i} position={[0.5,2.8,z]}>
        <boxGeometry args={[8.8,1.2,0.4]} />
        <meshStandardMaterial color="#4f7a66" roughness={0.1} metalness={0.2} transparent opacity={0.75} />
      </mesh>
    ))}
    <Sign text="RESIDENCIA ESTUDIANTIL" position={[0,6.2,10.2]} yaw={0} width={6.2} height={0.7} color="#b85d1e" />
  </group>;
}

function Politecnico() {
  const blocks = [
    { pos:[50,0,42] as [number,number,number], size:[8,5.5,6] as [number,number,number] },
    { pos:[54,0,50] as [number,number,number], size:[7,4.8,5] as [number,number,number] },
  ];
  return <group>
    {blocks.map((b,i)=>(
      <group key={i} position={b.pos}>
        <mesh castShadow receiveShadow position={[0,b.size[1]/2,0]}><boxGeometry args={b.size} /><meshStandardMaterial color="#c94a3a" roughness={0.75} /></mesh>
        <mesh position={[0,b.size[1]-0.8, b.size[2]/2+0.02]}><boxGeometry args={[b.size[0]-1,1,0.08]} /><meshStandardMaterial color="#8f3a2f" /></mesh>
        {[-1,0,1].map((k)=> <mesh key={k} position={[k*2,2.2,b.size[2]/2+0.03]}><boxGeometry args={[1.1,1.6,0.06]} /><meshStandardMaterial color="#6aa0bf" transparent opacity={0.6} roughness={0.1} /></mesh>)}
      </group>
    ))}
    <Sign text="POLITÉCNICO ITLA" position={[52,6.4,53]} yaw={0} width={5.2} height={0.7} color="#a63d31" />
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
      {/* Backing board */}
      <mesh position={[0, y, -0.05]} castShadow receiveShadow>
        <boxGeometry args={[width + 0.14, height + 0.14, 0.09]} />
        <meshStandardMaterial color="#1e293b" roughness={0.6} metalness={0.3} />
      </mesh>
      <Sign text={text} position={[0, y, 0.005]} yaw={0} width={width} height={height} color={color} />
      {/* Grounded twin steel posts & concrete bases */}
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
  useLayoutEffect(() => {
    for (const [name, config] of Object.entries({
      tileFloor: { repeatX: 6, repeatY: 6 },
      concreteWall: { repeatX: 2, repeatY: 2 },
    })) {
      getProceduralTexture(name as "tileFloor" | "concreteWall", config);
    }
  }, []);

  return (
    <group name="CAMPUS">
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[MAP_BOUNDS.max.x - MAP_BOUNDS.min.x, MAP_BOUNDS.max.z - MAP_BOUNDS.min.z]} />
        <meshStandardMaterial map={getProceduralTexture("concreteWall", { repeatX: 32, repeatY: 32 })} color="#9ca7a0" />
      </mesh>
      <PaintedMesh geometry={grounds} />
      {roundabouts.map((b) => {
        const cx = (b.min.x + b.max.x) / 2;
        const cz = (b.min.z + b.max.z) / 2;
        return <group key={b.id} position={[cx, 0, cz]}>
          <mesh position={[0, 0.45, 0]} castShadow receiveShadow><cylinderGeometry args={[2.6, 2.9, 0.9, 18]} /><meshStandardMaterial color="#7a8a74" roughness={0.9} /></mesh>
          <mesh position={[0, 0.95, 0]} castShadow><cylinderGeometry args={[1.6, 2.2, 0.4, 18]} /><meshStandardMaterial color="#6f9a62" roughness={1} /></mesh>
        </group>;
      })}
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
