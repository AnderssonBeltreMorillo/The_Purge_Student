import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import {
  Group,
  PerspectiveCamera,
  Vector3,
  type Camera,
} from "three";
import {
  INJURED_HP_RATIO, MOVEMENT_TICK_S, PLAYER_HEIGHT, PROJECTILE_FLIGHT_MS, WALKABLE_MAX_STEP_UP_M,
  clamp, campusSegmentFraction, isNpcRecruited,
  projectMotion, sanitizeInput, type NpcModel, type PlayerInputPayload, type ProjectilePayload,
} from "@purge/shared";
import { purgeRoomClient, type PlayerSnapshot } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";
import { consumeLookDelta, movementInput, resetMovementInput } from "../../input/movementInput";
import { raycastCampusCameraWalls, sampleWalkableHeight, setShadowTargetXZ } from "./campusPhysics";
import { ItemModel } from "./ItemModel";
import { MixamoAvatar, type MixamoAnimState } from "./MixamoAvatar";
import { NpcAvatar } from "./NpcAvatar";

function npcStatus(
  player: PlayerSnapshot,
  phase: string,
  myTeamId: string,
): "Aliado" | "Rival" | "Hostil" | "Reclutable" | "Chofer" | "Caído" {
  if (!player.isAlive) return "Caído";
  if (isNpcRecruited(player.teamId)) {
    return myTeamId && player.teamId === myTeamId ? "Aliado" : "Rival";
  }
  if (player.npcModel.startsWith("chofer") && !player.teamId) return "Chofer";
  if (phase === "PRE_PURGE" || phase === "PURGE_PAUSE") return "Reclutable";
  return "Hostil";
}

const GAME_MODIFIER_KEYS = new Set([
  "KeyW", "KeyA", "KeyS", "KeyD",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "Space", "ShiftLeft", "ShiftRight",
  "KeyC", "KeyQ", "KeyV",
  "ControlLeft", "ControlRight", "AltLeft", "AltRight",
]);

function Avatar({
  player,
  local = false,
  myTeamId = "",
  firstPersonRef,
  stateRef,
}: {
  player: PlayerSnapshot;
  local?: boolean;
  myTeamId?: string;
  firstPersonRef?: RefObject<boolean>;
  stateRef?: RefObject<MixamoAnimState | null>;
}) {
  const phase = useGameStore((s) => s.phase);
  if (player.npcModel) {
    return <NpcAvatar model={player.npcModel as NpcModel} name={player.displayName}
      status={npcStatus(player, phase, myTeamId)} state={player.animState} hp={player.hp} maxHp={player.maxHp}
      grounded={player.grounded} item={player.handItemId} attackAt={player.lastAttackAt}
      comboStep={player.comboStep} heavyHit={player.heavyHit} lastHitAt={player.lastHitAt}
      diedMoving={player.diedMoving} />;
  }
  return <MixamoAvatar
    model={player.modelId}
    name={player.displayName}
    isLocal={local}
    state={player.animState}
    stateRef={stateRef}
    hp={player.hp}
    maxHp={player.maxHp}
    grounded={player.grounded}
    item={player.handItemId}
    hasBackpack={player.hasBackpack}
    attackAt={player.lastAttackAt}
    attackStyle={player.attackStyle}
    comboStep={player.comboStep}
    heavyHit={player.heavyHit}
    lastHitAt={player.lastHitAt}
    diedMoving={player.diedMoving}
    lastAreaAttackAt={player.lastAreaAttackAt}
    lastPickupAt={player.lastPickupAt}
    outfitId={player.outfitId}
    clothingColor={player.clothingColor}
    seatId={player.seatedSeatId}
    firstPersonRef={firstPersonRef}
  />;
}

