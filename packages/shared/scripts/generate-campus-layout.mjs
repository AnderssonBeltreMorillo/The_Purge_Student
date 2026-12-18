import fs from 'node:fs';

const MAP = { id: 'MAP_BOUNDS', min: { x: -70, y: 0, z: -70 }, max: { x: 70, y: 30, z: 70 } };

const colliders = [];
const audioZones = [];
const labels = [];
const buildings = [];

const addC = (id, minX, minZ, maxX, maxZ, minY=0, maxY=6) => colliders.push({ id, min: { x:minX, y:minY, z:minZ }, max: { x:maxX, y:maxY, z:maxZ } });
const addZone = (z) => audioZones.push(z);
const addLabel = (text, x, y, z, buildingId='', roomId=null) => labels.push({ text, x, y, z, buildingId, roomId });

function room(id, name, label, kind, minX, minZ, maxX, maxZ) { return { id, name, label, kind, minX, minZ, maxX, maxZ }; }

// ---------- Perimeter / roads (visual colliders for fences/walls at edges) ----------
// West Av. Panamericana (outside walkable campus) - fence line at x=-58
addC('COL_PERIM_WEST', -70, -70, -58, 70, 0, 4);
 // North C. Cibernético fence
addC('COL_PERIM_NORTH_W', -58, -70, 20, -58, 0, 4);
addC('COL_PERIM_NORTH_E', 32, -70, 70, -58, 0, 4); // gap for NE roundabout access visual
// South ITLA Rd fence (leave gaps near roundabouts/entry)
addC('COL_PERIM_SOUTH_W', -58, 58, -48, 70, 0, 4);
addC('COL_PERIM_SOUTH_MID', -22, 58, 32, 70, 0, 4);
addC('COL_PERIM_SOUTH_E', 48, 58, 70, 70, 0, 4);
// East fence
addC('COL_PERIM_EAST', 58, -58, 70, 58, 0, 4);

// Roundabout center islands (solid colliders) - circular approximated by square + corners (AABB ok)
addC('COL_ROTONDA_ITLA', -40, 40, -30, 50, 0, 1.2);
addC('COL_ROTONDA_SE', 38, 42, 46, 50, 0, 1.2);
addC('COL_ROTONDA_NE', 38, -50, 46, -42, 0, 1.2);

// Bus stop marker collider (small bench/stop) near Rotonda ITLA (not blocking arrival)
addC('COL_BUS_STOP', -46, 46, -44, 52, 0, 1.2);

// ---------- Buildings ----------
// Helper to make a rectangular building shell with an entrance gap on a side
function addBuildingShell({id, name, minX, minZ, maxX, maxZ, entrance, wallH=5, wallT=0.35}) {
  // walls: north (minZ), south (maxZ), west (minX), east (maxX)
  // We'll create 4 walls but leave a gap for entrance.
  const makeWallWithGap = (side) => {
    if (side === 'north') {
      const z0=minZ, z1=minZ+wallT;
      if (entrance?.side === 'north') {
        const g0 = entrance.centerX - entrance.width/2;
        const g1 = entrance.centerX + entrance.width/2;
        if (g0 > minX) addC(`${id}_W_N_L`, minX, z0, g0, z1, 0, wallH);
        if (g1 < maxX) addC(`${id}_W_N_R`, g1, z0, maxX, z1, 0, wallH);
      } else {
        addC(`${id}_W_N`, minX, z0, maxX, z1, 0, wallH);
      }
    } else if (side === 'south') {
      const z0=maxZ-wallT, z1=maxZ;
      if (entrance?.side === 'south') {
        const g0 = entrance.centerX - entrance.width/2;
        const g1 = entrance.centerX + entrance.width/2;
        if (g0 > minX) addC(`${id}_W_S_L`, minX, z0, g0, z1, 0, wallH);
        if (g1 < maxX) addC(`${id}_W_S_R`, g1, z0, maxX, z1, 0, wallH);
      } else {
        addC(`${id}_W_S`, minX, z0, maxX, z1, 0, wallH);
      }
    } else if (side === 'west') {
      const x0=minX, x1=minX+wallT;
      if (entrance?.side === 'west') {
        const g0 = entrance.centerZ - entrance.width/2;
        const g1 = entrance.centerZ + entrance.width/2;
        if (g0 > minZ) addC(`${id}_W_W_T`, x0, minZ, x1, g0, 0, wallH);
        if (g1 < maxZ) addC(`${id}_W_W_B`, x0, g1, x1, maxZ, 0, wallH);
      } else {
        addC(`${id}_W_W`, x0, minZ, x1, maxZ, 0, wallH);
      }
    } else if (side === 'east') {
      const x0=maxX-wallT, x1=maxX;
      if (entrance?.side === 'east') {
        const g0 = entrance.centerZ - entrance.width/2;
        const g1 = entrance.centerZ + entrance.width/2;
        if (g0 > minZ) addC(`${id}_W_E_T`, x0, minZ, x1, g0, 0, wallH);
        if (g1 < maxZ) addC(`${id}_W_E_B`, x0, g1, x1, maxZ, 0, wallH);
      } else {
        addC(`${id}_W_E`, x0, minZ, x1, maxZ, 0, wallH);
      }
    }
  };
  makeWallWithGap('north'); makeWallWithGap('south'); makeWallWithGap('west'); makeWallWithGap('east');
}

