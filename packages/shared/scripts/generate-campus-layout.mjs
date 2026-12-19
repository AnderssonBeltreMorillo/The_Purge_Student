import fs from 'node:fs';

const MAP = { id: 'MAP_BOUNDS', min: { x: -70, y: 0, z: -70 }, max: { x: 70, y: 30, z: 70 } };

const colliders = [];
const audioZones = [];
const labels = [];
const buildings = [];

const addC = (id, minX, minZ, maxX, maxZ, minY=0, maxY=6) => colliders.push({ id, min: { x:minX, y:minY, z:minZ }, max: { x:maxX, y:maxY, z:maxZ } });
const addZone = (z) => audioZones.push(z);
const addLabel = (text, x, y, z, buildingId='', roomId=null) => labels.push({ text, x, y, z, buildingId, roomId });
const room = (id, name, label, kind, minX, minZ, maxX, maxZ) => ({ id, name, label, kind, minX, minZ, maxX, maxZ });

// ---------- Perimeter / landmarks (keep walkable campus clear) ----------
addC('COL_PERIM_WEST', -70, -70, -58, 70, 0, 4);
addC('COL_PERIM_NORTH_W', -58, -70, 20, -58, 0, 4);
addC('COL_PERIM_NORTH_E', 32, -70, 70, -58, 0, 4);
addC('COL_PERIM_SOUTH_W', -58, 58, -48, 70, 0, 4);
addC('COL_PERIM_SOUTH_MID', -22, 58, 32, 70, 0, 4);
addC('COL_PERIM_SOUTH_E', 48, 58, 70, 70, 0, 4);
addC('COL_PERIM_EAST', 58, -58, 70, 58, 0, 4);

// Roundabouts / bus stop
addC('COL_ROTONDA_ITLA', -40, 40, -30, 50, 0, 1.2);
addC('COL_ROTONDA_SE', 38, 42, 46, 50, 0, 1.2);
addC('COL_ROTONDA_NE', 38, -50, 46, -42, 0, 1.2);
addC('COL_BUS_STOP', -46, 46, -44, 52, 0, 1.2);
addLabel('Rotonda ITLA', -35, 2.2, 45);
addLabel('Parada Transporte ITLA', -45, 2.2, 49);
addLabel('Av. Panamericana', -63, 2.5, 0);
addLabel('Parqueo Oeste', -52, 0.6, 20);
addLabel('Plaza Central', 0, 0.6, 0);
addLabel('Cancha ITLA', 52, 2.5, 22);
addLabel('Residencia Estudiantil', 52, 5.5, -20);
addLabel('Politécnico ITLA', 52, 5.5, 44);

// Parking rows (west, no spawn collisions)
for (let i=0;i<5;i++) addC(`COL_PARK_CAR_${i}`, -56, -10 + i*8, -50, -6 + i*8, 0, 1.1);
for (let i=0;i<5;i++) addC(`COL_PARK_CAR_B_${i}`, -56, 30 + i*5, -50, 33 + i*5, 0, 1.1);

// Sports court fence (east of ED1)
addC('COL_CANCHA_F_S', 46, 34, 58, 34.4, 0, 2.5);
addC('COL_CANCHA_F_N', 46, 10, 58, 10.4, 0, 2.5);
addC('COL_CANCHA_F_E', 57.6, 10, 58, 34.4, 0, 2.5);
addC('COL_CANCHA_F_W_N', 46, 10, 46.4, 18, 0, 2.5);
addC('COL_CANCHA_F_W_S', 46, 26, 46.4, 34.4, 0, 2.5); // gap 18-26

function addWallSegments(id, segments, wallH=6, wallT=0.35) {
  for (const [i, s] of segments.entries()) addC(`${id}_SEG_${i}`, s.minX, s.minZ, s.maxX, s.maxZ, 0, wallH);
}

