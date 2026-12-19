import { useGLTF } from "@react-three/drei";
import { createPortal, useFrame } from "@react-three/fiber";
import { Component, memo, Suspense, useEffect, useMemo, useRef, type MutableRefObject, type ReactNode, type RefObject } from "react";
import {
  AnimationMixer,
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  LoopOnce,
  LoopRepeat,
  Material,
  Mesh,
  MeshStandardMaterial,
  SkinnedMesh,
  Sprite,
  SRGBColorSpace,
  Vector3,
  type AnimationAction,
  type Object3D,
  type Skeleton,
} from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  ATTACK_ANIMATION_MS,
  MEDKIT_USE_MS,
  NPC_ANIMATIONS_URL,
  NPC_MODELS,
  characterModelUrl,
  getItemDefinition,
  isItemId,
  isNamedNpcModel,
  resolveClothingPalette,
  type AnimState,
  type NpcModel,
} from "@purge/shared";
import { ItemModel } from "./ItemModel";

export type MixamoAnimState = AnimState | "hit" | "jump" | "death";

export interface MixamoAvatarProps {
  readonly model: NpcModel;
  readonly state: MixamoAnimState;
  readonly stateRef?: RefObject<MixamoAnimState | null>;
  readonly name?: string;
  readonly isLocal?: boolean;
  readonly hp?: number;
  readonly maxHp?: number;
  readonly grounded?: boolean;
  readonly item?: string;
  readonly hasBackpack?: boolean;
  readonly attackAt?: number;
  readonly outfitId?: string;
  readonly clothingColor?: string;
  readonly disableClothingTint?: boolean;
  readonly firstPerson?: boolean;
  readonly firstPersonRef?: RefObject<boolean>;
  readonly headRef?: MutableRefObject<Object3D | null>;
  readonly groupName?: string;
  readonly disableThrottle?: boolean;
}

// Mallas y materiales que NUNCA deben teñirse (piel, rostro, ojos, pestañas, cabello, calzado, emblema ITLA).
const EXCLUDED_MESH_RE = /body|head|face|skin|hair|eyelash|eyeleash|eye|teeth|shoe|sneaker|heel|boot|hand/i;
const EXCLUDED_MATERIAL_RE = /1002_diffuse|itla_pocket|eye|hair|skin|face|teeth/i;

// Mallas y materiales de ropa separada (jody, leonard, louise, megan, roth).
const TOP_CLOTHING_MESH_RE = /shirt|sweater|suit|jacket|collar|zipper|top|hoodie|coat/i;
const TOP_CLOTHING_MAT_RE = /^(shirt|sweater|collar|jacket|suit)$/i;
const BOTTOM_CLOTHING_MESH_RE = /pants|trouser|jeans|skirt|shorts|bottom/i;
const BOTTOM_CLOTHING_MAT_RE = /^pants$/i;

// Clasificación de huesos para modelos de malla unificada (alex = Ch18, james = Ch06).
const PROTECTED_BONE_RE = /head|neck|hand|thumb|index|middle|ring|pinky|foot|toe/i;
const TOP_CLOTHING_BONE_RE = /spine|shoulder|arm|forearm/i;
const BOTTOM_CLOTHING_BONE_RE = /hips|upleg|leg/i;
const HEAD_ACCESSORY_MESH_RE = /hair|eyelash|eyeleash/i;

type BoneZone = "protected" | "top" | "bottom" | "none";

function findBone(root: Object3D, exactNames: readonly string[], pattern: RegExp): Object3D | null {
  for (const name of exactNames) {
    const found = root.getObjectByName(name);
    if (found) return found;
  }
  let match: Object3D | null = null;
  root.traverse((obj) => {
    if (!match && pattern.test(obj.name)) match = obj;
  });
  return match;
}

function classifyBone(name: string): BoneZone {
  if (PROTECTED_BONE_RE.test(name)) return "protected";
  if (TOP_CLOTHING_BONE_RE.test(name)) return "top";
  if (BOTTOM_CLOTHING_BONE_RE.test(name)) return "bottom";
  return "none";
}

