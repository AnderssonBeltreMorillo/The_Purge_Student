import { CAMPUS_BUILDINGS, CAMPUS_COLLIDERS, CAMPUS_ROADS, MAP_BOUNDS } from "@purge/shared";
import { useThree } from "@react-three/fiber";
import { useLayoutEffect } from "react";
import { PerspectiveCamera } from "three";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { CampusBuilding } from "./CampusBuilding";
import { bake, PaintedMesh, Sign } from "./LowPoly";
import { bench, island, palm, streetlight } from "./StreetProps";
import { WorldItemsLayer } from "./WorldItemsLayer";
import { CorpsesLayer } from "./CorpsesLayer";

const buildings = CAMPUS_BUILDINGS.filter((b) => b.rooms.length);
const courts = CAMPUS_BUILDINGS.filter((b) => !b.rooms.length);
const roundabouts = CAMPUS_COLLIDERS.filter((c) => c.id.startsWith("COL_ROTONDA_"));
const stop = CAMPUS_COLLIDERS.find((c) => c.id === "COL_BUS_STOP")!;

// Una sola malla estática para el mobiliario exterior y las superficies transitables.
const grounds = bake((m) => {
  CAMPUS_ROADS.forEach(({ width, depth, x, z }, i) => {
    const alongZ = depth > width;
    const length = Math.max(width, depth), span = Math.min(width, depth);
    m.at([x, 0, z], alongZ ? 0 : Math.PI / 2, () => {
      m.box("#505f70", [0, 0.002 + i * 0.001, 0], [span, 0.004, length]);
      for (let mark = 3; mark < length - 1; mark += 5) {
        m.box("#ffdc8a", [0, 0.01, mark - length / 2], [0.13, 0.002, 2.4]);
      }
      for (const side of [-1, 1]) {
        m.box("#cbd0d0", [side * (span / 2 + 0.6), 0.005, 0], [1.2, 0.01, length]);
        if (length < 30) continue;
        for (let d = 8; d < length - 4; d += 19) {
          streetlight(m, side * (span / 2 + 0.45), d - length / 2, side);
          palm(m, side * (span / 2 + 1.6), d - length / 2 + 5, 3.9);
        }
      }
    });
  });
  for (const { min, max } of roundabouts) {
    const radius = (max.x - min.x) / 2;
    m.at([(min.x + max.x) / 2, 0, (min.z + max.z) / 2], 0, () => {
      m.tube("#586775", [0, 0.007, 0], radius + 4, radius + 4, 0.012, undefined, 40);
      island(m, radius);
      for (let i = 0; i < 24; i++) {
        m.at([0, 0, 0], i * Math.PI / 12, () => {
          m.box("#fff6dc", [0, 0.015, radius + 2.5], [1.04, 0.002, 0.13]);
        });
      }
    });
  }
  for (const b of buildings) {
    const x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2;
    m.box("#c7c8ba", [x, 0.002, z], [b.maxX - b.minX + 2.5, 0.004, b.maxZ - b.minZ + 2.5]);
  }
  for (const b of courts) {
    const x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2;
    const w = b.maxX - b.minX, d = b.maxZ - b.minZ;
    m.box(b.id === "FUT" ? "#46875a" : "#267c96", [x, b.id === "FUT" ? 0.009 : 0.006, z], [w, 0.004, d]);
    for (const side of [-1, 1]) {
      m.box("#f0f4eb", [x, 0.014, z + side * (d / 2 - 0.7)], [w - 1.3, 0.002, 0.09]);
      m.box("#f0f4eb", [x + side * (w / 2 - 0.7), 0.014, z], [0.09, 0.002, d - 1.3]);
    }
    m.box("#f0f4eb", [x, 0.014, z], [0.09, 0.002, d - 1.3]);
    for (const { min, max } of CAMPUS_COLLIDERS.filter((c) => c.id.startsWith(b.id + "_W_"))) {
      const cx = (min.x + max.x) / 2, cz = (min.z + max.z) / 2;
      const dx = max.x - min.x, dz = max.z - min.z;
      for (const y of [0.14, max.y]) m.box("#1c5367", [cx, y, cz], [dx, 0.12, dz]);
      const posts = Math.ceil(Math.max(dx, dz) / 2);
      for (let i = 0; i <= posts; i++) {
        const t = i / posts - 0.5;
        m.box("#385466", [cx + t * dx, max.y / 2, cz + t * dz], [0.09, max.y, 0.09]);
      }
    }
  }
  const x = (stop.min.x + stop.max.x) / 2, z = (stop.min.z + stop.max.z) / 2;
  bench(m, x, z, Math.PI / 2);
  for (const s of [-1, 1]) m.box("#234873", [x, 1.31, z + s * 1.7], [0.11, 2.62, 0.11]);
  m.box("#0d5294", [x, 2.62, z], [1.9, 0.17, 4.2]);
  m.box("#0d5294", [x, 2.31, z], [0.12, 0.6, 3.6]);
  m.tube("#cacbc1", [0, 0.004, 0], 8, 8, 0.008, undefined, 36);
  for (const side of [-1, 1]) {
    bench(m, side * 6.6, 0, -side * Math.PI / 2);
    for (const k of [-1, 1]) palm(m, side * 6, k * 4, 4.6);
  }
});

export function CampusScene(): React.JSX.Element {
  const { camera, size } = useThree();
  // El bus comparte el canvas: no heredar el zoom de la toma de tránsito.
  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = size.width < size.height ? 72 : 55;
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height]);
  return (
    <group name="CAMPUS_SCENE">
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[MAP_BOUNDS.max.x - MAP_BOUNDS.min.x, MAP_BOUNDS.max.z - MAP_BOUNDS.min.z]} />
        <meshStandardMaterial map={getProceduralTexture("grass", { repeatX: 18, repeatY: 18 })} color="#7fa86a" roughness={1} />
      </mesh>
      <PaintedMesh geometry={grounds} />
      <Sign text="ITLA · PARADA" yaw={Math.PI / 2} width={3.4} height={0.56}
        position={[(stop.min.x + stop.max.x) / 2 + 0.067, 2.31, (stop.min.z + stop.max.z) / 2]} />
      {buildings.map((building) => <CampusBuilding key={building.id} building={building} />)}
      <WorldItemsLayer />
      <CorpsesLayer />
    </group>
  );
}
