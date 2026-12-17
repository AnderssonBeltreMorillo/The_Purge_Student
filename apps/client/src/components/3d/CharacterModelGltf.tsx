import { useAnimations, useGLTF } from "@react-three/drei";
import { useEffect, useMemo, useRef } from "react";
import {
  Box3,
  Color,
  Group,
  LoopOnce,
  LoopRepeat,
  Mesh,
  Object3D,
  SkinnedMesh,
  Vector3,
} from "three";
import { SkeletonUtils } from "three-stdlib";

export type CharacterAnimState = "idle" | "run" | "sit" | "attack" | "dead";

interface Props {
  readonly anim: CharacterAnimState;
  /** Outfit primary color (hex). Used as a safe accent tint/band. */
  readonly accentColor: string;
}

interface ModelDebugInfo {
  readonly rawSizeY: number;
  readonly appliedScale: number;
  readonly finalHeight: number;
  readonly clips: string[];
}

const TARGET_HEIGHT = 1.75;
const MIN_FINAL_HEIGHT = 1.4;
const MAX_FINAL_HEIGHT = 2.2;
const MODEL_URL = "/models/character.glb";
/** Mixamo/Soldier exports face -Z; flip the internal container once so it faces the avatar forward axis. */
const INTERNAL_FACING_Y = Math.PI;

let didLogModelInfo = false;

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function findClipName(names: string[], patterns: RegExp[], fallback?: string): string | undefined {
  for (const pattern of patterns) {
    const found = names.find((n) => pattern.test(normalizeName(n)));
    if (found) return found;
  }
  return fallback;
}

/** Mixamo GLBs are authored in cm with a 0.01 root scale. Detect it instead of scaling twice. */
function hasBakedCentimeterScale(root: Object3D): boolean {
  let found = false;
  root.traverse((obj) => {
    if (obj === root) return;
    const s = obj.scale;
    if (Math.abs(s.x - 0.01) < 0.005 && Math.abs(s.y - 0.01) < 0.005) found = true;
  });
  return found;
}

