/**
 * Definiciones compartidas del mapa/campus ITLA (Fase 5A — modelos GLB reales).
 *
 * Fuente de layout: ./campus-layout.json y ./campus-interactables.json
 * (generados directamente desde la geometría real del campus ITLA en Blender,
 * centrados en (0, 0, 0) con origin_x = 30.661, origin_y = 100.565, Y-up).
 */
import layoutJson from "./campus-layout.json" with { type: "json" };
import interactablesJson from "./campus-interactables.json" with { type: "json" };
import {
  SEAT_ANFI_BLEACHER_HEIGHT_M,
  SEAT_AUDITORIO4_HEIGHT_M,
  SEAT_CANCHA_BLEACHER_HEIGHT_M,
  SEAT_CUSHION_HEIGHT_M,
  SEAT_INTERACT_MAX_DISTANCE_M,
  SEAT_MAX_FLOOR_DIFF_M,
  WALKABLE_MAX_STEP_UP_M,
} from "./balance.js";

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

/** Caja de colisión orientada alrededor del eje Y (OBB), usada en muros y muebles. */
export interface OrientedBox {
  readonly id: string;
  readonly building: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly rotationY: number;
}

export type FurnitureCollider = OrientedBox;

/** Punto interactuable para sentarse (sillas, butacas, bancos, gradas). */
export interface SeatPoint {
  readonly id: string;
  readonly zone: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facingYaw: number;
}

export interface CampusInteractables {
  readonly sourceBlend: string;
  readonly coordinateSystem: string;
  readonly furnitureCount: number;
  readonly seatCount: number;
  readonly furnitureColliders: readonly FurnitureCollider[];
  readonly seatPoints: readonly SeatPoint[];
}

/** Superficie caminable elevada o inclinada (pisos 2/3, escaleras, anfiteatro, gradas). */
export interface WalkableSurface {
  readonly id: string;
  readonly kind: "slab" | "ramp";
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly rotationY: number;
  readonly yStart: number;
  readonly yEnd: number;
}

/** Recorrido real del autobús ITLA en coordenadas Three.js Y-up. */
export interface BusRouteDefinition {
  readonly entry: readonly Vec3[];
  readonly stop: Vec3 & { readonly yaw: number };
  readonly exit: readonly Vec3[];
  readonly driverExit: Vec3;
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
  wallColliders?: OrientedBox[];
  walkableSurfaces?: WalkableSurface[];
  busRoute?: BusRouteDefinition;
  audioZones: AudioZoneDefinition[];
  buildings: CampusBuildingDef[];
  labels: CampusLabelDef[];
};

const layout = layoutJson as unknown as LayoutShape;
const interactables = interactablesJson as unknown as CampusInteractables;

/* -------------------------------------------------------------------------- */
/* Bus del ITLA (`itla_bus.glb`, LOBBY_BUS / BUS_TRANSIT)                     */
/* -------------------------------------------------------------------------- */

export const BUS_ROWS = 5;
export const BUS_SEATS_PER_SIDE_PER_ROW = 2; // 2 izquierda + 2 derecha
export const BUS_AISLE_WIDTH = 0.64; // pasillo central real de itla_bus.glb
export const BUS_SEAT_PITCH_Z = 1.06; // separación exacta entre filas de itla_bus.glb
export const BUS_FIRST_ROW_Z = -2.09; // fila 0 (alineada con los asientos moldeados)
export const BUS_LEFT_INNER_X = -0.52; // asiento izquierdo junto al pasillo
export const BUS_RIGHT_INNER_X = 0.52; // asiento derecho junto al pasillo
export const BUS_WINDOW_OFFSET = 0.46; // separación hacia ventana (x = ±0.98)
export const BUS_SEAT_Y = 1.15; // altura de cojín sobre piso interior (y = 0.77 m)
/** Mirando hacia el frente del bus (parabrisas, -Z). El avatar mira por su -Z local. */
export const BUS_FACING_YAW = 0;

