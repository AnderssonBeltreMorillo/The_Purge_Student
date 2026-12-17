import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";

export type ProceduralTextureName =
  | "asphalt"
  | "concreteWall"
  | "tileFloor"
  | "grass"
  | "busMetal"
  | "fabricSeat";

interface TextureOptions {
  repeatX?: number;
  repeatY?: number;
  /** Use SRGB for color maps. Defaults to true. */
  srgb?: boolean;
}

const canvasCache = new Map<ProceduralTextureName, HTMLCanvasElement>();
const textureCache = new Map<string, CanvasTexture>();

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Deterministic pseudo-random based on integer coords (cheap value noise).
function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

function fbm(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise(x * freq, y * freq);
    freq *= 2;
    amp *= 0.5;
  }
  return val;
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas context unavailable");
  return { canvas, ctx };
}

function paintAsphalt(): HTMLCanvasElement {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm(x / 32, y / 32, 4);
      const fine = hash2(x, y);
      const base = 58 + n * 22 + (fine - 0.5) * 10;
      // subtle aggregate speckles
      const speck = hash2(x * 0.7, y * 0.9) > 0.92 ? 18 : 0;
      const v = clamp01((base + speck) / 255);
      const i = (y * size + x) * 4;
      data[i] = Math.floor(v * 255);
      data[i + 1] = Math.floor(v * 255);
      data[i + 2] = Math.floor((v * 255) + 2);
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // worn center / lane hints (very subtle, tiles as road texture)
  ctx.strokeStyle = "rgba(235, 210, 120, 0.22)";
  ctx.lineWidth = 6;
  ctx.setLineDash([28, 22]);
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.stroke();
  ctx.setLineDash([]);

  // faint tire wear
  ctx.strokeStyle = "rgba(20, 20, 22, 0.08)";
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.moveTo(size * 0.28, 0);
  ctx.lineTo(size * 0.28, size);
  ctx.moveTo(size * 0.72, 0);
  ctx.lineTo(size * 0.72, size);
  ctx.stroke();

  // small cracks
  ctx.strokeStyle = "rgba(25, 25, 28, 0.12)";
  ctx.lineWidth = 1;
  for (let c = 0; c < 3; c++) {
    let x = 30 + hash2(c, 9) * (size - 60);
    let y = 20 + hash2(c, 3) * 40;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      x += (hash2(c * 10 + s, 1) - 0.5) * 18;
      y += 18 + hash2(c * 10 + s, 2) * 14;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return canvas;
}

function paintConcreteWall(): HTMLCanvasElement {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm(x / 48, y / 48, 4);
      const fine = (hash2(x, y) - 0.5) * 6;
      const base = 196 + n * 18 + fine;
      // subtle vertical weathering
      const streak = Math.sin(x * 0.08) * 1.5;
      const v = clamp01((base + streak) / 255);
      const i = (y * size + x) * 4;
      data[i] = Math.floor(v * 247);
      data[i + 1] = Math.floor(v * 244);
      data[i + 2] = Math.floor(v * 238);
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // architectural panel joints
  ctx.strokeStyle = "rgba(120, 110, 100, 0.18)";
  ctx.lineWidth = 2;
  const step = 64;
  for (let x = step; x < size; x += step) {
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, size); ctx.stroke();
  }
  for (let y = step; y < size; y += step) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(size, y + 0.5); ctx.stroke();
  }
  // soft joint shadow/highlight
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  for (let x = step; x < size; x += step) {
    ctx.beginPath(); ctx.moveTo(x + 2, 0); ctx.lineTo(x + 2, size); ctx.stroke();
  }
  return canvas;
}

function paintTileFloor(): HTMLCanvasElement {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  ctx.fillStyle = "#d8dce2";
  ctx.fillRect(0, 0, size, size);

  const tiles = 4;
  const tileSize = size / tiles;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const variation = (hash2(tx, ty) - 0.5) * 10;
      const r = Math.floor(214 + variation);
      const g = Math.floor(218 + variation);
      const b = Math.floor(224 + variation * 0.6);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(tx * tileSize + 2, ty * tileSize + 2, tileSize - 4, tileSize - 4);

      // subtle speckle inside tile
      const img = ctx.getImageData(tx * tileSize + 2, ty * tileSize + 2, tileSize - 4, tileSize - 4);
      const d = img.data;
      for (let i = 0; i < d.length; i += 16) {
        const n = (hash2(i, tx * 10 + ty) - 0.5) * 8;
        d[i] = clamp01((d[i] + n) / 255) * 255;
        d[i + 1] = clamp01((d[i + 1] + n) / 255) * 255;
        d[i + 2] = clamp01((d[i + 2] + n) / 255) * 255;
      }
      ctx.putImageData(img, tx * tileSize + 2, ty * tileSize + 2);
    }
  }

  // grout lines
  ctx.strokeStyle = "#a8b0ba";
  ctx.lineWidth = 3;
  for (let i = 0; i <= tiles; i++) {
    const p = i * tileSize;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
  }
  // grout highlight
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= tiles; i++) {
    const p = i * tileSize + 1.5;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
  }
  return canvas;
}

