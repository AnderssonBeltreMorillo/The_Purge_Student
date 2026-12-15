import { useEffect, useMemo, useRef } from "react";
import { CanvasTexture, InstancedMesh, Object3D, SRGBColorSpace } from "three";
import { CAMPUS_BUILDINGS, CAMPUS_LABELS, MAP_BOUNDS, SPAWN_PLAYER_POINTS, ZONE_INFIRMARY_ED2 } from "@purge/shared";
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
  const texture = useMemo(() => makeLabelTexture(text, bg, fg), [text, bg, fg]);
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial map={texture} transparent />
    </mesh>
  );
}

function Ground(): React.JSX.Element {
  const w = MAP_BOUNDS.max.x - MAP_BOUNDS.min.x;
  const d = MAP_BOUNDS.max.z - MAP_BOUNDS.min.z;
  const cx = (MAP_BOUNDS.min.x + MAP_BOUNDS.max.x) / 2;
  const cz = (MAP_BOUNDS.min.z + MAP_BOUNDS.max.z) / 2;
  return (
    <group>
      {/* Césped base */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, -0.02, cz]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#5f8f5b" />
      </mesh>
      {/* Plazoleta central */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.005, -20]} receiveShadow>
        <planeGeometry args={[70, 28]} />
        <meshStandardMaterial color="#b8b8b2" />
      </mesh>
      {/* Camino entre edificios */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-18, -0.003, 10]} receiveShadow>
        <planeGeometry args={[10, 70]} />
        <meshStandardMaterial color="#c7c7c1" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[18, -0.003, 10]} receiveShadow>
        <planeGeometry args={[10, 70]} />
        <meshStandardMaterial color="#c7c7c1" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.003, 35]} receiveShadow>
        <planeGeometry args={[120, 8]} />
        <meshStandardMaterial color="#c7c7c1" />
      </mesh>
    </group>
  );
}

