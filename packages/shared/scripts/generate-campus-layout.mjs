import fs from 'node:fs';

const MAP = { id: 'MAP_BOUNDS', min: { x: -70, y: 0, z: -70 }, max: { x: 70, y: 30, z: 70 } };

const colliders = [];
const audioZones = [];
const labels = [];
const buildings = [];

const addC = (id, minX, minZ, maxX, maxZ, minY = 0, maxY = 6) =>
  colliders.push({
    id,
    min: { x: Number(minX.toFixed(3)), y: minY, z: Number(minZ.toFixed(3)) },
    max: { x: Number(maxX.toFixed(3)), y: maxY, z: Number(maxZ.toFixed(3)) },
  });
const addZone = (z) => audioZones.push(z);
const addLabel = (text, x, y, z, buildingId = '', roomId = null) =>
  labels.push({ text, x, y, z, buildingId, roomId });
const room = (id, name, label, kind, minX, minZ, maxX, maxZ) => ({
  id,
  name,
  label,
  kind,
  minX,
  minZ,
  maxX,
  maxZ,
});

// ---------- Perimeter / landmarks (1:1 with rendered visuals in CampusScene.tsx) ----------
addC('COL_PERIM_WEST', -70, -70, -58, 70, 0, 4);
addC('COL_PERIM_NORTH_W', -58, -70, 20, -58, 0, 4);
addC('COL_PERIM_NORTH_E', 32, -70, 70, -58, 0, 4);
addC('COL_PERIM_SOUTH_W', -58, 58, -48, 70, 0, 4);
addC('COL_PERIM_SOUTH_MID', -22, 58, 32, 70, 0, 4);
addC('COL_PERIM_SOUTH_E', 48, 58, 70, 70, 0, 4);
addC('COL_PERIM_EAST', 58, -58, 70, 58, 0, 4);

// Roundabouts (radius ~2.7m matching rendered cylinder radius 2.9m in CampusScene.tsx) & bus stop
addC('COL_ROTONDA_ITLA', -37.7, 42.3, -32.3, 47.7, 0, 1.2);
addC('COL_ROTONDA_SE', 39.3, 43.3, 44.7, 48.7, 0, 1.2);
addC('COL_ROTONDA_NE', 39.3, -48.7, 44.7, -43.3, 0, 1.2);
addC('COL_BUS_STOP', -46.2, 46.2, -44.2, 51.8, 0, 2.8);

addLabel('Rotonda ITLA', -35, 2.2, 45);
addLabel('Parada Transporte ITLA', -45, 2.2, 49);
addLabel('Av. Panamericana', -63, 2.5, 0);
addLabel('Parqueo Oeste', -52, 0.6, 20);
addLabel('Plaza Central', 0, 0.6, 0);
addLabel('Cancha ITLA', 52, 2.5, 22);
addLabel('Residencia Estudiantil', 52, 5.5, -20);
addLabel('Politécnico ITLA', 52, 5.5, 44);

// NOTE: Orphan invisible parking car colliders (COL_PARK_CAR_*) and phantom sports court fence
// colliders (COL_CANCHA_F_*) were removed because CampusScene renders open walkable areas there.

function addWallSegments(id, segments, wallH = 6) {
  for (const [i, s] of segments.entries()) {
    addC(`${id}_SEG_${i}`, s.minX, s.minZ, s.maxX, s.maxZ, 0, wallH);
  }
}

/**
 * Generates straight entrance-carved walls AND curved corner arc colliders matching
 * `getBuildingOutlinePoints(w, d, cornerRadius)` in `@purge/shared` and `CampusBuilding.tsx` 1:1.
 */
