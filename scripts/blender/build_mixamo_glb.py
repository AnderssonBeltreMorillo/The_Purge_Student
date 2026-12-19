"""Build the web models with Blender 5.3.1 (no third-party add-ons).

blender --background --factory-startup --python-exit-code 1 --python scripts/blender/build_mixamo_glb.py
Append -- --updated-only to build just the six characters with a target height.
node scripts/blender/verify_mixamo.mjs

The existing animation package is verified with Node before reuse. The
finished files replace their public counterparts only after a complete run.
"""
import argparse
import json
import math
import shutil
import struct
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np
import OpenImageIO as oiio
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "assets-src/mixamo"
PUBLIC = ROOT / "apps/client/public/models"
PREVIEWS = ROOT / "assets-src/previews"
HEIGHTS = {
    "Francisco_Genao": 1.75, "Werner_Olmos": 1.75, "Virginia_Mercedes_Rymer": 1.68,
    "Rector_Jimmy": 1.67, "Rosy_Navarro": 1.67, "Chofer": 1.75,
}
CHARACTERS = ("Alex", "James", "Jody", "Leonard", "Louise", "Megan", "Roth", *HEIGHTS)
CLIPS = (
    "Idle", "Walking", "Running", "Sitting_Idle", "Jump", "Jump_Attack",
    "Melee_Attack", "Melee_Attack_2", "Hit_Reaction", "Dying", "Pick_Up", "Throw",
    "Crouching Idle", "Crouched Walking", "Dodging Back", "Hook Punch", "Mma Kick",
    "Walking Backwards", "Injured Walk Backwards", "Walking To Dying", "Zombie Reaction Hit",
    "Standing 1H Magic Attack 01", "Standing 2H Magic Attack 03", "Standing 2H Magic Area Attack 02",
)
IGNORED_ANIMATION_FILES = frozenset({"Jump (1).fbx"})
UNIFORMS = {"Leonard": "Sweater", "Roth": "Shirt"}
TARGET = 3_000_000
WHITE = "F4F6F8"
BLUE = "0056B3"


def log(*args):
    print(*args, flush=True)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_fbx(path, animated=False):
    if not path.is_file():
        raise FileNotFoundError(path)
    before = set(bpy.data.objects)
    bpy.ops.wm.fbx_import(filepath=str(path), use_anim=animated, ignore_leaf_bones=False)
    added = set(bpy.data.objects) - before
    rig, = [o for o in added if o.type == "ARMATURE"]
    meshes = sorted((o for o in added if o.type == "MESH"), key=lambda o: o.name)
    return rig, meshes


def basename(name):
    return name.rsplit(":", 1)[-1]


def inspect(path, rig, meshes):
    prefixes = sorted({b.name.removesuffix(basename(b.name)) for b in rig.data.bones})
    log(f"\n[FBX] {path.name}: {len(rig.data.bones)} bones; prefixes={prefixes}")
    log("  meshes:", [(o.name, len(o.data.vertices)) for o in meshes])
    log("  materials:", sorted({m.name for o in meshes for m in o.data.materials}))
    images = {n.image for m in bpy.data.materials if m.node_tree
              for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image}
    log("  textures:", sorted(f"{im.name} {im.size[0]}x{im.size[1]}" for im in images))


def base_image(mat):
    if not mat or not mat.node_tree:
        return None
    for shader in mat.node_tree.nodes:
        if shader.type == "BSDF_PRINCIPLED":
            for link in shader.inputs["Base Color"].links:
                image = getattr(link.from_node, "image", None)
                if image and all(image.size):
                    return image
    return None


def restore_textures(path, objects):
    """Recover the base-color material, never substitute an unrigged raw mesh."""
    missing = [o for o in objects if not o.data.materials or
               any(base_image(m) is None for m in o.data.materials) or not o.data.uv_layers]
    if not missing:
        return
    backup = SOURCE / "raw" / path.name
    if not backup.is_file():
        raise FileNotFoundError(f"Missing albedo or UVs on {path.name}; no {backup}")
    before = set(bpy.data.objects)
    bpy.ops.wm.fbx_import(filepath=str(backup), use_anim=False)
    added = set(bpy.data.objects) - before
    sources = [o for o in added if o.type == "MESH"]
    for obj in missing:
        matches = [o for o in sources if o.name.removesuffix(".001") == obj.name]
        if len(objects) == len(sources) == 1:
            matches = sources
        if len(matches) != 1:
            raise ValueError(f"{backup}: ambiguous backup for {obj.name}")
        raw = matches[0].data
        mesh = obj.data
        if not mesh.uv_layers:
            if (not raw.uv_layers or len(mesh.vertices) != len(raw.vertices) or
                    [l.vertex_index for l in mesh.loops] != [l.vertex_index for l in raw.loops]):
                raise ValueError(f"{obj.name}: cannot safely transfer raw UV layout")
            layer = mesh.uv_layers.new(name="UVMap")
            for target, source in zip(layer.uv, raw.uv_layers.active.uv):
                target.vector = source.vector
        if not mesh.materials and len(raw.materials) == 1:
            mesh.materials.append(raw.materials[0])
        if not mesh.materials or len(mesh.materials) != len(raw.materials):
            raise ValueError(f"{obj.name}: incompatible raw material slots")
        for i, mat in enumerate(mesh.materials):
            if base_image(mat) is None:
                mesh.materials[i] = raw.materials[i]
            if base_image(mesh.materials[i]) is None:
                raise ValueError(f"{backup}: missing albedo in backup")
        log("[recovered]", obj.name, backup)
    for obj in added:
        bpy.data.objects.remove(obj, do_unlink=True)


