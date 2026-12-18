import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import { Group, Vector3 } from "three";
import {
  CAMPUS_COLLIDERS,
  GRAVITY_MPS2,
  JUMP_VELOCITY_MPS,
  MAX_DISPLACEMENT_PER_TICK,
  MOVEMENT_TICK_MS,
  MOVEMENT_TICK_S,
  PLAYER_RADIUS,
  SPRINT_SPEED_MPS,
  WALK_SPEED_MPS,
  clamp,
  resolveCircleAABBCollision,
} from "@purge/shared";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";
import type { PlayerSnapshot } from "../../network/ColyseusClient";
import { CharacterAvatar } from "./CharacterAvatar";
import { consumeLookDelta, movementInput, resetMovementInput } from "../../input/movementInput";

interface LocalMotion {
  x: number; y: number; z: number; rotY: number; velocityY: number; grounded: boolean;
}

function clampDisplacementLocal(cx: number, cz: number, tx: number, tz: number): { x: number; z: number } {
  const dx = tx - cx; const dz = tz - cz; const dist = Math.hypot(dx, dz);
  if (dist <= MAX_DISPLACEMENT_PER_TICK || dist === 0) return { x: tx, z: tz };
  const s = MAX_DISPLACEMENT_PER_TICK / dist;
  return { x: cx + dx * s, z: cz + dz * s };
}

function simulateLocal(motion: LocalMotion, input: { moveX: number; moveZ: number; yaw: number; sprint: boolean; jump: boolean }): LocalMotion {
  let mx = clamp(input.moveX, -1, 1);
  let mz = clamp(input.moveZ, -1, 1);
  const mag = Math.hypot(mx, mz);
  if (mag > 1) { mx /= mag; mz /= mag; }
  const speed = input.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
  const sin = Math.sin(input.yaw); const cos = Math.cos(input.yaw);
  const worldX = mx * cos + mz * -sin;
  const worldZ = mx * -sin + mz * -cos;
  const requestedX = motion.x + worldX * speed * MOVEMENT_TICK_S;
  const requestedZ = motion.z + worldZ * speed * MOVEMENT_TICK_S;
  const limited = clampDisplacementLocal(motion.x, motion.z, requestedX, requestedZ);
  const resolved = resolveCircleAABBCollision(limited.x, limited.z, PLAYER_RADIUS, CAMPUS_COLLIDERS);
  let vy = motion.velocityY; let y = motion.y; let grounded = motion.grounded;
  if (grounded && input.jump) { vy = JUMP_VELOCITY_MPS; grounded = false; }
  if (!grounded || vy !== 0) { vy -= GRAVITY_MPS2 * MOVEMENT_TICK_S; y += vy * MOVEMENT_TICK_S; if (y <= 0) { y = 0; vy = 0; grounded = true; } } else { y = 0; }
  return { x: resolved.x, y, z: resolved.z, rotY: input.yaw, velocityY: vy, grounded };
}

function HpBar3D({ hp, maxHp }: { hp: number; maxHp: number }): React.JSX.Element {
  const pct = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
  const color = pct > 0.5 ? "#34d399" : pct > 0.25 ? "#fbbf24" : "#f87171";
  return (
    <group position={[0, 2.15, 0]}>
      <mesh position={[0, 0, 0]}>
        <planeGeometry args={[0.8, 0.1]} />
        <meshBasicMaterial color="#1f2937" />
      </mesh>
      <mesh position={[-0.4 + (0.8 * pct) / 2, 0, 0.01]}>
        <planeGeometry args={[0.8 * pct, 0.08]} />
        <meshBasicMaterial color={color} />
      </mesh>
    </group>
  );
}

function isGameplayPhase(phase: string): boolean {
  return phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE";
}

