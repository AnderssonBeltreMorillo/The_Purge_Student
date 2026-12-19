/**
 * Mutable input state shared between keyboard/pointer, touch UI, and the R3F controller.
 * Kept module-local (not React state) to avoid rerenders on every frame.
 */

export interface MovementInputState {
  moveX: number;
  moveZ: number;
  yaw: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
  freeCam: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  pointerLocked: boolean;
  touchMode: boolean;
}

export const movementInput: MovementInputState = {
  moveX: 0,
  moveZ: 0,
  yaw: Math.PI,
  sprint: false,
  crouch: false,
  jump: false,
  freeCam: false,
  lookDeltaX: 0,
  lookDeltaY: 0,
  pointerLocked: false,
  touchMode: false,
};

const listeners = new Set<() => void>();

export function subscribeMovementInput(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyMovementInput(): void {
  for (const l of listeners) l();
}

export function setTouchMode(enabled: boolean): void {
  movementInput.touchMode = enabled;
  notifyMovementInput();
}

export function consumeLookDelta(): { dx: number; dy: number } {
  const dx = movementInput.lookDeltaX;
  const dy = movementInput.lookDeltaY;
  movementInput.lookDeltaX = 0;
  movementInput.lookDeltaY = 0;
  return { dx, dy };
}

export function resetMovementInput(): void {
  movementInput.moveX = 0;
  movementInput.moveZ = 0;
  movementInput.sprint = false;
  movementInput.crouch = false;
  movementInput.jump = false;
  movementInput.lookDeltaX = 0;
  movementInput.lookDeltaY = 0;
}