def normalize(rig):
    for bone in rig.data.bones:
        bone.name = basename(bone.name)
    rig.name = "Rig"
    return {b.name: (b.parent.name if b.parent else None, tuple(map(tuple, b.matrix_local)))
            for b in rig.data.bones}


def export(path, animated=False):
    result = bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", check_existing=False,
        export_animations=animated, export_animation_mode="ACTIONS",
        export_anim_single_armature=True, export_anim_slide_to_zero=True,
        export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=False,
        export_force_sampling=True, export_frame_range=False, export_skins=True,
        export_rest_position_armature=True, export_influence_nb=4, export_all_influences=False,
        export_morph=False, export_tangents=False, export_vertex_color="NONE",
        export_image_format="AUTO", export_jpeg_quality=82, export_image_quality=82,
        export_draco_mesh_compression_enable=False, export_meshopt_compression_enable=False,
        export_yup=True)
    if "FINISHED" not in result:
        raise RuntimeError(f"Export failed: {path}")


def read_glb(path):
    data = path.read_bytes()
    size, = struct.unpack_from("<I", data, 12)
    return json.loads(data[20:20 + size]), data[28 + size:]


def write_glb(path, doc, data):
    doc["buffers"][0]["byteLength"] = len(data)
    raw = json.dumps(doc, separators=(",", ":")).encode()
    raw += b" " * (-len(raw) % 4)
    data += b"\0" * (-len(data) % 4)
    with path.open("wb") as f:
        f.write(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(raw) + len(data), len(raw), b"JSON"))
        f.write(raw)
        f.write(struct.pack("<I4s", len(data), b"BIN\0"))
        f.write(data)


def retarget_action_to_reference(src_rig, tgt_rig, clip_name):
    """Retargets a Mixamo armature with different rest pose/bone count (e.g. 25-bone rig)
    onto the canonical 65-bone reference Rig using world-space rotation deltas and hip height ratio.
    """
    src_action = src_rig.animation_data.action
    frame_start = int(round(src_action.frame_range[0]))
    frame_end = int(round(src_action.frame_range[1]))
    if frame_end <= frame_start:
        frame_end = frame_start + 1

    # Capture world-space rest quaternions and hip heights.
    src_mw = src_rig.matrix_world.copy()
    tgt_mw = tgt_rig.matrix_world.copy()
    src_rest_q = {b.name: (src_mw @ b.matrix_local).to_quaternion().normalized() for b in src_rig.data.bones}
    tgt_rest_q = {b.name: (tgt_mw @ b.matrix_local).to_quaternion().normalized() for b in tgt_rig.data.bones}

    src_min_z = min((src_mw @ b.head_local).z for b in src_rig.data.bones)
    tgt_min_z = min((tgt_mw @ b.head_local).z for b in tgt_rig.data.bones)
    src_hips_rest_w = src_mw @ src_rig.data.bones["Hips"].head_local
    tgt_hips_rest_w = tgt_mw @ tgt_rig.data.bones["Hips"].head_local
    src_hip_h = max(0.05, src_hips_rest_w.z - src_min_z)
    tgt_hip_h = max(0.05, tgt_hips_rest_w.z - tgt_min_z)
    hip_ratio = tgt_hip_h / src_hip_h

    tgt_hips_basis_inv = (tgt_mw @ tgt_rig.data.bones["Hips"].matrix_local).to_3x3().inverted()
    tgt_rig_q = tgt_mw.to_quaternion().normalized()

    # Order target bones top-down (parent before child) so world orientation propagates cleanly.
    ordered_bones = []
    visited = set()

    def visit(bone):
        if bone.name in visited:
            return
        if bone.parent:
            visit(bone.parent)
        visited.add(bone.name)
        ordered_bones.append(bone)

    for b in tgt_rig.data.bones:
        visit(b)

    new_action = bpy.data.actions.new(name=clip_name)
    new_action.use_fake_user = True
    if not tgt_rig.animation_data:
        tgt_rig.animation_data_create()
    tgt_rig.animation_data.action = new_action

    # Reset target pose bones to quaternion mode and identity rest.
    for pb in tgt_rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)

    prev_quats = {}
    for frame in range(frame_start, frame_end + 1):
        bpy.context.scene.frame_set(frame)
        bpy.context.view_layer.update()

        src_pose_q = {
            pb.name: (src_mw @ pb.matrix).to_quaternion().normalized()
            for pb in src_rig.pose.bones
        }
        tgt_pose_w = {}

        for bone in ordered_bones:
            bname = bone.name
            pb = tgt_rig.pose.bones[bname]
            parent_name = bone.parent.name if bone.parent else None
            if parent_name:
                parent_w_q = tgt_pose_w[parent_name]
                rest_rel_q = tgt_rest_q[parent_name].inverted() @ tgt_rest_q[bname]
            else:
                parent_w_q = tgt_rig_q
                rest_rel_q = tgt_rig_q.inverted() @ tgt_rest_q[bname]
            base_w_q = (parent_w_q @ rest_rel_q).normalized()

            if bname in src_pose_q:
                delta_w = src_pose_q[bname] @ src_rest_q[bname].inverted()
                desired_w = (delta_w @ tgt_rest_q[bname]).normalized()
                local_q = (base_w_q.inverted() @ desired_w).normalized()
                prev = prev_quats.get(bname)
                if prev is not None and prev.dot(local_q) < 0.0:
                    local_q = -local_q
                prev_quats[bname] = local_q.copy()
                pb.rotation_quaternion = local_q
                pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
                tgt_pose_w[bname] = desired_w
            else:
                tgt_pose_w[bname] = base_w_q

        # Retarget root Hips world translation scaled by hip height ratio.
        src_hips_w = src_mw @ src_rig.pose.bones["Hips"].head
        delta_hips_w = (src_hips_w - src_hips_rest_w) * hip_ratio
        tgt_hips_pb = tgt_rig.pose.bones["Hips"]
        tgt_hips_pb.location = tgt_hips_basis_inv @ delta_hips_w
        tgt_hips_pb.keyframe_insert(data_path="location", frame=frame)

    return new_action