function RemoteAvatar({ player, myTeamId }: { player: PlayerSnapshot; myTeamId: string }) {
  const group = useRef<Group>(null);
  const health = useRef<Group>(null);
  const target = useMemo(() => new Vector3(), []);
  const pct = clamp(player.hp / player.maxHp, 0, 1);
  const initialized = useRef(false);
  useFrame(({ camera }, delta) => {
    const root = group.current;
    if (!root || !health.current) return;
    target.set(player.x, player.y, player.z);
    const t = initialized.current && root.position.distanceToSquared(target) < 16 ? 1 - Math.exp(-15 * delta) : 1;
    initialized.current = true;
    root.position.lerp(target, t);
    const diff = player.rotY - root.rotation.y;
    root.rotation.y += Math.atan2(Math.sin(diff), Math.cos(diff)) * t;
    health.current.quaternion.copy(root.quaternion).invert().multiply(camera.quaternion);
  });
  return (
    <group ref={group}>
      <Avatar player={player} myTeamId={myTeamId} />
      <group ref={health} position={[0, 2.16, 0]}>
        <mesh><planeGeometry args={[0.82, 0.064]} /><meshBasicMaterial color="#102340" /></mesh>
        <mesh position={[(pct - 1) * 0.4, 0, 0.005]} scale-x={pct}>
          <planeGeometry args={[0.8, 0.045]} />
          <meshBasicMaterial color={pct > 0.3 ? "#34d399" : "#ff6358"} />
        </mesh>
      </group>
    </group>
  );
}

function Projectile({ shot }: { shot: ProjectilePayload }) {
  const model = useRef<Group>(null);
  const elapsed = useRef(0);
  useFrame((_, dt) => {
    if (!model.current) return;
    elapsed.current += dt;
    const t = Math.min(1, elapsed.current * 1000 / PROJECTILE_FLIGHT_MS);
    model.current.position.lerpVectors(shot.from, shot.to, t);
    model.current.position.y += 2.4 * t * (1 - t);
    model.current.rotation.set(t * Math.PI * 3, t * Math.PI, 0);
  });
  return <group ref={model}><ItemModel itemId={shot.itemId} outline /></group>;
}

/** Selección visual solamente: ni rango, ni impacto ni daño se deciden aquí. */
function crosshairTarget(camera: Camera): string | undefined {
  const { players, sessionId } = useGameStore.getState();
  const center = new Vector3();
  let best = 0.14;
  let target: string | undefined;
  for (const p of players) {
    if (p.sessionId === sessionId || !p.isAlive) continue;
    center.set(p.x, p.y + PLAYER_HEIGHT * 0.65, p.z).project(camera);
    const distance = Math.hypot(center.x, center.y * 0.5);
    if (Math.abs(center.z) <= 1 && distance < best) {
      best = distance;
      target = p.sessionId;
    }
  }
  return target;
}

