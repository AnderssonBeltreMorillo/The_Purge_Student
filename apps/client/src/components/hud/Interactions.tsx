import { useEffect } from "react";
import {
  MAX_TEAM_SIZE, MEDKIT_GIVE_DISTANCE_M, MEDKIT_HEAL, MEDKIT_USE_MS, MIN_FREE_NPCS, REVIVE_COST_POINTS, TEAM_MERGE_DISTANCE_M,
  campusSegmentFraction, clamp, hasExclusiveAppearance, isNpcRecruited,
} from "@purge/shared";
import { purgeRoomClient as room, type PlayerSnapshot } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";

export function Interactions({ me, players, canInvite, now, revive }: {
  me: PlayerSnapshot;
  players: readonly PlayerSnapshot[];
  canInvite: boolean;
  now: number;
  revive: () => void;
}) {
  const touch = useGameStore((s) => s.touchMode);
  const near = useGameStore((s) => s.nearbyPickup);
  const nearSeat = useGameStore((s) => s.nearbySeat);
  const phase = useGameStore((s) => s.phase);
  const proposals = useGameStore((s) => s.mergeProposals);
  const isAdmin = useGameStore((s) => s.isAdmin);
  const ownerWaveKeyR = Boolean(phase === "PURGE_ACTIVE" && isAdmin && hasExclusiveAppearance(me));
  const healing = me.animState === "heal" || me.healingUntil > now;
  const medical = phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE";
  const hasMedkit = me.handItemId === "MEDKIT" || me.pocketItemId === "MEDKIT" || me.backpackMedkits > 0;
  const distance = (p: PlayerSnapshot) => Math.hypot(me.x - p.x, me.y - p.y, me.z - p.z);
  const closest = players
    .filter((p) => p.isAlive && p.sessionId !== me.sessionId && distance(p) <= TEAM_MERGE_DISTANCE_M)
    .sort((a, b) => distance(a) - distance(b));
  const side = (p: PlayerSnapshot) => p.teamId ? players.filter((q) => q.teamId === p.teamId) : [p];
  const mine = side(me);

  const hasActiveProposal = proposals.some(
    (pr) =>
      pr.requesterSessionId === me.sessionId ||
      pr.pendingVoterIds.includes(me.sessionId) ||
      pr.acceptedIds.includes(me.sessionId),
  );
  const canRecruitNpc = !hasActiveProposal;
  const freeNpcsCount = players.filter((p) => p.isAlive && p.npcModel && !isNpcRecruited(p.teamId)).length;
  const npcRecruitLimitReached = freeNpcsCount <= MIN_FREE_NPCS;

  const recruitPhase = phase === "PRE_PURGE" || phase === "PURGE_PAUSE";

  const invitee = closest.find((p) => {
    const isFreeNpc = Boolean(p.npcModel && !isNpcRecruited(p.teamId));
    if (isFreeNpc) {
      if (!canRecruitNpc || !recruitPhase || npcRecruitLimitReached) return false;
      if ([...mine, p].length > MAX_TEAM_SIZE) return false;
      return campusSegmentFraction(me, p) === 1;
    }
    if (!canInvite) return false;
    if (p.teamId && ((p.npcModel && isNpcRecruited(p.teamId)) || p.teamId === me.teamId)) return false;
    const participants = [...mine, ...side(p)];
    if (participants.length > MAX_TEAM_SIZE) return false;
    if (!recruitPhase && participants.some((q) => q.npcModel)) return false;
    return campusSegmentFraction(me, p) === 1;
  });

  // NPC cercano no reclutable: mostramos motivo breve en HUD y permitimos feedback al pulsar R.
  const nearbyNpc = !invitee ? closest.find((p) => p.npcModel && (!me.teamId || p.teamId !== me.teamId)) : undefined;
  let npcBlockedReason: string | null = null;
  if (nearbyNpc) {
    if (isNpcRecruited(nearbyNpc.teamId)) {
      npcBlockedReason = "Ya reclutado por otro equipo";
    } else if (!recruitPhase) {
      npcBlockedReason = "Solo reclutable en Pre-Purga o Pausa";
    } else if (npcRecruitLimitReached) {
      npcBlockedReason = `Deben quedar al menos ${MIN_FREE_NPCS} NPCs libres en el campus.`;
    } else if (!canRecruitNpc) {
      npcBlockedReason = "Ya hay una solicitud pendiente";
    } else if ([...mine, ...side(nearbyNpc)].length > MAX_TEAM_SIZE) {
      npcBlockedReason = `Sin espacio en el equipo (máx. ${MAX_TEAM_SIZE})`;
    } else if (campusSegmentFraction(me, nearbyNpc) < 1) {
      npcBlockedReason = "Obstáculo entre tú y el NPC";
    }
  }

  // Los botiquines son exclusivos de humanos: nunca sugerir entregar botiquín a un docente/NPC.
  const receiver = medical && hasMedkit && me.teamId ? closest.find((p) =>
    !p.npcModel && p.teamId === me.teamId && distance(p) <= MEDKIT_GIVE_DISTANCE_M && campusSegmentFraction(me, p) === 1) : undefined;
  const showRevive = medical && me.inInfirmary && me.teamId && players.some((p) => p.teamId === me.teamId && !p.isAlive);
  const receiverId = receiver?.sessionId;
  const inviteeId = invitee?.sessionId;
  const blockedNpcId = nearbyNpc?.sessionId;

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.repeat || e.metaKey || useGameStore.getState().modalOpen) return;
      if (e.code === "KeyH") {
        if (e.ctrlKey || e.altKey) e.preventDefault();
        if (healing) room.sendUseMedkitCancel(); else room.sendUseMedkitStart();
      }
      if (e.code === "KeyR" && !ownerWaveKeyR) {
        if (e.ctrlKey || e.altKey) e.preventDefault();
        if (inviteeId) room.sendTeamMergeRequest(inviteeId);
        else if (blockedNpcId) room.sendTeamMergeRequest(blockedNpcId);
      }
      if (e.code === "KeyT" && receiverId) {
        if (e.ctrlKey || e.altKey) e.preventDefault();
        room.sendGiveMedkit(receiverId);
      }
      if (e.code === "KeyV" && showRevive) {
        if (e.ctrlKey || e.altKey) e.preventDefault();
        revive();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [healing, ownerWaveKeyR, receiverId, inviteeId, blockedNpcId, showRevive, revive]);

  if (healing) {
    const secs = Math.max(0, (me.healingUntil - now) / 1000);
    return (
      <div className="interaction-stack">
        <div className="channel hud-card">
          <span>Aplicando botiquín · {secs.toFixed(1)} s</span>
          <progress max={MEDKIT_USE_MS} value={clamp(MEDKIT_USE_MS - Math.max(0, me.healingUntil - now), 0, MEDKIT_USE_MS)} />
        </div>
        <button className="hud-btn danger" onClick={() => room.sendUseMedkitCancel()}>
          {!touch && <kbd>H</kbd>}Cancelar curación
        </button>
      </div>
    );
  }

  const medkitInHand = me.handItemId === "MEDKIT";
  const healKeyLabel = medkitInHand ? "H / Clic" : "H";
  const isSeated = Boolean(me.seatedSeatId);
  const pickupWinsKeyE = Boolean(near && (!nearSeat || near.distance <= nearSeat.distance + 0.15));

  return (
    <div className="interaction-stack">
      {isSeated && (
        <button className="hud-btn confirm" onClick={() => room.sendSeatToggle()}>
          {!touch && <kbd>E</kbd>}Levantarse
        </button>
      )}
      {!isSeated && nearSeat && (
        <button className="hud-btn" onClick={() => room.sendSeatToggle(nearSeat.seatId)}>
          {!touch && !pickupWinsKeyE && <kbd>E</kbd>}Sentarse
        </button>
      )}
      {showRevive && <button className="hud-btn confirm" onClick={revive}>
        {!touch && <kbd>V</kbd>}Enfermería · Revivir ({REVIVE_COST_POINTS} pts)
      </button>}
      {hasMedkit && medical && me.hp < me.maxHp && (
        <button className="hud-btn confirm" onClick={() => room.sendUseMedkitStart()}>
          {!touch && <kbd>{healKeyLabel}</kbd>}✚ Usar botiquín (+{MEDKIT_HEAL} HP)
        </button>
      )}
      {medkitInHand && (!medical || me.hp >= me.maxHp) && (
        <button className="hud-btn opacity-80" onClick={() => room.sendUseMedkitStart()}>
          {!touch && <kbd>{healKeyLabel}</kbd>}Botiquín · {me.hp >= me.maxHp ? "Vida completa" : "Solo en Purga o Pausa"}
        </button>
      )}
      {invitee && <button className={`hud-btn ${invitee.npcModel ? "confirm" : ""}`} onClick={() => room.sendTeamMergeRequest(invitee.sessionId)}>
        {!touch && !ownerWaveKeyR && <kbd>R</kbd>}
        {invitee.npcModel
          ? me.teamId
            ? `Solicitar reclutar NPC · ${invitee.displayName}`
            : `Reclutar NPC · ${invitee.displayName}`
          : `Hacer equipo con ${invitee.displayName}`}
      </button>}
      {nearbyNpc && npcBlockedReason && (
        <button
          type="button"
          className="hud-btn opacity-80"
          onClick={() => room.sendTeamMergeRequest(nearbyNpc.sessionId)}
          title={npcBlockedReason}
        >
          {nearbyNpc.displayName} · <span className="text-amber-300">{npcBlockedReason}</span>
        </button>
      )}
      {receiver && <button className="hud-btn confirm" onClick={() => room.sendGiveMedkit(receiver.sessionId)}>
        {!touch && <kbd>T</kbd>}Dar botiquín a {receiver.displayName}
      </button>}
      {me.handItemId === "BACKPACK" && !me.hasBackpack && <button className="hud-btn" onClick={() => room.sendEquipBackpackFromHand()}>
        {!touch && <kbd>B</kbd>}Equipar mochila en mano
      </button>}
      {near && <div className="flex max-w-full gap-1">
        <button className="hud-btn loot" onClick={() => room.sendPickupItem(near.worldItemId)}>
          {!touch && !isSeated && pickupWinsKeyE && <kbd>E</kbd>}Recoger {near.label}
        </button>
        {near.isBackpack && !me.hasBackpack && <button className="hud-btn confirm" onClick={() => room.sendPickupItem(near.worldItemId, true)}>
          {!touch && <kbd>F</kbd>}Equipar
        </button>}
      </div>}
    </div>
  );
}