def animations(path):
    clear()
    reference = None
    ref_rig = None
    for name in CLIPS:
        filename = name + ".fbx"
        if filename in IGNORED_ANIMATION_FILES:
            continue
        source = SOURCE / "animations" / filename
        rig, meshes = load_fbx(source, True)
        inspect(source, rig, meshes)
        for o in meshes:
            bpy.data.objects.remove(o, do_unlink=True)
        layout = normalize(rig)
        if reference is None:
            reference = layout
            ref_rig = rig
            action = rig.animation_data.action
            action.name = name
            action.use_fake_user = True
        elif layout == reference:
            action = rig.animation_data.action
            action.name = name
            action.use_fake_user = True
            bpy.data.objects.remove(rig, do_unlink=True)
        else:
            log(f"  [retarget] {name} ({len(layout)} bones -> {len(reference)} bones)")
            old_act = rig.animation_data.action if rig.animation_data else None
            retarget_action_to_reference(rig, ref_rig, name)
            bpy.data.objects.remove(rig, do_unlink=True)
            if old_act and old_act.name not in CLIPS:
                bpy.data.actions.remove(old_act, do_unlink=True)
    if ref_rig is None:
        raise RuntimeError("No reference rig loaded")
    for act in list(bpy.data.actions):
        if act.name not in CLIPS:
            bpy.data.actions.remove(act, do_unlink=True)
    ref_rig.name = "Rig"
    # Bind Idle as the active rest action on the single exported Rig.
    if ref_rig.animation_data and "Idle" in bpy.data.actions:
        ref_rig.animation_data.action = bpy.data.actions["Idle"]
    export(path, animated=True)
    doc, data = read_glb(path)
    exported_names = sorted(a["name"] for a in doc["animations"])
    if exported_names != sorted(CLIPS):
        missing = sorted(set(CLIPS) - set(exported_names))
        extra = sorted(set(exported_names) - set(CLIPS))
        raise RuntimeError(f"Incomplete action export: missing={missing} extra={extra}")
    # Armature-only file: keep bone rotations and root motion. Discard the
    # constant scale and joint offset samples, plus the unreferenced skin.
    doc.pop("skins", None)
    new_accessors, new_views, index, binary = [], [], {}, bytearray()

    def retain(old):
        if old not in index:
            a = doc["accessors"][old].copy()
            v = doc["bufferViews"][a["bufferView"]].copy()
            start = v.get("byteOffset", 0)
            binary.extend(b"\0" * (-len(binary) % 4))
            v["byteOffset"] = len(binary)
            binary.extend(data[start:start + v["byteLength"]])
            a["bufferView"] = len(new_views)
            new_views.append(v)
            index[old] = len(new_accessors)
            new_accessors.append(a)
        return index[old]

    for clip in doc["animations"]:
        channels, samplers = [], []
        for ch in clip["channels"]:
            target = ch["target"]
            bone = doc["nodes"][target["node"]]["name"]
            if target["path"] != "rotation" and not (target["path"] == "translation" and bone == "Hips"):
                continue
            sampler = clip["samplers"][ch["sampler"]].copy()
            for k in ("input", "output"):
                sampler[k] = retain(sampler[k])
            ch["sampler"] = len(samplers)
            channels.append(ch)
            samplers.append(sampler)
        clip.update(channels=channels, samplers=samplers)
        log("  [clip]", clip["name"], len(channels), "tracks")
    doc.update(bufferViews=new_views, accessors=new_accessors)
    write_glb(path, doc, binary)
    return reference


def geometry_points(obj):
    return np.array([(obj.matrix_world @ v.co)[:] for v in obj.data.vertices])