function curvedShell({ id, minX, minZ, maxX, maxZ, entrances = [], wallH=6, wallT=0.35, eastX=null }) {
  const sides = [];
  const addSeg = (side, ax, az, bx, bz) => sides.push({side, minX:Math.min(ax,bx), minZ:Math.min(az,bz), maxX:Math.max(ax,bx), maxZ:Math.max(az,bz)});
  const eX = eastX ?? maxX;
  addSeg('north', minX, minZ, maxX, minZ+wallT);
  addSeg('south', minX, maxZ-wallT, maxX, maxZ);
  addSeg('west', minX, minZ, minX+wallT, maxZ);
  addSeg('east', eX-wallT, minZ, eX, maxZ);
  function carveSide(seg, e) {
    if (e.side !== seg.side) return [seg];
    if (e.side === 'north' || e.side === 'south') {
      const g0 = e.centerX - e.width/2, g1 = e.centerX + e.width/2;
      if (seg.maxX <= g0 || seg.minX >= g1) return [seg];
      const out=[];
      if (seg.minX < g0) out.push({...seg, maxX:g0});
      if (seg.maxX > g1) out.push({...seg, minX:g1});
      return out;
    } else {
      const g0 = e.centerZ - e.width/2, g1 = e.centerZ + e.width/2;
      if (seg.maxZ <= g0 || seg.minZ >= g1) return [seg];
      const out=[];
      if (seg.minZ < g0) out.push({...seg, maxZ:g0});
      if (seg.maxZ > g1) out.push({...seg, minZ:g1});
      return out;
    }
  }
  let segs = sides;
  for (const e of entrances) segs = segs.flatMap(s => carveSide(s,e));
  addWallSegments(id, segs, wallH, wallT);
  return { wallT };
}function addInteriorProps(buildingId, rooms) {
  for (const r of rooms) {
    if (r.kind === 'HALLWAY' || r.kind === 'STAIRS' || r.kind === 'AUDITORIUM' || r.kind === 'BATHROOM') continue;
    const cx = (r.minX + r.maxX) / 2;
    const cz = (r.minZ + r.maxZ) / 2;
    addC(`${r.id}_DESK`, cx - 1.2, cz - 0.4, cx + 1.2, cz + 0.4, 0, 0.9);
    addC(`${r.id}_CHAIR`, cx - 0.3, cz + 0.8, cx + 0.3, cz + 1.3, 0, 0.6);
  }
}

function addBuildingZones(b, buildingDisplayName) {
  for (const r of b.rooms) {
    const isInfirmary = r.kind === 'INFIRMARY';
    const zoneId = isInfirmary ? 'AUDIO_ZONE_INFIRMARY' : r.kind === 'BATHROOM' ? 'AUDIO_ZONE_BATHROOM' : `AUDIO_ZONE_${r.id}`;
    addZone({ id: zoneId, name: r.label, bounds: { id: zoneId, min:{x:r.minX,y:0,z:r.minZ}, max:{x:r.maxX,y:6,z:r.maxZ} },
      priority: isInfirmary ? 50 : 40, buildingId: b.id, buildingName: buildingDisplayName, roomName: r.label, kind: r.kind });
  }
  addZone({ id:`AUDIO_ZONE_${b.id}_BUILDING`, name: buildingDisplayName,
    bounds:{ id:`AUDIO_ZONE_${b.id}_BUILDING`, min:{x:b.minX,y:0,z:b.minZ}, max:{x:b.maxX,y:6,z:b.maxZ} },
    priority:30, buildingId:b.id, buildingName:buildingDisplayName, roomName:buildingDisplayName, kind:'HALLWAY' });
}
// ---------- Main 4 buildings (2x2 around central plaza) ----------
// Coordinates chosen so NPC spawns remain inside walkable interiors.