function isHeadOnlySkinnedMesh(mesh: SkinnedMesh): boolean {
  const skinIndex = mesh.geometry.getAttribute("skinIndex");
  const skinWeight = mesh.geometry.getAttribute("skinWeight");
  const bones = mesh.skeleton?.bones;
  if (!skinIndex || !skinWeight || !bones?.length) return false;
  let nonHeadVerts = 0;
  const step = Math.max(1, Math.floor(skinIndex.count / 120));
  for (let i = 0; i < skinIndex.count; i += step) {
    for (let k = 0; k < 4; k += 1) {
      const w = skinWeight.getComponent(i, k);
      if (w <= 0.1) continue;
      const bone = bones[skinIndex.getComponent(i, k)];
      if (bone && !/head|neck/i.test(bone.name)) {
        nonHeadVerts += 1;
        break;
      }
    }
    if (nonHeadVerts > 2) return false;
  }
  return true;
}

function tintSeparateMaterial(base: Material, hex: string): Material {
  const cloned = base.clone();
  if (cloned instanceof MeshStandardMaterial) {
    if (cloned.map) {
      // Malla de ropa con textura (jody/louise/megan): recolorea preservando pliegues incluso en telas oscuras.
      const tint = new Color(hex);
      cloned.color.setHex(0xffffff);
      cloned.customProgramCacheKey = () => "mixamo-cloth-mat-v1";
      cloned.onBeforeCompile = (shader) => {
        shader.uniforms.uClothTint = { value: tint };
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            "#include <common>\nuniform vec3 uClothTint;",
          )
          .replace(
            "#include <map_fragment>",
            `#include <map_fragment>
            {
              float texLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
              float fabricShade = clamp( 0.58 + sqrt( max( texLuma, 0.0 ) ) * 1.18, 0.52, 1.14 );
              diffuseColor.rgb = uClothTint * fabricShade;
            }`,
          );
      };
    } else {
      // Material de color sólido PBR (leonard/roth): aplica el color exacto de prenda.
      cloned.color.set(hex);
    }
    cloned.needsUpdate = true;
  }
  return cloned;
}

