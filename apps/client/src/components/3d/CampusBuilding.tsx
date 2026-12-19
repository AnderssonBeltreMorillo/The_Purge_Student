import { memo, useEffect, useMemo } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { getBuildingOutlinePoints, ZONE_INFIRMARY_ED2, type CampusBuildingDef } from "@purge/shared";
import { getPbrTextureSet } from "../../utils/pbrTextures";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { Sign } from "./LowPoly";

const C = {
  cream: "#f3ead8", cream2: "#efe4cf", glass: "#2f5a45", glass2: "#3e7a61",
  ink: "#23364f", blue: "#1a56a8", white: "#f7fbfd", floor: "#eef3f3",
  wood: "#6a4a2f", doorGlass: "#9bc7d8", red: "#d94a3a", metal: "#7c8ea2",
  yellow: "#e7c44a", orange: "#e58a2f", cyan: "#37b7c8", green: "#4f8a45",
};

type V3 = [number, number, number];

// (unused helper removed)

function useGeo<T extends THREE.BufferGeometry>(factory: () => T, deps: unknown[]) {
  const geo = useMemo(factory, deps);
  useEffect(() => () => geo.dispose(), [geo]);
  return geo;
}

// Contorno curvo idéntico al usado por los colliders físicos en `@purge/shared`.
function buildingOutline(w: number, d: number, cornerRadius = 3.2, arcSteps = 6): THREE.Vector2[] {
  return getBuildingOutlinePoints(w, d, cornerRadius, arcSteps).map((p) => new THREE.Vector2(p.x, p.z));
}

function isEntranceGap(
  mx: number,
  mz: number,
  w: number,
  d: number,
  entrances: ReadonlyArray<{ side: string; centerX?: number; centerZ?: number; width: number }>,
  depthMargin = 1.2,
  widthPadding = 0.25,
): boolean {
  return entrances.some((e) => {
    if (e.side === "west" || e.side === "east") {
      const ex = e.side === "west" ? -w / 2 : w / 2;
      return Math.abs(mx - ex) < depthMargin && Math.abs(mz - (e.centerZ ?? 0)) < e.width / 2 + widthPadding;
    }
    const ez = e.side === "north" ? -d / 2 : d / 2;
    return Math.abs(mz - ez) < depthMargin && Math.abs(mx - (e.centerX ?? 0)) < e.width / 2 + widthPadding;
  });
}

function makeFloorGeo(w: number, d: number) {
  const pts = buildingOutline(w - 0.5, d - 0.5, 3.0, 6);
  const shape = new THREE.Shape(pts);
  const geo = new THREE.ShapeGeometry(shape, 16);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function HedgeRing({
  w,
  d,
  entrances,
}: {
  w: number;
  d: number;
  entrances: ReadonlyArray<{ side: string; centerX?: number; centerZ?: number; width: number }>;
}) {
  const pts = useMemo(() => {
    const base = buildingOutline(w + 1.1, d + 1.1, 3.6, 5);
    const sampled: Array<{ x: number; z: number; angle: number }> = [];
    for (let i = 0; i < base.length; i += 1) {
      const a = base[i];
      const b = base[(i + 1) % base.length];
      const dx = b.x - a.x;
      const dz = b.y - a.y;
      const len = Math.hypot(dx, dz);
      const steps = Math.max(1, Math.round(len / 1.4));
      const angle = Math.atan2(dx, dz);
      for (let s = 0; s < steps; s += 1) {
        const t = (s + 0.5) / steps;
        const x = a.x + dx * t;
        const z = a.y + dz * t;
        if (isEntranceGap(x, z, w, d, entrances, 2.2, 0.9)) continue;
        sampled.push({ x, z, angle });
      }
    }
    return sampled;
  }, [w, d, entrances]);
  const count = pts.length;
  const geo = useGeo(() => new THREE.BoxGeometry(0.9, 0.55, 0.7), []);
  const flowerGeo = useGeo(() => new THREE.SphereGeometry(0.08, 6, 6), []);
  const ref = useMemo(() => {
    const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: C.green, roughness: 1 }), Math.max(1, count));
    const fm = new THREE.InstancedMesh(flowerGeo, new THREE.MeshStandardMaterial({ color: "#d84b5a", roughness: 0.8 }), Math.max(1, count));
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i += 1) {
      const p = pts[i];
      dummy.position.set(p.x, 0.28, p.z);
      dummy.rotation.set(0, p.angle, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      dummy.position.set(p.x, 0.58, p.z);
      dummy.updateMatrix();
      fm.setMatrixAt(i, dummy.matrix);
    }
    m.count = count;
    fm.count = count;
    m.instanceMatrix.needsUpdate = true;
    fm.instanceMatrix.needsUpdate = true;
    return { m, fm };
  }, [count, geo, flowerGeo, pts]);
  return <><primitive object={ref.m} /><primitive object={ref.fm} /></>;
}

