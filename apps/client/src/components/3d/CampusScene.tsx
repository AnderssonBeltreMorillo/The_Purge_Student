import { useEffect, useMemo } from "react";
import { CanvasTexture, SRGBColorSpace } from "three";
import { CAMPUS_BUILDINGS, CAMPUS_COLLIDERS, CAMPUS_LABELS, MAP_BOUNDS, SPAWN_PLAYER_POINTS, ZONE_INFIRMARY_ED2, type AABB } from "@purge/shared";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { WorldColliders } from "./WorldColliders";
import { WorldItemsLayer } from "./WorldItemsLayer";
import { CorpsesLayer } from "./CorpsesLayer";

function makeLabelTexture(text: string, bg = "#0B3D91", fg = "#ffffff"): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    ctx.fillStyle = fg;
    ctx.font = "bold 48px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text.slice(0, 28), canvas.width / 2, canvas.height / 2);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function ZoneLabel({ text, position, rotation = [0, 0, 0], width = 2.2, height = 0.55, bg, fg }: {
  text: string;
  position: [number, number, number];
  rotation?: [number, number, number];
  width?: number;
  height?: number;
  bg?: string;
  fg?: string;
}): React.JSX.Element {
  const tex = useMemo(() => makeLabelTexture(text, bg, fg), [text, bg, fg]);
  useEffect(() => () => { tex.dispose(); }, [tex]);
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial map={tex} transparent />
    </mesh>
  );
}

function getAabbSize(box: AABB): { w: number; h: number; d: number; cx: number; cy: number; cz: number } {
  const w = box.max.x - box.min.x;
  const h = box.max.y - box.min.y;
  const d = box.max.z - box.min.z;
  return { w, h, d, cx: box.min.x + w / 2, cy: box.min.y + h / 2, cz: box.min.z + d / 2 };
}

function BuildingColliderMesh({ box }: { box: AABB }): React.JSX.Element {
  const { w, h, d, cx, cy, cz } = getAabbSize(box);
  const isPerimeter = box.id.startsWith("COLLIDER_PERIMETER");
  const isDesk = box.id.includes("DESK") || box.id.includes("BED");
  // Perimeter walls: low concrete barriers (visual only; collider data unchanged)
  if (isPerimeter) {
    const tex = getProceduralTexture("concreteWall", { repeatX: Math.max(1, w / 4), repeatY: 1 });
    return (
      <mesh position={[cx, cy, cz]} castShadow receiveShadow>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial map={tex} color="#c7ced6" roughness={0.92} metalness={0.04} />
      </mesh>
    );
  }
  if (isDesk) {
    return (
      <mesh position={[cx, cy, cz]} castShadow receiveShadow>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color="#8b5e3c" roughness={0.75} metalness={0.05} />
      </mesh>
    );
  }
  // Building facades/walls/interiors
  const tex = getProceduralTexture("concreteWall", { repeatX: Math.max(1, (w + d) / 6), repeatY: Math.max(1, h / 3) });
  return (
    <mesh position={[cx, cy, cz]} castShadow receiveShadow>
      <boxGeometry args={[w, h, d]} />
      <meshStandardMaterial map={tex} color="#d7dbe1" roughness={0.88} metalness={0.04} />
    </mesh>
  );
}

