import { OWNER_MODEL_URL } from "@purge/shared";
import {
  AnimationClip,
  Bone,
  Box3,
  Group,
  Material,
  Mesh,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
  type KeyframeTrack,
} from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";

/** Altura estándar objetivo (en metros) para alinear Andy_Von_Doom.fbx con alex.glb y el resto del plantel. */
export const OWNER_TARGET_HEIGHT_M = 1.76;

/** Claves lógicas de las animaciones FBX opcionales de respaldo en `/models/animations/`. */
export type ExtraFbxAnimKey =
  | "Standing 1H Magic Attack 01"
  | "Standing 2H Magic Attack 03"
  | "Standing 2H Magic Area Attack 02"
  | "Crouching Idle"
  | "Crouched Walking"
  | "Dodging Back"
  | "Hook Punch"
  | "Mma Kick"
  | "Walking Backwards"
  | "Injured Walk Backwards"
  | "Walking To Dying"
  | "Zombie Reaction Hit"
  | "Hit_Reaction"
  | "Dying"
  | "Jump"
  | "Pick_Up"
  | "Victory";

/** Nombres de archivo Mixamo escaneados como respaldo en `/models/animations/` (ignora duplicados como `Jump (1).fbx`). */
export const EXTRA_FBX_ANIM_CANDIDATES: Readonly<Record<ExtraFbxAnimKey, readonly string[]>> = {
  "Standing 1H Magic Attack 01": ["Standing 1H Magic Attack 01.fbx"],
  "Standing 2H Magic Attack 03": ["Standing 2H Magic Attack 03.fbx"],
  "Standing 2H Magic Area Attack 02": ["Standing 2H Magic Area Attack 02.fbx"],
  "Crouching Idle": ["Crouching Idle.fbx"],
  "Crouched Walking": ["Crouched Walking.fbx"],
  "Dodging Back": ["Dodging Back.fbx"],
  "Hook Punch": ["Hook Punch.fbx"],
  "Mma Kick": ["Mma Kick.fbx"],
  "Walking Backwards": ["Walking Backwards.fbx"],
  "Injured Walk Backwards": ["Injured Walk Backwards.fbx"],
  "Walking To Dying": ["Walking To Dying.fbx"],
  "Zombie Reaction Hit": ["Zombie Reaction Hit.fbx"],
  Hit_Reaction: ["Hit_Reaction.fbx", "Hit Reaction.fbx"],
  Dying: ["Dying.fbx"],
  Jump: ["Jump.fbx"],
  Pick_Up: ["Pick_Up.fbx", "Picking Up.fbx"],
  Victory: ["Victory.fbx"],
};

export interface BoneRestMeta {
  readonly actualName: string;
  readonly worldQuat: Quaternion;
  readonly parentWorldQuat: Quaternion;
  readonly parentWorldScale: Vector3;
  readonly localRestPos: Vector3;
}

export interface SkeletonRestMeta {
  readonly bones: ReadonlyMap<string, BoneRestMeta>;
  readonly hipHeight: number;
}

export interface RetargetSourceClip {
  readonly clip: AnimationClip;
  readonly sourceMeta: SkeletonRestMeta;
}

export interface OwnerFbxTemplate {
  readonly scene: Group;
  readonly scale: number;
  readonly offset: Vector3;
  readonly meta: SkeletonRestMeta;
}

/** Normaliza nombres de huesos Mixamo (`mixamorig:Hips`, `mixamorig9Hips`, `mixamorigHips`, `Hips` -> `hips`). */
export function canonicalBoneName(raw: string): string {
  return raw.replace(/^mixamorig\d*:?/i, "").toLowerCase();
}

/** Nodos de esqueleto humanoide Mixamo que GLTFLoader/FBXLoader pueden instanciar como `Object3D` cuando no hay `SkinnedMesh`. */
const HUMANOID_JOINT_RE =
  /^(hips|spine\d*|neck|head(top_end)?|(left|right)(shoulder|arm|forearm|hand(thumb|index|middle|ring|pinky)?\d*|upleg|leg|foot|toe_?base|toe_?end))$/i;