function EntranceMark({ b }: { b: CampusBuildingDef }) {
  const e = b.entrance;
  if (!e) return null;
  const side = e.side;
  const yaw = side === "east" ? Math.PI / 2 : side === "west" ? -Math.PI / 2 : side === "north" ? Math.PI : 0;
  const x = e.centerX ?? (side === "east" ? b.maxX : b.minX);
  const z = e.centerZ ?? (side === "south" ? b.maxZ : b.minZ);
  const outX = Math.sin(yaw), outZ = Math.cos(yaw);
  const w = e.width;
  return (
    <group position={[x + outX * 0.5, 0, z + outZ * 0.5]} rotation={[0, yaw, 0]}>
      {/* canopy */}
      <mesh position={[0, 3.6, 0.8]} castShadow><boxGeometry args={[w + 2.2, 0.18, 1.8]} /><meshStandardMaterial color={C.blue} roughness={0.45} metalness={0.2} /></mesh>
      <mesh position={[0, 3.15, 1.6]}><boxGeometry args={[w + 2.2, 0.08, 0.2]} /><meshStandardMaterial color={C.white} /></mesh>
      {[-1,1].map(s => <mesh key={s} position={[s*(w/2+0.8),1.8,1.5]} castShadow><cylinderGeometry args={[0.1,0.12,3.6,10]} /><meshStandardMaterial color="#cfd8df" metalness={0.4} roughness={0.3} /></mesh>)}
      {/* open doorway side frames (no blocking center panel) */}
      {[-1, 1].map((s) => (
        <mesh key={`frame-${s}`} position={[s * (w / 2 - 0.12), 1.4, 0.05]}>
          <boxGeometry args={[0.16, 2.8, 0.18]} />
          <meshStandardMaterial color={C.ink} roughness={0.5} metalness={0.3} />
        </mesh>
      ))}
      <mesh position={[0, 2.82, 0.05]}>
        <boxGeometry args={[w, 0.18, 0.18]} />
        <meshStandardMaterial color={C.ink} roughness={0.5} metalness={0.3} />
      </mesh>
      {/* stairs hint next to central */}
      <group position={[w/2 + 1.4, 0, -0.4]}>
        <mesh position={[0,0.25,0]} castShadow><boxGeometry args={[1.6,0.5,2.2]} /><meshStandardMaterial color="#d8d4ca" /></mesh>
        <mesh position={[0,0.55, -0.2]} castShadow><boxGeometry args={[1.6,0.5,1.6]} /><meshStandardMaterial color="#d2cec3" /></mesh>
        <mesh position={[0,0.85,-0.4]} castShadow><boxGeometry args={[1.6,0.5,1.0]} /><meshStandardMaterial color="#cbc7bc" /></mesh>
      </group>
    </group>
  );
}

