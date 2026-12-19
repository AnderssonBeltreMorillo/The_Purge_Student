"""Convert and optimize the exclusive Andy_Von_Doom.fbx model to web-ready glTF 2.0 (.glb).

Usage (from repository root):
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --factory-startup --python-exit-code 1 --python scripts/blender/build_owner_glb.py

Produces apps/client/public/models/Andy_Von_Doom.glb (< 3 MB, target 1-2.5 MB) with:
- Upright Frame-1 T-pose baked as rest pose, normalized to 1.76 m height with feet at Y=0.
- Clean 25-bone Mixamo armature (prefixes stripped: Hips, Spine, ..., LeftHand, RightHand).
- Textures downscaled to <= 1024x1024 JPEG (albedo + normal + roughness properly wired).
- Safe decimation only if triangle count exceeds 25,000 (or if budget retry requires it).
- Core glTF 2.0 UNSIGNED_BYTE skin weight compaction (no Draco decoder required in browser).
"""
import argparse
import json
import shutil
import struct
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np
import OpenImageIO as oiio
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = ROOT / "assets-src/mixamo/Andy_Von_Doom.fbx"
FALLBACK_INPUT = ROOT / "apps/client/public/models/Andy_Von_Doom.fbx"
DEFAULT_OUTPUT = ROOT / "apps/client/public/models/Andy_Von_Doom.glb"

TARGET_HEIGHT_M = 1.76
MAX_TRIS_WITHOUT_DECIMATE = 25_000
MAX_BYTES = 2_800_000  # Strict budget < 3 MB (target 1.0 - 2.5 MB)


def log(*args):
    print(*args, flush=True)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def basename(name: str) -> str:
    return name.rsplit(":", 1)[-1]


def count_triangles(meshes) -> int:
    total = 0
    for obj in meshes:
        for poly in obj.data.polygons:
            total += max(0, len(poly.vertices) - 2)
    return total


def save_resized_jpeg(image, out_path: Path, max_dim: int, quality: int, colorspace: str) -> bpy.types.Image:
    w0, h0 = image.size[0], image.size[1]
    if w0 <= 0 or h0 <= 0:
        raise ValueError(f"Invalid image dimensions for {image.name}: {w0}x{h0}")
    ratio = min(1.0, max_dim / max(w0, h0))
    w, h = max(1, round(w0 * ratio)), max(1, round(h0 * ratio))
    if w != w0 or h != h0:
        image.scale(w, h)
    pixels = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    # Blender stores bottom-up rows; OpenImageIO expects top-down rows.
    rgb = pixels.reshape(h, w, 4)[::-1, :, :3]
    bytes_rgb = np.ascontiguousarray(np.clip(rgb * 255.0 + 0.5, 0, 255), dtype=np.uint8)
    spec = oiio.ImageSpec(w, h, 3, oiio.UINT8)
    spec.attribute("CompressionQuality", quality)
    out = oiio.ImageOutput.create(str(out_path))
    if not out or not out.open(str(out_path), spec) or not out.write_image(bytes_rgb):
        err = out.geterror() if out else "Could not create ImageOutput"
        raise RuntimeError(f"OIIO failed writing {out_path}: {err}")
    out.close()
    loaded = bpy.data.images.load(str(out_path), check_existing=False)
    loaded.colorspace_settings.name = colorspace
    log(f"  [tex] {out_path.name}: {w0}x{h0} -> {w}x{h} (q={quality}, {colorspace}, {out_path.stat().st_size // 1024} KB)")
    return loaded


def find_linked_image(mat, keywords):
    if not mat or not mat.node_tree:
        return None
    for node in mat.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image and all(node.image.size):
            lower = node.image.name.lower()
            if any(k in lower for k in keywords):
                return node.image
    return None


