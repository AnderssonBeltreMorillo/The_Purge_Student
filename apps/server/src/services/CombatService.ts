import {
  ATTACK_CONE_MIN_DOT,
  COMBO_RESET_MS,
  COMBO_STEPS,
  DEFAULT_CHARACTER_APPEARANCE,
  HEAVY_HIT_DAMAGE_THRESHOLD,
  INJURED_HP_RATIO,
  OWNER_AREA_ATTACK_ANIM_MS,
  OWNER_AREA_ATTACK_COOLDOWN_MS,
  OWNER_AREA_ATTACK_DAMAGE,
  OWNER_AREA_ATTACK_KNOCKBACK_M,
  OWNER_AREA_ATTACK_RADIUS_M,
  OWNER_MAGIC_ATTACK_COOLDOWN_MS,
  OWNER_MAGIC_ATTACK_DAMAGE,
  OWNER_MAGIC_ATTACK_RANGE_M,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  getItemDefinition,
  getNpcWeaponCooldownMs,
  isItemId,
  POINTS_PER_INDIVIDUAL_KILL,
  POINTS_PER_TEAM_KILL,
  POINTS_PER_SOLO_KILL,
  XP_KILL,
  campusSegmentFraction,
  clampToMapBounds,
  npcStats,
  resolveCampusCollisions,
  type AttackStyle,
  type GamePhase,
  type ItemDefinition,
  type NpcModel,
} from "@purge/shared";
import { dropPosition, type WorldItemLike } from "./InventoryService.js";

export interface CombatPlayerLike {
  sessionId: string;
  displayName: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  hp: number;
  maxHp: number;
  isAlive: boolean;
  lastAttackAt: number;
  attackReadyAt: number;
  healingUntil: number;
  kills: number;
  deaths: number;
  uniqueToolsUsed: string[];
  handItemId: string;
  pocketItemId: string;
  hasBackpack: boolean;
  backpackWeapons: string[];
  backpackMedkits: number;
  modelId?: string;
  outfitId: string;
  clothingColor?: string;
  bodyType: string;
  hairstyleId: string;
  skinColor: string;
  beardId: string;
  teamId: string;
  immunityUntil?: number;
  pointsEarned: number;
  npcModel?: NpcModel | "";
  npcBonusXp?: number;
  leaderLevel?: number;
  /** Solo true para el propietario verificado con skin exclusiva equipada. */
  allowUnarmedMagic?: boolean;
  comboStep?: number;
  dodgeUntil?: number;
  areaAttackReadyAt?: number;
  lastAreaAttackAt?: number;
  wasMoving?: boolean;
}

export type DroppedWorldItem = WorldItemLike;

export interface CorpseData {
  id: string;
  playerSessionId: string;
  npcModel?: NpcModel | "";
  displayName: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  modelId: string;
  outfitId: string;
  clothingColor: string;
  bodyType: string;
  hairstyleId: string;
  skinColor: string;
  beardId: string;
  diedMoving?: boolean;
}

export interface AttackResult {
  ok: boolean;
  reason?: string;
  damage?: number;
  killed?: boolean;
  dodged?: boolean;
  heavyHit?: boolean;
  comboStep?: number;
  droppedItems?: DroppedWorldItem[];
  corpse?: CorpseData;
  thrownWorldItem?: DroppedWorldItem;
  attackStyle?: AttackStyle;
}

export interface OwnerAreaAttackHit {
  readonly target: CombatPlayerLike;
  readonly damage: number;
  readonly killed: boolean;
  readonly dodged: boolean;
  readonly heavyHit: boolean;
  readonly result: AttackResult;
}

export interface OwnerAreaAttackOutcome {
  readonly ok: boolean;
  readonly code?: string;
  readonly reason?: string;
  readonly hits: readonly OwnerAreaAttackHit[];
}

type Combatant = Pick<CombatPlayerLike, "sessionId" | "x" | "y" | "z" | "rotY" | "teamId" | "isAlive" | "handItemId"> & {
  allowUnarmedMagic?: boolean;
};

export function getWeaponFromHand(handItemId: string): ItemDefinition | null {
  if (!isItemId(handItemId)) return null;
  const item = getItemDefinition(handItemId);
  return item.kind === "WEAPON" ? item : null;
}

export function getNpcDamageMultiplier(attacker: Pick<CombatPlayerLike, "npcModel" | "teamId" | "leaderLevel">): number {
  if (!attacker.npcModel) return 1;
  return npcStats(attacker.npcModel, attacker.teamId, attacker.leaderLevel ?? 1).damageMultiplier;
}

