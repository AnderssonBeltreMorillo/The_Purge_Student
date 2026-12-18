import { useMemo } from "react";
import { CanvasTexture, SRGBColorSpace } from "three";
import {
  CAMPUS_BUILDINGS,
  CAMPUS_LABELS,
  MAP_BOUNDS,
  ZONE_INFIRMARY_ED2,
  type CampusBuildingDef,
} from "@purge/shared";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { WorldColliders } from "./WorldColliders";
import { WorldItemsLayer } from "./WorldItemsLayer";
import { CorpsesLayer } from "./CorpsesLayer";

function makeLabelTexture(text: string, bg = "#0B3D91", fg = "#ffffff"): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    ctx.fillStyle = fg;
    ctx.font = "bold 44px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text.slice(0, 32), canvas.width / 2, canvas.height / 2);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function ZoneLabel({ text, position, width = 3.2, bg = "#0B3D91" }: { text: string; position: [number, number, number]; width?: number; bg?: string }): React.JSX.Element {
  const tex = useMemo(() => makeLabelTexture(text, bg), [text, bg]);
  return (
    <mesh position={position}>
      <planeGeometry args={[width, width * 0.25]} />
      <meshBasicMaterial map={tex} transparent />
    </mesh>
  );
}

function Road({ w, d, x, z, color = "#4b5563" }: { w: number; d: number; x: number; z: number; color?: string }): React.JSX.Element {
  return (
    <mesh position={[x, 0.01, z]} receiveShadow>
      <boxGeometry args={[w, 0.02, d]} />
      <meshStandardMaterial color={color} roughness={0.95} />
    </mesh>
  );
}

function Roundabout({ x, z, label }: { x: number; z: number; label: string }): React.JSX.Element {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <ringGeometry args={[3.5, 6.5, 40]} />
        <meshStandardMaterial color="#6b7280" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[3.2, 32]} />
        <meshStandardMaterial color="#4d7c4f" roughness={1} />
      </mesh>
      <mesh position={[0, 0.6, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[2.8, 3.0, 1.2, 20]} />
        <meshStandardMaterial color="#7a8f63" roughness={0.95} />
      </mesh>
      <ZoneLabel text={label} position={[0, 2.2, 0]} width={3.8} bg="#1e3a5f" />
    </group>
  );
}

