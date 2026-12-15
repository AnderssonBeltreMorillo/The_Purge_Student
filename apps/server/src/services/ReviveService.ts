import { BASE_HEALTH, REVIVE_COST_POINTS, ZONE_INFIRMARY_ED2, pointInsideAABB } from "@purge/shared";

export interface RevivePlayerLike {
  sessionId: string;
  teamId: string;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  isAlive: boolean;
  revivesDone: number;
  handItemId: string;
  pocketItemId: string;
  hasBackpack: boolean;
  backpackWeapons: string[];
  backpackMedkits: number;
}
export interface ReviveTeamLike { id: string; points: number; memberSessionIds: string[]; }
export interface ReviveResult { ok: boolean; reason?: string }

export function canRevive(params: {
  phase: string;
  rescuer: RevivePlayerLike;
  target: RevivePlayerLike;
  team: ReviveTeamLike | null;
}): ReviveResult {
  const { phase, rescuer, target, team } = params;
  if (!(phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE")) {
    return { ok: false, reason: "No se puede revivir en esta fase." };
  }
  if (!rescuer.isAlive) return { ok: false, reason: "Debes estar vivo para revivir." };
  if (!rescuer.teamId || !team) return { ok: false, reason: "Necesitas pertenecer a un equipo." };
  if (!pointInsideAABB(rescuer.x, rescuer.y, rescuer.z, ZONE_INFIRMARY_ED2)) {
    return { ok: false, reason: "Debes estar dentro de la Enfermería del Edificio 2." };
  }
  if (target.sessionId === rescuer.sessionId) return { ok: false, reason: "No puedes revivirte a ti mismo." };
  if (target.teamId !== rescuer.teamId) return { ok: false, reason: "Solo puedes revivir a un compañero de tu equipo." };
  if (target.isAlive) return { ok: false, reason: "Ese jugador ya está vivo." };
  if (team.points < REVIVE_COST_POINTS) return { ok: false, reason: `Puntos insuficientes (se requieren ${REVIVE_COST_POINTS}).` };
  return { ok: true };
}

export function applyRevive(params: { rescuer: RevivePlayerLike; target: RevivePlayerLike; team: ReviveTeamLike }): void {
  const { rescuer, target, team } = params;
  team.points -= REVIVE_COST_POINTS;
  rescuer.revivesDone += 1;
  // reaparecer dentro de enfermería (zona segura)
  target.x = (ZONE_INFIRMARY_ED2.min.x + ZONE_INFIRMARY_ED2.max.x) / 2;
  target.y = 0;
  target.z = (ZONE_INFIRMARY_ED2.min.z + ZONE_INFIRMARY_ED2.max.z) / 2;
  target.hp = BASE_HEALTH;
  target.maxHp = BASE_HEALTH;
  target.isAlive = true;
  target.handItemId = "";
  target.pocketItemId = "";
  target.hasBackpack = false;
  target.backpackWeapons = [];
  target.backpackMedkits = 0;
}