export function getNpcAttackCooldownMultiplier(attacker: Pick<CombatPlayerLike, "npcModel" | "teamId" | "leaderLevel">): number {
  if (!attacker.npcModel) return 1;
  return npcStats(attacker.npcModel, attacker.teamId, attacker.leaderLevel ?? 1).attackCooldownMultiplier;
}

// Sin mitigación oculta: la resistencia real de cada rol corresponde exactamente a su `maxHp`
// (Rosy 220 > Servicio 170 > Encargados 150 > Maestros 105 == Rector Jimmy 105 > Choferes 85).
export function getNpcIncomingDamageMultiplier(target: Pick<CombatPlayerLike, "npcModel" | "teamId">): number {
  void target;
  return 1;
}

export function getNpcKillXp(target: Pick<CombatPlayerLike, "npcModel">): number {
  if (!target.npcModel) return 0;
  return Math.max(0, npcStats(target.npcModel, false).killXp - XP_KILL);
}

function isInFront(attacker: Combatant, target: Combatant): boolean {
  const dx = target.x - attacker.x;
  const dz = target.z - attacker.z;
  const dot = -Math.sin(attacker.rotY) * dx - Math.cos(attacker.rotY) * dz;
  return dot >= ATTACK_CONE_MIN_DOT * Math.hypot(dx, dz);
}

const ATTACK_LOS_HEIGHT_M = 1.15;
function hasAttackLineOfSight(
  a: Pick<CombatPlayerLike, "x" | "y" | "z">,
  b: Pick<CombatPlayerLike, "x" | "y" | "z">,
): boolean {
  return (
    campusSegmentFraction(
      { x: a.x, y: a.y + ATTACK_LOS_HEIGHT_M, z: a.z },
      { x: b.x, y: b.y + ATTACK_LOS_HEIGHT_M, z: b.z },
    ) === 1
  );
}

/** Un objetivo explícito no permite seleccionar a otro si falla la validación. */
export function resolveAttackTarget<T extends Combatant>(
  attacker: Combatant,
  players: Iterable<T>,
  targetSessionId?: string,
  throwStone = false,
): T | null {
  const weapon = getWeaponFromHand(attacker.handItemId);
  const range = throwStone
    ? weapon?.throwRangeMeters
    : weapon
      ? weapon.rangeMeters
      : attacker.allowUnarmedMagic
        ? OWNER_MAGIC_ATTACK_RANGE_M
        : 0;
  const maxRange = range ?? 0;
  if (maxRange <= 0) return null;

  const isValidTarget = (p: T): boolean => {
    if (!p.isAlive || p.sessionId === attacker.sessionId || (p.teamId && p.teamId === attacker.teamId)) return false;
    const distance = Math.hypot(p.x - attacker.x, p.y - attacker.y, p.z - attacker.z);
    return distance <= maxRange && isInFront(attacker, p) && hasAttackLineOfSight(attacker, p);
  };

  if (targetSessionId) {
    for (const p of players) {
      if (p.sessionId === targetSessionId) {
        if (isValidTarget(p)) return p;
        // Al lanzar un proyectil contra un objetivo inválido/fuera de alcance, lanzar al frente en vez de bloquear.
        if (throwStone) return null;
        break;
      }
    }
  }

  let nearest: T | null = null;
  let bestDistance = maxRange;
  for (const p of players) {
    if (!isValidTarget(p)) continue;
    const distance = Math.hypot(p.x - attacker.x, p.y - attacker.y, p.z - attacker.z);
    if (distance <= bestDistance) {
      nearest = p;
      bestDistance = distance;
    }
  }
  return nearest;
}

interface ScoredPlayer {
  teamId: string;
  pointsEarned: number;
  kills: number;
}

interface ScoredTeam {
  points: number;
  memberSessionIds: Iterable<string>;
}

/** Único punto de acreditación tras una baja confirmada, incluso para aliados caídos. */
export function awardKill(
  attacker: ScoredPlayer,
  teams: Pick<Map<string, ScoredTeam>, "get">,
  players: Pick<Map<string, ScoredPlayer>, "get">,
): void {
  attacker.kills += POINTS_PER_INDIVIDUAL_KILL;
  if (!attacker.teamId) {
    attacker.pointsEarned += POINTS_PER_SOLO_KILL;
    return;
  }
  const team = teams.get(attacker.teamId);
  if (!team) return;
  team.points += POINTS_PER_TEAM_KILL;
  for (const id of team.memberSessionIds) {
    const member = players.get(id);
    if (member?.teamId === attacker.teamId) member.pointsEarned += POINTS_PER_TEAM_KILL;
  }
}

