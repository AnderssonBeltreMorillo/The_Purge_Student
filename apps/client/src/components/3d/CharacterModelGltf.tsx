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
  Vector3,
} from "three";
import { SkeletonUtils } from "three-stdlib";

export type CharacterAnimState = "idle" | "run" | "sit" | "attack" | "dead";

interface Props {
  readonly anim: CharacterAnimState;
  /** Outfit primary color (hex). Used as a safe accent tint/band. */
  readonly accentColor: string;
}

const TARGET_HEIGHT = 1.75;
const MODEL_URL = "/models/character.glb";

let didLogClips = false;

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

function isSkinnedMeshLike(obj: Object3D): obj is Object3D & { isSkinnedMesh?: boolean; isMesh?: boolean } {
  const maybe = obj as { isSkinnedMesh?: boolean; isMesh?: boolean };
  return maybe.isSkinnedMesh === true || maybe.isMesh === true;
}

export function CharacterModelGltf({ anim, accentColor }: Props): React.JSX.Element {
  const group = useRef<Group>(null);
  const gltf = useGLTF(MODEL_URL);
  const { actions, names, clips } = useAnimations(gltf.animations, group);
  const activeActionName = useRef<string | null>(null);

  const clonedScene = useMemo(() => {
    const cloned = SkeletonUtils.clone(gltf.scene) as Group;

    // Enable shadows on all meshes.
    cloned.traverse((obj) => {
      if ((obj as Mesh).isMesh || (obj as { isSkinnedMesh?: boolean }).isSkinnedMesh) {
        const mesh = obj as Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // Clone materials so per-instance tinting does not leak.
        if (mesh.material) {
          if (Array.isArray(mesh.material)) {
            mesh.material = mesh.material.map((m) => {
              const c = m.clone();
              return c;
            });
          } else {
            mesh.material = mesh.material.clone();
          }
        }
      }
    });

    // Normalize scale/feet so model sits on y=0 and matches target height.
    const box = new Box3().setFromObject(cloned);
    const size = new Vector3();
    const center = new Vector3();
    box.getSize(size);
    box.getCenter(center);

    const height = size.y > 0.0001 ? size.y : 1;
    const uniform = TARGET_HEIGHT / height;
    cloned.scale.setScalar(uniform);

    // Recompute after scale.
    const box2 = new Box3().setFromObject(cloned);
    const minY = box2.min.y;
    cloned.position.y -= minY;
    // Center horizontally on origin (helps mixed-origin models).
    const center2 = new Vector3();
    box2.getCenter(center2);
    cloned.position.x -= center2.x;
    cloned.position.z -= center2.z;

    return cloned;
  }, [gltf.scene]);

  // Apply a safe accent: tint plain (non-textured) materials that look like clothing, else keep textures.
  useEffect(() => {
    clonedScene.traverse((obj) => {
      if (!isSkinnedMeshLike(obj)) return;
      const mesh = obj as Mesh;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of materials) {
        if (!mat) continue;
        const m = mat as unknown as { map?: unknown; color?: Color; name?: string; emissive?: Color };
        const name = (m.name ?? mesh.name ?? "").toLowerCase();
        const hasMap = Boolean(m.map);
        const clothingHint = /(shirt|top|body|torso|cloth|jacket|hood|outfit|uniform|pants|short)/.test(name);
        if (m.color && !hasMap && clothingHint) {
          // Safe to tint plain material.
          m.color.set(accentColor);
        } else if (m.color && !hasMap && (name === "" || name === "material")) {
          // Some exports have generic names; apply a gentle tint.
          const base = m.color.clone();
          const tint = new Color(accentColor);
          m.color.copy(base.lerp(tint, 0.35));
        }
        // Textured materials: leave intact (no tint) to avoid breaking base texture.
      }
    });
  }, [clonedScene, accentColor]);

  const resolved = useMemo(() => {
    const all = names.length > 0 ? names : clips.map((c) => c.name);
    if (import.meta.env.DEV && !didLogClips) {
      didLogClips = true;
      console.info("[CharacterModelGltf] clips detectados:", all);
    }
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

    if (prev && prev !== next) {
      prev.fadeOut(0.15);
    }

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

    return () => {
      // don't stop abruptly on re-render; fade handled by next transition
    };
  }, [actions, anim, resolved]);

  return (
    <group ref={group} dispose={null}>
      <primitive object={clonedScene} />
      {/* Safe visible accent band (always visible, does not break textures) */}
      <mesh position={[0, 1.05, 0]} castShadow receiveShadow>
        <torusGeometry args={[0.23, 0.035, 10, 28]} />
        <meshStandardMaterial color={accentColor} roughness={0.5} metalness={0.15} />
      </mesh>
    </group>
  );
}

