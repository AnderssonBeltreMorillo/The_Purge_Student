import { useGLTF } from "@react-three/drei";
import { createPortal, useFrame } from "@react-three/fiber";
import {
  Component,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from "react";
import {
  AnimationClip,
  AnimationMixer,
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  LoopOnce,
  LoopRepeat,
  Material,
  MathUtils,
  Mesh,
  MeshPhongMaterial,
  MeshStandardMaterial,
  Quaternion,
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
  DODGE_DURATION_MS,
  HIT_ANIMATION_MS,
  INJURED_HP_RATIO,
  MEDKIT_USE_MS,
  NPC_ANIMATIONS_URL,
  NPC_MODELS,
  OWNER_AREA_ATTACK_ANIM_MS,
  OWNER_MAGIC_ATTACK_COOLDOWN_MS,
  OWNER_MODEL_URL,
  PICKUP_ANIMATION_MS,
  SEAT_POINTS_BY_ID,
  characterModelUrl,
  getItemDefinition,
  getNpcVisualVariant,
  isItemId,
  isNamedNpcModel,
  isOwnerModelId,
  resolveClothingPalette,
  type AnimState,
  type AttackStyle,
  type AvatarModelId,
  type NpcModel,
} from "@purge/shared";
import {
  getCachedSkeletonMeta,
  getExtraFbxRevision,
  getLoadedExtraFbxAnim,
  retargetClipToRig,
  scanExtraFbxAnimations,
  subscribeExtraFbxAnims,
  type ExtraFbxAnimKey,
} from "../../utils/fbxAnimations";
import { DRACO_DECODER_PATH } from "../../utils/gltfLoader";
import { ItemModel } from "./ItemModel";
import { applyNpcVisualVariant } from "./npcVariants";
import { OwnerHandMagicEffects, OwnerShockwaveEffect, TelekineticWeapon } from "./OwnerMagicEffects";

export type MixamoAnimState = AnimState | "jump" | "death";

const MELEE_COMBO_CLIPS = ["Melee_Attack", "Melee_Attack_2", "Hook Punch", "Mma Kick"] as const;

export interface MixamoAvatarProps {
  readonly model: AvatarModelId | NpcModel;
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
  readonly attackStyle?: AttackStyle;
  readonly comboStep?: number;
  readonly heavyHit?: boolean;
  readonly lastHitAt?: number;
  readonly diedMoving?: boolean;
  readonly lastAreaAttackAt?: number;
  readonly lastPickupAt?: number;
  readonly outfitId?: string;
  readonly clothingColor?: string;
  readonly seatId?: string;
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

/**
 * Corrección fija post-mixer para las muñecas/antebrazos de `Andy_Von_Doom.glb`:
 * En el rig Mixamo el eje longitudinal del brazo/muñeca es el eje **Y local** (`+Y` apunta hacia los dedos).
 * Se reparte 80° hacia adentro entre antebrazo (25°) y muñeca (55°) en ejes opuestos (+Y izq, -Y der)
 * para que las palmas apunten hacia el cuerpo sin pellizcar la malla.
 */
const OWNER_LEFT_FOREARM_CORRECTION = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(25));
const OWNER_LEFT_HAND_CORRECTION = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(55));
const OWNER_RIGHT_FOREARM_CORRECTION = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(-25));
const OWNER_RIGHT_HAND_CORRECTION = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(-55));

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
      const tint = new Color(hex);
      cloned.color.setHex(0xffffff);
      cloned.customProgramCacheKey = () => "mixamo-cloth-mat-v1";
      cloned.onBeforeCompile = (shader) => {
        shader.uniforms.uClothTint = { value: tint };
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform vec3 uClothTint;")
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

/**
 * Aplica las variantes exclusivas sobre la malla única `Andy_Von_Doom.glb`:
 * - `owner_urban`: texturas originales sin alteración.
 * - `owner_emerald`: tinte verde esmeralda oscuro en ropa + acabado metálico plateado en la máscara.
 * - `owner_shadow`: ropa negro mate + brillo verde sutil en la zona de la máscara.
 */
function buildOwnerSkinOverride(
  mesh: SkinnedMesh,
  baseMat: Material,
  baseGeo: BufferGeometry,
  skinId: "owner_emerald" | "owner_shadow",
): { geometry: BufferGeometry; material: MeshStandardMaterial } | null {
  const bones = mesh.skeleton?.bones;
  const skinIndex = baseGeo.getAttribute("skinIndex");
  const skinWeight = baseGeo.getAttribute("skinWeight");
  const posAttr = baseGeo.getAttribute("position");
  if (!bones?.length || !skinIndex || !skinWeight || !posAttr) return null;

  const isHeadBone = bones.map((b) => /head/i.test(b.name));
  const isClothBone = bones.map((b) => /spine|hips|shoulder|arm|forearm|upleg|leg|neck/i.test(b.name));

  // Calcula centro y profundidad Z de los vértices de cabeza (independiente de escala) para separar la máscara frontal de la capucha.
  let headZSum = 0;
  let headZMin = Infinity;
  let headZMax = -Infinity;
  let headCount = 0;
  for (let i = 0; i < posAttr.count; i += 1) {
    let hw = 0;
    for (let k = 0; k < 4; k += 1) {
      if (isHeadBone[skinIndex.getComponent(i, k)]) hw += skinWeight.getComponent(i, k);
    }
    if (hw > 0.35) {
      const z = posAttr.getZ(i);
      headZSum += z;
      if (z < headZMin) headZMin = z;
      if (z > headZMax) headZMax = z;
      headCount += 1;
    }
  }
  const headCenterZ = headCount > 0 ? headZSum / headCount : 0.04;
  const headDepthZ = headCount > 0 && Number.isFinite(headZMin) ? Math.max(0.02, headZMax - headZMin) : 0.3;
  const maskThresholdZ = headCenterZ + headDepthZ * 0.09;

  // Codifica máscaras por vértice en `color`: R = máscara frontal, G = ropa/capucha, B = 0, A = 1.
  const vertexCount = posAttr.count;
  const zoneMask = new Float32Array(vertexCount * 4);
  for (let i = 0; i < vertexCount; i += 1) {
    let headW = 0;
    let clothW = 0;
    for (let k = 0; k < 4; k += 1) {
      const w = skinWeight.getComponent(i, k);
      if (w <= 0) continue;
      const idx = skinIndex.getComponent(i, k);
      if (isHeadBone[idx]) headW += w;
      if (isClothBone[idx]) clothW += w;
    }
    const z = posAttr.getZ(i);
    const isFrontMask = headW > 0.35 && z >= maskThresholdZ;
    const off = i * 4;
    zoneMask[off] = isFrontMask ? 1 : 0; // R: máscara metálica / brillo verde
    zoneMask[off + 1] = !isFrontMask && (clothW > 0.1 || headW > 0.2) ? 1 : 0; // G: ropa + capucha
    zoneMask[off + 2] = 0;
    zoneMask[off + 3] = 1;
  }

  const clonedGeo = baseGeo.clone();
  clonedGeo.setAttribute("color", new Float32BufferAttribute(zoneMask, 4));

  const srcPhong = baseMat instanceof MeshPhongMaterial ? baseMat : null;
  const srcStd = baseMat instanceof MeshStandardMaterial ? baseMat : null;
  const mat = new MeshStandardMaterial({
    map: srcPhong?.map ?? srcStd?.map ?? null,
    normalMap: srcPhong?.normalMap ?? srcStd?.normalMap ?? null,
    normalScale: srcPhong?.normalScale?.clone() ?? srcStd?.normalScale?.clone(),
    roughnessMap: srcStd?.roughnessMap ?? null,
    roughness: skinId === "owner_shadow" ? 0.9 : 0.76,
    metalness: 0.08,
    vertexColors: true,
  });

  const isEmerald = skinId === "owner_emerald";
  mat.customProgramCacheKey = () => `owner-doom-skin-${skinId}-v1`;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <color_fragment>",
        isEmerald
          ? `#if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              float maskZone = clamp( vColor.r, 0.0, 1.0 );
              float clothZone = clamp( vColor.g, 0.0, 1.0 );
              float luma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
              float shade = clamp( 0.48 + sqrt( max( luma, 0.0 ) ) * 1.12, 0.38, 1.15 );
              vec3 emeraldCloth = vec3( 0.025, 0.36, 0.23 ) * shade;
              vec3 silverMask = vec3( 0.78, 0.83, 0.87 ) * clamp( 0.65 + luma * 0.7, 0.55, 1.2 );
              diffuseColor.rgb = mix( diffuseColor.rgb, emeraldCloth, clothZone );
              diffuseColor.rgb = mix( diffuseColor.rgb, silverMask, maskZone );
            #endif`
          : `#if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              float maskZone = clamp( vColor.r, 0.0, 1.0 );
              float clothZone = clamp( vColor.g, 0.0, 1.0 );
              float luma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
              float shade = clamp( 0.42 + luma * 0.85, 0.28, 1.0 );
              vec3 matteBlack = vec3( 0.07, 0.08, 0.09 ) * shade;
              vec3 darkMask = vec3( 0.09, 0.13, 0.11 ) * shade;
              diffuseColor.rgb = mix( diffuseColor.rgb, matteBlack, clothZone );
              diffuseColor.rgb = mix( diffuseColor.rgb, darkMask, maskZone );
            #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        isEmerald
          ? `#include <roughnessmap_fragment>
            #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              roughnessFactor = mix( roughnessFactor, 0.22, clamp( vColor.r, 0.0, 1.0 ) );
            #endif`
          : `#include <roughnessmap_fragment>
            #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              roughnessFactor = mix( 0.92, 0.34, clamp( vColor.r, 0.0, 1.0 ) );
            #endif`,
      )
      .replace(
        "#include <metalnessmap_fragment>",
        isEmerald
          ? `#include <metalnessmap_fragment>
            #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              metalnessFactor = mix( metalnessFactor, 0.88, clamp( vColor.r, 0.0, 1.0 ) );
            #endif`
          : `#include <metalnessmap_fragment>
            #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              metalnessFactor = mix( 0.05, 0.58, clamp( vColor.r, 0.0, 1.0 ) );
            #endif`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        isEmerald
          ? "#include <emissivemap_fragment>"
          : `#include <emissivemap_fragment>
            #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              totalEmissiveRadiance += vec3( 0.02, 0.42, 0.17 ) * clamp( vColor.r, 0.0, 1.0 );
            #endif`,
      );
  };
  mat.needsUpdate = true;
  return { geometry: clonedGeo, material: mat };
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