def remap_groups(obj, canonical):
    # The Boss's eye weights follow the head; Neck1 follows Neck.
    aliases = {"LeftEye": "Head", "RightEye": "Head", "Neck1": "Neck"}
    for group in list(obj.vertex_groups):
        name = basename(group.name)
        if name in aliases:
            continue
        if name not in canonical:
            raise ValueError(f"{obj.name}: unknown joint {group.name}")
        group.name = name
    for group in list(obj.vertex_groups):
        dest = aliases.get(basename(group.name))
        if dest:
            target = obj.vertex_groups.get(dest) or obj.vertex_groups.new(name=dest)
            weights = [(v.index, g.weight) for v in obj.data.vertices for g in v.groups
                       if g.group == group.index and g.weight > 0]
            for vertex, weight in weights:
                target.add([vertex], weight, "ADD")
            obj.vertex_groups.remove(group)


def anchors(rig):
    return {basename(b.name): np.array(rig.matrix_world @ b.head_local) for b in rig.data.bones}


def fit_to_rig(points, src, dst):
    """Continuous T-pose warp shared across clothing, skin and hair.
    Match anchors rather than applying different offsets at clothing seams.
    Keep facial proportions rigid above the neck and preserve the fingers.
    """
    x, _, z = points.T
    trunk = ("Hips", "Spine", "Spine1", "Spine2", "Neck", "Head")

    def offsets(names, coord, values, sign=1):
        delta = np.array([dst[k] - src[k] for k in names])
        return np.column_stack([np.interp(values, [sign * src[k][coord] for k in names], col)
                                for col in delta.T])

    def ramp(a, b, value):
        u = np.clip((value - a) / (b - a), 0, 1)
        return (u * u * (3 - 2 * u))[:, None]

    shift = offsets(trunk, 2, z)
    for side, sign in (("Left", 1), ("Right", -1)):
        leg = [side + n for n in ("Foot", "Leg", "UpLeg")] + ["Hips"]
        influence = ramp(0, .06, sign * x) * ramp(src["Hips"][2], src[leg[1]][2], z)
        shift += influence * (offsets(leg, 2, z) - shift)
        arm = [side + n for n in ("Arm", "ForeArm", "Hand")]
        influence = ramp(.13, .34, sign * x) * ramp(src["Spine1"][2], src["Spine2"][2], z)
        shift += influence * (offsets(arm, 0, sign * x, sign) - shift)
    return points + shift


def transplant(name, old, objects, layout):
    # Tripo FBXs have a horizontal A-pose as bind pose. Mixamo's first
    # evaluated frame supplies both the upright T-pose and matching joints.
    posed = name in HEIGHTS and name != "Chofer"
    if posed:
        bpy.context.scene.frame_set(1)
        graph = bpy.context.evaluated_depsgraph_get()
        src = {basename(b.name): np.array(old.matrix_world @ b.head) for b in old.pose.bones}
        if src["Head"][2] <= src["Hips"][2] or abs(src["LeftHand"][2] - src["LeftArm"][2]) > .05:
            raise ValueError(f"{name}: expected an upright T-pose at frame 1")
        evaluated = {o: bpy.data.meshes.new_from_object(
            o.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph) for o in objects}
        for obj, mesh in evaluated.items():
            obj.data = mesh
            obj.animation_data_clear()
        # Fit in the canonical rig's units before the final world-space scaling.
        base = np.vstack([geometry_points(o) for o in objects])
        span = np.ptp(base[:, 2])
    else:
        src = anchors(old)
    rig, _ = load_fbx(SOURCE / "animations/Idle.fbx")
    old.name = "SourceRig"
    if normalize(rig) != layout:
        raise ValueError("Rig differs from animation bind pose")
    dst = anchors(rig)
    if posed:
        scale = dst["HeadTop_End"][2] / span
        src = {joint: point * scale for joint, point in src.items()}
    for o in objects:
        remap_groups(o, layout)
        points = geometry_points(o)
        if posed:
            points *= scale
        if name == "Roth" and o.name.endswith("_Shirt"):
            # Extend both rolled sleeves to the actual wrist anchor.
            for side, sign in (("Left", 1), ("Right", -1)):
                u = sign * points[:, 0]
                elbow = src[side + "ForeArm"][0] * sign
                wrist = src[side + "Hand"][0] * sign
                t = np.clip((u - elbow) / (u.max() - elbow), 0, 1)
                points[:, 0] += sign * t * (wrist - .008 - u.max())
        points = fit_to_rig(points, src, dst)
        inv = np.array(rig.matrix_world.inverted())
        local = points @ inv[:3, :3].T + inv[:3, 3]
        o.data.vertices.foreach_set("co", local.astype(np.float32).ravel())
        o.data.update()
        o.parent = rig
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Identity(4)
        for mod in o.modifiers:
            if mod.type == "ARMATURE":
                mod.object = rig
        while len(o.data.uv_layers) > 1:
            o.data.uv_layers.remove(o.data.uv_layers[-1])
        o.name = basename(o.name)
        o.data.name = o.name
    bpy.data.objects.remove(old, do_unlink=True)
    for o in list(bpy.context.scene.objects):
        if o.type == "EMPTY" and not o.children:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.update()
    return rig

