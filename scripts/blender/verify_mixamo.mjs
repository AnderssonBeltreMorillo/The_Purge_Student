// Desde la raíz del repositorio: node scripts/blender/verify_mixamo.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import {
  AnimationClip, AnimationMixer, Box3, MathUtils, PropertyBinding,
  Quaternion, QuaternionKeyframeTrack, Texture, Vector3, VectorKeyframeTrack,
} from "../../apps/client/node_modules/three/build/three.module.js";
import { GLTFLoader } from "../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js";

const models = new URL("../../apps/client/public/models/", import.meta.url);
const previews = new URL("../../assets-src/previews/", import.meta.url);
const heights = {
  francisco_genao: 1.75, werner_olmos: 1.75, virginia_mercedes_rymer: 1.68,
  rector_jimmy: 1.67, rosy_navarro: 1.67, chofer: 1.75,
};
const characters = ["alex", "james", "jody", "leonard", "louise", "megan", "roth", ...Object.keys(heights)];
const cacheOnly = process.argv.includes("--animations-only");
const ownerOnly = process.argv.includes("--owner-only");
const names = [
  "Idle", "Walking", "Running", "Sitting_Idle", "Jump", "Jump_Attack",
  "Melee_Attack", "Melee_Attack_2", "Hit_Reaction", "Dying", "Pick_Up", "Throw",
  "Crouching Idle", "Crouched Walking", "Dodging Back", "Hook Punch", "Mma Kick",
  "Walking Backwards", "Injured Walk Backwards", "Walking To Dying", "Zombie Reaction Hit",
  "Standing 1H Magic Attack 01", "Standing 2H Magic Attack 03", "Standing 2H Magic Area Attack 02",
];

function pngSize(data) {
  assert.equal(data.toString("hex", 0, 8), "89504e470d0a1a0a", "Firma PNG incorrecta");
  assert.equal(data.toString("ascii", 12, 16), "IHDR");
  assert.equal(data.toString("ascii", data.length - 8, data.length - 4), "IEND");
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

function jpegSize(data) {
  assert.equal(data.readUInt16BE(), 0xffd8, "Firma JPEG incorrecta");
  assert.equal(data.readUInt16BE(data.length - 2), 0xffd9, "JPEG truncado");
  let offset = 2;
  while (offset < data.length) {
    assert.equal(data[offset], 0xff);
    while (data[offset] === 0xff) offset++;
    const marker = data[offset++];
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      return [data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3)];
    }
    const length = data.readUInt16BE(offset);
    assert.ok(length >= 2 && marker !== 0xda, "JPEG sin dimensiones");
    offset += length;
  }
  assert.fail("JPEG sin cabecera SOF");
}

async function load(file) {
  const data = await readFile(new URL(file, models));
  assert.equal(data.toString("ascii", 0, 4), "glTF", file);
  assert.equal(data.readUInt32LE(4), 2, file);
  assert.equal(data.readUInt32LE(8), data.length, file);
  assert.equal(data.toString("ascii", 16, 20), "JSON", file);
  const end = 20 + data.readUInt32LE(12);
  const json = JSON.parse(data.toString("utf8", 20, end));
  assert.equal(data.toString("ascii", end + 4, end + 8), "BIN\0", file);
  assert.equal(data.readUInt32LE(end), data.length - end - 8, file);
  assert.equal(json.buffers.length, 1, file);
  assert.ok(!json.buffers[0].uri && json.buffers[0].byteLength <= data.length - end - 8, file);
  assert.ok(!json.extensionsUsed?.includes("KHR_draco_mesh_compression"), file + ": Draco");
  const sizes = (json.images ?? []).map(({ mimeType, bufferView }) => {
    const view = json.bufferViews[bufferView];
    assert.ok(view && view.buffer === 0, file + ": textura externa");
    const first = end + 8 + (view.byteOffset ?? 0);
    const bytes = data.subarray(first, first + view.byteLength);
    assert.equal(bytes.length, view.byteLength, file);
    assert.ok(["image/png", "image/jpeg"].includes(mimeType), mimeType);
    const size = mimeType === "image/png" ? pngSize(bytes) : jpegSize(bytes);
    if (mimeType === "image/png") assert.ok([4, 6].includes(bytes[25]), file + ": PNG sin alfa");
    assert.ok(size.every((n) => n > 0 && n <= 1024), file + ": " + size.join("×"));
    return size;
  });
  if (file.startsWith("characters/") || file === "Andy_Von_Doom.glb") {
    assert.ok(sizes.length, file + ": sin texturas");
    assert.ok(data.length < 3_000_000, file + ": debe pesar menos de 3 MB");
    assert.ok(json.materials.some((m) => m.pbrMetallicRoughness?.baseColorTexture),
      file + ": la textura de color no está vinculada a un material");
  }

  // Node no contiene el decodificador de imágenes de un navegador. Solo se
  // sustituye esa etapa; mallas, skins y clips pasan por el GLTFLoader real.
  const loader = new GLTFLoader();
  loader.register(() => ({
    name: "HeadlessTextures",
    async loadTexture(index) {
      const [width, height] = sizes[json.textures[index].source];
      return new Texture({ width, height });
    },
  }));
  const gltf = await loader.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), "");
  return { ...gltf, bytes: data.length, textures: sizes.length };
}

