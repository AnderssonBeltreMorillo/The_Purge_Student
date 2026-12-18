import { Suspense, useState } from "react";
import { Canvas } from "@react-three/fiber";
import {
  BEARD_OPTIONS,
  BODY_TYPE_OPTIONS,
  DEFAULT_CHARACTER_APPEARANCE,
  HAIRSTYLE_OPTIONS,
  OUTFIT_OPTIONS,
  SKIN_COLORS,
  type CharacterAppearance,
} from "@purge/shared";
import { purgeRoomClient } from "../../network/ColyseusClient";
import { CharacterAvatar } from "../3d/CharacterAvatar";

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
  const [draft, setDraft] = useState<CharacterAppearance>(initial);

  const update = (patch: Partial<CharacterAppearance>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    purgeRoomClient.sendUpdateAppearance(next);
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
      <div role="dialog" aria-label="Personalizar personaje" aria-modal="true" className="flex h-[90dvh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700/70 bg-slate-950/95 p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.25em] text-sky-400">Lobby Bus</p>
            <h2 className="mt-1 text-xl font-black text-white">Personalizar personaje</h2>
            <p className="mt-1 text-xs text-slate-400">Los cambios se sincronizan en tiempo real para todos.</p>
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
          <Section title="Vestimenta">
            <div className="grid gap-2">
              {OUTFIT_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => update({ outfitId: o.id })}
                  className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition ${
                    draft.outfitId === o.id ? "border-sky-400 bg-sky-500/10 text-sky-100" : "border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                  }`}
                >
                  <span className="inline-block h-4 w-4 rounded" style={{ backgroundColor: o.primary }} />
                  <span className="inline-block h-4 w-4 rounded" style={{ backgroundColor: o.secondary }} />
                  <span>{o.label}</span>
                </button>
              ))}
            </div>
          </Section>

          <Section title="Tipo de cuerpo">
            <div className="flex flex-wrap gap-2">
              {BODY_TYPE_OPTIONS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => update({ bodyType: b.id })}
                  className={`rounded-lg border px-3 py-2 text-sm ${
                    draft.bodyType === b.id ? "border-sky-400 bg-sky-500/10 text-sky-100" : "border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Peinado">
            <div className="flex flex-wrap gap-2">
              {HAIRSTYLE_OPTIONS.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => update({ hairstyleId: h.id })}
                  className={`rounded-lg border px-3 py-2 text-sm ${
                    draft.hairstyleId === h.id ? "border-sky-400 bg-sky-500/10 text-sky-100" : "border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Barba">
            <div className="flex flex-wrap gap-2">
              {BEARD_OPTIONS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => update({ beardId: b.id })}
                  className={`rounded-lg border px-3 py-2 text-sm ${
                    draft.beardId === b.id ? "border-sky-400 bg-sky-500/10 text-sky-100" : "border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Color de piel">
            <div className="flex flex-wrap gap-3">
              {SKIN_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => update({ skinColor: color })}
                  className={`h-10 w-10 rounded-full border-2 transition ${
                    draft.skinColor === color ? "border-sky-400 scale-110" : "border-slate-600 hover:border-slate-300"
                  }`}
                  style={{ backgroundColor: color }}
                  aria-label={`Color de piel ${color}`}
                  title={color}
                />
              ))}
            </div>
          </Section>

          </div>
          <Section title="Vista previa 3D">
            <div className="rounded-lg border border-slate-700/60 bg-slate-900/60 p-3 text-xs text-slate-300">
              <div className="h-[24dvh] overflow-hidden rounded-lg border border-slate-700/60 bg-gradient-to-b from-slate-800 to-slate-950 sm:h-[min(52dvh,390px)]">
                <Canvas camera={{ position: [0, 0.15, 3.3], fov: 35 }} dpr={[1, 1.5]}>
                  <ambientLight intensity={0.9} />
                  <directionalLight position={[2, 3, 2]} intensity={1.2} />
                  <group position={[0, -0.95, 0]} rotation={[0, Math.PI - 0.3, 0]}>
                    <Suspense fallback={null}>
                      <CharacterAvatar
                        name="Tú"
                        isLocal
                        outfitId={draft.outfitId}
                        bodyType={draft.bodyType}
                        hairstyleId={draft.hairstyleId}
                        skinColor={draft.skinColor}
                        beardId={draft.beardId}
                        hasBackpack={false}
                        handItemId=""
                        pose="standing"
                        locomotion="idle"
                      />
                    </Suspense>
                  </group>
                  <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.95, 0]} receiveShadow>
                    <circleGeometry args={[0.8, 32]} />
                    <meshStandardMaterial color="#334155" />
                  </mesh>
                </Canvas>
              </div>
              <div className="mt-3 hidden items-center gap-3 sm:flex">
                <div className="h-8 w-8 rounded-md border border-slate-600" style={{ backgroundColor: draft.skinColor }} />
                <div>
                  <p className="font-semibold text-slate-100">{OUTFIT_OPTIONS.find((o) => o.id === draft.outfitId)?.label ?? DEFAULT_CHARACTER_APPEARANCE.outfitId}</p>
                  <p className="text-slate-400">{BODY_TYPE_OPTIONS.find((b) => b.id === draft.bodyType)?.label} - {HAIRSTYLE_OPTIONS.find((h) => h.id === draft.hairstyleId)?.label} - {BEARD_OPTIONS.find((b) => b.id === draft.beardId)?.label}</p>
                </div>
              </div>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