const ED1 = { // SE, near rotonda/bus stop
  id:'ED1', name:'Edificio 1', minX:10, minZ:10, maxX:42, maxZ:40,
  entrance:{ side:'west', centerZ:24, width:3.2 }, // central, faces plaza
  entrances:[
    { side:'west', centerZ:24, width:3.2, kind:'central', label:'Entrada Central ED1' },
    { side:'north', centerX:26, width:3.0, kind:'lateral', label:'Conexión ED1-ED4' },
  ],
  rooms:[
    room('ED1_AUD_1','Auditorio ED1-1','Auditorio 1 (1er nivel)','AUDITORIUM', 11, 11, 18, 22),
    room('ED1_A1','Aula 1-1A','Aula 1-1A','CLASSROOM', 11, 28, 18, 38),
    room('ED1_A2','Aula 1-1B','Aula 1-1B','CLASSROOM', 20, 28, 28, 38),
    room('ED1_A3','Aula 1-1C','Aula 1-1C','CLASSROOM', 34, 28, 40, 38),
    room('ED1_A4','Aula 1-1D','Aula 1-1D','CLASSROOM', 30, 18, 40, 26),
    room('ED1_A5','Aula 1-1E','Aula 1-1E','CLASSROOM', 30, 11, 40, 17),
    room('ED1_A6','Aula 1-1F','Aula 1-1F','CLASSROOM', 20, 11, 28, 17),
    room('ED1_STAIRS','Escalera Central','Escalera','STAIRS', 18.5, 22.5, 21.5, 27.5),
    room('ED1_HALL','Pasillo Central ED1','Pasillo Central','HALLWAY', 19, 16, 29, 28),
    room('ED1_BATH','Baños ED1','Baños','BATHROOM', 28, 28, 33, 33),
  ],
  shape:{ kind:'hourglass-s', accent:'yellow', number:'1', label:'Edificio 1' },
};
curvedShell({ id:'ED1', minX:10, minZ:10, maxX:42, maxZ:40, entrances: ED1.entrances });
addInteriorProps('ED1', ED1.rooms);
buildings.push(ED1);
addBuildingZones(ED1, 'Edificio 1');
addLabel('Edificio 1', 26, 7.2, 24, 'ED1', null);
addLabel('1', 26, 8.5, 24, 'ED1', null);

const ED2 = { // SW, near parking/Av Panamericana
  id:'ED2', name:'Edificio 2', minX:-46, minZ:10, maxX:-16, maxZ:40,
  entrance:{ side:'east', centerZ:22, width:3.2 }, // central faces plaza
  entrances:[
    { side:'east', centerZ:22, width:3.2, kind:'central', label:'Entrada Central ED2' },
    { side:'north', centerX:-30, width:3.0, kind:'lateral-north', label:'Entrada Lateral Norte ED2' },
    { side:'south', centerX:-30, width:3.0, kind:'lateral-south', label:'Entrada Lateral Sur ED2' },
  ],
  rooms:[
    room('ED2_AUD_1','Auditorio ED2-1','Auditorio 1 (1er nivel)','AUDITORIUM', -24, 11, -17, 22),
    room('ED2_A1','Aula 2-2A','Aula 2-2A','CLASSROOM', -45, 28, -38, 38),
    room('ED2_A2','Aula 2-2B','Aula 2-2B','CLASSROOM', -36, 28, -28, 38),
    room('ED2_A3','Aula 2-2C','Aula 2-2C','CLASSROOM', -26, 35, -18, 38),
    room('ED2_A4','Aula 2-2D','Aula 2-2D','CLASSROOM', -45, 11, -38, 17),
    room('ED2_A5','Aula 2-2E','Aula 2-2E','CLASSROOM', -36, 11, -28, 17),
    room('ED2_A6','Aula 2-2F','Aula 2-2F','CLASSROOM', -26, 11, -18, 17),
    room('ED2_INF','Enfermería','Enfermería','INFIRMARY', -30, 26, -18, 34),
    room('ED2_STAIRS','Escalera Central','Escalera','STAIRS', -25.5, 22.5, -22.5, 27.5),
    room('ED2_HALL','Pasillo Central ED2','Pasillo Central','HALLWAY', -36, 16, -23, 28),
    room('ED2_BATH','Baños ED2','Baños','BATHROOM', -45, 29, -39, 38),
  ],
  shape:{ kind:'hourglass-s', accent:'orange', number:'2', label:'Edificio 2' },
};
curvedShell({ id:'ED2', minX:-46, minZ:10, maxX:-16, maxZ:40, entrances: ED2.entrances });
addInteriorProps('ED2', ED2.rooms);
buildings.push(ED2);
addBuildingZones(ED2, 'Edificio 2');
addLabel('Edificio 2', -30, 7.2, 24, 'ED2', null);
addLabel('2', -30, 8.5, 24, 'ED2', null);
addLabel('Enfermería', -41, 2.6, 22.5, 'ED2', 'ED2_INF');

