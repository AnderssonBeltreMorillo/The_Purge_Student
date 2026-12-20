import type { NpcVisualVariant } from "@purge/shared";
import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SkinnedMesh,
  SRGBColorSpace,
  Texture,
  Vector3,
} from "three";

/**
 * Calcula la posición local en pose bind del hueso Head dentro del espacio de vértices (`position`)
 * de un `SkinnedMesh`, sin mezclar transformaciones de mundo ni poses animadas (ej. cadáveres).
 */
function resolveBindHeadPosition(mesh: SkinnedMesh, fallback: Vector3): Vector3 {
  const out = fallback.clone();
  const skeleton = mesh.skeleton;
  if (!skeleton?.bones.length || !skeleton.boneInverses?.length) return out;
  const headIdx = skeleton.bones.findIndex((b) =>
    /(?:^|:)head$/i.test(b.name.replace(/^mixamorig\d*:?/i, "")),
  );
  if (headIdx < 0 || headIdx >= skeleton.boneInverses.length) return out;
  const boneBind = new Matrix4().copy(skeleton.boneInverses[headIdx]).invert();
  const inGeomSpace = new Matrix4().multiplyMatrices(mesh.bindMatrixInverse, boneBind);
  const candidate = new Vector3().setFromMatrixPosition(inGeomSpace);
  if (Number.isFinite(candidate.x) && Number.isFinite(candidate.y) && Number.isFinite(candidate.z)) {
    out.copy(candidate);
  }
  return out;
}

export interface MeshOriginalRecord {
  readonly mesh: Mesh;
  readonly material: Material | Material[];
  readonly geometry: BufferGeometry;
}

export interface AppliedNpcVariant {
  readonly materials: Material[];
  readonly geometries: BufferGeometry[];
  readonly textures: Texture[];
}

interface ChoferOutfitSpec {
  readonly baseHex: string;
  readonly accentHex: string;
  readonly trimHex: string;
  readonly pantsHex: string;
  readonly style: "polo" | "sport" | "dress" | "sweater" | "casual";
  readonly longSleeves: boolean;
  readonly roughness: number;
}

const CHOFER_OUTFITS: Readonly<Record<
  "chofer_polo_navy" | "chofer_sport_black" | "chofer_shirt_gray" | "chofer_sweater_green" | "chofer_shirt_wine",
  ChoferOutfitSpec
>> = {
  chofer_polo_navy: {
    baseHex: "#13294b",
    accentHex: "#1d3b6b",
    trimHex: "#e2e8f0",
    pantsHex: "#475569",
    style: "polo",
    longSleeves: false,
    roughness: 0.82,
  },
  chofer_sport_black: {
    baseHex: "#14181f",
    accentHex: "#262d38",
    trimHex: "#38bdf8",
    pantsHex: "#1f2937",
    style: "sport",
    longSleeves: true,
    roughness: 0.62,
  },
  chofer_shirt_gray: {
    baseHex: "#76808f",
    accentHex: "#8d97a6",
    trimHex: "#e2e8f0",
    pantsHex: "#1e293b",
    style: "dress",
    longSleeves: true,
    roughness: 0.78,
  },
  chofer_sweater_green: {
    baseHex: "#14532d",
    accentHex: "#1b6b3a",
    trimHex: "#0f3d21",
    pantsHex: "#3f3a34",
    style: "sweater",
    longSleeves: true,
    roughness: 0.92,
  },
  chofer_shirt_wine: {
    baseHex: "#7f1d2d",
    accentHex: "#9b2639",
    trimHex: "#f1d6d9",
    pantsHex: "#1e3a5f",
    style: "casual",
    longSleeves: false,
    roughness: 0.8,
  },
};