function tintSingleMeshByBones(
  mesh: SkinnedMesh,
  baseMat: Material,
  baseGeo: BufferGeometry,
  topHex: string | null,
  bottomHex: string | null,
): { geometry: BufferGeometry; material: Material } | null {
  const bones = mesh.skeleton?.bones;
  const skinIndex = baseGeo.getAttribute("skinIndex");
  const skinWeight = baseGeo.getAttribute("skinWeight");
  if (!bones?.length || !skinIndex || !skinWeight) return null;

  const zones: BoneZone[] = bones.map((b) => classifyBone(b.name));
  const vertexCount = skinIndex.count;
  // RGBA por vértice: RGB = color de prenda elegido, A = máscara (0 = piel/rostro/cabello/manos/calzado intactos, 1 = ropa).
  const colors = new Float32Array(vertexCount * 4);
  const topColor = topHex ? new Color(topHex) : null;
  const bottomColor = bottomHex ? new Color(bottomHex) : null;

  for (let i = 0; i < vertexCount; i += 1) {
    let protectedW = 0;
    let topW = 0;
    let bottomW = 0;
    for (let k = 0; k < 4; k += 1) {
      const w = skinWeight.getComponent(i, k);
      if (w <= 0) continue;
      const zone = zones[skinIndex.getComponent(i, k)];
      if (zone === "protected") protectedW += w;
      else if (zone === "top") topW += w;
      else if (zone === "bottom") bottomW += w;
    }

    const offset = i * 4;
    // Piel, rostro, cuello, ojos, gafas, cabello, manos y calzado siempre quedan sin tinte (alpha = 0).
    if (protectedW > 0.02) {
      colors[offset] = 1;
      colors[offset + 1] = 1;
      colors[offset + 2] = 1;
      colors[offset + 3] = 0;
    } else if (topColor && topW >= bottomW && topW > 0.1) {
      colors[offset] = topColor.r;
      colors[offset + 1] = topColor.g;
      colors[offset + 2] = topColor.b;
      colors[offset + 3] = 1;
    } else if (bottomColor && bottomW > 0.1) {
      colors[offset] = bottomColor.r;
      colors[offset + 1] = bottomColor.g;
      colors[offset + 2] = bottomColor.b;
      colors[offset + 3] = 1;
    } else {
      colors[offset] = 1;
      colors[offset + 1] = 1;
      colors[offset + 2] = 1;
      colors[offset + 3] = 0;
    }
  }

  const clonedGeo = baseGeo.clone();
  clonedGeo.setAttribute("color", new Float32BufferAttribute(colors, 4));

  const clonedMat = baseMat.clone();
  if (clonedMat instanceof MeshStandardMaterial) {
    clonedMat.vertexColors = true;
    clonedMat.customProgramCacheKey = () => "mixamo-cloth-recolor-v1";
    clonedMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#if defined( USE_COLOR_ALPHA )
          float clothMask = clamp( vColor.a, 0.0, 1.0 );
          float texLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
          // Conserva pliegues/textura sobre telas oscuras (alex/james) sin aplastar el color elegido a negro.
          float fabricShade = clamp( 0.62 + sqrt( max( texLuma, 0.0 ) ) * 1.45, 0.55, 1.15 );
          vec3 recolored = vColor.rgb * fabricShade;
          diffuseColor.rgb = mix( diffuseColor.rgb, recolored, clothMask );
        #elif defined( USE_COLOR )
          diffuseColor.rgb *= vColor.rgb;
        #endif`,
      );
    };
    clonedMat.needsUpdate = true;
  }

  return { geometry: clonedGeo, material: clonedMat };
}

function PlayerNameBadge({
  name,
  local,
  seated,
  head,
}: {
  name: string;
  local: boolean;
  seated: boolean;
  head: RefObject<Object3D | null>;
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = local ? "#07cab0" : "#102340e6";
      ctx.beginPath();
      ctx.roundRect(0, 0, 384, 72, 24);
      ctx.fill();
      ctx.fillStyle = local ? "#082538" : "#ffffff";
      ctx.font = "bold 40px Arial";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(name, 192, 38, 350);
    }
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    return tex;
  }, [local, name]);

  const sprite = useRef<Sprite>(null);
  const point = useMemo(() => new Vector3(), []);

  useEffect(() => () => texture.dispose(), [texture]);

  useFrame(() => {
    const label = sprite.current;
    if (!label?.parent) return;
    if (head.current) {
      head.current.getWorldPosition(point);
      label.position.copy(label.parent.worldToLocal(point));
      label.position.y += seated ? 0.24 : 0.34;
    } else {
      label.position.set(0, seated ? 1.38 : 2.02, 0);
    }
  });

  // En el bus los asientos están a 0.62 m de separación: reducimos el nameplate para evitar solapamientos.
  const badgeScale: [number, number, number] = seated ? [0.46, 0.095, 1] : [0.86, 0.161, 1];

  return (
    <sprite ref={sprite} scale={badgeScale}>
      <spriteMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </sprite>
  );
}

interface MeshOriginal {
  readonly mesh: Mesh;
  readonly material: Material | Material[];
  readonly geometry: BufferGeometry;
}