function roundedCurvedShell({ id, minX, minZ, maxX, maxZ, entrances = [], wallH = 6, wallT = 0.45, cornerRadius = 3.2 }) {
  const w = maxX - minX;
  const d = maxZ - minZ;
  const R = Math.min(cornerRadius, w / 4, d / 4);
  const halfT = wallT / 2;

  // Walls sit flush inside [minX, maxX] x [minZ, maxZ] so outer face matches building bounds 1:1.
  const sides = [
    { side: 'north', minX: minX + R, minZ: minZ, maxX: maxX - R, maxZ: minZ + wallT },
    { side: 'south', minX: minX + R, minZ: maxZ - wallT, maxX: maxX - R, maxZ: maxZ },
    { side: 'west', minX: minX, minZ: minZ + R, maxX: minX + wallT, maxZ: maxZ - R },
    { side: 'east', minX: maxX - wallT, minZ: minZ + R, maxX: maxX, maxZ: maxZ - R },
  ];

  function carveSide(seg, e) {
    if (e.side !== seg.side) return [seg];
    if (e.side === 'north' || e.side === 'south') {
      const g0 = e.centerX - e.width / 2;
      const g1 = e.centerX + e.width / 2;
      if (seg.maxX <= g0 || seg.minX >= g1) return [seg];
      const out = [];
      if (seg.minX < g0) out.push({ ...seg, maxX: g0 });
      if (seg.maxX > g1) out.push({ ...seg, minX: g1 });
      return out;
    }
    const g0 = e.centerZ - e.width / 2;
    const g1 = e.centerZ + e.width / 2;
    if (seg.maxZ <= g0 || seg.minZ >= g1) return [seg];
    const out = [];
    if (seg.minZ < g0) out.push({ ...seg, maxZ: g0 });
    if (seg.maxZ > g1) out.push({ ...seg, minZ: g1 });
    return out;
  }

  let segs = sides;
  for (const e of entrances) segs = segs.flatMap((s) => carveSide(s, e));

  // Add tight AABBs following each curved corner arc (inset by halfT so outer surface aligns with straight walls).
  const arcSteps = 6;
  const rMid = R - halfT;
  const corners = [
    { cx: maxX - R, cz: minZ + R, a0: -Math.PI / 2, a1: 0 },        // NE
    { cx: maxX - R, cz: maxZ - R, a0: 0, a1: Math.PI / 2 },         // SE
    { cx: minX + R, cz: maxZ - R, a0: Math.PI / 2, a1: Math.PI },   // SW
    { cx: minX + R, cz: minZ + R, a0: Math.PI, a1: 1.5 * Math.PI }, // NW
  ];
  for (const corner of corners) {
    for (let i = 0; i < arcSteps; i += 1) {
      const t0 = corner.a0 + ((corner.a1 - corner.a0) * i) / arcSteps;
      const t1 = corner.a0 + ((corner.a1 - corner.a0) * (i + 1)) / arcSteps;
      const x0 = corner.cx + Math.cos(t0) * rMid;
      const z0 = corner.cz + Math.sin(t0) * rMid;
      const x1 = corner.cx + Math.cos(t1) * rMid;
      const z1 = corner.cz + Math.sin(t1) * rMid;
      segs.push({
        minX: Math.min(x0, x1) - halfT * 0.75,
        minZ: Math.min(z0, z1) - halfT * 0.75,
        maxX: Math.max(x0, x1) + halfT * 0.75,
        maxZ: Math.max(z0, z1) + halfT * 0.75,
      });
    }
  }

  addWallSegments(id, segs, wallH);
}

function addBuildingZones(b, buildingDisplayName) {
  for (const r of b.rooms) {
    const isInfirmary = r.kind === 'INFIRMARY';
    const zoneId = isInfirmary
      ? 'AUDIO_ZONE_INFIRMARY'
      : r.kind === 'BATHROOM'
        ? 'AUDIO_ZONE_BATHROOM'
        : `AUDIO_ZONE_${r.id}`;
    addZone({
      id: zoneId,
      name: r.label,
      bounds: { id: zoneId, min: { x: r.minX, y: 0, z: r.minZ }, max: { x: r.maxX, y: 6, z: r.maxZ } },
      priority: isInfirmary ? 50 : 40,
      buildingId: b.id,
      buildingName: buildingDisplayName,
      roomName: r.label,
      kind: r.kind,
    });
  }
  addZone({
    id: `AUDIO_ZONE_${b.id}_BUILDING`,
    name: buildingDisplayName,
    bounds: { id: `AUDIO_ZONE_${b.id}_BUILDING`, min: { x: b.minX, y: 0, z: b.minZ }, max: { x: b.maxX, y: 6, z: b.maxZ } },
    priority: 30,
    buildingId: b.id,
    buildingName: buildingDisplayName,
    roomName: buildingDisplayName,
    kind: 'HALLWAY',
  });
}