export function CharacterModelGltf({ anim, accentColor }: Props): React.JSX.Element {
  const group = useRef<Group>(null);
  const gltf = useGLTF(MODEL_URL);
  const { actions, names, clips } = useAnimations(gltf.animations, group);
  const activeActionName = useRef<string | null>(null);

  const clonedScene = useMemo(() => {
    const cloned = SkeletonUtils.clone(gltf.scene) as Group;
    // Soldier/Mixamo models are exported facing -Z. Flip the internal container, not the player group.
    cloned.rotation.y += INTERNAL_FACING_Y;

    const skinnedMeshes: SkinnedMesh[] = [];

    // Visibility fix: skinned meshes are culled/forgotten when their bind-pose bounds are stale.
    cloned.traverse((obj) => {
      const mesh = obj as Mesh & { isSkinnedMesh?: boolean };
      if (!mesh.isMesh && !mesh.isSkinnedMesh) return;

      mesh.frustumCulled = false;
      mesh.visible = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (mesh.isSkinnedMesh) skinnedMeshes.push(mesh as SkinnedMesh);

      // Per-instance materials so accent tinting never leaks between players.
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => m.clone());
      } else if (mesh.material) {
        mesh.material = mesh.material.clone();
      }
    });

    // Skeleton-aware bounding box: matrices first, then bones, then skinned bounds.
    cloned.updateMatrixWorld(true);
    for (const skinned of skinnedMeshes) {
      skinned.skeleton.update();
      skinned.computeBoundingBox();
    }
    cloned.updateMatrixWorld(true);

    let box = new Box3().setFromObject(cloned, true);
    let size = box.getSize(new Vector3());
    const rawSizeY = size.y;
    const initialRootScale = cloned.scale.x || 1;

    let scaleFactor = 1;
    if (rawSizeY >= 0.2 && rawSizeY <= 5) {
      // Normal case (already meter-scaled by the glTF root node).
      scaleFactor = TARGET_HEIGHT / rawSizeY;
    } else if (rawSizeY > 20) {
      // Bind-pose centimeters: a 0.01 node may already be applied at render time.
      const effectiveHeight = hasBakedCentimeterScale(cloned) ? rawSizeY * 0.01 : rawSizeY;
      scaleFactor = TARGET_HEIGHT / effectiveHeight;
    }
    // Degenerate sizes keep their original scale and are fixed by the safety pass below.

    cloned.scale.multiplyScalar(scaleFactor);
    cloned.updateMatrixWorld(true);
    box = new Box3().setFromObject(cloned, true);
    size = box.getSize(new Vector3());

    // Final guard: never leave an invisible (<1.4) or giant (>2.2) character.
    if (size.y > 0.0001 && (size.y < MIN_FINAL_HEIGHT || size.y > MAX_FINAL_HEIGHT)) {
      cloned.scale.multiplyScalar(TARGET_HEIGHT / size.y);
      cloned.updateMatrixWorld(true);
      box = new Box3().setFromObject(cloned, true);
      size = box.getSize(new Vector3());
    }

    // Center on X/Z and put feet exactly on y = 0.
    const center = box.getCenter(new Vector3());
    cloned.position.x -= center.x;
    cloned.position.z -= center.z;
    cloned.position.y -= box.min.y;
    cloned.updateMatrixWorld(true);

    const clipNames = gltf.animations.map((c) => c.name);
    if (!didLogModelInfo) {
      didLogModelInfo = true;
      const info: ModelDebugInfo = {
        rawSizeY,
        appliedScale: cloned.scale.x / initialRootScale,
        finalHeight: size.y,
        clips: clipNames,
      };
      console.info("[CharacterModelGltf] character.glb loaded:", info);
    }

    return cloned;
  }, [gltf.scene, gltf.animations]);

  // Safe accent: tint only plain (non-textured) clothing materials; keep base textures intact.
  useEffect(() => {
    clonedScene.traverse((obj) => {
      const mesh = obj as Mesh & { isSkinnedMesh?: boolean };
      if (!mesh.isMesh && !mesh.isSkinnedMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of materials) {
        if (!mat) continue;
        const m = mat as unknown as { map?: unknown; color?: Color; name?: string };
        const name = (m.name ?? mesh.name ?? "").toLowerCase();
        const hasMap = Boolean(m.map);
        const clothingHint = /(shirt|top|body|torso|cloth|jacket|hood|outfit|uniform|pants|short|vanguard)/.test(name);
        if (m.color && !hasMap && clothingHint) {
          m.color.set(accentColor);
        } else if (m.color && !hasMap && (name === "" || name === "material")) {
          const base = m.color.clone();
          m.color.copy(base.lerp(new Color(accentColor), 0.35));
        }
      }
    });
  }, [clonedScene, accentColor]);

  const resolved = useMemo(() => {
    const all = names.length > 0 ? names : clips.map((c) => c.name);
    const idle = findClipName(all, [/idle/, /stand/, /breath/], all[0]);
    const run = findClipName(all, [/run/, /sprint/, /walk/, /move/], idle);
    const sit = findClipName(all, [/sit/, /chair/, /seat/], idle);
    const dead = findClipName(all, [/death/, /die/, /dead/, /fall/, /knock/], idle);
    const attack = findClipName(all, [/punch/, /attack/, /hit/, /swing/, /melee/], run ?? idle);
    return { idle, run, sit, dead, attack };
  }, [names, clips]);

  useEffect(() => {
    const wanted = resolved[anim] ?? resolved.idle;
    if (!wanted) return;
    if (activeActionName.current === wanted) return;

    const next = actions[wanted];
    if (!next) return;

    const prevName = activeActionName.current;
    const prev = prevName ? actions[prevName] : undefined;

    if (prev && prev !== next) prev.fadeOut(0.15);

    next.reset();
    next.fadeIn(0.15);
    if (anim === "dead") {
      next.setLoop(LoopOnce, 1);
      next.clampWhenFinished = true;
    } else {
      next.setLoop(LoopRepeat, Infinity);
      next.clampWhenFinished = false;
    }
    next.play();
    activeActionName.current = wanted;
  }, [actions, anim, resolved]);

  return (
    <group ref={group} dispose={null}>
      <primitive object={clonedScene} />
      {/* Horizontal team band around the torso (never a detached floating cube). */}
      <mesh position={[0, 1.12, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
        <torusGeometry args={[0.19, 0.025, 8, 24]} />
        <meshStandardMaterial color={accentColor} roughness={0.5} metalness={0.15} />
      </mesh>
    </group>
  );
}