function paintGrass(): HTMLCanvasElement {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm(x / 28, y / 28, 5);
      const blade = fbm(x / 6, y / 3, 2);
      const g = 108 + n * 55 + blade * 18;
      const r = 58 + n * 28;
      const b = 46 + n * 18;
      const i = (y * size + x) * 4;
      data[i] = clamp01(r / 255) * 255;
      data[i + 1] = clamp01(g / 255) * 255;
      data[i + 2] = clamp01(b / 255) * 255;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // tiny grass blades / patches
  for (let i = 0; i < 900; i++) {
    const x = hash2(i, 7) * size;
    const y = hash2(i, 11) * size;
    const dark = hash2(i, 13) > 0.5;
    ctx.strokeStyle = dark ? "rgba(30, 80, 30, 0.25)" : "rgba(140, 190, 90, 0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (hash2(i, 17) - 0.5) * 3, y - 4 - hash2(i, 19) * 4);
    ctx.stroke();
  }
  // a few dirt patches
  ctx.fillStyle = "rgba(110, 85, 55, 0.08)";
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.ellipse(hash2(i, 31) * size, hash2(i, 37) * size, 10 + hash2(i, 41) * 18, 6 + hash2(i, 43) * 10, hash2(i, 47) * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

function paintBusMetal(): HTMLCanvasElement {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  // base painted metal blue
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, "#2f6fb6");
  grad.addColorStop(0.45, "#245e9d");
  grad.addColorStop(0.55, "#1e5490");
  grad.addColorStop(1, "#2a66a8");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // subtle brushed noise
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const n = (fbm(x / 64, y / 8, 3) - 0.5) * 10;
      const fine = (hash2(x, y) - 0.5) * 5;
      d[i] = clamp01((d[i] + n + fine) / 255) * 255;
      d[i + 1] = clamp01((d[i + 1] + n + fine) / 255) * 255;
      d[i + 2] = clamp01((d[i + 2] + n + fine) / 255) * 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // panel seam
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, size * 0.6); ctx.lineTo(size, size * 0.6); ctx.stroke();
  ctx.strokeStyle = "rgba(0,0,0,0.12)";
  ctx.beginPath(); ctx.moveTo(0, size * 0.6 + 2); ctx.lineTo(size, size * 0.6 + 2); ctx.stroke();

  // small rivets
  ctx.fillStyle = "rgba(210,225,245,0.18)";
  for (let x = 16; x < size; x += 48) {
    for (const y of [14, size - 14]) {
      ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
    }
  }
  return canvas;
}

function paintFabricSeat(): HTMLCanvasElement {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  ctx.fillStyle = "#3a4352";
  ctx.fillRect(0, 0, size, size);

  // woven pattern
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const alt = ((x / 4 + y / 4) % 2) === 0;
      const n = (hash2(x, y) - 0.5) * 10;
      const base = alt ? 58 : 50;
      const v = Math.floor(base + n);
      ctx.fillStyle = `rgb(${v + 4}, ${v + 8}, ${v + 16})`;
      ctx.fillRect(x, y, 4, 4);
    }
  }
  // subtle horizontal stitch lines
  ctx.strokeStyle = "rgba(180, 190, 210, 0.08)";
  ctx.lineWidth = 1;
  for (let y = 16; y < size; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(size, y + 0.5); ctx.stroke();
  }
  // soft vignette / wear
  const vignette = ctx.createRadialGradient(size / 2, size / 2, 20, size / 2, size / 2, size * 0.75);
  vignette.addColorStop(0, "rgba(255,255,255,0.04)");
  vignette.addColorStop(1, "rgba(0,0,0,0.18)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

function getSourceCanvas(name: ProceduralTextureName): HTMLCanvasElement {
  const cached = canvasCache.get(name);
  if (cached) return cached;

  let canvas: HTMLCanvasElement;
  switch (name) {
    case "asphalt": canvas = paintAsphalt(); break;
    case "concreteWall": canvas = paintConcreteWall(); break;
    case "tileFloor": canvas = paintTileFloor(); break;
    case "grass": canvas = paintGrass(); break;
    case "busMetal": canvas = paintBusMetal(); break;
    case "fabricSeat": canvas = paintFabricSeat(); break;
  }
  canvasCache.set(name, canvas);
  return canvas;
}

export function getProceduralTexture(name: ProceduralTextureName, options: TextureOptions = {}): CanvasTexture {
  const repeatX = options.repeatX ?? 1;
  const repeatY = options.repeatY ?? 1;
  const srgb = options.srgb ?? true;
  const key = `${name}|${repeatX}|${repeatY}|${srgb ? "srgb" : "lin"}`;

  const cached = textureCache.get(key);
  if (cached) return cached;

  const source = getSourceCanvas(name);
  // Clone canvas for independent texture repeat settings while sharing source drawing is not possible with CanvasTexture directly;
  // but we can create a new texture from same canvas and different repeat. Same canvas = shared GPU upload is fine.
  const tex = new CanvasTexture(source);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb) tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  textureCache.set(key, tex);
  return tex;
}

export function clearProceduralTextureCache(): void {
  for (const tex of textureCache.values()) tex.dispose();
  textureCache.clear();
  canvasCache.clear();
}
