// Desde la raíz del repositorio: node scripts/blender/verify_mixamo.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { AnimationMixer, Box3, PropertyBinding, Texture } from "../../apps/client/node_modules/three/build/three.module.js";
import { GLTFLoader } from "../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js";

const models = new URL("../../apps/client/public/models/", import.meta.url);
const previews = new URL("../../assets-src/previews/", import.meta.url);
const heights = {
  francisco_genao: 1.75, werner_olmos: 1.75, virginia_mercedes_rymer: 1.68,
  rector_jimmy: 1.67, rosy_navarro: 1.67, chofer: 1.75,
};
const characters = ["alex", "james", "jody", "leonard", "louise", "megan", "roth", ...Object.keys(heights)];
const cacheOnly = process.argv.includes("--animations-only");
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
  if (file.startsWith("characters/")) {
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

process.stdout.write(`animations.glb: ${clipBytes} bytes, ${animations.length} clips, ${joints.size} huesos.\n`);
if (cacheOnly) {
  if (existsSync(new URL("characters/alex.glb", models))) await verifyCharacter("alex");
  process.stdout.write("PASS: caché de animaciones compatible.\n");
} else {
  const rows = [];
  for (const name of characters) rows.push(await verifyCharacter(name));
  console.table(rows);
  const renders = ["leonard", "roth", ...Object.keys(heights)];
  for (const name of renders) {
    const file = name + ".png";
    assert.deepEqual(pngSize(await readFile(new URL(file, previews))), [768, 768], file);
  }
  process.stdout.write(`PASS: ${joints.size} huesos comunes, ${characters.length} × ${animations.length} clips en Three.js, ${renders.length} PNG de 768×768.\n`);
}