const { animations, scene: animationRig, bytes: clipBytes } = await load("animations.glb");
assert.deepEqual(animations.map((a) => a.name).sort(), [...names].sort(), "Clips compartidos");
// El paquete sin skin contiene nodos Object3D, no Bone. Verificar el árbol
// desde Hips antes de decidir si se puede reutilizar la caché.
const rig = animationRig.getObjectByName("Rig");
const hips = rig?.getObjectByName("Hips");
assert.ok(hips && hips.parent === rig, "Raíz de animaciones no válida");
const joints = new Map();
hips.traverse((node) => {
  assert.ok(node.name && !joints.has(node.name) && !/^mixamorig/i.test(node.name), "Joint: " + node.name);
  assert.ok(node.matrix.elements.every(Number.isFinite), node.name + ": transformación no válida");
  joints.set(node.name, node);
});
assert.equal(joints.size, 65, "El paquete no contiene el rig de 65 huesos");
for (const clip of animations) {
  assert.ok(Number.isFinite(clip.duration) && clip.duration > 0 && clip.tracks.length && clip.validate(), clip.name);
  const tracks = new Set();
  for (const track of clip.tracks) {
    const { nodeName, propertyName } = PropertyBinding.parseTrackName(track.name);
    const joint = joints.get(nodeName);
    assert.ok(joint && propertyName in joint && !tracks.has(track.name), clip.name + ": " + track.name);
    assert.ok(track.times.every(Number.isFinite) && track.values.every(Number.isFinite), clip.name + ": datos no finitos");
    tracks.add(track.name);
  }
  assert.ok(tracks.has("Hips.position") && tracks.has("Hips.quaternion"), clip.name + ": falta movimiento raíz");
}

async function verifyCharacter(name) {
  const { scene, animations: embedded, bytes, textures } = await load("characters/" + name + ".glb");
  assert.equal(embedded.length, 0, name + ": clips duplicados");
  assert.ok(scene.getObjectByName("Rig")?.matrix.equals(rig.matrix), name + ": escala interna del rig");
  const bones = new Set();
  const skins = [];
  scene.traverse((node) => {
    if (node.isSkinnedMesh) skins.push(node);
    if (!node.isBone) return;
    assert.ok(node.name && !bones.has(node.name), name + ": hueso anónimo o repetido");
    assert.ok(!/^mixamorig/i.test(node.name), name + ": prefijo Mixamo en " + node.name);
    const joint = joints.get(node.name);
    assert.ok(joint && joint.matrix.equals(node.matrix), name + ": pose de reposo diferente en " + node.name);
    assert.equal(node.parent.name, joint.parent.name, name + ": jerarquía diferente en " + node.name);
    bones.add(node.name);
  });
  assert.ok(skins.length && bones.size, name + ": faltan skin o huesos");
  for (const mesh of skins) {
    assert.equal(mesh.skeleton.bones.length, joints.size, name + ": skin incompleto");
    assert.ok(mesh.skeleton.bones.every((bone) => bones.has(bone.name)), name + ": joint desconocido");
  }
  assert.equal(bones.size, 65, name + ": número de huesos inesperado");
  assert.ok(bones.has("Hips") && bones.has("Spine"), name + ": faltan Hips o Spine");
  // Usar vértices deformados en espacio mundial, no el AABB del accesor
  // POSITION: el contenedor raíz escala el personaje sin cambiar los huesos.
  scene.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(scene, true);
  const height = bounds.max.y - bounds.min.y;
  assert.ok(Number.isFinite(height) && height > 0, name + ": altura inválida");
  if (heights[name]) {
    assert.ok(Math.abs(height - heights[name]) <= 0.002, `${name}: mide ${height} m, se esperaban ${heights[name]} m`);
    assert.ok(Math.abs(bounds.min.y) <= 0.002, `${name}: base fuera del suelo (${bounds.min.y} m)`);
  }
  const mixer = new AnimationMixer(scene);
  for (const clip of animations) {
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = PropertyBinding.parseTrackName(track.name);
      const target = PropertyBinding.findNode(scene, nodeName);
      assert.ok(target && propertyName in target, [name, clip.name, track.name].join(": "));
    }
    const action = mixer.clipAction(clip).play();
    mixer.update(clip.duration * 0.5);
    scene.updateMatrixWorld(true);
    for (const mesh of skins) {
      mesh.skeleton.update();
      assert.ok(mesh.skeleton.boneMatrices.every(Number.isFinite), name + ": " + clip.name);
    }
    action.stop();
  }
  mixer.uncacheRoot(scene);
  return { modelo: name, bytes, MB: (bytes / 1_000_000).toFixed(6), altura_m: height.toFixed(4),
    huesos: bones.size, texturas: textures, clips: `${animations.length}/${names.length}` };
}