function BuildingShell({ b }: { b: CampusBuildingDef }): React.JSX.Element {
  const concrete = getProceduralTexture("concreteWall", { repeatX: 2, repeatY: 1.2 });
  const floor = getProceduralTexture("tileFloor", { repeatX: 2, repeatY: 2 });
  const w = b.maxX - b.minX;
  const d = b.maxZ - b.minZ;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const wallH = b.id === "CANCHA" ? 2.5 : b.id === "FUT" ? 1.2 : 4.8;
  const wallT = b.id === "CANCHA" || b.id === "FUT" ? 0.25 : 0.35;
  const accent = b.id === "ED1" ? "#0B3D91" : b.id === "ED2" ? "#14532d" : b.id === "ED3" ? "#7c2d12" : b.id === "ED4" ? "#1e3a8a" : "#334155";

  // Entrance gap is rendered by not placing wall segment there (colliders already match)
  const e = b.entrance;
  const gap = e ? { side: e.side, centerX: e.centerX, centerZ: e.centerZ, width: e.width } : null;

  const WallSeg = ({ side }: { side: "north" | "south" | "west" | "east" }) => {
    const parts: Array<{ x: number; z: number; w: number; d: number }> = [];
    if (side === "north" || side === "south") {
      const z0 = side === "north" ? b.minZ + wallT / 2 : b.maxZ - wallT / 2;
      if (gap?.side === side && typeof gap.centerX === "number") {
        const g0 = gap.centerX - gap.width / 2;
        const g1 = gap.centerX + gap.width / 2;
        if (g0 > b.minX) parts.push({ x: (b.minX + g0) / 2, z: z0, w: g0 - b.minX, d: wallT });
        if (g1 < b.maxX) parts.push({ x: (g1 + b.maxX) / 2, z: z0, w: b.maxX - g1, d: wallT });
      } else {
        parts.push({ x: cx, z: z0, w, d: wallT });
      }
    } else {
      const x0 = side === "west" ? b.minX + wallT / 2 : b.maxX - wallT / 2;
      if (gap?.side === side && typeof gap.centerZ === "number") {
        const g0 = gap.centerZ - gap.width / 2;
        const g1 = gap.centerZ + gap.width / 2;
        if (g0 > b.minZ) parts.push({ x: x0, z: (b.minZ + g0) / 2, w: wallT, d: g0 - b.minZ });
        if (g1 < b.maxZ) parts.push({ x: x0, z: (g1 + b.maxZ) / 2, w: wallT, d: b.maxZ - g1 });
      } else {
        parts.push({ x: x0, z: cz, w: wallT, d });
      }
    }
    return (
      <group>
        {parts.map((p, i) => (
          <mesh key={`${b.id}-${side}-${i}`} position={[p.x, wallH / 2, p.z]} castShadow receiveShadow>
            <boxGeometry args={[p.w, wallH, p.d]} />
            <meshStandardMaterial map={concrete} color="#e5e7eb" roughness={0.82} />
          </mesh>
        ))}
      </group>
    );
  };

  const windowTint = "#93c5fd";
  const windows: Array<[number, number, number]> = [];
  for (let i = 0; i < Math.max(1, Math.floor(w / 4)); i++) {
    windows.push([b.minX + 2 + i * 4, 2.2, b.minZ + 0.18]);
    windows.push([b.minX + 2 + i * 4, 2.2, b.maxZ - 0.18]);
  }

  return (
    <group name={`BLDG_${b.id}`}>
      {/* Floor (top at y=0.02 max) */}
      <mesh position={[cx, 0.01, cz]} receiveShadow>
        <boxGeometry args={[w - 0.4, 0.02, d - 0.4]} />
        <meshStandardMaterial map={floor} color="#dde3ea" roughness={0.9} />
      </mesh>
      {/* Roof */}
      {b.id !== "CANCHA" && b.id !== "FUT" && (
        <mesh position={[cx, wallH + 0.12, cz]} castShadow receiveShadow>
          <boxGeometry args={[w + 0.3, 0.24, d + 0.3]} />
          <meshStandardMaterial color={accent} roughness={0.7} />
        </mesh>
      )}
      <WallSeg side="north" />
      <WallSeg side="south" />
      <WallSeg side="west" />
      <WallSeg side="east" />

      {/* Glass windows */}
      {b.id !== "CANCHA" && b.id !== "FUT" && windows.map((p, i) => (
        <mesh key={`${b.id}-win-${i}`} position={p as [number, number, number]}>
          <boxGeometry args={[1.2, 1.0, 0.06]} />
          <meshStandardMaterial color={windowTint} transparent opacity={0.35} roughness={0.1} metalness={0.1} />
        </mesh>
      ))}

      {/* Entrance sign */}
      {e && (
        <ZoneLabel
          text={`Entrada ${b.name}`}
          position={[e.side === "south" ? (e.centerX ?? cx) : e.side === "north" ? (e.centerX ?? cx) : e.side === "east" ? b.maxX + 0.2 : b.minX - 0.2, 2.6, e.side === "south" ? b.maxZ + 0.8 : e.side === "north" ? b.minZ - 0.8 : (e.centerZ ?? cz)]}
          width={3.2}
          bg={accent}
        />
      )}

      {/* Building name sign */}
      <ZoneLabel text={b.name} position={[cx, wallH + 0.7, cz]} width={Math.min(5.5, Math.max(3, w * 0.35))} bg={accent} />

      {/* Simple interior room labels / furniture markers */}
      {b.rooms.filter(r => r.kind !== "HALLWAY").slice(0, 8).map((r) => {
        const rx = (r.minX + r.maxX) / 2;
        const rz = (r.minZ + r.maxZ) / 2;
        return (
          <group key={r.id}>
            <ZoneLabel text={r.label} position={[rx, 2.3, rz]} width={2.2} bg="#334155" />
            {/* basic non-obstructive furniture visuals (desks) */}
            <mesh position={[rx, 0.42, rz]} castShadow receiveShadow>
              <boxGeometry args={[2.2, 0.08, 0.8]} />
              <meshStandardMaterial color="#a16207" roughness={0.75} />
            </mesh>
            <mesh position={[rx - 0.9, 0.2, rz]} castShadow>
              <boxGeometry args={[0.08, 0.4, 0.7]} />
              <meshStandardMaterial color="#78350f" />
            </mesh>
            <mesh position={[rx + 0.9, 0.2, rz]} castShadow>
              <boxGeometry args={[0.08, 0.4, 0.7]} />
              <meshStandardMaterial color="#78350f" />
            </mesh>
            {/* chair visual */}
            <mesh position={[rx, 0.25, rz + 1.0]} castShadow>
              <boxGeometry args={[0.5, 0.5, 0.5]} />
              <meshStandardMaterial color="#475569" roughness={0.8} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

function InfirmaryFloorMarker(): React.JSX.Element {
  const x = (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2;
  const z = (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2;
  const w = ZONE_INFIRMARY_ED2.max.x - ZONE_INFIRMARY_ED2.min.x;
  const d = ZONE_INFIRMARY_ED2.max.z - ZONE_INFIRMARY_ED2.min.z;
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[x, 0.015, z]}>
        <planeGeometry args={[w, d]} />
        <meshBasicMaterial color="#ef4444" transparent opacity={0.12} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[x, 0.018, z]}>
        <ringGeometry args={[0.8, 1.0, 28]} />
        <meshBasicMaterial color="#ef4444" transparent opacity={0.45} />
      </mesh>
      <ZoneLabel text="EnfermerÃ­a (Revive)" position={[x, 2.8, z]} width={3.2} bg="#991b1b" />
    </group>
  );
}

export function CampusScene(): React.JSX.Element {
  const grass = getProceduralTexture("grass", { repeatX: 18, repeatY: 18 });
  const concrete = getProceduralTexture("concreteWall", { repeatX: 8, repeatY: 8 });

  return (
    <group name="CAMPUS_SCENE">
      {/* Base terrain (top surface at y=0) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[MAP_BOUNDS.max.x - MAP_BOUNDS.min.x, MAP_BOUNDS.max.z - MAP_BOUNDS.min.z]} />
        <meshStandardMaterial map={grass} color="#7fa86a" roughness={1} />
      </mesh>

      {/* Roads / perimeter context */}
      <Road w={10} d={140} x={-63} z={0} color="#6b7280" /> {/* Av. Panamericana (oeste) */}
      <Road w={140} d={10} x={0} z={63} color="#6b7280" />   {/* ITLA Rd (sur) */}
      <Road w={140} d={10} x={0} z={-63} color="#6b7280" />  {/* C. CibernÃ©tico ITLA Rd (norte) */}
      {/* Entry road from Av. Panamericana to Rotonda ITLA */}
      <Road w={24} d={8} x={-46} z={45} color="#6b7280" />
      <Road w={8} d={20} x={-35} z={55} color="#6b7280" />

      <ZoneLabel text="Av. Panamericana" position={[-63, 2.5, 10]} width={4.2} bg="#374151" />
      <ZoneLabel text="ITLA Rd" position={[10, 2.5, 63]} width={3.2} bg="#374151" />
      <ZoneLabel text="C. CibernÃ©tico ITLA Rd" position={[-10, 2.5, -63]} width={5.2} bg="#374151" />

      <Roundabout x={-35} z={45} label="Rotonda ITLA" />
      <Roundabout x={42} z={46} label="Rotonda SE" />
      <Roundabout x={42} z={-46} label="Rotonda NE" />

      {/* Bus arrival marker at Rotonda ITLA */}
      <mesh position={[-50, 0.01, 50]} receiveShadow>
        <boxGeometry args={[6, 0.02, 10]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.9} />
      </mesh>
      <ZoneLabel text="Parada Bus / Llegada" position={[-50, 2.0, 50]} width={3.4} bg="#0f766e" />

      {/* Plazoleta central */}
      <mesh position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[8, 36]} />
        <meshStandardMaterial map={concrete} color="#d6dbe1" roughness={0.92} />
      </mesh>
      <ZoneLabel text="Plazoleta" position={[0, 2.2, 0]} width={3.0} bg="#1d4ed8" />

      {/* Buildings */}
      {CAMPUS_BUILDINGS.map((b) => <BuildingShell key={b.id} b={b} />)}
      <InfirmaryFloorMarker />

      {/* Extra zone labels from layout (if any) */}
      {CAMPUS_LABELS.filter((l) => ["Entrada Principal", "Cajero Banreservas"].includes(l.text)).map((l, i) => (
        <ZoneLabel key={`lbl-${i}`} text={l.text} position={[l.x, l.y, l.z]} width={2.8} bg="#0B3D91" />
      ))}

      {/* World items / corpses */}
      <WorldItemsLayer />
      <CorpsesLayer />

      {/* Colliders debug/logic mount (visual hidden) */}
      <group visible={false}>
        <WorldColliders />
      </group>
    </group>
  );
}
