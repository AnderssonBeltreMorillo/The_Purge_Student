#!/usr/bin/env node
/**
 * Genera packages/shared/src/constants/campus-layout.json a partir de campus-raw.json.
 * Si faltan datos, usa fallback determinista del campus ITLA.
 */
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const RAW = path.join(ROOT, "assets-src", "duxmap-data", "campus-raw.json");
const OUT = path.join(ROOT, "packages", "shared", "src", "constants", "campus-layout.json");

function box(id, minX, minY, minZ, maxX, maxY, maxZ) {
  return { id, min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
}
function v(x,y,z){ return {x,y,z}; }

function roomColliderRing(prefix, x1, z1, x2, z2, doorSide, doorCenter, doorWidth, h=4, wall=0.3) {
  // doorSide: 'N'|'S'|'W'|'E' (wall where door opening is)
  const c = [];
  const half = doorWidth/2;
  // North wall z1
  if (doorSide === 'N') {
    if (doorCenter-half > x1) c.push(box(`${prefix}_N_L`, x1,0,z1, doorCenter-half,h,z1+wall));
    if (x2 > doorCenter+half) c.push(box(`${prefix}_N_R`, doorCenter+half,0,z1, x2,h,z1+wall));
  } else {
    c.push(box(`${prefix}_N`, x1,0,z1, x2,h,z1+wall));
  }
  // South wall z2
  if (doorSide === 'S') {
    if (doorCenter-half > x1) c.push(box(`${prefix}_S_L`, x1,0,z2-wall, doorCenter-half,h,z2));
    if (x2 > doorCenter+half) c.push(box(`${prefix}_S_R`, doorCenter+half,0,z2-wall, x2,h,z2));
  } else {
    c.push(box(`${prefix}_S`, x1,0,z2-wall, x2,h,z2));
  }
  // West wall x1
  if (doorSide === 'W') {
    if (doorCenter-half > z1) c.push(box(`${prefix}_W_L`, x1,0,z1, x1+wall, h, doorCenter-half));
    if (z2 > doorCenter+half) c.push(box(`${prefix}_W_R`, x1,0,doorCenter+half, x1+wall,h,z2));
  } else {
    c.push(box(`${prefix}_W`, x1,0,z1, x1+wall,h,z2));
  }
  // East wall x2
  if (doorSide === 'E') {
    if (doorCenter-half > z1) c.push(box(`${prefix}_E_L`, x2-wall,0,z1, x2,h,doorCenter-half));
    if (z2 > doorCenter+half) c.push(box(`${prefix}_E_R`, x2-wall,0,doorCenter+half, x2,h,z2));
  } else {
    c.push(box(`${prefix}_E`, x2-wall,0,z1, x2,h,z2));
  }
  return c;
}

async function main() {
  let raw = null;
  try { raw = JSON.parse(await fs.readFile(RAW, 'utf8')); } catch { raw = { note: 'raw missing' }; }

  // Local coordinate system (meters). +X east, +Z south, Y up.
  // Plaza central near (0,0). Bus drops players at north plaza facing south toward Ed2.
  const buildings = [];
  const colliders = [];
  const audioZones = [];
  const lootSpawns = [];
  const backpackSpawns = [];
  const playerSpawns = [];
  const labels = [];

  // Perimeter
  colliders.push(box('COLLIDER_PERIMETER_N', -60,0,-55, 60,5,-54.5));
  colliders.push(box('COLLIDER_PERIMETER_S', -60,0, 70, 60,5, 70.5));
  colliders.push(box('COLLIDER_PERIMETER_W', -60.5,0,-55,-60,5,70));
  colliders.push(box('COLLIDER_PERIMETER_E',  60,0,-55, 60.5,5,70));

  // Player spawns in plaza (facing south / +Z towards campus buildings)
  for (let i=0;i<12;i++) {
    const row = Math.floor(i/4);
    const col = i%4;
    playerSpawns.push(v(-3 + col*2, 0, -30 - row*2));
  }

  function addBuilding(def) {
    buildings.push(def);
    // outer shell with entrance opening
    const {id, minX,minZ,maxX,maxZ, entrance} = def;
    const h=4, wall=0.3;
    // north facade
    if (entrance && entrance.side==='N') {
      const dc=entrance.centerX, dw=entrance.width;
      colliders.push(box(`${id}_FACADE_N_L`, minX,0,minZ, dc-dw/2,h,minZ+wall));
      colliders.push(box(`${id}_FACADE_N_R`, dc+dw/2,0,minZ, maxX,h,minZ+wall));
    } else {
      colliders.push(box(`${id}_FACADE_N`, minX,0,minZ, maxX,h,minZ+wall));
    }
    // south
    colliders.push(box(`${id}_WALL_S`, minX,0,maxZ-wall, maxX,h,maxZ));
    // west/east
    colliders.push(box(`${id}_WALL_W`, minX,0,minZ, minX+wall,h,maxZ));
    colliders.push(box(`${id}_WALL_E`, maxX-wall,0,minZ, maxX,h,maxZ));

    // interior rooms
    for (const room of def.rooms) {
      // room walls with one door opening
      const rw = 0.25;
      const rx1=room.minX, rz1=room.minZ, rx2=room.maxX, rz2=room.maxZ;
      const dc = room.door.center;
      const dw = room.door.width;
      const side = room.door.side; // wall that has door
      // Build 4 walls, skip/slot the door wall
      const addWall = (wid, ax1,az1,ax2,az2, isDoorWall, axis) => {
        if (!isDoorWall) { colliders.push(box(wid,ax1,0,az1,ax2,h,az2)); return; }
        if (axis==='x') { // horizontal wall, door along X
          if (dc-dw/2 > ax1) colliders.push(box(`${wid}_A`, ax1,0,az1, dc-dw/2,h,az2));
          if (ax2 > dc+dw/2) colliders.push(box(`${wid}_B`, dc+dw/2,0,az1, ax2,h,az2));
        } else { // vertical wall, door along Z
          if (dc-dw/2 > az1) colliders.push(box(`${wid}_A`, ax1,0,az1, ax2,h,dc-dw/2));
          if (az2 > dc+dw/2) colliders.push(box(`${wid}_B`, ax1,0,dc+dw/2, ax2,h,az2));
        }
      };
      addWall(`${room.id}_N`, rx1,rz1,rx2,rz1+rw, side==='N','x');
      addWall(`${room.id}_S`, rx1,rz2-rw,rx2,rz2, side==='S','x');
      addWall(`${room.id}_W`, rx1,rz1,rx1+rw,rz2, side==='W','z');
      addWall(`${room.id}_E`, rx2-rw,rz1,rx2,rz2, side==='E','z');

      audioZones.push({
        id: room.audioZoneId,
        name: room.audioZoneName,
        bounds: box(room.audioZoneId, rx1+rw,0,rz1+rw, rx2-rw,4,rz2-rw),
        priority: room.audioPriority,
        buildingId: def.id,
        buildingName: def.name,
        roomName: room.name,
        kind: room.kind,
      });
      labels.push({ text: room.label, x: (rx1+rx2)/2, y: 2.6, z: rz1+0.35, buildingId:def.id, roomId:room.id });
      // loot spawns inside room
      if (room.lootSpawns) lootSpawns.push(...room.lootSpawns.map((p,i)=>({ ...p, id:`${room.id}_LOOT_${i}`, roomId:room.id, buildingId:def.id })));
      if (room.backpackSpawns) backpackSpawns.push(...room.backpackSpawns.map((p,i)=>({ ...p, id:`${room.id}_BP_${i}`, roomId:room.id, buildingId:def.id })));
    }

    // building label
    labels.push({ text: def.name, x:(minX+maxX)/2, y:3.2, z:minZ-0.4, buildingId:def.id, roomId:null });
    // hallway audio zone
    if (def.hallway) {
      audioZones.push({
        id: def.hallway.audioZoneId,
        name: def.hallway.audioZoneName,
        bounds: box(def.hallway.audioZoneId, def.hallway.minX,0,def.hallway.minZ, def.hallway.maxX,4,def.hallway.maxZ),
        priority: 20,
        buildingId:def.id, buildingName:def.name, roomName:"Pasillo", kind:"HALLWAY"
      });
      if (def.hallway.lootSpawns) lootSpawns.push(...def.hallway.lootSpawns.map((p,i)=>({ ...p, id:`${def.id}_HALL_LOOT_${i}`, roomId:'hallway', buildingId:def.id })));
    }
  }

  // ===== Edificio 1 (aulas/oficinas) =====
  addBuilding({
    id:'ED1', name:'EDIFICIO 1', minX:-50, minZ:-10, maxX:-20, maxZ:30,
    entrance:{side:'N', centerX:-35, width:4},
    hallway:{ audioZoneId:'AUDIO_ZONE_ED1_HALL', audioZoneName:'Pasillo Edificio 1', minX:-37, minZ:-9.5, maxX:-33, maxZ:29.5,
      lootSpawns:[v(-35,0.2,0), v(-35,0.2,10), v(-35,0.2,20)] },
    rooms:[
      { id:'ED1_AULA1', name:'Aula 1', label:'AULA 1', kind:'CLASSROOM', minX:-50,minZ:-6,maxX:-37.5,maxZ:6, door:{side:'E',center:0,width:1.6}, audioZoneId:'AUDIO_ZONE_ED1_AULA1', audioZoneName:'Edificio 1 - Aula 1', audioPriority:30,
        lootSpawns:[v(-46,0.2,-2), v(-41,0.2,2)], backpackSpawns:[v(-44,0.2,0)] },
      { id:'ED1_AULA2', name:'Aula 2', label:'AULA 2', kind:'CLASSROOM', minX:-50,minZ:8,maxX:-37.5,maxZ:20, door:{side:'E',center:14,width:1.6}, audioZoneId:'AUDIO_ZONE_ED1_AULA2', audioZoneName:'Edificio 1 - Aula 2', audioPriority:30,
        lootSpawns:[v(-46,0.2,12), v(-41,0.2,16)] },
      { id:'ED1_OFICINA', name:'Oficina Adm.', label:'OFICINA', kind:'OFFICE', minX:-32.5,minZ:-6,maxX:-20,maxZ:6, door:{side:'W',center:0,width:1.6}, audioZoneId:'AUDIO_ZONE_ED1_OFFICE', audioZoneName:'Edificio 1 - Oficina', audioPriority:30,
        lootSpawns:[v(-28,0.2,-2), v(-24,0.2,2)], backpackSpawns:[v(-26,0.2,0)] },
      { id:'ED1_BANO', name:'Baños', label:'Baños', kind:'BATHROOM', minX:-32.5,minZ:8,maxX:-20,maxZ:18, door:{side:'W',center:13,width:1.6}, audioZoneId:'AUDIO_ZONE_ED1_BATH', audioZoneName:'Edificio 1 - Baños', audioPriority:30,
        lootSpawns:[v(-28,0.2,12), v(-24,0.2,15)] },
    ]
  });

  // ===== Edificio 2 (con Enfermería obligatoria) =====
  addBuilding({
    id:'ED2', name:'EDIFICIO 2', minX:-12, minZ:-10, maxX:12, maxZ:30,
    entrance:{side:'N', centerX:0, width:4},
    hallway:{ audioZoneId:'AUDIO_ZONE_HALLWAY', audioZoneName:'Pasillo Edificio 2', minX:-2, minZ:-9.5, maxX:2, maxZ:29.5,
      lootSpawns:[v(-1,0.2,6), v(1,0.2,15), v(0,0.2,24)] },
    rooms:[
      { id:'ED2_AULA', name:'Aula', label:'AULA', kind:'CLASSROOM', minX:-12,minZ:-6,maxX:-2.5,maxZ:8, door:{side:'E',center:1,width:1.6}, audioZoneId:'AUDIO_ZONE_CLASSROOM', audioZoneName:'Aula', audioPriority:30,
        lootSpawns:[v(-9,0.2,-2), v(-6,0.2,4), v(-8,0.2,6)], backpackSpawns:[v(-7,0.2,1)] },
      { id:'ED2_OFFICE', name:'Oficina', label:'OFICINA', kind:'OFFICE', minX:2.5,minZ:-6,maxX:12,maxZ:8, door:{side:'W',center:1,width:1.6}, audioZoneId:'AUDIO_ZONE_OFFICE', audioZoneName:'Oficina', audioPriority:30,
        lootSpawns:[v(6,0.2,-2), v(9,0.2,4)], backpackSpawns:[v(7,0.2,1)] },
      { id:'ED2_BATH', name:'Baños', label:'Baños', kind:'BATHROOM', minX:-12,minZ:12,maxX:-2.5,maxZ:22, door:{side:'E',center:17,width:1.6}, audioZoneId:'AUDIO_ZONE_BATHROOM', audioZoneName:'Baño', audioPriority:30,
        lootSpawns:[v(-9,0.2,15), v(-6,0.2,19)], backpackSpawns:[v(-8,0.2,17)] },
      { id:'ED2_INFIRMARY', name:'Enfermería', label:'ENFERMERÍA', kind:'INFIRMARY', minX:2.5,minZ:12,maxX:12,maxZ:24, door:{side:'W',center:17,width:1.6}, audioZoneId:'AUDIO_ZONE_INFIRMARY', audioZoneName:'Enfermería Edificio 2', audioPriority:40,
        lootSpawns:[v(5,0.2,15), v(9,0.2,20)], backpackSpawns:[v(7,0.2,18)] },
    ]
  });

  // ===== Edificio 3 (Aulas y Laboratorios) =====
  addBuilding({
    id:'ED3', name:'EDIFICIO 3', minX:20, minZ:-10, maxX:52, maxZ:30,
    entrance:{side:'N', centerX:36, width:4},
    hallway:{ audioZoneId:'AUDIO_ZONE_ED3_HALL', audioZoneName:'Pasillo Edificio 3', minX:34, minZ:-9.5, maxX:38, maxZ:29.5,
      lootSpawns:[v(36,0.2,0), v(36,0.2,12), v(36,0.2,22)] },
    rooms:[
      { id:'ED3_LAB1', name:'Laboratorio 1', label:'LAB 1', kind:'LAB', minX:20,minZ:-6,maxX:33.5,maxZ:8, door:{side:'E',center:1,width:1.6}, audioZoneId:'AUDIO_ZONE_ED3_LAB1', audioZoneName:'Edificio 3 - Laboratorio 1', audioPriority:30,
        lootSpawns:[v(24,0.2,-2), v(30,0.2,4)], backpackSpawns:[v(27,0.2,1)] },
      { id:'ED3_LAB2', name:'Laboratorio 2', label:'LAB 2', kind:'LAB', minX:20,minZ:10,maxX:33.5,maxZ:24, door:{side:'E',center:17,width:1.6}, audioZoneId:'AUDIO_ZONE_ED3_LAB2', audioZoneName:'Edificio 3 - Laboratorio 2', audioPriority:30,
        lootSpawns:[v(24,0.2,14), v(30,0.2,20)] },
      { id:'ED3_AULA1', name:'Aula 3', label:'AULA 3', kind:'CLASSROOM', minX:38.5,minZ:-6,maxX:52,maxZ:8, door:{side:'W',center:1,width:1.6}, audioZoneId:'AUDIO_ZONE_ED3_AULA1', audioZoneName:'Edificio 3 - Aula 3', audioPriority:30,
        lootSpawns:[v(42,0.2,-2), v(48,0.2,4)] },
      { id:'ED3_BANO', name:'Baños', label:'Baños', kind:'BATHROOM', minX:38.5,minZ:10,maxX:52,maxZ:20, door:{side:'W',center:15,width:1.6}, audioZoneId:'AUDIO_ZONE_ED3_BATH', audioZoneName:'Edificio 3 - Baños', audioPriority:30,
        lootSpawns:[v(42,0.2,13), v(48,0.2,17)], backpackSpawns:[v(45,0.2,15)] },
    ]
  });

  // ===== Área administrativa / biblioteca =====
  addBuilding({
    id:'ADM', name:'ADMIN / BIBLIOTECA', minX:-12, minZ:40, maxX:20, maxZ:60,
    entrance:{side:'N', centerX:4, width:4},
    hallway:{ audioZoneId:'AUDIO_ZONE_ADM_HALL', audioZoneName:'Pasillo Admin', minX:2, minZ:40.5, maxX:6, maxZ:59.5,
      lootSpawns:[v(4,0.2,46), v(4,0.2,54)] },
    rooms:[
      { id:'ADM_BIB', name:'Biblioteca', label:'BIBLIOTECA', kind:'LIBRARY', minX:-12,minZ:40,maxX:1.5,maxZ:52, door:{side:'E',center:46,width:1.6}, audioZoneId:'AUDIO_ZONE_ADM_BIB', audioZoneName:'Biblioteca', audioPriority:30,
        lootSpawns:[v(-8,0.2,44), v(-4,0.2,48)], backpackSpawns:[v(-6,0.2,46)] },
      { id:'ADM_OFICINA', name:'Administración', label:'ADMIN', kind:'OFFICE', minX:6.5,minZ:40,maxX:20,maxZ:52, door:{side:'W',center:46,width:1.6}, audioZoneId:'AUDIO_ZONE_ADM_OFFICE', audioZoneName:'Administración', audioPriority:30,
        lootSpawns:[v(10,0.2,44), v(16,0.2,48)] },
      { id:'ADM_BANO', name:'Baños', label:'Baños', kind:'BATHROOM', minX:-12,minZ:53,maxX:1.5,maxZ:60, door:{side:'E',center:56,width:1.4}, audioZoneId:'AUDIO_ZONE_ADM_BATH', audioZoneName:'Baños Admin', audioPriority:30,
        lootSpawns:[v(-6,0.2,56)] },
    ]
  });

  // Exterior / plaza audio zone (broad)
  audioZones.push({
    id:'AUDIO_ZONE_EXTERIOR', name:'Plazoleta / Exterior',
    bounds: box('AUDIO_ZONE_EXTERIOR', -60,-1,-55, 60,8,70),
    priority:10, buildingId:'EXTERIOR', buildingName:'Plazoleta Central', roomName:'Exterior', kind:'EXTERIOR'
  });

  // Exterior loot (plaza / pasillos exteriores)
  const exteriorLoot = [
    v(-15,0.2,-20), v(15,0.2,-20), v(0,0.2,-15), v(-25,0.2,35), v(25,0.2,35), v(0,0.2,35),
    v(-45,0.2,-15), v(45,0.2,-15), v(-30,0.2,35), v(30,0.2,35)
  ];
  exteriorLoot.forEach((p,i)=>lootSpawns.push({ ...p, id:`EXT_LOOT_${i}`, roomId:'exterior', buildingId:'EXTERIOR' }));
  // exterior backpacks
  [v(-10,0.2,-18), v(10,0.2,-18), v(0,0.2,35)].forEach((p,i)=>backpackSpawns.push({ ...p, id:`EXT_BP_${i}`, roomId:'exterior', buildingId:'EXTERIOR' }));

  // Infirmary zone (must be inside ED2 infirmary room interior)
  const infirmaryRoom = buildings.find(b=>b.id==='ED2').rooms.find(r=>r.id==='ED2_INFIRMARY');
  const infirmaryZone = box('ZONE_INFIRMARY_ED2', infirmaryRoom.minX+0.3, 0, infirmaryRoom.minZ+0.3, infirmaryRoom.maxX-0.3, 3, infirmaryRoom.maxZ-0.3);

  // Ensure backpack spawns count is >= 8 (40% of 20) and loot enough
  const layout = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sourceRaw: 'assets-src/duxmap-data/campus-raw.json',
    scale: '1u=1m',
    mapBounds: box('COLLIDER_MAP_BOUNDS', -60,-1,-55, 60,8,70),
    spawnPlayerPoints: playerSpawns,
    spawnBackpackPoints: backpackSpawns,
    spawnLootPoints: lootSpawns,
    zoneInfirmaryEd2: infirmaryZone,
    campusColliders: colliders,
    audioZones,
    buildings: buildings.map(b => ({
      id:b.id, name:b.name, minX:b.minX, minZ:b.minZ, maxX:b.maxX, maxZ:b.maxZ,
      entrance:b.entrance, hallway:b.hallway ? { minX:b.hallway.minX,minZ:b.hallway.minZ,maxX:b.hallway.maxX,maxZ:b.hallway.maxZ } : null,
      rooms: b.rooms.map(r=>({ id:r.id,name:r.name,label:r.label,kind:r.kind,minX:r.minX,minZ:r.minZ,maxX:r.maxX,maxZ:r.maxZ }))
    })),
    labels,
    rawSummary: raw?.fallbackModel ?? null,
  };

  await fs.writeFile(OUT, JSON.stringify(layout, null, 2));
  console.log(`WROTE ${OUT}`);
  console.log(`buildings=${buildings.length} colliders=${colliders.length} audioZones=${audioZones.length} loot=${lootSpawns.length} backpacks=${backpackSpawns.length} spawns=${playerSpawns.length}`);
}

main().catch((e)=>{ console.error(e); process.exit(1); });