function BuildingsFloors(): React.JSX.Element {
  return (
    <group>
      {CAMPUS_BUILDINGS.map((b) => {
        const w = b.maxX - b.minX;
        const d = b.maxZ - b.minZ;
        const cx = (b.minX + b.maxX) / 2;
        const cz = (b.minZ + b.maxZ) / 2;
        return (
          <group key={b.id}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.01, cz]} receiveShadow>
              <planeGeometry args={[w - 0.4, d - 0.4]} />
              <meshStandardMaterial color="#e7e5e4" />
            </mesh>
            {/* Pasillo interior */}
            {b.hallway && (
              <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(b.hallway.minX + b.hallway.maxX) / 2, 0.015, (b.hallway.minZ + b.hallway.maxZ) / 2]} receiveShadow>
                <planeGeometry args={[b.hallway.maxX - b.hallway.minX, b.hallway.maxZ - b.hallway.minZ]} />
                <meshStandardMaterial color="#f5f5f4" />
              </mesh>
            )}
            {/* Acento azul ITLA en franja frontal */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.02, b.minZ + 0.35]} receiveShadow>
              <planeGeometry args={[Math.min(w - 1, 10), 0.6]} />
              <meshStandardMaterial color="#0B3D91" />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

function InstancedDecor(): React.JSX.Element {
  const treeRef = useRef<InstancedMesh>(null);
  const trunkRef = useRef<InstancedMesh>(null);
  const benchRef = useRef<InstancedMesh>(null);

  const trees = useMemo(() => {
    const pts: Array<[number, number, number]> = [];
    const xs = [-55, -48, -40, -32, -24, -16, -8, 8, 16, 24, 32, 40, 48, 55];
    for (const x of xs) { pts.push([x, 0, -42]); pts.push([x, 0, 62]); }
    for (const z of [-35, -20, 10, 35, 55]) { pts.push([-55, 0, z]); pts.push([55, 0, z]); }
    // plaza trees
    pts.push([-25,0,-25],[25,0,-25],[-10,0,-40],[10,0,-40],[0,0,-45]);
    return pts;
  }, []);

  const benches = useMemo(() => ([
    [-15,0,-24],[15,0,-24],[-30,0,34],[30,0,34],[0,0,-18],[-45,0,35],[45,0,35]
  ] as Array<[number, number, number]>), []);

  useEffect(() => {
    const dummy = new Object3D();
    if (trunkRef.current) {
      trees.forEach((p, i) => { dummy.position.set(p[0], 0.9, p[2]); dummy.rotation.set(0,0,0); dummy.scale.set(1,1,1); dummy.updateMatrix(); trunkRef.current!.setMatrixAt(i, dummy.matrix); });
      trunkRef.current.instanceMatrix.needsUpdate = true;
    }
    if (treeRef.current) {
      trees.forEach((p, i) => { dummy.position.set(p[0], 2.4, p[2]); dummy.rotation.set(0,0,0); dummy.scale.set(1,1,1); dummy.updateMatrix(); treeRef.current!.setMatrixAt(i, dummy.matrix); });
      treeRef.current.instanceMatrix.needsUpdate = true;
    }
    if (benchRef.current) {
      benches.forEach((p, i) => { dummy.position.set(p[0], 0.25, p[2]); dummy.rotation.set(0, (i % 2) * Math.PI / 2, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); benchRef.current!.setMatrixAt(i, dummy.matrix); });
      benchRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [trees, benches]);

  return (
    <group>
      <instancedMesh ref={trunkRef} args={[undefined, undefined, trees.length]} castShadow>
        <cylinderGeometry args={[0.18, 0.22, 1.8, 6]} />
        <meshStandardMaterial color="#7c4a2d" />
      </instancedMesh>
      <instancedMesh ref={treeRef} args={[undefined, undefined, trees.length]} castShadow>
        <coneGeometry args={[1.1, 2.8, 7]} />
        <meshStandardMaterial color="#2f7d32" />
      </instancedMesh>
      <instancedMesh ref={benchRef} args={[undefined, undefined, benches.length]} castShadow receiveShadow>
        <boxGeometry args={[1.8, 0.5, 0.7]} />
        <meshStandardMaterial color="#8d6e63" />
      </instancedMesh>
    </group>
  );
}

function SpawnMarkers(): React.JSX.Element {
  return (
    <group name="SPAWN_PLAYER_MARKERS">
      {SPAWN_PLAYER_POINTS.map((p, i) => (
        <mesh key={`SPAWN_PLAYER_${i}`} position={[p.x, 0.03, p.z]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.2, 0.35, 16]} />
          <meshBasicMaterial color="#22d3ee" transparent opacity={0.55} />
        </mesh>
      ))}
    </group>
  );
}

function RoomFurniture(): React.JSX.Element {
  const deskRef = useRef<InstancedMesh>(null);
  const positions = useMemo(() => {
    const pts: Array<[number, number, number, number]> = []; // x,y,z,rotY
    for (const b of CAMPUS_BUILDINGS) {
      for (const r of b.rooms) {
        const cx = (r.minX + r.maxX) / 2;
        const cz = (r.minZ + r.maxZ) / 2;
        // two desks/tables per room (decorative)
        pts.push([cx - 1.2, 0.42, cz - 0.8, 0]);
        pts.push([cx + 1.2, 0.42, cz + 0.8, 0]);
      }
    }
    return pts;
  }, []);
  useEffect(() => {
    if (!deskRef.current) return;
    const dummy = new Object3D();
    positions.forEach((p, i) => {
      dummy.position.set(p[0], p[1], p[2]);
      dummy.rotation.set(0, p[3], 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      deskRef.current!.setMatrixAt(i, dummy.matrix);
    });
    deskRef.current.instanceMatrix.needsUpdate = true;
  }, [positions]);
  return (
    <instancedMesh ref={deskRef} args={[undefined, undefined, positions.length]} castShadow receiveShadow>
      <boxGeometry args={[1.2, 0.8, 0.7]} />
      <meshStandardMaterial color="#a9744f" />
    </instancedMesh>
  );
}

function BuildingSigns(): React.JSX.Element {
  return (
    <group>
      {CAMPUS_LABELS.map((l, i) => {
        const isBuilding = l.roomId === null;
        const up = l.text.toUpperCase();
        const isInf = up.includes("ENFERMER");
        const isBath = up.includes("BAÑO") || up.includes("BANO");
        const bg = isInf ? "#b91c1c" : isBuilding ? "#0B3D91" : isBath ? "#475569" : "#334155";
        const width = isBuilding ? 4.2 : l.text.length > 10 ? 2.6 : 1.8;
        return (
          <ZoneLabel
            key={`${l.buildingId}-${l.roomId ?? "main"}-${i}`}
            text={l.text}
            position={[l.x, l.y, l.z]}
            width={width}
            height={isBuilding ? 0.7 : 0.45}
            bg={bg}
          />
        );
      })}
      {/* Marcador entrada principal visual */}
      <ZoneLabel text="ITLA - PLAZOLETA" position={[0, 3.2, -28]} width={4.5} height={0.7} bg="#0B3D91" />
    </group>
  );
}

export function CampusScene(): React.JSX.Element {
  const infirmaryCenter: [number, number, number] = [
    (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2,
    0.03,
    (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2,
  ];

  return (
    <group name="CAMPUS_ITLA">
      <color attach="background" args={["#9ec5ea"]} />
      <fog attach="fog" args={["#9ec5ea", 70, 180]} />
      <ambientLight intensity={0.7} />
      <hemisphereLight args={["#dbeafe", "#6b7c5f", 0.75]} />
      <directionalLight
        position={[30, 45, 15]}
        intensity={1.35}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
      />

      <Ground />
      <BuildingsFloors />
      <WorldColliders />
      <InstancedDecor />
      <RoomFurniture />
      <SpawnMarkers />
      <BuildingSigns />
      <CorpsesLayer />
      <WorldItemsLayer />

      {/* Marcador de enfermería */}
      <mesh position={infirmaryCenter} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.8, 1.1, 24]} />
        <meshBasicMaterial color="#ef4444" transparent opacity={0.45} />
      </mesh>
    </group>
  );
}
