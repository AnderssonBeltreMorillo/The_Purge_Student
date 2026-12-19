import { Suspense, useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import {
  CLOTHING_COLORS,
  DEFAULT_CHARACTER_APPEARANCE,
  EXCLUSIVE_OWNER_SKINS,
  OUTFIT_OPTIONS,
  OWNER_MODEL_ID,
  PLAYABLE_CHARACTER_MODELS,
  isExclusiveSkinId,
  isOwnerModelId,
  resolveClothingPalette,
  type CharacterAppearance,
  type ExclusiveSkinId,
} from "@purge/shared";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { useGameStore } from "../../store/useGameStore";
import { preloadOwnerFbxAssets } from "../../utils/fbxAnimations";
import { MixamoAvatar } from "../3d/MixamoAvatar";

interface Props {
  readonly initial: CharacterAppearance;
  readonly onClose: () => void;
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div>
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">{title}</p>
      {children}
    </div>
  );
}

export function CharacterEditorModal({ initial, onClose }: Props): React.JSX.Element {
  const canUseExclusive = useGameStore((s) => s.isAdmin && s.hasExclusiveSkins);
  const [draft, setDraft] = useState<CharacterAppearance>(initial);

  useEffect(() => {
    if (canUseExclusive) preloadOwnerFbxAssets();
  }, [canUseExclusive]);

  const update = (patch: Partial<CharacterAppearance>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    purgeRoomClient.sendUpdateAppearance(next);
  };

  const selectExclusiveSkin = (skinId: ExclusiveSkinId) => {
    if (!canUseExclusive) return;
    update({ modelId: OWNER_MODEL_ID, outfitId: skinId, clothingColor: "" });
  };

  const selectStandardModel = (modelId: (typeof PLAYABLE_CHARACTER_MODELS)[number]["id"]) => {
    const nextOutfit = isExclusiveSkinId(draft.outfitId) ? DEFAULT_CHARACTER_APPEARANCE.outfitId : draft.outfitId;
    update({ modelId, outfitId: nextOutfit });
  };

  const usingExclusive = canUseExclusive && (isOwnerModelId(draft.modelId) || isExclusiveSkinId(draft.outfitId));
  const selectedExclusive = EXCLUSIVE_OWNER_SKINS.find((s) => s.id === draft.outfitId) ?? EXCLUSIVE_OWNER_SKINS[0];
  const selectedModel =
    PLAYABLE_CHARACTER_MODELS.find((m) => m.id === draft.modelId) ?? PLAYABLE_CHARACTER_MODELS[0];
  const selectedOutfit =
    OUTFIT_OPTIONS.find((o) => o.id === draft.outfitId) ?? OUTFIT_OPTIONS[0];
  const palette = resolveClothingPalette(draft.outfitId, draft.clothingColor);

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-label="Personalizar personaje"
        aria-modal="true"
        className="flex h-[90dvh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700/70 bg-slate-950/95 p-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.25em] text-sky-400">Lobby Bus</p>
            <h2 className="mt-1 text-xl font-black text-white">Personalizar personaje</h2>
            <p className="mt-1 text-xs text-slate-400">Elige tu estudiante y el estilo de ropa. Se sincroniza en tiempo real.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-700"
          >
            Cerrar
          </button>
        </div>

        <div className="mt-4 grid min-h-0 flex-1 grid-rows-[auto_1fr] gap-4 sm:grid-cols-2 sm:grid-rows-1">
          <div className="order-last min-h-0 space-y-4 overflow-auto p-1 sm:order-first">
            {canUseExclusive && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-emerald-300">
                  Exclusivo
                </p>
                <div className="grid gap-2">
                  {EXCLUSIVE_OWNER_SKINS.map((skin) => {
                    const active = usingExclusive && draft.outfitId === skin.id;
                    return (
                      <button
                        key={skin.id}
                        type="button"
                        onClick={() => selectExclusiveSkin(skin.id)}
                        className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-left transition ${
                          active
                            ? "border-emerald-400 bg-emerald-500/20 text-emerald-50 shadow-[0_0_12px_rgba(16,185,129,0.28)]"
                            : "border-emerald-800/70 bg-slate-900/70 text-slate-200 hover:bg-slate-800"
                        }`}
                      >
                        <span className="flex shrink-0 gap-1">
                          <span className="inline-block h-4 w-4 rounded border border-white/25" style={{ backgroundColor: skin.previewPrimary }} />
                          <span className="inline-block h-4 w-4 rounded border border-white/25" style={{ backgroundColor: skin.previewSecondary }} />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-bold">{skin.label}</span>
                          <span className="block truncate text-[10px] text-slate-400">{skin.description}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <Section title="Personaje">
              <div className="grid grid-cols-2 gap-2">
                {PLAYABLE_CHARACTER_MODELS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => selectStandardModel(m.id)}
                    className={`rounded-lg border px-3 py-2 text-left transition ${
                      !usingExclusive && draft.modelId === m.id
                        ? "border-sky-400 bg-sky-500/15 text-sky-100"
                        : "border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                    }`}
                  >
                    <p className="text-sm font-bold">{m.label}</p>
                    <p className="text-[11px] text-slate-400">{m.description}</p>
                  </button>
                ))}
              </div>
            </Section>

            {!usingExclusive && (
              <>
                <Section title="Estilo de ropa">
                  <div className="grid gap-2">
                    {OUTFIT_OPTIONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => update({ outfitId: o.id })}
                        className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition ${
                          draft.outfitId === o.id
                            ? "border-sky-400 bg-sky-500/10 text-sky-100"
                            : "border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                        }`}
                      >
                        {o.primary ? (
                          <>
                            <span className="inline-block h-4 w-4 rounded border border-white/20" style={{ backgroundColor: o.primary }} />
                            <span className="inline-block h-4 w-4 rounded border border-white/20" style={{ backgroundColor: o.secondary }} />
                          </>
                        ) : (
                          <span className="inline-flex h-4 w-9 items-center justify-center rounded border border-slate-500 text-[9px] text-slate-300">
                            BASE
                          </span>
                        )}
                        <span>{o.label}</span>
                      </button>
                    ))}
                  </div>
                </Section>

                <Section title="Color de camisa / chaqueta">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {CLOTHING_COLORS.map((c) => (
                      <button
                        key={c.id || "default"}
                        type="button"
                        onClick={() => update({ clothingColor: c.id })}
                        className={`flex h-9 items-center justify-center rounded-full border-2 transition ${
                          c.id ? "w-9" : "px-3 text-xs font-semibold text-slate-200 bg-slate-800"
                        } ${
                          draft.clothingColor === c.id
                            ? "border-sky-400 scale-105"
                            : "border-slate-600 hover:border-slate-300"
                        }`}
                        style={c.id ? { backgroundColor: c.id } : undefined}
                        aria-label={c.label}
                        title={c.label}
                      >
                        {!c.id && "Estilo"}
                      </button>
                    ))}
                  </div>
                </Section>
              </>
            )}
          </div>

          <Section title="Vista previa 3D">
            <div className="rounded-lg border border-slate-700/60 bg-slate-900/60 p-3 text-xs text-slate-300">
              <div className="h-[24dvh] overflow-hidden rounded-lg border border-slate-700/60 bg-gradient-to-b from-slate-800 to-slate-950 sm:h-[min(52dvh,390px)]">
                <Canvas camera={{ position: [0, 0.15, 3.2], fov: 35 }} dpr={[1, 1.5]}>
                  <ambientLight intensity={0.95} />
                  <directionalLight position={[2, 3, 2]} intensity={1.3} />
                  <directionalLight position={[-2, 1.5, -1.5]} intensity={0.5} color="#93c5fd" />
                  <group position={[0, -0.92, 0]} rotation={[0, Math.PI - 0.25, 0]}>
                    <Suspense fallback={null}>
                      <MixamoAvatar
                        model={draft.modelId}
                        name="Tú"
                        isLocal
                        state="idle"
                        outfitId={draft.outfitId}
                        clothingColor={draft.clothingColor}
                        disableThrottle
                      />
                    </Suspense>
                  </group>
                  <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.92, 0]} receiveShadow>
                    <circleGeometry args={[0.8, 32]} />
                    <meshStandardMaterial color="#334155" />
                  </mesh>
                </Canvas>
              </div>
              <div className="mt-3 hidden items-center gap-3 sm:flex">
                <div
                  className="h-8 w-8 rounded-md border border-slate-600"
                  style={{ backgroundColor: palette.top ?? "#334155" }}
                />
                <div>
                  <p className="font-semibold text-slate-100">
                    {usingExclusive
                      ? `Exclusivo · ${selectedExclusive.label}`
                      : `${selectedModel.label} · ${selectedOutfit.label ?? DEFAULT_CHARACTER_APPEARANCE.outfitId}`}
                  </p>
                  <p className="text-slate-400">
                    {usingExclusive
                      ? selectedExclusive.description
                      : `${selectedModel.description}${draft.clothingColor ? ` · Color ${CLOTHING_COLORS.find((c) => c.id === draft.clothingColor)?.label ?? draft.clothingColor}` : ""}`}
                  </p>
                </div>
              </div>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
