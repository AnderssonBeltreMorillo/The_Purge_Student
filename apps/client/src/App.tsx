import { XP_PER_LEVEL_BASE } from "@purge/shared";
import { Canvas } from "@react-three/fiber";
import { Suspense, useEffect, useState } from "react";
import { ACESFilmicToneMapping } from "three";
import { BusLobbyScene } from "./components/3d/BusLobbyScene";
import { CampusScene } from "./components/3d/CampusScene";
import { CharacterController } from "./components/3d/CharacterController";
import { SceneEnvironment } from "./components/3d/SceneEnvironment";
import { Hud } from "./components/Hud";
import { useGameStore } from "./store/useGameStore";
import { audioZoneManager, resolveAudioScene } from "./audio/AudioZoneManager";

function SceneRouter(): React.JSX.Element {
  const phase = useGameStore((s) => s.phase);
  const isBus = phase === "LOBBY_BUS" || phase === "BUS_TRANSIT";

  if (isBus) {
    return (
      <>
        <SceneEnvironment mode="bus" />
        <BusLobbyScene />
      </>
    );
  }

  return (
    <>
      <SceneEnvironment mode="campus" />
      <CampusScene />
      <CharacterController />
    </>
  );
}

function AudioBridge(): null {
  const phase = useGameStore((s) => s.phase);
  const players = useGameStore((s) => s.players);
  const sessionId = useGameStore((s) => s.sessionId);
  const audioEnabled = useGameStore((s) => s.audioEnabled);
  const audioVolume = useGameStore((s) => s.audioVolume);

  const spectateId = useGameStore((s) => s.spectateId);
  const joined = useGameStore((s) => s.hasJoinedBus);
  const me = players.find((p) => p.sessionId === (spectateId ?? sessionId));
  const zoneId = me?.zoneId;

  useEffect(() => {
    audioZoneManager.setVolume(audioVolume);
  }, [audioVolume]);

  useEffect(() => {
    if (!audioEnabled || !joined) { audioZoneManager.disable(); return; }
    void audioZoneManager.enable().catch(() => useGameStore.getState().setAudioEnabled(false));
    void audioZoneManager.setScene(resolveAudioScene(phase, zoneId));
  }, [phase, zoneId, audioEnabled, joined]);

  useEffect(() => {
    return () => {
      audioZoneManager.dispose();
    };
  }, []);

  return null;
}

function PhaseCleanup(): null {
  const phase = useGameStore((s) => s.phase);
  useEffect(() => {
    useGameStore.setState({ error: null, notification: null });
  }, [phase]);
  return null;
}

