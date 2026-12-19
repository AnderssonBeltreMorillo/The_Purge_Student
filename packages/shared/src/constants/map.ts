/**
 * Definiciones compartidas del mapa/campus ITLA (Fase 5B - data-driven).
 *
 * Fuente de layout: ./campus-layout.json (generado desde relevamiento DuxMap/OSM).
 * Mantiene exports/interfaces estables para server y client.
 */
import layoutJson from "./campus-layout.json" with { type: "json" };

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Caja de colisión/volumen alineada a ejes (AABB), en metros. */
export interface AABB {
  readonly id: string;
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Asiento del bus del ITLA. */
export interface BusSeatDefinition {
  readonly id: string;
  /** Lado respecto al pasillo central mirando hacia el frente del bus. */
  readonly side: "LEFT" | "RIGHT";
  /** Fila (0 = frente del bus). */
  readonly row: number;
  /** Índice dentro del lado en la fila (0 = junto al pasillo, 1 = junto a la ventana). */
  readonly slot: number;
  /** Posición del asiento (centro, sobre el piso del bus). */
  readonly position: Vec3;
  /** Rotación yaw en radianes (mirando hacia el frente del bus). */
  readonly yaw: number;
}

export type AudioZoneId =
  | "AUDIO_ZONE_BUS"
  | "AUDIO_ZONE_EXTERIOR"
  | "AUDIO_ZONE_CLASSROOM"
  | "AUDIO_ZONE_OFFICE"
  | "AUDIO_ZONE_BATHROOM"
  | "AUDIO_ZONE_INFIRMARY"
  | "AUDIO_ZONE_HALLWAY"
  | (string & {});

export interface AudioZoneDefinition {
  readonly id: AudioZoneId;
  readonly name: string;
  readonly bounds: AABB;
  /** Prioridad: a mayor valor, gana cuando hay solapamiento. */
  readonly priority: number;
  readonly buildingId?: string;
  readonly buildingName?: string;
  readonly roomName?: string;
  readonly kind?: string;
}

export interface CampusBuildingRoom {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly kind: string;
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
}

export interface CampusBuildingDef {
  readonly id: string;
  readonly name: string;
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  readonly entrance: { readonly side: string; readonly centerX?: number; readonly centerZ?: number; readonly width: number } | null;
  readonly hallway: { readonly minX: number; readonly minZ: number; readonly maxX: number; readonly maxZ: number } | null;
  readonly rooms: readonly CampusBuildingRoom[];
}

export interface CampusLabelDef {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly buildingId: string;
  readonly roomId: string | null;
}

type LayoutShape = {
  mapBounds: AABB;
  spawnPlayerPoints: Vec3[];
  spawnBackpackPoints: Vec3[];
  spawnLootPoints: Vec3[];
  zoneInfirmaryEd2: AABB;
  campusColliders: AABB[];
  audioZones: AudioZoneDefinition[];
  buildings: CampusBuildingDef[];
  labels: CampusLabelDef[];
};

const layout = layoutJson as unknown as LayoutShape;

/* -------------------------------------------------------------------------- */
/* Bus del ITLA (LOBBY_BUS / BUS_TRANSIT)                                     */
/* -------------------------------------------------------------------------- */

export const BUS_ROWS = 5;
export const BUS_SEATS_PER_SIDE_PER_ROW = 2; // 2 izquierda + 2 derecha
export const BUS_AISLE_WIDTH = 1.0; // pasillo central libre
export const BUS_SEAT_PITCH_Z = 1.15; // separación entre filas
export const BUS_FIRST_ROW_Z = -2.2; // fila 0 (frente)
export const BUS_LEFT_INNER_X = -0.85; // asiento izquierdo junto al pasillo
export const BUS_RIGHT_INNER_X = 0.85; // asiento derecho junto al pasillo
export const BUS_WINDOW_OFFSET = 0.62; // separación hacia ventana (2 asientos contiguos por lado)
export const BUS_SEAT_Y = 0.55;
/** Mirando hacia el frente del bus (parabrisas, -Z). El avatar mira por su -Z local. */
export const BUS_FACING_YAW = 0;

/** Genera los 20 asientos (5 filas x 2 izq x 2 der) con pasillo central. */
function buildBusSeats(): readonly BusSeatDefinition[] {
  const seats: BusSeatDefinition[] = [];
  for (let row = 0; row < BUS_ROWS; row += 1) {
    const z = BUS_FIRST_ROW_Z + row * BUS_SEAT_PITCH_Z;
    for (let slot = 0; slot < BUS_SEATS_PER_SIDE_PER_ROW; slot += 1) {
      const offset = slot * BUS_WINDOW_OFFSET;
      const index = row * BUS_SEATS_PER_SIDE_PER_ROW + slot + 1; // 1..10 por lado
      seats.push({
        id: `SEAT_L_${String(index).padStart(2, "0")}`,
        side: "LEFT",
        row,
        slot,
        position: { x: BUS_LEFT_INNER_X - offset, y: BUS_SEAT_Y, z },
        yaw: BUS_FACING_YAW,
      });
      seats.push({
        id: `SEAT_R_${String(index).padStart(2, "0")}`,
        side: "RIGHT",
        row,
        slot,
        position: { x: BUS_RIGHT_INNER_X + offset, y: BUS_SEAT_Y, z },
        yaw: BUS_FACING_YAW,
      });
    }
  }
  return Object.freeze(seats);
}

/** Configuración completa de asientos del bus (20 asientos, 5 filas de 4). */
export const BUS_SEATS: readonly BusSeatDefinition[] = buildBusSeats();
export const BUS_SEAT_COUNT = BUS_SEATS.length;

/** Mapa por id para lookup O(1). */
export const BUS_SEATS_BY_ID: Readonly<Record<string, BusSeatDefinition>> = Object.freeze(
  Object.fromEntries(BUS_SEATS.map((s) => [s.id, s])),
);

/** Orden de asignación de asientos: por fila, luego lado L/R, luego slot interior->ventana. */
export const BUS_SEAT_ASSIGNMENT_ORDER: readonly string[] = Object.freeze(
  [...BUS_SEATS]
    .sort((a, b) => a.row - b.row || a.side.localeCompare(b.side) || a.slot - b.slot)
    .map((s) => s.id),
);

/** Límites interiores del bus (para referencia visual/colisión ligera). */
export const BUS_INTERIOR_BOUNDS: AABB = {
  id: "COLLIDER_BUS_INTERIOR",
  min: { x: -2.0, y: 0, z: -4.2 },
  max: { x: 2.0, y: 2.6, z: 4.2 },
};

/* -------------------------------------------------------------------------- */
/* Campus ITLA (data-driven)                                                  */
/* -------------------------------------------------------------------------- */

export const MAP_BOUNDS: AABB = layout.mapBounds;
export const SPAWN_PLAYER_POINTS: readonly Vec3[] = Object.freeze(layout.spawnPlayerPoints);
export const SPAWN_BACKPACK_POINTS: readonly Vec3[] = Object.freeze(layout.spawnBackpackPoints);
export const SPAWN_LOOT_POINTS: readonly Vec3[] = Object.freeze(layout.spawnLootPoints);
export const CAMPUS_COLLIDERS: readonly AABB[] = Object.freeze(layout.campusColliders);
export const ZONE_INFIRMARY_ED2: AABB = layout.zoneInfirmaryEd2;

/** Spawn determinístico por índice de jugador. */
export function getSpawnPoint(index: number): Vec3 {
  const safe = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return SPAWN_PLAYER_POINTS[safe % SPAWN_PLAYER_POINTS.length];
}

/** Distancia máxima para recoger un objeto del suelo. */
export const PICKUP_MAX_DISTANCE = 2.0;

/* -------------------------------------------------------------------------- */
/* Zonas de audio / ubicación                                                 */
/* -------------------------------------------------------------------------- */

export const CAMPUS_AUDIO_ZONES: readonly AudioZoneDefinition[] = Object.freeze(layout.audioZones);

/** Referencias semánticas; no mantener una segunda geometría de audio. */
function zoneOfKind(kind: string): AudioZoneDefinition {
  const zone = CAMPUS_AUDIO_ZONES.find((z) => z.kind === kind);
  if (!zone) throw new Error("Falta zona de audio: " + kind);
  return zone;
}
export const AUDIO_ZONE_EXTERIOR = zoneOfKind("EXTERIOR");
export const AUDIO_ZONE_HALLWAY = zoneOfKind("HALLWAY");
export const AUDIO_ZONE_CLASSROOM = zoneOfKind("CLASSROOM");
export const AUDIO_ZONE_OFFICE = zoneOfKind("OFFICE");
export const AUDIO_ZONE_BATHROOM = zoneOfKind("BATHROOM");
export const AUDIO_ZONE_INFIRMARY = zoneOfKind("INFIRMARY");

/** Punto interior del bus usado como referencia de zona de audio en lobby/transit. */
export const BUS_AUDIO_ZONE_ID: AudioZoneId = "AUDIO_ZONE_BUS";

/** Metadata de edificios/salas/etiquetas (para render/HUD). */
export const CAMPUS_BUILDINGS: readonly CampusBuildingDef[] = Object.freeze(layout.buildings);
export const CAMPUS_LABELS: readonly CampusLabelDef[] = Object.freeze(layout.labels);

export const CAMPUS_ROADS = [
  { name: "Av. Panamericana", x: -63, z: 0, width: 10, depth: 140 },
  { name: "ITLA Rd", x: 0, z: 63, width: 140, depth: 10 },
  { name: "C. Cibernético ITLA Rd", x: 0, z: -63, width: 140, depth: 10 },
  { name: "Acceso oeste", x: -46, z: 45, width: 24, depth: 8 },
  { name: "Acceso sur", x: -35, z: 55, width: 8, depth: 20 },
] as const;

const islands = CAMPUS_COLLIDERS.filter((box) => box.id.startsWith("COL_ROTONDA_"));

export function getCampusLocationLabel(x: number, y: number, z: number): string {
  const zone = getAudioZoneForPosition(x, y, z);
  if (zone.buildingName) {
    const room = zone.roomName;
    return room && room !== zone.buildingName ? zone.buildingName + " / " + room : zone.buildingName;
  }
  const court = CAMPUS_BUILDINGS.find((b) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);
  if (court) return court.name;
  for (const box of islands) {
    if (pointInsideAABB(x, 0, z, box, 5)) return "Rotonda " + box.id.slice("COL_ROTONDA_".length);
  }
  const road = CAMPUS_ROADS.find((r) => Math.abs(x-r.x) <= r.width/2 && Math.abs(z-r.z) <= r.depth/2);
  if (road) return road.name;
  if (zone.id !== AUDIO_ZONE_EXTERIOR.id) return zone.name;
  if (x < -47) return "Paseo oeste";
  if (x > 35) return "Paseo este";
  return z < -8 ? "Jardines norte" : z > 14 ? "Jardines sur" : "Paseo central";
}

/** Fracción libre del segmento antes del primer sólido. Una fracción de 1 indica vía libre. */
export function campusSegmentFraction(from: Vec3, to: Vec3, padding = 0): number {
  let nearest = 1;
  boxes: for (const box of CAMPUS_COLLIDERS) {
    let enter = 0, exit = nearest;
    for (const axis of ["x", "y", "z"] as const) {
      const delta = to[axis] - from[axis];
      const low = box.min[axis] - padding - from[axis];
      const high = box.max[axis] + padding - from[axis];
      if (delta === 0) {
        if (low > 0 || high < 0) continue boxes;
        continue;
      }
      enter = Math.max(enter, (delta > 0 ? low : high) / delta);
      exit = Math.min(exit, (delta > 0 ? high : low) / delta);
      if (exit < enter) continue boxes;
    }
    nearest = enter;
  }
  return nearest;
}

/* -------------------------------------------------------------------------- */
/* Helpers geométricos (puros, usados por server y cliente)                   */
/* -------------------------------------------------------------------------- */

/** True si el punto (x,z) está dentro del AABB en planta (ignora Y salvo rango). */
export function pointInsideAABB(
  x: number,
  y: number,
  z: number,
  box: AABB,
  padding = 0,
): boolean {
  return (
    x >= box.min.x - padding &&
    x <= box.max.x + padding &&
    y >= box.min.y - padding &&
    y <= box.max.y + padding &&
    z >= box.min.z - padding &&
    z <= box.max.z + padding
  );
}

/** True si un círculo en planta (x,z,radio) intersecta el AABB (en XZ). */
export function circleIntersectsAABB(x: number, z: number, radius: number, box: AABB): boolean {
  const closestX = Math.max(box.min.x, Math.min(x, box.max.x));
  const closestZ = Math.max(box.min.z, Math.min(z, box.max.z));
  const dx = x - closestX;
  const dz = z - closestZ;
  return dx * dx + dz * dz < radius * radius;
}

/** Resuelve colisión de un círculo (jugador) contra AABB sólidos, devolviendo posición corregida. */
export function resolveCircleAABBCollision(
  x: number,
  z: number,
  radius: number,
  colliders: readonly AABB[],
): { x: number; z: number; collided: boolean } {
  let rx = x;
  let rz = z;
  let collided = false;

  // Varias iteraciones para esquinas/contactos múltiples.
  for (let iter = 0; iter < 4; iter += 1) {
    let moved = false;
    for (const b of colliders) {
      const closestX = Math.max(b.min.x, Math.min(rx, b.max.x));
      const closestZ = Math.max(b.min.z, Math.min(rz, b.max.z));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        collided = true;
        moved = true;
        if (distSq === 0) {
          // Dentro exacto del AABB: empujar por la cara más cercana.
          const left = rx - b.min.x;
          const right = b.max.x - rx;
          const top = rz - b.min.z;
          const bottom = b.max.z - rz;
          const minPen = Math.min(left, right, top, bottom);
          if (minPen === left) rx = b.min.x - radius;
          else if (minPen === right) rx = b.max.x + radius;
          else if (minPen === top) rz = b.min.z - radius;
          else rz = b.max.z + radius;
        } else {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        }
      }
    }
    if (!moved) break;
  }