const ED3 = { // NW, Rectoría/labs
  id:'ED3', name:'Edificio 3', minX:-46, minZ:-40, maxX:-14, maxZ:-10,
  entrance:{ side:'east', centerZ:-24, width:3.2 }, // central faces plaza
  entrances:[
    { side:'east', centerZ:-24, width:3.2, kind:'central', label:'Entrada Central ED3' },
    { side:'north', centerX:-30, width:3.0, kind:'lateral-north', label:'Entrada Lateral Norte ED3' },
    { side:'south', centerX:-30, width:3.0, kind:'lateral-south', label:'Entrada Lateral Sur ED3' },
  ],
  rooms:[
    room('ED3_AUD_1','Auditorio ED3-1','Auditorio 1 (1er nivel)','AUDITORIUM', -22, -38, -15, -26),
    room('ED3_A1','Aula 3-1A','Aula 3-1A','CLASSROOM', -45, -20, -38, -11),
    room('ED3_A2','Aula 3-1B','Aula 3-1B','CLASSROOM', -36, -20, -28, -11),
    room('ED3_A3','Aula 3-1C','Aula 3-1C','CLASSROOM', -26, -20, -18, -11),
    room('ED3_A4','Lab 3-1D','Lab 3-1D','CLASSROOM', -45, -39, -38, -30),
    room('ED3_A5','Lab 3-1E','Lab 3-1E','CLASSROOM', -36, -39, -28, -30),
    room('ED3_A6','Lab 3-1F','Lab 3-1F','CLASSROOM', -26, -39, -18, -30),
    room('ED3_RECTOR','Rectoría','Oficina del Rector','OFFICE', -45, -30, -36, -22),
    room('ED3_STAIRS','Escalera Central','Escalera','STAIRS', -25.5, -25.5, -22.5, -20.5),
    room('ED3_HALL','Pasillo Central ED3','Pasillo Central','HALLWAY', -36, -30, -23, -20),
    room('ED3_BATH','Baños ED3','Baños','BATHROOM', -45, -18, -39, -11),
  ],
  shape:{ kind:'hourglass-s', accent:'cyan', number:'3', label:'Edificio 3' },
};
curvedShell({ id:'ED3', minX:-46, minZ:-40, maxX:-14, maxZ:-10, entrances: ED3.entrances });
addInteriorProps('ED3', ED3.rooms);
buildings.push(ED3);
addBuildingZones(ED3, 'Edificio 3');
addLabel('Edificio 3', -30, 7.2, -24, 'ED3', null);
addLabel('3', -30, 8.5, -24, 'ED3', null);
addLabel('Rectoría', -40.5, 2.6, -26, 'ED3', 'ED3_RECTOR');