function BuildingSign({ b }: { b: CampusBuildingDef }) {
  const e = b.entrance; if (!e) return null;
  const side = e.side;
  const yaw = side === "east" ? Math.PI / 2 : side === "west" ? -Math.PI / 2 : side === "north" ? Math.PI : 0;
  const x = e.centerX ?? (side === "east" ? b.maxX : b.minX);
  const z = e.centerZ ?? (side === "south" ? b.maxZ : b.minZ);
  const outX = Math.sin(yaw), outZ = Math.cos(yaw);
  const shape = (b as any).shape || {};
  const accent = shape.accent === 'yellow' ? C.yellow : shape.accent === 'orange' ? C.orange : shape.accent === 'cyan' ? C.cyan : C.blue;
  const name = b.name === 'Edificio 1' ? 'EDIFICIO 1' : b.name === 'Edificio 2' ? 'EDIFICIO 2' : b.name === 'Edificio 3' ? 'EDIFICIO 3' : b.name === 'Edificio 4' ? 'EDIFICIO 4' : b.name.toUpperCase();
  return (
    <group position={[x + outX * 1.2, 0, z + outZ * 1.2]} rotation={[0, yaw, 0]}>
      {/* Main building sign mounted on fascia connected to canopy */}
      <mesh position={[0, 4.4, -0.58]} castShadow>
        <boxGeometry args={[5.0, 0.92, 1.05]} />
        <meshStandardMaterial color={C.ink} roughness={0.55} />
      </mesh>
      <Sign text={name} position={[0, 4.4, -0.04]} yaw={0} width={4.8} height={0.8} color={C.blue} />
      {shape.number && (
        <group position={[0, 6.25, -1.05]}>
          <mesh position={[0, 0, -0.08]} castShadow>
            <boxGeometry args={[1.54, 1.32, 0.16]} />
            <meshStandardMaterial color={C.ink} roughness={0.55} />
          </mesh>
          <Sign text={shape.number} position={[0, 0, 0.01]} yaw={0} width={1.4} height={1.2} color={C.blue} />
        </group>
      )}
      {/* side accent tower/frame */}
      <mesh position={[e.width/2 + 2.4, 3.2, -1.2]} castShadow>
        <boxGeometry args={[1.1, 6.4, 1.1]} />
        <meshStandardMaterial color={accent} roughness={0.45} metalness={0.15} />
      </mesh>
      {shape.number === '2' && (
        <group position={[-e.width/2 - 2.2, 5.1, -1.12]}>
          <mesh position={[0, 0, -0.08]} castShadow>
            <boxGeometry args={[3.56, 1.02, 0.16]} />
            <meshStandardMaterial color={C.ink} roughness={0.55} />
          </mesh>
          <Sign text="ITLA" position={[0, 0, 0.01]} yaw={0} width={3.4} height={0.9} color={C.blue} />
        </group>
      )}
      {shape.number === '3' && (
        <group position={[0, 2.2, 1.4]}>
          <mesh position={[0,0.8,0]} castShadow><boxGeometry args={[e.width+3.2, 0.12, 2.4]} /><meshStandardMaterial color="#b8dce8" transparent opacity={0.35} roughness={0.05} metalness={0.2} /></mesh>
          <mesh position={[0,0.2,1.1]} castShadow><cylinderGeometry args={[0.08,0.08,1.8,8]} /><meshStandardMaterial color="#9ab7c7" metalness={0.4} roughness={0.2} /></mesh>
          <mesh position={[0,1.1,0.6]}><circleGeometry args={[0.55, 20]} /><meshStandardMaterial color={C.blue} /></mesh>
          <Sign text="ITLA" position={[0,1.1,0.63]} yaw={0} width={0.9} height={0.35} color={C.blue} />
        </group>
      )}
      {shape.number === '4' && (
        <mesh position={[-e.width/2 - 2.8, 3.5, -1.8]} castShadow>
          <boxGeometry args={[1.3, 7, 1.3]} />
          <meshStandardMaterial color={C.cyan} roughness={0.35} metalness={0.2} />
        </mesh>
      )}
    </group>
  );
}

