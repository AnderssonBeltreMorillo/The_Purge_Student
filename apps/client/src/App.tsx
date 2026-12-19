import { Canvas } from "@react-three/fiber";
import { Suspense, useEffect } from "react";
import { ACESFilmicToneMapping } from "three";
import { BusLobbyScene } from "./components/3d/BusLobbyScene";
import { CampusScene } from "./components/3d/CampusScene";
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

export default function App(): React.JSX.Element {
  const disconnect = useGameStore((s) => s.disconnect);
  const restoreSession = useGameStore((s) => s.restoreSession);
  const phase = useGameStore((s) => s.phase);
  const status = useGameStore((s) => s.status);
  const hasJoinedBus = useGameStore((s) => s.hasJoinedBus);
  const profile = useGameStore((s) => s.profile);
  const isAdmin = useGameStore((s) => s.isAdmin);
  const isBus = phase === "LOBBY_BUS" || phase === "BUS_TRANSIT";
  const showAccess = !profile || (!hasJoinedBus && status !== "CONNECTED");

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
      {hasJoinedBus && profile && <Hud />}
      {showAccess && <LoginScreen />}
      {isAdmin && <AdminPanel />}
      <AudioBridge />
      <PhaseCleanup />
    </main>
  );
}
