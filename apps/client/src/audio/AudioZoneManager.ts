import { CAMPUS_AUDIO_ZONES, isItemId, type GamePhase, type ItemId } from "@purge/shared";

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

/** Rutas públicas de los loops del motor del bus (reemplazables sin tocar código). */
const BUS_AUDIO_URLS = {
  LOBBY_BUS: "/audio/bus-idle.mp3",
  BUS_TRANSIT: "/audio/bus-drive.mp3",
} as const;
type BusSceneKey = keyof typeof BUS_AUDIO_URLS;
const isBusScene = (key: AudioSceneKey): key is BusSceneKey => key === "LOBBY_BUS" || key === "BUS_TRANSIT";

/** Rutas públicas de los efectos de sonido (reemplazables sin tocar código). */
export const SFX_URLS = {
  "school-bell": "/audio/school-bell.mp3",
  "step-walk": "/audio/step-walk.mp3",
  "step-run": "/audio/step-run.mp3",
  "hit-light": "/audio/hit-light.mp3",
  "hit-tech": "/audio/hit-tech.mp3",
  "hit-heavy": "/audio/hit-heavy.mp3",
} as const;
export type SfxKey = keyof typeof SFX_URLS;
export type WeaponHitSound = "hit-light" | "hit-tech" | "hit-heavy";

export type AudioCue =
  | SfxKey
  | "siren"
  | "cease"
  | "purge-end"
  | "round-start"
  | "countdown-beep"
  | "countdown-final"
  | "revive"
  | "heal"
  | "pickup"
  | "hit"
  | "damage"
  | "step";

const WEAPON_HIT_SOUND_BY_ITEM: Record<ItemId, WeaponHitSound> = {
  STONE: "hit-light",
  BOOK: "hit-light",
  ETHERNET_CABLE: "hit-light",
  PHOTO_CAMERA: "hit-light",
  BACKPACK: "hit-light",
  MEDKIT: "hit-light",
  LAPTOP: "hit-tech",
  KEYBOARD: "hit-tech",
  MONITOR: "hit-tech",
  ROBOT_ARM: "hit-tech",
  MECHATRONICS_TOOLS: "hit-tech",
  CHAIR: "hit-heavy",
  SMALL_TRASH_CAN: "hit-heavy",
  BROOM: "hit-heavy",
  MOP: "hit-heavy",
};

/** Mapea cada `itemId` del catálogo a su categoría sonora de golpe (`hit-light`, `hit-tech`, `hit-heavy`). */
export function resolveWeaponHitSound(itemId?: string | null): WeaponHitSound {
  if (itemId && isItemId(itemId)) return WEAPON_HIT_SOUND_BY_ITEM[itemId];
  return "hit-light";
}

/** Volumen relativo del motor del bus (moderado, bajo el master global). */
const BUS_LEVEL = { LOBBY_BUS: 0.42, BUS_TRANSIT: 0.56 } as const;
const FADE_S = 0.8;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function createNoiseBuffer(ctx: AudioContext, seconds = 2): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    data[i] = (i === 0 ? 0 : data[i - 1] * 0.98) + white * 0.02;
  }
  return buffer;
}

/**
 * Motor de audio unificado (ambiente por zona + clips reales CC0 en `/audio/`).
 * Todos los sonidos pasan por el nodo `master` (respeta silencio y volumen global del HUD).
 */
