import fs from 'node:fs';
import path from 'node:path';

const __dirname = path.dirname(new URL(import.meta.url).pathname).replace(/^\/(?=[A-Za-z]:)/, '');
const layoutPath = path.resolve(__dirname, '../src/constants/campus-layout.json');
const layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));

function pointInsideAABB(x, y, z, box, padding = 0) {
  return (
    x >= box.min.x - padding &&
    x <= box.max.x + padding &&
    y >= box.min.y - padding &&
    y <= box.max.y + padding &&
    z >= box.min.z - padding &&
    z <= box.max.z + padding
  );
}

function circleIntersectsAABB(x, z, radius, box) {
  const closestX = Math.max(box.min.x, Math.min(x, box.max.x));
  const closestZ = Math.max(box.min.z, Math.min(z, box.max.z));
  const dx = x - closestX;
  const dz = z - closestZ;
  return dx * dx + dz * dz < radius * radius;
}

function aabbIntersectsAABB(a, b) {
  return !(a.max.x <= b.min.x || a.min.x >= b.max.x || a.max.z <= b.min.z || a.min.z >= b.max.z);
}

const colliders = layout.campusColliders ?? [];
const playerSpawns = layout.spawnPlayerPoints ?? [];
const lootSpawns = [...(layout.spawnLootPoints ?? []), ...(layout.spawnBackpackPoints ?? [])];
const buildings = layout.buildings ?? [];

let failures = [];

// 1) Ningún punto de spawn de jugador cae dentro de un collider sólido.
for (const [i, p] of playerSpawns.entries()) {
  for (const c of colliders) {
    // treat as point with small radius / inside test in XZ and y range
    if (pointInsideAABB(p.x, p.y ?? 0, p.z, c, 0.01) || circleIntersectsAABB(p.x, p.z, 0.35, c)) {
      failures.push(`Spawn jugador #${i} (${p.x},${p.y},${p.z}) cae dentro de collider ${c.id}`);
      break;
    }
  }
}

// 2) Ningún punto de loot cae dentro de un collider sólido.
for (const [i, p] of lootSpawns.entries()) {
  for (const c of colliders) {
    if (pointInsideAABB(p.x, p.y ?? 0, p.z, c, 0.01) || circleIntersectsAABB(p.x, p.z, 0.2, c)) {
      failures.push(`Spawn loot #${i} (${p.x},${p.y},${p.z}) cae dentro de collider ${c.id}`);
      break;
    }
  }
}