// ---------- Main 4 buildings (2x2 around central plaza) ----------
const ED1 = {
  id: 'ED1',
  name: 'Edificio 1',
  minX: 10,
  minZ: 10,
  maxX: 42,
  maxZ: 40,
  entrance: { side: 'west', centerZ: 24, width: 3.6 },
  entrances: [
    { side: 'west', centerZ: 24, width: 3.6, kind: 'central', label: 'Entrada Central ED1' },
    { side: 'north', centerX: 26, width: 3.4, kind: 'lateral', label: 'Conexión ED1-ED4' },
  ],
  rooms: [
    room('ED1_AUD_1', 'Auditorio ED1-1', 'Auditorio 1 (1er nivel)', 'AUDITORIUM', 12, 12, 18, 22),
    room('ED1_A1', 'Aula 1-1A', 'Aula 1-1A', 'CLASSROOM', 12, 28, 18, 37),
    room('ED1_A2', 'Aula 1-1B', 'Aula 1-1B', 'CLASSROOM', 20, 28, 28, 37),
    room('ED1_A3', 'Aula 1-1C', 'Aula 1-1C', 'CLASSROOM', 33, 28, 39, 37),
    room('ED1_A4', 'Aula 1-1D', 'Aula 1-1D', 'CLASSROOM', 30, 18, 39, 26),
    room('ED1_A5', 'Aula 1-1E', 'Aula 1-1E', 'CLASSROOM', 30, 12, 39, 17),
    room('ED1_A6', 'Aula 1-1F', 'Aula 1-1F', 'CLASSROOM', 20, 12, 28, 17),
    room('ED1_STAIRS', 'Escalera Central', 'Escalera', 'STAIRS', 18.5, 22.5, 21.5, 27.5),
    room('ED1_HALL', 'Pasillo Central ED1', 'Pasillo Central', 'HALLWAY', 19, 16, 29, 28),
    room('ED1_BATH', 'Baños ED1', 'Baños', 'BATHROOM', 28, 28, 33, 33),
  ],
  shape: { kind: 'rounded-curve', accent: 'yellow', number: '1', label: 'Edificio 1' },
};
roundedCurvedShell({ id: 'ED1', minX: 10, minZ: 10, maxX: 42, maxZ: 40, entrances: ED1.entrances });
buildings.push(ED1);
addBuildingZones(ED1, 'Edificio 1');
addLabel('Edificio 1', 26, 7.2, 24, 'ED1', null);
addLabel('1', 26, 8.5, 24, 'ED1', null);

const ED2 = {
  id: 'ED2',
  name: 'Edificio 2',
  minX: -46,
  minZ: 10,
  maxX: -16,
  maxZ: 40,
  entrance: { side: 'east', centerZ: 22, width: 3.6 },
  entrances: [
    { side: 'east', centerZ: 22, width: 3.6, kind: 'central', label: 'Entrada Central ED2' },
    { side: 'north', centerX: -30, width: 3.4, kind: 'lateral-north', label: 'Entrada Lateral Norte ED2' },
    { side: 'south', centerX: -30, width: 3.4, kind: 'lateral-south', label: 'Entrada Lateral Sur ED2' },
  ],
  rooms: [
    room('ED2_AUD_1', 'Auditorio ED2-1', 'Auditorio 1 (1er nivel)', 'AUDITORIUM', -24, 12, -18, 22),
    room('ED2_A1', 'Aula 2-2A', 'Aula 2-2A', 'CLASSROOM', -43, 28, -37, 37),
    room('ED2_A2', 'Aula 2-2B', 'Aula 2-2B', 'CLASSROOM', -36, 28, -28, 37),
    room('ED2_A3', 'Aula 2-2C', 'Aula 2-2C', 'CLASSROOM', -26, 34, -19, 37),
    room('ED2_A4', 'Aula 2-2D', 'Aula 2-2D', 'CLASSROOM', -43, 12, -37, 17),
    room('ED2_A5', 'Aula 2-2E', 'Aula 2-2E', 'CLASSROOM', -36, 12, -28, 17),
    room('ED2_A6', 'Aula 2-2F', 'Aula 2-2F', 'CLASSROOM', -26, 12, -19, 17),
    room('ED2_INF', 'Enfermería', 'Enfermería', 'INFIRMARY', -30, 26, -18, 34),
    room('ED2_STAIRS', 'Escalera Central', 'Escalera', 'STAIRS', -25.5, 22.5, -22.5, 27.5),
    room('ED2_HALL', 'Pasillo Central ED2', 'Pasillo Central', 'HALLWAY', -36, 16, -23, 28),
    room('ED2_BATH', 'Baños ED2', 'Baños', 'BATHROOM', -43, 29, -38, 37),
  ],
  shape: { kind: 'rounded-curve', accent: 'orange', number: '2', label: 'Edificio 2' },
};
roundedCurvedShell({ id: 'ED2', minX: -46, minZ: 10, maxX: -16, maxZ: 40, entrances: ED2.entrances });
buildings.push(ED2);
addBuildingZones(ED2, 'Edificio 2');
addLabel('Edificio 2', -30, 7.2, 24, 'ED2', null);
addLabel('2', -30, 8.5, 24, 'ED2', null);
addLabel('Enfermería', -24, 2.6, 30, 'ED2', 'ED2_INF');