  return { x: rx, z: rz, collided };
}

/** Devuelve la zona de audio del campus para una posición (x,y,z). */
export function getAudioZoneForPosition(x: number, y: number, z: number): AudioZoneDefinition {
  let best: AudioZoneDefinition = AUDIO_ZONE_EXTERIOR;
  for (const zone of CAMPUS_AUDIO_ZONES) {
    if (pointInsideAABB(x, y, z, zone.bounds) && zone.priority >= best.priority) {
      best = zone;
    }
  }
  return best;
}

/** True si la posición está dentro de la enfermería del Edificio 2. */
export function isInsideInfirmary(x: number, y: number, z: number): boolean {
  return pointInsideAABB(x, y, z, ZONE_INFIRMARY_ED2);
}

/**
 * Contorno curvo compartido (esquinas redondeadas) usado 1:1 entre la geometría 3D
 * de los edificios (`CampusBuilding.tsx`) y los colliders físicos (`campus-layout.json`).
 */
export function getBuildingOutlinePoints(
  w: number,
  d: number,
  cornerRadius = 3.2,
  arcSteps = 6,
): Array<{ readonly x: number; readonly z: number }> {
  const R = Math.min(cornerRadius, w / 4, d / 4);
  const hw = w / 2;
  const hd = d / 2;
  const pts: Array<{ readonly x: number; readonly z: number }> = [];
  const corners = [
    { cx: hw - R, cz: -hd + R, a0: -Math.PI / 2, a1: 0 },        // NE
    { cx: hw - R, cz: hd - R, a0: 0, a1: Math.PI / 2 },          // SE
    { cx: -hw + R, cz: hd - R, a0: Math.PI / 2, a1: Math.PI },   // SW
    { cx: -hw + R, cz: -hd + R, a0: Math.PI, a1: 1.5 * Math.PI }, // NW
  ];
  for (const corner of corners) {
    for (let i = 0; i <= arcSteps; i += 1) {
      const t = corner.a0 + ((corner.a1 - corner.a0) * i) / arcSteps;
      pts.push({ x: corner.cx + Math.cos(t) * R, z: corner.cz + Math.sin(t) * R });
    }
  }
  return pts;
}