// 3) Todos los edificios (1,2,3,4) tienen al menos una entrada libre de colliders que conecta exterior con interior.
for (const buildingId of ['ED1', 'ED2', 'ED3', 'ED4']) {
  const b = buildings.find((x) => x.id === buildingId);
  if (!b) { failures.push(`Falta edificio ${buildingId} en layout`); continue; }
  const e = b.entrance;
  if (!e) { failures.push(`${buildingId} no tiene entrada definida`); continue; }
  if ((e.width ?? 0) < 2.4) failures.push(`${buildingId} entrada width < 2.4 (${e.width})`);

  // Build an entrance passage box (a thin rectangle) that straddles the wall and check no collider intersects it.
  let passage;
  const margin = 0.2;
  if (e.side === 'south') {
    const cx = e.centerX;
    const hw = (e.width / 2) - margin;
    passage = { min: { x: cx - hw, z: b.maxZ - 0.8 }, max: { x: cx + hw, z: b.maxZ + 0.8 } };
  } else if (e.side === 'north') {
    const cx = e.centerX;
    const hw = (e.width / 2) - margin;
    passage = { min: { x: cx - hw, z: b.minZ - 0.8 }, max: { x: cx + hw, z: b.minZ + 0.8 } };
  } else if (e.side === 'east') {
    const cz = e.centerZ;
    const hw = (e.width / 2) - margin;
    passage = { min: { x: b.maxX - 0.8, z: cz - hw }, max: { x: b.maxX + 0.8, z: cz + hw } };
  } else if (e.side === 'west') {
    const cz = e.centerZ;
    const hw = (e.width / 2) - margin;
    passage = { min: { x: b.minX - 0.8, z: cz - hw }, max: { x: b.minX + 0.8, z: cz + hw } };
  } else {
    failures.push(`${buildingId} lado de entrada desconocido: ${e.side}`);
    continue;
  }

  // Check the passage is free of solid colliders
  const blocked = colliders.filter((c) => aabbIntersectsAABB(passage, { min: { x: c.min.x, z: c.min.z }, max: { x: c.max.x, z: c.max.z } }));
  if (blocked.length > 0) {
    failures.push(`${buildingId} entrada bloqueada por colliders: ${blocked.map((c)=>c.id).join(', ')}`);
  }

  // Also ensure passage connects exterior (outside building bbox) to interior (inside building bbox)
  const center = { x: (passage.min.x + passage.max.x) / 2, z: (passage.min.z + passage.max.z) / 2 };
  const insideBuilding = center.x > b.minX && center.x < b.maxX && center.z > b.minZ && center.z < b.maxZ;
  // passage straddles wall so center may be on edge; instead test two points
  let outsidePoint, insidePoint;
  if (e.side === 'south') { outsidePoint = {x:center.x, z:b.maxZ + 0.6}; insidePoint = {x:center.x, z:b.maxZ - 0.6}; }
  else if (e.side === 'north') { outsidePoint = {x:center.x, z:b.minZ - 0.6}; insidePoint = {x:center.x, z:b.minZ + 0.6}; }
  else if (e.side === 'east') { outsidePoint = {x:b.maxX + 0.6, z:center.z}; insidePoint = {x:b.maxX - 0.6, z:center.z}; }
  else { outsidePoint = {x:b.minX - 0.6, z:center.z}; insidePoint = {x:b.minX + 0.6, z:center.z}; }

  const outsideBlocked = colliders.some((c) => pointInsideAABB(outsidePoint.x, 0, outsidePoint.z, c, 0));
  const insideBlocked = colliders.some((c) => pointInsideAABB(insidePoint.x, 0, insidePoint.z, c, 0));
  if (outsideBlocked) failures.push(`${buildingId} punto exterior de entrada bloqueado`);
  if (insideBlocked) failures.push(`${buildingId} punto interior de entrada bloqueado`);
}

// 4) Todas las alturas de piso interior están en <= 0.02.
const layoutFloor = layout.interiorFloorHeight;
if (typeof layoutFloor === 'number' && layoutFloor > 0.02) failures.push(`interiorFloorHeight layout=${layoutFloor} > 0.02`);
for (const b of buildings) {
  if (typeof b.interiorFloorHeight === 'number' && b.interiorFloorHeight > 0.02) {
    failures.push(`${b.id} interiorFloorHeight=${b.interiorFloorHeight} > 0.02`);
  }
  for (const r of (b.rooms ?? [])) {
    if (typeof r.floorHeight === 'number' && r.floorHeight > 0.02) {
      failures.push(`${r.id} floorHeight=${r.floorHeight} > 0.02`);
    }
    // also ensure no room/floor data implies raised floor; convention: y is 0
  }
}
// Also check no collider is a "floor" surface above 0.02 in interiors (heuristic: thin colliders with min.y==0 and max.y small are ok as floor markers; but our colliders are walls/props)
for (const c of colliders) {
  const isInteriorFloorLike = c.id.toLowerCase().includes('floor') && c.min.y >= 0 && (c.max.y <= 0.1);
  if (isInteriorFloorLike && c.max.y > 0.02) failures.push(`Collider piso interior ${c.id} max.y=${c.max.y} > 0.02`);
}

if (failures.length > 0) {
  console.error('FAIL: campus-layout validation');
  for (const f of failures) console.error(' - ' + f);
  process.exit(1);
}
console.log('PASS: campus-layout validation');
console.log(`  playerSpawns=${playerSpawns.length} lootSpawns=${lootSpawns.length} buildings=${buildings.length} colliders=${colliders.length}`);
console.log('  checks: spawns no-colisionan, entradas ED1-ED4 libres, pisos interiores <= 0.02');