def rgb(hex_string):
    return np.array(list(bytes.fromhex(hex_string)), dtype=np.float32)


def linear(hex_string):
    c = rgb(hex_string) / 255
    return (*np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4), 1.0)


def material(name, color=WHITE, image=None):
    mat = bpy.data.materials.new(name)
    tree = mat.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = linear(color)
    shader.inputs["Roughness"].default_value = .76
    if image:
        tex = tree.nodes.new("ShaderNodeTexImage")
        tex.image = image
        tree.links.new(tex.outputs["Color"], shader.inputs["Base Color"])
        if image.file_format == "PNG":
            tree.links.new(tex.outputs["Alpha"], shader.inputs["Alpha"])
    return mat


def save_texture(path, pixels):
    pixels = np.ascontiguousarray(np.clip(pixels + .5, 0, 255), dtype=np.uint8)
    h, w, channels = pixels.shape
    spec = oiio.ImageSpec(w, h, channels, oiio.UINT8)
    spec.attribute("CompressionQuality", 82)
    spec.attribute("oiio:UnassociatedAlpha", 1)
    out = oiio.ImageOutput.create(str(path))
    if not out.open(str(path), spec) or not out.write_image(pixels):
        raise RuntimeError(out.geterror())
    out.close()
    return bpy.data.images.load(str(path), check_existing=False)


def diffuse(image, folder, opaque_limit, alpha_limit):
    # The FBX embeds byte PNGs. Blender 5.3 exposes those bytes in their
    # original sRGB transfer function; applying another gamma washes faces out.
    width, height = image.size
    limit = opaque_limit
    ratio = min(1, limit / max(width, height))
    w, h = round(width * ratio), round(height * ratio)
    image.scale(w, h)
    pixels = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(h, w, 4)[::-1]
    colors = pixels[:, :, :3]
    transparent = np.min(pixels[:, :, 3]) < .998
    if transparent and max(w, h) > alpha_limit:
        return diffuse(image, folder, alpha_limit, alpha_limit)
    if transparent:
        colors = np.dstack((colors, pixels[:, :, 3]))
    path = folder / (Path(image.name).stem + (".png" if transparent else ".jpg"))
    log("  [albedo]", path.name, w, h)
    return save_texture(path, colors * 255)


def pocket_art(x, z, shirt_x):
    """Coordinates in meters relative to the left pectoral, viewed from -Y."""
    paint = np.full(x.shape + (3,), rgb(WHITE), dtype=np.float32)
    # Placket, two thin rows of stitches and pearl buttons.
    seam = (z > -.338) & (z < .127)
    paint[(abs(shirt_x) < .013) & seam] = rgb("E7EBF1")
    paint[(abs(abs(shirt_x) - .012) < .0014) & seam] = rgb("B9C6D5")
    d = np.hypot(shirt_x, (z + .027) % .076 - .038)
    paint[(d < .007) & seam] = rgb("8499AC")
    paint[(d < .005) & seam] = rgb("FAFCFF")
    bottom = -.061 + .017 * np.abs(x) / .055
    inside = (np.abs(x) < .055) & (z < .051) & (z > bottom)
    paint[inside] = rgb("E6ECF2")
    edge = (np.abs(x) > .0525) | (z < bottom + .0025) | (z > .048) | (abs(z - .038) < .0013)
    paint[inside & edge] = rgb("839AB2")
    # Simple block embroidery, not an official brand image.
    u, v = x * 1000, (z - .006) * 1000
    i = (abs(u + 37) < 3.2) | ((abs(u + 37) < 8) & (abs(v) > 11))
    t = (abs(u + 15) < 3.2) | ((abs(u + 15) < 10) & (v > 10))
    l = (abs(u - 1) < 3.2) | ((abs(u - 7) < 9) & (v < -10))
    arch = abs(u - 32)
    a = (abs(arch - (8 - v * .29)) < 3.15) | ((arch < 9) & (abs(v + 4) < 2.6))
    paint[(i | t | l | a) & (abs(v) < 16)] = rgb(BLUE)
    return paint


def guayabera_art(x, z):
    # Pleated fronts and patch-pocket seams in slightly darker blue.
    base = np.full(x.shape + (3,), rgb("A9C4E4"), dtype=np.float32)
    u = abs(x)
    torso = (z < 1.39) & (z > .97)
    for offset in (.084, .096, .108, .12):
        base[torso & (abs(u - offset) < .0018)] = rgb("89ACD3")
        base[torso & (abs(u - offset - .003) < .0014)] = rgb("CADFF6")
    for top in (1.32, 1.11):
        p = abs(u - (.126 if top > 1.2 else .151))
        edge = (p < .073) & (z <= top) & (z > top - .104 + .20 * p)
        base[edge] = rgb("A4C0E1")
        seam = (p > .070) | (z < top - .101 + .20 * p) | (z > top - .004)
        base[edge & seam] = rgb("759AC2")
    base[torso & (abs(u - .018) < .002)] = rgb("7B9FC7")
    d = np.hypot(x, (z - .971) % .082 - .041)
    base[torso & (d < .009)] = rgb("6280A1")
    base[torso & (d < .007)] = rgb("EFF5FF")
    return base