function Rig({
  props,
  headTarget,
}: {
  props: MixamoAvatarProps;
  headTarget: MutableRefObject<Object3D | null>;
}) {
  const gltf = useGLTF(characterModelUrl(props.model));
  const library = useGLTF(NPC_ANIMATIONS_URL);

  const instance = useMemo(() => {
    const root = clone(gltf.scene);
    root.updateMatrixWorld(true);

    const skeletons = new Set<Skeleton>();
    const meshOriginals: MeshOriginal[] = [];
    const headAccessories: Object3D[] = [];

    root.traverse((node) => {
      if (node instanceof SkinnedMesh) {
        skeletons.add(node.skeleton);
        if (HEAD_ACCESSORY_MESH_RE.test(node.name) || isHeadOnlySkinnedMesh(node)) {
          headAccessories.push(node);
        }
      }
      if (node instanceof Mesh) {
        meshOriginals.push({
          mesh: node,
          material: node.material,
          geometry: node.geometry,
        });
      }
    });

    const hand = findBone(root, ["mixamorigRightHand", "RightHand"], /righthand$/i);
    const hips = findBone(root, ["mixamorigHips", "Hips"], /hips$/i);
    const head = findBone(root, ["mixamorigHead", "Head"], /(?:^|:)head$/i);
    const spine2 = findBone(root, ["mixamorigSpine2", "Spine2", "mixamorigSpine1", "Spine1"], /spine2$/i);

    const handWorldScale = hand ? Math.max(0.0001, hand.getWorldScale(new Vector3()).x) : 0.01;
    const spineWorldScale = spine2 ? Math.max(0.0001, spine2.getWorldScale(new Vector3()).x) : 0.01;
    const mixer = new AnimationMixer(root);

    return {
      root,
      skeletons,
      meshOriginals,
      headAccessories,
      hand,
      hips,
      head,
      spine2,
      mixer,
      gripScale: 0.82 / handWorldScale,
      gripOffsetY: 0.07 / handWorldScale,
      packScale: 0.88 / spineWorldScale,
      packOffsetY: 0.04 / spineWorldScale,
      packOffsetZ: -0.20 / spineWorldScale,
      hipRest: hips ? hips.position.z : 0,
      current: null as AnimationAction | null,
      previous: null as MixamoAvatarProps | null,
      alternate: false,
      elapsed: 0,
      headHidden: false,
    };
  }, [gltf]);

  useEffect(() => {
    headTarget.current = instance.head;
    if (props.headRef) props.headRef.current = instance.head;
    return () => {
      headTarget.current = null;
      if (props.headRef) props.headRef.current = null;
      instance.mixer.stopAllAction().uncacheRoot(instance.root);
      instance.skeletons.forEach((skeleton) => skeleton.dispose());
      instance.current = null;
      instance.previous = null;
    };
  }, [headTarget, instance, props.headRef]);

  // Aplica tintes de ropa SOLO a prendas de modelos jugables (nunca a los 6 NPCs nombrados ni a piel/cara/ojos/cabello).
  useEffect(() => {
    const ownedMaterials: Material[] = [];
    const ownedGeometries: BufferGeometry[] = [];

    const restore = () => {
      for (const orig of instance.meshOriginals) {
        orig.mesh.material = orig.material;
        orig.mesh.geometry = orig.geometry;
      }
      for (const mat of ownedMaterials) mat.dispose();
      for (const geo of ownedGeometries) geo.dispose();
    };

    if (props.disableClothingTint || isNamedNpcModel(props.model)) {
      return restore;
    }

    const { top, bottom } = resolveClothingPalette(props.outfitId, props.clothingColor);
    if (!top && !bottom) {
      return restore;
    }

    const isMergedRig = props.model === "alex" || props.model === "james";

    for (const orig of instance.meshOriginals) {
      const { mesh } = orig;
      const meshName = mesh.name || "";
      const parentName = mesh.parent?.name || "";
      const lookupName = `${parentName} ${meshName}`;

      if (EXCLUDED_MESH_RE.test(lookupName)) continue;

      if (isMergedRig && mesh instanceof SkinnedMesh && !Array.isArray(orig.material)) {
        const matName = orig.material.name || "";
        if (EXCLUDED_MATERIAL_RE.test(matName)) continue;
        if (isHeadOnlySkinnedMesh(mesh)) continue;
        const tinted = tintSingleMeshByBones(mesh, orig.material, orig.geometry, top, bottom);
        if (tinted) {
          ownedGeometries.push(tinted.geometry);
          ownedMaterials.push(tinted.material);
          mesh.geometry = tinted.geometry;
          mesh.material = tinted.material;
        }
        continue;
      }

      const processMat = (mat: Material): Material => {
        const matName = mat.name || "";
        if (EXCLUDED_MATERIAL_RE.test(matName)) return mat;
        const isTop = TOP_CLOTHING_MESH_RE.test(lookupName) || TOP_CLOTHING_MAT_RE.test(matName);
        const isBottom = BOTTOM_CLOTHING_MESH_RE.test(lookupName) || BOTTOM_CLOTHING_MAT_RE.test(matName);
        const targetHex = isTop ? top : isBottom ? bottom : null;
        if (!targetHex) return mat;
        const cloned = tintSeparateMaterial(mat, targetHex);
        ownedMaterials.push(cloned);
        return cloned;
      };

      if (Array.isArray(orig.material)) {
        mesh.material = orig.material.map(processMat);
      } else {
        mesh.material = processMat(orig.material);
      }
    }

    return restore;
  }, [instance, props.model, props.outfitId, props.clothingColor, props.disableClothingTint]);

  function play(name: string, duration?: number) {
    const clip = library.animations.find((c) => c.name === name);
    if (!clip) return;
    const action = instance.mixer.clipAction(clip);
    const once = duration !== undefined || name === "Dying";
    if (instance.current === action && !once && action.isRunning()) return;
    const blend = instance.current && instance.current !== action;
    if (blend) instance.current?.fadeOut(0.1);
    // Detiene cualquier fadeOut previo pendiente para evitar que Running quede con peso 0 tras alternar rápido.
    action.stopFading().reset().setEffectiveTimeScale(1).setEffectiveWeight(1);
    action.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
    action.clampWhenFinished = once;
    action.setDuration(duration ?? clip.duration);
    if (blend) action.fadeIn(0.1);
    instance.current = action.play();
  }

  const point = useMemo(() => new Vector3(), []);

  useFrame(({ camera }, dt) => {
    const { root, mixer, hips, head, headAccessories, previous, current } = instance;

    // Primera persona: oculta solo la cabeza y accesorios craneales del jugador local para no bloquear la cámara.
    const shouldHideHead = Boolean(props.firstPerson || props.firstPersonRef?.current);
    if (shouldHideHead !== instance.headHidden) {
      instance.headHidden = shouldHideHead;
      if (head) head.scale.setScalar(shouldHideHead ? 0.0001 : 1);
      for (const acc of headAccessories) acc.visible = !shouldHideHead;
    }

    const effectiveState = props.stateRef?.current ?? props.state;
    const isDead = effectiveState === "dead" || effectiveState === "death";
    if (isDead && current?.paused) return;

    instance.elapsed += dt;
    const throttleAllowed = !props.isLocal && !props.disableThrottle;
    const far = throttleAllowed && root.getWorldPosition(point).distanceToSquared(camera.position) > 20 ** 2;
    if (previous === props && !props.stateRef && far && instance.elapsed < 1 / 12) return;

    const attacking = effectiveState === "attack";
    const attack = attacking && (previous?.state !== "attack" || previous.attackAt !== props.attackAt);
    const swing = ATTACK_ANIMATION_MS / 1000;
    const tookHit =
      effectiveState === "hit" && previous?.state !== "hit" ||
      (previous?.hp !== undefined && props.hp !== undefined && props.hp < previous.hp);

    if (isDead) {
      if (!current) play("Dying");
    } else if (attack) {
      instance.alternate = !instance.alternate;
      const weaponId = props.item && isItemId(props.item)
        ? props.item
        : previous?.item && isItemId(previous.item)
          ? previous.item
          : null;
      const equipped = weaponId ? getItemDefinition(weaponId) : null;
      const swingDur = equipped?.kind === "WEAPON"
        ? Math.max(0.32, (equipped.cooldownMs / 1000) * 0.85)
        : swing * 1.5;
      play(
        !props.grounded
          ? "Jump_Attack"
          : previous?.item && !props.item
            ? "Throw"
            : instance.alternate
              ? "Melee_Attack"
              : "Melee_Attack_2",
        swingDur,
      );
    } else if (tookHit) {
      play("Hit_Reaction", swing);
    } else if (effectiveState === "heal" && previous?.state !== "heal") {
      play("Pick_Up", MEDKIT_USE_MS / 1000);
    } else if (previous && !previous.item && props.item && effectiveState !== "seated") {
      play("Pick_Up", swing * 2);
    } else if (!current?.clampWhenFinished || current.paused || (previous?.state === "heal" && effectiveState !== "heal")) {
      play(
        effectiveState === "seated"
          ? "Sitting_Idle"
          : effectiveState === "jump" || props.grounded === false
            ? "Jump"
            : effectiveState === "run"
              ? "Running"
              : effectiveState === "walk"
                ? "Walking"
                : "Idle",
      );
    }

    instance.previous = props;
    mixer.update(instance.elapsed);
    instance.elapsed = 0;

    // El Rig de estos GLB gira +90° sobre X: XY local = XZ del campus.
    // La trayectoria es autoritativa de Colyseus; conservar cabeceo/caída, no el avance del clip.
    if (hips) {
      hips.position.x = 0;
      hips.position.y = 0;
      if (props.grounded === false) hips.position.z = instance.hipRest;
    }
    if (shouldHideHead && head) {
      head.scale.setScalar(0.0001);
    }
  });

  const isDead = props.state === "dead" || props.state === "death";
  const activeHandItem = isDead ? "" : props.state === "heal" ? "MEDKIT" : (props.item ?? "");
  const handRotation: [number, number, number] =
    activeHandItem === "MEDKIT" ? [0, Math.PI / 2, -1.5] : [0, 0, -1.85];

  return (
    <>
      <primitive object={instance.root} rotation-y={Math.PI} dispose={null} />
      {activeHandItem && instance.hand && createPortal(
        <group position={[0, instance.gripOffsetY, 0]} rotation={handRotation} scale={instance.gripScale}>
          <ItemModel itemId={activeHandItem} />
        </group>,
        instance.hand,
      )}
      {props.hasBackpack && !isDead && instance.spine2 && createPortal(
        <group
          position={[0, instance.packOffsetY, instance.packOffsetZ]}
          rotation={[0, Math.PI, 0]}
          scale={instance.packScale}
        >
          <ItemModel itemId="BACKPACK" />
        </group>,
        instance.spine2,
      )}
    </>
  );
}

