import { WEAPONS, XP_KILL, XP_REVIVE, XP_TEAM_FORMED, XP_UNIQUE_TOOL, XP_VICTORY } from "@purge/shared";

export interface XpPlayerLike {
  kills: number;
  uniqueToolsUsed: string[];
  teamsFormedCount: number;
  revivesDone: number;
  npcBonusXp?: number;
}

export function calculateMatchXp(player: XpPlayerLike, isWinner: boolean): number {
  return (
    player.kills * XP_KILL +
    WEAPONS.filter((weapon) => player.uniqueToolsUsed.includes(weapon.id)).length * XP_UNIQUE_TOOL +
    player.teamsFormedCount * XP_TEAM_FORMED +
    player.revivesDone * XP_REVIVE +
    (player.npcBonusXp ?? 0) +
    (isWinner ? XP_VICTORY : 0)
  );
}