/** Genera los 20 asientos (5 filas x 2 izq x 2 der) alineados a `itla_bus.glb`. */
function buildBusSeats(): readonly BusSeatDefinition[] {
  const seats: BusSeatDefinition[] = [];
  for (let row = 0; row < BUS_ROWS; row += 1) {
    const z = Number((BUS_FIRST_ROW_Z + row * BUS_SEAT_PITCH_Z).toFixed(3));
    for (let slot = 0; slot < BUS_SEATS_PER_SIDE_PER_ROW; slot += 1) {
      const offset = slot * BUS_WINDOW_OFFSET;
      const index = row * BUS_SEATS_PER_SIDE_PER_ROW + slot + 1; // 1..10 por lado
      seats.push({
        id: `SEAT_L_${String(index).padStart(2, "0")}`,
        side: "LEFT",
        row,
        slot,
        position: { x: Number((BUS_LEFT_INNER_X - offset).toFixed(3)), y: BUS_SEAT_Y, z },
        yaw: BUS_FACING_YAW,
      });
      seats.push({
        id: `SEAT_R_${String(index).padStart(2, "0")}`,
        side: "RIGHT",
        row,
        slot,
        position: { x: Number((BUS_RIGHT_INNER_X + offset).toFixed(3)), y: BUS_SEAT_Y, z },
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
const busSeatsLookup = Object.create(null) as Record<string, BusSeatDefinition>;
for (const seat of BUS_SEATS) {
  busSeatsLookup[seat.id] = seat;
}
export const BUS_SEATS_BY_ID: Readonly<Record<string, BusSeatDefinition>> = Object.freeze(busSeatsLookup);

/** Orden de asignación de asientos: por fila, luego lado L/R, luego slot interior->ventana. */
export const BUS_SEAT_ASSIGNMENT_ORDER: readonly string[] = Object.freeze(
  [...BUS_SEATS]
    .sort((a, b) => a.row - b.row || a.side.localeCompare(b.side) || a.slot - b.slot)
    .map((s) => s.id),
);

/** Límites interiores del autobús `itla_bus.glb`. */
export const BUS_INTERIOR_BOUNDS: AABB = {
  id: "COLLIDER_BUS_INTERIOR",
  min: { x: -1.25, y: 0.77, z: -5.4 },
  max: { x: 1.25, y: 2.75, z: 5.4 },
};

/* -------------------------------------------------------------------------- */
/* Campus ITLA (data-driven desde los 4 GLB + campus-interactables.json)      */
/* -------------------------------------------------------------------------- */

export const CAMPUS_ORIGIN_BLENDER = Object.freeze({ x: 30.661, y: 100.565 });

export const MAP_BOUNDS: AABB = layout.mapBounds;
export const SPAWN_PLAYER_POINTS: readonly Vec3[] = Object.freeze(layout.spawnPlayerPoints);
export const SPAWN_BACKPACK_POINTS: readonly Vec3[] = Object.freeze(layout.spawnBackpackPoints);
export const SPAWN_LOOT_POINTS: readonly Vec3[] = Object.freeze(layout.spawnLootPoints);
export const CAMPUS_COLLIDERS: readonly AABB[] = Object.freeze(layout.campusColliders);
export const WALL_COLLIDERS: readonly OrientedBox[] = Object.freeze(layout.wallColliders ?? []);
export const CAMPUS_INTERACTABLES: CampusInteractables = Object.freeze(interactables);
export const FURNITURE_COLLIDERS: readonly FurnitureCollider[] = Object.freeze(interactables.furnitureColliders);
export const SEAT_POINTS: readonly SeatPoint[] = Object.freeze(interactables.seatPoints);
const seatPointsLookup = Object.create(null) as Record<string, SeatPoint>;
for (const seat of SEAT_POINTS) {
  seatPointsLookup[seat.id] = seat;
}
export const SEAT_POINTS_BY_ID: Readonly<Record<string, SeatPoint>> = Object.freeze(seatPointsLookup);

/** Calcula la altura de asiento respecto al escalón o piso inferior según la zona. */
export function getSeatHeightOffsetM(seat: Pick<SeatPoint, "y"> & { readonly zone?: string }): number {
  if (seat.zone === "E4_Auditorio_4") return SEAT_AUDITORIO4_HEIGHT_M;
  if (seat.zone === "Anfiteatro_Gradas") return SEAT_ANFI_BLEACHER_HEIGHT_M;
  if (seat.zone === "Cancha_ITLA_Gradas") return SEAT_CANCHA_BLEACHER_HEIGHT_M;
  return SEAT_CUSHION_HEIGHT_M;
}

/** Calcula la altura de suelo base (raíz del avatar) para un punto de asiento del campus. */
export function getSeatFloorY(seat: Pick<SeatPoint, "y"> & { readonly zone?: string }): number {
  return Number((seat.y - getSeatHeightOffsetM(seat)).toFixed(3));
}

/** Verifica línea de visión libre de muros entre el jugador y el asiento (altura de torso). */
export function hasSeatLineOfSight(
  x: number,
  seatFloorY: number,
  z: number,
  seat: Pick<SeatPoint, "x" | "z">,
): boolean {
  const rayY = seatFloorY + 1.15;
  return campusWallSegmentFraction({ x, y: rayY, z }, { x: seat.x, y: rayY, z: seat.z }) === 1;
}

/**
 * Busca el punto de asiento libre más cercano al jugador en su mismo piso dentro de `maxDistance`.
 */
export function findNearestSeatPoint(
  x: number,
  y: number,
  z: number,
  occupiedSeatIds?: ReadonlySet<string>,
  maxDistance: number = SEAT_INTERACT_MAX_DISTANCE_M,
): { readonly seat: SeatPoint; readonly distance: number } | null {
  const maxSq = maxDistance * maxDistance;
  let bestSeat: SeatPoint | null = null;
  let bestSq = maxSq;
  for (let i = 0; i < SEAT_POINTS.length; i += 1) {
    const seat = SEAT_POINTS[i];
    if (occupiedSeatIds?.has(seat.id)) continue;
    const seatFloorY = getSeatFloorY(seat);
    if (Math.abs(y - seatFloorY) > SEAT_MAX_FLOOR_DIFF_M) continue;
    const dx = seat.x - x;
    const dz = seat.z - z;
    const dSq = dx * dx + dz * dz;
    if (dSq <= bestSq && hasSeatLineOfSight(x, seatFloorY, z, seat)) {
      bestSq = dSq;
      bestSeat = seat;
    }
  }
  return bestSeat ? { seat: bestSeat, distance: Math.sqrt(bestSq) } : null;
}
export const ALL_ORIENTED_COLLIDERS: readonly OrientedBox[] = Object.freeze([
  ...WALL_COLLIDERS,
  ...FURNITURE_COLLIDERS,
]);
export const WALKABLE_SURFACES: readonly WalkableSurface[] = Object.freeze(layout.walkableSurfaces ?? []);
export const ZONE_INFIRMARY_ED2: AABB = layout.zoneInfirmaryEd2;

const DEFAULT_BUS_ROUTE: BusRouteDefinition = {
  entry: [
    { x: -153.979, y: 0.03, z: 118.531 },
    { x: -70.673, y: 0.03, z: 148.878 },
    { x: -49.5, y: 0.03, z: 129.8 },
  ],
  stop: { x: -49.5, y: 0.03, z: 129.8, yaw: 1.25 },
  exit: [
    { x: -49.5, y: 0.03, z: 129.8 },
    { x: -67.009, y: 0.03, z: 137.0 },
    { x: -149.427, y: 0.03, z: 104.683 },
  ],
  driverExit: { x: -50.45, y: 0.0, z: 127.93 },
};

export const BUS_ROUTE: BusRouteDefinition = Object.freeze(layout.busRoute ?? DEFAULT_BUS_ROUTE);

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
  { name: "Calle ITLA", x: -108, z: 120, width: 88, depth: 36 },
  { name: "Calle ITLA (Entrada)", x: -112, z: 134, width: 88, depth: 34 },
  { name: "Calle ITLA (Cancha)", x: -10, z: 156, width: 64, depth: 24 },
  { name: "Calle PCSD", x: 5, z: -65, width: 180, depth: 62 },
] as const;

const islands = CAMPUS_COLLIDERS.filter((box) => box.id.startsWith("COL_ROTONDA_"));
const ROUNDABOUT_LABELS: Record<string, string> = {
  COL_ROTONDA_1: "Primera Rotonda ITLA",
  COL_ROTONDA_2: "Segunda Rotonda ITLA",
  COL_ROTONDA_PCSD: "Rotonda PCSD",
};

export function getCampusLocationLabel(x: number, y: number, z: number): string {
  const zone = getAudioZoneForPosition(x, y, z);
  if (zone.buildingName) {
    const room = zone.roomName;
    return room && room !== zone.buildingName ? `${zone.buildingName} / ${room}` : zone.buildingName;
  }
  const building = CAMPUS_BUILDINGS.find((b) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);
  if (building) return building.name;
  for (const box of islands) {
    if (pointInsideAABB(x, 0, z, box, 8)) return ROUNDABOUT_LABELS[box.id] ?? `Rotonda ${box.id.slice("COL_ROTONDA_".length)}`;
  }
  if (x >= -68 && x <= -31 && z >= 113 && z <= 143) return "Parada de Bus ITLA";
  if (x >= -9 && x <= 7 && z >= -37 && z <= -22) return "Anfiteatro ITLA";
  if (x >= -40 && x <= -12 && z >= 16 && z <= 48) return "Plazoleta Central";
  const road = CAMPUS_ROADS.find((r) => Math.abs(x - r.x) <= r.width / 2 && Math.abs(z - r.z) <= r.depth / 2);
  if (road) return road.name;
  if (zone.id !== AUDIO_ZONE_EXTERIOR.id) return zone.name;
  if (x >= -44 && x <= -18 && z >= 52 && z <= 114) return "Corredor E1 - E2";
  if (x >= -26 && x <= 4 && z >= -26 && z <= 18) return "Jardín E3 - E4";
  return z < 20 ? "Campus Norte" : "Campus Sur";
}

/* -------------------------------------------------------------------------- */
/* Motor rápido de colisiones OBB + AABB + superficies caminables             */
/* -------------------------------------------------------------------------- */

interface PreparedOBB {
  readonly box: OrientedBox;
  readonly isFurniture: boolean;
  readonly cos: number;
  readonly sin: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly minY: number;
  readonly maxY: number;
  readonly boundR: number;
}

const FURNITURE_ID_SET = new Set(FURNITURE_COLLIDERS.map((box) => box.id));

function prepareOBB(box: OrientedBox): PreparedOBB {
  const halfW = box.width * 0.5;
  const halfD = box.depth * 0.5;
  const halfH = box.height * 0.5;
  return {
    box,
    isFurniture: FURNITURE_ID_SET.has(box.id),
    cos: Math.cos(box.rotationY),
    sin: Math.sin(box.rotationY),
    halfW,
    halfD,
    minY: box.y - halfH,
    maxY: box.y + halfH,
    boundR: Math.hypot(halfW, halfD),
  };
}

const PREPARED_ORIENTED: readonly PreparedOBB[] = ALL_ORIENTED_COLLIDERS.map(prepareOBB);

interface PreparedFloorSlab {
  readonly surfaceId: string;
  readonly slabTopY: number;
  readonly obb: PreparedOBB;
}

const PREPARED_FLOOR_SLABS: readonly PreparedFloorSlab[] = WALKABLE_SURFACES
  .filter((s) => s.kind === "slab" && (s.id.includes("_F2_SLAB_") || s.id.includes("_F3_SLAB_")))
  .map((s) => ({
    surfaceId: s.id,
    slabTopY: s.yStart,
    obb: prepareOBB({
      id: `SLAB_${s.id}`,
      building: s.id.split("_")[0],
      x: s.x,
      y: s.yStart - 0.28,
      z: s.z,
      width: s.width,
      depth: s.depth,
      height: 0.24,
      rotationY: s.rotationY,
    }),
  }));

// Índice espacial 2D (celdas de 10 m) para que la resolución de ~1,300 OBBs tome < 0.01 ms por tick.
const OBB_GRID_CELL = 10;
const OBB_GRID_MIN_X = Math.floor(MAP_BOUNDS.min.x / OBB_GRID_CELL) - 2;
const OBB_GRID_MIN_Z = Math.floor(MAP_BOUNDS.min.z / OBB_GRID_CELL) - 2;
const OBB_GRID_COLS = Math.ceil((MAP_BOUNDS.max.x - MAP_BOUNDS.min.x) / OBB_GRID_CELL) + 5;
const OBB_GRID_ROWS = Math.ceil((MAP_BOUNDS.max.z - MAP_BOUNDS.min.z) / OBB_GRID_CELL) + 5;
const OBB_SPATIAL_GRID: PreparedOBB[][] = Array.from({ length: OBB_GRID_COLS * OBB_GRID_ROWS }, () => []);

for (const item of PREPARED_ORIENTED) {
  const c0 = Math.max(0, Math.floor((item.box.x - item.boundR - 1) / OBB_GRID_CELL) - OBB_GRID_MIN_X);
  const c1 = Math.min(OBB_GRID_COLS - 1, Math.floor((item.box.x + item.boundR + 1) / OBB_GRID_CELL) - OBB_GRID_MIN_X);
  const r0 = Math.max(0, Math.floor((item.box.z - item.boundR - 1) / OBB_GRID_CELL) - OBB_GRID_MIN_Z);
  const r1 = Math.min(OBB_GRID_ROWS - 1, Math.floor((item.box.z + item.boundR + 1) / OBB_GRID_CELL) - OBB_GRID_MIN_Z);
  for (let r = r0; r <= r1; r += 1) {
    const rowBase = r * OBB_GRID_COLS;
    for (let c = c0; c <= c1; c += 1) {
      OBB_SPATIAL_GRID[rowBase + c].push(item);
    }
  }
}

function getNearbyPreparedOBBs(x: number, z: number): readonly PreparedOBB[] {
  const c = Math.floor(x / OBB_GRID_CELL) - OBB_GRID_MIN_X;
  const r = Math.floor(z / OBB_GRID_CELL) - OBB_GRID_MIN_Z;
  if (c < 0 || c >= OBB_GRID_COLS || r < 0 || r >= OBB_GRID_ROWS) return [];
  return OBB_SPATIAL_GRID[r * OBB_GRID_COLS + c];
}

interface PreparedWalkable {
  readonly surface: WalkableSurface;
  readonly cos: number;
  readonly sin: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly boundR: number;
}

const PREPARED_WALKABLE: readonly PreparedWalkable[] = WALKABLE_SURFACES.map((surface) => {
  const halfW = surface.width * 0.5;
  const halfD = surface.depth * 0.5;
  return {
    surface,
    cos: Math.cos(surface.rotationY),
    sin: Math.sin(surface.rotationY),
    halfW,
    halfD,
    boundR: Math.hypot(halfW, halfD),
  };
});

/** True si un círculo en planta (x, z, radius) intersecta una caja orientada OBB. */
export function circleIntersectsOBB(x: number, z: number, radius: number, obb: OrientedBox): boolean {
  const dx = x - obb.x;
  const dz = z - obb.z;
  const cos = Math.cos(obb.rotationY);
  const sin = Math.sin(obb.rotationY);
  // Mundo -> local (inversa de rotateY(theta): lx = dx*cos - dz*sin, lz = dx*sin + dz*cos)
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const hw = obb.width * 0.5;
  const hd = obb.depth * 0.5;
  const cx = Math.max(-hw, Math.min(lx, hw));
  const cz = Math.max(-hd, Math.min(lz, hd));
  const ex = lx - cx;
  const ez = lz - cz;
  return ex * ex + ez * ez < radius * radius;
}

/** True si el punto (x, y, z) cae dentro de un OBB (con padding opcional). */
export function pointInsideOBB(
  x: number,
  y: number,
  z: number,
  obb: OrientedBox,
  padding = 0,
): boolean {
  const halfH = obb.height * 0.5;
  if (y < obb.y - halfH - padding || y > obb.y + halfH + padding) return false;
  const dx = x - obb.x;
  const dz = z - obb.z;
  const cos = Math.cos(obb.rotationY);
  const sin = Math.sin(obb.rotationY);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) <= obb.width * 0.5 + padding && Math.abs(lz) <= obb.depth * 0.5 + padding;
}

/** Fracción libre de un segmento 3D contra un OBB con padding (1 = sin impacto). */
export function segmentOBBFraction(from: Vec3, to: Vec3, obb: OrientedBox, padding = 0): number {
  const halfH = obb.height * 0.5;
  const minY = obb.y - halfH - padding;
  const maxY = obb.y + halfH + padding;
  const dy = to.y - from.y;
  let enter = 0;
  let exit = 1;
  if (dy === 0) {
    if (from.y < minY || from.y > maxY) return 1;
  } else {
    const t1 = (minY - from.y) / dy;
    const t2 = (maxY - from.y) / dy;
    enter = Math.max(enter, Math.min(t1, t2));
    exit = Math.min(exit, Math.max(t1, t2));
    if (exit < enter) return 1;
  }

  const cos = Math.cos(obb.rotationY);
  const sin = Math.sin(obb.rotationY);
  const fdx = from.x - obb.x;
  const fdz = from.z - obb.z;
  const tdx = to.x - obb.x;
  const tdz = to.z - obb.z;
  const flx = fdx * cos - fdz * sin;
  const flz = fdx * sin + fdz * cos;
  const tlx = tdx * cos - tdz * sin;
  const tlz = tdx * sin + tdz * cos;

  const hw = obb.width * 0.5 + padding;
  const hd = obb.depth * 0.5 + padding;

  const dlx = tlx - flx;
  if (dlx === 0) {
    if (flx < -hw || flx > hw) return 1;
  } else {
    const t1 = (-hw - flx) / dlx;
    const t2 = (hw - flx) / dlx;
    enter = Math.max(enter, Math.min(t1, t2));
    exit = Math.min(exit, Math.max(t1, t2));
    if (exit < enter) return 1;
  }

  const dlz = tlz - flz;
  if (dlz === 0) {
    if (flz < -hd || flz > hd) return 1;
  } else {
    const t1 = (-hd - flz) / dlz;
    const t2 = (hd - flz) / dlz;
    enter = Math.max(enter, Math.min(t1, t2));
    exit = Math.min(exit, Math.max(t1, t2));
    if (exit < enter) return 1;
  }

  return enter;
}

function computeCampusSegmentFraction(
  from: Vec3,
  to: Vec3,
  padding: number,
  includeFurniture: boolean,
): number {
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

  // Broadphase en XZ + Y sobre los OBBs (muros y opcionalmente muebles).
  const segMinX = Math.min(from.x, to.x) - padding;
  const segMaxX = Math.max(from.x, to.x) + padding;
  const segMinZ = Math.min(from.z, to.z) - padding;
  const segMaxZ = Math.max(from.z, to.z) + padding;
  const segMinY = Math.min(from.y, to.y) - padding;
  const segMaxY = Math.max(from.y, to.y) + padding;

  const c0 = Math.max(0, Math.floor(segMinX / OBB_GRID_CELL) - OBB_GRID_MIN_X);
  const c1 = Math.min(OBB_GRID_COLS - 1, Math.floor(segMaxX / OBB_GRID_CELL) - OBB_GRID_MIN_X);
  const r0 = Math.max(0, Math.floor(segMinZ / OBB_GRID_CELL) - OBB_GRID_MIN_Z);
  const r1 = Math.min(OBB_GRID_ROWS - 1, Math.floor(segMaxZ / OBB_GRID_CELL) - OBB_GRID_MIN_Z);

  // Evitar re-evaluar el mismo OBB cuando el segmento cruza varias celdas.
  const multiCell = c1 > c0 || r1 > r0;
  const visited = multiCell ? new Set<PreparedOBB>() : null;

  for (let r = r0; r <= r1; r += 1) {
    const rowBase = r * OBB_GRID_COLS;
    for (let c = c0; c <= c1; c += 1) {
      const bucket = OBB_SPATIAL_GRID[rowBase + c];
      for (let i = 0; i < bucket.length; i += 1) {
        const item = bucket[i];
        if (!includeFurniture && item.isFurniture) continue;
        if (visited) {
          if (visited.has(item)) continue;
          visited.add(item);
        }
        if (item.maxY < segMinY || item.minY > segMaxY) continue;
        if (
          item.box.x + item.boundR < segMinX ||
          item.box.x - item.boundR > segMaxX ||
          item.box.z + item.boundR < segMinZ ||
          item.box.z - item.boundR > segMaxZ
        ) {
          continue;
        }
        const frac = segmentOBBFraction(from, to, item.box, padding);
        if (frac < nearest) nearest = frac;
      }
    }
  }

  // Bloqueo vertical por losas entre pisos (evita disparos/visión entre Piso 1, 2 y 3 fuera de escaleras).
  for (let i = 0; i < PREPARED_FLOOR_SLABS.length; i += 1) {
    const slab = PREPARED_FLOOR_SLABS[i];
    const o = slab.obb;
    if (o.maxY < segMinY || o.minY > segMaxY) continue;
    if (
      o.box.x + o.boundR < segMinX ||
      o.box.x - o.boundR > segMaxX ||
      o.box.z + o.boundR < segMinZ ||
      o.box.z - o.boundR > segMaxZ
    ) {
      continue;
    }
    const frac = segmentOBBFraction(from, to, o.box, padding);
    if (frac < nearest) {
      const hx = from.x + (to.x - from.x) * frac;
      const hz = from.z + (to.z - from.z) * frac;
      if (!isPointInsideStairCutout(hx, hz, slab.surfaceId, slab.slabTopY)) {
        nearest = frac;
      }
    }
  }

  return nearest;
}

/** Fracción libre del segmento antes del primer sólido (AABBs + muros OBB + muebles OBB + losas). */
export function campusSegmentFraction(from: Vec3, to: Vec3, padding = 0): number {
  return computeCampusSegmentFraction(from, to, padding, true);
}

/** Fracción libre del segmento antes del primer muro/losa estructural (excluye muebles bajos). */
export function campusWallSegmentFraction(from: Vec3, to: Vec3, padding = 0): number {
  return computeCampusSegmentFraction(from, to, padding, false);
}

/* -------------------------------------------------------------------------- */
/* Helpers geométricos (puros, usados por server y cliente)                   */
/* -------------------------------------------------------------------------- */

/** True si el punto (x,y,z) está dentro del AABB. */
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

/** Resuelve colisión de un círculo contra un OBB preparado y devuelve el empuje en mundo. */
function pushCircleOutOfPreparedOBB(
  rx: number,
  rz: number,
  radius: number,
  item: PreparedOBB,
): { x: number; z: number; hit: boolean } {
  const { box, cos, sin, halfW, halfD, boundR } = item;
  const dx = rx - box.x;
  const dz = rz - box.z;
  const maxR = boundR + radius;
  if (dx * dx + dz * dz >= maxR * maxR) return { x: rx, z: rz, hit: false };

  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const cx = Math.max(-halfW, Math.min(lx, halfW));
  const cz = Math.max(-halfD, Math.min(lz, halfD));
  const ex = lx - cx;
  const ez = lz - cz;
  const distSq = ex * ex + ez * ez;
  if (distSq >= radius * radius) return { x: rx, z: rz, hit: false };

  let plx = lx;
  let plz = lz;
  if (distSq === 0) {
    const left = lx + halfW;
    const right = halfW - lx;
    const back = lz + halfD;
    const front = halfD - lz;
    const minPen = Math.min(left, right, back, front);
    if (minPen === left) plx = -halfW - radius;
    else if (minPen === right) plx = halfW + radius;
    else if (minPen === back) plz = -halfD - radius;
    else plz = halfD + radius;
  } else {
    const dist = Math.sqrt(distSq);
    const push = radius - dist;
    plx += (ex / dist) * push;
    plz += (ez / dist) * push;
  }

  // Local -> mundo (rotateY(theta): wx = lx*cos + lz*sin, wz = -lx*sin + lz*cos)
  return {
    x: box.x + plx * cos + plz * sin,
    z: box.z - plx * sin + plz * cos,
    hit: true,
  };
}

/** Resuelve colisión de un círculo (jugador/NPC) contra una lista de OBBs, filtrando por altura si se provee. */
export function resolveCircleOBBCollision(
  x: number,
  z: number,
  radius: number,
  obbs: readonly OrientedBox[],
  actorY?: number,
  actorHeight = 1.7,
): { x: number; z: number; collided: boolean } {
  let rx = x;
  let rz = z;
  let collided = false;
  const prepared = obbs === ALL_ORIENTED_COLLIDERS ? null : obbs.map(prepareOBB);

  for (let iter = 0; iter < 4; iter += 1) {
    let moved = false;
    const list = prepared ?? getNearbyPreparedOBBs(rx, rz);
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (actorY !== undefined) {
        if (actorY + actorHeight <= item.minY + 0.05 || actorY >= item.maxY - 0.05) continue;
      }
      const res = pushCircleOutOfPreparedOBB(rx, rz, radius, item);
      if (res.hit) {
        rx = res.x;
        rz = res.z;
        collided = true;
        moved = true;
      }
    }
    if (!moved) break;
  }

  return { x: rx, z: rz, collided };
}

/** Resuelve colisión de un círculo (jugador) contra AABB sólidos, devolviendo posición corregida. */
export function resolveCircleAABBCollision(
  x: number,
  z: number,
  radius: number,
  colliders: readonly AABB[],
  actorY?: number,
  actorHeight = 1.7,
): { x: number; z: number; collided: boolean } {
  let rx = x;
  let rz = z;
  let collided = false;

  for (let iter = 0; iter < 4; iter += 1) {
    let moved = false;
    for (const b of colliders) {
      if (actorY !== undefined) {
        if (actorY + actorHeight <= b.min.y + 0.05 || actorY >= b.max.y - 0.05) continue;
      }
      const closestX = Math.max(b.min.x, Math.min(rx, b.max.x));
      const closestZ = Math.max(b.min.z, Math.min(rz, b.max.z));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        collided = true;
        moved = true;
        if (distSq === 0) {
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

/**
 * Resuelve colisión completa del campus: AABBs (`CAMPUS_COLLIDERS`) + muros orientados
 * (`WALL_COLLIDERS`) + 394 muebles orientados (`FURNITURE_COLLIDERS`), respetando altura por piso.
 */
export function resolveCampusCollisions(
  x: number,
  y: number,
  z: number,
  radius: number,
  actorHeight = 1.7,
  aabbColliders: readonly AABB[] = CAMPUS_COLLIDERS,
  obbColliders: readonly OrientedBox[] = ALL_ORIENTED_COLLIDERS,
): { x: number; z: number; collided: boolean } {
  let rx = x;
  let rz = z;
  let collided = false;
  const useGrid = obbColliders === ALL_ORIENTED_COLLIDERS;
  const customPrepared = useGrid ? null : obbColliders.map(prepareOBB);

  for (let iter = 0; iter < 4; iter += 1) {
    let moved = false;
    const aabbRes = resolveCircleAABBCollision(rx, rz, radius, aabbColliders, y, actorHeight);
    if (aabbRes.collided) {
      rx = aabbRes.x;
      rz = aabbRes.z;
      collided = true;
      moved = true;
    }

    const list = customPrepared ?? getNearbyPreparedOBBs(rx, rz);
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (y + actorHeight <= item.minY + 0.05 || y >= item.maxY - 0.05) continue;
      const res = pushCircleOutOfPreparedOBB(rx, rz, radius, item);
      if (res.hit) {
        rx = res.x;
        rz = res.z;
        collided = true;
        moved = true;
      }
    }
    if (!moved) break;
  }

  return { x: rx, z: rz, collided };
}

interface StairShaftCutout {
  readonly prefix: string;
  readonly upperY: number;
  readonly lo?: PreparedWalkable;
  readonly land?: PreparedWalkable;
  readonly hi: PreparedWalkable;
}

const STAIR_SHAFTS: readonly StairShaftCutout[] = (() => {
  const byFlight = new Map<string, { prefix: string; lo?: PreparedWalkable; land?: PreparedWalkable; hi?: PreparedWalkable }>();
  for (const item of PREPARED_WALKABLE) {
    const m = /^([A-Z0-9]+)_Stairs_(S\d+)_(LO|LAND|HI)$/.exec(item.surface.id);
    if (!m) continue;
    const key = `${m[1]}_${m[2]}`;
    const entry = byFlight.get(key) ?? { prefix: m[1] };
    if (m[3] === "LO") entry.lo = item;
    else if (m[3] === "LAND") entry.land = item;
    else entry.hi = item;
    byFlight.set(key, entry);
  }
  const list: StairShaftCutout[] = [];
  for (const entry of byFlight.values()) {
    if (!entry.hi) continue;
    list.push({
      prefix: entry.prefix,
      upperY: entry.hi.surface.yEnd,
      lo: entry.lo,
      land: entry.land,
      hi: entry.hi,
    });
  }
  return list;
})();

function pointInsidePreparedWalkable(x: number, z: number, item: PreparedWalkable): number | null {
  const s = item.surface;
  const dx = x - s.x;
  const dz = z - s.z;
  if (dx * dx + dz * dz > item.boundR * item.boundR) return null;
  const lx = dx * item.cos - dz * item.sin;
  const lz = dx * item.sin + dz * item.cos;
  if (Math.abs(lx) > item.halfW || Math.abs(lz) > item.halfD) return null;
  if (s.kind === "ramp") {
    return clamp((lx + item.halfW) / Math.max(1e-4, s.width), 0, 1);
  }
  return 0;
}

function isPointInsideStairCutout(x: number, z: number, surfaceId: string, slabTopY: number): boolean {
  if (!surfaceId.includes("_F2_SLAB_") && !surfaceId.includes("_F3_SLAB_")) return false;
  const slabPrefix = surfaceId.split("_")[0];
  for (let k = 0; k < STAIR_SHAFTS.length; k += 1) {
    const shaft = STAIR_SHAFTS[k];
    if (shaft.prefix !== slabPrefix || Math.abs(shaft.upperY - slabTopY) > 0.15) continue;
    const hiT = pointInsidePreparedWalkable(x, z, shaft.hi);
    if (hiT !== null && hiT < 0.86) return true;
    if (shaft.land && pointInsidePreparedWalkable(x, z, shaft.land) !== null) return true;
    if (shaft.lo) {
      const loT = pointInsidePreparedWalkable(x, z, shaft.lo);
      if (loT !== null && loT > 0.14) return true;
    }
  }
  return false;
}

/**
 * Calcula la elevación caminable Y alcanzable desde `currentY` en (x, z),
 * soportando pisos 1/2/3, escaleras, escalones de `CANCHA_Bleachers` y `ANFI_Bleachers`,
 * y el foso hundido del anfiteatro (-1.60 m).
 */
export function resolveWalkableGroundY(
  x: number,
  currentY: number,
  z: number,
  stepUp = WALKABLE_MAX_STEP_UP_M,
): number {
  let bestY = -Infinity;
  let inAnfiZone = false;

  for (let i = 0; i < PREPARED_WALKABLE.length; i += 1) {
    const item = PREPARED_WALKABLE[i];
    const s = item.surface;
    const dx = x - s.x;
    const dz = z - s.z;
    if (dx * dx + dz * dz > item.boundR * item.boundR) continue;
    const lx = dx * item.cos - dz * item.sin;
    const lz = dx * item.sin + dz * item.cos;
    if (Math.abs(lx) > item.halfW || Math.abs(lz) > item.halfD) continue;

    // Si una losa de Piso 2/3 (`*_F2_SLAB_*` / `*_F3_SLAB_*`) cubre por error el hueco real
    // de la escalera de ese mismo piso, ignorarla dentro del hueco para permitir bajar sin trabarse.
    if (currentY <= s.yStart + 0.25 && isPointInsideStairCutout(x, z, s.id, s.yStart)) {
      continue;
    }

    let surfY = s.yStart;
    if (s.kind === "ramp") {
      const t = clamp((lx + item.halfW) / Math.max(1e-4, s.width), 0, 1);
      surfY = s.yStart + (s.yEnd - s.yStart) * t;
    }
    if (s.id === "ANFI_PIT_SLAB" || s.id.startsWith("ANFI_STEP_")) {
      inAnfiZone = true;
    }
    if (surfY <= currentY + stepUp && surfY > bestY) {
      bestY = surfY;
    }
  }

  // Terreno base en Y=0 fuera del recinto hundido del anfiteatro (y sus gradas descendentes).
  if (!inAnfiZone && 0 <= currentY + stepUp && 0 > bestY) {
    bestY = 0;
  }

  return bestY === -Infinity ? (inAnfiZone ? clamp(currentY, -1.6, 0) : 0) : bestY;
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
 * Contorno curvo compartido (esquinas redondeadas).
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
    { cx: hw - R, cz: -hd + R, a0: -Math.PI / 2, a1: 0 },
    { cx: hw - R, cz: hd - R, a0: 0, a1: Math.PI / 2 },
    { cx: -hw + R, cz: hd - R, a0: Math.PI / 2, a1: Math.PI },
    { cx: -hw + R, cz: -hd + R, a0: Math.PI, a1: 1.5 * Math.PI },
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

/** True si el punto (x,z) cae dentro de alguno de los edificios principales (ED1–ED7 / RES). */
export function isInsideMainBuilding(p: Pick<Vec3, "x" | "z">): boolean {
  return CAMPUS_BUILDINGS.some(
    (b) => (b.id.startsWith("ED") || b.id === "RES") && p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ,
  );
}

/** Clamp de un valor. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