export function CharacterController(): React.JSX.Element {
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const phase = useGameStore((s) => s.phase);
  const modal = useGameStore((s) => s.modalOpen);
  const watching = useGameStore((s) => s.spectateId);
  const shots = useGameStore((s) => s.projectiles);
  const me = players.find((p) => p.sessionId === sessionId);
  const focus = players.find((p) => p.sessionId === watching) ?? me;
  const playing = !!me?.isAlive && phase !== "MATCH_END";
  const { camera, gl } = useThree();
  const keys = useRef(new Set<string>());
  const shiftHeld = useRef(false);
  const ctrlHeld = useRef(false);
  const altHeld = useRef(false);
  const crouchToggled = useRef(false);
  const local = useRef<Group>(null);
  const firstPersonRef = useRef(false);
  const localAnimStateRef = useRef<MixamoAnimState | null>(null);
  const pending = useRef<PlayerInputPayload[]>([]);
  const seq = useRef(0);
  const accumulator = useRef(0);
  const yaw = useRef(0);
  const orbitYaw = useRef(0);
  const freeBlend = useRef(0);
  const lastFreeCamUi = useRef(false);
  const pitch = useRef(0.14);
  const pivotHeight = useRef(PLAYER_HEIGHT * 0.86);
  const arm = useRef(1);
  const previousFocus = useRef<string | null>(null);
  const vectors = useMemo(() => ({
    target: new Vector3(), pivot: new Vector3(), shoulderOrigin: new Vector3(), eye: new Vector3(),
    aim: new Vector3(), orbitAim: new Vector3(), rayDir: new Vector3(), lateralDir: new Vector3(), visible: new Vector3(),
  }), []);

  useEffect(() => {
    const canvas = gl.domElement;
    const reset = () => {
      keys.current.clear();
      shiftHeld.current = false;
      ctrlHeld.current = false;
      altHeld.current = false;
      crouchToggled.current = false;
      movementInput.freeCam = false;
      resetMovementInput();
      if (lastFreeCamUi.current) {
        lastFreeCamUi.current = false;
        useGameStore.getState().setFreeCamera(false);
      }
      if (document.pointerLockElement === canvas) document.exitPointerLock();
    };
    const sync = () => {
      const locked = document.pointerLockElement === canvas;
      movementInput.pointerLocked = locked;
      useGameStore.getState().setPointerLocked(locked);
      if (!locked) reset();
    };
    if (!playing || modal) reset();
    const down = (event: KeyboardEvent) => {
      shiftHeld.current = event.shiftKey;
      if (event.code === "Escape") return reset();
      if (modal || !playing || event.metaKey) return;
      if (event.code === "AltLeft" || event.code === "AltRight") {
        event.preventDefault();
        altHeld.current = true;
        return;
      }
      if (event.code === "ControlLeft" || event.code === "ControlRight") {
        ctrlHeld.current = true;
        return;
      }
      if ((event.ctrlKey || event.altKey) && !GAME_MODIFIER_KEYS.has(event.code)) return;
      if (event.code === "KeyC") {
        if (!event.repeat) {
          crouchToggled.current = !crouchToggled.current;
          movementInput.crouch = crouchToggled.current;
        }
        return;
      }
      if (event.code === "KeyQ") {
        if (!event.repeat) {
          crouchToggled.current = false;
          movementInput.crouch = false;
          purgeRoomClient.sendDodgeIntent();
        }
        return;
      }
      if (event.code === "KeyV") {
        if (!event.repeat) {
          const st = useGameStore.getState();
          const cur = st.players.find((p) => p.sessionId === st.sessionId);
          const medical = st.phase === "PURGE_ACTIVE" || st.phase === "PURGE_PAUSE";
          const canReviveNow = Boolean(
            medical &&
            cur?.isAlive &&
            cur.inInfirmary &&
            cur.teamId &&
            st.players.some((p) => p.teamId === cur.teamId && !p.isAlive),
          );
          if (!canReviveNow) {
            movementInput.freeCam = !movementInput.freeCam;
          }
        }
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        crouchToggled.current = false;
        movementInput.crouch = false;
        if (!event.repeat) movementInput.jump = true;
      }
      if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
        crouchToggled.current = false;
        movementInput.crouch = false;
      }
      keys.current.add(event.code);
    };
    const up = (event: KeyboardEvent) => {
      shiftHeld.current = event.shiftKey;
      if (event.code === "AltLeft" || event.code === "AltRight") {
        event.preventDefault();
        altHeld.current = false;
      }
      if (event.code === "ControlLeft" || event.code === "ControlRight") {
        ctrlHeld.current = false;
      }
      keys.current.delete(event.code);
    };
    const look = (event: MouseEvent) => {
      if (document.pointerLockElement !== canvas) return;
      movementInput.lookDeltaX += event.movementX;
      movementInput.lookDeltaY += event.movementY;
    };
    const click = (event: PointerEvent) => {
      if (!playing || modal || event.pointerType === "touch") return;
      if (document.pointerLockElement !== canvas) {
        if (event.button === 0) {
          void canvas.requestPointerLock?.()?.catch(() => useGameStore.getState().pushToast(
            "info",
            "No se pudo capturar el cursor. Haz clic de nuevo o usa las flechas.",
          ));
        }
        return;
      }
      if (event.button !== 0 && event.button !== 2) return;
      event.preventDefault();
      if (event.button === 0) {
        const state = useGameStore.getState();
        const current = state.players.find((p) => p.sessionId === state.sessionId);
        if (current?.handItemId === "MEDKIT") {
          const isHealing = current.animState === "heal" || current.healingUntil > Date.now() + state.clockOffsetMs;
          if (isHealing) purgeRoomClient.sendUseMedkitCancel();
          else purgeRoomClient.sendUseMedkitStart();
          return;
        }
      }
      purgeRoomClient.sendAttackIntent({ throwStone: event.button === 2, targetSessionId: crosshairTarget(camera) });
    };
    const context = (event: Event) => event.preventDefault();
    canvas.addEventListener("pointerdown", click);
    canvas.addEventListener("contextmenu", context);
    document.addEventListener("pointerlockchange", sync);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("mousemove", look);
    window.addEventListener("blur", reset);
    return () => {
      canvas.removeEventListener("pointerdown", click);
      canvas.removeEventListener("contextmenu", context);
      document.removeEventListener("pointerlockchange", sync);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("mousemove", look);
      window.removeEventListener("blur", reset);
      reset();
      sync();
    };
  }, [camera, gl, modal, playing]);

  useFrame((_, delta) => {
    if (!focus || phase === "MATCH_END") return;
    const { visible, target, pivot, shoulderOrigin, eye, aim, orbitAim, rayDir, lateralDir } = vectors;
    if (camera instanceof PerspectiveCamera && Math.abs(camera.near - 0.05) > 1e-4) {
      camera.near = 0.05;
      camera.updateProjectionMatrix();
    }
    const switched = previousFocus.current !== focus.sessionId;
    if (switched) {
      previousFocus.current = focus.sessionId;
      yaw.current = focus.rotY;
      orbitYaw.current = 0;
      freeBlend.current = 0;
      pitch.current = 0.14;
      pivotHeight.current = PLAYER_HEIGHT * 0.86;
      pending.current = [];
      accumulator.current = 0;
      visible.set(focus.x, focus.y, focus.z);
    }
    target.set(focus.x, focus.y, focus.z);
    let freeCamActive = false;
    let focusCrouched = focus.crouch;
    if (playing && me) {
      const look = consumeLookDelta();
      const sensitivity = movementInput.touchMode ? 0.005 : 0.0032;
      const key = (name: string) => Number(keys.current.has(name));
      const liveMoveX = key("KeyD") - key("KeyA") + movementInput.moveX;
      const liveMoveZ = key("KeyW") + key("ArrowUp") - key("KeyS") - key("ArrowDown") + movementInput.moveZ;
      const rawCrouch = ctrlHeld.current || crouchToggled.current || movementInput.crouch;
      const rawSprint = !!(key("ShiftLeft") || key("ShiftRight") || shiftHeld.current || movementInput.sprint);
      const liveCrouch = rawCrouch && !rawSprint;
      const liveSprint = rawSprint && !liveCrouch;
      focusCrouched = liveCrouch || me.crouch;
      freeCamActive = altHeld.current || movementInput.freeCam;
      const yawDelta = (key("ArrowLeft") - key("ArrowRight")) * delta * 2.2 - look.dx * sensitivity;
      if (freeCamActive) {
        orbitYaw.current += yawDelta;
        pitch.current = clamp(pitch.current + look.dy * sensitivity, -0.32, 0.78);
      } else {
        yaw.current += yawDelta;
        pitch.current = clamp(pitch.current + look.dy * sensitivity, -0.24, 0.72);
        if (orbitYaw.current !== 0) {
          const wrapped = Math.atan2(Math.sin(orbitYaw.current), Math.cos(orbitYaw.current));
          orbitYaw.current = Math.abs(wrapped) < 0.002 ? 0 : wrapped * Math.exp(-12 * delta);
        }
      }
      movementInput.yaw = yaw.current;
      seq.current = Math.max(seq.current, me.lastProcessedSeq);
      const queue = pending.current;
      while (queue.length && queue[0].seq <= me.lastProcessedSeq) queue.shift();
      accumulator.current += Math.min(delta, MOVEMENT_TICK_S * 2);
      while (accumulator.current >= MOVEMENT_TICK_S) {
        accumulator.current -= MOVEMENT_TICK_S;
        const input = sanitizeInput({
          moveX: liveMoveX,
          moveZ: liveMoveZ,
          sprint: liveSprint,
          crouch: liveCrouch,
          jump: movementInput.jump, yaw: yaw.current, seq: ++seq.current,
        });
        movementInput.jump = false;
        purgeRoomClient.sendPlayerInput(input);
        queue.push(input);
        if (queue.length > 32) queue.shift();
      }
      // Predicción local inmediata de locomoción (incluyendo agacharse y retroceso herido).
      const serverBusy =
        me.animState === "attack" ||
        me.animState === "heal" ||
        me.animState === "dodge" ||
        me.animState === "hit" ||
        me.animState === "pickup" ||
        me.animState === "dead" ||
        me.animState === "seated" ||
        me.animState === "victory" ||
        !me.grounded;
      if (serverBusy) {
        localAnimStateRef.current = null;
      } else {
        const hasMove = Math.hypot(liveMoveX, liveMoveZ) > 0.05;
        if (liveCrouch) {
          localAnimStateRef.current = hasMove ? "crouch_walk" : "crouch_idle";
        } else {
          const back = !liveSprint && liveMoveZ < -0.15 && Math.abs(liveMoveX) < 0.65;
          const injured = me.maxHp > 0 && me.hp / me.maxHp <= INJURED_HP_RATIO;
          localAnimStateRef.current = hasMove
            ? liveSprint
              ? "run"
              : back
                ? injured
                  ? "walk_back_injured"
                  : "walk_back"
                : "walk"
            : "idle";
        }
      }
      // Rebasar siempre sobre la última posición confirmada, sin sumar dos veces un tick.
      // Durante un esquive autoritativo o mientras está sentado en un SEAT_POINT, seguir directamente al servidor.
      const isSeatedQuiet =
        Boolean(me.seatedSeatId) &&
        Math.hypot(liveMoveX, liveMoveZ) <= 0.05 &&
        !queue.some((q) => q.jump || Math.abs(q.moveX) > 0.05 || Math.abs(q.moveZ) > 0.05);
      let predicted: Parameters<typeof projectMotion>[0] = me;
      if (!me.dodge && !isSeatedQuiet) {
        for (const input of queue) predicted = projectMotion(predicted, input);
      }
      // Ajuste fino de altura Y mediante raycast desde currentY + 1.8m sobre mallas caminables
      // reales (incluyendo escalones de CANCHA_Bleachers y ANFI_Bleachers, sin hundirse).
      let visualY = predicted.y;
      if (predicted.grounded && !isSeatedQuiet) {
        const sampled = sampleWalkableHeight(predicted.x, predicted.y, predicted.z, WALKABLE_MAX_STEP_UP_M);
        if (sampled !== null && sampled <= predicted.y + WALKABLE_MAX_STEP_UP_M + 0.04 && Math.abs(sampled - predicted.y) <= 1.2) {
          visualY = sampled;
        }
      }
      target.set(predicted.x, visualY, predicted.z);
    } else {
      localAnimStateRef.current = null;
      orbitYaw.current = 0;
      const diff = focus.rotY - yaw.current;
      yaw.current += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-12 * delta));
    }

    if (freeCamActive !== lastFreeCamUi.current) {
      lastFreeCamUi.current = freeCamActive;
      useGameStore.getState().setFreeCamera(freeCamActive);
    }
    const freeTarget = freeCamActive || Math.abs(orbitYaw.current) > 0.04 ? 1 : 0;
    freeBlend.current += (freeTarget - freeBlend.current) * (1 - Math.exp(-12 * delta));

    const focusSeated = Boolean(focus.seatedSeatId) || focus.animState === "seated";
    const targetPivotH = focusCrouched || focusSeated ? PLAYER_HEIGHT * 0.62 : PLAYER_HEIGHT * 0.86;
    pivotHeight.current += (targetPivotH - pivotHeight.current) * (1 - Math.exp(-14 * delta));

    const horizDistSq = (target.x - visible.x) ** 2 + (target.z - visible.z) ** 2;
    const horizAlpha = horizDistSq > 16 ? 1 : 1 - Math.exp(-(playing ? 24 : 15) * delta);
    const vertAlpha = Math.abs(target.y - visible.y) > 2.4 ? 1 : 1 - Math.exp(-16 * delta);
    visible.x += (target.x - visible.x) * horizAlpha;
    visible.z += (target.z - visible.z) * horizAlpha;
    visible.y += (target.y - visible.y) * vertAlpha;
    setShadowTargetXZ(visible.x, visible.z);
    const camYaw = yaw.current + orbitYaw.current;
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    pivot.copy(visible);
    pivot.y += pivotHeight.current;
    const freeRay = (from: Vector3, to: Vector3) => {
      let frac = campusSegmentFraction(from, to, 0.2);
      rayDir.subVectors(to, from);
      const len = rayDir.length();
      if (len > 0.22) {
        rayDir.divideScalar(len);
        const hit = raycastCampusCameraWalls(from, rayDir, len);
        if (hit !== null) {
          frac = Math.min(frac, clamp((hit - 0.26) / len, 0.04, 1));
        }
      }
      return frac;
    };

    const baseShoulder = gl.domElement.clientWidth < gl.domElement.clientHeight ? 0.68 : 0.94;
    const shoulder = baseShoulder * (1 - freeBlend.current);
    const distance = 3.35 * Math.cos(pitch.current);
    const eyeY = Math.max(visible.y + 0.34, pivot.y + Math.sin(pitch.current) * 3.35);

    // Prueba inicial hacia atrás; si una pared empuja la cámara cerca en interiores, desplazamos lateralmente sobre el hombro derecho.
    eye.set(pivot.x + sin * distance + cos * shoulder, eyeY, pivot.z + cos * distance - sin * shoulder);
    const rawFree = freeRay(pivot, eye);
    const rearCompression = freeBlend.current > 0.25 ? 0 : clamp((0.62 - rawFree) / 0.52, 0, 1);
    const desiredLateral = shoulder + rearCompression * 0.38;

    lateralDir.set(cos, 0, -sin);
    shoulderOrigin.copy(pivot).addScaledVector(lateralDir, desiredLateral);
    if (desiredLateral > 0.02) {
      const sideFree = freeRay(pivot, shoulderOrigin);
      shoulderOrigin.lerpVectors(pivot, shoulderOrigin, sideFree);
    }

    eye.set(shoulderOrigin.x + sin * distance, eyeY, shoulderOrigin.z + cos * distance);
    const free = freeRay(shoulderOrigin, eye);

    // Recortar de inmediato delante del muro y amortiguar al recuperar distancia.
    arm.current = Math.min(free, arm.current + (free - arm.current) * (1 - Math.exp(-8 * delta)));
    camera.position.lerpVectors(shoulderOrigin, eye, arm.current);
    aim.set(shoulderOrigin.x - sin * 4, shoulderOrigin.y - Math.tan(pitch.current) * 4, shoulderOrigin.z - cos * 4);
    orbitAim.set(pivot.x, pivot.y - 0.12, pivot.z);
    aim.lerp(orbitAim, freeBlend.current);
    camera.lookAt(aim);

    const camHeadDist = camera.position.distanceTo(pivot);
    firstPersonRef.current = camHeadDist <= 0.22;
    if (local.current) {
      local.current.position.copy(visible);
      local.current.rotation.y = me?.seatedSeatId ? me.rotY : yaw.current;
      local.current.visible = camHeadDist > 0.14;
    }
    const { feedback, clockOffsetMs } = useGameStore.getState();
    if (feedback?.kind === "damage") {
      const age = Date.now() + clockOffsetMs - feedback.at;
      if (age >= 0 && age < 180) camera.rotateZ(Math.sin(age * 0.16) * 0.017 * (1 - age / 180));
    }
  });

  const myTeamId = me?.teamId ?? "";
  return <group name="PLAYERS">
    {players.filter((p) => p.isAlive).map((p) => p.sessionId === sessionId
      ? <group key={p.sessionId} ref={local}><Avatar player={p} local myTeamId={myTeamId} firstPersonRef={firstPersonRef} stateRef={localAnimStateRef} /></group>
      : <RemoteAvatar key={p.sessionId} player={p} myTeamId={myTeamId} />)}
    {shots.map((shot) => <Projectile key={shot.worldItemId} shot={shot} />)}
  </group>;
}