def rebuild_material(mat, folder: Path, albedo_dim: int, normal_dim: int, rough_dim: int, quality: int):
    albedo_src = find_linked_image(mat, ("basecolor", "albedo", "diffuse", "color"))
    normal_src = find_linked_image(mat, ("normal", "norm"))
    rough_src = find_linked_image(mat, ("roughness", "rough"))

    if albedo_src is None:
        raise RuntimeError(f"Material {mat.name} missing BaseColor image")

    new_mat = bpy.data.materials.new(name=mat.name + "_Web")
    new_mat.use_nodes = True
    tree = new_mat.node_tree
    tree.nodes.clear()

    out_node = tree.nodes.new("ShaderNodeOutputMaterial")
    bsdf = tree.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.72
    bsdf.inputs["Metallic"].default_value = 0.06
    tree.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    # BaseColor (opaque JPEG)
    albedo_img = save_resized_jpeg(albedo_src, folder / "andy_albedo.jpg", albedo_dim, quality, "sRGB")
    tex_albedo = tree.nodes.new("ShaderNodeTexImage")
    tex_albedo.image = albedo_img
    tree.links.new(tex_albedo.outputs["Color"], bsdf.inputs["Base Color"])

    # Roughness (JPEG Non-Color wired directly to BSDF Roughness)
    if rough_src is not None and rough_dim > 0:
        rough_img = save_resized_jpeg(rough_src, folder / "andy_roughness.jpg", rough_dim, min(82, quality), "Non-Color")
        tex_rough = tree.nodes.new("ShaderNodeTexImage")
        tex_rough.image = rough_img
        tree.links.new(tex_rough.outputs["Color"], bsdf.inputs["Roughness"])

    # Normal map (JPEG Non-Color, slightly higher quality for crisp details)
    if normal_src is not None and normal_dim > 0:
        norm_img = save_resized_jpeg(normal_src, folder / "andy_normal.jpg", normal_dim, min(88, quality + 4), "Non-Color")
        tex_norm = tree.nodes.new("ShaderNodeTexImage")
        tex_norm.image = norm_img
        norm_map = tree.nodes.new("ShaderNodeNormalMap")
        norm_map.inputs["Strength"].default_value = 1.0
        tree.links.new(tex_norm.outputs["Color"], norm_map.inputs["Color"])
        tree.links.new(norm_map.outputs["Normal"], bsdf.inputs["Normal"])

    return new_mat


def read_glb(path: Path):
    data = path.read_bytes()
    size, = struct.unpack_from("<I", data, 12)
    return json.loads(data[20:20 + size]), data[28 + size:]


def write_glb(path: Path, doc, data: bytes):
    doc["buffers"][0]["byteLength"] = len(data)
    raw = json.dumps(doc, separators=(",", ":")).encode()
    raw += b" " * (-len(raw) % 4)
    padded = bytes(data) + b"\0" * (-len(data) % 4)
    with path.open("wb") as f:
        f.write(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(raw) + len(padded), len(raw), b"JSON"))
        f.write(raw)
        f.write(struct.pack("<I4s", len(padded), b"BIN\0"))
        f.write(padded)


def compact_glb(path: Path):
    """Quantize WEIGHTS_0 float32 -> normalized uint8 (core glTF 2.0, no decoder) and hoist skinned meshes to scene root."""
    doc, data = read_glb(path)

    for node in doc["nodes"]:
        if node.get("name") == "Rig" and "children" in node:
            children = node["children"]
            skinned_meshes = [i for i in children if "skin" in doc["nodes"][i]]
            doc["scenes"][doc["scene"]]["nodes"].extend(skinned_meshes)
            node["children"] = [i for i in children if i not in skinned_meshes]

    weights_to_joints = {
        p["attributes"]["WEIGHTS_0"]: p["attributes"]["JOINTS_0"]
        for m in doc.get("meshes", [])
        for p in m.get("primitives", [])
        if "WEIGHTS_0" in p["attributes"] and "JOINTS_0" in p["attributes"]
    }
    changed = {}
    for w_idx, j_idx in weights_to_joints.items():
        a = doc["accessors"][w_idx]
        vi = a["bufferView"]
        v = doc["bufferViews"][vi]
        if a["componentType"] != 5126 or "byteStride" in v or a.get("byteOffset", 0):
            continue
        w = np.frombuffer(data, "<f4", count=a["count"] * 4, offset=v.get("byteOffset", 0)).reshape(-1, 4)
        # Normalize rows before quantization in case FBX had slight weight drift.
        sums = w.sum(axis=1, keepdims=True)
        w = np.where(sums > 1e-6, w / np.maximum(sums, 1e-6), np.array([[1, 0, 0, 0]], dtype=np.float32))
        q = np.rint(w * 255).astype(np.int32)
        q[np.arange(len(w)), w.argmax(axis=1)] += 255 - q.sum(axis=1)
        q = np.clip(q, 0, 255)
        changed[vi] = q.astype(np.uint8).tobytes()
        a.update(componentType=5121, normalized=True)

        ja = doc["accessors"][j_idx]
        ji = ja["bufferView"]
        jv = doc["bufferViews"][ji]
        dtype = {5121: "u1", 5123: "<u2"}[ja["componentType"]]
        if not ja.get("byteOffset") and not jv.get("byteStride"):
            indices = np.frombuffer(data, dtype, count=q.size, offset=jv.get("byteOffset", 0)).copy()
            indices[q.ravel() == 0] = 0
            changed[ji] = indices.tobytes()

    result = bytearray()
    for i, view in enumerate(doc["bufferViews"]):
        result.extend(b"\0" * (-len(result) % 4))
        start = view.get("byteOffset", 0)
        blob = changed.get(i, data[start:start + view["byteLength"]])
        view.update(byteOffset=len(result), byteLength=len(blob))
        result.extend(blob)

    write_glb(path, doc, result)
    return doc