export function performAttack(params: {
  phase: GamePhase;
  attacker: CombatPlayerLike;
  target: CombatPlayerLike | null;
  now: number;
  throwStone?: boolean;
  nextDroppedItemId: (suffix: string) => string;
}): AttackResult {
  const { phase, attacker, target, now, throwStone = false, nextDroppedItemId } = params;
  if (phase !== "PURGE_ACTIVE") return { ok: false, reason: "Solo puedes atacar durante la Purga Activa." };
  if (!attacker.isAlive) return { ok: false, reason: "No puedes atacar estando eliminado." };
  if ((attacker.immunityUntil ?? 0) > now) return { ok: false, reason: "Tienes inmunidad temporal tras la fusión." };
  if ((attacker.dodgeUntil ?? 0) > now) return { ok: false, reason: "No puedes atacar mientras esquivas." };
  if (attacker.healingUntil > 0) return { ok: false, reason: "Cancela la curación para atacar." };
  if (now < attacker.attackReadyAt) return { ok: false, reason: "Ataque en cooldown." };

  const weapon = getWeaponFromHand(attacker.handItemId);
  const useUnarmedMagic = !weapon && !throwStone && attacker.allowUnarmedMagic === true;
  if (!weapon && !useUnarmedMagic) return { ok: false, reason: "Equipa un utensilio para atacar." };
  const range = useUnarmedMagic
    ? OWNER_MAGIC_ATTACK_RANGE_M
    : throwStone
      ? weapon?.throwRangeMeters
      : weapon?.rangeMeters;
  if (!range) return { ok: false, reason: "Solo se pueden lanzar la Piedra y el Libro." };

  if (target) {
    if (!target.isAlive) return { ok: false, reason: "El objetivo ya está eliminado." };
    if (attacker.sessionId === target.sessionId) return { ok: false, reason: "No puedes atacarte." };
    if (attacker.teamId && attacker.teamId === target.teamId) return { ok: false, reason: "Fuego amigo desactivado." };
    if ((target.immunityUntil ?? 0) > now) return { ok: false, reason: "El objetivo tiene inmunidad temporal." };
    const distance = Math.hypot(target.x - attacker.x, target.y - attacker.y, target.z - attacker.z);
    if (distance > range) return { ok: false, reason: `Fuera de alcance (máx. ${range} m).` };
    if (!isInFront(attacker, target)) return { ok: false, reason: "El objetivo no está delante de ti." };
    if (!hasAttackLineOfSight(attacker, target)) return { ok: false, reason: "Objetivo tras un obstáculo." };
  }

  const baseCooldownMs = useUnarmedMagic ? OWNER_MAGIC_ATTACK_COOLDOWN_MS : weapon!.cooldownMs;
  const baseDamage = useUnarmedMagic ? OWNER_MAGIC_ATTACK_DAMAGE : weapon!.damage;
  const attackStyle: AttackStyle = useUnarmedMagic
    ? "magic_unarmed"
    : !throwStone && attacker.allowUnarmedMagic === true
      ? "telekinesis"
      : "melee";

  const prevAttackAt = attacker.lastAttackAt;
  const nextComboStep = !throwStone && !useUnarmedMagic && prevAttackAt > 0 && now - prevAttackAt <= COMBO_RESET_MS
    ? ((attacker.comboStep ?? 0) + 1) % COMBO_STEPS
    : 0;
  attacker.comboStep = nextComboStep;

  // Incluso un fallo consume el enfriamiento del arma usada, no el de la siguiente.
  attacker.lastAttackAt = now;
  const attackCooldownMs =
    attacker.npcModel && weapon
      ? getNpcWeaponCooldownMs(attacker.npcModel, attacker.teamId, weapon.id, attacker.leaderLevel ?? 1)
      : Math.round(baseCooldownMs * getNpcAttackCooldownMultiplier(attacker));
  attacker.attackReadyAt = now + attackCooldownMs;
  const result: AttackResult = { ok: true, killed: false, attackStyle, comboStep: nextComboStep };
  if (throwStone && weapon) {
    const dx = target ? target.x - attacker.x : -Math.sin(attacker.rotY) * range;
    const dz = target ? target.z - attacker.z : -Math.cos(attacker.rotY) * range;
    attacker.handItemId = "";
    result.thrownWorldItem = {
      id: nextDroppedItemId("throw"),
      itemKey: weapon.id,
      ...dropPosition(attacker, dx, dz),
      isBackpack: false,
    };
  }

  if (!target) return { ...result, reason: "Sin impacto." };
  if ((target.dodgeUntil ?? 0) > now) {
    return { ...result, damage: 0, killed: false, dodged: true, reason: "El objetivo esquivó el ataque." };
  }
  const rawDamage = baseDamage * getNpcDamageMultiplier(attacker);
  const mitigated = Math.max(1, Math.round(rawDamage * getNpcIncomingDamageMultiplier(target)));
  result.damage = Math.min(target.hp, mitigated);
  target.hp -= result.damage;
  target.healingUntil = 0;
  result.heavyHit =
    result.damage >= HEAVY_HIT_DAMAGE_THRESHOLD ||
    (target.hp > 0 && target.hp / Math.max(1, target.maxHp) <= INJURED_HP_RATIO);
  if (weapon && result.damage > 0 && !attacker.uniqueToolsUsed.includes(weapon.id)) {
    attacker.uniqueToolsUsed.push(weapon.id);
  }
  if (target.hp <= 0) {
    attacker.npcBonusXp = (attacker.npcBonusXp ?? 0) + getNpcKillXp(target);
    killPlayer(target, nextDroppedItemId, result);
  }
  return result;
}

