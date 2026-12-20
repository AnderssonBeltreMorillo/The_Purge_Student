import { useFrame, useThree } from "@react-three/fiber";
import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import {
  CatmullRomCurve3,
  Group,
  MathUtils,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Vector3,
} from "three";
import {
  BUS_DISEMBARK_STEP_MS,
  BUS_DISEMBARK_WALK_MS,
  BUS_DRIVE_DURATION_MS,
  BUS_ROUTE,
  BUS_SEATS,
  BUS_TRANSIT_DURATION_MS,
  ITLA_BUS_MODEL_URL,
  getSpawnPoint,
  type BusSeatDefinition,
} from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { purgeRoomClient, type PlayerSnapshot } from "../../network/ColyseusClient";
import { preloadCampusAndPropGlbs, useDracoGLTF } from "../../utils/gltfLoader";
import { CampusModels } from "./CampusScene";
import { MixamoAvatar, preloadMixamoAssets, type MixamoAnimState } from "./MixamoAvatar";

const BUS_INTERIOR_FLOOR_Y = 0.77;
const BUS_SEAT_PAD_Y = 1.225;
const BUS_WHEEL_RADIUS = 0.495;
const BUS_DOOR_VESTIBULE_Z = -4.52;
const BUS_DOOR_EXIT_X = 1.68;
const WHEEL_NAMES = ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"] as const;

interface BusRigParts {
  wheels: Object3D[];
  doorFront: Object3D | null;
  doorClosedRotY: number;
}

const ItlaBusModel = memo(function ItlaBusModel({
  partsRef,
}: {
  readonly partsRef: MutableRefObject<BusRigParts>;
}) {
  const gltf = useDracoGLTF(ITLA_BUS_MODEL_URL);
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);

  useLayoutEffect(() => {
    const wheels: Object3D[] = [];
    let doorFront: Object3D | null = null;
    scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
      if ((WHEEL_NAMES as readonly string[]).includes(obj.name)) {
        wheels.push(obj);
      } else if (obj.name === "Door_Front") {
        doorFront = obj;
      }
    });
    const foundDoor = doorFront as Object3D | null;
    partsRef.current = {
      wheels,
      doorFront: foundDoor,
      doorClosedRotY: foundDoor ? foundDoor.rotation.y : 0,
    };
  }, [scene, partsRef]);

  return <primitive object={scene} name="ITLA_BUS_GLB" dispose={null} />;
});

/** Calcula la trayectoria suave real del autobús ITLA: Calle ITLA.001 -> Primera Rotonda -> Parada E1/E2. */
function buildRealBusCurve(): CatmullRomCurve3 {
  const pts = BUS_ROUTE.entry.map((p) => new Vector3(p.x, p.y, p.z));
  return new CatmullRomCurve3(pts, false, "centripetal", 0.5);
}

/**
 * Evalúa la posición y orientación local-al-bus de un pasajero humano durante el desembarque
 * escalonado uno a uno: asiento -> pasillo central -> Door_Front -> explanada Bus_Stop_Plaza.
 */
function samplePolylineLocal(
  points: readonly Vector3[],
  t: number,
  outPos: Vector3,
): { yaw: number } {
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = points[i].distanceTo(points[i + 1]);
    segLengths.push(len);
    total += len;
  }
  if (total <= 1e-4) {
    outPos.copy(points[0]);
    return { yaw: 0 };
  }
  const targetDist = MathUtils.clamp(t, 0, 1) * total;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i += 1) {
    const len = segLengths[i];
    if (acc + len >= targetDist || i === segLengths.length - 1) {
      const localT = len > 1e-4 ? MathUtils.clamp((targetDist - acc) / len, 0, 1) : 1;
      outPos.lerpVectors(points[i], points[i + 1], localT);
      const dx = points[i + 1].x - points[i].x;
      const dz = points[i + 1].z - points[i].z;
      // En MixamoAvatar local, yaw = 0 mira hacia -Z -> atan2(-dx, -dz).
      const yaw = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(-dx, -dz) : 0;
      return { yaw };
    }
    acc += len;
  }
  outPos.copy(points[points.length - 1]);
  return { yaw: 0 };
}