function canonicalBone(raw) {
  return raw.replace(/^mixamorig\d*:?/i, "").toLowerCase();
}

const HUMANOID_JOINT_RE =
  /^(hips|spine\d*|neck|head(top_end)?|(left|right)(shoulder|arm|forearm|hand(thumb|index|middle|ring|pinky)?\d*|upleg|leg|foot|toe_?base|toe_?end))$/i;

function captureMeta(root) {
  root.updateMatrixWorld(true);
  const bones = new Map();
  let hipY = 0, minY = Infinity, foundHips = false;
  root.traverse((o) => {
    if (o.isMesh) return;
    const key = canonicalBone(o.name || "");
    if (!o.isBone && !HUMANOID_JOINT_RE.test(key)) return;
    if (!key || bones.has(key)) return;
    const worldQuat = new Quaternion();
    const parentWorldQuat = new Quaternion();
    const parentWorldScale = new Vector3(1, 1, 1);
    const wp = new Vector3();
    o.getWorldQuaternion(worldQuat);
    if (o.parent) {
      o.parent.getWorldQuaternion(parentWorldQuat);
      o.parent.getWorldScale(parentWorldScale);
    }
    o.getWorldPosition(wp);
    if (wp.y < minY) minY = wp.y;
    if (key === "hips") { hipY = wp.y; foundHips = true; }
    bones.set(key, { actualName: o.name, worldQuat, parentWorldQuat, parentWorldScale, localRestPos: o.position.clone() });
  });
  return { bones, hipHeight: foundHips ? Math.max(0.05, hipY - minY) : 0.95 };
}

function retargetClip(clip, srcMeta, tgtMeta) {
  const tracks = [];
  const hipRatio = tgtMeta.hipHeight / Math.max(0.05, srcMeta.hipHeight);
  const pre = new Quaternion(), post = new Quaternion(), q = new Quaternion(), v = new Vector3(), invP = new Quaternion();
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf(".");
    if (dot <= 0) continue;
    const key = canonicalBone(track.name.slice(0, dot));
    const prop = track.name.slice(dot + 1);
    const tgt = tgtMeta.bones.get(key);
    const src = srcMeta.bones.get(key);
    if (!tgt || !src) continue;
    if (prop === "quaternion" && track.values.length >= 4) {
      const out = new Float32Array(track.values.length);
      pre.copy(tgt.parentWorldQuat).invert().multiply(src.parentWorldQuat);
      post.copy(src.worldQuat).invert().multiply(tgt.worldQuat);
      for (let i = 0; i < track.values.length; i += 4) {
        q.set(track.values[i], track.values[i + 1], track.values[i + 2], track.values[i + 3])
          .premultiply(pre).multiply(post).normalize();
        out[i] = q.x; out[i + 1] = q.y; out[i + 2] = q.z; out[i + 3] = q.w;
      }
      tracks.push(new QuaternionKeyframeTrack(`${tgt.actualName}.quaternion`, Float32Array.from(track.times), out));
    } else if (prop === "position" && key === "hips" && track.values.length >= 3) {
      const out = new Float32Array(track.values.length);
      invP.copy(tgt.parentWorldQuat).invert();
      for (let i = 0; i < track.values.length; i += 3) {
        v.set(track.values[i] - src.localRestPos.x, track.values[i + 1] - src.localRestPos.y, track.values[i + 2] - src.localRestPos.z);
        v.multiply(src.parentWorldScale).applyQuaternion(src.parentWorldQuat).multiplyScalar(hipRatio).applyQuaternion(invP);
        out[i] = tgt.localRestPos.x + v.x / tgt.parentWorldScale.x;
        out[i + 1] = tgt.localRestPos.y + v.y / tgt.parentWorldScale.y;
        out[i + 2] = tgt.localRestPos.z + v.z / tgt.parentWorldScale.z;
      }
      tracks.push(new VectorKeyframeTrack(`${tgt.actualName}.position`, Float32Array.from(track.times), out));
    }
  }
  return new AnimationClip(clip.name, clip.duration, tracks);
}

