import { useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Group, MathUtils, PerspectiveCamera, TorusGeometry } from "three";
import { BUS_AISLE_WIDTH, BUS_INTERIOR_BOUNDS, BUS_SEATS, BUS_TRANSIT_DURATION_MS, ITEMS } from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { getProceduralTexture } from "../../utils/proceduralTextures";
import { getItemModel } from "./ItemModel";
import { MixamoAvatar, preloadMixamoAssets } from "./MixamoAvatar";
import { bake, PaintedMesh, Sign, useOwnedGeometry, type ModelBuilder } from "./LowPoly";
import { island, palm, streetlight } from "./StreetProps";

const sides = [-1, 1];
const blue = "#0c56b0";
const blueDark = "#093c80";
const navy = "#122949";
const charcoal = "#1f2c3d";
const steel = "#9eb5ca";
const chrome = "#d9e6f2";
const white = "#f4f8fc";
const amber = "#ffaa2b";
const redLight = "#e63e3c";
const trim = "#5cc3ee";
const halfWidth = BUS_INTERIOR_BOUNDS.max.x;
const nose = BUS_INTERIOR_BOUNDS.min.z;
const tail = BUS_INTERIOR_BOUNDS.max.z;
const length = tail - nose;
const floor = 0.34;

/** Asiento ergonómico compuesto: base tubular, cojín con borde redondeado, respaldo inclinado, apoyacabezas y apoyabrazos. */
function seat(m: ModelBuilder, color: string, accent: string) {
  // Pedestal metálico + anclajes al piso
  m.tube("#283754", [-0.16, -0.04, 0.04], 0.026, 0.032, 0.3, undefined, 8);
  m.tube("#283754", [0.16, -0.04, 0.04], 0.026, 0.032, 0.3, undefined, 8);
  m.box("#1c273b", [0, -0.18, 0.04], [0.42, 0.03, 0.28]);
  // Base y cojín principal + refuerzo frontal redondeado
  m.box(navy, [0, 0.095, 0.02], [0.56, 0.09, 0.52]);
  m.box(color, [0, 0.155, -0.01], [0.52, 0.085, 0.48]);
  m.tube(color, [0, 0.155, -0.245], 0.045, 0.045, 0.52, [0, 0, Math.PI / 2], 10);
  // Respaldo ergonómico con laterales suavizados
  m.box(navy, [0, 0.57, 0.22], [0.55, 0.82, 0.105], [0.095, 0, 0]);
  m.box(color, [0, 0.585, 0.155], [0.47, 0.72, 0.085], [0.095, 0, 0]);
  for (const s of sides) {
    m.tube(color, [s * 0.235, 0.575, 0.15], 0.045, 0.045, 0.72, [0.095, 0, 0], 8);
    // Apoyabrazos redondeados con soporte vertical
    m.box("#22324a", [s * 0.275, 0.27, 0.08], [0.032, 0.18, 0.04]);
    m.box(charcoal, [s * 0.275, 0.37, -0.01], [0.055, 0.042, 0.34]);
    m.tube(charcoal, [s * 0.275, 0.37, -0.18], 0.022, 0.022, 0.055, [0, 0, Math.PI / 2], 8);
  }
  // Franja decorativa + apoyacabezas moldeado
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

function wheel(m: ModelBuilder, x: number, z: number, side: number) {
  // Neumático ancho con hombro biselado, rin metálico y maza con birlos
  m.tube("#141b27", [x, 0.44, z], 0.45, 0.45, 0.31, [0, 0, Math.PI / 2], 20);
  m.tube("#202a3b", [x + side * 0.02, 0.44, z], 0.41, 0.41, 0.315, [0, 0, Math.PI / 2], 18);
  m.tube(chrome, [x + side * 0.03, 0.44, z], 0.26, 0.26, 0.33, [0, 0, Math.PI / 2], 16);
  m.tube("#4b5f78", [x + side * 0.04, 0.44, z], 0.21, 0.21, 0.335, [0, 0, Math.PI / 2], 14);
  m.tube(navy, [x + side * 0.05, 0.44, z], 0.105, 0.105, 0.35, [0, 0, Math.PI / 2], 10);
  for (let k = 0; k < 6; k += 1) {
    const a = (k * Math.PI * 2) / 6;
    m.tube(chrome, [x + side * 0.18, 0.44 + Math.cos(a) * 0.155, z + Math.sin(a) * 0.155], 0.016, 0.016, 0.035, [0, 0, Math.PI / 2], 6);
  }
}

function drawBus(m: ModelBuilder) {
  // Piso antideslizante + pasillo central con guías amarillas
  m.box(navy, [0, floor - 0.075, 0], [halfWidth * 2, 0.15, length]);
  m.box("#394d66", [0, floor + 0.005, 0], [BUS_AISLE_WIDTH, 0.01, length]);
  for (let i = 0; i < 18; i += 1) {
    m.box("#49607c", [0, floor + 0.011, nose + 0.4 + i * 0.45], [BUS_AISLE_WIDTH - 0.16, 0.004, 0.16]);
  }

  // Techo moldeado aerodinámico + unidad de A/C + rieles laterales redondeados
  m.box(white, [0, 2.63, 0], [halfWidth * 2 - 0.16, 0.11, length - 0.1]);
  m.box("#d8e4f0", [0, 2.71, 0], [3.35, 0.10, length - 0.45]);
  m.box("#c5d6e8", [0, 2.81, -0.3], [1.95, 0.17, 3.6]);
  m.box("#647a94", [0, 2.82, -0.3], [1.65, 0.12, 3.2]);
  for (const s of sides) {
    m.tube(white, [s * (halfWidth - 0.1), 2.63, 0], 0.11, 0.11, length - 0.15, [Math.PI / 2, 0, 0], 10);
    m.box(amber, [s * 1.45, 2.76, nose + 0.25], [0.16, 0.05, 0.08]);
    m.box(redLight, [s * 1.45, 2.76, tail - 0.25], [0.16, 0.05, 0.08]);
  }

  // Parte trasera moldeada: parachoques, luces compuestas, ventana trasera y puerta de servicio
  m.box("#dbe6f2", [0, 1.42, tail], [halfWidth * 2 - 0.1, 2.18, 0.14]);
  m.box(blue, [0, 1.24, tail + 0.075], [halfWidth * 2 - 0.08, 1.98, 0.06]);
  m.box(charcoal, [0, 0.34, tail + 0.13], [halfWidth * 2 + 0.04, 0.24, 0.16]);
  m.box(navy, [0, 1.56, tail + 0.108], [3.46, 1.0, 0.05]);
  m.box(navy, [0, 1.28, tail - 0.085], [0.98, 1.78, 0.052]);
  m.box("#284c78", [0, 1.65, tail - 0.12], [0.8, 0.78, 0.032]);
  // Rejilla de motor trasera
  for (let i = 0; i < 4; i += 1) {
    m.box(charcoal, [0, 0.56 + i * 0.085, tail + 0.12], [1.55, 0.036, 0.04]);
  }

  for (const s of sides) {
    const x = (halfWidth - 0.055) * s;
    // Borde amarillo de pasillo
    m.box(amber, [s * (BUS_AISLE_WIDTH / 2), floor + 0.012, 0], [0.04, 0.012, length]);
    // Faldón inferior + franjas deportivas ITLA + moldura protectora
    m.box(blueDark, [x, 0.42, 0], [0.17, 0.34, length]);
    m.box(blue, [x, 0.78, 0], [0.16, 0.62, length]);
    m.box(white, [x, 0.90, 0], [0.168, 0.32, length]);
    m.box(trim, [x, 0.63, 0], [0.175, 0.058, length]);
    m.box(charcoal, [x + s * 0.04, 0.52, 0], [0.04, 0.055, length - 0.4]);
    m.box(navy, [x, 1.15, 0], [0.185, 0.08, length]);
    // Franja superior y portaequipajes interior redondeado
    m.box(blue, [x, 2.38, 0], [0.155, 0.38, length]);
    m.box(white, [x - s * 0.18, 2.38, 0], [0.36, 0.18, length]);
    m.tube(steel, [x - s * 0.37, 2.34, 0], 0.025, 0.025, length - 0.3, [Math.PI / 2, 0, 0], 8);
    // Pasamanos superiores tubulares y lámparas LED cálidas
    m.tube(amber, [s * 0.62, 2.30, 0], 0.018, 0.018, length - 0.6, [Math.PI / 2, 0, 0], 8);
    m.box("#fffbd6", [s * 0.88, 2.55, 0], [0.11, 0.055, length - 0.7]);

    // Pilares de ventana + postes verticales de apoyo + agarraderas
    for (let i = 0; i <= 7; i += 1) {
      const z = nose + (i * length) / 7;
      m.box(navy, [x, 1.71, z], [0.125, 1.08, 0.115]);
      m.box(white, [x - s * 0.072, 1.70, z], [0.032, 1.06, 0.068]);
      if (i > 0 && i < 7) {
        m.tube(steel, [s * 0.62, 2.44, z], 0.016, 0.016, 0.28, undefined, 8);
        m.box(navy, [s * 0.62, 2.20, z - 0.18], [0.03, 0.16, 0.03]);
        m.shape(new TorusGeometry(0.075, 0.016, 6, 12), amber, [s * 0.62, 2.07, z - 0.18], [1, 1, 1]);
      }
      // Postes verticales suelo-techo intercalados junto al pasillo
      if (i === 2 || i === 5) {
        m.tube(amber, [s * 0.56, 1.32, z], 0.018, 0.018, 1.98, undefined, 8);
      }
    }

    // Luces traseras compuestas (freno + direccional + reversa)
    m.box(charcoal, [s * 1.66, 0.71, tail + 0.105], [0.42, 0.30, 0.04]);
    m.box(redLight, [s * 1.66, 0.76, tail + 0.122], [0.34, 0.12, 0.03]);
    m.box(amber, [s * 1.73, 0.63, tail + 0.122], [0.16, 0.08, 0.03]);
    m.box(white, [s * 1.56, 0.63, tail + 0.122], [0.13, 0.08, 0.03]);

    // Pasos de rueda moldeados y ruedas detalladas
    for (const z of [-2.75, 2.75]) {
      m.box(charcoal, [x + s * 0.06, 0.62, z], [0.07, 0.54, 1.06]);
      wheel(m, x, z, s);
    }
  }
}

/** Frente aerodinámico inclinado: parachoques, parrilla, faros, parabrisas con marco, limpiaparabrisas, espejos y cabina. */
function drawFront(m: ModelBuilder) {
  // Defensa delantera + placa ITLA
  m.box(charcoal, [0, 0.34, nose - 0.20], [3.96, 0.24, 0.18]);
  m.box(chrome, [0, 0.34, nose - 0.295], [1.95, 0.045, 0.03]);
  m.box(white, [0, 0.34, nose - 0.305], [0.46, 0.15, 0.02]);

  // Nariz frontal ligeramente inclinada (más orgánica que un cubo plano)
  m.box(blue, [0, 0.74, nose - 0.06], [3.92, 0.88, 0.28], [0.07, 0, 0]);
  m.box(white, [0, 0.94, nose - 0.20], [3.88, 0.22, 0.06], [0.07, 0, 0]);
  m.box(trim, [0, 0.81, nose - 0.205], [3.86, 0.045, 0.04], [0.07, 0, 0]);

  // Visera superior inclinada + pilares A redondeados + parteluz central
  m.box(navy, [0, 2.38, nose - 0.01], [3.92, 0.44, 0.24], [-0.12, 0, 0]);
  m.tube(navy, [0, 2.60, nose + 0.04], 0.11, 0.11, 3.84, [0, 0, Math.PI / 2], 10);
  m.box(navy, [0, 1.66, nose - 0.05], [0.065, 1.12, 0.11], [-0.14, 0, 0]);
  for (const s of sides) {
    m.tube(navy, [s * 1.93, 1.66, nose - 0.03], 0.075, 0.075, 1.16, [-0.14, 0, 0], 8);
    // Limpiaparabrisas
    m.box(charcoal, [s * 0.58, 1.24, nose - 0.14], [0.78, 0.028, 0.028], [0, 0, s * 0.12]);
  }

  // Parrilla delantera con lamas horizontales y logotipo central
  m.box(charcoal, [0, 0.62, nose - 0.205], [1.92, 0.36, 0.05]);
  for (let i = 0; i < 4; i += 1) {
    m.box(steel, [0, 0.50 + i * 0.08, nose - 0.235], [1.82, 0.03, 0.025]);
  }

  for (const s of sides) {
    // Faros compuestos (carcasa, óptica principal, direccional ámbar y luz antiniebla)
    m.box(charcoal, [s * 1.44, 0.69, nose - 0.20], [0.76, 0.25, 0.06]);
    m.box("#fff6c4", [s * 1.38, 0.70, nose - 0.235], [0.46, 0.17, 0.03]);
    m.box(amber, [s * 1.72, 0.70, nose - 0.235], [0.16, 0.17, 0.03]);
    m.tube("#fff8d6", [s * 1.54, 0.36, nose - 0.285], 0.06, 0.06, 0.04, [Math.PI / 2, 0, 0], 10);

    // Espejos retrovisores exteriores con brazos tubulares dobles
    m.tube(charcoal, [s * 2.08, 2.08, nose - 0.10], 0.02, 0.02, 0.42, [0, 0, Math.PI / 2], 8);
    m.tube(charcoal, [s * 2.08, 1.74, nose - 0.10], 0.02, 0.02, 0.42, [0, 0, Math.PI / 2], 8);
    m.box(charcoal, [s * 2.28, 1.91, nose - 0.12], [0.16, 0.48, 0.15]);
    m.box("#9fc5dc", [s * 2.28, 1.91, nose - 0.04], [0.13, 0.40, 0.025]);
  }

  // Cabina del conductor: tablero envolvente, cuadro de instrumentos, columna y volante con radios
  m.box("#263547", [-0.62, 0.96, nose + 0.34], [2.42, 0.44, 0.62]);
  m.box("#1a2533", [-1.05, 1.18, nose + 0.40], [0.85, 0.18, 0.26], [0.25, 0, 0]);
  m.box("#38bdf8", [-1.05, 1.19, nose + 0.535], [0.64, 0.10, 0.02], [0.25, 0, 0]);
  m.tube(charcoal, [-1.08, 1.10, nose + 0.58], 0.035, 0.045, 0.46, [0.75, 0, 0], 8);
  m.shape(new TorusGeometry(0.23, 0.028, 6, 18), navy, [-1.08, 1.26, nose + 0.74], [1, 1, 1], [-0.75, 0, 0]);
  m.box(steel, [-1.08, 1.26, nose + 0.74], [0.42, 0.032, 0.032], [-0.75, 0, 0]);
  m.tube(charcoal, [-0.52, 0.88, nose + 0.76], 0.014, 0.018, 0.36, [0.18, 0, 0], 6);
  m.orb(amber, [-0.52, 1.07, nose + 0.80], [0.06, 0.06, 0.06]);
}

const Chassis = memo(function Chassis({ transit }: { transit: boolean }) {
  const body = useOwnedGeometry(useMemo(() => bake(drawBus), []));
  const front = useOwnedGeometry(useMemo(() => bake(drawFront), []));
  return (
    <group name="ITLA_BUS">
      <PaintedMesh geometry={body} />
      <Sign text="ITLA   /   CAMPUS" position={[0, 2.212, tail - 0.16]} yaw={Math.PI} width={2.94} height={0.484} color={navy} ink="#8ef4ff" />
      <Sign text="ITLA" position={[0, 1.56, tail + 0.14]} width={1.68} height={0.74} color={navy} />
      {sides.map((s) => (
        <group key={s}>
          <Sign text="ITLA    •    TRANSPORTE ESTUDIANTIL" position={[s * (halfWidth + 0.036), 0.90, 0]} yaw={s * Math.PI / 2} width={4.07} height={0.30} color={white} ink={blue} />
          <mesh position={[s * (halfWidth - 0.06), 1.69, 0]}>
            <boxGeometry args={[0.017, 1.01, length]} />
            <meshPhysicalMaterial color="#5eb6e6" transparent opacity={0.18} roughness={0.12} metalness={0.2} depthWrite={false} />
          </mesh>
        </group>
      ))}
      {transit && (
        <>
          <PaintedMesh geometry={front} />
          <Sign text="ITLA    •    LA CALETA" position={[0, 2.38, nose - 0.14]} yaw={Math.PI} width={2.92} height={0.38} color={navy} ink="#ffe9a0" />
          <mesh position={[0, 1.66, nose - 0.06]} rotation={[-0.14, 0, 0]}>
            <boxGeometry args={[3.80, 1.08, 0.03]} />
            <meshPhysicalMaterial color="#5ca8d6" transparent opacity={0.34} roughness={0.1} metalness={0.25} depthWrite={false} />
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

  useEffect(() => {
    // Precarga todos los GLB, animaciones, geometrías de ítems y texturas del campus durante el lobby del bus.
    preloadMixamoAssets();
    for (const item of ITEMS) getItemModel(item.id);
    getProceduralTexture("tileFloor", { repeatX: 6, repeatY: 6 });
    getProceduralTexture("concreteWall", { repeatX: 2, repeatY: 2 });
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
