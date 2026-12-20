import { Canvas } from "@react-three/fiber";
import { Suspense, useEffect } from "react";
import { ACESFilmicToneMapping } from "three";
import { BusLobbyScene } from "./components/3d/BusLobbyScene";
import { CampusModels, CampusScene } from "./components/3d/CampusScene";
import { CharacterController } from "./components/3d/CharacterController";
import { SceneEnvironment } from "./components/3d/SceneEnvironment";
import { AdminPanel } from "./components/AdminPanel";
import { Hud } from "./components/Hud";
import { LoginScreen } from "./components/LoginScreen";
import { useGameStore } from "./store/useGameStore";
import { audioZoneManager, resolveAudioScene } from "./audio/AudioZoneManager";

function SceneRouter(): React.JSX.Element {
  const phase = useGameStore((s) => s.phase);
  const isBus = phase === "LOBBY_BUS" || phase === "BUS_TRANSIT";

  return (
    <>
      <SceneEnvironment mode={isBus ? "bus" : "campus"} />
      <CampusModels enableShadows registerPhysics={!isBus} includeInteriors={!isBus} />
      {isBus ? (
        <BusLobbyScene />
      ) : (
        <>
          <CampusScene />
          <CharacterController />
        </>
      )}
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
    const { status, hasJoinedBus, clearToasts } = useGameStore.getState();
    // No borrar mensajes de error/expulsión/ban/mantenimiento cuando se regresa al LoginScreen desconectado.
    if (status === "CONNECTED" && hasJoinedBus) {
      clearToasts();
    }
  }, [phase]);
  return null;
}

export default function App(): React.JSX.Element {
  const disconnect = useGameStore((s) => s.disconnect);
  const restoreSession = useGameStore((s) => s.restoreSession);
  const connect = useGameStore((s) => s.connect);
  const phase = useGameStore((s) => s.phase);
  const status = useGameStore((s) => s.status);
  const hasJoinedBus = useGameStore((s) => s.hasJoinedBus);
  const profile = useGameStore((s) => s.profile);
  const isAdmin = useGameStore((s) => s.isAdmin);
  const error = useGameStore((s) => s.error);
  const isBus = phase === "LOBBY_BUS" || phase === "BUS_TRANSIT";
  const showAccess = !profile || (!hasJoinedBus && status !== "CONNECTED" && status !== "RECONNECTING");
  const showCanvas = Boolean(profile && (hasJoinedBus || status === "CONNECTED" || status === "RECONNECTING"));

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  useEffect(() => {
    return () => {
      void disconnect();
    };
  }, [disconnect]);

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-[#070b14] text-slate-100">
      <div className="absolute inset-0">
        {showCanvas && (
          <Canvas
            shadows="percentage"
            camera={{ position: isBus ? [0.2, 2.2, 7.8] : [0, 6, 10], fov: 55, near: 0.05 }}
            dpr={[1, 1.35]}
            gl={{ antialias: true, toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
          >
            <Suspense fallback={null}>
              <SceneRouter />
            </Suspense>
          </Canvas>
        )}
      </div>
      {hasJoinedBus && profile && <Hud />}
      {status === "RECONNECTING" && profile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-slate-700/80 bg-slate-900/95 p-6 text-center shadow-2xl">
            <h2 className="text-lg font-bold text-slate-100">Conexión interrumpida</h2>
            <p className="mt-2 text-sm text-slate-300">{error ?? "Reconectando a la sala del campus ITLA…"}</p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => void connect()}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500"
              >
                Reintentar ahora
              </button>
              <button
                type="button"
                onClick={() => void disconnect()}
                className="rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700"
              >
                Volver al inicio
              </button>
            </div>
          </div>
        </div>
      )}
      {showAccess && <LoginScreen />}
      {isAdmin && <AdminPanel />}
      <AudioBridge />
      <PhaseCleanup />
    </main>
  );
}