def build_attempt(src_path: Path, out_path: Path, folder: Path, albedo_dim: int, normal_dim: int, rough_dim: int, quality: int, decimate_ratio: float):
    clear()
    bpy.ops.wm.fbx_import(filepath=str(src_path), use_anim=True, ignore_leaf_bones=False)
    rigs = [o for o in bpy.data.objects if o.type == "ARMATURE"]
    meshes = sorted((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: o.name)
    if len(rigs) != 1 or not meshes:
        raise RuntimeError(f"Expected 1 armature and >=1 mesh, got {len(rigs)} rigs and {len(meshes)} meshes")
    rig = rigs[0]

    # Evaluate Frame 1 upright T-pose (Tripo FBX bind pose is rotated 90 deg; Frame 1 is upright).
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    head_z = max((rig.matrix_world @ b.head).z for b in rig.pose.bones if basename(b.name) == "Head")
    hips_z = max((rig.matrix_world @ b.head).z for b in rig.pose.bones if basename(b.name) == "Hips")
    if head_z <= hips_z:
        raise RuntimeError(f"Expected upright T-pose at frame 1 (head_z={head_z}, hips_z={hips_z})")

    # Capture world-space evaluated vertices for every mesh at Frame 1.
    eval_world_pts = []
    for obj in meshes:
        ev = obj.evaluated_get(depsgraph)
        new_mesh = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=depsgraph)
        pts = np.array([(obj.matrix_world @ v.co)[:] for v in new_mesh.vertices], dtype=np.float64)
        eval_world_pts.append((obj, new_mesh, pts))

    all_pts = np.vstack([pts for _, _, pts in eval_world_pts])
    min_pt = all_pts.min(axis=0)
    max_pt = all_pts.max(axis=0)
    raw_height = float(max_pt[2] - min_pt[2])
    if raw_height < 0.05:
        raise RuntimeError(f"Invalid evaluated height: {raw_height}")

    scale = TARGET_HEIGHT_M / raw_height
    center_x = float((min_pt[0] + max_pt[0]) * 0.5)
    min_z = float(min_pt[2])
    log(f"  [pose] Frame-1 height={raw_height:.4f} m -> scale={scale:.4f} -> {TARGET_HEIGHT_M:.2f} m")

    # Apply Frame-1 pose as the Armature's new Rest Pose and clear animation data.
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    rig.animation_data_clear()
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act, do_unlink=True)

    # Bake uniform scale & ground alignment into the Armature (Identity world matrix in meters, Z-up).
    # Note: apply existing rotation/scale first so location/scale adjustments are in pure world meters.
    for obj, _, _ in eval_world_pts:
        obj.parent = None
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    rig.location = (-center_x * scale, 0.0, -min_z * scale)
    rig.scale = (scale, scale, scale)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Strip Mixamo prefixes from bones.
    for bone in rig.data.bones:
        bone.name = basename(bone.name)
    rig.name = "Rig"

    # Rebuild meshes in exact world-meter rest space matching the baked Rig.
    for obj, new_mesh, pts in eval_world_pts:
        transformed = pts.copy()
        transformed[:, 0] = (transformed[:, 0] - center_x) * scale
        transformed[:, 1] = transformed[:, 1] * scale
        transformed[:, 2] = (transformed[:, 2] - min_z) * scale
        new_mesh.vertices.foreach_set("co", transformed.astype(np.float32).ravel())
        new_mesh.update()

        old_mesh = obj.data
        obj.data = new_mesh
        if old_mesh.users == 0:
            bpy.data.meshes.remove(old_mesh)
        obj.animation_data_clear()
        obj.matrix_world = Matrix.Identity(4)
        obj.parent = rig
        obj.matrix_parent_inverse = Matrix.Identity(4)

        # Rename vertex groups to match stripped bone names.
        for vg in obj.vertex_groups:
            vg.name = basename(vg.name)

        # Ensure a single clean Armature modifier pointing to Rig.
        arm_mods = [m for m in obj.modifiers if m.type == "ARMATURE"]
        for extra in arm_mods[1:]:
            obj.modifiers.remove(extra)
        arm_mod = arm_mods[0] if arm_mods else obj.modifiers.new("Armature", "ARMATURE")
        arm_mod.object = rig

        # Keep only primary UV layer.
        while len(obj.data.uv_layers) > 1:
            obj.data.uv_layers.remove(obj.data.uv_layers[-1])

    tris_before = count_triangles(meshes)
    # Apply safe decimation only if triangles exceed 25k or if budget retry requested < 1.0.
    effective_ratio = decimate_ratio
    if tris_before > MAX_TRIS_WITHOUT_DECIMATE and effective_ratio >= 1.0:
        effective_ratio = MAX_TRIS_WITHOUT_DECIMATE / tris_before
    if effective_ratio < 0.999:
        for obj in meshes:
            mod = obj.modifiers.new("WebDecimate", "DECIMATE")
            mod.ratio = effective_ratio
            obj.modifiers.move(len(obj.modifiers) - 1, 0)
            with bpy.context.temp_override(object=obj, active_object=obj):
                bpy.ops.object.modifier_apply(modifier=mod.name)
    tris_after = count_triangles(meshes)
    verts_after = sum(len(o.data.vertices) for o in meshes)
    log(f"  [mesh] tris={tris_before} -> {tris_after}, verts={verts_after}")

    # Rebuild materials with downscaled JPEG textures (Albedo + Normal + Roughness).
    mat_cache = {}
    for obj in meshes:
        for i, mat in enumerate(list(obj.data.materials)):
            if mat is None:
                continue
            if mat not in mat_cache:
                mat_cache[mat] = rebuild_material(mat, folder, albedo_dim, normal_dim, rough_dim, quality)
            obj.data.materials[i] = mat_cache[mat]

    # Purge original 4K packed images and orphan materials.
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)

    bpy.context.view_layer.update()

    # Export clean glTF 2.0 binary (no Draco so standard Three.js GLTFLoader / useGLTF loads natively).
    result = bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        check_existing=False,
        export_animations=False,
        export_skins=True,
        export_rest_position_armature=True,
        export_influence_nb=4,
        export_all_influences=False,
        export_morph=False,
        export_tangents=False,
        export_vertex_color="NONE",
        export_image_format="JPEG",
        export_jpeg_quality=quality,
        export_image_quality=quality,
        export_draco_mesh_compression_enable=False,
        export_meshopt_compression_enable=False,
        export_yup=True,
    )
    if "FINISHED" not in result:
        raise RuntimeError(f"glTF export failed: {result}")

    doc = compact_glb(out_path)
    size_bytes = out_path.stat().st_size
    imgs_info = [
        (im.get("name", f"img_{i}"), im.get("mimeType"), doc["bufferViews"][im["bufferView"]]["byteLength"])
        for i, im in enumerate(doc.get("images", []))
    ]
    log(f"  [GLB] {size_bytes:,} bytes ({size_bytes / (1024 * 1024):.2f} MiB / {size_bytes / 1_000_000:.2f} MB) | images={imgs_info}")
    return size_bytes, tris_after, verts_after


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=None)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])

    src = args.input or (DEFAULT_INPUT if DEFAULT_INPUT.is_file() else FALLBACK_INPUT)
    if not src.is_file():
        raise FileNotFoundError(f"Andy_Von_Doom.fbx not found at {src}")
    out = args.output

    fbx_bytes = src.stat().st_size
    log(f"Blender {bpy.app.version_string} | Input: {src.relative_to(ROOT)} ({fbx_bytes / (1024 * 1024):.2f} MiB)")

    # Progressive profiles prioritizing visual fidelity while staying strictly < 3 MB (target 1-2.5 MB).
    profiles = (
        (1024, 1024, 1024, 84, 1.0),
        (1024, 1024, 512, 82, 1.0),
        (1024, 512, 512, 82, 1.0),
        (768, 512, 512, 80, 0.85),
    )

    with TemporaryDirectory(prefix="itla-owner-glb-") as tmp:
        tmp_dir = Path(tmp)
        for idx, (albedo_d, norm_d, rough_d, q, dec_ratio) in enumerate(profiles):
            attempt_dir = tmp_dir / f"attempt_{idx}"
            attempt_dir.mkdir()
            attempt_glb = attempt_dir / "Andy_Von_Doom.glb"
            log(f"\n[attempt {idx + 1}] albedo={albedo_d} normal={norm_d} rough={rough_d} q={q} decimate={dec_ratio}")
            size_bytes, tris, verts = build_attempt(src, attempt_glb, attempt_dir, albedo_d, norm_d, rough_d, q, dec_ratio)
            if size_bytes <= MAX_BYTES:
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(attempt_glb, out)
                log(
                    f"\n[DONE] {out.relative_to(ROOT)}: "
                    f"{fbx_bytes / (1024 * 1024):.2f} MiB -> {size_bytes / (1024 * 1024):.2f} MiB "
                    f"({size_bytes:,} bytes, {tris:,} tris, {verts:,} verts)"
                )
                return

    raise RuntimeError(f"Could not compress {src.name} below {MAX_BYTES} bytes")


if __name__ == "__main__":
    main()
