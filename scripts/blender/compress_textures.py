"""Recomprime las texturas PBR de Poly Haven (1K) para mantener <= 6 MB en total.
Uso: blender --background --python scripts/blender/compress_textures.py -- <texturesRoot> <folder> [<folder> ...]
"""
import bpy, os, sys

argv = sys.argv[sys.argv.index("--") + 1:]
root, folders = argv[0], argv[1:]

# nombre -> (calidad JPEG, modo de color)
SPEC = {
    "albedo.jpg": (84, "RGB"),
    "normal.jpg": (80, "RGB"),
    "roughness.jpg": (72, "BW"),
    "ao.jpg": (62, "BW"),
}

total = 0
for folder in folders:
    for name, (quality, mode) in SPEC.items():
        path = os.path.join(root, folder, name)
        if not os.path.exists(path):
            continue
        img = bpy.data.images.load(path)
        img.colorspace_settings.name = "Non-Color"
        scene = bpy.context.scene
        scene.render.image_settings.file_format = "JPEG"
        scene.render.image_settings.quality = quality
        scene.render.image_settings.color_mode = mode
        tmp = path + ".tmp.jpg"
        img.save_render(tmp, scene=scene)
        bpy.data.images.remove(img)
        os.replace(tmp, path)
        total += os.path.getsize(path)
print(f"RECOMPRESSED_TOTAL_BYTES={total}")