def paint_front(obj, rig, folder, rector=False):
    """Rasterize the garment's real loop UVs, including reversed UV islands.

    Isolate only front chest faces in a small high-resolution texture, so
    mirrored UVs on the other half of the garment never duplicate the badge.
    """
    mesh = obj.data
    points = geometry_points(obj)
    joints = anchors(rig)
    center_x = joints["LeftArm"][0] * .43
    center_z = joints["Spine2"][2] + .016
    uv_layer = mesh.uv_layers.active.uv
    mesh.calc_loop_triangles()
    faces = set()
    for face in mesh.polygons:
        p = points[list(face.vertices)]
        if rector:
            if p[:, 1].mean() < -.11 and p[:, 2].min() < 1.40 and p[:, 2].max() > .95:
                faces.add(face.index)
            continue
        def overlaps(x1, x2, z1, z2):
            return (p[:, 0].min() < x2 and p[:, 0].max() > x1 and
                    p[:, 2].min() < z2 and p[:, 2].max() > z1)

        if p[:, 1].mean() < joints["Spine2"][1] - .045 and (
                overlaps(center_x - .064, center_x + .064, center_z - .07, center_z + .062)
                or overlaps(-.02, .02, center_z - .35, center_z + .13)):
            faces.add(face.index)
    if not faces:
        raise ValueError("No front-facing chest UVs on " + obj.name)
    loops = sorted({i for f in faces for i in mesh.polygons[f].loop_indices})
    uv = np.array([loop.vector[:] for loop in uv_layer])
    low, high = uv[loops].min(axis=0), uv[loops].max(axis=0)
    log("  [front UV]", obj.name, len(faces), "faces", low, high)
    n = 1024
    # Scale the UV crop to a dedicated tile, keeping a guard band for mipmaps.
    uv[loops] = .025 + .95 * (uv[loops] - low) / (high - low)
    canvas = np.full((n, n, 3), rgb("A9C4E4" if rector else WHITE), dtype=np.float32)
    for tri in mesh.loop_triangles:
        if tri.polygon_index not in faces:
            continue
        coords = uv[list(tri.loops)] * n - .5
        x0, y0 = np.floor(coords.min(axis=0)).astype(int)
        x1, y1 = np.ceil(coords.max(axis=0)).astype(int)
        basis = np.column_stack((coords[1] - coords[0], coords[2] - coords[0]))
        if abs(np.linalg.det(basis)) < 1e-7:
            continue
        yy, xx = np.mgrid[y0:y1+1, x0:x1+1]
        st = (np.stack([xx, yy], axis=-1) - coords[0]) @ np.linalg.inv(basis).T
        mask = (st.min(axis=2) >= -.003) & (st.sum(axis=2) <= 1.003)
        p = points[list(tri.vertices)]
        world = p[0] + st[mask] @ (p[1:] - p[0])
        canvas[yy[mask], xx[mask]] = (
            guayabera_art(world[:, 0], world[:, 2]) if rector else
            pocket_art(world[:, 0] - center_x, world[:, 2] - center_z, world[:, 0])
        )
    if not rector and np.count_nonzero(canvas[:, :, 0] == 0) < 100:
        raise RuntimeError("Badge UV projection failed: " + obj.name)
    artwork = "Chacabana" if rector else "ITLA_pocket"
    texture = save_texture(folder / (artwork + ".jpg"), canvas[::-1])
    mesh.materials.append(material(artwork, image=texture))
    for loop in loops:
        uv_layer[loop].vector = uv[loop]
    for face in faces:
        mesh.polygons[face].material_index = len(mesh.materials) - 1
    mesh.update()


def dress(name, rig, objects, folder, limits):
    fabrics = {}
    if name in UNIFORMS:
        fabrics = {UNIFORMS[name]: WHITE, "Collar": WHITE, "Pants": "1A1C20"}
    elif name == "Chofer":
        fabrics = {"Jacket_Geo": "A9C4E4", "Pants_Geo": "2B2F36"}
    cache = {}
    for obj in objects:
        mesh = obj.data
        garment = next((k for k in fabrics if obj.name == k or obj.name.endswith("_" + k)), None)
        if garment:
            mesh.materials.clear()
            mesh.materials.append(material(garment, fabrics[garment]))
            if garment == UNIFORMS.get(name):
                paint_front(obj, rig, folder)
            elif garment == "Jacket_Geo":
                paint_front(obj, rig, folder, rector=True)
            continue
        for i, mat in enumerate(list(mesh.materials)):
            source = base_image(mat)
            if source is None:
                raise ValueError(f"{obj.name}: missing color texture")
            if source not in cache:
                image = diffuse(source, folder, *limits)
                cache[source] = material(source.name.split(".")[0], image=image)
            mesh.materials[i] = cache[source]


def remove_accessories(objects):
    remove = {"Hat_Geo", "Cigar_Geo"}
    found = {basename(o.name): o for o in objects if basename(o.name) in remove}
    head, = [o for o in objects if basename(o.name) == "Head_Geo"]
    if found.keys() != remove:
        raise RuntimeError("The Boss changed: abort rather than cut the face")
    for o in found.values():
        log("  [remove]", o.name, len(o.data.vertices), "vertices; independent mesh")
        objects.remove(o)
        bpy.data.objects.remove(o, do_unlink=True)
    log("  [preserved]", head.name, len(head.data.vertices), "vertices")