/** Clave estable XZ para comparar/rotar puntos de spawn entre partidas. */
export function spawnPointKey(p: Pick<Vec3, "x" | "z">): string {
  return `${p.x.toFixed(2)},${p.z.toFixed(2)}`;
}

/** Baraja una copia usando Fisher-Yates con el PRNG proporcionado. */
export function shuffleFisherYates<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Ordena puntos de spawn priorizando los NO usados en la partida anterior (`previousKeys`).
 * Si todos fueron usados, devuelve una permutación barajada distinta.
 */
export function prioritizeRotatedSpawns(
  pool: readonly Vec3[],
  previousKeys?: ReadonlySet<string>,
  rng: () => number = Math.random,
): Vec3[] {
  if (!previousKeys || previousKeys.size === 0) return shuffleFisherYates(pool, rng);
  const fresh: Vec3[] = [];
  const used: Vec3[] = [];
  for (const p of pool) {
    if (previousKeys.has(spawnPointKey(p))) used.push(p);
    else fresh.push(p);
  }
  return [...shuffleFisherYates(fresh, rng), ...shuffleFisherYates(used, rng)];
}

/** True si el punto (x,z) cae dentro de alguno de los 4 edificios principales (ED1–ED4). */
export function isInsideMainBuilding(p: Pick<Vec3, "x" | "z">): boolean {
  return CAMPUS_BUILDINGS.some(
    (b) => b.id.startsWith("ED") && p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ,
  );
}

/** Clamp de un valor. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