class MixamoModelBoundary extends Component<{ children: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? null : this.props.children; }
}

export const MixamoAvatar = memo(function MixamoAvatar(props: MixamoAvatarProps) {
  const head = useRef<Object3D | null>(null);
  const isDead = props.state === "dead" || props.state === "death";
  const seated = props.state === "seated";
  const showNameBadge = Boolean(!isDead && props.name && (seated || !props.isLocal));

  return (
    <group name={props.groupName ?? `AVATAR_${props.model}`}>
      <MixamoModelBoundary>
        <Suspense fallback={null}>
          <Rig props={props} headTarget={head} />
        </Suspense>
      </MixamoModelBoundary>
      {showNameBadge && props.name && (
        <PlayerNameBadge name={props.name} local={Boolean(props.isLocal)} seated={seated} head={head} />
      )}
    </group>
  );
});

let preloadedAllModels = false;

/** Precarga animations.glb y los 13 modelos .glb en caché durante el lobby para eliminar el tirón al entrar a Pre-Purga. */
export function preloadMixamoAssets(): void {
  if (preloadedAllModels) return;
  preloadedAllModels = true;
  useGLTF.preload(NPC_ANIMATIONS_URL);
  for (const model of NPC_MODELS) {
    useGLTF.preload(characterModelUrl(model));
  }
}

useGLTF.preload(NPC_ANIMATIONS_URL);
