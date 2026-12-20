import { useFrame, useThree } from "@react-three/fiber";
import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import {
  Box3,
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
  BUS_DOOR_OPEN_DURATION_MS,
  BUS_DRIVE_DURATION_MS,
  BUS_INTERIOR_FLOOR_Y,
  BUS_ROUTE,
  BUS_SEATS,
  ITLA_BUS_MODEL_URL,
  getSpawnPoint,
  type BusSeatDefinition,
} from "@purge/shared";
import { useGameStore } from "../../store/useGameStore";
import { purgeRoomClient, type PlayerSnapshot } from "../../network/ColyseusClient";
import { applyGlassLook, registerEnvMaterial, unregisterEnvMaterial } from "../../utils/envBinding";
import { preloadCampusAndPropGlbs, useDracoGLTF } from "../../utils/gltfLoader";
import { setShadowTargetXZ } from "./campusPhysics";
import { MixamoAvatar, preloadMixamoAssets, type MixamoAnimState } from "./MixamoAvatar";

const BUS_SEAT_PAD_Y = 1.225;
const BUS_WHEEL_RADIUS = 0.495;
/** Coordenadas exactas de `Door_Front` en `itla_bus.glb` (lado derecho delantero +X, delante de Wheel_FR en z=-3.45). */
const DEFAULT_DOOR_X = 1.2245;
const DEFAULT_DOOR_Z = -4.52;
const WHEEL_NAMES = ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"] as const;

interface BusRigParts {
  wheels: Object3D[];
  doorFront: Object3D | null;
  doorClosedRotY: number;
  doorCenterX: number;
  doorCenterZ: number;
}

const ItlaBusModel = memo(function ItlaBusModel({
  partsRef,
  onPartsReady,
}: {
  readonly partsRef: MutableRefObject<BusRigParts>;
  readonly onPartsReady?: () => void;
}) {
  const gltf = useDracoGLTF(ITLA_BUS_MODEL_URL);
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);

  useLayoutEffect(() => {
    scene.updateMatrixWorld(true);
    const wheels: Object3D[] = [];
    const registeredEnvMats: import("three").MeshStandardMaterial[] = [];
    let doorFront: Object3D | null = null;
    scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || !("isMeshStandardMaterial" in m)) continue;
          const std = m as import("three").MeshStandardMaterial;
          if (/glass|window|vidrio|cristal/i.test(std.name)) {
            applyGlassLook(std, false);
          } else if (/chrome|alloy/i.test(std.name)) {
            registerEnvMaterial(std, 1.25);
          } else {
            registerEnvMaterial(std, 0.9);
          }
          registeredEnvMats.push(std);
        }
      }
      if ((WHEEL_NAMES as readonly string[]).includes(obj.name)) {
        wheels.push(obj);
      } else if (obj.name === "Door_Front") {
        doorFront = obj;
      }
    });
    const foundDoor = doorFront as Object3D | null;
    let doorCenterX = DEFAULT_DOOR_X;
    let doorCenterZ = DEFAULT_DOOR_Z;
    if (foundDoor) {
      const box = new Box3().setFromObject(foundDoor);
      if (Number.isFinite(box.min.x) && Number.isFinite(box.max.z)) {
        const center = box.getCenter(new Vector3());
        scene.worldToLocal(center);
        if (Number.isFinite(center.x) && Number.isFinite(center.z)) {
          doorCenterX = center.x;
          doorCenterZ = center.z;
        }
      }
    }
    partsRef.current = {
      wheels,
      doorFront: foundDoor,
      doorClosedRotY: foundDoor ? foundDoor.rotation.y : 0,
      doorCenterX,
      doorCenterZ,
    };
    onPartsReady?.();

    return () => {
      for (const std of registeredEnvMats) unregisterEnvMaterial(std);
    };
  }, [scene, partsRef, onPartsReady]);

  return <primitive object={scene} name="ITLA_BUS_GLB" dispose={null} />;
});

/** Trayectoria real del autobús ITLA: Calle ITLA.001 -> Primera Rotonda -> Parada mirando ONO (Door_Front hacia la explanada). */
function buildRealBusCurve(): CatmullRomCurve3 {
  const pts = BUS_ROUTE.entry.map((p) => new Vector3(p.x, p.y, p.z));
  return new CatmullRomCurve3(pts, false, "centripetal", 0.5);
}