/** Pasajero humano que permanece sentado en ruta y baja en su turno escalonado por `Door_Front`. */
const DisembarkingPassenger = memo(function DisembarkingPassenger({
  player,
  seat,
  mine,
  transit,
  fallbackOrder,
  elapsedMsRef,
  stopBusPos,
  stopBusYaw,
}: {
  readonly player: PlayerSnapshot;
  readonly seat: BusSeatDefinition;
  readonly mine: boolean;
  readonly transit: boolean;
  readonly fallbackOrder: number;
  readonly elapsedMsRef: MutableRefObject<number>;
  readonly stopBusPos: Vector3;
  readonly stopBusYaw: number;
}) {
  const groupRef = useRef<Group>(null);
  const animStateRef = useRef<MixamoAnimState | null>("seated");
  const tmpPos = useMemo(() => new Vector3(), []);

  const order = player.disembarkOrder >= 0 ? player.disembarkOrder : fallbackOrder;
  const startOffsetMs = BUS_DRIVE_DURATION_MS + order * BUS_DISEMBARK_STEP_MS;
  const finishOffsetMs = startOffsetMs + BUS_DISEMBARK_WALK_MS;

  // Convierte el punto final de spawn en Bus_Stop_Plaza a coordenadas locales del bus estacionado.
  const exitPath = useMemo(() => {
    const spawn = getSpawnPoint(order);
    const dx = spawn.x - stopBusPos.x;
    const dz = spawn.z - stopBusPos.z;
    const cos = Math.cos(stopBusYaw);
    const sin = Math.sin(stopBusYaw);
    // Inversa de rotateY(stopBusYaw): lx = dx*cos - dz*sin, lz = dx*sin + dz*cos
    const targetLocalX = dx * cos - dz * sin;
    const targetLocalZ = dx * sin + dz * cos;
    const clampedTargetX = MathUtils.clamp(targetLocalX, BUS_DOOR_EXIT_X + 0.8, 12.0);
    const clampedTargetZ = MathUtils.clamp(targetLocalZ, -10.0, 6.0);

    return [
      new Vector3(seat.position.x, BUS_INTERIOR_FLOOR_Y, seat.position.z - 0.06),
      new Vector3(0, BUS_INTERIOR_FLOOR_Y, seat.position.z - 0.06),
      new Vector3(0, BUS_INTERIOR_FLOOR_Y, BUS_DOOR_VESTIBULE_Z),
      new Vector3(BUS_DOOR_EXIT_X, 0.06, BUS_DOOR_VESTIBULE_Z),
      new Vector3(clampedTargetX, 0.06, clampedTargetZ),
    ];
  }, [order, seat.position.x, seat.position.z, stopBusPos.x, stopBusPos.z, stopBusYaw]);

  useFrame(() => {
    const grp = groupRef.current;
    if (!grp) return;
    if (!transit) {
      grp.position.set(seat.position.x, BUS_INTERIOR_FLOOR_Y, seat.position.z - 0.06);
      grp.rotation.set(0, seat.yaw, 0);
      animStateRef.current = "seated";
      return;
    }

    const elapsed = elapsedMsRef.current;
    if (elapsed < startOffsetMs) {
      grp.position.set(seat.position.x, BUS_INTERIOR_FLOOR_Y, seat.position.z - 0.06);
      grp.rotation.set(0, seat.yaw, 0);
      animStateRef.current = "seated";
      return;
    }

    if (elapsed >= finishOffsetMs) {
      const end = exitPath[exitPath.length - 1];
      grp.position.copy(end);
      // Mirar hacia el campus (-Z en mundo => local yaw = -stopBusYaw).
      grp.rotation.set(0, -stopBusYaw, 0);
      animStateRef.current = "idle";
      return;
    }

    const walkT = (elapsed - startOffsetMs) / BUS_DISEMBARK_WALK_MS;
    const { yaw } = samplePolylineLocal(exitPath, walkT, tmpPos);
    grp.position.copy(tmpPos);
    grp.rotation.set(0, yaw, 0);
    animStateRef.current = "walk";
  });

  return (
    <group ref={groupRef} position={[seat.position.x, BUS_INTERIOR_FLOOR_Y, seat.position.z - 0.06]}>
      <MixamoAvatar
        model={player.modelId}
        name={transit ? "" : player.displayName}
        isLocal={mine}
        state="seated"
        stateRef={animStateRef}
        outfitId={player.outfitId}
        clothingColor={player.clothingColor}
        hasBackpack={player.hasBackpack}
        item={player.handItemId}
        attackStyle={player.attackStyle}
        disableThrottle
      />
    </group>
  );
});