const ED3 = {
  id: 'ED3',
  name: 'Edificio 3',
  minX: -46,
  minZ: -40,
  maxX: -14,
  maxZ: -10,
  entrance: { side: 'east', centerZ: -24, width: 3.6 },
  entrances: [
    { side: 'east', centerZ: -24, width: 3.6, kind: 'central', label: 'Entrada Central ED3' },
    { side: 'north', centerX: -30, width: 3.4, kind: 'lateral-north', label: 'Entrada Lateral Norte ED3' },
    { side: 'south', centerX: -30, width: 3.4, kind: 'lateral-south', label: 'Entrada Lateral Sur ED3' },
  ],
  rooms: [
    room('ED3_AUD_1', 'Auditorio ED3-1', 'Auditorio 1 (1er nivel)', 'AUDITORIUM', -22, -37, -16, -26),
    room('ED3_A1', 'Aula 3-1A', 'Aula 3-1A', 'CLASSROOM', -43, -20, -37, -12),
    room('ED3_A2', 'Aula 3-1B', 'Aula 3-1B', 'CLASSROOM', -36, -20, -28, -12),
    room('ED3_A3', 'Aula 3-1C', 'Aula 3-1C', 'CLASSROOM', -26, -20, -18, -12),
    room('ED3_A4', 'Lab 3-1D', 'Lab 3-1D', 'CLASSROOM', -43, -37, -37, -30),
    room('ED3_A5', 'Lab 3-1E', 'Lab 3-1E', 'CLASSROOM', -36, -37, -28, -30),
    room('ED3_A6', 'Lab 3-1F', 'Lab 3-1F', 'CLASSROOM', -26, -37, -18, -30),
    room('ED3_RECTOR', 'Rectoría', 'Oficina del Rector', 'OFFICE', -43, -30, -36, -22),
    room('ED3_STAIRS', 'Escalera Central', 'Escalera', 'STAIRS', -25.5, -25.5, -22.5, -20.5),
    room('ED3_HALL', 'Pasillo Central ED3', 'Pasillo Central', 'HALLWAY', -36, -30, -23, -20),
    room('ED3_BATH', 'Baños ED3', 'Baños', 'BATHROOM', -43, -18, -38, -12),
  ],
  shape: { kind: 'rounded-curve', accent: 'cyan', number: '3', label: 'Edificio 3' },
};
roundedCurvedShell({ id: 'ED3', minX: -46, minZ: -40, maxX: -14, maxZ: -10, entrances: ED3.entrances });
buildings.push(ED3);
addBuildingZones(ED3, 'Edificio 3');
addLabel('Edificio 3', -30, 7.2, -24, 'ED3', null);
addLabel('3', -30, 8.5, -24, 'ED3', null);
addLabel('Rectoría', -40.5, 2.6, -26, 'ED3', 'ED3_RECTOR');