function addInteriorRoomColliders(buildingId, rooms, hallway) {
  // interior partition walls: we model rooms as solid blocks for walls? No - we want walkable interiors.
  // Instead: add light furniture colliders inside rooms and NO blocking door colliders.
  // We add a couple of desk/table colliders per room (non-obstructive, small).
  for (const r of rooms) {
    const cx = (r.minX + r.maxX) / 2;
    const cz = (r.minZ + r.maxZ) / 2;
    // small desk
    addC(`${r.id}_DESK`, cx - 1.2, cz - 0.4, cx + 1.2, cz + 0.4, 0, 0.9);
    // chair
    addC(`${r.id}_CHAIR`, cx - 0.3, cz + 0.8, cx + 0.3, cz + 1.3, 0, 0.6);
  }
  return;
}

// ED1 (south-center/east) - main entrance, Cajero Banreservas, central hall, walkable classrooms
const ed1 = { id:'ED1', name:'Edificio 1', minX:10, minZ:10, maxX:34, maxZ:34,
  entrance:{ side:'south', centerX:22, width:3.2 },
  hallway:{ minX:18, minZ:12, maxX:26, maxZ:32 },
  rooms:[
    room('ED1_R1','Aula 1-1','Aula 1-1','CLASSROOM', 10.5, 12, 17.5, 20),
    room('ED1_R2','Aula 1-2','Aula 1-2','CLASSROOM', 26.5, 12, 33.5, 20),
    room('ED1_R3','Aula 1-3','Aula 1-3','CLASSROOM', 10.5, 22, 17.5, 32),
    room('ED1_R4','Cajero Banreservas','Cajero Banreservas','OFFICE', 26.5, 22, 33.5, 27),
    room('ED1_R6','Baños','Baños','BATHROOM', 26.5, 28, 33.5, 33),
    room('ED1_R5','Pasillo Central','Pasillo Central','HALLWAY', 18, 12, 26, 32),
  ]};
addBuildingShell(ed1);
addInteriorRoomColliders('ED1', ed1.rooms.filter(r=>r.kind!=='HALLWAY'), ed1.hallway);
buildings.push(ed1);
addLabel('Edificio 1', 22, 6.5, 22, 'ED1', null);
addLabel('Cajero Banreservas', 30, 2.4, 24.5, 'ED1', 'ED1_R4');
addLabel('Entrada Principal', 22, 2.4, 34.6, 'ED1', null);