const ED4 = { // NE, Biblioteca/coordinaciones/auditorios
  id:'ED4', name:'Edificio 4', minX:10, minZ:-40, maxX:42, maxZ:-10,
  entrance:{ side:'west', centerZ:-24, width:3.2 }, // central faces plaza
  entrances:[
    { side:'west', centerZ:-24, width:3.2, kind:'central', label:'Entrada Central ED4' },
    { side:'north', centerX:26, width:3.0, kind:'lateral-north', label:'Entrada Lateral Norte ED4' },
    { side:'south', centerX:26, width:3.0, kind:'lateral-south', label:'Conexión ED4-ED1' },
  ],
  rooms:[
    room('ED4_AUD_1','Auditorio ED4-1','Auditorio 1 (1er nivel)','AUDITORIUM', 11, -38, 18, -26),
    room('ED4_A1','Aula 4-1A','Aula 4-1A','CLASSROOM', 11, -20, 18, -11),
    room('ED4_A2','Aula 4-1B','Aula 4-1B','CLASSROOM', 20, -20, 28, -11),
    room('ED4_A3','Aula 4-1C','Aula 4-1C','CLASSROOM', 30, -20, 40, -11),
    room('ED4_A4','Biblioteca ITLA','Biblioteca ITLA','OFFICE', 30, -38, 40, -28),
    room('ED4_A5','Aula 4-1E','Aula 4-1E','CLASSROOM', 30, -27, 40, -20),
    room('ED4_A6','Coordinaciones','Coordinaciones','OFFICE', 20, -38, 28, -30),
    room('ED4_STAIRS','Escalera Central','Escalera','STAIRS', 18.5, -25.5, 21.5, -20.5),
    room('ED4_HALL','Pasillo Central ED4','Pasillo Central','HALLWAY', 19, -30, 29, -20),
    room('ED4_BATH','Baños ED4','Baños','BATHROOM', 11, -25, 17, -21),
  ],
  shape:{ kind:'hourglass-s', accent:'yellow', number:'4', label:'Edificio 4' },
};
curvedShell({ id:'ED4', minX:10, minZ:-40, maxX:42, maxZ:-10, entrances: ED4.entrances });
addInteriorProps('ED4', ED4.rooms);
buildings.push(ED4);
addBuildingZones(ED4, 'Edificio 4');
addLabel('Edificio 4', 26, 7.2, -24, 'ED4', null);
addLabel('4', 26, 8.5, -24, 'ED4', null);
addLabel('Biblioteca ITLA', 35, 2.6, -33, 'ED4', 'ED4_A4');

// ---------- Complementary zones ----------
const residencia = { id:'RES', name:'Residencia Estudiantil', minX:46, minZ:-30, maxX:56, maxZ:-6,
  entrance:{ side:'west', centerZ:-18, width:3.0 }, entrances:[{side:'west', centerZ:-18, width:3.0, kind:'central'}],
  hallway:null, rooms:[ room('RES_R1','Residencia Estudiantil','Residencia Estudiantil','OFFICE',46.5,-29.5,55.5,-6.5) ],
  shape:{ kind:'residence-curved', accent:'orange', number:'', label:'Residencia Estudiantil' } };
curvedShell({ id:'RES', minX:46, minZ:-30, maxX:56, maxZ:-6, entrances: residencia.entrances, wallH:5, wallT:0.35 });
buildings.push(residencia);
addBuildingZones(residencia, 'Residencia Estudiantil');

const politecnico = { id:'POLI', name:'Politécnico ITLA', minX:46, minZ:38, maxX:58, maxZ:54,
  entrance:{ side:'west', centerZ:46, width:3.0 }, entrances:[{side:'west', centerZ:46, width:3.0, kind:'central'}],
  hallway:null, rooms:[ room('POLI_R1','Politécnico ITLA','Politécnico ITLA','OFFICE',46.5,38.5,57.5,53.5) ],
  shape:{ kind:'politecnico', accent:'red', number:'', label:'Politécnico ITLA' } };
// simple rectangular shell for small auxiliary buildings
for (const seg of [
  {minX:46,minZ:38,maxX:58,maxZ:38.35},{minX:46,minZ:53.65,maxX:58,maxZ:54},
  {minX:46,minZ:38,maxX:46.35,maxZ:42},{minX:46,minZ:50,maxX:46.35,maxZ:54}, // west wall with entrance gap 42-50? entrance centerZ 46 width 3 => gap 44.5-47.5
  {minX:57.65,minZ:38,maxX:58,maxZ:54},
]) addC(`POLI_W_${seg.minX}_${seg.minZ}`, seg.minX, seg.minZ, seg.maxX, seg.maxZ, 0, 5);
// fix west wall gap properly
// (above west wall was rough; overwrite by removing? can't. simpler: just use curvedShell-like manual segments)
buildings.pop(); // remove to rebuild cleanly
// remove poli colliders
for (let i=colliders.length-1;i>=0;i--) if (colliders[i].id.startsWith('POLI_W_')) colliders.splice(i,1);
const poliShellSegs = [
  {minX:46,minZ:38,maxX:58,maxZ:38.35},{minX:46,minZ:53.65,maxX:58,maxZ:54},
  {minX:46,minZ:38,maxX:46.35,maxZ:44.5},{minX:46,minZ:47.5,maxX:46.35,maxZ:54},
  {minX:57.65,minZ:38,maxX:58,maxZ:54},
];
addWallSegments('POLI', poliShellSegs, 5, 0.35);
buildings.push(politecnico);
addBuildingZones(politecnico, 'Politécnico ITLA');