const ED4 = {
  id: 'ED4',
  name: 'Edificio 4',
  minX: 10,
  minZ: -40,
  maxX: 42,
  maxZ: -10,
  entrance: { side: 'west', centerZ: -24, width: 3.6 },
  entrances: [
    { side: 'west', centerZ: -24, width: 3.6, kind: 'central', label: 'Entrada Central ED4' },
    { side: 'north', centerX: 26, width: 3.4, kind: 'lateral-north', label: 'Entrada Lateral Norte ED4' },
    { side: 'south', centerX: 26, width: 3.4, kind: 'lateral-south', label: 'Conexión ED4-ED1' },
  ],
  rooms: [
    room('ED4_AUD_1', 'Auditorio ED4-1', 'Auditorio 1 (1er nivel)', 'AUDITORIUM', 12, -37, 18, -26),
    room('ED4_A1', 'Aula 4-1A', 'Aula 4-1A', 'CLASSROOM', 12, -20, 18, -12),
    room('ED4_A2', 'Aula 4-1B', 'Aula 4-1B', 'CLASSROOM', 20, -20, 28, -12),
    room('ED4_A3', 'Aula 4-1C', 'Aula 4-1C', 'CLASSROOM', 30, -20, 39, -12),
    room('ED4_A4', 'Biblioteca ITLA', 'Biblioteca ITLA', 'OFFICE', 30, -37, 39, -28),
    room('ED4_A5', 'Aula 4-1E', 'Aula 4-1E', 'CLASSROOM', 30, -27, 39, -20),
    room('ED4_A6', 'Coordinaciones', 'Coordinaciones', 'OFFICE', 20, -37, 28, -30),
    room('ED4_STAIRS', 'Escalera Central', 'Escalera', 'STAIRS', 18.5, -25.5, 21.5, -20.5),
    room('ED4_HALL', 'Pasillo Central ED4', 'Pasillo Central', 'HALLWAY', 19, -30, 29, -20),
    room('ED4_BATH', 'Baños ED4', 'Baños', 'BATHROOM', 12, -25, 17, -21),
  ],
  shape: { kind: 'rounded-curve', accent: 'yellow', number: '4', label: 'Edificio 4' },
};
roundedCurvedShell({ id: 'ED4', minX: 10, minZ: -40, maxX: 42, maxZ: -10, entrances: ED4.entrances });
buildings.push(ED4);
addBuildingZones(ED4, 'Edificio 4');
addLabel('Edificio 4', 26, 7.2, -24, 'ED4', null);
addLabel('4', 26, 8.5, -24, 'ED4', null);
addLabel('Biblioteca ITLA', 35, 2.6, -33, 'ED4', 'ED4_A4');

// ---------- Complementary exterior landmarks (aligned 1:1 with CampusScene.tsx meshes) ----------
// Residence in CampusScene.tsx sits at [52, 0, -20], spanning x ≈ [47..57], z ≈ [-30..-10]
const residencia = {
  id: 'RES',
  name: 'Residencia Estudiantil',
  minX: 47,
  minZ: -30,
  maxX: 57,
  maxZ: -10,
  entrance: null,
  entrances: [],
  hallway: null,
  rooms: [],
  shape: { kind: 'residence-curved', accent: 'orange', number: '', label: 'Residencia Estudiantil' },
};
addC('RES_SOLID', 47, -29.5, 57, -10.5, 0, 5.5);
buildings.push(residencia);

// Politecnico in CampusScene.tsx renders two solid blocks at [50, 0, 42] (8x6) and [54, 0, 50] (7x5)
const politecnico = {
  id: 'POLI',
  name: 'Politécnico ITLA',
  minX: 46,
  minZ: 39,
  maxX: 57.5,
  maxZ: 52.5,
  entrance: null,
  entrances: [],
  hallway: null,
  rooms: [],
  shape: { kind: 'politecnico', accent: 'red', number: '', label: 'Politécnico ITLA' },
};
addC('POLI_BLOCK_0', 46, 39, 54, 45, 0, 5.5);
addC('POLI_BLOCK_1', 50.5, 47.5, 57.5, 52.5, 0, 4.8);
buildings.push(politecnico);

// Cancha ITLA (open sports court, east of ED1 - no invisible fence)
const cancha = {
  id: 'CANCHA',
  name: 'Cancha ITLA',
  minX: 46,
  minZ: 10,
  maxX: 58,
  maxZ: 34,
  entrance: { side: 'west', centerZ: 22, width: 4.0 },
  entrances: [{ side: 'west', centerZ: 22, width: 4.0, kind: 'central' }],
  hallway: null,
  rooms: [],
  shape: { kind: 'court', accent: 'green', number: '', label: 'Cancha ITLA' },
};
buildings.push(cancha);