function InfirmaryFloorMarker(): React.JSX.Element {
  const w = ZONE_INFIRMARY_ED2.max.x - ZONE_INFIRMARY_ED2.min.x;
  const d = ZONE_INFIRMARY_ED2.max.z - ZONE_INFIRMARY_ED2.min.z;
  const cx = (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2;
  const cz = (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2;
  return (
    <group>
      <mesh position={[cx, 0.03, cz]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#ef4444" transparent opacity={0.14} roughness={0.6} />
      </mesh>
      <mesh position={[cx, 0.04, cz]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.7, 0.85, 24]} />
        <meshBasicMaterial color="#ef4444" transparent opacity={0.35} />
      </mesh>
    </group>
  );
}

function CampusFloor(): React.JSX.Element {
  const grass = getProceduralTexture("grass", { repeatX: 18, repeatY: 18 });
  const asphalt = getProceduralTexture("asphalt", { repeatX: 2, repeatY: 10 });
  const tile = getProceduralTexture("tileFloor", { repeatX: 2, repeatY: 2 });
  return (
    <group name="CAMPUS_FLOOR">
      {/* Grass base */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.06, 0]} receiveShadow>
        <planeGeometry args={[MAP_BOUNDS.max.x - MAP_BOUNDS.min.x, MAP_BOUNDS.max.z - MAP_BOUNDS.min.z]} />
        <meshStandardMaterial map={grass} color="#a8c98a" roughness={1} metalness={0} />
      </mesh>

      {/* Main concrete/asphalt circulation */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
        <planeGeometry args={[92, 110]} />
        <meshStandardMaterial map={asphalt} color="#9aa3ad" roughness={0.95} metalness={0.02} />
      </mesh>

      {/* Central plaza / walkway */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 6]} receiveShadow>
        <planeGeometry args={[36, 42]} />
        <meshStandardMaterial map={tile} color="#d7dbe2" roughness={0.85} metalness={0.03} />
      </mesh>

      {/* Walkway to Ed2 / infirmary */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[34, -0.01, -18]} receiveShadow>
        <planeGeometry args={[22, 16]} />
        <meshStandardMaterial map={tile} color="#d9dde3" roughness={0.85} metalness={0.03} />
      </mesh>

      {/* Perimeter subtle border (visual) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.015, 0]} receiveShadow>
        <ringGeometry args={[88, 92, 4]} />
        <meshStandardMaterial color="#7a8088" roughness={1} transparent opacity={0.0} />
      </mesh>
    </group>
  );
}

function BuildingShell({ id, name }: { id: string; name: string }): React.JSX.Element {
  const b = CAMPUS_BUILDINGS.find((x) => x.id === id);
  if (!b) return <></>;

  const w = b.maxX - b.minX;
  const d = b.maxZ - b.minZ;
  const h = id === "KIOSK" ? 4.2 : id === "ED3" ? 6.5 : 7.2;
  const x = (b.minX + b.maxX) / 2;
  const z = (b.minZ + b.maxZ) / 2;
  const floorTex = getProceduralTexture("tileFloor", { repeatX: Math.max(1, w / 3), repeatY: Math.max(1, d / 3) });
  const facadeZ = z + d / 2;
  const backZ = z - d / 2;
  const leftX = x - w / 2;
  const rightX = x + w / 2;

  // Window layout
  const windowRows = Math.max(1, Math.floor(h / 3.2));
  const windowColsFront = Math.max(2, Math.floor(w / 3.2));
  const windowColsSide = Math.max(2, Math.floor(d / 3.2));

  const windowsFront: React.JSX.Element[] = [];
  for (let row = 0; row < windowRows; row++) {
    for (let col = 0; col < windowColsFront; col++) {
      const wx = leftX + 1.4 + col * ((w - 2.8) / Math.max(1, windowColsFront - 1));
      const wy = 1.6 + row * 2.6;
      if (wy > h - 1.2) continue;
      windowsFront.push(
        <mesh key={`wf-${row}-${col}`} position={[wx, wy, facadeZ + 0.14]} castShadow>
          <boxGeometry args={[1.15, 1.5, 0.08]} />
          <meshStandardMaterial color="#8fd3ff" emissive="#6bb7ff" emissiveIntensity={0.18} roughness={0.12} metalness={0.25} transparent opacity={0.72} />
        </mesh>
      );
      windowsFront.push(
        <mesh key={`wff-${row}-${col}`} position={[wx, wy, facadeZ + 0.18]}>
          <boxGeometry args={[1.28, 1.64, 0.04]} />
          <meshStandardMaterial color="#2f5f9f" roughness={0.4} metalness={0.3} />
        </mesh>
      );
    }
  }

  const windowsSide: React.JSX.Element[] = [];
  for (const side of [-1, 1] as const) {
    const sx = side === -1 ? leftX - 0.14 : rightX + 0.14;
    for (let row = 0; row < windowRows; row++) {
      for (let col = 0; col < windowColsSide; col++) {
        const wz = backZ + 1.4 + col * ((d - 2.8) / Math.max(1, windowColsSide - 1));
        const wy = 1.6 + row * 2.6;
        if (wy > h - 1.2) continue;
        windowsSide.push(
          <mesh key={`ws-${side}-${row}-${col}`} position={[sx, wy, wz]} rotation={[0, Math.PI / 2, 0]} castShadow>
            <boxGeometry args={[1.0, 1.4, 0.08]} />
            <meshStandardMaterial color="#8fd3ff" emissive="#6bb7ff" emissiveIntensity={0.15} roughness={0.12} metalness={0.25} transparent opacity={0.68} />
          </mesh>
        );
      }
    }
  }

  return (
    <group name={`VIS_${id}`}>
      {/* Floor slab */}
      <mesh position={[x, 0.03, z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[w - 0.3, d - 0.3]} />
        <meshStandardMaterial map={floorTex} color="#dfe4ea" roughness={0.8} metalness={0.04} />
      </mesh>

      {/* Ceiling / roof cap */}
      <mesh position={[x, h + 0.12, z]} castShadow receiveShadow>
        <boxGeometry args={[w + 0.25, 0.24, d + 0.25]} />
        <meshStandardMaterial color="#cfd6de" roughness={0.7} metalness={0.08} />
      </mesh>

      {/* ITLA blue roof trim (cornice) */}
      <mesh position={[x, h - 0.18, z]} castShadow>
        <boxGeometry args={[w + 0.35, 0.35, d + 0.35]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.45} metalness={0.15} />
      </mesh>
      {/* Secondary trim stripe */}
      <mesh position={[x, 0.55, z]} castShadow receiveShadow>
        <boxGeometry args={[w + 0.12, 0.16, d + 0.12]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.5} metalness={0.12} />
      </mesh>


      {/* Entrance canopy */}
      <mesh position={[x, 2.8, facadeZ + 0.9]} castShadow receiveShadow>
        <boxGeometry args={[Math.min(6, w * 0.35), 0.2, 1.8]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.45} metalness={0.2} />
      </mesh>
      <mesh position={[x - Math.min(2.2, w * 0.12), 1.4, facadeZ + 1.55]} castShadow>
        <cylinderGeometry args={[0.1, 0.1, 2.8, 10]} />
        <meshStandardMaterial color="#d7dde5" roughness={0.5} metalness={0.2} />
      </mesh>
      <mesh position={[x + Math.min(2.2, w * 0.12), 1.4, facadeZ + 1.55]} castShadow>
        <cylinderGeometry args={[0.1, 0.1, 2.8, 10]} />
        <meshStandardMaterial color="#d7dde5" roughness={0.5} metalness={0.2} />
      </mesh>

      {/* Windows */}
      <group>{windowsFront}</group>
      <group>{windowsSide}</group>

      {/* Building sign (front) */}
      <ZoneLabel
        text={name}
        position={[x, Math.min(h - 0.8, 4.8), facadeZ + 0.2]}
        width={Math.min(5.5, Math.max(2.6, w * 0.35))}
        height={0.72}
      />
    </group>
  );
}

function PropTree({ position, scale = 1 }: { position: [number, number, number]; scale?: number }): React.JSX.Element {
  return (
    <group position={position} scale={scale}>
      <mesh position={[0, 0.9, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.16, 0.24, 1.8, 8]} />
        <meshStandardMaterial color="#6b4428" roughness={0.95} metalness={0.02} />
      </mesh>
      {/* Composite canopy (low-poly, varied greens) */}
      <mesh position={[0, 2.2, 0]} castShadow receiveShadow>
        <icosahedronGeometry args={[1.0, 0]} />
        <meshStandardMaterial color="#2f7a3a" roughness={1} metalness={0} flatShading />
      </mesh>
      <mesh position={[0.55, 2.55, 0.25]} castShadow>
        <icosahedronGeometry args={[0.72, 0]} />
        <meshStandardMaterial color="#3f9a4a" roughness={1} metalness={0} flatShading />
      </mesh>
      <mesh position={[-0.55, 2.45, -0.2]} castShadow>
        <icosahedronGeometry args={[0.68, 0]} />
        <meshStandardMaterial color="#266634" roughness={1} metalness={0} flatShading />
      </mesh>
      <mesh position={[0.1, 3.0, -0.25]} castShadow>
        <icosahedronGeometry args={[0.55, 0]} />
        <meshStandardMaterial color="#4caf5a" roughness={1} metalness={0} flatShading />
      </mesh>
    </group>
  );
}

function Bench({ position }: { position: [number, number, number] }): React.JSX.Element {
  return (
    <group position={position}>
      <mesh position={[0, 0.22, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.6, 0.12, 0.55]} />
        <meshStandardMaterial color="#8b5e3c" roughness={0.78} metalness={0.04} />
      </mesh>
      <mesh position={[0, 0.52, -0.22]} castShadow>
        <boxGeometry args={[1.6, 0.5, 0.1]} />
        <meshStandardMaterial color="#7a5235" roughness={0.8} />
      </mesh>
      <mesh position={[-0.65, 0.1, 0]} castShadow>
        <boxGeometry args={[0.1, 0.2, 0.45]} />
        <meshStandardMaterial color="#5b6470" roughness={0.5} metalness={0.5} />
      </mesh>
      <mesh position={[0.65, 0.1, 0]} castShadow>
        <boxGeometry args={[0.1, 0.2, 0.45]} />
        <meshStandardMaterial color="#5b6470" roughness={0.5} metalness={0.5} />
      </mesh>
    </group>
  );
}

function StreetLight({ position }: { position: [number, number, number] }): React.JSX.Element {
  return (
    <group position={position}>
      <mesh position={[0, 2.2, 0]} castShadow>
        <cylinderGeometry args={[0.08, 0.1, 4.4, 10]} />
        <meshStandardMaterial color="#5b6470" roughness={0.45} metalness={0.7} />
      </mesh>
      <mesh position={[0.45, 4.25, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.05, 0.05, 0.9, 8]} />
        <meshStandardMaterial color="#5b6470" roughness={0.45} metalness={0.7} />
      </mesh>
      <mesh position={[0.85, 4.15, 0]} castShadow>
        <boxGeometry args={[0.42, 0.16, 0.22]} />
        <meshStandardMaterial color="#dbe4ef" roughness={0.3} metalness={0.4} emissive="#fff2cc" emissiveIntensity={0.35} />
      </mesh>
    </group>
  );
}

function PlazaColumn({ position }: { position: [number, number, number] }): React.JSX.Element {
  return (
    <group position={position}>
      <mesh position={[0, 0.15, 0]} receiveShadow castShadow>
        <cylinderGeometry args={[0.42, 0.5, 0.3, 12]} />
        <meshStandardMaterial color="#cfd6de" roughness={0.8} />
      </mesh>
      <mesh position={[0, 1.55, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.24, 0.28, 2.8, 14]} />
        <meshStandardMaterial color="#e5e9ee" roughness={0.65} metalness={0.05} />
      </mesh>
      <mesh position={[0, 3.05, 0]} castShadow>
        <cylinderGeometry args={[0.42, 0.3, 0.3, 12]} />
        <meshStandardMaterial color="#1f5fa8" roughness={0.45} metalness={0.15} />
      </mesh>
    </group>
  );
}

export function CampusScene(): React.JSX.Element {
  const trees = useMemo(() => {
    // Mix deterministic + layout-flavored positions around campus
    const base: Array<[number, number, number]> = [
      [-34, 0, -30], [-42, 0, -18], [-48, 0, 6], [-40, 0, 24], [-28, 0, 40],
      [30, 0, 36], [42, 0, 18], [50, 0, -4], [44, 0, -30], [24, 0, -42],
      [-10, 0, -48], [8, 0, -46], [-18, 0, 46], [12, 0, 48], [0, 0, -52], [0, 0, 52],
      [-58, 0, -44], [58, 0, -44], [-58, 0, 44], [58, 0, 44],
      [-20, 0, 18], [20, 0, 18], [-16, 0, -6], [16, 0, -6],
    ];
    return base;
  }, []);

  const lightPoles: Array<[number, number, number]> = [
    [-18, 0, -28], [18, 0, -28], [-18, 0, 2], [18, 0, 2], [-18, 0, 28], [18, 0, 28],
    [-52, 0, -10], [52, 0, -10], [0, 0, -44], [0, 0, 44],
  ];

  const plazaColumns: Array<[number, number, number]> = [
    [-8, 0, 10], [8, 0, 10], [-8, 0, 22], [8, 0, 22],
  ];

  const spawnMarkers = SPAWN_PLAYER_POINTS.slice(0, 10);

  // Split colliders: render visually here (buildings/perimeter) while keeping WorldColliders logic/data intact but hidden.
  const visualColliders = CAMPUS_COLLIDERS;

  return (
    <group name="CAMPUS_SCENE">
      <CampusFloor />

      {/* Building geometry visuals (non-authoritative; colliders remain in shared + hidden WorldColliders) */}
      <group name="BUILDING_VISUALS">
        {visualColliders.map((box) => (
          <BuildingColliderMesh key={`vis-${box.id}`} box={box} />
        ))}
      </group>

      {/* Keep original collider component mounted/available but hide its meshes to avoid z-fighting.
          Source of truth for collisions remains CAMPUS_COLLIDERS in shared. */}
      <group visible={false}>
        <WorldColliders />
      </group>
      <InfirmaryFloorMarker />

      {/* Building shells/signs/windows (visual enhancement) */}
      <BuildingShell id="ED1" name="Edificio 1 (Académico)" />
      <BuildingShell id="ED2" name="Edificio 2 (Aulas/Admin)" />
      <BuildingShell id="ED3" name="Edificio 3" />
      <BuildingShell id="KIOSK" name="Kiosko / Cafetería" />

      {/* Plaza columns */}
      {plazaColumns.map((p, i) => <PlazaColumn key={`col-${i}`} position={p} />)}

      {/* Light poles */}
      {lightPoles.map((p, i) => <StreetLight key={`light-${i}`} position={p} />)}

      {/* Trees (composite low-poly) */}
      <group name="TREES">
        {trees.map((p, i) => (
          <PropTree key={`tree-${i}`} position={p} scale={0.85 + (i % 4) * 0.08} />
        ))}
      </group>

      {/* Props */}
      <group name="BENCHES">
        {[[-6, 0, 10], [6, 0, 10], [-6, 0, 24], [6, 0, 24], [-18, 0, -28], [18, 0, -28]].map((p, i) => (
          <Bench key={i} position={p as [number, number, number]} />
        ))}
      </group>

      <ZoneLabel text="Enfermería (Revive)" position={[42, 2.2, -10]} width={2.8} bg="#991b1b" />
      <ZoneLabel text="ZONA PURGA" position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]} width={10} height={2.2} bg="#7f1d1d" />
      {(() => { const k = CAMPUS_LABELS.find((l) => l.buildingId === "KIOSK" && l.roomId === null) ?? CAMPUS_LABELS.find((l) => l.buildingId === "KIOSK"); return k ? <ZoneLabel text="Cafetería" position={[k.x, 3.6, k.z + 2.5]} width={2.4} /> : null; })()}

      {spawnMarkers.map((s, i) => (
        <mesh key={`spawn-${i}`} position={[s.x, 0.03, s.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <ringGeometry args={[0.35, 0.5, 20]} />
          <meshStandardMaterial color={i === 0 ? "#22c55e" : "#0ea5e9"} emissive={i === 0 ? "#14532d" : "#0c4a6e"} emissiveIntensity={0.25} />
        </mesh>
      ))}

      <WorldItemsLayer />
      <CorpsesLayer />
    </group>
  );
}
