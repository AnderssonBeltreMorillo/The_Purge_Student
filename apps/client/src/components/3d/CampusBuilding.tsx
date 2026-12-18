import { memo, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { type Group } from "three";
import {
  CAMPUS_COLLIDERS, CAMPUS_LABELS, ZONE_INFIRMARY_ED2,
  type AABB, type CampusBuildingDef, type CampusBuildingRoom,
} from "@purge/shared";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { bake, PaintedMesh, Sign, useOwnedGeometry, type ModelBuilder } from "./LowPoly";

const blue = "#0950a7";
const ink = "#16345b";
const sky = "#43bcdf";
const limestone = "#fff9eb";
const white = "#f4fafa";
const clinic = "#08a193";
const metal = "#5f778c";
const sides = [-1, 1];

function wall(m: ModelBuilder, bounds: AABB) {
  const { min, max } = bounds;
  const dx = max.x - min.x;
  const dz = max.z - min.z;
  const width = Math.max(dx, dz);
  const thickness = Math.min(dx, dz);
  const orientation = bounds.id.split("_W_")[1][0];
  const yaw = orientation === "S" ? 0 : orientation === "N" ? Math.PI : orientation === "E" ? Math.PI / 2 : -Math.PI / 2;
  m.at([(min.x + max.x) / 2, 0, (min.z + max.z) / 2], yaw, () => {
    m.box(limestone, [0, max.y / 2, 0], [width, max.y, thickness]);
    m.box(ink, [0, 0.142, 0], [width, 0.284, thickness + 0.035]);
    m.box("#4382a6", [0, 2.086, 0], [width - 0.47, 2.37, thickness + 0.018]);
    m.box("#80cce3", [0, 2.742, 0], [width - 0.48, 0.847, thickness + 0.028]);
    m.box(ink, [0, 2.3, 0], [width - 0.41, 0.069, thickness + 0.054]);
    m.box(limestone, [0, 0.896, 0.061], [width, 0.129, thickness + 0.216]);
    m.box(sky, [0, 3.339, 0.139], [width, 0.131, thickness + 0.358]);
    const bays = Math.max(1, Math.round(width / 3.25));
    const pitch = width / bays;
    for (let i = 0; i <= bays; i++) {
      const x = (i - bays / 2) * pitch;
      m.box(limestone, [x, 2.435, 0.061], [0.223, 4.488, thickness + 0.196]);
      if (i === bays) break;
      const u = (i + 0.5) * 2 / bays - 1;
      // A segmented, cantilevered crown bows out above the straight collision wall.
      const depth = 0.566 + 0.81 * (1 - u * u);
      m.box(blue, [x + pitch / 2, max.y - 0.281, depth * 0.41], [pitch + 0.06, 0.576, depth + 0.31], [0, u * 2.76 / width, 0]);
      m.box(ink, [x + pitch / 2, 2.09, 0], [0.055, 2.34, thickness + 0.041]);
    }
  });
}

function entry(b: CampusBuildingDef) {
  const e = b.entrance;
  const side = e?.side ?? "south";
  const yaw = side === "east" ? Math.PI / 2 : side === "west" ? -Math.PI / 2 : side === "north" ? Math.PI : 0;
  const x = e?.centerX ?? (side === "east" ? b.maxX : b.minX);
  const z = e?.centerZ ?? (side === "south" ? b.maxZ : b.minZ);
  return { x, z, yaw, width: e?.width ?? 0 };
}

function exterior(m: ModelBuilder, b: CampusBuildingDef) {
  const walls = CAMPUS_COLLIDERS.filter((c) => c.id.startsWith(b.id + "_W_"));
  for (const bounds of walls) wall(m, bounds);
  const roof = walls[0].max.y;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  m.box(white, [cx, roof + 0.067, cz], [b.maxX - b.minX + 0.508, 0.24, b.maxZ - b.minZ + 0.508]);
  const { x, z, yaw, width } = entry(b);
  m.at([x, 0, z], yaw, () => {
    m.box(blue, [0, 4.211, 0], [width + 0.61, 1.676, 0.637]);
    m.box(blue, [0, 3.904, 0.733], [width + 2.921, 0.989, 1.42]);
    m.box(white, [0, 3.32, 0.893], [width + 3.396, 0.189, 2.416]);
    for (const s of sides) m.box(blue, [s * (width / 2 + 0.18), 1.64, 0.131], [0.35, 3.28, 0.655]);
    if (b.rooms.some((r) => r.kind === "INFIRMARY")) {
      m.box(clinic, [width / 2 + 1.25, 2.021, 0.429], [1.34, 1.34, 0.416]);
      m.box(white, [width / 2 + 1.25, 2.021, 0.651], [0.919, 0.313, 0.061]);
      m.box(white, [width / 2 + 1.25, 2.021, 0.651], [0.313, 0.919, 0.061]);
    }
  });
}

function furniture(m: ModelBuilder, room: CampusBuildingRoom, bounds: AABB) {
  const { min, max } = bounds;
  const w = max.x - min.x, d = max.z - min.z;
  m.at([(min.x + max.x) / 2, 0, (min.z + max.z) / 2], 0, () => {
    if (bounds.id.endsWith("_CHAIR")) {
      if (room.kind === "INFIRMARY") {
        m.box(metal, [0, 0.526, 0], [0.292, 1.052, 0.317]);
        m.box(ink, [0, 1.234, 0], [w, 0.434, 0.177]);
        for (const s of sides) {
          m.box(clinic, [0, 1.234, s * 0.092], [w * 0.903, 0.367, 0.017]);
          m.box(white, [0, 1.234, s * 0.104], [0.199, 0.064, 0.012]);
          m.box(white, [0, 1.234, s * 0.104], [0.064, 0.199, 0.012]);
        }
      } else {
        m.box(metal, [0, 0.224, 0], [w * 0.718, 0.448, d * 0.72]);
        m.box(blue, [0, 0.456, 0], [w, 0.112, d]);
        m.box(blue, [0, 0.758, d / 2 - 0.041], [w, 0.516, 0.081]);
      }
      return;
    }
    for (const s of sides) m.box(metal, [s * w * 0.405, 0.416, 0], [0.128, 0.832, d * 0.884]);
    m.box(room.kind === "INFIRMARY" ? clinic : "#d89251", [0, 0.829, 0], [w, 0.139, d]);
    if (room.kind === "INFIRMARY") {
      m.box("#d2f5f1", [0, 0.977, 0], [w * 0.974, 0.16, d]);
      m.box(white, [-w * 0.365, 1.144, 0], [0.48, 0.171, d * 0.92], [0, 0, -0.185]);
      m.box(clinic, [w * 0.261, 1.064, 0], [0.894, 0.022, d + 0.018]);
    } else if (room.kind === "OFFICE") {
      for (let i = 0; i < 5; i++) m.box(i % 2 ? blue : white, [-0.676, 0.935 + i * 0.072, 0], [0.382, 0.069, 0.277]);
      m.box("#397b92", [0.714, 1.063, 0], [0.326, 0.338, 0.378]);
    } else {
      m.box(metal, [0, 1.085, -0.203], [0.117, 0.37, 0.124]);
      m.box(ink, [0, 1.336, -0.208], [0.823, 0.484, 0.087]);
      m.box(sky, [0, 1.334, -0.16], [0.763, 0.418, 0.015]);
      m.box(ink, [0, 0.933, 0.132], [0.546, 0.052, 0.21]);
    }
  });
}

function roomSign(room: CampusBuildingRoom, b: CampusBuildingDef) {
  const x = (room.minX + room.maxX) / 2, z = (room.minZ + room.maxZ) / 2;
  const dx = (b.minX + b.maxX) / 2 - x, dz = (b.minZ + b.maxZ) / 2 - z;
  const yaw = Math.abs(dx) > Math.abs(dz) ? Math.sign(dx) * Math.PI / 2 : dz > 0 ? 0 : Math.PI;
  const facingX = Math.sin(yaw), facingZ = Math.cos(yaw);
  return {
    yaw,
    x: x + facingX * ((room.maxX - room.minX) / 2 - 0.23),
    z: z + facingZ * ((room.maxZ - room.minZ) / 2 - 0.23),
  };
}

function interior(m: ModelBuilder, b: CampusBuildingDef) {
  for (const room of b.rooms) {
    const x = (room.minX + room.maxX) / 2, z = (room.minZ + room.maxZ) / 2;
    const w = room.maxX - room.minX, d = room.maxZ - room.minZ;
    const medical = room.kind === "INFIRMARY";
    const color = medical ? clinic : room.kind === "OFFICE" ? "#c0813f" : blue;
    m.box("#e2eff8", [x, 4.901, z], [2.723, 0.119, 0.517]);
    if (room.kind === "HALLWAY") continue;
    for (const side of sides) {
      m.box(color, [x, 0.014, z + side * (d - 0.096) / 2], [w, 0.004, 0.093]);
      m.box(color, [x + side * (w - 0.096) / 2, 0.014, z], [0.093, 0.004, d]);
    }
    const sign = roomSign(room, b);
    m.at([sign.x, 0, sign.z], sign.yaw, () => {
      m.box(color, [0, 3.108, 0], [3.424, 0.652, 0.096]);
      for (const side of sides) m.box(metal, [side * 1.265, 4.199, 0], [0.029, 1.617, 0.029]);
    });
    if (room.kind === "BATHROOM") {
      m.box("#a0dfe7", [room.maxX - 0.163, 1.775, z], [0.086, 3.548, d]);
      for (const s of sides) {
        m.box(ink, [room.maxX - 0.223, 1.684, z + s], [0.084, 1.067, 1.26]);
        m.box("#b4d8eb", [room.maxX - 0.263, 1.684, z + s], [0.035, 0.96, 1.17]);
        m.box(white, [room.maxX - 0.414, 0.869, z + s], [0.454, 0.204, 1.026]);
        m.box(metal, [room.maxX - 0.363, 1.039, z + s], [0.156, 0.183, 0.077]);
      }
    }
    for (const bounds of CAMPUS_COLLIDERS) {
      if (bounds.id === room.id + "_DESK" || bounds.id === room.id + "_CHAIR") furniture(m, room, bounds);
    }
  }
}

function Infirmary() {
  const { min, max } = ZONE_INFIRMARY_ED2;
  return (
    <group position={[(min.x + max.x) / 2, 0, (min.z + max.z) / 2]} name={ZONE_INFIRMARY_ED2.id}>
      <mesh position={[0, 0.018, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.69, 1.779, 40]} />
        <meshBasicMaterial color="#08ceb6" toneMapped={false} />
      </mesh>
      <pointLight position={[0, 2.487, 0.788]} color="#8effe1" intensity={7.6} distance={5.2} />
    </group>
  );
}

export const CampusBuilding = memo(function CampusBuilding({ building: b }: { building: CampusBuildingDef }) {
  const shell = useOwnedGeometry(useMemo(() => bake((m) => exterior(m, b)), [b]));
  const rooms = useOwnedGeometry(useMemo(() => bake((m) => interior(m, b)), [b]));
  const interiorRef = useRef<Group>(null);
  const { x, z, yaw } = entry(b);
  const label = CAMPUS_LABELS.find((l) => l.buildingId === b.id && !l.roomId)?.text ?? b.name;
  const width = b.maxX - b.minX, depth = b.maxZ - b.minZ;
  useFrame(({ camera }) => {
    if (!interiorRef.current) return;
    const p = camera.position;
    // Keep the interior visible on approach, but skip all furniture and signage of distant buildings.
    interiorRef.current.visible = p.x >= b.minX - 12 && p.x <= b.maxX + 12 && p.z >= b.minZ - 12 && p.z <= b.maxZ + 12;
  });
  return (
    <group name={"BLDG_" + b.id}>
      <PaintedMesh geometry={shell} />
      <Sign text={label.toUpperCase()} position={[x + Math.sin(yaw) * 1.463, 3.899, z + Math.cos(yaw) * 1.463]}
        yaw={yaw} width={5.449} height={0.859} color={blue} />
      <group ref={interiorRef}>
        <mesh position={[(b.minX + b.maxX) / 2, 0.011, (b.minZ + b.maxZ) / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[width, depth]} />
          <meshStandardMaterial map={getProceduralTexture("tileFloor", { repeatX: width / 4, repeatY: depth / 4 })} />
        </mesh>
        <PaintedMesh geometry={rooms} />
        {b.rooms.filter((r) => r.kind !== "HALLWAY").map((room) => {
          const sign = roomSign(room, b);
          return <Sign key={room.id} text={room.label} color={room.kind === "INFIRMARY" ? clinic : ink}
            position={[sign.x + Math.sin(sign.yaw) * 0.052, 3.108, sign.z + Math.cos(sign.yaw) * 0.052]}
            yaw={sign.yaw} width={3.38} height={0.592} />;
        })}
        {b.rooms.some((room) => room.kind === "INFIRMARY") && <Infirmary />}
      </group>
    </group>
  );
});
