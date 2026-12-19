import { CAMPUS_AUDIO_ZONES, type GamePhase } from "@purge/shared";

export type AudioSceneKey =
  | "LOBBY_BUS"
  | "BUS_TRANSIT"
  | "AUDIO_ZONE_EXTERIOR"
  | "AUDIO_ZONE_CLASSROOM"
  | "AUDIO_ZONE_OFFICE"
  | "AUDIO_ZONE_BATHROOM"
  | "AUDIO_ZONE_INFIRMARY"
  | "AUDIO_ZONE_HALLWAY";

interface ZoneSound {
  key: AudioSceneKey;
  gain: GainNode;
  /** Ganancia objetivo tras el fade-in. */
  level: number;
  stop: () => void;
}

type Cue = "siren" | "cease" | "revive" | "heal" | "pickup" | "hit" | "damage" | "step";

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function createNoiseBuffer(ctx: AudioContext, seconds = 2): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    // soft brown-ish noise
    const white = Math.random() * 2 - 1;
    data[i] = (i === 0 ? 0 : data[i - 1] * 0.98) + white * 0.02;
  }
  return buffer;
}

/** Archivos reales de motor (public/audio). Si no existen, se usa el respaldo de ruido marrón con paso bajo. */
const BUS_AUDIO_URLS = {
  LOBBY_BUS: "/audio/bus-idle.mp3",
  BUS_TRANSIT: "/audio/bus-drive.mp3",
} as const;
type BusSceneKey = keyof typeof BUS_AUDIO_URLS;
const isBusScene = (key: AudioSceneKey): key is BusSceneKey => key === "LOBBY_BUS" || key === "BUS_TRANSIT";
/** Volumen relativo del motor del bus (moderado, bajo el master global). */
const BUS_LEVEL = { LOBBY_BUS: 0.5, BUS_TRANSIT: 0.65 } as const;
const FADE_S = 0.8;

/**
 * Audio procedural por zona/fase usando Web Audio API.
 * No depende de archivos externos. Requiere gesto de usuario para iniciar.
 */
