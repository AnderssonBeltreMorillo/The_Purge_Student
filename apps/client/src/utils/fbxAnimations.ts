import {
  AnimationClip,
  Bone,
  Mesh,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
  type KeyframeTrack,
} from "three";

/** Altura estándar objetivo (en metros) para alinear Andy_Von_Doom.glb con alex.glb y el resto del plantel. */
export const OWNER_TARGET_HEIGHT_M = 1.76;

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
 * Garantiza compatibilidad exacta entre `animations.glb`, `.fbx` externos, `Andy_Von_Doom.glb` y los 13 GLBs.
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

const glbMetaCache = new WeakMap<Object3D, SkeletonRestMeta>();
export function getCachedSkeletonMeta(root: Object3D): SkeletonRestMeta {
  let meta = glbMetaCache.get(root);
  if (!meta) {
    meta = captureSkeletonMeta(root);
    glbMetaCache.set(root, meta);
  }
  return meta;
}