function createFabricTexture(spec: ChoferOutfitSpec): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = spec.baseHex;
    ctx.fillRect(0, 0, 256, 256);

    if (spec.style === "polo") {
      // Tejido piqué fino + cuello/tapeta limpia
      ctx.fillStyle = spec.accentHex;
      for (let y = 0; y < 256; y += 8) {
        for (let x = (y % 16 === 0 ? 0 : 4); x < 256; x += 8) {
          ctx.fillRect(x, y, 2, 2);
        }
      }
      ctx.fillStyle = spec.trimHex;
      ctx.fillRect(0, 0, 256, 14);
      ctx.fillRect(120, 0, 16, 72);
    } else if (spec.style === "sport") {
      // Chaqueta deportiva negra con cremallera central y franjas deportivas
      ctx.fillStyle = spec.accentHex;
      for (let y = 0; y < 256; y += 12) ctx.fillRect(0, y, 256, 2);
      ctx.fillStyle = "#e5e7eb";
      ctx.fillRect(126, 0, 4, 256);
      ctx.fillStyle = spec.trimHex;
      ctx.fillRect(114, 0, 4, 256);
      ctx.fillRect(138, 0, 4, 256);
    } else if (spec.style === "dress") {
      // Camisa gris manga larga con micro-raya vertical y tapeta con botones
      ctx.fillStyle = spec.accentHex;
      for (let x = 0; x < 256; x += 6) ctx.fillRect(x, 0, 1, 256);
      ctx.fillStyle = spec.baseHex;
      ctx.fillRect(118, 0, 20, 256);
      ctx.fillStyle = spec.trimHex;
      for (let y = 26; y < 240; y += 36) {
        ctx.beginPath();
        ctx.arc(128, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (spec.style === "sweater") {
      // Suéter verde oscuro tejido de punto acanalado
      ctx.fillStyle = spec.accentHex;
      for (let x = 0; x < 256; x += 8) ctx.fillRect(x, 0, 3, 256);
      ctx.fillStyle = spec.trimHex;
      for (let y = 0; y < 256; y += 10) ctx.fillRect(0, y, 256, 2);
    } else {
      // Camisa casual vino/roja con textura suave y botones
      ctx.fillStyle = spec.accentHex;
      for (let y = 0; y < 256; y += 10) {
        for (let x = 0; x < 256; x += 10) {
          ctx.fillRect(x, y, 4, 1);
        }
      }
      ctx.fillStyle = spec.trimHex;
      for (let y = 30; y < 235; y += 40) {
        ctx.beginPath();
        ctx.arc(128, y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function buildLongSleeveArmsOverride(
  mesh: SkinnedMesh,
  baseMat: Material,
  baseGeo: BufferGeometry,
  sleeveHex: string,
  cacheKey: string,
): { geometry: BufferGeometry; material: Material } | null {
  const bones = mesh.skeleton?.bones;
  const skinIndex = baseGeo.getAttribute("skinIndex");
  const skinWeight = baseGeo.getAttribute("skinWeight");
  if (!bones?.length || !skinIndex || !skinWeight) return null;

  const isHandBone = bones.map((b) => /hand|thumb|index|middle|ring|pinky/i.test(b.name));
  const isArmBone = bones.map((b) => /arm|forearm|shoulder/i.test(b.name) && !/hand/i.test(b.name));

  const sleeveColor = new Color(sleeveHex);
  const colors = new Float32Array(skinIndex.count * 4);
  for (let i = 0; i < skinIndex.count; i += 1) {
    let handW = 0;
    let armW = 0;
    for (let k = 0; k < 4; k += 1) {
      const w = skinWeight.getComponent(i, k);
      if (w <= 0) continue;
      const idx = skinIndex.getComponent(i, k);
      if (isHandBone[idx]) handW += w;
      if (isArmBone[idx]) armW += w;
    }
    const off = i * 4;
    if (handW < 0.08 && armW > 0.25) {
      colors[off] = sleeveColor.r;
      colors[off + 1] = sleeveColor.g;
      colors[off + 2] = sleeveColor.b;
      colors[off + 3] = 1;
    } else {
      colors[off] = 1;
      colors[off + 1] = 1;
      colors[off + 2] = 1;
      colors[off + 3] = 0;
    }
  }

  const geo = baseGeo.clone();
  geo.setAttribute("color", new Float32BufferAttribute(colors, 4));
  const mat = baseMat.clone();
  if (mat instanceof MeshStandardMaterial) {
    mat.vertexColors = true;
    mat.customProgramCacheKey = () => `chofer-sleeve-${cacheKey}-v1`;
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#if defined( USE_COLOR_ALPHA )
          float sleeveMask = clamp( vColor.a, 0.0, 1.0 );
          float luma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
          float shade = clamp( 0.65 + luma * 0.55, 0.58, 1.12 );
          diffuseColor.rgb = mix( diffuseColor.rgb, vColor.rgb * shade, sleeveMask );
        #endif`,
      );
    };
    mat.needsUpdate = true;
  }
  return { geometry: geo, material: mat };
}

function applyChoferOutfit(
  meshOriginals: readonly MeshOriginalRecord[],
  variant: keyof typeof CHOFER_OUTFITS,
  owned: AppliedNpcVariant,
): void {
  const spec = CHOFER_OUTFITS[variant];
  const fabricTex = createFabricTexture(spec);
  owned.textures.push(fabricTex);

  for (const orig of meshOriginals) {
    const name = `${orig.mesh.parent?.name || ""} ${orig.mesh.name || ""}`;
    if (/jacket/i.test(name)) {
      // Reemplaza por completo la camisa/chacabana original (sin reutilizar su textura).
      const topMat = new MeshStandardMaterial({
        map: fabricTex,
        color: new Color("#ffffff"),
        roughness: spec.roughness,
        metalness: 0.04,
      });
      owned.materials.push(topMat);
      orig.mesh.material = topMat;
    } else if (/pants/i.test(name)) {
      const pantsMat = new MeshStandardMaterial({
        color: new Color(spec.pantsHex),
        roughness: 0.86,
        metalness: 0.03,
      });
      owned.materials.push(pantsMat);
      orig.mesh.material = pantsMat;
    } else if (spec.longSleeves && /arms/i.test(name) && orig.mesh instanceof SkinnedMesh && !Array.isArray(orig.material)) {
      const sleeved = buildLongSleeveArmsOverride(orig.mesh, orig.material, orig.geometry, spec.baseHex, variant);
      if (sleeved) {
        owned.geometries.push(sleeved.geometry);
        owned.materials.push(sleeved.material);
        orig.mesh.geometry = sleeved.geometry;
        orig.mesh.material = sleeved.material;
      }
    }
  }
}

/**
 * Variante Rosy sobre `rosy_navarro.glb`:
 * - Ropa distinta (blazer ciruela/vino + pantalón azul marino oscuro).
 * - Tono de piel distinto (bronceado cálido más profundo respetando ojos y dientes).
 * - Color de pelo distinto (cobrizo-dorado) + moño 3D acoplado al hueso Head en MixamoAvatar.
 */
function applyRosyAltVariant(
  meshOriginals: readonly MeshOriginalRecord[],
  owned: AppliedNpcVariant,
): void {
  const defaultHeadPos = new Vector3(0, 1.435, -0.028);

  for (const orig of meshOriginals) {
    if (!(orig.mesh instanceof SkinnedMesh) || Array.isArray(orig.material)) continue;
    const mesh = orig.mesh;
    const bones = mesh.skeleton?.bones;
    const skinIndex = orig.geometry.getAttribute("skinIndex");
    const skinWeight = orig.geometry.getAttribute("skinWeight");
    const posAttr = orig.geometry.getAttribute("position");
    if (!bones?.length || !skinIndex || !skinWeight || !posAttr) continue;

    const headPos = resolveBindHeadPosition(mesh, defaultHeadPos);

    const isHead = bones.map((b) => /head/i.test(b.name));
    const isNeck = bones.map((b) => /neck/i.test(b.name));
    const isHandOrForearm = bones.map((b) => /hand|thumb|index|middle|ring|pinky/i.test(b.name));
    const isTop = bones.map((b) => /spine|shoulder|arm|forearm/i.test(b.name) && !/hand/i.test(b.name));
    const isBottom = bones.map((b) => /hips|upleg|leg/i.test(b.name));
    const isFoot = bones.map((b) => /foot|toe/i.test(b.name));

    // Codifica máscaras en RGBA: R=cabello, G=piel, B=ropa superior, A=ropa inferior.
    const masks = new Float32Array(posAttr.count * 4);
    for (let i = 0; i < posAttr.count; i += 1) {
      let headW = 0;
      let neckW = 0;
      let handW = 0;
      let topW = 0;
      let bottomW = 0;
      let footW = 0;
      for (let k = 0; k < 4; k += 1) {
        const w = skinWeight.getComponent(i, k);
        if (w <= 0) continue;
        const idx = skinIndex.getComponent(i, k);
        if (isHead[idx]) headW += w;
        if (isNeck[idx]) neckW += w;
        if (isHandOrForearm[idx]) handW += w;
        if (isTop[idx]) topW += w;
        if (isBottom[idx]) bottomW += w;
        if (isFoot[idx]) footW += w;
      }

      const vy = posAttr.getY(i);
      const vz = posAttr.getZ(i);
      const relY = vy - headPos.y;
      const relZ = vz - headPos.z;
      const off = i * 4;

      if (footW > 0.25) {
        masks[off] = 0; masks[off + 1] = 0; masks[off + 2] = 0; masks[off + 3] = 0;
      } else if (headW > 0.25) {
        const isHairRegion = relY > 0.145 || relZ < 0.032;
        masks[off] = isHairRegion ? 1 : 0;
        masks[off + 1] = isHairRegion ? 0 : 1;
        masks[off + 2] = 0;
        masks[off + 3] = 0;
      } else if (neckW > 0.25) {
        const isBackHair = relZ < -0.015;
        masks[off] = isBackHair ? 1 : 0;
        masks[off + 1] = isBackHair ? 0 : 1;
        masks[off + 2] = 0;
        masks[off + 3] = 0;
      } else if (handW > 0.2) {
        masks[off] = 0; masks[off + 1] = 1; masks[off + 2] = 0; masks[off + 3] = 0;
      } else if (topW >= bottomW && topW > 0.15) {
        // Cabello largo sobre la espalda alta
        const backShoulderHair = relY > -0.14 && relZ < -0.065;
        masks[off] = backShoulderHair ? 0.9 : 0;
        masks[off + 1] = 0;
        masks[off + 2] = backShoulderHair ? 0.1 : 1;
        masks[off + 3] = 0;
      } else if (bottomW > 0.15) {
        masks[off] = 0; masks[off + 1] = 0; masks[off + 2] = 0; masks[off + 3] = 1;
      }
    }

    const geo = orig.geometry.clone();
    geo.setAttribute("color", new Float32BufferAttribute(masks, 4));
    const mat = orig.material.clone();
    if (mat instanceof MeshStandardMaterial) {
      mat.vertexColors = true;
      mat.customProgramCacheKey = () => "npc-variant-rosy-alt-v1";
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <color_fragment>",
          `#if defined( USE_COLOR_ALPHA )
            float hairMask = clamp( vColor.r, 0.0, 1.0 );
            float skinMask = clamp( vColor.g, 0.0, 1.0 );
            float topMask = clamp( vColor.b, 0.0, 1.0 );
            float botMask = clamp( vColor.a, 0.0, 1.0 );
            vec3 baseRgb = diffuseColor.rgb;
            float luma = dot( baseRgb, vec3( 0.299, 0.587, 0.114 ) );
            float maxC = max( baseRgb.r, max( baseRgb.g, baseRgb.b ) );
            float minC = min( baseRgb.r, min( baseRgb.g, baseRgb.b ) );
            float sat = maxC - minC;

            // Cabello cobrizo-dorado sobre píxeles oscuros/medios del cabello
            float hairDark = smoothstep( 0.56, 0.22, luma );
            vec3 auburnHair = vec3( 0.78, 0.48, 0.18 ) * clamp( 0.52 + sqrt( max( luma, 0.01 ) ) * 0.95, 0.42, 1.15 );
            vec3 outRgb = mix( baseRgb, auburnHair, hairMask * hairDark );

            // Piel bronceada cálida distinta (protege ojos blancos y pupilas muy oscuras)
            float isEyeOrDark = ( ( sat < 0.09 && luma > 0.68 ) || luma < 0.14 ) ? 0.0 : 1.0;
            vec3 deeperSkin = vec3( 0.52, 0.31, 0.18 ) * clamp( 0.55 + luma * 0.85, 0.45, 1.15 );
            outRgb = mix( outRgb, deeperSkin, skinMask * isEyeOrDark * 0.88 );

            // Ropa nueva: blazer ciruela/vino + pantalón azul marino
            float clothShade = clamp( 0.58 + sqrt( max( luma, 0.0 ) ) * 1.15, 0.48, 1.12 );
            vec3 topCol = vec3( 0.49, 0.16, 0.39 ) * clothShade;
            vec3 botCol = vec3( 0.11, 0.20, 0.34 ) * clothShade;
            outRgb = mix( outRgb, topCol, topMask );
            outRgb = mix( outRgb, botCol, botMask );
            diffuseColor.rgb = outRgb;
          #endif`,
        );
      };
      mat.needsUpdate = true;
    }

    owned.geometries.push(geo);
    owned.materials.push(mat);
    mesh.geometry = geo;
    mesh.material = mat;
  }
}

/**
 * Variante Genao sobre `francisco_genao.glb`:
 * - Calvo: aplana suavemente el volumen superior/trasero del cabello y reemplaza
 *   la textura de cabello por el tono de piel natural de la cabeza.
 */
function applyGenaoBaldVariant(
  meshOriginals: readonly MeshOriginalRecord[],
  owned: AppliedNpcVariant,
): void {
  const defaultHeadPos = new Vector3(0, 1.514, -0.030);

  for (const orig of meshOriginals) {
    if (!(orig.mesh instanceof SkinnedMesh) || Array.isArray(orig.material)) continue;
    const mesh = orig.mesh;
    const bones = mesh.skeleton?.bones;
    const skinIndex = orig.geometry.getAttribute("skinIndex");
    const skinWeight = orig.geometry.getAttribute("skinWeight");
    const srcPos = orig.geometry.getAttribute("position");
    if (!bones?.length || !skinIndex || !skinWeight || !srcPos) continue;

    const headPos = resolveBindHeadPosition(mesh, defaultHeadPos);

    const isHead = bones.map((b) => /head/i.test(b.name));
    const geo = orig.geometry.clone();
    const posAttr = geo.getAttribute("position");
    const masks = new Float32Array(posAttr.count * 4);
    const skullCenter = new Vector3(headPos.x, headPos.y + 0.102, headPos.z + 0.004);

    for (let i = 0; i < posAttr.count; i += 1) {
      let headW = 0;
      for (let k = 0; k < 4; k += 1) {
        const w = skinWeight.getComponent(i, k);
        if (w > 0 && isHead[skinIndex.getComponent(i, k)]) headW += w;
      }

      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      const relY = y - headPos.y;
      const relZ = z - headPos.z;

      let scalpMask = 0;
      if (headW > 0.35) {
        // Línea del cabello por encima de cejas/frente en frente y más baja en nuca/laterales.
        const hairlineY = relZ > 0.04 ? 0.146 : relZ > 0.0 ? 0.122 : 0.088;
        if (relY > hairlineY) {
          scalpMask = Math.min(1, (relY - hairlineY) / 0.028);
          // Comprime suavemente el abultamiento del cabello para dejar el cráneo liso/calvo.
          const pull = 0.14 * scalpMask * (relY > 0.175 ? 1.0 : 0.72);
          posAttr.setXYZ(
            i,
            x + (skullCenter.x - x) * pull,
            y + (skullCenter.y - y) * pull * 1.15,
            z + (skullCenter.z - z) * pull,
          );
        }
      }

      const off = i * 4;
      masks[off] = scalpMask; // R: cuero cabelludo calvo
      masks[off + 1] = 0;
      masks[off + 2] = 0;
      masks[off + 3] = 1;
    }

    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
    geo.setAttribute("color", new Float32BufferAttribute(masks, 4));

    const mat = orig.material.clone();
    if (mat instanceof MeshStandardMaterial) {
      mat.vertexColors = true;
      mat.customProgramCacheKey = () => "npc-variant-genao-bald-v1";
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <color_fragment>",
            `#if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              float baldMask = clamp( vColor.r, 0.0, 1.0 );
              if ( baldMask > 0.01 ) {
                float luma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
                float scalpShade = clamp( 0.80 + luma * 0.42, 0.74, 1.08 );
                vec3 skinTone = vec3( 0.73, 0.51, 0.37 ) * scalpShade;
                diffuseColor.rgb = mix( diffuseColor.rgb, skinTone, baldMask );
              }
            #endif`,
          )
          .replace(
            "#include <roughnessmap_fragment>",
            `#include <roughnessmap_fragment>
            #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
              roughnessFactor = mix( roughnessFactor, 0.44, clamp( vColor.r, 0.0, 1.0 ) );
            #endif`,
          );
      };
      mat.needsUpdate = true;
    }

    owned.geometries.push(geo);
    owned.materials.push(mat);
    mesh.geometry = geo;
    mesh.material = mat;
  }
}

/** Aplica la variante visual correspondiente a uno de los 7 NPCs nuevos y devuelve los recursos a liberar en dispose. */
export function applyNpcVisualVariant(
  meshOriginals: readonly MeshOriginalRecord[],
  variant: NpcVisualVariant,
): AppliedNpcVariant {
  const owned: AppliedNpcVariant = { materials: [], geometries: [], textures: [] };
  if (variant === "rosy_alt") {
    applyRosyAltVariant(meshOriginals, owned);
  } else if (variant === "genao_bald") {
    applyGenaoBaldVariant(meshOriginals, owned);
  } else {
    applyChoferOutfit(meshOriginals, variant, owned);
  }
  return owned;
}