// ED2 (south-west) - Redes, aulas, Enfermería señalizada
const ed2 = { id:'ED2', name:'Edificio 2', minX:-44, minZ:10, maxX:-16, maxZ:34,
  entrance:{ side:'east', centerZ:22, width:3.0 },
  hallway:{ minX:-42, minZ:18, maxX:-18, maxZ:26 },
  rooms:[
    room('ED2_R1','Aula Redes 2-1','Aula Redes 2-1','CLASSROOM', -42, 10.5, -32, 17.5),
    room('ED2_R2','Aula Redes 2-2','Aula Redes 2-2','CLASSROOM', -30, 10.5, -18.5, 17.5),
    room('ED2_R3','Aula Redes 2-3','Aula Redes 2-3','CLASSROOM', -42, 26.5, -32, 33.5),
    room('ED2_R4','Enfermería','Enfermería','INFIRMARY', -30, 26.5, -18.5, 33.5),
    room('ED2_R5','Pasillo Redes','Pasillo Redes','HALLWAY', -42, 18, -18, 26),
  ]};
addBuildingShell(ed2);
addInteriorRoomColliders('ED2', ed2.rooms.filter(r=>r.kind!=='HALLWAY'), ed2.hallway);
buildings.push(ed2);
addLabel('Edificio 2 - Redes', -30, 6.5, 22, 'ED2', null);
addLabel('Enfermería', -24.5, 2.6, 30, 'ED2', 'ED2_R4');

// ED3 (north-west) - Mecatrónica, talleres/laboratorios
const ed3 = { id:'ED3', name:'Edificio 3', minX:-46, minZ:-34, maxX:-18, maxZ:-10,
  entrance:{ side:'south', centerX:-32, width:3.0 },
  hallway:{ minX:-44, minZ:-28, maxX:-20, maxZ:-20 },
  rooms:[
    room('ED3_R1','Lab Mecatrónica 3-1','Lab Mecatrónica 3-1','CLASSROOM', -44, -33.5, -34, -28.5),
    room('ED3_R2','Taller Mecatrónica 3-2','Taller Mecatrónica 3-2','CLASSROOM', -32, -33.5, -20.5, -28.5),
    room('ED3_R3','Lab Mecatrónica 3-3','Lab Mecatrónica 3-3','CLASSROOM', -44, -19.5, -34, -10.5),
    room('ED3_R4','Aula Mecatrónica 3-4','Aula Mecatrónica 3-4','CLASSROOM', -32, -19.5, -20.5, -10.5),
    room('ED3_R5','Pasillo Mecatrónica','Pasillo Mecatrónica','HALLWAY', -44, -28, -20, -20),
  ]};
addBuildingShell(ed3);
addInteriorRoomColliders('ED3', ed3.rooms.filter(r=>r.kind!=='HALLWAY'), ed3.hallway);
buildings.push(ed3);
addLabel('Edificio 3 - Mecatrónica', -32, 6.5, -22, 'ED3', null);

// ED4 (north-center) - Biblioteca ITLA, salas de estudio
const ed4 = { id:'ED4', name:'Edificio 4', minX:2, minZ:-36, maxX:30, maxZ:-12,
  entrance:{ side:'south', centerX:16, width:3.2 },
  hallway:{ minX:10, minZ:-30, maxX:22, maxZ:-18 },
  rooms:[
    room('ED4_R1','Sala Estudio 4-1','Sala Estudio 4-1','CLASSROOM', 2.5, -35.5, 9.5, -30.5),
    room('ED4_R2','Biblioteca ITLA','Biblioteca ITLA','OFFICE', 22.5, -35.5, 29.5, -24.5),
    room('ED4_R3','Sala Estudio 4-2','Sala Estudio 4-2','CLASSROOM', 2.5, -17.5, 9.5, -12.5),
    room('ED4_R4','Sala Lectura','Sala Lectura','CLASSROOM', 22.5, -23.5, 29.5, -12.5),
    room('ED4_R5','Pasillo Biblioteca','Pasillo Biblioteca','HALLWAY', 10, -30, 22, -18),
  ]};