/** Captura los cuaterniones y escalas mundiales en pose de reposo de un esqueleto para retargeting sin distorsión. */
export function captureSkeletonMeta(root: Object3D): SkeletonRestMeta {
  root.updateMatrixWorld(true);
  const bones = new Map<string, BoneRestMeta>();
  let hipWorldY = 0;
  let minBoneY = Infinity;
  let foundHips = false;

  root.traverse((obj) => {
    if (obj instanceof Mesh) return;
    const key = canonicalBoneName(obj.name || "");
    if (!(obj instanceof Bone) && !HUMANOID_JOINT_RE.test(key)) return;
    if (!key || bones.has(key)) return;

    const worldQuat = new Quaternion();
    obj.getWorldQuaternion(worldQuat);

    const parentWorldQuat = new Quaternion();
    const parentWorldScale = new Vector3(1, 1, 1);
    if (obj.parent) {
      obj.parent.getWorldQuaternion(parentWorldQuat);
      obj.parent.getWorldScale(parentWorldScale);
    }

    const wp = new Vector3();
    obj.getWorldPosition(wp);
    if (wp.y < minBoneY) minBoneY = wp.y;
    if (key === "hips") {
      hipWorldY = wp.y;
      foundHips = true;
    }

    bones.set(key, {
      actualName: obj.name,
      worldQuat,
      parentWorldQuat,
      parentWorldScale,
      localRestPos: obj.position.clone(),
    });
  });

  const hipHeight = foundHips && Number.isFinite(minBoneY) ? Math.max(0.05, hipWorldY - minBoneY) : 0.95;
  return { bones, hipHeight };
}

/**
 * Retargeting por delta de rotación en espacio mundo:
 *   q_tgt(t) = (Q_tgt_parent^-1 * Q_src_parent) * q_src(t) * (Q_src_bone^-1 * Q_tgt_bone)
 * Garantiza compatibilidad exacta entre `animations.glb`, `.fbx` externos, `Andy_Von_Doom.fbx` y los 13 GLBs.
 */
export function retargetClipToRig(
  clip: AnimationClip,
  sourceMeta: SkeletonRestMeta,
  targetMeta: SkeletonRestMeta,
  nameOverride?: string,
): AnimationClip {
  const tracks: KeyframeTrack[] = [];
  const hipRatio = targetMeta.hipHeight / Math.max(0.05, sourceMeta.hipHeight);

  const pre = new Quaternion();
  const post = new Quaternion();
  const q = new Quaternion();
  const v = new Vector3();
  const invTargetParentQ = new Quaternion();

  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf(".");
    if (dot <= 0) continue;
    const rawBone = track.name.slice(0, dot);
    const prop = track.name.slice(dot + 1);
    const key = canonicalBoneName(rawBone);
    const tgt = targetMeta.bones.get(key);
    if (!tgt) continue;
    const src = sourceMeta.bones.get(key);

    if (prop === "quaternion" && track.values.length >= 4) {
      const out = new Float32Array(track.values.length);
      if (src) {
        pre.copy(tgt.parentWorldQuat).invert().multiply(src.parentWorldQuat);
        post.copy(src.worldQuat).invert().multiply(tgt.worldQuat);
        for (let i = 0; i < track.values.length; i += 4) {
          q.set(track.values[i], track.values[i + 1], track.values[i + 2], track.values[i + 3]);
          q.premultiply(pre).multiply(post).normalize();
          out[i] = q.x;
          out[i + 1] = q.y;
          out[i + 2] = q.z;
          out[i + 3] = q.w;
        }
      } else {
        out.set(track.values);
      }
      tracks.push(new QuaternionKeyframeTrack(`${tgt.actualName}.quaternion`, Float32Array.from(track.times), out));
    } else if (prop === "position" && key === "hips" && track.values.length >= 3) {
      const out = new Float32Array(track.values.length);
      if (src) {
        const srcRest = src.localRestPos;
        invTargetParentQ.copy(tgt.parentWorldQuat).invert();
        const sx = Math.abs(tgt.parentWorldScale.x) > 1e-5 ? tgt.parentWorldScale.x : 1;
        const sy = Math.abs(tgt.parentWorldScale.y) > 1e-5 ? tgt.parentWorldScale.y : 1;
        const sz = Math.abs(tgt.parentWorldScale.z) > 1e-5 ? tgt.parentWorldScale.z : 1;

        for (let i = 0; i < track.values.length; i += 3) {
          v.set(
            track.values[i] - srcRest.x,
            track.values[i + 1] - srcRest.y,
            track.values[i + 2] - srcRest.z,
          );
          v.multiply(src.parentWorldScale).applyQuaternion(src.parentWorldQuat);
          v.multiplyScalar(hipRatio);
          v.applyQuaternion(invTargetParentQ);
          out[i] = tgt.localRestPos.x + v.x / sx;
          out[i + 1] = tgt.localRestPos.y + v.y / sy;
          out[i + 2] = tgt.localRestPos.z + v.z / sz;
        }
      } else {
        out.set(track.values);
      }
      tracks.push(new VectorKeyframeTrack(`${tgt.actualName}.position`, Float32Array.from(track.times), out));
    }
  }

  return new AnimationClip(nameOverride ?? clip.name, clip.duration, tracks);
}