/**
 * Habilidad exclusiva del propietario (`ADMIN_EMAILS` + skin exclusiva): Onda Expansiva (`magic_area`).
 * Aplica 15 HP de daño y empuje radial (respetando muros/colisiones) a rivales y NPCs enemigos en 5.0 m.
 */
export function performOwnerAreaAttack(params: {
  phase: GamePhase;
  attacker: CombatPlayerLike;
  targets: Iterable<CombatPlayerLike>;
  now: number;
  allowExclusive: boolean;
  nextDroppedItemId: (suffix: string) => string;
}): OwnerAreaAttackOutcome {
  const { phase, attacker, targets, now, allowExclusive, nextDroppedItemId } = params;
  if (!allowExclusive) {
    return { ok: false, code: "EXCLUSIVE_ABILITY_FORBIDDEN", reason: "Habilidad exclusiva restringida al propietario.", hits: [] };
  }
  if (phase !== "PURGE_ACTIVE") {
    return { ok: false, code: "AREA_ATTACK_PHASE", reason: "Solo puedes usar la onda expansiva durante la Purga Activa.", hits: [] };
  }
  if (!attacker.isAlive) {
    return { ok: false, code: "ATTACKER_DEAD", reason: "No puedes atacar estando eliminado.", hits: [] };
  }
  if ((attacker.immunityUntil ?? 0) > now) {
    return { ok: false, code: "IMMUNE", reason: "Tienes inmunidad temporal tras la fusión.", hits: [] };
  }
  if ((attacker.dodgeUntil ?? 0) > now) {
    return { ok: false, code: "DODGING", reason: "No puedes usar la onda expansiva mientras esquivas.", hits: [] };
  }
  if (attacker.healingUntil > 0) {
    return { ok: false, code: "HEALING", reason: "Cancela la curación para usar la onda expansiva.", hits: [] };
  }
  if (now < (attacker.areaAttackReadyAt ?? 0)) {
    const secs = Math.max(1, Math.ceil(((attacker.areaAttackReadyAt ?? 0) - now) / 1000));
    return { ok: false, code: "AREA_ATTACK_COOLDOWN", reason: `Onda expansiva en enfriamiento (${secs} s).`, hits: [] };
  }

  attacker.lastAttackAt = now;
  attacker.lastAreaAttackAt = now;
  attacker.areaAttackReadyAt = now + OWNER_AREA_ATTACK_COOLDOWN_MS;
  attacker.attackReadyAt = Math.max(attacker.attackReadyAt, now + OWNER_AREA_ATTACK_ANIM_MS);

  const hits: OwnerAreaAttackHit[] = [];
  for (const target of targets) {
    if (!target.isAlive || target.sessionId === attacker.sessionId) continue;
    if (attacker.teamId && target.teamId === attacker.teamId) continue;
    if ((target.immunityUntil ?? 0) > now) continue;

    const dx = target.x - attacker.x;
    const dy = target.y - attacker.y;
    const dz = target.z - attacker.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > OWNER_AREA_ATTACK_RADIUS_M) continue;
    if (Math.abs(dy) > 2.2 || !hasAttackLineOfSight(attacker, target)) continue;

    const hitResult: AttackResult = { ok: true, killed: false, attackStyle: "magic_area" };
    if ((target.dodgeUntil ?? 0) > now) {
      hitResult.damage = 0;
      hitResult.dodged = true;
      hits.push({ target, damage: 0, killed: false, dodged: true, heavyHit: false, result: hitResult });
      continue;
    }

    const damage = Math.min(target.hp, OWNER_AREA_ATTACK_DAMAGE);
    target.hp -= damage;
    target.healingUntil = 0;
    hitResult.damage = damage;
    const heavyHit = target.hp > 0 && target.hp / Math.max(1, target.maxHp) <= INJURED_HP_RATIO;
    hitResult.heavyHit = heavyHit;

    // Empuje radial hacia afuera respetando colisiones AABB y límites del mapa.
    const flatDist = Math.hypot(dx, dz);
    const ux = flatDist > 1e-4 ? dx / flatDist : -Math.sin(attacker.rotY);
    const uz = flatDist > 1e-4 ? dz / flatDist : -Math.cos(attacker.rotY);
    const start = { x: target.x, y: target.y + 0.6, z: target.z };
    const end = {
      x: target.x + ux * OWNER_AREA_ATTACK_KNOCKBACK_M,
      y: target.y + 0.6,
      z: target.z + uz * OWNER_AREA_ATTACK_KNOCKBACK_M,
    };
    const frac = campusSegmentFraction(start, end, PLAYER_RADIUS);
    const rawX = target.x + ux * OWNER_AREA_ATTACK_KNOCKBACK_M * frac;
    const rawZ = target.z + uz * OWNER_AREA_ATTACK_KNOCKBACK_M * frac;
    const resolved = resolveCampusCollisions(rawX, target.y, rawZ, PLAYER_RADIUS, PLAYER_HEIGHT);
    const bounded = clampToMapBounds(resolved.x, resolved.z);
    target.x = bounded.x;
    target.z = bounded.z;

    if (target.hp <= 0) {
      attacker.npcBonusXp = (attacker.npcBonusXp ?? 0) + getNpcKillXp(target);
      killPlayer(target, nextDroppedItemId, hitResult);
    }

    hits.push({
      target,
      damage,
      killed: hitResult.killed === true,
      dodged: false,
      heavyHit,
      result: hitResult,
    });
  }

  return { ok: true, hits };
}

