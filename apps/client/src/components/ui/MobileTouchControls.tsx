import { useEffect, useRef, type PointerEvent } from "react";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { movementInput, resetMovementInput } from "../../input/movementInput";

type TouchPoint = { id: number; x: number; y: number };
type PadEvent = PointerEvent<HTMLDivElement>;

export function MobileTouchControls({
  healing,
  crouched,
  seated,
  nearbySeatId,
  freeCamera,
  dodgeCooldownMs,
  canUseOwnerWave,
  areaCooldownMs,
  purgeActive,
}: {
  healing: boolean;
  crouched: boolean;
  seated: boolean;
  nearbySeatId: string | null;
  freeCamera: boolean;
  dodgeCooldownMs: number;
  canUseOwnerWave: boolean;
  areaCooldownMs: number;
  purgeActive: boolean;
}) {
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
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Algunos navegadores móviles rechazan setPointerCapture en gestos cancelados.
    }
    pad.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }

  function endLook(e: PadEvent) {
    if (e.pointerId === look.current?.id) {
      look.current = null;
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    }
  }

  function endStick(e: PadEvent) {
    if (e.pointerId === stick.current?.id) {
      resetStick();
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    }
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
    movementInput.sprint = !movementInput.crouch && length >= radius * 0.8;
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
        onPointerUp={endLook}
        onPointerCancel={endLook}
        onLostPointerCapture={endLook}
      />
      <div className="stick-pad" aria-label="Desliza para caminar o hasta el borde para correr"
        onPointerDown={(e) => begin(e, stick)}
        onPointerMove={updateStick}
        onPointerUp={endStick}
        onPointerCancel={endStick}
        onLostPointerCapture={endStick}>
        <div ref={thumb} />
      </div>
      <div className="touch-actions">
        <button className="strike" onPointerDown={() => purgeRoomClient.sendAttackIntent()}>Atacar</button>
        <button
          disabled={dodgeCooldownMs > 0}
          onPointerDown={() => {
            movementInput.crouch = false;
            purgeRoomClient.sendDodgeIntent();
          }}
        >
          {dodgeCooldownMs > 0 ? `Esq ${Math.ceil(dodgeCooldownMs / 1000)}s` : "Esquivar"}
        </button>
        <button onPointerDown={() => { movementInput.crouch = false; movementInput.jump = true; }}>Saltar</button>
        <button
          className={crouched ? "active" : ""}
          aria-pressed={crouched}
          onPointerDown={() => { movementInput.crouch = !movementInput.crouch; }}
        >
          {crouched ? "De pie" : "Agach."}
        </button>
        <button
          className={freeCamera ? "active" : ""}
          aria-pressed={freeCamera}
          onPointerDown={() => { movementInput.freeCam = !movementInput.freeCam; }}
        >
          360°
        </button>
        {(seated || nearbySeatId) && (
          <button
            className={seated ? "active" : ""}
            aria-pressed={seated}
            onPointerDown={() => purgeRoomClient.sendSeatToggle(seated ? undefined : nearbySeatId ?? undefined)}
          >
            {seated ? "Levantarse" : "Sentarse"}
          </button>
        )}
        <button className="heal" onPointerDown={() => healing ? purgeRoomClient.sendUseMedkitCancel() : purgeRoomClient.sendUseMedkitStart()}>
          {healing ? "Cancelar" : "✚ Curar"}
        </button>
        <button onPointerDown={() => purgeRoomClient.sendAttackIntent({ throwStone: true })}>Lanzar</button>
        <button onPointerDown={() => purgeRoomClient.sendDropActiveItem()}>Soltar</button>
        {canUseOwnerWave && (
          <button
            className="owner-wave"
            disabled={areaCooldownMs > 0 || !purgeActive}
            onPointerDown={() => purgeRoomClient.sendOwnerAreaAttack()}
          >
            {areaCooldownMs > 0 ? `Onda ${Math.ceil(areaCooldownMs / 1000)}s` : "Onda"}
          </button>
        )}
      </div>
    </div>
  );
}
