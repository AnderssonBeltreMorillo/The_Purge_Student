import {
  ACTION_BURST_LIMIT, ACTION_WINDOW_MS, CLIENT_MESSAGES as C,
  MOVEMENT_TICK_MS, type ClientMessageType, type GamePhase,
} from "@purge/shared";

/** Los alias comparten cuota; los inputs tienen margen para ráfagas de red. */
export class RoomAccessService {
  private readonly windows = new Map<string, Map<ClientMessageType, number[]>>();

  allow(sessionId: string, type: ClientMessageType, now: number): boolean {
    const action = type === C.READY ? C.TOGGLE_READY : type;
    const limit = action === C.PLAYER_INPUT
      ? Math.ceil(ACTION_WINDOW_MS / MOVEMENT_TICK_MS) * 2
      : ACTION_BURST_LIMIT;
    let actions = this.windows.get(sessionId);
    if (!actions) this.windows.set(sessionId, actions = new Map());
    const recent = actions.get(action) ?? [];
    while (recent.length && now - recent[0] >= ACTION_WINDOW_MS) recent.shift();
    if (recent.length >= limit) return false;
    recent.push(now);
    actions.set(action, recent);
    return true;
  }

  leave(sessionId: string): void {
    this.windows.delete(sessionId);
  }
}

export function canControlRoom(
  type: ClientMessageType, phase: GamePhase, sessionId: string, host: string, debugFlag?: string,
): boolean {
  if (type === C.DEBUG_SKIP_PHASE || type === C.DEBUG_START_PURGE) return debugFlag === "true";
  if (type === C.RESET_MATCH_REQUEST) return phase === "MATCH_END" && !!host && sessionId === host;
  return true;
}