export class AudioZoneManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private currentKey: AudioSceneKey | null = null;
  private currentSound: ZoneSound | null = null;
  private enabled = false;
  private volume = 0.6;
  private noiseBuffer: AudioBuffer | null = null;
  private readonly busBuffers = new Map<BusSceneKey, AudioBuffer | null>();
  private readonly busLoading = new Map<BusSceneKey, Promise<AudioBuffer | null>>();

  async enable(): Promise<void> {
    this.enabled = true;
    this.ensureContext();
    this.applyVolume();
    if (this.currentKey) this.setScene(this.currentKey);
  }

  disable(): void {
    this.enabled = false;
    this.applyVolume();
  }

  setVolume(volume: number): void {
    this.volume = clamp01(volume);
    this.applyVolume();
  }

  /** Cambia la escena/ambiente activo con crossfade suave. */
  setScene(key: AudioSceneKey): void {
    this.currentKey = key;
    if (!this.enabled || this.currentSound?.key === key || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const master = this.master;

    // Los sonidos del bus intentan primero el clip real y caen al ruido grave filtrado si no existe.
    if (isBusScene(key)) {
      this.crossfadeTo(this.buildSound(key, ctx, master, null), ctx);
      void this.loadBusBuffer(key, ctx).then((buffer) => {
        if (!buffer || this.currentKey !== key || this.currentSound?.key !== key || this.ctx !== ctx || !this.master) return;
        this.crossfadeTo(this.buildSound(key, ctx, this.master, buffer), ctx);
      });
      return;
    }
    this.crossfadeTo(this.buildSound(key, ctx, master, null), ctx);
  }

  /** Fade-out limpio y liberación del sonido activo (p. ej. al entrar al campus). */
  private crossfadeTo(next: ZoneSound, ctx: AudioContext): void {
    const prev = this.currentSound;
    this.currentSound = next;

    const now = ctx.currentTime;
    next.gain.gain.cancelScheduledValues(now);
    next.gain.gain.setValueAtTime(0.0001, now);
    next.gain.gain.linearRampToValueAtTime(next.level, now + FADE_S);

    if (prev) {
      prev.gain.gain.cancelScheduledValues(now);
      prev.gain.gain.setValueAtTime(Math.max(0.0001, prev.gain.gain.value), now);
      prev.gain.gain.linearRampToValueAtTime(0.0001, now + FADE_S);
      window.setTimeout(prev.stop, FADE_S * 1000 + 100);
    }
  }

  private loadBusBuffer(key: BusSceneKey, ctx: AudioContext): Promise<AudioBuffer | null> {
    if (this.busBuffers.has(key)) return Promise.resolve(this.busBuffers.get(key) ?? null);
    let pending = this.busLoading.get(key);
    if (!pending) {
      pending = fetch(BUS_AUDIO_URLS[key])
        .then(async (res) => {
          const type = res.headers.get("content-type") ?? "";
          if (!res.ok || type.includes("text/html")) return null; // SPA fallback => archivo inexistente
          return ctx.decodeAudioData(await res.arrayBuffer());
        })
        .catch(() => null)
        .then((buffer) => {
          this.busBuffers.set(key, buffer);
          this.busLoading.delete(key);
          return buffer;
        });
      this.busLoading.set(key, pending);
    }
    return pending;
  }

  /** Una sola mezcla para ambiente, señales de fase y acciones confirmadas. */
  play(cue: Cue): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!this.enabled || !ctx || ctx.state !== "running" || !master) return;
    const tone = (from: number, to: number, length: number, volume: number, delay = 0, type: OscillatorType = "sine") => {
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start);
      osc.frequency.exponentialRampToValueAtTime(to, start + length);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(volume, start + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
      osc.connect(envelope).connect(master);
      osc.start(start);
      osc.stop(start + length);
    };
    switch (cue) {
      case "siren":
        for (const delay of [0, 0.45, 0.9]) tone(450, 970, 0.65, 0.13, delay, "triangle");
        break;
      case "cease":
        tone(740, 740, 0.4, 0.08);
        tone(494, 494, 0.65, 0.08, 0.17);
        break;
      case "revive":
        [523, 659, 784, 1046].forEach((freq, i) => tone(freq, freq, 0.32, 0.065, i * 0.1));
        break;
      case "heal":
        tone(392, 784, 0.5, 0.075);
        break;
      case "pickup":
        tone(610, 960, 0.13, 0.06, 0, "triangle");
        break;
      case "damage":
      case "hit":
        tone(225, 48, 0.21, cue === "damage" ? 0.21 : 0.14, 0, "triangle");
        tone(620, 90, 0.07, 0.08);
        break;
      case "step": {
        const tile = this.currentKey === "AUDIO_ZONE_BATHROOM";
        tone(115, 61, 0.12, 0.047, 0, "triangle");
        if (this.currentKey !== "AUDIO_ZONE_EXTERIOR") tone(530, 185, 0.06, 0.026);
        if (tile || this.currentKey === "AUDIO_ZONE_HALLWAY") {
          tone(tile ? 740 : 375, 145, 0.16, 0.011, tile ? 0.041 : 0.095);
        }
        break;
      }
    }
  }

  dispose(): void {
    this.currentSound?.stop();
    this.currentSound = null;
    this.currentKey = null;
    if (this.ctx) {
      void this.ctx.close();
    }
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.busBuffers.clear();
    this.busLoading.clear();
    this.enabled = false;
  }

  /** Se llama únicamente desde gestos, también tras suspensiones de Safari. */
  resumeOnGesture = (): void => {
    if (this.enabled && this.ctx && this.ctx.state !== "running") {
      void this.ctx.resume().catch(() => { /* reintentar en el próximo gesto */ });
    }
  };

  private ensureContext(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return; // Navegador sin salida de audio disponible.
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? this.volume : 0;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = createNoiseBuffer(this.ctx, 2);
    }
    this.resumeOnGesture();
  }

  private applyVolume(): void {
    if (!this.master || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.linearRampToValueAtTime(this.enabled ? this.volume : 0, now + 0.1);
  }

  private buildSound(key: AudioSceneKey, ctx: AudioContext, destination: AudioNode, busBuffer: AudioBuffer | null): ZoneSound {
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(destination);
    const stops: Array<() => void> = [];
    let level = 1;

    const addNoise = (opts: { type: BiquadFilterType; freq: number; q?: number; gain: number; detune?: number }) => {
      const source = ctx.createBufferSource();
      source.buffer = this.noiseBuffer ?? createNoiseBuffer(ctx, 2);
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = opts.type;
      filter.frequency.value = opts.freq;
      filter.Q.value = opts.q ?? 0.5;
      const g = ctx.createGain();
      g.gain.value = opts.gain;
      source.connect(filter);
      filter.connect(g);
      g.connect(gain);
      source.start();
      stops.push(() => {
        try { source.stop(); } catch { /* noop */ }
      });
    };

    const addTone = (opts: { type: OscillatorType; freq: number; gain: number; detune?: number; lfoFreq?: number; lfoDepth?: number }) => {
      const osc = ctx.createOscillator();
      osc.type = opts.type;
      osc.frequency.value = opts.freq;
      if (opts.detune) osc.detune.value = opts.detune;
      const g = ctx.createGain();
      g.gain.value = opts.gain;
      osc.connect(g);
      g.connect(gain);
      osc.start();
      stops.push(() => {
        try { osc.stop(); } catch { /* noop */ }
      });

      if (opts.lfoFreq && opts.lfoDepth) {
        const lfo = ctx.createOscillator();
        lfo.type = "sine";
        lfo.frequency.value = opts.lfoFreq;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = opts.lfoDepth;
        lfo.connect(lfoGain);
        lfoGain.connect(g.gain);
        lfo.start();
        stops.push(() => {
          try { lfo.stop(); } catch { /* noop */ }
        });
      }
    };

    switch (key) {
      case "LOBBY_BUS":
      case "BUS_TRANSIT": {
        level = BUS_LEVEL[key];
        if (busBuffer) {
          // Clip real de motor diésel en bucle.
          const source = ctx.createBufferSource();
          source.buffer = busBuffer;
          source.loop = true;
          source.connect(gain);
          source.start();
          stops.push(() => {
            try { source.stop(); } catch { /* noop */ }
          });
        } else {
          // Respaldo: vibración grave suave (ruido marrón + paso bajo < 110 Hz), sin osciladores ni zumbido.
          addNoise({ type: "lowpass", freq: key === "LOBBY_BUS" ? 80 : 105, q: 0.4, gain: key === "LOBBY_BUS" ? 0.22 : 0.3 });
        }
        break;
      }
      case "AUDIO_ZONE_EXTERIOR":
        // Exterior: viento suave + ambiente abierto.
        addNoise({ type: "bandpass", freq: 700, q: 0.4, gain: 0.035 });
        addNoise({ type: "lowpass", freq: 260, gain: 0.02 });
        break;
      case "AUDIO_ZONE_CLASSROOM":
        // Aula: zumbido eléctrico leve.
        addTone({ type: "sine", freq: 60, gain: 0.006 });
        addNoise({ type: "lowpass", freq: 220, gain: 0.015 });
        break;
      case "AUDIO_ZONE_OFFICE":
        // Oficina: hum de equipo + sala cerrada.
        addTone({ type: "sine", freq: 120, gain: 0.004 });
        addNoise({ type: "lowpass", freq: 300, gain: 0.018 });
        addNoise({ type: "bandpass", freq: 1200, q: 1.2, gain: 0.004 });
        break;
      case "AUDIO_ZONE_BATHROOM":
        // Baño: resonancia/ventilación.
        addNoise({ type: "bandpass", freq: 1100, q: 1.8, gain: 0.03 });
        addNoise({ type: "lowpass", freq: 250, gain: 0.01 });
        break;
      case "AUDIO_ZONE_INFIRMARY":
        // Enfermería: tono suave y calmado.
        addTone({ type: "sine", freq: 196, gain: 0.004, lfoFreq: 0.2, lfoDepth: 0.002 });
        addNoise({ type: "lowpass", freq: 180, gain: 0.012 });
        break;
      case "AUDIO_ZONE_HALLWAY":
        // Pasillo: ambiente interior neutro.
        addNoise({ type: "lowpass", freq: 280, gain: 0.02 });
        addNoise({ type: "bandpass", freq: 600, q: 0.5, gain: 0.008 });
        break;
      default:
        addNoise({ type: "lowpass", freq: 200, gain: 0.01 });
        break;
    }

    return {
      key,
      gain,
      level,
      stop: () => {
        stops.forEach((s) => s());
        try { gain.disconnect(); } catch { /* noop */ }
      },
    };
  }
}

/** Mapea fase + zona a la escena de audio correcta. */
export function resolveAudioScene(phase: GamePhase, zoneId: string | undefined): AudioSceneKey {
  if (phase === "LOBBY_BUS") return "LOBBY_BUS";
  if (phase === "BUS_TRANSIT") return "BUS_TRANSIT";
  const kind = CAMPUS_AUDIO_ZONES.find((zone) => zone.id === zoneId)?.kind;
  switch (kind ?? zoneId?.replace(/^AUDIO_ZONE_/, "")) {
    case "CLASSROOM":
      return "AUDIO_ZONE_CLASSROOM";
    case "OFFICE":
      return "AUDIO_ZONE_OFFICE";
    case "BATHROOM":
      return "AUDIO_ZONE_BATHROOM";
    case "INFIRMARY":
      return "AUDIO_ZONE_INFIRMARY";
    case "HALLWAY":
      return "AUDIO_ZONE_HALLWAY";
    default:
      return "AUDIO_ZONE_EXTERIOR";
  }
}

export const audioZoneManager = new AudioZoneManager();