// ---------- Audio zones ----------
addZone({ id: 'AUDIO_ZONE_EXTERIOR', name: 'Plazoleta', bounds: MAP, priority: 10, kind: 'EXTERIOR', roomName: 'Plazoleta' });
addZone({ id: 'AUDIO_ZONE_CANCHA', name: 'Cancha ITLA', bounds: { id: 'AUDIO_ZONE_CANCHA', min: { x: 46, y: 0, z: 10 }, max: { x: 58, y: 8, z: 34 } }, priority: 20, kind: 'EXTERIOR', roomName: 'Cancha ITLA' });
addZone({ id: 'AUDIO_ZONE_ROTONDA', name: 'Rotonda ITLA', bounds: { id: 'AUDIO_ZONE_ROTONDA', min: { x: -52, y: 0, z: 34 }, max: { x: -22, y: 8, z: 58 } }, priority: 20, kind: 'EXTERIOR', roomName: 'Rotonda ITLA' });
addZone({ id: 'AUDIO_ZONE_PLAZOLETA', name: 'Plazoleta', bounds: { id: 'AUDIO_ZONE_PLAZOLETA', min: { x: -12, y: 0, z: -6 }, max: { x: 10, y: 8, z: 8 } }, priority: 15, kind: 'EXTERIOR', roomName: 'Plazoleta' });

const ed2Inf = ED2.rooms.find((r) => r.kind === 'INFIRMARY');
const zoneInfirmaryEd2 = { id: 'ZONE_INFIRMARY_ED2', min: { x: ed2Inf.minX, y: 0, z: ed2Inf.minZ }, max: { x: ed2Inf.maxX, y: 4, z: ed2Inf.maxZ } };

// ---------- Spawns (ALL strictly outside buildings/colliders so nobody spawns stuck) ----------
const ground = ([x, z]) => ({ x, y: 0, z });
const spawnPlayerPoints = [
  [-35, 54], [-33, 54], [-31, 54], [-37, 52], [-29, 52], [-41, 54], [-27, 54], [-35, 56], [-39, 56], [-31, 56],
  [-25, 52], [-43, 52], [-45, 54], [-41, 50], [-28, 48], [-28, 44], [-24, 50], [-32, 50], [-26, 46], [-22, 48],
].map(ground);

const spawnLootPoints = [
  [-8, 2], [0, 3], [8, 2], [0, -2], [-6, -2], [6, -2],
  [14, 24], [24, 24], [35, 24], [14, 32], [24, 32], [35, 14],
  [-20, 24], [-30, 24], [-40, 24], [-20, 34], [-30, 34], [-40, 15],
  [14, -24], [24, -24], [36, -25], [14, -14], [24, -32], [35, -14],
  [-20, -24], [-30, -24], [-40, -24], [-20, -14], [-30, -34], [-40, -14],
  [-4, 20], [4, 20], [-4, -20], [4, -20], [52, 22], [44, -18], [43, 39],
  [-52, 12], [-52, -20], [-52, 28], [-20, 50], [-10, 50], [0, 50], [10, 50], [20, 50],
  [30, 50], [34, -44], [0, -48], [-30, -48], [20, -48], [-10, -48], [50, -44], [-42, 44],
  [6, 44], [-6, 44], [44, 0], [44, 30], [-44, -44], [0, 30], [-24, 0], [24, 0],
  [-50, 12], [-50, -12], [12, 0], [-12, 0], [36, 0], [-36, 0],
].map(ground);

// Distributed across ED1, ED2, ED3, ED4, Plaza Central, Cancha, Parqueo and gardens (disjoint from spawnLootPoints)
const spawnBackpackPoints = [
  [-24, 18], [18, 26], [-32, -24], [26, -22],
  [0, 4], [-8, 44], [50, 22], [36, 4],
  [0, -44], [-49, 14], [34, 22], [-38, -15],
].map(ground);

const interiorFloorHeight = 0.01;
for (const b of buildings) {
  b.interiorFloorHeight = interiorFloorHeight;
  for (const r of b.rooms) r.floorHeight = interiorFloorHeight;
}

const layout = {
  mapBounds: MAP,
  zoneInfirmaryEd2,
  spawnPlayerPoints,
  spawnBackpackPoints,
  spawnLootPoints,
  campusColliders: colliders,
  audioZones,
  buildings,
  labels,
  interiorFloorHeight,
};

fs.writeFileSync(new URL('../src/constants/campus-layout.json', import.meta.url), JSON.stringify(layout, null, 2));
console.log('ok buildings=', buildings.length, 'colliders=', colliders.length, 'labels=', labels.length, 'zones=', audioZones.length);
