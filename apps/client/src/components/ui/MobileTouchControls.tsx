import { useEffect, useRef, type PointerEvent } from "react";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { movementInput, resetMovementInput } from "../../input/movementInput";

type TouchPoint = { id: number; x: number; y: number };
type PadEvent = PointerEvent<HTMLDivElement>;

export function MobileTouchControls({ healing }: { healing: boolean }) {
  const thumb = useRef<HTMLDivElement>(null);
  const stick = useRef<TouchPoint | null>(null);
  const look = useRef<TouchPoint | null>(null);

  const resetStick = () => {
    stick.current = null;
    movementInput.moveX = movementInput.moveZ = 0;
    movementInput.sprint = false;
    if (thumb.current) thumb.current.style.transform = "";
  };

  useEffect(() => {
    const release = () => {
      resetStick();
      look.current = null;
      resetMovementInput();
    };
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("blur", release);
      release();
    };
  }, []);

  function begin(e: PadEvent, pad: typeof stick) {
    if (pad.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pad.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }

  function updateStick(e: PadEvent) {
    const start = stick.current;
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const radius = e.currentTarget.clientWidth / 3;
    const length = Math.hypot(dx, dy);
    const scale = Math.max(length, radius);
    movementInput.moveX = dx / scale;
    movementInput.moveZ = -dy / scale;
    movementInput.sprint = length >= radius * 0.95;
    if (thumb.current) thumb.current.style.transform = `translate(${dx * radius / scale}px, ${dy * radius / scale}px)`;
  }

  function updateLook(e: PadEvent) {
    const prev = look.current;
    if (!prev || e.pointerId !== prev.id) return;
    movementInput.lookDeltaX += e.clientX - prev.x;
    movementInput.lookDeltaY += e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;
  }

  return (
    <div className="touch-controls" onContextMenu={(e) => e.preventDefault()}>
      <div className="look-pad" aria-label="Desliza para mirar"
        onPointerDown={(e) => begin(e, look)}
        onPointerMove={updateLook}
        onLostPointerCapture={(e) => { if (e.pointerId === look.current?.id) look.current = null; }}
      />
      <div className="stick-pad" aria-label="Desliza para caminar o hasta el borde para correr"
        onPointerDown={(e) => begin(e, stick)}
        onPointerMove={updateStick}
        onLostPointerCapture={(e) => { if (e.pointerId === stick.current?.id) resetStick(); }}>
        <div ref={thumb} />
      </div>
      <div className="touch-actions">
        <button className="strike" onPointerDown={() => purgeRoomClient.sendAttackIntent()}>Atacar</button>
        <button onPointerDown={() => purgeRoomClient.sendAttackIntent({ throwStone: true })}>Lanzar</button>
        <button onPointerDown={() => { movementInput.jump = true; }}>Saltar</button>
        <button className="heal" onPointerDown={() => healing ? purgeRoomClient.sendUseMedkitCancel() : purgeRoomClient.sendUseMedkitStart()}>
          {healing ? "Cancelar" : "✚ Curar"}
        </button>
        <button onPointerDown={() => purgeRoomClient.sendDropActiveItem()}>Soltar</button>
      </div>
    </div>
  );
}