/**
 * Evalúa posición y yaw local sobre la polilínea de desembarque:
 * asiento -> pasillo central (x=0) -> vestíbulo delantero (0, doorZ) -> puerta derecha Door_Front -> Bus_Stop_Plaza.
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

/** Pasajero humano que se levanta hacia el pasillo central (x=0) y sale estrictamente por `Door_Front` (+X delantero). */
const DisembarkingPassenger = memo(function DisembarkingPassenger({
  player,
  seat,
  mine,
  transit,
  fallbackOrder,
  elapsedMsRef,
  partsRef,
  partsVersion,
  stopBusPos,
  stopBusYaw,
}: {
  readonly player: PlayerSnapshot;
  readonly seat: BusSeatDefinition;
  readonly mine: boolean;
  readonly transit: boolean;
  readonly fallbackOrder: number;
  readonly elapsedMsRef: MutableRefObject<number>;
  readonly partsRef: MutableRefObject<BusRigParts>;
  readonly partsVersion: number;
  readonly stopBusPos: Vector3;
  readonly stopBusYaw: number;
}) {
  const groupRef = useRef<Group>(null);
  const animStateRef = useRef<MixamoAnimState | null>("seated");
  const tmpPos = useMemo(() => new Vector3(), []);

  const order = player.disembarkOrder >= 0 ? player.disembarkOrder : fallbackOrder;
  const startOffsetMs = BUS_DRIVE_DURATION_MS + BUS_DOOR_OPEN_DURATION_MS + order * BUS_DISEMBARK_STEP_MS;
  const finishOffsetMs = startOffsetMs + BUS_DISEMBARK_WALK_MS;

  // Polilínea fija en espacio local de `itla_bus.glb`:
  // 1) Asiento -> 2) Pasillo central (x=0) -> 3) Frente a Door_Front (x=0, z=doorZ)
  // -> 4) Escalón exterior derecho atravesando Door_Front (+X) -> 5) Punto exacto de spawn en Bus_Stop_Plaza
  // transformado al espacio local del bus detenido (sin teletransporte brusco al entrar a PRE_PURGE).
  const exitPath = useMemo(() => {
    const doorX = Math.max(DEFAULT_DOOR_X, partsRef.current.doorCenterX);
    const doorZ = partsRef.current.doorCenterZ || DEFAULT_DOOR_Z;
    const stepOutX = doorX + 0.72; // +1.94 m: libre del marco de Door_Front (+1.29 m) y delante de Wheel_FR
    const sp = getSpawnPoint(order);
    const dx = sp.x - stopBusPos.x;
    const dz = sp.z - stopBusPos.z;
    const cos = Math.cos(stopBusYaw);
    const sin = Math.sin(stopBusYaw);
    const plazaX = dx * cos - dz * sin;
    const plazaZ = dx * sin + dz * cos;

    return [
      new Vector3(seat.position.x, BUS_INTERIOR_FLOOR_Y, seat.position.z - 0.06),
      new Vector3(0, BUS_INTERIOR_FLOOR_Y, seat.position.z - 0.06),
      new Vector3(0, BUS_INTERIOR_FLOOR_Y, doorZ),
      new Vector3(doorX - 0.12, BUS_INTERIOR_FLOOR_Y - 0.18, doorZ),
      new Vector3(stepOutX, 0.06, doorZ),
      new Vector3(plazaX, 0.06, plazaZ),
    ];
  }, [order, partsRef, partsVersion, seat.position.x, seat.position.z, stopBusPos, stopBusYaw]);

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
      // Mirar hacia el interior del campus (-Z mundo => local yaw = -stopBusYaw).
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
  const busTransitStartedAt = useGameStore((s) => s.busTransitStartedAt);
  const clockOffsetMs = useGameStore((s) => s.clockOffsetMs);
  const [partsVersion, setPartsVersion] = useState(0);
  const handlePartsReady = useCallback(() => setPartsVersion((v) => v + 1), []);

  // Únicamente jugadores humanos viajan y desembarcan del bus (nunca NPCs).
  const humanPlayers = useMemo(() => players.filter((p) => !p.npcModel), [players]);
  const passengers = useMemo(
    () => new Map(humanPlayers.map((p) => [p.seatId, p])),
    [humanPlayers],
  );

  const busGroupRef = useRef<Group>(null);
  const partsRef = useRef<BusRigParts>({
    wheels: [],
    doorFront: null,
    doorClosedRotY: 0,
    doorCenterX: DEFAULT_DOOR_X,
    doorCenterZ: DEFAULT_DOOR_Z,
  });
  const prevBusPos = useRef(new Vector3());
  const hasPrevPos = useRef(false);
  const wasTransitRef = useRef(false);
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
  const smoothedYawRef = useRef(startYaw);

  const tmpPos = useMemo(() => new Vector3(), []);
  const tmpTan = useMemo(() => new Vector3(), []);
  const tmpCamPos = useMemo(() => new Vector3(), []);
  const tmpDoorCamPos = useMemo(() => new Vector3(), []);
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
    camera.near = 0.05;
    camera.fov = transit ? (portrait ? 62 : 46) : (portrait ? 72 : 56);
    camera.updateProjectionMatrix();
  }, [camera, transit, portrait]);

  useFrame(({ clock }, delta) => {
    const bus = busGroupRef.current;
    if (!bus) return;
    const dt = Math.min(delta, 0.05);
    const { wheels, doorFront, doorClosedRotY } = partsRef.current;

    if (!transit) {
      wasTransitRef.current = false;
      elapsedMsRef.current = 0;
      smoothedYawRef.current = startYaw;
      bus.position.copy(curveStartPos);
      bus.rotation.set(0, startYaw, 0);
      setShadowTargetXZ(bus.position.x, bus.position.z);
      hasPrevPos.current = false;
      doorOpenBlend.current = MathUtils.lerp(doorOpenBlend.current, 0.12, 1 - Math.exp(-5 * dt));
      if (doorFront) {
        // Giro positivo en Y abre `Door_Front` hacia AFUERA (+X), nunca hacia el interior del pasillo.
        doorFront.rotation.y = doorClosedRotY + doorOpenBlend.current * 1.35;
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

    // Sincronizar tiempo transcurrido con `busTransitStartedAt + clockOffsetMs` del servidor,
    // avanzando suavemente por frame para no saltar ni desfasarse al cambiar a PRE_PURGE.
    if (!wasTransitRef.current) {
      wasTransitRef.current = true;
      elapsedMsRef.current = busTransitStartedAt > 0
        ? Math.max(0, Date.now() + clockOffsetMs - busTransitStartedAt)
        : 0;
      smoothedYawRef.current = startYaw;
    } else {
      elapsedMsRef.current += Math.min(delta, 0.1) * 1000;
      if (busTransitStartedAt > 0) {
        const serverElapsed = Math.max(0, Date.now() + clockOffsetMs - busTransitStartedAt);
        const drift = serverElapsed - elapsedMsRef.current;
        if (Math.abs(drift) > 120) {
          elapsedMsRef.current += drift * Math.min(1, 1 - Math.exp(-8 * dt));
        }
      }
    }
    const elapsedMs = elapsedMsRef.current;

    // Fase A: recorrido Calle ITLA.001 -> Primera Rotonda -> Parada en Bus_Stop_Plaza (Door_Front hacia la acera).
    const driveProgress = MathUtils.clamp(elapsedMs / BUS_DRIVE_DURATION_MS, 0, 1);
    const easedT = MathUtils.smoothstep(driveProgress, 0, 1);

    curve.getPointAt(easedT, tmpPos);
    curve.getTangentAt(Math.min(0.999, easedT), tmpTan).normalize();

    const targetYaw = Math.atan2(-tmpTan.x, -tmpTan.z);
    const yawDiff = Math.atan2(Math.sin(targetYaw - smoothedYawRef.current), Math.cos(targetYaw - smoothedYawRef.current));
    smoothedYawRef.current += yawDiff * Math.min(1, 1 - Math.exp(-16 * dt));
    const busYaw = smoothedYawRef.current;
    bus.position.copy(tmpPos);
    bus.rotation.set(0, busYaw, 0);
    setShadowTargetXZ(tmpPos.x, tmpPos.z);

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

    // Fase B: apertura hacia afuera (+Y) de Door_Front durante 0.4 s justo al llegar a Bus_Stop_Plaza.
    const doorOpenProgress = MathUtils.clamp(
      (elapsedMs - (BUS_DRIVE_DURATION_MS - 80)) / Math.max(1, BUS_DOOR_OPEN_DURATION_MS),
      0,
      1,
    );
    doorOpenBlend.current = MathUtils.lerp(doorOpenBlend.current, doorOpenProgress, 1 - Math.exp(-18 * dt));
    if (doorFront) {
      doorFront.rotation.y = doorClosedRotY + doorOpenBlend.current * 1.35;
    }

    // Cámara: acompaña el trayecto y al frenar encuadra directamente Door_Front (+X) y la bajada a Bus_Stop_Plaza.
    bus.updateMatrixWorld();
    const disembarkBlend = MathUtils.smoothstep(
      elapsedMs,
      BUS_DRIVE_DURATION_MS - 500,
      BUS_DRIVE_DURATION_MS + BUS_DOOR_OPEN_DURATION_MS * 0.75,
    );
    const orbit = 0.65 + driveProgress * 1.25;
    const driveDist = portrait ? 16.5 : 13.5;
    const driveHeight = 3.2 + driveProgress * driveProgress * 4.6;
    const worldAngle = busYaw + orbit;
    tmpCamPos.set(
      tmpPos.x + Math.sin(worldAngle) * driveDist,
      tmpPos.y + driveHeight,
      tmpPos.z + Math.cos(worldAngle) * driveDist,
    );

    // Vista 3/4 enfocando Door_Front (+X, -Z) y la plataforma de bajada durante todo el desembarque.
    tmpLocal.set(portrait ? 9.4 : 8.4, 3.2, -8.2);
    tmpDoorCamPos.copy(tmpLocal).applyMatrix4(bus.matrixWorld);
    camera.position.lerpVectors(tmpCamPos, tmpDoorCamPos, disembarkBlend);

    tmpLocal.set(2.3 * disembarkBlend, 1.18, -4.4 * disembarkBlend);
    tmpLookAt.copy(tmpLocal).applyMatrix4(bus.matrixWorld);
    camera.lookAt(tmpLookAt);
  });

  const myTeamId = useMemo(
    () => humanPlayers.find((p) => p.sessionId === sessionId)?.teamId ?? "",
    [humanPlayers, sessionId],
  );

  return (
    <group name="BUS_LOBBY_SCENE">
      <group ref={busGroupRef} name="ITLA_BUS_ROOT">
        <Suspense fallback={null}>
          <ItlaBusModel partsRef={partsRef} onPartsReady={handlePartsReady} />
        </Suspense>
        <pointLight position={[0, 2.55, -2.1]} intensity={4.6} distance={8} color="#ffefdb" />
        <pointLight position={[0, 2.55, 1.4]} intensity={3.8} distance={8} color="#ffefdb" />

        {BUS_SEATS.map((seat, seatIdx) => {
          const { id, position, yaw, slot } = seat;
          const player = passengers.get(id);
          const mine = player?.sessionId === sessionId;
          const selectable = !player && !myTeamId && slot === 0;
          const padColor = mine ? "#14b8a6" : player ? "#38bdf8" : selectable ? "#2563eb" : "#475569";
          return (
            <group key={id} name={id}>
              {!transit && (
                <group
                  position={[position.x, 0, position.z]}
                  rotation={[0, yaw, 0]}
                  onClick={
                    selectable
                      ? (event) => {
                          event.stopPropagation();
                          if (!useGameStore.getState().modalOpen) {
                            purgeRoomClient.sendSelectSeat({ seatId: id });
                          }
                        }
                      : undefined
                  }
                >
                  <mesh position={[0, BUS_SEAT_PAD_Y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                    <planeGeometry args={[0.38, 0.36]} />
                    <meshBasicMaterial
                      color={padColor}
                      transparent
                      opacity={mine ? 0.55 : player ? 0.25 : selectable ? 0.32 : 0.12}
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
                  partsRef={partsRef}
                  partsVersion={partsVersion}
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