addBuildingShell(ed4);
addInteriorRoomColliders('ED4', ed4.rooms.filter(r=>r.kind!=='HALLWAY'), ed4.hallway);
buildings.push(ed4);
addLabel('Edificio 4 - Biblioteca', 16, 6.5, -24, 'ED4', null);
addLabel('Biblioteca ITLA', 26, 2.6, -30, 'ED4', 'ED4_R2');

// Complementary zones (simple buildings/structures)
const residencia = { id:'RES', name:'Residencia Académica', minX:44, minZ:-10, maxX:56, maxZ:14,
  entrance:{ side:'west', centerZ:2, width:2.8 }, hallway:null,
  rooms:[ room('RES_R1','Residencia Académica','Residencia Académica','OFFICE',44.5,-9.5,55.5,13.5) ] };
addBuildingShell(residencia);
buildings.push(residencia);
addLabel('Residencia Académica', 50, 5.5, 2, 'RES', null);

const politecnico = { id:'POLI', name:'Politécnico ITLA', minX:40, minZ:20, maxX:56, maxZ:36,
  entrance:{ side:'west', centerZ:28, width:2.8 }, hallway:null,
  rooms:[ room('POLI_R1','Politécnico ITLA','Politécnico ITLA','OFFICE',40.5,20.5,55.5,35.5) ] };
addBuildingShell(politecnico);
buildings.push(politecnico);
addLabel('Politécnico ITLA', 48, 5.5, 28, 'POLI', null);

// Cancha ITLA (south-center) - fenced court, open gate
const cancha = { id:'CANCHA', name:'Cancha ITLA', minX:-10, minZ:36, maxX:10, maxZ:52,
  entrance:{ side:'north', centerX:0, width:3.0 }, hallway:null, rooms:[] };
addBuildingShell({ ...cancha, wallH:2.5, wallT:0.25 });
buildings.push(cancha);
addLabel('Cancha ITLA', 0, 3.2, 44, 'CANCHA', null);

// Cancha de Fútbol ITLA (far south)
const futbol = { id:'FUT', name:'Cancha de Fútbol ITLA', minX:-18, minZ:60, maxX:18, maxZ:68,
  entrance:{ side:'north', centerX:0, width:4.0 }, hallway:null, rooms:[] };
// Place inside bounds? maxZ 68 is inside 70 but close to south fence gap; adjust bounds south to 72? easier move north a bit
// We'll adjust to fit.
futbol.minZ = 50; futbol.maxZ = 57; // fits better
addBuildingShell({ ...futbol, wallH:1.2, wallT:0.25 });
buildings.push(futbol);
addLabel('Cancha de Fútbol ITLA', 0, 2.5, 53.5, 'FUT', null);

// ---------- Audio zones (priority-based) ----------
addZone({ id:'AUDIO_ZONE_EXTERIOR', name:'Plazoleta', bounds: MAP, priority:10, kind:'EXTERIOR', roomName:'Plazoleta' });
// Exterior named areas
addZone({ id:'AUDIO_ZONE_ROTONDA', name:'Rotonda ITLA', bounds:{ id:'AUDIO_ZONE_ROTONDA', min:{x:-52,y:0,z:34}, max:{x:-22,y:8,z:58} }, priority:20, kind:'EXTERIOR', roomName:'Rotonda ITLA' });
addZone({ id:'AUDIO_ZONE_CANCHA', name:'Cancha ITLA', bounds:{ id:'AUDIO_ZONE_CANCHA', min:{x:-12,y:0,z:34}, max:{x:12,y:8,z:58} }, priority:20, kind:'EXTERIOR', roomName:'Cancha ITLA' });
addZone({ id:'AUDIO_ZONE_PLAZOLETA', name:'Plazoleta', bounds:{ id:'AUDIO_ZONE_PLAZOLETA', min:{x:-12,y:0,z:-8}, max:{x:12,y:8,z:14} }, priority:15, kind:'EXTERIOR', roomName:'Plazoleta' });