function AccessCard(): React.JSX.Element {
  const username = useGameStore((s) => s.username);
  const setUsername = useGameStore((s) => s.setUsername);
  const profile = useGameStore((s) => s.profile);
  const bootstrapProfile = useGameStore((s) => s.bootstrapProfile);
  const refreshLeaderboard = useGameStore((s) => s.refreshLeaderboard);
  const leaderboard = useGameStore((s) => s.leaderboard);
  const leaderboardLoading = useGameStore((s) => s.leaderboardLoading);
  const profileLoading = useGameStore((s) => s.profileLoading);
  const connect = useGameStore((s) => s.connect);
  const status = useGameStore((s) => s.status);
  const error = useGameStore((s) => s.error);
  const [showRanking, setShowRanking] = useState(false);

  useEffect(() => {
    void bootstrapProfile();
  }, [bootstrapProfile]);

  const level = profile?.level ?? 1;
  const totalXp = profile?.totalXp ?? 0;
  const into = profile?.xpIntoCurrentLevel ?? 0;
  const next = profile?.xpForNextLevel ?? XP_PER_LEVEL_BASE;
  const pct = next > 0 ? Math.max(0, Math.min(100, (into / next) * 100)) : 0;
  const stats = profile?.stats;

  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-700/70 bg-slate-950/95 p-5 shadow-2xl">
        <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-sky-400">Acceso al campus</p>
        <h1 className="mt-1 text-3xl font-black text-white">The Purge Student ITLA</h1>
        <p className="mt-1 text-sm text-slate-400">Identifícate antes de subir al bus.</p>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4">
            <label className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Nombre de jugador</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Tu nombre"
              maxLength={24}
              className="mt-2 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-400"
            />
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="font-semibold text-amber-200">Nivel {level}</span>
                <span className="font-mono text-slate-400">{into}/{next} XP</span>
              </div>
              <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-700">
                <div className="h-full bg-gradient-to-r from-sky-400 to-emerald-400" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-[11px] text-slate-500">XP total: {totalXp}</p>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded bg-slate-800/70 px-2 py-1.5 text-slate-300">Partidas: <span className="font-semibold text-white">{stats?.matchesPlayed ?? 0}</span></div>
              <div className="rounded bg-slate-800/70 px-2 py-1.5 text-slate-300">Victorias: <span className="font-semibold text-white">{stats?.wins ?? 0}</span></div>
              <div className="rounded bg-slate-800/70 px-2 py-1.5 text-slate-300">Kills: <span className="font-semibold text-white">{stats?.kills ?? 0}</span></div>
              <div className="rounded bg-slate-800/70 px-2 py-1.5 text-slate-300">Muertes: <span className="font-semibold text-white">{stats?.deaths ?? 0}</span></div>
              <div className="rounded bg-slate-800/70 px-2 py-1.5 text-slate-300">Puntos: <span className="font-semibold text-white">{stats?.totalPoints ?? 0}</span></div>
              <div className="rounded bg-slate-800/70 px-2 py-1.5 text-slate-300">Revividas: <span className="font-semibold text-white">{stats?.revivesDone ?? 0}</span></div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Ranking (Top 10)</p>
              <button
                type="button"
                onClick={() => { setShowRanking((v) => !v); if (!showRanking) void refreshLeaderboard(); }}
                className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[10px] text-slate-200 hover:bg-slate-700"
              >
                {showRanking ? "Ocultar" : "Ver ranking"}
              </button>
            </div>
            {!showRanking ? (
              <p className="mt-3 text-sm text-slate-400">Consulta el Top 10 antes de entrar al bus.</p>
            ) : leaderboardLoading ? (
              <p className="mt-3 text-sm text-slate-400">Cargando ranking...</p>
            ) : leaderboard.length === 0 ? (
              <p className="mt-3 text-sm text-slate-400">Aún no hay jugadores en el ranking.</p>
            ) : (
              <div className="mt-3 max-h-56 overflow-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-slate-400"><tr><th className="py-1 pr-2">#</th><th className="py-1 pr-2">Jugador</th><th className="py-1 pr-2">Nivel</th><th className="py-1">XP</th></tr></thead>
                  <tbody>
                    {leaderboard.map((e, i) => (
                      <tr key={e.userId} className="border-t border-slate-800 text-slate-200">
                        <td className="py-1 pr-2 text-slate-400">{i + 1}</td>
                        <td className="py-1 pr-2">{e.username}</td>
                        <td className="py-1 pr-2">{e.level}</td>
                        <td className="py-1">{e.totalXp}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <button
              type="button"
              onClick={() => void refreshLeaderboard()}
              className="mt-3 text-[10px] text-sky-300 underline underline-offset-2"
            >
              Actualizar ranking
            </button>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3">
          <p className="text-[11px] text-slate-500">{profileLoading ? "Cargando perfil..." : "Tu perfil se guardará en tu cuenta local/nube."}</p>
          {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
          <button
            type="button"
            disabled={status === "CONNECTING" || username.trim().length === 0}
            onClick={() => {
              void audioZoneManager.enable().then(() => useGameStore.getState().setAudioEnabled(true))
                .catch(() => useGameStore.getState().setAudioEnabled(false));
              void bootstrapProfile().then(() => connect());
            }}
            className="rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-5 py-2.5 text-sm font-bold text-emerald-100 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {status === "CONNECTING" ? "Subiendo..." : "Subir al Bus del ITLA"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App(): React.JSX.Element {
  const disconnect = useGameStore((s) => s.disconnect);
  const phase = useGameStore((s) => s.phase);
  const status = useGameStore((s) => s.status);
  const hasJoinedBus = useGameStore((s) => s.hasJoinedBus);
  const isBus = phase === "LOBBY_BUS" || phase === "BUS_TRANSIT";
  const showAccess = !hasJoinedBus && status !== "CONNECTED";

  useEffect(() => {
    return () => {
      void disconnect();
    };
  }, [disconnect]);

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-[#070b14] text-slate-100">
      <div className="absolute inset-0">
        <Canvas
          shadows="basic"
          camera={{ position: isBus ? [0.2, 2.2, 7.8] : [0, 6, 10], fov: 55 }}
          dpr={[1, 1.35]}
          gl={{ antialias: true, toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
        >
          <Suspense fallback={null}>
            <SceneRouter />
          </Suspense>
        </Canvas>
      </div>
      {hasJoinedBus && <Hud />}
      {showAccess && <AccessCard />}
      <AudioBridge />
      <PhaseCleanup />
    </main>
  );
}