function computeSwingDuration(props: MixamoAvatarProps, previous: MixamoAvatarProps | null): number {
  const swing = ATTACK_ANIMATION_MS / 1000;
  if (props.attackStyle === "magic_area") {
    return OWNER_AREA_ATTACK_ANIM_MS / 1000;
  }
  if (props.attackStyle === "magic_unarmed") {
    return (OWNER_MAGIC_ATTACK_COOLDOWN_MS / 1000) * 0.85;
  }
  const weaponId = props.item && isItemId(props.item)
    ? props.item
    : previous?.item && isItemId(previous.item)
      ? previous.item
      : null;
  const equipped = weaponId ? getItemDefinition(weaponId) : null;
  return equipped?.kind === "WEAPON"
    ? Math.max(0.32, (equipped.cooldownMs / 1000) * 0.85)
    : swing * 1.5;
}

function selectMeleeComboClip(props: MixamoAvatarProps, fallbackToggle: boolean): string {
  if (typeof props.comboStep === "number" && Number.isFinite(props.comboStep)) {
    const idx = ((Math.floor(props.comboStep) % MELEE_COMBO_CLIPS.length) + MELEE_COMBO_CLIPS.length) % MELEE_COMBO_CLIPS.length;
    return MELEE_COMBO_CLIPS[idx];
  }
  return fallbackToggle ? "Melee_Attack" : "Melee_Attack_2";
}

