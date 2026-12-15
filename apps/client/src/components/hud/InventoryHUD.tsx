import { useEffect, useMemo, useState } from "react";
import { BACKPACK_BANDAGE_SLOTS, BACKPACK_UTENSIL_SLOTS, getItemDefinition } from "@purge/shared";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";

function itemLabel(id: string): string {
  if (!id) return "Vacío";
  try {
    return getItemDefinition(id as never).name;
  } catch {
    return id;
  }
}

function SlotCard({
  label,
  value,
  active,
  hint,
}: {
  label: string;
  value: string;
  active?: boolean;
  hint?: string;
}): React.JSX.Element {
  const filled = value !== "";
  return (
    <div
      className={`min-w-[110px] rounded-lg border px-3 py-2 ${
        active ? "border-sky-400 bg-sky-500/15" : "border-slate-700/70 bg-slate-900/80"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">{label}</p>
        {hint && <span className="text-[10px] font-mono text-slate-500">{hint}</span>}
      </div>
      <p className={`mt-1 truncate text-sm font-semibold ${filled ? "text-slate-100" : "text-slate-500"}`}>
        {itemLabel(value)}
      </p>
    </div>
  );
}

export function InventoryHUD(): React.JSX.Element | null {
  const phase = useGameStore((s) => s.phase);
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const nearbyPickup = useGameStore((s) => s.nearbyPickup);
  const [activeSlot, setActiveSlot] = useState<string>("hand");

  const me = players.find((p) => p.sessionId === sessionId) ?? null;
  const canUse = phase === "PRE_PURGE" || phase === "PURGE_ACTIVE" || phase === "PURGE_PAUSE";

  useEffect(() => {
    if (!canUse || !me) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "KeyG") {
        purgeRoomClient.sendDropActiveItem();
        return;
      }

      if (!me.hasBackpack) {
        if (e.code === "Digit1") {
          setActiveSlot("hand");
        } else if (e.code === "Digit2") {
          setActiveSlot("pocket");
          purgeRoomClient.sendSwapHandWithSlot("pocket", 0);
        }
        return;
      }

      // Con mochila
      if (e.code === "Digit1") {
        setActiveSlot("hand");
      } else if (e.code === "Digit2") {
        setActiveSlot("bw0");
        purgeRoomClient.sendSwapHandWithSlot("backpack_weapon", 0);
      } else if (e.code === "Digit3") {
        setActiveSlot("bw1");
        purgeRoomClient.sendSwapHandWithSlot("backpack_weapon", 1);
      } else if (e.code === "Digit4") {
        setActiveSlot("bw2");
        purgeRoomClient.sendSwapHandWithSlot("backpack_weapon", 2);
      } else if (e.code === "Digit5") {
        setActiveSlot("medkit");
        purgeRoomClient.sendSwapHandWithSlot("backpack_medkit", 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canUse, me]);

  const weaponSlots = useMemo(() => {
    const arr = Array.from({ length: BACKPACK_UTENSIL_SLOTS }, (_, i) => me?.backpackWeapons[i] ?? "");
    return arr;
  }, [me?.backpackWeapons]);

  if (!canUse || !me) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-4">
      {nearbyPickup && (
        <div className="pointer-events-none rounded-xl border border-amber-400/60 bg-slate-950/90 px-4 py-2 text-sm font-semibold text-amber-100 shadow-lg">
          <span className="mr-2 rounded bg-amber-400/20 px-1.5 py-0.5 font-mono text-amber-200">[E]</span>
          Recoger {nearbyPickup.label}
          {nearbyPickup.isBackpack && (
            <span className="ml-3 text-emerald-200">
              <span className="mr-1 rounded bg-emerald-400/20 px-1.5 py-0.5 font-mono">[F]</span>
              Equipar mochila
            </span>
          )}
        </div>
      )}

      <div className="pointer-events-auto rounded-2xl border border-slate-700/70 bg-slate-950/85 p-3 shadow-2xl backdrop-blur">
        <div className="mb-2 flex items-center justify-between gap-4 px-1">
          <p className="text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-400">
            Inventario {me.hasBackpack ? "(con mochila)" : "(sin mochila)"}
          </p>
          <p className="text-[10px] text-slate-500">
            <span className="font-mono text-slate-300">[G]</span> soltar mano
          </p>
        </div>

        {!me.hasBackpack ? (
          <div className="flex flex-wrap gap-2">
            <SlotCard label="Mano" value={me.handItemId} active={activeSlot === "hand"} hint="[1]" />
            <SlotCard label="Bolsillo (solo Pequeño)" value={me.pocketItemId} active={activeSlot === "pocket"} hint="[2]" />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <SlotCard label="Mano" value={me.handItemId} active={activeSlot === "hand"} hint="[1]" />
            <div className="rounded-lg border border-slate-700/50 bg-slate-900/40 p-2">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                Mochila Armas ({me.backpackWeapons.filter(Boolean).length}/{BACKPACK_UTENSIL_SLOTS})
              </p>
              <div className="flex gap-2">
                {weaponSlots.map((id, i) => (
                  <SlotCard key={`bw-${i}`} label={`Arma ${i + 1}`} value={id} active={activeSlot === `bw${i}`} hint={`[${i + 2}]`} />
                ))}
              </div>
            </div>
            <div className="rounded-lg border border-slate-700/50 bg-slate-900/40 p-2">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                Botiquines ({me.backpackMedkits}/{BACKPACK_BANDAGE_SLOTS})
              </p>
              <button
                type="button"
                onClick={() => purgeRoomClient.sendSwapHandWithSlot("backpack_medkit", 0)}
                className={`min-w-[110px] rounded-lg border px-3 py-2 text-left ${
                  activeSlot === "medkit" ? "border-sky-400 bg-sky-500/15" : "border-slate-700/70 bg-slate-900/80"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Medkit</p>
                  <span className="text-[10px] font-mono text-slate-500">[5]</span>
                </div>
                <p className={`mt-1 text-sm font-semibold ${me.backpackMedkits > 0 ? "text-rose-200" : "text-slate-500"}`}>
                  {me.backpackMedkits > 0 ? `x${me.backpackMedkits} disponible` : "Vacío"}
                </p>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