async function verifyOwnerGlb() {
  const { scene, animations: embedded, bytes, textures } = await load("Andy_Von_Doom.glb");
  assert.equal(embedded.length, 0, "Andy_Von_Doom.glb: no debe llevar clips embebidos");
  const skins = [];
  let triangles = 0;
  const bones = new Set();
  scene.traverse((node) => {
    if (node.isSkinnedMesh) {
      skins.push(node);
      const geo = node.geometry;
      triangles += geo.index ? geo.index.count / 3 : geo.getAttribute("position").count / 3;
    }
    if (node.isBone) {
      assert.ok(node.name && !/^mixamorig/i.test(node.name), "Andy_Von_Doom.glb: prefijo Mixamo en " + node.name);
      bones.add(node.name);
    }
  });
  assert.ok(skins.length > 0 && bones.size >= 25, "Andy_Von_Doom.glb: faltan skin o huesos");
  for (const required of ["Hips", "Head", "LeftForeArm", "LeftHand", "RightForeArm", "RightHand", "LeftFoot", "LeftToeBase"]) {
    assert.ok(bones.has(required), "Andy_Von_Doom.glb: falta hueso " + required);
  }
  scene.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(scene, true);
  const height = bounds.max.y - bounds.min.y;
  assert.ok(Math.abs(height - 1.76) <= 0.01, `Andy_Von_Doom.glb: altura ${height.toFixed(4)} m (esperado 1.76 m)`);
  assert.ok(Math.abs(bounds.min.y) <= 0.01, `Andy_Von_Doom.glb: base fuera del suelo (${bounds.min.y.toFixed(4)} m)`);

  const srcMeta = captureMeta(animationRig);
  const tgtMeta = captureMeta(scene);
  const mixer = new AnimationMixer(scene);
  const poseChecks = [
    "Idle", "Sitting_Idle", "Running", "Crouching Idle", "Dodging Back",
    "Standing 1H Magic Attack 01", "Standing 2H Magic Attack 03", "Standing 2H Magic Area Attack 02",
  ];
  const poseReport = {};
  for (const clipName of poseChecks) {
    const raw = animations.find((a) => a.name === clipName);
    assert.ok(raw, "Falta clip " + clipName);
    const clip = retargetClip(raw, srcMeta, tgtMeta);
    const action = mixer.clipAction(clip).reset().play();
    mixer.update(clip.duration * 0.5);
    scene.updateMatrixWorld(true);
    for (const mesh of skins) {
      mesh.skeleton.update();
      assert.ok(mesh.skeleton.boneMatrices.every(Number.isFinite), "Andy_Von_Doom.glb: " + clipName);
    }
    const hipsPos = scene.getObjectByName("Hips").getWorldPosition(new Vector3());
    const headPos = scene.getObjectByName("Head").getWorldPosition(new Vector3());
    const footPos = scene.getObjectByName("LeftFoot").getWorldPosition(new Vector3());
    const toePos = scene.getObjectByName("LeftToeBase").getWorldPosition(new Vector3());
    poseReport[clipName] = {
      hipsY: Number(hipsPos.y.toFixed(3)),
      headY: Number(headPos.y.toFixed(3)),
      footY: Number(footPos.y.toFixed(3)),
      toeForward: Number((toePos.z - footPos.z).toFixed(3)),
    };
    assert.ok(headPos.y > hipsPos.y + 0.25, `Andy_Von_Doom.glb ${clipName}: cabeza debajo de cadera`);
    assert.ok(toePos.z > footPos.z, `Andy_Von_Doom.glb ${clipName}: pies orientados al revés`);
    if (clipName === "Sitting_Idle") {
      assert.ok(hipsPos.y >= 0.45 && hipsPos.y <= 0.62, `Sitting_Idle hipsY fuera de rango: ${hipsPos.y}`);
      assert.ok(footPos.y < 0.28, `Sitting_Idle pies muy altos: ${footPos.y}`);
    }
    if (clipName === "Idle") {
      assert.ok(hipsPos.y >= 0.85 && hipsPos.y <= 1.05, `Idle hipsY fuera de rango: ${hipsPos.y}`);
      assert.ok(headPos.y >= 1.45, `Idle headY bajo: ${headPos.y}`);
      // Verificar corrección post-mixer de muñecas (+25°/+55° izq, -25°/-55° der sobre eje Y local).
      const lFore = scene.getObjectByName("LeftForeArm");
      const lHand = scene.getObjectByName("LeftHand");
      const rFore = scene.getObjectByName("RightForeArm");
      const rHand = scene.getObjectByName("RightHand");
      const qBeforeL = lHand.getWorldQuaternion(new Quaternion());
      const qBeforeR = rHand.getWorldQuaternion(new Quaternion());
      lFore.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(25)));
      lHand.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(55)));
      rFore.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(-25)));
      rHand.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(-55)));
      scene.updateMatrixWorld(true);
      const qAfterL = lHand.getWorldQuaternion(new Quaternion());
      const qAfterR = rHand.getWorldQuaternion(new Quaternion());
      const degL = MathUtils.radToDeg(qBeforeL.angleTo(qAfterL));
      const degR = MathUtils.radToDeg(qBeforeR.angleTo(qAfterR));
      assert.ok(degL >= 75 && degL <= 85, `Muñeca izquierda rotación inesperada: ${degL.toFixed(1)}°`);
      assert.ok(degR >= 75 && degR <= 85, `Muñeca derecha rotación inesperada: ${degR.toFixed(1)}°`);
      poseReport.wristCorrectionDeg = { left: Number(degL.toFixed(1)), right: Number(degR.toFixed(1)) };
    }
    action.stop();
  }
  mixer.uncacheRoot(scene);
  return {
    modelo: "Andy_Von_Doom.glb",
    bytes,
    MiB: Number((bytes / (1024 * 1024)).toFixed(2)),
    MB: Number((bytes / 1_000_000).toFixed(2)),
    triangulos: Math.round(triangles),
    altura_m: Number(height.toFixed(4)),
    huesos: bones.size,
    texturas: textures,
    poses: poseReport,
  };
}