function selectHitClip(props: MixamoAvatarProps, alternate: boolean): string {
  const lowHp = props.hp !== undefined && props.maxHp !== undefined && props.maxHp > 0 && props.hp / props.maxHp <= INJURED_HP_RATIO;
  if (props.heavyHit || (lowHp && alternate)) return "Zombie Reaction Hit";
  return "Hit_Reaction";
}

function selectLocomotionClip(effectiveState: MixamoAnimState, grounded: boolean | undefined): string {
  switch (effectiveState) {
    case "seated": return "Sitting_Idle";
    case "victory": return "Victory";
    case "crouch_idle": return "Crouching Idle";
    case "crouch_walk": return "Crouched Walking";
    case "dodge": return "Dodging Back";
    case "jump": return "Jump";
    case "run": return "Running";
    case "walk_back_injured": return "Injured Walk Backwards";
    case "walk_back": return "Walking Backwards";
    case "walk": return "Walking";
    default: return grounded === false ? "Jump" : "Idle";
  }
}

/** Rig estándar para los 7 estudiantes GLB y 6 NPCs nombrados, con soporte para animaciones FBX extra. */
function GlbRig({
  props,
  headTarget,
}: {
  props: MixamoAvatarProps & { readonly model: NpcModel };
  headTarget: MutableRefObject<Object3D | null>;
}) {
  const gltf = useGLTF(characterModelUrl(props.model), DRACO_DECODER_PATH);
  const library = useGLTF(NPC_ANIMATIONS_URL, DRACO_DECODER_PATH);
  const extraRev = useSyncExternalStore(subscribeExtraFbxAnims, getExtraFbxRevision);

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
        node.castShadow = true;
        node.receiveShadow = true;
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
    const leftUpLeg = findBone(root, ["mixamorigLeftUpLeg", "LeftUpLeg"], /leftupleg$/i);
    const rightUpLeg = findBone(root, ["mixamorigRightUpLeg", "RightUpLeg"], /rightupleg$/i);
    const leftLeg = findBone(root, ["mixamorigLeftLeg", "LeftLeg"], /leftleg$/i);
    const rightLeg = findBone(root, ["mixamorigRightLeg", "RightLeg"], /rightleg$/i);

    const handWorldScale = hand ? Math.max(0.0001, hand.getWorldScale(new Vector3()).x) : 0.01;
    const headWorldScale = head ? Math.max(0.0001, head.getWorldScale(new Vector3()).x) : 0.01;
    const spineWorldScale = spine2 ? Math.max(0.0001, spine2.getWorldScale(new Vector3()).x) : 0.01;
    const mixer = new AnimationMixer(root);
    const targetMeta = getCachedSkeletonMeta(root);

    return {
      root,
      skeletons,
      meshOriginals,
      headAccessories,
      hand,
      hips,
      head,
      spine2,
      leftUpLeg,
      rightUpLeg,
      leftLeg,
      rightLeg,
      mixer,
      targetMeta,
      retargetedExtras: new Map<ExtraFbxAnimKey, AnimationClip>(),
      headWorldScale,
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

  // Retargeting perezoso de animaciones FBX de respaldo si alguna no está en animations.glb.
  useEffect(() => {
    const fallbackKeys: readonly ExtraFbxAnimKey[] = [
      "Crouching Idle", "Crouched Walking", "Dodging Back", "Hook Punch", "Mma Kick",
      "Walking Backwards", "Injured Walk Backwards", "Walking To Dying", "Zombie Reaction Hit",
      "Hit_Reaction", "Dying", "Jump", "Pick_Up", "Victory",
    ];
    for (const key of fallbackKeys) {
      if (instance.retargetedExtras.has(key)) continue;
      if (library.animations.some((c) => c.name === key)) continue;
      const loaded = getLoadedExtraFbxAnim(key);
      if (loaded) {
        instance.retargetedExtras.set(key, retargetClipToRig(loaded.clip, loaded.sourceMeta, instance.targetMeta, key));
      }
    }
  }, [instance, library, extraRev]);

  useEffect(() => {
    headTarget.current = instance.head;
    if (props.headRef) props.headRef.current = instance.head;
    return () => {
      headTarget.current = null;
      if (props.headRef) props.headRef.current = null;
      instance.mixer.stopAllAction().uncacheRoot(instance.root);
      instance.skeletons.forEach((skeleton) => skeleton.dispose());
      instance.retargetedExtras.clear();
      instance.current = null;
      instance.previous = null;
    };
  }, [headTarget, instance, props.headRef]);

  // Variantes visuales de los 7 NPCs nuevos y tintes de ropa de modelos jugables.
  useEffect(() => {
    const ownedMaterials: Material[] = [];
    const ownedGeometries: BufferGeometry[] = [];
    const ownedTextures: Array<{ dispose(): void }> = [];

    const restore = () => {
      for (const orig of instance.meshOriginals) {
        orig.mesh.material = orig.material;
        orig.mesh.geometry = orig.geometry;
      }
      for (const mat of ownedMaterials) mat.dispose();
      for (const geo of ownedGeometries) geo.dispose();
      for (const tex of ownedTextures) tex.dispose();
    };

    const npcVariant = getNpcVisualVariant(props.model);
    if (npcVariant) {
      const applied = applyNpcVisualVariant(instance.meshOriginals, npcVariant);
      ownedMaterials.push(...applied.materials);
      ownedGeometries.push(...applied.geometries);
      ownedTextures.push(...applied.textures);
      return restore;
    }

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
      const lookupName = `${mesh.parent?.name || ""} ${mesh.name || ""}`;
      if (EXCLUDED_MESH_RE.test(lookupName)) continue;

      if (isMergedRig && mesh instanceof SkinnedMesh && !Array.isArray(orig.material)) {
        if (EXCLUDED_MATERIAL_RE.test(orig.material.name || "")) continue;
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

  function resolveClip(name: string): { clip: AnimationClip | undefined; reverse?: boolean } {
    const packed = library.animations.find((c) => c.name === name);
    if (packed) return { clip: packed };
    const extra = instance.retargetedExtras.get(name as ExtraFbxAnimKey);
    if (extra) return { clip: extra };
    if (name === "Walking Backwards" || name === "Injured Walk Backwards") {
      return { clip: library.animations.find((c) => c.name === "Walking"), reverse: true };
    }
    if (name === "Zombie Reaction Hit") {
      return { clip: library.animations.find((c) => c.name === "Hit_Reaction") };
    }
    if (name === "Walking To Dying") {
      return { clip: library.animations.find((c) => c.name === "Dying") };
    }
    if (name === "Victory") {
      return { clip: library.animations.find((c) => c.name === "Idle") };
    }
    return { clip: library.animations.find((c) => c.name === "Idle") };
  }

  function play(name: string, duration?: number) {
    const { clip, reverse } = resolveClip(name);
    if (!clip) return;
    const action = instance.mixer.clipAction(clip);
    const once = duration !== undefined || name === "Dying" || name === "Walking To Dying";
    const targetScale = reverse ? -1 : 1;
    if (instance.current === action && !once && action.isRunning() && Math.sign(action.getEffectiveTimeScale()) === targetScale) return;
    const blend = instance.current && instance.current !== action;
    if (blend) instance.current?.fadeOut(0.1);
    action.stopFading().reset().setEffectiveTimeScale(targetScale).setEffectiveWeight(1);
    action.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
    action.clampWhenFinished = once;
    if (duration !== undefined) {
      action.setDuration(duration);
      if (reverse) action.setEffectiveTimeScale(-Math.abs(action.getEffectiveTimeScale()));
    }
    if (blend) action.fadeIn(0.1);
    instance.current = action.play();
  }

  const point = useMemo(() => new Vector3(), []);

  useFrame(({ camera }, dt) => {
    const { root, mixer, hips, head, headAccessories, previous, current } = instance;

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
    const dodging = effectiveState === "dodge" && previous?.state !== "dodge";
    const tookHit =
      (props.lastHitAt !== undefined && props.lastHitAt > 0 && previous?.lastHitAt !== props.lastHitAt) ||
      (effectiveState === "hit" && previous?.state !== "hit") ||
      (previous?.hp !== undefined && props.hp !== undefined && props.hp < previous.hp);
    const pickedUp =
      (props.lastPickupAt !== undefined && props.lastPickupAt > 0 && previous?.lastPickupAt !== props.lastPickupAt) ||
      (effectiveState === "pickup" && previous?.state !== "pickup") ||
      (previous && !previous.item && props.item && effectiveState !== "seated");

    if (isDead) {
      const deathClip = props.diedMoving ? "Walking To Dying" : "Dying";
      if (!current || (current.getClip().name !== "Dying" && current.getClip().name !== "Walking To Dying")) {
        play(deathClip);
      }
    } else if (dodging) {
      play("Dodging Back", Math.max(0.45, DODGE_DURATION_MS / 1000 + 0.16));
    } else if (attack) {
      instance.alternate = !instance.alternate;
      play(
        !props.grounded
          ? "Jump_Attack"
          : previous?.item && !props.item
            ? "Throw"
            : selectMeleeComboClip(props, instance.alternate),
        computeSwingDuration(props, previous),
      );
    } else if (tookHit) {
      instance.alternate = !instance.alternate;
      play(selectHitClip(props, instance.alternate), HIT_ANIMATION_MS / 1000);
    } else if (effectiveState === "heal" && previous?.state !== "heal") {
      play("Pick_Up", MEDKIT_USE_MS / 1000);
    } else if (pickedUp) {
      play("Pick_Up", PICKUP_ANIMATION_MS / 1000);
    } else if (!current?.clampWhenFinished || current.paused || (previous?.state === "heal" && effectiveState !== "heal")) {
      play(selectLocomotionClip(effectiveState, props.grounded));
    }

    instance.previous = props;
    mixer.update(instance.elapsed);
    instance.elapsed = 0;

    if (hips) {
      hips.position.x = 0;
      hips.position.y = 0;
      if (props.grounded === false) hips.position.z = instance.hipRest;
      if (effectiveState === "seated" && props.seatId) {
        const seatZone = SEAT_POINTS_BY_ID[props.seatId]?.zone;
        const bleacherDropM = seatZone === "Anfiteatro_Gradas" ? 0.06 : seatZone === "Cancha_ITLA_Gradas" ? 0.02 : 0;
        if (bleacherDropM > 0) {
          const dropUnits = bleacherDropM * (Math.abs(instance.hipRest) > 10 ? 100 : 1);
          hips.position.z += (instance.hipRest < 0 ? 1 : -1) * dropUnits;
        }
      }
    }
    // Respaldo procedural de postura sentado sobre cadera/muslos/rodillas si faltara el clip `Sitting_Idle`.
    const hasSittingClip = Boolean(
      library.animations.some((c) => c.name === "Sitting_Idle") || instance.retargetedExtras.has("Sitting_Idle" as ExtraFbxAnimKey),
    );
    if (effectiveState === "seated" && !hasSittingClip) {
      if (hips) hips.position.z = instance.hipRest * 0.56;
      if (instance.leftUpLeg) instance.leftUpLeg.rotation.x = -1.45;
      if (instance.rightUpLeg) instance.rightUpLeg.rotation.x = -1.45;
      if (instance.leftLeg) instance.leftLeg.rotation.x = 1.45;
      if (instance.rightLeg) instance.rightLeg.rotation.x = 1.45;
    }
    if (shouldHideHead && head) {
      head.scale.setScalar(0.0001);
    }
  });

  const isDead = props.state === "dead" || props.state === "death";
  const activeHandItem = isDead ? "" : props.state === "heal" ? "MEDKIT" : (props.item ?? "");
  const handRotation: [number, number, number] =
    activeHandItem === "MEDKIT" ? [0, Math.PI / 2, -1.5] : [0, 0, -1.85];
  const isRosyAlt = getNpcVisualVariant(props.model) === "rosy_alt";
  const bunUnit = 1 / Math.max(0.0005, instance.headWorldScale);

  return (
    <>
      <primitive object={instance.root} rotation-y={Math.PI} dispose={null} />
      {isRosyAlt && instance.head && createPortal(
        <group position={[0, 0.22 * bunUnit, -0.055 * bunUnit]} scale={bunUnit}>
          <mesh castShadow>
            <sphereGeometry args={[0.072, 14, 12]} />
            <meshStandardMaterial color="#b96d27" roughness={0.62} metalness={0.05} />
          </mesh>
          <mesh position={[0, -0.036, 0.01]} rotation={[Math.PI / 2.2, 0, 0]}>
            <torusGeometry args={[0.052, 0.011, 8, 16]} />
            <meshStandardMaterial color="#eab308" roughness={0.35} metalness={0.45} />
          </mesh>
        </group>,
        instance.head,
      )}
      {activeHandItem && instance.hand && createPortal(
        <group position={[0, instance.gripOffsetY, 0]} rotation={handRotation} scale={instance.gripScale}>
          <ItemModel itemId={activeHandItem} variant="hand" />
        </group>,
        instance.hand,
      )}
      {props.hasBackpack && !isDead && instance.spine2 && createPortal(
        <group
          position={[0, instance.packOffsetY, instance.packOffsetZ]}
          rotation={[0, Math.PI, 0]}
          scale={instance.packScale}
        >
          <ItemModel itemId="BACKPACK" variant="back" />
        </group>,
        instance.spine2,
      )}
    </>
  );
}

/** Rig exclusivo para `/models/Andy_Von_Doom.glb` con skins, corrección de muñecas, humo mágico y telequinesis. */
function OwnerGlbRig({
  props,
  headTarget,
}: {
  props: MixamoAvatarProps;
  headTarget: MutableRefObject<Object3D | null>;
}) {
  const { scene: ownerScene } = useGLTF(OWNER_MODEL_URL, DRACO_DECODER_PATH);
  const library = useGLTF(NPC_ANIMATIONS_URL, DRACO_DECODER_PATH);
  const extraRev = useSyncExternalStore(subscribeExtraFbxAnims, getExtraFbxRevision);

  useEffect(() => {
    scanExtraFbxAnimations();
  }, []);

  const instance = useMemo(() => {
    const root = clone(ownerScene);
    root.updateMatrixWorld(true);

    const skeletons = new Set<Skeleton>();
    const meshOriginals: MeshOriginal[] = [];
    root.traverse((node) => {
      if (node instanceof SkinnedMesh) {
        skeletons.add(node.skeleton);
        node.castShadow = true;
        node.receiveShadow = true;
      }
      if (node instanceof Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        meshOriginals.push({
          mesh: node,
          material: node.material,
          geometry: node.geometry,
        });
      }
    });

    const leftForeArm = findBone(root, ["LeftForeArm", "mixamorigLeftForeArm"], /leftforearm$/i);
    const leftHand = findBone(root, ["LeftHand", "mixamorigLeftHand"], /lefthand$/i);
    const rightForeArm = findBone(root, ["RightForeArm", "mixamorigRightForeArm"], /rightforearm$/i);
    const rightHand = findBone(root, ["RightHand", "mixamorigRightHand"], /righthand$/i);
    const hips = findBone(root, ["Hips", "mixamorigHips"], /hips$/i);
    const head = findBone(root, ["Head", "mixamorigHead"], /(?:^|:)head$/i);
    const spine2 = findBone(root, ["Spine2", "mixamorigSpine2", "Spine1", "mixamorigSpine1"], /spine2$/i);
    const leftUpLeg = findBone(root, ["LeftUpLeg", "mixamorigLeftUpLeg"], /leftupleg$/i);
    const rightUpLeg = findBone(root, ["RightUpLeg", "mixamorigRightUpLeg"], /rightupleg$/i);
    const leftLeg = findBone(root, ["LeftLeg", "mixamorigLeftLeg"], /leftleg$/i);
    const rightLeg = findBone(root, ["RightLeg", "mixamorigRightLeg"], /rightleg$/i);

    const targetMeta = getCachedSkeletonMeta(ownerScene);
    const glbMeta = getCachedSkeletonMeta(library.scene);
    const clips = new Map<string, AnimationClip>();
    for (const raw of library.animations) {
      clips.set(raw.name, retargetClipToRig(raw, glbMeta, targetMeta, raw.name));
    }

    const tmpScale = new Vector3();
    const handWorldScale = rightHand ? rightHand.getWorldScale(tmpScale).x : 1;
    const spineWorldScale = spine2 ? spine2.getWorldScale(tmpScale).x : 1;
    const mixer = new AnimationMixer(root);

    return {
      root,
      skeletons,
      meshOriginals,
      leftForeArm,
      leftHand,
      rightForeArm,
      rightHand,
      hips,
      head,
      spine2,
      leftUpLeg,
      rightUpLeg,
      leftLeg,
      rightLeg,
      targetMeta,
      clips,
      extraClips: new Map<ExtraFbxAnimKey, AnimationClip>(),
      mixer,
      handWorldScale,
      gripScale: 0.82 / Math.max(0.0005, handWorldScale),
      gripOffsetY: 0.06 / Math.max(0.0005, handWorldScale),
      packScale: 0.88 / Math.max(0.0005, spineWorldScale),
      packOffsetY: 0.04 / Math.max(0.0005, spineWorldScale),
      packOffsetZ: -0.22 / Math.max(0.0005, spineWorldScale),
      hipRestX: hips ? hips.position.x : 0,
      hipRestY: hips ? hips.position.y : 0,
      hipRestZ: hips ? hips.position.z : 0,
      current: null as AnimationAction | null,
      previous: null as MixamoAvatarProps | null,
      alternate: false,
      elapsed: 0,
      headHidden: false,
    };
  }, [ownerScene, library]);

  // Integra animaciones `.fbx` de respaldo solo si falta algún clip en `animations.glb`.
  useEffect(() => {
    if (!instance) return;
    const allKeys: readonly ExtraFbxAnimKey[] = [
      "Standing 1H Magic Attack 01",
      "Standing 2H Magic Attack 03",
      "Standing 2H Magic Area Attack 02",
      "Crouching Idle",
      "Crouched Walking",
      "Dodging Back",
      "Hook Punch",
      "Mma Kick",
      "Walking Backwards",
      "Injured Walk Backwards",
      "Walking To Dying",
      "Zombie Reaction Hit",
      "Hit_Reaction",
      "Dying",
      "Jump",
      "Pick_Up",
      "Victory",
    ];
    for (const key of allKeys) {
      if (instance.clips.has(key) || instance.extraClips.has(key)) continue;
      const loaded = getLoadedExtraFbxAnim(key);
      if (loaded) {
        instance.extraClips.set(key, retargetClipToRig(loaded.clip, loaded.sourceMeta, instance.targetMeta, key));
      }
    }
  }, [instance, extraRev]);

  useEffect(() => {
    if (!instance) return;
    headTarget.current = instance.head;
    if (props.headRef) props.headRef.current = instance.head;
    return () => {
      headTarget.current = null;
      if (props.headRef) props.headRef.current = null;
      instance.mixer.stopAllAction().uncacheRoot(instance.root);
      instance.skeletons.forEach((skeleton) => skeleton.dispose());
      instance.clips.clear();
      instance.extraClips.clear();
      instance.current = null;
      instance.previous = null;
    };
  }, [headTarget, instance, props.headRef]);

  // Skins exclusivas: owner_urban (original sin cambios), owner_emerald, owner_shadow.
  useEffect(() => {
    if (!instance) return;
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

    const skin = props.outfitId;
    if (skin !== "owner_emerald" && skin !== "owner_shadow") {
      return restore; // owner_urban: texturas originales del GLB sin alteración.
    }

    for (const orig of instance.meshOriginals) {
      if (!(orig.mesh instanceof SkinnedMesh) || Array.isArray(orig.material)) continue;
      const built = buildOwnerSkinOverride(orig.mesh, orig.material, orig.geometry, skin);
      if (built) {
        ownedGeometries.push(built.geometry);
        ownedMaterials.push(built.material);
        orig.mesh.geometry = built.geometry;
        orig.mesh.material = built.material;
      }
    }

    return restore;
  }, [instance, props.outfitId]);

  const point = useMemo(() => new Vector3(), []);

  useFrame(({ camera }, dt) => {
    if (!instance) return;
    const {
      root,
      mixer,
      hips,
      head,
      leftForeArm,
      leftHand,
      rightForeArm,
      rightHand,
      previous,
      current,
    } = instance;

    const shouldHideHead = Boolean(props.firstPerson || props.firstPersonRef?.current);
    if (shouldHideHead !== instance.headHidden) {
      instance.headHidden = shouldHideHead;
      if (head) head.scale.setScalar(shouldHideHead ? 0.0001 : 1);
    }

    const effectiveState = props.stateRef?.current ?? props.state;
    const isDead = effectiveState === "dead" || effectiveState === "death";
    if (isDead && current?.paused) return;

    instance.elapsed += dt;
    const throttleAllowed = !props.isLocal && !props.disableThrottle;
    const far = throttleAllowed && root.getWorldPosition(point).distanceToSquared(camera.position) > 20 ** 2;
    if (previous === props && !props.stateRef && far && instance.elapsed < 1 / 12) return;

    const resolveClip = (name: string): { clip: AnimationClip | undefined; reverse?: boolean } => {
      const packed = instance.clips.get(name);
      if (packed) return { clip: packed };
      const extra = instance.extraClips.get(name as ExtraFbxAnimKey);
      if (extra) return { clip: extra };
      if (name === "Standing 1H Magic Attack 01") return { clip: instance.clips.get("Melee_Attack") };
      if (name === "Standing 2H Magic Attack 03") return { clip: instance.clips.get("Throw") ?? instance.clips.get("Melee_Attack_2") };
      if (name === "Standing 2H Magic Area Attack 02") return { clip: instance.clips.get("Melee_Attack_2") };
      if (name === "Walking Backwards" || name === "Injured Walk Backwards") {
        return { clip: instance.clips.get("Walking"), reverse: true };
      }
      if (name === "Zombie Reaction Hit") return { clip: instance.clips.get("Hit_Reaction") };
      if (name === "Walking To Dying") return { clip: instance.clips.get("Dying") };
      if (name === "Victory") return { clip: instance.clips.get("Idle") };
      return { clip: instance.clips.get("Idle") };
    };

    const play = (name: string, duration?: number) => {
      const { clip, reverse } = resolveClip(name);
      if (!clip) return;
      const action = mixer.clipAction(clip);
      const once = duration !== undefined || name === "Dying" || name === "Walking To Dying";
      const targetScale = reverse ? -1 : 1;
      if (instance.current === action && !once && action.isRunning() && Math.sign(action.getEffectiveTimeScale()) === targetScale) return;
      const blend = instance.current && instance.current !== action;
      if (blend) instance.current?.fadeOut(0.1);
      action.stopFading().reset().setEffectiveTimeScale(targetScale).setEffectiveWeight(1);
      action.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
      action.clampWhenFinished = once;
      if (duration !== undefined) {
        action.setDuration(duration);
        if (reverse) action.setEffectiveTimeScale(-Math.abs(action.getEffectiveTimeScale()));
      }
      if (blend) action.fadeIn(0.1);
      instance.current = action.play();
    };

    const attacking = effectiveState === "attack";
    const areaTriggered =
      props.lastAreaAttackAt !== undefined &&
      props.lastAreaAttackAt > 0 &&
      previous?.lastAreaAttackAt !== props.lastAreaAttackAt;
    const attack = areaTriggered || (attacking && (previous?.state !== "attack" || previous.attackAt !== props.attackAt));
    const dodging = effectiveState === "dodge" && previous?.state !== "dodge";
    const tookHit =
      (props.lastHitAt !== undefined && props.lastHitAt > 0 && previous?.lastHitAt !== props.lastHitAt) ||
      (effectiveState === "hit" && previous?.state !== "hit") ||
      (previous?.hp !== undefined && props.hp !== undefined && props.hp < previous.hp);
    const pickedUp =
      (props.lastPickupAt !== undefined && props.lastPickupAt > 0 && previous?.lastPickupAt !== props.lastPickupAt) ||
      (effectiveState === "pickup" && previous?.state !== "pickup") ||
      (previous && !previous.item && props.item && effectiveState !== "seated");

    if (isDead) {
      const deathClip = props.diedMoving ? "Walking To Dying" : "Dying";
      if (!current || (current.getClip().name !== "Dying" && current.getClip().name !== "Walking To Dying")) {
        play(deathClip);
      }
    } else if (dodging) {
      play("Dodging Back", Math.max(0.45, DODGE_DURATION_MS / 1000 + 0.16));
    } else if (attack) {
      instance.alternate = !instance.alternate;
      const clipName =
        areaTriggered || props.attackStyle === "magic_area"
          ? "Standing 2H Magic Area Attack 02"
          : props.attackStyle === "magic_unarmed"
            ? "Standing 1H Magic Attack 01"
            : props.attackStyle === "telekinesis"
              ? "Standing 2H Magic Attack 03"
              : !props.grounded
                ? "Jump_Attack"
                : previous?.item && !props.item
                  ? "Throw"
                  : selectMeleeComboClip(props, instance.alternate);
      play(clipName, computeSwingDuration(props, previous));
    } else if (tookHit) {
      instance.alternate = !instance.alternate;
      play(selectHitClip(props, instance.alternate), HIT_ANIMATION_MS / 1000);
    } else if (effectiveState === "heal" && previous?.state !== "heal") {
      play("Pick_Up", MEDKIT_USE_MS / 1000);
    } else if (pickedUp) {
      play("Pick_Up", PICKUP_ANIMATION_MS / 1000);
    } else if (!current?.clampWhenFinished || current.paused || (previous?.state === "heal" && effectiveState !== "heal")) {
      play(selectLocomotionClip(effectiveState, props.grounded));
    }

    instance.previous = props;
    mixer.update(instance.elapsed);
    instance.elapsed = 0;

    // Bloquea el desplazamiento horizontal de raíz manteniendo la altura vertical (sentado/caída).
    if (hips) {
      hips.position.x = instance.hipRestX;
      hips.position.z = instance.hipRestZ;
      if (props.grounded === false) hips.position.y = instance.hipRestY;
      if (effectiveState === "seated" && props.seatId) {
        const seatZone = SEAT_POINTS_BY_ID[props.seatId]?.zone;
        const bleacherDropM = seatZone === "Anfiteatro_Gradas" ? 0.06 : seatZone === "Cancha_ITLA_Gradas" ? 0.02 : 0;
        if (bleacherDropM > 0) hips.position.y -= bleacherDropM;
      }
    }

    // Respaldo procedural de postura sentado si faltara el clip `Sitting_Idle`.
    const hasOwnerSittingClip = instance.clips.has("Sitting_Idle");
    if (effectiveState === "seated" && !hasOwnerSittingClip) {
      if (hips) hips.position.y = instance.hipRestY * 0.56;
      if (instance.leftUpLeg) instance.leftUpLeg.rotation.x = -1.45;
      if (instance.rightUpLeg) instance.rightUpLeg.rotation.x = -1.45;
      if (instance.leftLeg) instance.leftLeg.rotation.x = 1.45;
      if (instance.rightLeg) instance.rightLeg.rotation.x = 1.45;
    }

    // Corrección fija post-mixer de muñecas/antebrazos (~80° hacia adentro sobre eje Y local).
    if (leftForeArm) leftForeArm.quaternion.multiply(OWNER_LEFT_FOREARM_CORRECTION);
    if (leftHand) leftHand.quaternion.multiply(OWNER_LEFT_HAND_CORRECTION);
    if (rightForeArm) rightForeArm.quaternion.multiply(OWNER_RIGHT_FOREARM_CORRECTION);
    if (rightHand) rightHand.quaternion.multiply(OWNER_RIGHT_HAND_CORRECTION);

    if (shouldHideHead && head) {
      head.scale.setScalar(0.0001);
    }
  });

  const isDead = props.state === "dead" || props.state === "death";
  const activeItem = isDead ? "" : props.state === "heal" ? "MEDKIT" : (props.item ?? "");
  const isTelekineticWeapon = Boolean(activeItem && activeItem !== "MEDKIT" && props.state !== "seated");
  const holdMedkitInHand = activeItem === "MEDKIT";

  return (
    <>
      <primitive object={instance.root} rotation-y={Math.PI} dispose={null} />

      {/* Humo mágico verde esmeralda predominante con contraste oscuro en ambas manos */}
      <OwnerHandMagicEffects
        leftHand={instance.leftHand}
        rightHand={instance.rightHand}
        handWorldScale={instance.handWorldScale}
        attackAt={props.attackAt}
        attackStyle={props.attackStyle}
        isDead={isDead}
      />

      {/* Onda expansiva verde esmeralda con borde leve de humo negro (`magic_area`) */}
      <OwnerShockwaveEffect areaAttackAt={props.lastAreaAttackAt} />

      {/* Telequinesis de arma: el arma levita frente al propietario en lugar de pegarse a la mano */}
      {isTelekineticWeapon && (
        <TelekineticWeapon
          itemId={activeItem}
          attackAt={props.attackAt}
          attackStyle={props.attackStyle}
        />
      )}

      {/* Botiquín en mano derecha durante curación */}
      {holdMedkitInHand && instance.rightHand && createPortal(
        <group position={[0, instance.gripOffsetY, 0]} rotation={[0, Math.PI / 2, -1.5]} scale={instance.gripScale}>
          <ItemModel itemId="MEDKIT" variant="hand" />
        </group>,
        instance.rightHand,
      )}

      {/* Mochila equipada en espalda */}
      {props.hasBackpack && !isDead && instance.spine2 && createPortal(
        <group
          position={[0, instance.packOffsetY, instance.packOffsetZ]}
          rotation={[0, Math.PI, 0]}
          scale={instance.packScale}
        >
          <ItemModel itemId="BACKPACK" variant="back" />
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
  const ownerRig = isOwnerModelId(props.model);

  return (
    <group name={props.groupName ?? `AVATAR_${props.model}`}>
      <MixamoModelBoundary>
        <Suspense fallback={null}>
          {ownerRig ? (
            <OwnerGlbRig props={props} headTarget={head} />
          ) : (
            <GlbRig props={props as MixamoAvatarProps & { readonly model: NpcModel }} headTarget={head} />
          )}
        </Suspense>
      </MixamoModelBoundary>
      {showNameBadge && props.name && (
        <PlayerNameBadge name={props.name} local={Boolean(props.isLocal)} seated={seated} head={head} />
      )}
    </group>
  );
});

let preloadedAllModels = false;

/** Precarga animations.glb, los modelos .glb base únicos y escanea las animaciones .fbx opcionales. */
export function preloadMixamoAssets(): void {
  if (preloadedAllModels) return;
  preloadedAllModels = true;
  useGLTF.preload(NPC_ANIMATIONS_URL, DRACO_DECODER_PATH);
  const uniqueUrls = new Set(NPC_MODELS.map((model) => characterModelUrl(model)));
  for (const url of uniqueUrls) {
    useGLTF.preload(url, DRACO_DECODER_PATH);
  }
  scanExtraFbxAnimations();
}

/** Precarga el GLB exclusivo del propietario (`Andy_Von_Doom.glb`) bajo demanda (solo `ADMIN_EMAILS`). */
export function preloadOwnerAssets(): void {
  useGLTF.preload(OWNER_MODEL_URL, DRACO_DECODER_PATH);
  scanExtraFbxAnimations();
}

useGLTF.preload(NPC_ANIMATIONS_URL, DRACO_DECODER_PATH);
