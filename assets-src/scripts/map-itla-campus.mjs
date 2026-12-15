#!/usr/bin/env node
/**
 * Bloque 5B - Relevamiento automático ITLA campus (DuxMap + OSM Overpass).
 * - Timeouts cortos (15s por petición)
 * - Tolerante a fallos: registra errores y continúa
 * - Salida: assets-src/duxmap-data/campus-raw.json
 */
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "assets-src", "duxmap-data");
const OUT_FILE = path.join(OUT_DIR, "campus-raw.json");
const TIMEOUT_MS = 15_000;

const DUXMAP_BASE = "https://itladuxmap.lat";
const DUXMAP_EDIFICIOS = `${DUXMAP_BASE}/edificios/`;
const OSM_OVERPASS = "https://overpass-api.de/api/interpreter";
// ITLA La Caleta / Boca Chica, RD (approx)
const ITLA_LAT = 18.451;
const ITLA_LON = -69.662;

function nowIso() { return new Date().toISOString(); }

async function fetchText(url, options = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(new Error(`timeout ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...options,
      signal: ctrl.signal,
      headers: {
        "user-agent": "ThePurgeStudentITLA-mapper/1.0 (educational project)",
        "accept": "text/html,application/json,application/xml,text/plain,*/*",
        ...(options.headers ?? {}),
      },
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, url, text };
  } finally {
    clearTimeout(t);
  }
}

function unique(arr) { return [...new Set(arr.filter(Boolean))]; }

function extractBuildingNamesFromHtml(html) {
  const names = [];
  // common patterns: headings, card titles, links
  const patterns = [
    /<h[1-6][^>]*>([^<]{3,80})<\/h[1-6]>/gi,
    /<(?:p|span|div|a)[^>]*class="[^"]*(?:title|name|card|building)[^"]*"[^>]*>([^<]{3,80})<\/(?:p|span|div|a)>/gi,
    /Edificio\s*\d+[^<\n]*/gi,
    /Aula\s*[A-Z0-9-]+/gi,
    /Laboratorio\s*[^<\n]*/gi,
    /Enfermer[ií]a[^<\n]*/gi,
    /Biblioteca[^<\n]*/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(html))) {
      const val = (m[1] ?? m[0]).replace(/\s+/g, " ").trim();
      if (val.length >= 3 && val.length <= 80) names.push(val);
    }
  }
  return unique(names);
}

function extractJsJsonUrls(html, baseUrl) {
  const urls = [];
  const re = /(?:src|href)=["']([^"']+\.(?:js|json)(?:\?[^"']*)?)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const abs = new URL(m[1], baseUrl).toString();
      if (abs.startsWith("http")) urls.push(abs);
    } catch { /* ignore */ }
  }
  return unique(urls).slice(0, 20); // limit
}

function extractSceneGraphFromText(text) {
  const nodes = [];
  const edges = [];
  // heuristic: look for scene/node objects with name/title and links/hotSpots
  const nameRe = /"(?:name|title|label|sceneName)"\s*:\s*"([^"]{2,80})"/gi;
  let m;
  while ((m = nameRe.exec(text))) nodes.push({ name: m[1] });
  const linkRe = /"(?:sceneId|target|nodeId|to)"\s*:\s*"([^"]{1,120})"/gi;
  while ((m = linkRe.exec(text))) edges.push({ to: m[1] });
  // pano/scene ids
  const idRe = /"(?:id|sceneId)"\s*:\s*"([^"]{1,120})"/gi;
  const ids = [];
  while ((m = idRe.exec(text))) ids.push(m[1]);
  return { nodes: nodes.slice(0, 200), edges: edges.slice(0, 400), ids: unique(ids).slice(0, 200) };
}

async function scrapeDuxMap(log) {
  const out = {
    source: "duxmap",
    base: DUXMAP_BASE,
    fetchedAt: nowIso(),
    edificiosPage: null,
    homePage: null,
    jsJsonAssets: [],
    extractedBuildings: [],
    extractedAreas: [],
    sceneGraphHints: { nodes: [], edges: [], ids: [] },
    errors: [],
  };

  const pages = [
    { key: "edificiosPage", url: DUXMAP_EDIFICIOS },
    { key: "homePage", url: DUXMAP_BASE + "/" },
  ];

  for (const p of pages) {
    try {
      log.push(`GET ${p.url}`);
      const res = await fetchText(p.url);
      out[p.key] = { url: res.url, status: res.status, ok: res.ok, bytes: res.text.length };
      if (res.ok) {
        out.extractedBuildings.push(...extractBuildingNamesFromHtml(res.text));
        // detect areas
        const areaMatches = res.text.match(/(Aula[^<\n\r]{0,60}|Laboratorio[^<\n\r]{0,60}|Oficina[^<\n\r]{0,60}|Ba(?:ñ|n)o[^<\n\r]{0,60}|Enfermer(?:í|i)a[^<\n\r]{0,60}|Biblioteca[^<\n\r]{0,60}|Cafeter[ií]a[^<\n\r]{0,60}|Recepci[oó]n[^<\n\r]{0,60}|Pasillo[^<\n\r]{0,60})/gi) ?? [];
        out.extractedAreas.push(...areaMatches.map((s) => s.replace(/\s+/g, " ").trim()));
        const assets = extractJsJsonUrls(res.text, p.url);
        for (const assetUrl of assets) {
          if (out.jsJsonAssets.find((a) => a.url === assetUrl)) continue;
          try {
            log.push(`GET asset ${assetUrl}`);
            const ar = await fetchText(assetUrl);
            const entry = { url: assetUrl, status: ar.status, ok: ar.ok, bytes: ar.text.length };
            out.jsJsonAssets.push(entry);
            if (ar.ok) {
              out.extractedBuildings.push(...extractBuildingNamesFromHtml(ar.text));
              const sg = extractSceneGraphFromText(ar.text);
              out.sceneGraphHints.nodes.push(...sg.nodes);
              out.sceneGraphHints.edges.push(...sg.edges);
              out.sceneGraphHints.ids.push(...sg.ids);
              const areaMatches2 = ar.text.match(/(Aula[^"\n\r]{0,60}|Laboratorio[^"\n\r]{0,60}|Oficina[^"\n\r]{0,60}|Banos?[^"\n\r]{0,60}|Ba(?:ñ|n)os?[^"\n\r]{0,60}|Enfermer(?:í|i)a[^"\n\r]{0,60}|Biblioteca[^"\n\r]{0,60})/gi) ?? [];
              out.extractedAreas.push(...areaMatches2.map((s) => s.replace(/\s+/g, " ").trim()));
            }
          } catch (err) {
            out.errors.push({ stage: "asset", url: assetUrl, message: String(err) });
          }
        }
      }
    } catch (err) {
      out.errors.push({ stage: p.key, url: p.url, message: String(err) });
      out[p.key] = { url: p.url, error: String(err) };
    }
  }

  out.extractedBuildings = unique(out.extractedBuildings).slice(0, 200);
  out.extractedAreas = unique(out.extractedAreas).slice(0, 400);
  out.sceneGraphHints.nodes = out.sceneGraphHints.nodes.slice(0, 200);
  out.sceneGraphHints.ids = unique(out.sceneGraphHints.ids).slice(0, 200);
  return out;
}

async function scrapeOSM(log) {
  const out = {
    source: "osm-overpass",
    endpoint: OSM_OVERPASS,
    fetchedAt: nowIso(),
    query: null,
    buildings: [],
    errors: [],
  };
  // Search buildings around ITLA within 250m and also by name
  const query = `
[out:json][timeout:15];
(
  way["building"](around:250,${ITLA_LAT},${ITLA_LON});
  relation["building"](around:250,${ITLA_LAT},${ITLA_LON});
  way["name"~"Instituto Tecnol.*gico de las Am.*ricas|ITLA",i](around:500,${ITLA_LAT},${ITLA_LON});
  relation["name"~"Instituto Tecnol.*gico de las Am.*ricas|ITLA",i](around:500,${ITLA_LAT},${ITLA_LON});
);
out tags center;
`;
  out.query = query;
  try {
    log.push(`POST ${OSM_OVERPASS}`);
    const res = await fetchText(OSM_OVERPASS, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ data: query }).toString(),
    });
    out.httpStatus = res.status;
    out.ok = res.ok;
    if (!res.ok) {
      out.errors.push({ stage: "overpass", message: `HTTP ${res.status}`, bodyPreview: res.text.slice(0, 300) });
      return out;
    }
    const json = JSON.parse(res.text);
    const elements = Array.isArray(json.elements) ? json.elements : [];
    out.elementsCount = elements.length;
    for (const el of elements) {
      const tags = el.tags ?? {};
      const center = el.center ?? (el.lat && el.lon ? { lat: el.lat, lon: el.lon } : null);
      out.buildings.push({
        id: `${el.type}/${el.id}`,
        name: tags.name ?? tags["building:levels"] ? (tags.name ?? null) : (tags.name ?? null),
        building: tags.building ?? null,
        amenity: tags.amenity ?? null,
        levels: tags["building:levels"] ?? null,
        center,
        tags,
      });
    }
  } catch (err) {
    out.errors.push({ stage: "overpass", message: String(err) });
  }
  return out;
}

function buildFallbackCampusModel(dux, osm) {
  // Deterministic fallback/layout model based on ITLA known structure + any extracted hints.
  // Scale: 1 unit = 1 meter. Coordinates are local campus meters around plaza.
  const duxNames = (dux?.extractedBuildings ?? []).join(" | ").toLowerCase();
  const hasEd1 = duxNames.includes("edificio 1") || true;
  const hasEd2 = duxNames.includes("edificio 2") || true;
  const hasEd3 = duxNames.includes("edificio 3") || true;
  return {
    generatedAt: nowIso(),
    scale: "1_unit_=_1_meter",
    sources: {
      duxmap: { ok: !((dux?.errors?.length ?? 0) > 0 && !(dux?.extractedBuildings?.length)), buildingsFound: dux?.extractedBuildings?.length ?? 0, areasFound: dux?.extractedAreas?.length ?? 0, errors: dux?.errors ?? [] },
      osm: { ok: (osm?.buildings?.length ?? 0) > 0, buildingsFound: osm?.buildings?.length ?? 0, errors: osm?.errors ?? [] },
    },
    notes: [
      "Layout unificado para gameplay (low-poly). Huella/posiciones aproximadas ITLA La Caleta.",
      "Edificio 2 incluye Enfermería (ZONE_INFIRMARY_ED2) obligatoria.",
      hasEd1 && hasEd2 && hasEd3 ? "Incluye Edificio 1,2,3, áreas administrativas y plazoleta." : "Incluye edificios principales.",
    ],
  };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const log = [];
  let dux = null;
  let osm = null;

  try { dux = await scrapeDuxMap(log); }
  catch (err) { dux = { source: "duxmap", errors: [{ stage: "fatal", message: String(err) }], extractedBuildings: [], extractedAreas: [], sceneGraphHints: { nodes: [], edges: [], ids: [] } }; }

  try { osm = await scrapeOSM(log); }
  catch (err) { osm = { source: "osm-overpass", errors: [{ stage: "fatal", message: String(err) }], buildings: [] }; }

  const fallbackModel = buildFallbackCampusModel(dux, osm);
  const output = {
    generatedAt: nowIso(),
    project: "The Purge Student ITLA",
    scale: "1u=1m",
    duxmap: dux,
    osm,
    fallbackModel,
    log,
  };

  await fs.writeFile(OUT_FILE, JSON.stringify(output, null, 2), "utf8");
  console.log(`WROTE ${OUT_FILE}`);
  console.log(`DuxMap buildings: ${(dux?.extractedBuildings ?? []).length}, areas: ${(dux?.extractedAreas ?? []).length}, errors: ${(dux?.errors ?? []).length}`);
  console.log(`OSM buildings: ${(osm?.buildings ?? []).length}, errors: ${(osm?.errors ?? []).length}`);
}

main().catch(async (err) => {
  try {
    await fs.mkdir(OUT_DIR, { recursive: true });
    await fs.writeFile(OUT_FILE, JSON.stringify({ generatedAt: nowIso(), fatal: String(err) }, null, 2));
  } catch {}
  console.error(err);
  process.exit(1);
});
