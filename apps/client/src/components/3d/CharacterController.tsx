import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Group, Vector3, type Camera } from "three";
import {
  MOVEMENT_TICK_S, PLAYER_HEIGHT, PROJECTILE_FLIGHT_MS, clamp, campusSegmentFraction, isNpcRecruited,
  projectMotion, sanitizeInput, type NpcModel, type PlayerInputPayload, type ProjectilePayload,
} from "@purge/shared";
import { purgeRoomClient, type PlayerSnapshot } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";
import { consumeLookDelta, movementInput, resetMovementInput } from "../../input/movementInput";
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
  if (phase === "PRE_PURGE") return "Reclutable";
  return "Hostil";
}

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
      grounded={player.grounded} item={player.handItemId} attackAt={player.lastAttackAt} />;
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
    outfitId={player.outfitId}
    clothingColor={player.clothingColor}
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
  const local = useRef<Group>(null);
  const firstPersonRef = useRef(false);
  const localAnimStateRef = useRef<MixamoAnimState | null>(null);
  const pending = useRef<PlayerInputPayload[]>([]);
  const seq = useRef(0);
  const accumulator = useRef(0);
  const yaw = useRef(0);
  const pitch = useRef(0.14);
  const arm = useRef(1);
  const previousFocus = useRef<string | null>(null);
  const vectors = useMemo(() => ({
    target: new Vector3(), pivot: new Vector3(), eye: new Vector3(),
    aim: new Vector3(), visible: new Vector3(),
  }), []);

  useEffect(() => {
    const canvas = gl.domElement;
    const reset = () => {
      keys.current.clear();
      shiftHeld.current = false;
      resetMovementInput();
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
      if (modal || !playing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === "Space") {
        event.preventDefault();
        if (!event.repeat) movementInput.jump = true;
      }
      keys.current.add(event.code);
    };
    const up = (event: KeyboardEvent) => {
      shiftHeld.current = event.shiftKey;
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
    const { visible, target, pivot, eye, aim } = vectors;
    const switched = previousFocus.current !== focus.sessionId;
    if (switched) {
      previousFocus.current = focus.sessionId;
      yaw.current = focus.rotY;
      pitch.current = 0.14;
      pending.current = [];
      accumulator.current = 0;
      visible.set(focus.x, focus.y, focus.z);
    }
    target.set(focus.x, focus.y, focus.z);
    if (playing && me) {
      const look = consumeLookDelta();
      const sensitivity = movementInput.touchMode ? 0.005 : 0.0032;
      const key = (name: string) => Number(keys.current.has(name));
      const liveMoveX = key("KeyD") - key("KeyA") + movementInput.moveX;
      const liveMoveZ = key("KeyW") + key("ArrowUp") - key("KeyS") - key("ArrowDown") + movementInput.moveZ;
      const liveSprint = !!(key("ShiftLeft") || key("ShiftRight") || shiftHeld.current || movementInput.sprint);
      yaw.current += (key("ArrowLeft") - key("ArrowRight")) * delta * 2.2 - look.dx * sensitivity;
      pitch.current = clamp(pitch.current + look.dy * sensitivity, -0.24, 0.72);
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
          jump: movementInput.jump, yaw: yaw.current, seq: ++seq.current,
        });
        movementInput.jump = false;
        purgeRoomClient.sendPlayerInput(input);
        queue.push(input);
        if (queue.length > 32) queue.shift();
      }
      // Predicción local inmediata de locomoción (incluyendo Walk Backward).
      const serverBusy =
        me.animState === "attack" ||
        me.animState === "heal" ||
        me.animState === "dead" ||
        me.animState === "seated" ||
        me.animState === "victory" ||
        !me.grounded;
      if (serverBusy) {
        localAnimStateRef.current = null;
      } else {
        const hasMove = Math.hypot(liveMoveX, liveMoveZ) > 0.05;
        const back = !liveSprint && liveMoveZ < -0.15 && Math.abs(liveMoveX) < 0.65;
        localAnimStateRef.current = hasMove ? (liveSprint ? "run" : back ? "walk_back" : "walk") : "idle";
      }
      // Rebasar siempre sobre la última posición confirmada, sin sumar dos veces un tick.
      let predicted: Parameters<typeof projectMotion>[0] = me;
      for (const input of queue) predicted = projectMotion(predicted, input);
      target.set(predicted.x, predicted.y, predicted.z);
    } else {
      localAnimStateRef.current = null;
      const diff = focus.rotY - yaw.current;
      yaw.current += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-12 * delta));
    }
    visible.lerp(target, visible.distanceToSquared(target) > 16 ? 1 : 1 - Math.exp(-(playing ? 24 : 15) * delta));
    const sin = Math.sin(yaw.current), cos = Math.cos(yaw.current);
    pivot.copy(visible);
    pivot.y += PLAYER_HEIGHT * 0.86;
    const shoulder = gl.domElement.clientWidth < gl.domElement.clientHeight ? 0.68 : 0.94;
    const distance = 3.35 * Math.cos(pitch.current);
    eye.set(pivot.x + sin * distance + cos * shoulder,
      pivot.y + Math.sin(pitch.current) * 3.35, pivot.z + cos * distance - sin * shoulder);
    // Recortar de inmediato delante del muro y amortiguar al recuperar distancia.
    const free = campusSegmentFraction(pivot, eye, 0.19);
    arm.current = Math.min(free, arm.current + (free - arm.current) * (1 - Math.exp(-8 * delta)));
    camera.position.lerpVectors(pivot, eye, arm.current);
    aim.set(pivot.x - sin * 4, pivot.y - Math.tan(pitch.current) * 4, pivot.z - cos * 4);
    camera.lookAt(aim);
    firstPersonRef.current = arm.current <= 0.55;
    if (local.current) {
      local.current.position.copy(visible);
      local.current.rotation.y = yaw.current;
      local.current.visible = arm.current > 0.22;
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