function RoomInteriors({ b }: { b: CampusBuildingDef }) {
  const rooms = b.rooms.filter(r => r.kind !== 'HALLWAY');
  const deskGeo = useGeo(() => new THREE.BoxGeometry(2.2, 0.08, 0.9), []);
  const legGeo = useGeo(() => new THREE.BoxGeometry(0.08, 0.75, 0.08), []);
  const chairGeo = useGeo(() => new THREE.BoxGeometry(0.48, 0.08, 0.48), []);
  const chairBackGeo = useGeo(() => new THREE.BoxGeometry(0.48, 0.45, 0.06), []);
  const monitorGeo = useGeo(() => new THREE.BoxGeometry(0.55, 0.34, 0.04), []);
  const doorGeo = useGeo(() => new THREE.BoxGeometry(1.05, 2.2, 0.08), []);
  const doorWinGeo = useGeo(() => new THREE.BoxGeometry(0.35, 0.45, 0.1), []);
  const rfidGeo = useGeo(() => new THREE.BoxGeometry(0.08, 0.14, 0.03), []);

  const deskMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#e8e1d3', roughness: 0.55 }), []);
  const legMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#666d75', roughness: 0.4, metalness: 0.4 }), []);
  const chairMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#2e63b8', roughness: 0.65 }), []);
  const monMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#1e1f24', roughness: 0.35, metalness: 0.2 }), []);
  const doorMat = useMemo(() => new THREE.MeshStandardMaterial({ color: C.wood, roughness: 0.7 }), []);
  const doorWinMat = useMemo(() => new THREE.MeshStandardMaterial({ color: C.doorGlass, transparent: true, opacity: 0.45, roughness: 0.1 }), []);
  const rfidMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#1a1a1a', roughness: 0.4, metalness: 0.3 }), []);

  const counts = { desk: 0, leg: 0, chair: 0, back: 0, mon: 0, door: 0, dwin: 0, rfid: 0 };
  const items: Array<{ kind: keyof typeof counts; pos: V3; rot?: V3; scale?: V3 }> = [];
  const add = (kind: keyof typeof counts, pos: V3, rot: V3=[0,0,0], scale: V3=[1,1,1]) => { items.push({kind,pos,rot,scale}); counts[kind]++; };

  for (const r of rooms) {
    const cx = (r.minX+r.maxX)/2;
    const w = r.maxX-r.minX, d=r.maxZ-r.minZ;
    const isAud = r.kind === 'AUDITORIUM';
    const isStairs = r.kind === 'STAIRS';
    // door at room center on hall-facing side approximation
    const doorX = cx; const doorZ = r.minZ + 0.1;
    if (!isStairs) {
      add('door',[doorX,1.1,doorZ]);
      add('dwin',[doorX,1.45,doorZ]);
      add('rfid',[doorX+0.65,1.1,doorZ+0.05]);
    }
    if (isAud) {
      // stage/screen
      // seats rows
      const rows = 3, cols = Math.max(3, Math.floor(w/1.2));
      for (let rr=0; rr<rows; rr++) for (let cc=0; cc<cols; cc++) {
        const x = r.minX + 0.8 + cc * ((w-1.6)/Math.max(1,cols-1));
        const z = r.minZ + 1.2 + rr * 1.1;
        add('chair',[x,0.28,z]); add('back',[x,0.55,z+0.2]);
      }
      continue;
    }
    if (isStairs) continue;
    // desks/chairs/monitors
    const deskRows = Math.max(1, Math.floor(d/2.2));
    const deskCols = Math.max(1, Math.floor(w/2.8));
    for (let rr=0; rr<deskRows; rr++) for (let cc=0; cc<deskCols; cc++) {
      const x = r.minX + 1.3 + cc * ((w-2.6)/Math.max(1,deskCols-1 || 1));
      const z = r.minZ + 1.2 + rr * 2.0;
      add('desk',[x,0.78,z]);
      add('leg',[x-0.95,0.38,z-0.35]); add('leg',[x+0.95,0.38,z-0.35]); add('leg',[x-0.95,0.38,z+0.35]); add('leg',[x+0.95,0.38,z+0.35]);
      add('chair',[x,0.28,z+0.85]); add('back',[x,0.55,z+1.05]);
      add('mon',[x,1.1,z-0.1]);
    }
  }

  function make(kind: keyof typeof counts, geo: THREE.BufferGeometry, mat: THREE.Material) {
    const n = counts[kind];
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1,n));
    const dummy = new THREE.Object3D();
    let i=0;
    for (const it of items) {
      if (it.kind !== kind) continue;
      dummy.position.set(...it.pos);
      dummy.rotation.set(...(it.rot||[0,0,0]));
      dummy.scale.set(...(it.scale||[1,1,1]));
      dummy.updateMatrix();
      mesh.setMatrixAt(i++, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = n;
    return mesh;
  }

  const meshes = useMemo(() => ({
    desk: make('desk', deskGeo, deskMat), leg: make('leg', legGeo, legMat),
    chair: make('chair', chairGeo, chairMat), back: make('back', chairBackGeo, chairMat),
    mon: make('mon', monitorGeo, monMat), door: make('door', doorGeo, doorMat),
    dwin: make('dwin', doorWinGeo, doorWinMat), rfid: make('rfid', rfidGeo, rfidMat),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [b.id]);

  return <group>{Object.values(meshes).map((m, idx) => <primitive key={idx} object={m} />)}</group>;
}

function AuditoriumExtras({ b }: { b: CampusBuildingDef }) {
  const auds = b.rooms.filter(r => r.kind === 'AUDITORIUM');
  return <group>
    {auds.map((r) => {
      const cx=(r.minX+r.maxX)/2, cz=(r.minZ+r.maxZ)/2, w=r.maxX-r.minX, d=r.maxZ-r.minZ;
      return <group key={r.id}>
        {/* stage */}
        <mesh position={[cx,0.2, r.minZ+0.8]} castShadow receiveShadow><boxGeometry args={[w-1.2,0.4,d*0.25]} /><meshStandardMaterial color="#7a5a3a" roughness={0.8} /></mesh>
        {/* screen */}
        <mesh position={[cx,2.0,r.minZ+0.25]}><boxGeometry args={[Math.min(4.5,w-1.5),2.2,0.08]} /><meshStandardMaterial color="#eef3f8" roughness={0.4} /></mesh>
        {/* 2nd level visible balcony/auditorium marker */}
        <mesh position={[cx,3.25,cz]} castShadow><boxGeometry args={[w-0.4,0.18,d-0.4]} /><meshStandardMaterial color="#d8d3c8" transparent opacity={0.55} /></mesh>
        <mesh position={[cx,4.2,r.minZ+0.25]}><boxGeometry args={[Math.min(3.8,w-1.8),1.8,0.08]} /><meshStandardMaterial color="#eef3f8" roughness={0.4} /></mesh>
      </group>;
    })}
  </group>;
}

function StairsAndSecondFloor({ b }: { b: CampusBuildingDef }) {
  const stairs = b.rooms.find(r => r.kind === 'STAIRS');
  const cx=(b.minX+b.maxX)/2, cz=(b.minZ+b.maxZ)/2;
  const w=b.maxX-b.minX, d=b.maxZ-b.minZ;
  const sCx = stairs ? (stairs.minX+stairs.maxX)/2 : cx;
  const sCz = stairs ? (stairs.minZ+stairs.maxZ)/2 : cz;
  return <group>
    {/* visible 2nd floor slab */}
    <mesh position={[cx,3.05,cz]} castShadow receiveShadow>
      <boxGeometry args={[w-1.8,0.16,d-1.8]} />
      <meshStandardMaterial color="#e8e6df" roughness={0.7} transparent opacity={0.42} />
    </mesh>
    {/* railing */}
    {[[0,d/2-1.2],[0,-d/2+1.2],[w/2-1.2,0],[-w/2+1.2,0]].map((p,i)=> (
      <mesh key={i} position={[cx+p[0],3.55,cz+p[1]]}>
        <boxGeometry args={[i<2?w-2.2:0.12,0.7,i<2?0.12:d-2.2]} />
        <meshStandardMaterial color="#a8bac8" transparent opacity={0.35} roughness={0.2} metalness={0.3} />
      </mesh>
    ))}
    {/* stairs (visible only, not walkable physics) */}
    {stairs && <group position={[sCx,0,sCz]}>
      {[0,1,2,3,4,5].map(i => (
        <mesh key={i} position={[0, 0.25 + i*0.45, -0.9 + i*0.35]} castShadow receiveShadow>
          <boxGeometry args={[2.2,0.22,0.45]} />
          <meshStandardMaterial color="#d2cdc2" roughness={0.75} />
        </mesh>
      ))}
      <mesh position={[1.2,1.5,0.1]}><boxGeometry args={[0.08,2.8,2.6]} /><meshStandardMaterial color="#9db3c6" metalness={0.3} roughness={0.3} /></mesh>
      <mesh position={[-1.2,1.5,0.1]}><boxGeometry args={[0.08,2.8,2.6]} /><meshStandardMaterial color="#9db3c6" metalness={0.3} roughness={0.3} /></mesh>
    </group>}
    {/* upper window strip suggestion */}
    <mesh position={[cx,4.7,cz]}><boxGeometry args={[w-2.2,0.08,d-2.2]} /><meshStandardMaterial color="#d7dce2" transparent opacity={0.15} /></mesh>
  </group>;
}

function RoomLabels({ b }: { b: CampusBuildingDef }) {
  return <group>
    {b.rooms.filter(r => r.kind !== 'HALLWAY').map((r) => {
      const x=(r.minX+r.maxX)/2, z=r.minZ+0.12;
      return <group key={r.id} position={[x,2.2,z]}>
        <mesh position={[0,0,0]}><boxGeometry args={[1.6,0.28,0.04]} /><meshStandardMaterial color={C.blue} roughness={0.5} /></mesh>
        <Sign text={r.label} position={[0,0,0.03]} yaw={0} width={1.5} height={0.22} color={C.blue} />
      </group>;
    })}
  </group>;
}

function InfirmaryGlow() {
  const { min, max } = ZONE_INFIRMARY_ED2;
  const ref = useMemo(() => ({ current: null as THREE.Mesh | null }), []);
  useFrame(({ clock }) => { if (ref.current) ref.current.scale.setScalar(1 + Math.sin(clock.elapsedTime*2)*0.04); });
  return <group position={[(min.x+max.x)/2,0.03,(min.z+max.z)/2]}>
    <mesh ref={ref} rotation={[-Math.PI/2,0,0]}> <ringGeometry args={[1.1,1.3,32]} /><meshBasicMaterial color="#26d8be" toneMapped={false} /></mesh>
    <pointLight position={[0,2.2,0]} color="#8fffe8" intensity={5} distance={6} />
  </group>;
}

function CurvedWallPanels({ w, d, entrances }: { w:number; d:number; entrances: Array<{side:string; centerX?:number; centerZ?:number; width:number}> }) {
  const geo = useGeo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const concrete = useMemo(() => getPbrTextureSet("concrete", 1, 2), []);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({
    color: C.cream,
    map: concrete.map,
    normalMap: concrete.normalMap,
    roughnessMap: concrete.roughnessMap,
    roughness: 0.82,
    metalness: 0.04,
  }), [concrete]);
  const glassMat = useMemo(() => new THREE.MeshPhysicalMaterial({
    color: "#2b5c4b",
    roughness: 0.06,
    metalness: 0.45,
    transparent: true,
    opacity: 0.76,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.6,
  }), []);
  const data = useMemo(() => {
    // Centerline inset by 0.225 m so the 0.45 m thick visual wall sits flush with [minX..maxX] x [minZ..maxZ] colliders.
    const pts = buildingOutline(w - 0.45, d - 0.45, 2.975, 6);
    const items: Array<{pos:V3; rot:V3; scale:V3; glass:boolean}> = [];
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b.x - a.x, dz = b.y - a.y;
      const totalLen = Math.hypot(dx, dz);
      if (totalLen < 0.05) continue;
      // Subdivide straight walls so entrance gaps carve cleanly without blocking doorways.
      const subSteps = Math.max(1, Math.ceil(totalLen / 1.0));
      const ang = Math.atan2(dx, dz);
      for (let s = 0; s < subSteps; s += 1) {
        const t0 = s / subSteps;
        const t1 = (s + 1) / subSteps;
        const mx = a.x + dx * ((t0 + t1) / 2);
        const mz = a.y + dz * ((t0 + t1) / 2);
        const len = totalLen / subSteps;
        if (isEntranceGap(mx, mz, w, d, entrances, 0.9, 0.05)) continue;
        items.push({ pos: [mx, 3.1, mz], rot: [0, ang, 0], scale: [0.45, 6.2, len + 0.04], glass: false });
        items.push({ pos: [mx, 1.75, mz], rot: [0, ang, 0], scale: [0.5, 1.4, len + 0.04], glass: true });
        items.push({ pos: [mx, 4.4, mz], rot: [0, ang, 0], scale: [0.5, 1.1, len + 0.04], glass: true });
      }
    }
    return items;
  }, [w, d, entrances]);
  const wallRef = useMemo(()=>{ const m=new THREE.InstancedMesh(geo,mat, Math.max(1,data.filter(i=>!i.glass).length)); const dm=new THREE.Object3D(); let k=0; for(const it of data){ if(it.glass) continue; dm.position.set(...it.pos); dm.rotation.set(...it.rot); dm.scale.set(...it.scale); dm.updateMatrix(); m.setMatrixAt(k++,dm.matrix);} m.count=k; m.instanceMatrix.needsUpdate=true; m.castShadow=true; m.receiveShadow=true; return m; },[data,geo,mat]);
  const glassRef = useMemo(()=>{ const m=new THREE.InstancedMesh(geo,glassMat, Math.max(1,data.filter(i=>i.glass).length)); const dm=new THREE.Object3D(); let k=0; for(const it of data){ if(!it.glass) continue; dm.position.set(...it.pos); dm.rotation.set(...it.rot); dm.scale.set(...it.scale); dm.updateMatrix(); m.setMatrixAt(k++,dm.matrix);} m.count=k; m.instanceMatrix.needsUpdate=true; return m; },[data,geo,glassMat]);
  return <group><primitive object={wallRef}/><primitive object={glassRef}/></group>;
}