// Cancha ITLA (open area, east of ED1) - fence already added as colliders, add as building for label/zone
const cancha = { id:'CANCHA', name:'Cancha ITLA', minX:46, minZ:10, maxX:58, maxZ:34,
  entrance:{ side:'west', centerZ:22, width:4.0 }, entrances:[{side:'west',centerZ:22,width:4.0,kind:'central'}],
  hallway:null, rooms:[] , shape:{kind:'court', accent:'green', number:'', label:'Cancha ITLA'} };
buildings.push(cancha);

// ---------- Audio zones ----------
addZone({ id:'AUDIO_ZONE_EXTERIOR', name:'Plazoleta', bounds: MAP, priority:10, kind:'EXTERIOR', roomName:'Plazoleta' });
addZone({ id:'AUDIO_ZONE_CANCHA', name:'Cancha ITLA', bounds:{ id:'AUDIO_ZONE_CANCHA', min:{x:46,y:0,z:10}, max:{x:58,y:8,z:34} }, priority:20, kind:'EXTERIOR', roomName:'Cancha ITLA' });
addZone({ id:'AUDIO_ZONE_ROTONDA', name:'Rotonda ITLA', bounds:{ id:'AUDIO_ZONE_ROTONDA', min:{x:-52,y:0,z:34}, max:{x:-22,y:8,z:58} }, priority:20, kind:'EXTERIOR', roomName:'Rotonda ITLA' });
addZone({ id:'AUDIO_ZONE_PLAZOLETA', name:'Plazoleta', bounds:{ id:'AUDIO_ZONE_PLAZOLETA', min:{x:-12,y:0,z:-6}, max:{x:10,y:8,z:8} }, priority:15, kind:'EXTERIOR', roomName:'Plazoleta' });

// Infirmary zone constant reference (ED2)
const ed2Inf = ED2.rooms.find(r=>r.kind==='INFIRMARY');
const zoneInfirmaryEd2 = { id: 'ZONE_INFIRMARY_ED2', min:{x: ed2Inf.minX, y:0, z:ed2Inf.minZ}, max:{x: ed2Inf.maxX, y:4, z:ed2Inf.maxZ} };

// ---------- Spawns (kept safe / outside wall colliders) ----------
const ground = ([x,z]) => ({ x, y: 0, z });
const spawnPlayerPoints = [
  [-35,54],[-33,54],[-31,54],[-37,52],[-29,52],[-41,54],[-27,54],[-35,56],[-39,56],[-31,56],[-25,52],[-43,52],
  [-45,54],[-42,50],[-28,48],[-28,44],[-24,50],[-40,36],[-35,36],[-30,36],
].map(ground);

const spawnLootPoints = [
  [-8,2],[0,3],[8,2],[0,-2],[-6,-2],[6,-2],
  [14,24],[24,24],[35,24],[14,32],[24,32],[35,11],
  [-20,24],[-30,24],[-40,24],[-20,34],[-30,34],[-40,14],
  [14,-24],[24,-24],[36,-25],[14,-13],[24,-32],[35,-13],
  [-20,-24],[-30,-24],[-40,-24],[-20,-14],[-30,-34],[-40,-14],
  [-4,20],[4,20],[-4,-20],[4,-20],[52,22],[52,-18],[52,46],
  [-52,12],[-52,-20],[-52,28],[-20,50],[-10,50],[0,50],[10,50],[20,50],
  [30,50],[34,-44],[0,-48],[-30,-48],[20,-48],[-10,-48],[50,-44],[-44,44],
  [6,44],[-6,44],[44,0],[44,30],[-44,-44],[0,30],[-24,0],[24,0],
  [-50,12],[-50,-12],[12,0],[-12,0],[36,0],[-36,0],
].map(ground);

const spawnBackpackPoints = [
  [-24,18],[18,26],[-44,-26],[20,-18],[0,4],[-8,44],[-48,40],[36,4],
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
