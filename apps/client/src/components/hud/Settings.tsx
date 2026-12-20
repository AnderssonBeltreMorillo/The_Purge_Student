import { audioZoneManager } from "../../audio/AudioZoneManager";
import { useGameStore } from "../../store/useGameStore";

export function Settings() {
  const audio = useGameStore((s) => s.audioEnabled);
  const volume = useGameStore((s) => s.audioVolume);
  const touch = useGameStore((s) => s.touchMode);
  const setAudioEnabled = useGameStore((s) => s.setAudioEnabled);
  const setVolume = useGameStore((s) => s.setAudioVolume);
  const setTouchMode = useGameStore((s) => s.setTouchMode);
  const disconnect = useGameStore((s) => s.disconnect);
  const logout = useGameStore((s) => s.logout);
  const isAdmin = useGameStore((s) => s.isAdmin);

  return (
    <div className="space-y-4 text-sm text-slate-200">
      <div className="flex items-center gap-3">
        <button className="hud-btn" aria-pressed={audio} onClick={() => {
          if (audio) audioZoneManager.disable(); else void audioZoneManager.enable();
          setAudioEnabled(!audio);
        }}>{audio ? "Silenciar" : "Activar audio"}</button>
        <input className="min-w-0 flex-1 accent-sky-400" type="range" min={0} max={100} aria-label="Volumen"
          value={Math.round(volume * 100)} onChange={(e) => setVolume(Number(e.target.value) / 100)} />
        <span>{Math.round(volume * 100)}%</span>
      </div>
      <button className="hud-btn" aria-pressed={touch} onClick={() => setTouchMode(!touch)}>
        Controles táctiles: {touch ? "activados" : "desactivados"}
      </button>
      <div className="space-y-2 text-xs leading-relaxed text-slate-300">
        {touch ? <>
          <p>Mueve el joystick al borde para correr. Desliza a la derecha de la pantalla para mirar.</p>
          <p>Usa <b>Esquivar</b>, <b>Agach.</b> y <b>360°</b> (cámara libre alrededor del personaje) desde los controles derechos.</p>
          <p>Toca un objeto del inventario para intercambiarlo con el de la mano. Toca el reloj para abrir el marcador.</p>
        </> : <>
          <p><b>WASD / Flechas</b> mover y girar · <b>Shift</b> correr · <b>C</b> agacharse · <b>Q</b> esquivar · <b>Espacio</b> saltar</p>
          <p><b>Alt</b> (mantener) o <b>V</b> cámara libre 360° (y revivir en Enfermería) · <b>Esc</b> liberar ratón</p>
          <p><b>Clic izq.</b> combo de 4 golpes · <b>Clic der.</b> lanzar piedra o libro · <b>Tab</b> marcador (en campus)</p>
          <p><b>E</b> recoger / sentarse / levantarse · <b>F</b> equipar mochila · <b>B</b> equipar desde la mano · <b>G</b> soltar · <b>2–5</b> intercambiar</p>
          <p><b>H</b> curar o cancelar · <b>T</b> entregar botiquín · <b>R</b> hacer equipo o reclutar NPC · <b>C</b> (caído) cambiar espectador</p>
          {isAdmin && <p className="text-emerald-300"><b>R</b> (en Purga con skin exclusiva) Onda Expansiva · <b>F9</b> Panel Director</p>}
        </>}
        <p>Radar: flecha amarilla para tu posición, puntos verdes para aliados y cruz para la Enfermería.</p>
      </div>
      <div className="flex gap-2">
        <button className="hud-btn flex-1" onClick={() => void disconnect()}>Salir de la sala</button>
        <button className="hud-btn danger flex-1" onClick={() => void logout()}>Cerrar sesión</button>
      </div>
    </div>
  );
}