process.stdout.write(`animations.glb: ${clipBytes} bytes, ${animations.length} clips, ${joints.size} huesos.\n`);
if (ownerOnly) {
  const ownerSummary = await verifyOwnerGlb();
  console.log(JSON.stringify(ownerSummary, null, 2));
  process.stdout.write("PASS: Andy_Von_Doom.glb verificado (escala, poses clave y muñecas).\n");
} else if (cacheOnly) {
  if (existsSync(new URL("characters/alex.glb", models))) await verifyCharacter("alex");
  process.stdout.write("PASS: caché de animaciones compatible.\n");
} else {
  const rows = [];
  for (const name of characters) rows.push(await verifyCharacter(name));
  console.table(rows);
  if (existsSync(new URL("Andy_Von_Doom.glb", models))) {
    const ownerSummary = await verifyOwnerGlb();
    console.log("Andy_Von_Doom.glb:", JSON.stringify(ownerSummary));
  }
  const renders = ["leonard", "roth", ...Object.keys(heights)];
  for (const name of renders) {
    const file = name + ".png";
    assert.deepEqual(pngSize(await readFile(new URL(file, previews))), [768, 768], file);
  }
  process.stdout.write(`PASS: ${joints.size} huesos comunes, ${characters.length} × ${animations.length} clips en Three.js, ${renders.length} PNG de 768×768.\n`);
}