// Building/room zones
function addBuildingZones(b, buildingDisplayName) {
  for (const r of b.rooms) {
    const isInfirmary = r.kind === 'INFIRMARY';
    const zoneId = isInfirmary ? 'AUDIO_ZONE_INFIRMARY' : r.kind === 'BATHROOM' ? 'AUDIO_ZONE_BATHROOM' : `AUDIO_ZONE_${r.id}`;
    addZone({
      id: zoneId,
      name: r.label,
      bounds: { id: zoneId, min:{x:r.minX,y:0,z:r.minZ}, max:{x:r.maxX,y:6,z:r.maxZ} },
      priority: isInfirmary ? 50 : 40,
      buildingId: b.id,
      buildingName: buildingDisplayName,
      roomName: r.label,
      kind: r.kind,
    });
  }
  // fallback zone for whole building
  addZone({
    id: `AUDIO_ZONE_${b.id}_BUILDING`,
    name: buildingDisplayName,
    bounds: { id:`AUDIO_ZONE_${b.id}_BUILDING`, min:{x:b.minX,y:0,z:b.minZ}, max:{x:b.maxX,y:6,z:b.maxZ} },
    priority: 30,
    buildingId: b.id,
    buildingName: buildingDisplayName,
    roomName: buildingDisplayName,
    kind: 'HALLWAY',
  });
}
addBuildingZones(ed1, 'Edificio 1');
addBuildingZones(ed2, 'Edificio 2 - Redes');
addBuildingZones(ed3, 'Edificio 3 - Mecatrónica');
addBuildingZones(ed4, 'Edificio 4 - Biblioteca');
addBuildingZones(residencia, 'Residencia Académica');
addBuildingZones(politecnico, 'Politécnico ITLA');

// Infirmary zone constant reference
const zoneInfirmaryEd2 = { id: 'ZONE_INFIRMARY_ED2', min:{x: ed2.rooms.find(r=>r.kind==='INFIRMARY').minX, y:0, z:ed2.rooms.find(r=>r.kind==='INFIRMARY').minZ}, max:{x: ed2.rooms.find(r=>r.kind==='INFIRMARY').maxX, y:4, z:ed2.rooms.find(r=>r.kind==='INFIRMARY').maxZ} };

// ---------- Spawns ----------
const ground = ([x,z]) => ({ x, y: 0, z });
const spawnPlayerPoints = [
  [-35,54],[-33,54],[-31,54],[-37,52],[-29,52],[-41,54],[-27,54],[-35,56],[-39,56],[-31,56],[-25,52],[-43,52],
  [-45,54],[-42,50],[-28,48],[-28,44],[-24,50],[-40,36],[-35,36],[-30,36],
].map(ground);
const spawnLootPoints = [
  [15.5,16],[31.5,16],[15.5,28],[22,24],[28,24],[-39.5,14],
  [-22.5,14],[-39.5,30],[-24,22],[-41.5,-31],[-24.5,-31],[-41.5,-15],
  [-24.5,-15],[7.5,-33],[26,-28],[7.5,-15],[26,-15],[0,2],
  [-6,-2],[6,6],[-2,42],[2,48],[48,2],[48,28],
  [-52,0],[20,-6],[-10,-6],[-32,0],[16,0],[0,-40],
  [35,-40],[-50,40],[-26,54],[-43,38],[-28,36],[-27,30],
  [-20,20],[-36,22],[-32,16],[20,15],[24,28],[30,29],
  [30,18],[16,24],[5,10],[-6,22],[-12,30],[20,38],
  [36,12],[38,32],[52,22],[49,-5],[36,-26],[14,-20],
  [20,-25],[12,-28],[-10,-30],[-30,-25],[-22,-21],[-34,-12],
  [-52,-20],[-52,26],[28,48],[48,-38],
].map(ground);
const spawnBackpackPoints = [
  [-24,18],[18,26],[-42,-24],[16,-17],[2,5],[12,40],[-48,36],[40,0],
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
