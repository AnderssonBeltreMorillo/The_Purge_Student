// Desde la raíz del repositorio: node scripts/blender/verify_mixamo.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AnimationMixer, PropertyBinding, Texture } from "../../apps/client/node_modules/three/build/three.module.js";
import { GLTFLoader } from "../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js";

const models = new URL("../../apps/client/public/models/", import.meta.url);
const previews = new URL("../../assets-src/previews/", import.meta.url);
const characters = ["alex", "james", "jody", "leonard", "louise", "megan", "roth", "rector_jimmy"];
const names = [
  "Idle", "Walking", "Running", "Sitting_Idle", "Jump", "Melee_Attack", "Melee_Attack_2",
  "Jump_Attack", "Hit_Reaction", "Throw", "Pick_Up", "Dying",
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
  process.stdout.write(`${file}: ${data.length} bytes (${(data.length / 1_000_000).toFixed(6)} MB), ${sizes.length} texturas\n`);
  if (file.startsWith("characters/")) {
    assert.ok(sizes.length, file + ": sin texturas");
    assert.ok(data.length <= 3_000_000, file + ": excede el objetivo de 3 MB");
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
  return loader.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), "");
}

const { animations, scene: animationRig } = await load("animations.glb");
assert.deepEqual(animations.map((a) => a.name).sort(), [...names].sort(), "Clips compartidos");
for (const clip of animations) {
  assert.ok(clip.duration > 0 && clip.tracks.length && clip.validate(), clip.name);
}

let reference;
for (const name of characters) {
  const { scene, animations: embedded } = await load("characters/" + name + ".glb");
  assert.equal(embedded.length, 0, name + ": clips duplicados");
  assert.ok(scene.getObjectByName("Rig").matrix.equals(animationRig.getObjectByName("Rig").matrix));
  if (name === "rector_jimmy") {
    assert.ok(scene.getObjectByName("Head_Geo"));
    assert.ok(!scene.getObjectByName("Hat_Geo") && !scene.getObjectByName("Cigar_Geo"));
  }
  const bones = new Map();
  const skins = [];
  scene.traverse((node) => {
    if (node.isSkinnedMesh) skins.push(node);
    if (!node.isBone) return;
    assert.ok(node.name && !bones.has(node.name), name + ": hueso anónimo o repetido");
    assert.ok(!/^mixamorig/i.test(node.name), name + ": prefijo Mixamo en " + node.name);
    const joint = animationRig.getObjectByName(node.name);
    assert.ok(joint && joint.matrix.equals(node.matrix), name + ": pose de reposo diferente en " + node.name);
    assert.equal(node.parent.name, joint.parent.name, name + ": jerarquía diferente en " + node.name);
    bones.set(node.name, node.parent?.isBone ? node.parent.name : null);
  });
  assert.ok(skins.length && bones.size, name + ": faltan skin o huesos");
  assert.equal(bones.size, 65, name + ": número de huesos inesperado");
  assert.ok(bones.has("Hips") && bones.has("Spine"), name + ": faltan Hips o Spine");
  reference ??= bones;
  assert.deepEqual(bones, reference, name + ": jerarquía de huesos diferente");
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
}

for (const name of ["rector_jimmy", "leonard", "roth"]) {
  const file = name + ".png";
  assert.deepEqual(pngSize(await readFile(new URL(file, previews))), [768, 768], file);
}
process.stdout.write(`PASS: ${reference.size} huesos comunes, ${characters.length} × ${animations.length} clips en Three.js, 3 PNG de 768×768.\n`);
