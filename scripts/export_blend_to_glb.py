"""Export the current Blender scene to GLB.

Run this script INSIDE Blender (it needs the `bpy` module, which only
exists in Blender's own Python):

  Option A — Blender UI:
      1. Open your .blend file in Blender.
      2. Switch to the Scripting workspace.
      3. Open this file (Open) and press Run Script.

  Option B — command line (background, no UI):
      blender --background file.blend --python export_blend_to_glb.py -- out.glb

  Output path: the first argument after `--`. If omitted, the GLB is
  written next to the .blend file as `<blend-name>-from-blend.glb`.
  If the .blend has never been saved, it goes to the current folder as
  `scene-from-blend.glb`.

Why this script exists: a browser cannot read a .blend file's geometry,
rig or animation (Blender's own binary DNA format, no JS decoder). The
honest path is: export GLB/FBX from Blender, then load the exported file
with the site's GLB/FBX tools (or the FBX Auto Gen AI pipeline).

Export settings: GLB format, transforms applied, so the exported file
opens in three.js / the site's viewers with the same world placement as
in Blender.
"""

import os
import sys

import bpy


def default_output_path():
    blend_path = bpy.data.filepath
    if blend_path:
        folder = os.path.dirname(blend_path)
        base = os.path.splitext(os.path.basename(blend_path))[0]
        return os.path.join(folder, base + "-from-blend.glb")
    return os.path.join(os.getcwd(), "scene-from-blend.glb")


def parse_output_path():
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1:]
        if args:
            return args[0]
    return default_output_path()


def main():
    output_path = parse_output_path()
    bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format="GLB",
        export_apply=True,
    )
    print("Exported GLB to: " + output_path)


if __name__ == "__main__":
    main()
