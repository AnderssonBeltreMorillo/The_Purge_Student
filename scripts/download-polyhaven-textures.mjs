/**
 * Descarga texturas PBR CC0 (1K, JPG) desde la API pública de Poly Haven y las guarda en
 * apps/client/public/textures/<carpeta>/{albedo,normal,roughness,ao}.jpg
 *
 * Uso: node scripts/download-polyhaven-textures.mjs
 */
import { mkdir, writeFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const OUT_ROOT = resolve("apps/client/public/textures");
const BUDGET_BYTES = 6 * 1024 * 1024;
const API = "https://api.polyhaven.com";

/** carpeta -> ids candidatos de Poly Haven (el primero disponible se usa). */
const SETS = {
  facade_plaster: ["white_plaster_02", "white_plaster_rough_01", "plastered_wall_04"],
  tile_light: ["large_floor_tiles_02", "floor_tiles_06", "square_tiles"],
  tile_dark: ["large_grey_tiles", "granite_tile_03", "grey_tiles"],
  wood: ["wood_planks", "dark_planks", "wood_floor"],
  stone: ["stone_wall", "stone_wall_03", "large_sandstone_blocks"],
  brick_paver: ["patterned_brick_floor", "brick_pavement_02", "square_brick_paving"],
  polished_concrete: ["smooth_concrete_floor", "concrete_floor_02", "polished_concrete"],
};

const MAPS = [
  ["Diffuse", "albedo.jpg", true],
  ["nor_gl", "normal.jpg", true],
  ["Rough", "roughness.jpg", true],
  ["AO", "ao.jpg", false],
];

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const catalog = await getJson(`${API}/assets?t=textures`);
let total = 0;
const report = [];
const credits = [];

for (const [folder, candidates] of Object.entries(SETS)) {
  const id = candidates.find((c) => catalog[c]);
  if (!id) {
    console.warn(`[skip] ${folder}: ninguno de ${candidates.join(", ")} existe en Poly Haven`);
    continue;
  }
  const files = await getJson(`${API}/files/${id}`);
  const dir = join(OUT_ROOT, folder);
  await mkdir(dir, { recursive: true });
  let setBytes = 0;
  for (const [key, outName, required] of MAPS) {
    const entry = files[key]?.["1k"]?.jpg;
    if (!entry?.url) {
      if (required) console.warn(`[warn] ${folder}/${id}: falta mapa ${key}`);
      continue;
    }
    // AO es opcional: solo si cabe en el presupuesto total.
    if (!required && total + (entry.size ?? 0) > BUDGET_BYTES * 0.82) continue;
    const buf = await download(entry.url);
    await writeFile(join(dir, outName), buf);
    setBytes += buf.length;
    total += buf.length;
  }
  report.push({ folder, polyhavenId: id, kb: Math.round(setBytes / 1024) });
  credits.push(`- ${folder}: Poly Haven "${id}" (CC0) https://polyhaven.com/a/${id}`);
}

await writeFile(
  join(OUT_ROOT, "POLYHAVEN_CREDITS.txt"),
  `Texturas CC0 descargadas de Poly Haven (1K JPG)\n${credits.join("\n")}\n`,
);

console.table(report);
console.log(`TOTAL descargado (sin recomprimir): ${(total / 1024 / 1024).toFixed(2)} MB`);
if (total > BUDGET_BYTES) {
  console.warn(
    "Excede 6 MB en bruto: ejecuta scripts/blender/compress_textures.py (Blender headless) para recomprimir a <= 6 MB.",
  );
}