export class AudioZoneManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private currentKey: AudioSceneKey | null = null;
  private currentSound: ZoneSound | null = null;
  private enabled = false;
  private volume = 0.6;
  private noiseBuffer: AudioBuffer | null = null;
  private readonly buffers = new Map<string, AudioBuffer | null>();
  private readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  private readonly crossfadeTimers = new Set<number>();

  private clearCrossfadeTimers(): void {
    for (const id of this.crossfadeTimers) window.clearTimeout(id);
    this.crossfadeTimers.clear();
  }

  async enable(): Promise<void> {
    this.enabled = true;
    this.ensureContext();
    this.applyVolume();
    this.preloadAll();
    if (this.currentKey) this.setScene(this.currentKey);
  }

  disable(): void {
    this.enabled = false;
    this.clearCrossfadeTimers();
    if (this.currentSound) {
      this.currentSound.stop();
      this.currentSound = null;
    }
    this.applyVolume();
  }

  setVolume(volume: number): void {
    this.volume = clamp01(volume);
    this.applyVolume();
  }

  /** Precarga los clips de bus y efectos en caché para evitar latencia en el primer disparo. */
  preloadAll(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const url of Object.values(BUS_AUDIO_URLS)) void this.loadBuffer(url, ctx);
    for (const url of Object.values(SFX_URLS)) void this.loadBuffer(url, ctx);
  }

  /** Cambia la escena/ambiente activo con crossfade suave (fade-out al salir del bus hacia el campus). */
  setScene(key: AudioSceneKey): void {
    this.currentKey = key;
    if (!this.enabled || this.currentSound?.key === key || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const master = this.master;

    if (isBusScene(key)) {
      const url = BUS_AUDIO_URLS[key];
      const cached = this.buffers.get(url);
      if (cached) {
        this.crossfadeTo(this.buildSound(key, ctx, master, cached), ctx);
        return;
      }
      this.crossfadeTo(this.buildSound(key, ctx, master, null), ctx);
      void this.loadBuffer(url, ctx).then((buffer) => {
        if (!this.enabled || !buffer || this.currentKey !== key || this.currentSound?.key !== key || this.ctx !== ctx || !this.master) return;
        this.crossfadeTo(this.buildSound(key, ctx, this.master, buffer), ctx);
      });
      return;
    }
    this.crossfadeTo(this.buildSound(key, ctx, master, null), ctx);
  }

  /** Fade-out limpio y liberación del sonido activo. */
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
      const timerId = window.setTimeout(() => {
        this.crossfadeTimers.delete(timerId);
        prev.stop();
      }, FADE_S * 1000 + 100);
      this.crossfadeTimers.add(timerId);
    }
  }

  private loadBuffer(url: string, ctx: AudioContext): Promise<AudioBuffer | null> {
    if (this.buffers.has(url)) return Promise.resolve(this.buffers.get(url) ?? null);
    let pending = this.loading.get(url);
    if (!pending) {
      pending = fetch(url)
        .then(async (res) => {
          const type = res.headers.get("content-type") ?? "";
          if (!res.ok || type.includes("text/html")) return null; // SPA fallback => archivo inexistente
          return ctx.decodeAudioData(await res.arrayBuffer());
        })
        .catch(() => null)
        .then((buffer) => {
          this.buffers.set(url, buffer);
          this.loading.delete(url);
          return buffer;
        });
      this.loading.set(url, pending);
    }
    return pending;
  }

  private playDecoded(
    ctx: AudioContext,
    master: GainNode,
    buffer: AudioBuffer,
    gainLevel: number,
    rateJitter = 0,
  ): void {
    if (!this.enabled || ctx.state !== "running") return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (rateJitter > 0) {
      source.playbackRate.value = 1 + (Math.random() * 2 - 1) * rateJitter;
    }
    const g = ctx.createGain();
    g.gain.value = clamp01(gainLevel);
    source.connect(g).connect(master);
    source.onended = () => {
      try { source.disconnect(); } catch { /* noop */ }
      try { g.disconnect(); } catch { /* noop */ }
    };
    source.start();
  }

  private playSfx(
    key: SfxKey,
    gainLevel: number,
    rateJitter = 0,
    playWhenLoaded = false,
  ): boolean {
    const ctx = this.ctx;
    const master = this.master;
    if (!this.enabled || !ctx || ctx.state !== "running" || !master) return false;
    const url = SFX_URLS[key];
    const cached = this.buffers.get(url);
    if (cached) {
      this.playDecoded(ctx, master, cached, gainLevel, rateJitter);
      return true;
    }
    if (!this.buffers.has(url)) {
      void this.loadBuffer(url, ctx).then((buffer) => {
        if (playWhenLoaded && buffer && this.ctx === ctx && this.master) {
          this.playDecoded(ctx, this.master, buffer, gainLevel, rateJitter);
        }
      });
    }
    return false;
  }

  /** Reproduce el golpe correspondiente al objeto equipado (`hit-light`, `hit-tech` o `hit-heavy`). */
  playWeaponHit(itemId?: string | null, opts: { kind?: "swing" | "hit" | "damage" } = {}): void {
    const kind = opts.kind ?? "hit";
    const sfx = resolveWeaponHitSound(itemId);
    const level = kind === "damage" ? 0.8 : kind === "hit" ? 0.65 : 0.36;
    if (!this.playSfx(sfx, level, 0.06)) {
      this.playFallbackTone(kind === "damage" ? "damage" : "hit");
    }
  }

  /** Una sola mezcla para señales de fase, pasos y acciones confirmadas. */
  play(cue: AudioCue): void {
    if (!this.enabled) return;
    if (!this.ctx) this.ensureContext();
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    if (ctx.state === "suspended") {
      const isPhaseCritical =
        cue === "school-bell" ||
        cue === "siren" ||
        cue === "round-start" ||
        cue === "purge-end" ||
        cue === "cease" ||
        cue === "revive" ||
        cue === "heal" ||
        cue === "countdown-beep" ||
        cue === "countdown-final";
      void ctx.resume().then(() => {
        if (isPhaseCritical && this.enabled && this.ctx === ctx && ctx.state === "running") {
          this.dispatchCue(cue);
        }
      }).catch(() => { /* esperar gesto */ });
      return;
    }
    if (ctx.state !== "running") return;
    this.dispatchCue(cue);
  }

  private dispatchCue(cue: AudioCue): void {
    switch (cue) {
      case "school-bell":
      case "siren":
        if (!this.playSfx("school-bell", 0.72, 0, true)) {
          if (this.buffers.get(SFX_URLS["school-bell"]) === null) this.playFallbackTone("siren");
        }
        return;
      case "step":
      case "step-walk":
        if (!this.playSfx("step-walk", 0.38, 0.06)) this.playFallbackTone("step");
        return;
      case "step-run":
        if (!this.playSfx("step-run", 0.52, 0.07)) this.playFallbackTone("step");
        return;
      case "hit-light":
      case "hit-tech":
      case "hit-heavy":
        if (!this.playSfx(cue, 0.65, 0.06)) this.playFallbackTone("hit");
        return;
      case "hit":
        this.playWeaponHit(undefined, { kind: "hit" });
        return;
      case "damage":
        this.playWeaponHit(undefined, { kind: "damage" });
        return;
      default:
        this.playFallbackTone(cue);
        return;
    }
  }

  private playFallbackTone(
    cue:
      | "siren"
      | "cease"
      | "purge-end"
      | "round-start"
      | "countdown-beep"
      | "countdown-final"
      | "revive"
      | "heal"
      | "pickup"
      | "hit"
      | "damage"
      | "step",
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!this.enabled || !ctx || ctx.state !== "running" || !master) return;
    const tone = (
      from: number,
      to: number,
      length: number,
      volume: number,
      delay = 0,
      type: OscillatorType = "sine",
      lowpassHz?: number,
    ) => {
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + length);
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.linearRampToValueAtTime(volume, start + 0.015);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
      let filter: BiquadFilterNode | null = null;
      if (lowpassHz) {
        filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(lowpassHz, start);
        osc.connect(filter).connect(envelope).connect(master);
      } else {
        osc.connect(envelope).connect(master);
      }
      osc.onended = () => {
        try { osc.disconnect(); } catch { /* noop */ }
        try { filter?.disconnect(); } catch { /* noop */ }
        try { envelope.disconnect(); } catch { /* noop */ }
      };
      osc.start(start);
      osc.stop(start + length + 0.02);
    };
    switch (cue) {
      case "siren":
        for (const delay of [0, 0.45, 0.9]) tone(450, 970, 0.65, 0.13, delay, "triangle");
        break;
      case "round-start":
        // Sirena / alerta corta inconfundible al iniciar una nueva ronda o purga.
        tone(440, 880, 0.34, 0.16, 0, "sawtooth", 1600);
        tone(520, 980, 0.36, 0.18, 0.36, "sawtooth", 1800);
        tone(880, 1046, 0.24, 0.11, 0.74, "triangle");
        break;
      case "purge-end":
        // Bocina / tono grave descendente de cierre al finalizar la purga o la ronda.
        tone(250, 152, 0.58, 0.2, 0, "sawtooth", 640);
        tone(125, 76, 0.62, 0.18, 0, "triangle", 360);
        tone(190, 98, 0.85, 0.22, 0.52, "sawtooth", 560);
        tone(95, 52, 0.9, 0.18, 0.52, "triangle", 300);
        break;
      case "countdown-beep":
        tone(880, 850, 0.1, 0.11, 0, "triangle");
        break;
      case "countdown-final":
        tone(1174, 1140, 0.15, 0.14, 0, "triangle");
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
      case "step":
        tone(115, 61, 0.12, 0.047, 0, "triangle");
        break;
    }
  }

  dispose(): void {
    this.clearCrossfadeTimers();
    this.currentSound?.stop();
    this.currentSound = null;
    this.currentKey = null;
    if (this.ctx) {
      void this.ctx.close();
    }
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.buffers.clear();
    this.loading.clear();
    this.enabled = false;
  }

  /** Se llama desde la primera interacción del usuario (móvil o PC) para desbloquear AudioContext sin errores. */
  resumeOnGesture = (): void => {
    try {
      if (this.enabled && !this.ctx) {
        this.ensureContext();
        this.preloadAll();
      }
      if (this.ctx && this.ctx.state !== "running") {
        void this.ctx.resume().catch(() => { /* reintentar en el próximo gesto */ });
      }
    } catch {
      // Evita fallos en navegadores móviles con políticas estrictas de autoplay.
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

    const addNoise = (opts: { type: BiquadFilterType; freq: number; q?: number; gain: number }) => {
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

    const addTone = (opts: { type: OscillatorType; freq: number; gain: number; lfoFreq?: number; lfoDepth?: number }) => {
      const osc = ctx.createOscillator();
      osc.type = opts.type;
      osc.frequency.value = opts.freq;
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
          const source = ctx.createBufferSource();
          source.buffer = busBuffer;
          source.loop = true;
          source.connect(gain);
          source.start();
          stops.push(() => {
            try { source.stop(); } catch { /* noop */ }
          });
        } else {
          // Respaldo mientras carga o si falta el archivo: vibración grave suave sin zumbido agudo.
          addNoise({ type: "lowpass", freq: key === "LOBBY_BUS" ? 80 : 105, q: 0.4, gain: key === "LOBBY_BUS" ? 0.22 : 0.3 });
        }
        break;
      }
      case "AUDIO_ZONE_EXTERIOR":
        addNoise({ type: "bandpass", freq: 700, q: 0.4, gain: 0.035 });
        addNoise({ type: "lowpass", freq: 260, gain: 0.02 });
        break;
      case "AUDIO_ZONE_CLASSROOM":
        addTone({ type: "sine", freq: 60, gain: 0.006 });
        addNoise({ type: "lowpass", freq: 220, gain: 0.015 });
        break;
      case "AUDIO_ZONE_OFFICE":
        addTone({ type: "sine", freq: 120, gain: 0.004 });
        addNoise({ type: "lowpass", freq: 300, gain: 0.018 });
        addNoise({ type: "bandpass", freq: 1200, q: 1.2, gain: 0.004 });
        break;
      case "AUDIO_ZONE_BATHROOM":
        addNoise({ type: "bandpass", freq: 1100, q: 1.8, gain: 0.03 });
        addNoise({ type: "lowpass", freq: 250, gain: 0.01 });
        break;
      case "AUDIO_ZONE_INFIRMARY":
        addTone({ type: "sine", freq: 196, gain: 0.004, lfoFreq: 0.2, lfoDepth: 0.002 });
        addNoise({ type: "lowpass", freq: 180, gain: 0.012 });
        break;
      case "AUDIO_ZONE_HALLWAY":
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