export function killPlayer(
  victim: CombatPlayerLike,
  nextDroppedItemId: (suffix: string) => string,
  out: AttackResult,
): void {
  if (!victim.isAlive) return;
  victim.isAlive = false;
  victim.hp = 0;
  victim.deaths += 1;
  victim.healingUntil = 0;

  // Repartir todos los despojos en una sola corona, sin superponer el séptimo al primero.
  const contents = [victim.handItemId, victim.pocketItemId];
  if (victim.hasBackpack) {
    contents.push("BACKPACK", ...victim.backpackWeapons);
    for (let i = 0; i < victim.backpackMedkits; i += 1) contents.push("MEDKIT");
  }
  const drops = contents.filter(Boolean);
  out.droppedItems = drops.map((itemKey, index) => {
    const angle = index * (Math.PI * 2 / drops.length);
    const radius = 0.65 + (index % 2) * 0.3;
    return {
      id: nextDroppedItemId(`death_${victim.sessionId}_${index}`),
      itemKey,
      ...dropPosition(victim, Math.cos(angle) * radius, Math.sin(angle) * radius),
      isBackpack: itemKey === "BACKPACK",
    };
  });

  // Limpiar inventario del eliminado
  victim.handItemId = "";
  victim.pocketItemId = "";
  victim.hasBackpack = false;
  victim.backpackWeapons = [];
  victim.backpackMedkits = 0;

  out.corpse = {
    id: nextDroppedItemId(`corpse_${victim.sessionId}`),
    playerSessionId: victim.sessionId,
    npcModel: victim.npcModel ?? "",
    displayName: victim.displayName,
    x: victim.x,
    y: victim.y,
    z: victim.z,
    rotY: victim.rotY,
    modelId: victim.modelId ?? DEFAULT_CHARACTER_APPEARANCE.modelId,
    outfitId: victim.outfitId,
    clothingColor: victim.clothingColor ?? DEFAULT_CHARACTER_APPEARANCE.clothingColor,
    bodyType: victim.bodyType,
    hairstyleId: victim.hairstyleId,
    skinColor: victim.skinColor,
    beardId: victim.beardId,
    diedMoving: victim.wasMoving === true,
  };
  out.killed = true;
}
