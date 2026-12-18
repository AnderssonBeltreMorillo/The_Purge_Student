import { useEffect, useMemo, useRef, useState } from "react";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";
import { movementInput, setTouchMode } from "../../input/movementInput";

function isCoarsePointerDevice(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)")?.matches ?? false;
  const touchPoints = navigator.maxTouchPoints ?? 0;
  return coarse || touchPoints > 0;
}

interface StickState {
  active: boolean;
  originX: number;
  originY: number;
  dx: number;
  dy: number;
}

const STICK_RADIUS = 52;

export function MobileTouchControls(): React.JSX.Element | null {
  const phase = useGameStore((s) => s.phase);
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const touchMode = useGameStore((s) => s.touchMode);
  const setStoreTouchMode = useGameStore((s) => s.setTouchMode);
  const nearbyPickup = useGameStore((s) => s.nearbyPickup);

  const [stick, setStick] = useState<StickState>({ active: false, originX: 0, originY: 0, dx: 0, dy: 0 });
  const lookPointerId = useRef<number | null>(null);
  const lastLook = useRef<{ x: number; y: number } | null>(null);
  const stickPointerId = useRef<number | null>(null);

  const me = players.find((p) => p.sessionId === sessionId) ?? null;
  const canUse = (phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE") && (me?.isAlive ?? false);

  useEffect(() => {
    const auto = isCoarsePointerDevice();
    if (auto) {
      setStoreTouchMode(true);
      setTouchMode(true);
    }
    return () => {
      // don't force-disable on unmount; store owns it
    };
  }, [setStoreTouchMode]);

  useEffect(() => {
    setTouchMode(touchMode);
    if (!touchMode) {
      movementInput.moveX = 0;
      movementInput.moveZ = 0;
      movementInput.sprint = false;
      movementInput.jump = false;
    }
  }, [touchMode]);

  useEffect(() => {
    if (!canUse) {
      movementInput.moveX = 0;
      movementInput.moveZ = 0;
      movementInput.sprint = false;
    }
  }, [canUse]);

  const stickStyle = useMemo(() => {
    return { transform: `translate(${stick.dx}px, ${stick.dy}px)` };
  }, [stick.dx, stick.dy]);

  if (!touchMode || !canUse) return null;

  const updateStickAxes = (dx: number, dy: number) => {
    const clampedX = Math.max(-STICK_RADIUS, Math.min(STICK_RADIUS, dx));
    const clampedY = Math.max(-STICK_RADIUS, Math.min(STICK_RADIUS, dy));
    const nx = clampedX / STICK_RADIUS;
    const ny = clampedY / STICK_RADIUS;
    movementInput.moveX = nx;
    // Screen Y down means backward (negative forward). Forward is +moveZ in our controller mapping.
    movementInput.moveZ = -ny;
    movementInput.sprint = Math.hypot(nx, ny) >= 0.95;
    setStick((s) => ({ ...s, dx: clampedX, dy: clampedY }));
  };

  const onStickDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    stickPointerId.current = e.pointerId;
    setStick({ active: true, originX: e.clientX, originY: e.clientY, dx: 0, dy: 0 });
    movementInput.moveX = 0;
    movementInput.moveZ = 0;
    movementInput.sprint = false;
  };
  const onStickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerId.current !== e.pointerId) return;
    updateStickAxes(e.clientX - stick.originX, e.clientY - stick.originY);
  };
  const onStickUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerId.current !== e.pointerId) return;
    stickPointerId.current = null;
    setStick({ active: false, originX: 0, originY: 0, dx: 0, dy: 0 });
    movementInput.moveX = 0;
    movementInput.moveZ = 0;
    movementInput.sprint = false;
  };

  const onLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    lookPointerId.current = e.pointerId;
    lastLook.current = { x: e.clientX, y: e.clientY };
  };
  const onLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId || !lastLook.current) return;
    const dx = e.clientX - lastLook.current.x;
    const dy = e.clientY - lastLook.current.y;
    lastLook.current = { x: e.clientX, y: e.clientY };
    // Feed look delta; CharacterController consumes it and rotates yaw.
    movementInput.lookDeltaX += dx;
    movementInput.lookDeltaY += dy;
  };
  const onLookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
    lookPointerId.current = null;
    lastLook.current = null;
  };

  const doAction = (action: "attack" | "throw" | "jump" | "heal" | "drop" | "pickup") => {
    const st = useGameStore.getState();
    const currentMe = st.players.find((p) => p.sessionId === st.sessionId);
    if (!currentMe || !currentMe.isAlive) return;
    if (action === "attack") purgeRoomClient.sendAttackIntent({ throwStone: false });
    if (action === "throw") purgeRoomClient.sendAttackIntent({ throwStone: true });
    if (action === "jump") { movementInput.jump = true; }
    if (action === "heal") purgeRoomClient.sendUseMedkitStart();
    if (action === "drop") purgeRoomClient.sendDropActiveItem();
    if (action === "pickup") {
      const near = useGameStore.getState().nearbyPickup;
      if (near) purgeRoomClient.sendPickupItem(near.worldItemId, near.isBackpack);
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-30 select-none">
      {/* Joystick (left) */}
      <div
        className="pointer-events-auto absolute bottom-6 left-6 h-36 w-36 rounded-full border border-slate-400/30 bg-slate-950/25 backdrop-blur-sm touch-none"
        onPointerDown={onStickDown}
        onPointerMove={onStickMove}
        onPointerUp={onStickUp}
        onPointerCancel={onStickUp}
      >
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="h-14 w-14 rounded-full border border-slate-300/30 bg-slate-700/30" />
        </div>
        <div className="absolute left-1/2 top-1/2 h-14 w-14 -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-200/50 bg-sky-400/25" style={stickStyle} />
        <div className="absolute inset-x-0 -bottom-5 text-center text-[10px] font-semibold tracking-wide text-slate-200/80">MOVER / SPRINT</div>
      </div>

      {/* Camera look area (right side) */}
      <div
        className="pointer-events-auto absolute bottom-0 right-0 top-24 w-[45%] touch-none"
        onPointerDown={onLookDown}
        onPointerMove={onLookMove}
        onPointerUp={onLookUp}
        onPointerCancel={onLookUp}
      >
        <div className="absolute bottom-28 right-6 rounded-full border border-slate-400/20 bg-slate-950/15 px-3 py-1 text-[10px] text-slate-200/70">
          Desliza aquí para mirar
        </div>
      </div>

      {/* Action buttons */}
      <div className="pointer-events-auto absolute bottom-6 right-6 flex flex-col items-end gap-2">
        <div className="flex gap-2">
          <button type="button" className="h-14 w-14 rounded-full border border-rose-300/50 bg-rose-500/25 text-[10px] font-bold text-rose-50 active:scale-95" onPointerDown={(e) => { e.preventDefault(); doAction("attack"); }}>ATACAR</button>
          <button type="button" className="h-14 w-14 rounded-full border border-amber-300/50 bg-amber-500/25 text-[10px] font-bold text-amber-50 active:scale-95" onPointerDown={(e) => { e.preventDefault(); doAction("throw"); }}>LANZAR</button>
        </div>
        <div className="flex gap-2">
          <button type="button" className="h-12 w-12 rounded-full border border-sky-300/50 bg-sky-500/25 text-[10px] font-bold text-sky-50 active:scale-95" onPointerDown={(e) => { e.preventDefault(); doAction("jump"); }}>SALTAR</button>
          <button type="button" className="h-12 w-12 rounded-full border border-emerald-300/50 bg-emerald-500/25 text-[10px] font-bold text-emerald-50 active:scale-95" onPointerDown={(e) => { e.preventDefault(); doAction("heal"); }}>CURAR</button>
        </div>
        <div className="flex gap-2">
          <button type="button" className="h-11 rounded-full border border-slate-300/40 bg-slate-700/35 px-3 text-[10px] font-bold text-slate-100 active:scale-95" onPointerDown={(e) => { e.preventDefault(); doAction("pickup"); }}>RECOGER (F){nearbyPickup ? ` • ${nearbyPickup.label}` : ""}</button>
          <button type="button" className="h-11 w-11 rounded-full border border-slate-300/40 bg-slate-700/35 text-[10px] font-bold text-slate-100 active:scale-95" onPointerDown={(e) => { e.preventDefault(); doAction("drop"); }}>G</button>
        </div>
      </div>
    </div>
  );
}