def set_height(doc, data, height):
    """Normalize Y-up mesh coordinates and the skin without changing clip targets.

    With P' = M P, the inverse bind must become B' = B M^-1. Wrapping
    just the skeleton in M keeps skinned meshes at the glTF scene root.
    """
    def floats(index, width):
        accessor = doc["accessors"][index]
        view = doc["bufferViews"][accessor["bufferView"]]
        if accessor["componentType"] != 5126 or view.get("byteStride", width * 4) != width * 4:
            raise ValueError("Expected packed float data from Blender")
        offset = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return np.frombuffer(data, "<f4", count=accessor["count"] * width, offset=offset).reshape(-1, width)

    ids = {p["attributes"]["POSITION"] for m in doc["meshes"] for p in m["primitives"]}
    positions = {i: floats(i, 3) for i in ids}
    bottom = min(float(p[:, 1].min()) for p in positions.values())
    top = max(float(p[:, 1].max()) for p in positions.values())
    scale = height / (top - bottom)
    for index, p in positions.items():
        p[:, 1] -= bottom
        p *= scale
        doc["accessors"][index].update(min=p.min(axis=0).tolist(), max=p.max(axis=0).tolist())
    inverse = np.diag([1 / scale, 1 / scale, 1 / scale, 1])
    inverse[1, 3] = bottom
    for index in {skin["inverseBindMatrices"] for skin in doc["skins"]}:
        # glTF serializes matrices in column-major order.
        matrices = floats(index, 16).reshape(-1, 4, 4)
        matrices[:] = inverse.T @ matrices
    roots = doc["scenes"][doc["scene"]]["nodes"]
    rig, = [i for i in roots if doc["nodes"][i]["name"] == "Rig"]
    roots[roots.index(rig)] = len(doc["nodes"])
    doc["nodes"].append({"name": "Character", "children": [rig], "scale": [scale] * 3,
                         "translation": [0, -bottom * scale, 0]})


def compact(path, height):
    """Store skin weights as normalized bytes (core glTF, no decoder).
    Rebuild aligned views; rounding residual goes to the largest influence.
    """
    doc, data = read_glb(path)
    if height is not None:
        data = bytearray(data)
        set_height(doc, data, height)
    # Skin deformation comes from the world transforms of the joints,
    # not the mesh parent. Export skinned surfaces at scene level.
    for node in doc["nodes"]:
        if node["name"] == "Rig":
            children = node["children"]
            meshes = [i for i in children if "skin" in doc["nodes"][i]]
            doc["scenes"][doc["scene"]]["nodes"].extend(meshes)
            node["children"] = [i for i in children if i not in meshes]
    weights = {p["attributes"]["WEIGHTS_0"]: p["attributes"]["JOINTS_0"]
               for m in doc["meshes"] for p in m["primitives"]}
    changed = {}
    for idx in weights:
        a = doc["accessors"][idx]
        i = a["bufferView"]
        v = doc["bufferViews"][i]
        if a["componentType"] != 5126 or "byteStride" in v or a.get("byteOffset", 0):
            continue
        assert v["byteLength"] == 16 * a["count"]
        w = np.frombuffer(data, "<f4", count=a["count"] * 4, offset=v.get("byteOffset", 0)).reshape(-1, 4)
        assert np.allclose(w.sum(axis=1), 1, atol=.0001)
        q = np.rint(w * 255).astype(np.int32)
        q[np.arange(len(w)), w.argmax(axis=1)] += 255 - q.sum(axis=1)
        assert q.min() >= 0 and q.max() <= 255
        changed[i] = q.astype(np.uint8).tobytes()
        a.update(componentType=5121, normalized=True)
        # Quantization may have dropped a very small influence.
        joint = doc["accessors"][weights[idx]]
        j = joint["bufferView"]
        view = doc["bufferViews"][j]
        dtype = {5121: "u1", 5123: "<u2"}[joint["componentType"]]
        assert not joint.get("byteOffset") and not view.get("byteStride")
        indices = np.frombuffer(data, dtype, count=q.size, offset=view.get("byteOffset", 0)).copy()
        indices[q.ravel() == 0] = 0
        changed[j] = indices.tobytes()
    for mat in doc["materials"]:
        if mat.get("alphaMode") == "BLEND":
            mat.update(alphaMode="MASK", alphaCutoff=.38, doubleSided=True)
    result = bytearray()
    for i, view in enumerate(doc["bufferViews"]):
        result.extend(b"\0" * (-len(result) % 4))
        start = view.get("byteOffset", 0)
        blob = changed.get(i, data[start:start + view["byteLength"]])
        view.update(byteOffset=len(result), byteLength=len(blob))
        result.extend(blob)
    write_glb(path, doc, result)