/** Libera geometrías y materiales de un árbol FBX temporal tras extraer sus animaciones. */
function disposeTempObject(root: Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat instanceof Material) mat.dispose();
      }
    }
  });
}

let ownerTemplatePromise: Promise<OwnerFbxTemplate> | null = null;
let ownerTemplateCache: OwnerFbxTemplate | null = null;

/** Carga y cachea `/models/Andy_Von_Doom.fbx` con escala normalizada (cm -> m) y pivote al suelo. */
export function loadOwnerFbxTemplate(): Promise<OwnerFbxTemplate> {
  if (ownerTemplateCache) return Promise.resolve(ownerTemplateCache);
  if (!ownerTemplatePromise) {
    const loader = new FBXLoader();
    ownerTemplatePromise = loader.loadAsync(OWNER_MODEL_URL).then((group) => {
      group.updateMatrixWorld(true);
      const box = new Box3().setFromObject(group);
      const size = box.getSize(new Vector3());
      const center = box.getCenter(new Vector3());
      const height = size.y > 0.01 ? size.y : 100;
      const scale = OWNER_TARGET_HEIGHT_M / height;
      const offset = new Vector3(-center.x * scale, -box.min.y * scale, -center.z * scale);
      const meta = captureSkeletonMeta(group);
      const tpl: OwnerFbxTemplate = { scene: group, scale, offset, meta };
      ownerTemplateCache = tpl;
      return tpl;
    }).catch((err) => {
      ownerTemplatePromise = null;
      throw err;
    });
  }
  return ownerTemplatePromise;
}

export function getCachedOwnerFbxTemplate(): OwnerFbxTemplate | null {
  return ownerTemplateCache;
}

const glbMetaCache = new WeakMap<Object3D, SkeletonRestMeta>();
export function getCachedSkeletonMeta(root: Object3D): SkeletonRestMeta {
  let meta = glbMetaCache.get(root);
  if (!meta) {
    meta = captureSkeletonMeta(root);
    glbMetaCache.set(root, meta);
  }
  return meta;
}

const extraFbxAnims = new Map<ExtraFbxAnimKey, RetargetSourceClip | null>();
const extraFbxListeners = new Set<() => void>();
let extraScanStarted = false;
let extraRevision = 0;

function notifyExtraListeners(): void {
  extraRevision += 1;
  for (const fn of extraFbxListeners) fn();
}

export function subscribeExtraFbxAnims(listener: () => void): () => void {
  extraFbxListeners.add(listener);
  return () => {
    extraFbxListeners.delete(listener);
  };
}

export function getExtraFbxRevision(): number {
  return extraRevision;
}

export function getLoadedExtraFbxAnim(key: ExtraFbxAnimKey): RetargetSourceClip | null {
  return extraFbxAnims.get(key) ?? null;
}

function isLikelyFbxBuffer(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 24) return false;
  const bytes = new Uint8Array(buf, 0, 24);
  const head = String.fromCharCode(...bytes);
  return head.startsWith("Kaydara FBX Binary") || head.includes("; FBX");
}

async function tryLoadFbxAnimation(key: ExtraFbxAnimKey): Promise<RetargetSourceClip | null> {
  const candidates = EXTRA_FBX_ANIM_CANDIDATES[key];
  const loader = new FBXLoader();

  for (const filename of candidates) {
    const url = encodeURI(`/models/animations/${filename}`);
    try {
      const res = await fetch(url);
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || type.includes("text/html")) continue;
      const ab = await res.arrayBuffer();
      if (!isLikelyFbxBuffer(ab)) continue;
      const parsed = loader.parse(ab, "/models/animations/");
      const rawClip = parsed.animations[0];
      if (!rawClip) {
        disposeTempObject(parsed);
        continue;
      }
      const sourceMeta = captureSkeletonMeta(parsed);
      const clip = rawClip.clone();
      clip.name = key;
      disposeTempObject(parsed);
      return { clip, sourceMeta };
    } catch {
      // Fallback seguro si el archivo no existe o falla su decodificación.
    }
  }
  return null;
}

/** Escanea de forma segura los `.fbx` disponibles en `/models/animations/` sin bloquear el arranque ni lanzar errores si faltan. */
export function scanExtraFbxAnimations(): void {
  if (extraScanStarted) return;
  extraScanStarted = true;
  const keys = Object.keys(EXTRA_FBX_ANIM_CANDIDATES) as ExtraFbxAnimKey[];
  for (const key of keys) {
    void tryLoadFbxAnimation(key).then((loaded) => {
      extraFbxAnims.set(key, loaded);
      if (loaded) notifyExtraListeners();
    });
  }
}

export function preloadOwnerFbxAssets(): void {
  scanExtraFbxAnimations();
  void loadOwnerFbxTemplate().catch(() => { /* fallback silencioso */ });
}