function RemoteAvatar({ player, hitFlash }: { player: PlayerSnapshot; hitFlash: number }): React.JSX.Element {
  const group = useRef<Group>(null);
  const target = useRef(new Vector3(player.x, player.y, player.z));
  const initialized = useRef(false);
  useFrame((_state, delta) => {
    if (!group.current) return;
    target.current.set(player.x, player.y, player.z);
    if (!initialized.current) { group.current.position.copy(target.current); initialized.current = true; }
    else { group.current.position.lerp(target.current, 1 - Math.exp(-10 * delta)); }
    let diff = player.rotY - group.current.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    group.current.rotation.y += diff * Math.min(1, delta * 10);
  });
  const flash = Date.now() - hitFlash < 180;
  // Server no sincroniza locomotion; inferencia simple por desplazamiento local.
  const prev = (group.current?.userData.prevPos as Vector3 | undefined) ?? new Vector3(player.x, player.y, player.z);
  const speed = prev.distanceTo(new Vector3(player.x, player.y, player.z));
  if (group.current) group.current.userData.prevPos = new Vector3(player.x, player.y, player.z);
  const locomotion: "idle" | "walk" | "run" = speed > 0.08 ? "run" : speed > 0.01 ? "walk" : "idle";
  return (
    <group ref={group} position={[player.x, player.y, player.z]} rotation={[0, player.rotY, 0]}>
      {flash && <mesh position={[0, 1.0, 0]}><sphereGeometry args={[0.7, 10, 10]} /><meshBasicMaterial color="#ff6666" transparent opacity={0.35} /></mesh>}
      <CharacterAvatar name={player.displayName} isLocal={false} outfitId={player.outfitId} bodyType={player.bodyType} hairstyleId={player.hairstyleId} skinColor={player.skinColor} beardId={player.beardId} hasBackpack={player.hasBackpack} handItemId={player.handItemId} pose="standing" locomotion={locomotion} />
      <HpBar3D hp={player.hp} maxHp={player.maxHp} />
    </group>
  );
}

