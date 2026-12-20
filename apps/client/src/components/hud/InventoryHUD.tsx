import { useEffect } from "react";
import { BACKPACK_BANDAGE_SLOTS, BACKPACK_UTENSIL_SLOTS, ITEMS } from "@purge/shared";
import { purgeRoomClient, type PlayerSnapshot } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";

function swap(slot: number, backpack: boolean) {
  if (!backpack && slot === 2) purgeRoomClient.sendSwapHandWithSlot("pocket");
  if (!backpack) return;
  if (slot >= 2 && slot < BACKPACK_UTENSIL_SLOTS + 2) {
    purgeRoomClient.sendSwapHandWithSlot("backpack_weapon", slot - 2);
  }
  if (slot === BACKPACK_UTENSIL_SLOTS + 2) purgeRoomClient.sendSwapHandWithSlot("backpack_medkit");
}

export function InventoryHUD({ me, now }: { me: PlayerSnapshot; now: number }) {
  const touch = useGameStore((s) => s.touchMode);
  const { hasBackpack, handItemId } = me;
  const hand = ITEMS.find((item) => item.id === handItemId);
  const remaining = hand?.kind === "WEAPON" ? me.lastAttackAt + hand.useDurationSeconds * 1000 - now : 0;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || useGameStore.getState().modalOpen) return;
      if (e.code === "KeyG") {
        if (e.ctrlKey || e.altKey) e.preventDefault();
        purgeRoomClient.sendDropActiveItem();
      }
      if (e.code === "KeyB" && handItemId === "BACKPACK") {
        if (e.ctrlKey || e.altKey) e.preventDefault();
        purgeRoomClient.sendEquipBackpackFromHand();
      }
      if (e.code.startsWith("Digit")) {
        if (e.ctrlKey || e.altKey) e.preventDefault();
        swap(Number(e.code.slice(5)), hasBackpack);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasBackpack, handItemId]);

  const slots = hasBackpack
    ? [
        ...Array.from({ length: BACKPACK_UTENSIL_SLOTS }, (_, i) => ({
          label: `Arma ${i + 1}`, id: me.backpackWeapons[i],
        })),
        { label: "Botiquín", id: "MEDKIT" },
      ]
    : [{ label: "Bolsillo", id: me.pocketItemId }];

  const medkitInHand = handItemId === "MEDKIT";
  const healing = me.animState === "heal" || me.healingUntil > now;

  return (
    <div className="hotbar" role="group" aria-label={hasBackpack ? "Inventario con mochila" : "Inventario sin mochila"}>
      {medkitInHand ? (
        <button
          className="equipped"
          onClick={() => (healing ? purgeRoomClient.sendUseMedkitCancel() : purgeRoomClient.sendUseMedkitStart())}
          title="Usar botiquín (H o clic izquierdo)"
        >
          <small>{!touch && <kbd>H</kbd>}Mano · Clic</small>
          <strong>✚ {hand?.name}</strong>
        </button>
      ) : (
        <div className="equipped" title={hand?.name}>
          <small>{remaining > 0 ? `${(remaining / 1000).toFixed(1)} s` : "Mano"}</small>
          <strong>{hand?.name ?? "Vacía"}</strong>
        </div>
      )}
      {slots.map(({ id, label }, i) => {
        const name = ITEMS.find((item) => item.id === id)?.name;
        const isMedkitSlot = id === "MEDKIT" && (!hasBackpack || me.backpackMedkits > 0);
        return (
          <button
            key={label}
            onClick={() => swap(i + 2, hasBackpack)}
            title={isMedkitSlot ? "Pulsa H para curarte o clic/tecla para intercambiar con mano" : `Intercambiar con mano: ${name ?? label}`}
          >
            <small>{!touch && <kbd>{i + 2}</kbd>}{label}{isMedkitSlot && !touch ? " · H" : ""}</small>
            <strong>{hasBackpack && id === "MEDKIT"
              ? `✚ ${me.backpackMedkits}/${BACKPACK_BANDAGE_SLOTS}`
              : name ?? "—"}</strong>
          </button>
        );
      })}
    </div>
  );
}
