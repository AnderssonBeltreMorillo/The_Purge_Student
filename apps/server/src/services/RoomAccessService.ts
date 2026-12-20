import {
  ACTION_BURST_LIMIT, ACTION_WINDOW_MS, CLIENT_MESSAGES as C,
  MOVEMENT_TICK_MS, type ClientMessageType, type GamePhase,
} from "@purge/shared";

const GLOBAL_NON_INPUT_BURST_LIMIT = ACTION_BURST_LIMIT * 4;

/** Los alias comparten cuota; los inputs tienen margen para ráfagas de red y existe tope global anti-flood. */
export class RoomAccessService {
  private readonly windows = new Map<string, Map<ClientMessageType, number[]>>();
  private readonly globalNonInputWindows = new Map<string, number[]>();

  allow(sessionId: string, type: ClientMessageType, now: number): boolean {
    const action = type === C.READY ? C.TOGGLE_READY : type;
    const isInput = action === C.PLAYER_INPUT;
    const limit = isInput
      ? Math.ceil(ACTION_WINDOW_MS / MOVEMENT_TICK_MS) * 2
      : ACTION_BURST_LIMIT;

    if (!isInput) {
      const globalRecent = this.globalNonInputWindows.get(sessionId) ?? [];
      while (globalRecent.length && now - globalRecent[0] >= ACTION_WINDOW_MS) globalRecent.shift();
      if (globalRecent.length >= GLOBAL_NON_INPUT_BURST_LIMIT) return false;
      globalRecent.push(now);
      this.globalNonInputWindows.set(sessionId, globalRecent);
    }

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
    this.globalNonInputWindows.delete(sessionId);
  }
}

export interface RoomControlOptions {
  readonly isAdmin?: boolean;
  readonly nodeEnv?: string;
}

export function canControlRoom(
  type: ClientMessageType,
  phase: GamePhase,
  sessionId: string,
  host: string,
  debugFlag?: string,
  options?: RoomControlOptions,
): boolean {
  if (type === C.DEBUG_SKIP_PHASE || type === C.DEBUG_START_PURGE) {
    if (options?.nodeEnv === "production") return false;
    if (debugFlag !== "true") return false;
    if (options?.isAdmin !== undefined) return options.isAdmin;
    return true;
  }
  if (type === C.RESET_MATCH_REQUEST) return phase === "MATCH_END" && !!host && sessionId === host;
  return true;
}
