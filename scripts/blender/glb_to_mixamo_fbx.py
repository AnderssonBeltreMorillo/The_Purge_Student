from pathlib import Path
import bpy
from mathutils import Matrix, Vector

RAW = Path("assets-src/mixamo/raw")
OUT = Path("assets-src/mixamo/to_mixamo")
OUT.mkdir(parents=True, exist_ok=True)

for src in sorted(RAW.glob("*.glb")):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(src))
    bpy.context.view_layer.update()

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"Sin mallas en {src.name}")

    for o in meshes:
        if o.data.users > 1:
            o.data = o.data.copy()
        o.data.transform(o.matrix_world)
        o.parent = None
        o.matrix_world = Matrix.Identity(4)

    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    xs = [v.co.x for o in meshes for v in o.data.vertices]
    ys = [v.co.y for o in meshes for v in o.data.vertices]
    zs = [v.co.z for o in meshes for v in o.data.vertices]

    cx, cy, min_z = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs)
    height = max(zs) - min_z
    scale = 1.75 / height if height > 0 else 1.0
    norm = Matrix.Scale(scale, 4) @ Matrix.Translation(Vector((-cx, -cy, -min_z)))

    for o in meshes:
        o.data.transform(norm)
        o.data.update()
        if len(o.data.polygons) > 30000:
            mod = o.modifiers.new("Dec", "DECIMATE")
            mod.ratio = 30000 / len(o.data.polygons)
            with bpy.context.temp_override(object=o, active_object=o):
                bpy.ops.object.modifier_apply(modifier=mod.name)

    for img in bpy.data.images:
        if not img.packed_file:
            try:
                img.pack()
            except Exception:
                pass

    dst = OUT / (src.stem + ".fbx")
    bpy.ops.export_scene.fbx(
        filepath=str(dst),
        path_mode="COPY",
        embed_textures=True,
        use_mesh_modifiers=True,
        add_leaf_bones=False,
    )
    print("OK:", dst, dst.stat().st_size, "bytes | polys:", sum(len(o.data.polygons) for o in meshes))