def character(name, layout, path, folder):
    # Retry on a fresh import only for characters exceeding the mobile budget.
    for opaque, alpha, ratio in ((1024, 512, 1), (512, 384, 1), (512, 320, .75), (512, 320, .55)):
        clear()
        source = SOURCE / "characters" / (name + ".fbx")
        original, objects = load_fbx(source, name in HEIGHTS and name != "Chofer")
        inspect(source, original, objects)
        restore_textures(source, objects)
        if name == "Chofer":
            remove_accessories(objects)
        rig = transplant(name, original, objects, layout)
        dress(name, rig, objects, folder, (opaque, alpha))
        if ratio < 1:
            for o in objects:
                if len(o.data.vertices) < 1000 or o.name.endswith(("_Shirt", "_Sweater")):
                    continue
                modifier = o.modifiers.new("Web", "DECIMATE")
                modifier.ratio = ratio
                o.modifiers.move(len(o.modifiers) - 1, 0)
                with bpy.context.temp_override(object=o, active_object=o):
                    bpy.ops.object.modifier_apply(modifier=modifier.name)
        export(path)
        compact(path, HEIGHTS.get(name))
        log("[GLB]", path.name, path.stat().st_size, "bytes")
        if path.stat().st_size < TARGET:
            return
    raise RuntimeError(f"Over budget: {name}")


def render(path, png):
    # Re-import the exact public GLB so broken UVs or bad skin weights show up.
    clear()
    bpy.ops.import_scene.gltf(filepath=str(path))
    scene = bpy.context.scene
    rig, = [o for o in scene.objects if o.type == "ARMATURE"]
    # Lower the arms symmetrically in world space for the frontal inspection.
    for side, sign in (("Left", 1), ("Right", -1)):
        bone = rig.pose.bones[side + "Arm"]
        world = rig.matrix_world @ bone.matrix
        pivot = Matrix.Translation(world.translation)
        turn = Matrix.Rotation(sign * math.radians(61), 4, "Y")
        bone.matrix = rig.matrix_world.inverted() @ pivot @ turn @ pivot.inverted() @ world
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    meshes = [o.evaluated_get(depsgraph) for o in scene.objects if o.type == "MESH" and o.find_armature()]
    points = np.vstack([geometry_points(o) for o in meshes])
    low, high = points.min(axis=0), points.max(axis=0)
    center = (low + high) * .5
    log("[preview]", png.name, "bounds", low, high)
    bpy.ops.object.camera_add(location=(center[0], -5, center[2]), rotation=(math.pi / 2, 0, 0))
    scene.camera = bpy.context.object
    scene.camera.data.type = "ORTHO"
    scene.camera.data.ortho_scale = max((high - low)[[0, 2]]) * 1.09
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.color = (.065, .095, .14)
    tree = scene.world.node_tree
    tree.nodes.get("Background").inputs["Color"].default_value = (.055, .09, .145, 1)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.cycles.transparent_max_bounces = 16
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    for xyz, power, size in (((-2, -3, 3.4), 230, 3), ((2, -2, 2), 105, 2), ((0, 2, 3), 165, 2)):
        bpy.ops.object.light_add(type="AREA", location=xyz)
        light = bpy.context.object
        light.rotation_euler = (Vector(center) - light.location).to_track_quat("-Z", "Y").to_euler()
        light.data.energy = power
        light.data.shape = "DISK"
        light.data.size = size
    scene.render.resolution_x = scene.render.resolution_y = 768
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(png)
    bpy.ops.render.render(write_still=True)


def main():
    log("Blender", bpy.app.version_string, "Mixamo -> glTF 2.0")
    if bpy.app.version < (5, 3, 0):
        raise RuntimeError("Requires Blender 5.3+")
    parser = argparse.ArgumentParser()
    parser.add_argument("--updated-only", action="store_true", help="Build just the six height-mapped FBXs")
    parser.add_argument("--animations-only", action="store_true", help="Rebuild only animations.glb")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    selected = () if args.animations_only else (tuple(HEIGHTS) if args.updated_only else CHARACTERS)
    with TemporaryDirectory(prefix="itla-mixamo-") as work:
        work = Path(work)
        outputs = {}
        cached = PUBLIC / "animations.glb"
        verifier = Path(__file__).with_name("verify_mixamo.mjs")
        if not args.animations_only and cached.is_file() and subprocess.run(
                ["node", str(verifier), "--animations-only"], cwd=ROOT).returncode == 0:
            log("[reuse]", cached)
            clear()
            rig, _ = load_fbx(SOURCE / "animations/Idle.fbx")
            layout = normalize(rig)
        else:
            actions = work / cached.name
            layout = animations(actions)
            outputs[actions] = cached
        for name in selected:
            slug = name.lower()
            folder = work / slug
            folder.mkdir()
            path = folder / (slug + ".glb")
            character(name, layout, path, folder)
            outputs[path] = PUBLIC / "characters" / path.name
            if name in UNIFORMS or name in HEIGHTS:
                png = folder / (slug + ".png")
                render(path, png)
                outputs[png] = PREVIEWS / png.name
        clear()
        for source, destination in outputs.items():
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
            log("[done]", destination.relative_to(ROOT), destination.stat().st_size, "bytes")


if __name__ == "__main__":
    main()

