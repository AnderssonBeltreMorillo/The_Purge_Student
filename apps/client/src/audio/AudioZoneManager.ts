import type { AudioZoneId } from "@purge/shared";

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
  sources: AudioNode[];
  stop: () => void;
}

// Noise nodes are created inline in buildSound.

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

// (helper removed: noise is created per-sound in buildSound)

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

  async enable(): Promise<void> {
    this.enabled = true;
    await this.ensureContext();
    this.applyVolume();
  }

  disable(): void {
    this.enabled = false;
    this.applyVolume();
  }

  setEnabled(enabled: boolean): void {
    if (enabled) {
      void this.enable();
    } else {
      this.disable();
    }
  }

  setVolume(volume: number): void {
    this.volume = clamp01(volume);
    this.applyVolume();
  }

  /** Cambia la escena/ambiente activo con crossfade suave. */
  async setScene(key: AudioSceneKey): Promise<void> {
    if (this.currentKey === key) return;
    this.currentKey = key;
    if (!this.enabled) return;
    await this.ensureContext();
    if (!this.ctx || !this.master) return;

    const next = this.buildSound(key, this.ctx, this.master);
    const prev = this.currentSound;
    this.currentSound = next;

    const now = this.ctx.currentTime;
    next.gain.gain.cancelScheduledValues(now);
    next.gain.gain.setValueAtTime(0.0001, now);
    next.gain.gain.linearRampToValueAtTime(1, now + 0.8);

    if (prev) {
      prev.gain.gain.cancelScheduledValues(now);
      prev.gain.gain.setValueAtTime(Math.max(0.0001, prev.gain.gain.value), now);
      prev.gain.gain.linearRampToValueAtTime(0.0001, now + 0.8);
      window.setTimeout(() => {
        try {
          prev.stop();
        } catch {
          // noop
        }
      }, 900);
    }
  }

  dispose(): void {
    try {
      this.currentSound?.stop();
    } catch {
      // noop
    }
    this.currentSound = null;
    this.currentKey = null;
    if (this.ctx) {
      void this.ctx.close();
    }
    this.ctx = null;
    this.master = null;
  }

  private async ensureContext(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? this.volume : 0;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = createNoiseBuffer(this.ctx, 2);
    }
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch {
        // autoplay policy; se reintentará en próximo gesto
      }
    }
  }

  private applyVolume(): void {
    if (!this.master || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.linearRampToValueAtTime(this.enabled ? this.volume : 0, now + 0.1);
  }

  private buildSound(key: AudioSceneKey, ctx: AudioContext, destination: AudioNode): ZoneSound {
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(destination);
    const sources: AudioNode[] = [];
    const stops: Array<() => void> = [];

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
      sources.push(source, filter, g);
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
      sources.push(osc, g);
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
        sources.push(lfo, lfoGain);
        stops.push(() => {
          try { lfo.stop(); } catch { /* noop */ }
        });
      }
    };

    switch (key) {
      case "LOBBY_BUS":
        // Motor en ralentí: tono grave + ruido lowpass.
        addTone({ type: "sawtooth", freq: 55, gain: 0.015, lfoFreq: 3.5, lfoDepth: 0.004 });
        addTone({ type: "sine", freq: 110, gain: 0.01, lfoFreq: 2.2, lfoDepth: 0.002 });
        addNoise({ type: "lowpass", freq: 180, gain: 0.08 });
        break;
      case "BUS_TRANSIT":
        // Bus corriendo: motor más presente + ruido de rodaje.
        addTone({ type: "sawtooth", freq: 78, gain: 0.018, lfoFreq: 7, lfoDepth: 0.004 });
        addTone({ type: "triangle", freq: 156, gain: 0.008, lfoFreq: 5, lfoDepth: 0.002 });
        addNoise({ type: "lowpass", freq: 420, gain: 0.12 });
        addNoise({ type: "bandpass", freq: 900, q: 0.7, gain: 0.015 });
        break;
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
      sources,
      stop: () => {
        stops.forEach((s) => s());
        try { gain.disconnect(); } catch { /* noop */ }
      },
    };
  }
}

/** Mapea fase + zona a la escena de audio correcta. */
export function resolveAudioScene(phase: string, zoneId: string | undefined): AudioSceneKey {
  if (phase === "LOBBY_BUS") return "LOBBY_BUS";
  if (phase === "BUS_TRANSIT") return "BUS_TRANSIT";
  switch (zoneId as AudioZoneId) {
    case "AUDIO_ZONE_EXTERIOR":
      return "AUDIO_ZONE_EXTERIOR";
    case "AUDIO_ZONE_CLASSROOM":
      return "AUDIO_ZONE_CLASSROOM";
    case "AUDIO_ZONE_OFFICE":
      return "AUDIO_ZONE_OFFICE";
    case "AUDIO_ZONE_BATHROOM":
      return "AUDIO_ZONE_BATHROOM";
    case "AUDIO_ZONE_INFIRMARY":
      return "AUDIO_ZONE_INFIRMARY";
    case "AUDIO_ZONE_HALLWAY":
      return "AUDIO_ZONE_HALLWAY";
    default:
      return "AUDIO_ZONE_EXTERIOR";
  }
}

export const audioZoneManager = new AudioZoneManager();