export function CharacterController(): React.JSX.Element {
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const phase = useGameStore((s) => s.phase);
  const { camera, gl } = useThree();

  const keys = useRef<Record<string, boolean>>({});
  const yaw = useRef(Math.PI);
  const localMotion = useRef<LocalMotion>({ x: 0, y: 0, z: -8, rotY: Math.PI, velocityY: 0, grounded: true });
  const initializedYaw = useRef(false);
  const localGroup = useRef<Group>(null);
  const seq = useRef(0);
  const accumulator = useRef(0);
  const sendAccumulator = useRef(0);
  const prevHpRef = useRef<Record<string, number>>({});
  const [hitFlashes, setHitFlashes] = useState<Record<string, number>>({});
  const [swinging, setSwinging] = useState(false);
  const [localLocomotion, setLocalLocomotion] = useState<"idle" | "walk" | "run">("idle");
  const localLocomotionRef = useRef<"idle" | "walk" | "run">("idle");

  const localPlayer = players.find((p) => p.sessionId === sessionId) ?? null;
  const canMove = isGameplayPhase(phase) && (localPlayer?.isAlive ?? false);

  useEffect(() => {
    movementInput.yaw = yaw.current;
  }, []);

  useEffect(() => {
    const next: Record<string, number> = {};
    let changed = false;
    for (const p of players) {
      const prev = prevHpRef.current[p.sessionId];
      if (prev !== undefined && p.hp < prev) { next[p.sessionId] = Date.now(); changed = true; }
      prevHpRef.current[p.sessionId] = p.hp;
    }
    if (changed) setHitFlashes((old) => ({ ...old, ...next }));
  }, [players]);

  useEffect(() => {
    if (!localPlayer) return;
    const motion = localMotion.current;
    if (!initializedYaw.current) { yaw.current = localPlayer.rotY || Math.PI; movementInput.yaw = yaw.current; initializedYaw.current = true; }
    const dist = Math.hypot(motion.x - localPlayer.x, motion.z - localPlayer.z);
    if (dist > 1.5 || !canMove) {
      motion.x = localPlayer.x; motion.y = localPlayer.y; motion.z = localPlayer.z;
      motion.rotY = localPlayer.rotY; motion.velocityY = 0; motion.grounded = true;
    }
  }, [localPlayer?.x, localPlayer?.y, localPlayer?.z, localPlayer?.rotY, canMove, localPlayer]);

  useEffect(() => {
    const canvas = gl.domElement;

    const syncPointerLock = () => {
      const locked = document.pointerLockElement === canvas;
      movementInput.pointerLocked = locked;
      useGameStore.getState().setPointerLocked(locked);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      keys.current[e.code] = true;
      // Safety: escape is handled by browser for pointer lock; we still clear transient state.
      if (e.code === "Escape") movementInput.pointerLocked = false;
    };
    const onKeyUp = (e: KeyboardEvent) => { keys.current[e.code] = false; };

    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== canvas) return;
      // Pointer lock: mouse movement rotates camera/yaw only. No click-drag required.
      movementInput.lookDeltaX += e.movementX;
      movementInput.lookDeltaY += e.movementY;
    };

    const doAttack = (throwStone: boolean) => {
      const st = useGameStore.getState();
      const me = st.players.find((p) => p.sessionId === st.sessionId);
      if (!me || !me.isAlive || st.phase !== "PURGE_ACTIVE") return;
      purgeRoomClient.sendAttackIntent({ throwStone });
      setSwinging(true);
      window.setTimeout(() => setSwinging(false), 180);
    };

    const onCanvasPointerDown = (e: PointerEvent) => {
      const phaseNow = useGameStore.getState().phase;
      if (!isGameplayPhase(phaseNow)) return;

      // Touch mode uses dedicated UI buttons; avoid pointer-lock/attack conflicts.
      if (movementInput.touchMode && e.pointerType === "touch") return;

      if (document.pointerLockElement !== canvas) {
        // First click requests pointer lock (camera control). It does NOT attack.
        void canvas.requestPointerLock?.();
        return;
      }

      if (e.button === 0) {
        e.preventDefault();
        doAttack(false);
      } else if (e.button === 2) {
        e.preventDefault();
        doAttack(true);
      }
    };

    const onMouseDownCapture = (e: MouseEvent) => {
      // Prevent browser drag/select behavior while controlling camera.
      if (document.pointerLockElement === canvas) e.preventDefault();
    };

    const onContextMenu = (e: MouseEvent) => { e.preventDefault(); };
    const onBlur = () => { keys.current = {}; resetMovementInput(); movementInput.pointerLocked = false; };
    const onPointerLockChange = () => { syncPointerLock(); if (!movementInput.pointerLocked) { /* keep yaw */ } };

    document.addEventListener("pointerlockchange", onPointerLockChange);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("blur", onBlur);
    canvas.addEventListener("pointerdown", onCanvasPointerDown);
    canvas.addEventListener("mousedown", onMouseDownCapture);
    window.addEventListener("contextmenu", onContextMenu);
    syncPointerLock();

    return () => {
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("blur", onBlur);
      canvas.removeEventListener("pointerdown", onCanvasPointerDown);
      canvas.removeEventListener("mousedown", onMouseDownCapture);
      window.removeEventListener("contextmenu", onContextMenu);
      if (document.pointerLockElement === canvas) document.exitPointerLock?.();
      movementInput.pointerLocked = false;
    };
  }, [gl.domElement]);

  // Release pointer lock when leaving gameplay (menus/modals/end).
  useEffect(() => {
    if (isGameplayPhase(phase)) return;
    if (document.pointerLockElement === gl.domElement) document.exitPointerLock?.();
    movementInput.pointerLocked = false;
  }, [phase, gl.domElement]);

  useFrame((_state, delta) => {
    if (!canMove && localPlayer && !localPlayer.isAlive) {
      const target = players.find((p) => p.isAlive && p.sessionId !== sessionId) ?? players.find((p) => p.isAlive) ?? null;
      if (target) {
        const camDistance = 6.0; const camHeight = 3.0;
        const behindX = Math.sin(target.rotY) * camDistance;
        const behindZ = Math.cos(target.rotY) * camDistance;
        camera.position.lerp(new Vector3(target.x + behindX, target.y + camHeight, target.z + behindZ), 1 - Math.exp(-2.5 * delta));
        camera.lookAt(new Vector3(target.x, target.y + 1.1, target.z));
      }
      return;
    }

    if (!canMove || !localPlayer) return;
    const k = keys.current;

    // Pointer lock / touch look delta -> yaw.
    const look = consumeLookDelta();
    const lookSensitivity = movementInput.touchMode ? 0.005 : 0.0032;
    if (look.dx !== 0) yaw.current -= look.dx * lookSensitivity;
    // Keyboard fallback (kept for accessibility/testing; does not fight pointer lock).
    if (k["ArrowLeft"]) yaw.current += delta * 2.2;
    if (k["ArrowRight"]) yaw.current -= delta * 2.2;
    movementInput.yaw = yaw.current;

    const keyboardMoveX = (k["KeyD"] ? 1 : 0) - (k["KeyA"] ? 1 : 0);
    const keyboardMoveZ = (k["KeyW"] || k["ArrowUp"] ? 1 : 0) - (k["KeyS"] || k["ArrowDown"] ? 1 : 0);
    const touchMoveX = movementInput.touchMode ? movementInput.moveX : 0;
    const touchMoveZ = movementInput.touchMode ? movementInput.moveZ : 0;
    const moveX = clamp(keyboardMoveX + touchMoveX, -1, 1);
    const moveZ = clamp(keyboardMoveZ + touchMoveZ, -1, 1);
    const sprint = Boolean(k["ShiftLeft"] || k["ShiftRight"]) || (movementInput.touchMode && movementInput.sprint);
    const jump = Boolean(k["Space"]) || (movementInput.touchMode && movementInput.jump);

    const input = { moveX, moveZ, yaw: yaw.current, sprint, jump };
    const moving = Math.abs(input.moveX) > 0.01 || Math.abs(input.moveZ) > 0.01;
    const nextLocomotion: "idle" | "walk" | "run" = !moving ? "idle" : (input.sprint ? "run" : "walk");
    if (nextLocomotion !== localLocomotionRef.current) { localLocomotionRef.current = nextLocomotion; setLocalLocomotion(nextLocomotion); }

    accumulator.current += delta;
    const step = MOVEMENT_TICK_MS / 1000;
    while (accumulator.current >= step) { localMotion.current = simulateLocal(localMotion.current, input); accumulator.current -= step; }

    sendAccumulator.current += delta;
    if (sendAccumulator.current >= step) {
      sendAccumulator.current = 0; seq.current += 1;
      purgeRoomClient.sendPlayerInput({ moveX: input.moveX, moveZ: input.moveZ, yaw: input.yaw, sprint: input.sprint, jump: input.jump, seq: seq.current });
    }

    // Consume one-shot jump from touch (keyboard is level-based).
    if (movementInput.touchMode) movementInput.jump = false;

    if (localGroup.current) {
      localGroup.current.position.set(localMotion.current.x, localMotion.current.y, localMotion.current.z);
      localGroup.current.rotation.y = localMotion.current.rotY;
    }

    const camDistance = 5.2; const camHeight = 2.6;
    const behindX = Math.sin(localMotion.current.rotY) * camDistance;
    const behindZ = Math.cos(localMotion.current.rotY) * camDistance;
    camera.position.lerp(new Vector3(localMotion.current.x + behindX, localMotion.current.y + camHeight, localMotion.current.z + behindZ), 1 - Math.exp(-5 * delta));
    camera.lookAt(new Vector3(localMotion.current.x, localMotion.current.y + 1.2, localMotion.current.z));
  });

  return (
    <group name="PLAYERS">
      {players.filter((p) => p.isAlive).map((p) => {
        const isLocal = p.sessionId === sessionId;
        if (isLocal) {
          return (
            <group key={p.sessionId} ref={localGroup} position={[p.x, p.y, p.z]} rotation={[0, p.rotY, 0]}>
              {swinging && <mesh position={[0.45, 1.0, -0.45]} rotation={[0.5, 0, 0]}><boxGeometry args={[0.12, 0.6, 0.12]} /><meshStandardMaterial color="#fde68a" emissive="#f59e0b" emissiveIntensity={0.8} /></mesh>}
              <CharacterAvatar name={p.displayName} isLocal outfitId={p.outfitId} bodyType={p.bodyType} hairstyleId={p.hairstyleId} skinColor={p.skinColor} beardId={p.beardId} hasBackpack={p.hasBackpack} handItemId={p.handItemId} pose="standing" locomotion={localLocomotion} isAttacking={swinging} />
            </group>
          );
        }
        return <RemoteAvatar key={p.sessionId} player={p} hitFlash={hitFlashes[p.sessionId] ?? 0} />;
      })}
    </group>
  );
}