export const CampusBuilding = memo(function CampusBuilding({ building: b }: { building: CampusBuildingDef }) {
  const w = b.maxX-b.minX, d=b.maxZ-b.minZ;
  const cx=(b.minX+b.maxX)/2, cz=(b.minZ+b.maxZ)/2;
  const roofGeo = useGeo(() => {
    const pts = buildingOutline(w + 0.4, d + 0.4, 3.3, 6);
    const shape = new THREE.Shape(pts);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.35, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2); geo.translate(0, 6.2, 0); return geo;
  }, [w, d]);
  const floorGeo = useGeo(() => makeFloorGeo(w,d), [w,d]);
  const floorTex = useMemo(() => getProceduralTexture("tileFloor", { repeatX: w/4, repeatY: d/4 }), [w,d]);
  const roofConcrete = useMemo(() => getPbrTextureSet("concrete", 4, 4), []);
  const shape: any = (b as any).shape || {};
  const showInfirmary = b.rooms.some(r => r.kind === 'INFIRMARY');
  const entrancesLocal = ((b as any).entrances || (b.entrance?[b.entrance]:[])).map((e:any)=>({
    ...e,
    centerX: e.centerX != null ? e.centerX - cx : undefined,
    centerZ: e.centerZ != null ? e.centerZ - cz : undefined,
  }));

  return (
    <group name={`BLDG_${b.id}`}>
      <group position={[cx,0,cz]}>
        <CurvedWallPanels w={w} d={d} entrances={entrancesLocal} />
        <mesh geometry={roofGeo} castShadow receiveShadow>
          <meshStandardMaterial
            color="#dfd9ce"
            map={roofConcrete.map}
            normalMap={roofConcrete.normalMap}
            roughnessMap={roofConcrete.roughnessMap}
            roughness={0.8}
          />
        </mesh>
        <mesh geometry={floorGeo} position={[0,0.02,0]} receiveShadow>
          <meshStandardMaterial map={floorTex} color="#f4f8f8" roughness={0.35} metalness={0.05} />
        </mesh>
        <mesh position={[0,3.05,0]} receiveShadow>
          <boxGeometry args={[w-2.2,0.12,d-2.2]} />
          <meshStandardMaterial color="#eceae4" roughness={0.8} transparent opacity={0.25} />
        </mesh>
        <HedgeRing w={w} d={d} entrances={entrancesLocal} />
      </group>

      <EntranceMark b={b} />
      <BuildingSign b={b} />
      <StairsAndSecondFloor b={b} />
      <RoomInteriors b={b} />
      <AuditoriumExtras b={b} />
      <RoomLabels b={b} />
      {showInfirmary && <InfirmaryGlow />}

      {shape.number === '4' && (
        <mesh position={[cx + w/2 - 1.8, 3.5, cz - d/2 + 1.2]} castShadow>
          <boxGeometry args={[1.6, 7.2, 1.6]} />
          <meshStandardMaterial color={C.yellow} transparent opacity={0.35} roughness={0.1} metalness={0.2} />
        </mesh>
      )}
    </group>
  );
});