export function BusLobbyScene(): React.JSX.Element {
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const transit = useGameStore((s) => s.phase === "BUS_TRANSIT");
  const ends = useGameStore((s) => s.phaseEndsAt);
  const transitStartedAt = useGameStore((s) => s.busTransitStartedAt);

  // REGLA ESTRICTA FASE 5B: únicamente jugadores humanos viajan y desembarcan del bus (nunca NPCs).
  const humanPlayers = useMemo(() => players.filter((p) => !p.npcModel), [players]);
  const passengers = useMemo(
    () => new Map(humanPlayers.map((p) => [p.seatId, p])),
    [humanPlayers],
  );

  const busGroupRef = useRef<Group>(null);
  const partsRef = useRef<BusRigParts>({ wheels: [], doorFront: null, doorClosedRotY: 0 });
  const prevBusPos = useRef(new Vector3());
  const hasPrevPos = useRef(false);
  const wheelSpin = useRef(0);
  const doorOpenBlend = useRef(0);
  const elapsedMsRef = useRef(0);

  const curve = useMemo(() => buildRealBusCurve(), []);
  const curveStartPos = useMemo(() => curve.getPointAt(0), [curve]);
  const curveStartTan = useMemo(() => curve.getTangentAt(0).normalize(), [curve]);
  const startYaw = useMemo(() => Math.atan2(-curveStartTan.x, -curveStartTan.z), [curveStartTan]);
  const curveStopPos = useMemo(() => curve.getPointAt(1), [curve]);
  const curveStopTan = useMemo(() => curve.getTangentAt(0.999).normalize(), [curve]);
  const stopYaw = useMemo(() => Math.atan2(-curveStopTan.x, -curveStopTan.z), [curveStopTan]);

  const tmpPos = useMemo(() => new Vector3(), []);
  const tmpTan = useMemo(() => new Vector3(), []);
  const tmpCamPos = useMemo(() => new Vector3(), []);
  const tmpLookAt = useMemo(() => new Vector3(), []);
  const tmpLocal = useMemo(() => new Vector3(), []);

  const { camera, size } = useThree();
  const portrait = size.width / size.height < 1;

  useEffect(() => {
    preloadCampusAndPropGlbs();
    preloadMixamoAssets();
  }, []);

  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = transit ? (portrait ? 64 : 46) : (portrait ? 72 : 56);
    camera.updateProjectionMatrix();
  }, [camera, transit, portrait]);

  useFrame(({ clock }, delta) => {
    const bus = busGroupRef.current;
    if (!bus) return;
    const dt = Math.min(delta, 0.05);
    const { wheels, doorFront, doorClosedRotY } = partsRef.current;

    if (!transit) {
      elapsedMsRef.current = 0;
      bus.position.copy(curveStartPos);
      bus.rotation.set(0, startYaw, 0);
      hasPrevPos.current = false;
      doorOpenBlend.current = MathUtils.lerp(doorOpenBlend.current, 0.15, 1 - Math.exp(-5 * dt));
      if (doorFront) {
        doorFront.rotation.y = doorClosedRotY - doorOpenBlend.current * 1.1;
      }

      bus.updateMatrixWorld();
      const distance = Math.max(1.85, 2.05 / ((size.width / size.height) * (portrait ? 0.78 : 0.62)));
      const localCamZ = Math.max(-4.55, BUS_SEATS[0].position.z - distance);
      tmpLocal.set(0.035 * Math.sin(clock.elapsedTime * 0.45), 2.15, localCamZ);
      tmpCamPos.copy(tmpLocal).applyMatrix4(bus.matrixWorld);
      tmpLocal.set(0, 1.48, 0.55);
      tmpLookAt.copy(tmpLocal).applyMatrix4(bus.matrixWorld);
      camera.position.copy(tmpCamPos);
      camera.lookAt(tmpLookAt);
      return;
    }

    const now = Date.now() + useGameStore.getState().clockOffsetMs;
    const totalDuration = transitStartedAt > 0 && ends > transitStartedAt
      ? ends - transitStartedAt
      : BUS_TRANSIT_DURATION_MS;
    const elapsedMs = transitStartedAt > 0
      ? Math.max(0, now - transitStartedAt)
      : Math.max(0, totalDuration - (ends - now));
    elapsedMsRef.current = elapsedMs;

    // Fase A: recorrido Calle ITLA.001 -> Primera Rotonda -> parada en Bus_Stop_Plaza.
    const driveProgress = MathUtils.clamp(elapsedMs / BUS_DRIVE_DURATION_MS, 0, 1);
    const easedT = MathUtils.smoothstep(driveProgress, 0, 1);

    curve.getPointAt(easedT, tmpPos);
    curve.getTangentAt(Math.min(0.999, easedT), tmpTan).normalize();

    const busYaw = Math.atan2(-tmpTan.x, -tmpTan.z);
    bus.position.copy(tmpPos);
    bus.rotation.set(0, busYaw, 0);

    // Rotación física de las 4 ruedas (Wheel_FL/FR/RL/RR) proporcional al avance.
    if (hasPrevPos.current) {
      const moved = tmpPos.distanceTo(prevBusPos.current);
      wheelSpin.current -= moved / BUS_WHEEL_RADIUS;
      for (const w of wheels) {
        w.rotation.x = wheelSpin.current;
      }
    }
    prevBusPos.current.copy(tmpPos);
    hasPrevPos.current = true;

    // Fase B: apertura suave de Door_Front al frenar en Bus_Stop_Plaza.
    const doorTarget = elapsedMs >= BUS_DRIVE_DURATION_MS - 350 ? 1 : 0;
    doorOpenBlend.current = MathUtils.lerp(doorOpenBlend.current, doorTarget, 1 - Math.exp(-7 * dt));
    if (doorFront) {
      doorFront.rotation.y = doorClosedRotY - doorOpenBlend.current * 1.32;
    }

    // Cámara cinematográfica: sigue el bus y al detenerse enfoca Door_Front y el desembarque uno a uno.
    const disembarkBlend = MathUtils.smoothstep(elapsedMs, BUS_DRIVE_DURATION_MS - 600, BUS_DRIVE_DURATION_MS + 400);
    const orbit = MathUtils.lerp(0.65 + driveProgress * 1.55, 2.35, disembarkBlend);
    const camDist = MathUtils.lerp(portrait ? 16.5 : 13.5, portrait ? 13.5 : 10.8, disembarkBlend);
    const camHeight = MathUtils.lerp(3.2 + driveProgress * driveProgress * 5.2, 4.4, disembarkBlend);
    const worldAngle = busYaw + orbit;
    camera.position.set(
      tmpPos.x + Math.sin(worldAngle) * camDist,
      tmpPos.y + camHeight,
      tmpPos.z + Math.cos(worldAngle) * camDist,
    );
    // Desplaza el enfoque suavemente hacia la puerta delantera derecha (+X local, -Z local) durante la bajada.
    bus.updateMatrixWorld();
    tmpLocal.set(1.9 * disembarkBlend, 1.45, -3.6 * disembarkBlend);
    tmpLookAt.copy(tmpLocal).applyMatrix4(bus.matrixWorld);
    camera.lookAt(tmpLookAt);
  });

  return (
    <group name="BUS_LOBBY_SCENE">
      <CampusModels enableShadows registerPhysics={false} />

      <group ref={busGroupRef} name="ITLA_BUS_ROOT">
        <Suspense fallback={null}>
          <ItlaBusModel partsRef={partsRef} />
        </Suspense>
        <pointLight position={[0, 2.55, -2.1]} intensity={4.6} distance={8} color="#ffefdb" />
        <pointLight position={[0, 2.55, 1.4]} intensity={3.8} distance={8} color="#ffefdb" />

        {BUS_SEATS.map((seat, seatIdx) => {
          const { id, position, yaw } = seat;
          const player = passengers.get(id);
          const mine = player?.sessionId === sessionId;
          const padColor = mine ? "#14b8a6" : player ? "#38bdf8" : "#2563eb";
          return (
            <group key={id} name={id}>
              {!transit && (
                <group
                  position={[position.x, 0, position.z]}
                  rotation={[0, yaw, 0]}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!player && !useGameStore.getState().modalOpen) {
                      purgeRoomClient.sendSelectSeat({ seatId: id });
                    }
                  }}
                >
                  <mesh position={[0, BUS_SEAT_PAD_Y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                    <planeGeometry args={[0.38, 0.36]} />
                    <meshBasicMaterial
                      color={padColor}
                      transparent
                      opacity={mine ? 0.55 : player ? 0.25 : 0.32}
                      depthWrite={false}
                    />
                  </mesh>
                </group>
              )}
              {player && (
                <DisembarkingPassenger
                  player={player}
                  seat={seat}
                  mine={mine}
                  transit={transit}
                  fallbackOrder={seatIdx}
                  elapsedMsRef={elapsedMsRef}
                  stopBusPos={curveStopPos}
                  stopBusYaw={stopYaw}
                />
              )}
            </group>
          );
        })}
      </group>
    </group>
  );
}
