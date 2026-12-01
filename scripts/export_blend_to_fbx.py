"""Export the current Blender scene to FBX.

Run this script INSIDE Blender (it needs the `bpy` module, which only
exists in Blender's own Python):

  Option A — Blender UI:
      1. Open your .blend file in Blender.
      2. Switch to the Scripting workspace.
      3. Open this file (Open) and press Run Script.

  Option B — command line (background, no UI):
      blender --background file.blend --python export_blend_to_fbx.py -- out.fbx

  Output path: the first argument after `--`. If omitted, the FBX is
  written next to the .blend file as `<blend-name>-from-blend.fbx`.
  If the .blend has never been saved, it goes to the current folder as
  `scene-from-blend.fbx`.

Why this script exists: a browser cannot read a .blend file's geometry,
rig or animation (Blender's own binary DNA format, no JS decoder). The
honest path is: export GLB/FBX from Blender, then load the exported file
with the site's FBX tools (or the FBX Auto Gen AI pipeline).

Export settings: FBX with forward -Z / up Y (three.js convention),
unit scale applied, space transform baked into the data, no extra leaf
bones, armatures + meshes only, textures copied next to the FBX
(path_mode COPY) so the FBX keeps working when moved.
"""

import os
import sys

import bpy


def default_output_path():
    blend_path = bpy.data.filepath
    if blend_path:
        folder = os.path.dirname(blend_path)
        base = os.path.splitext(os.path.basename(blend_path))[0]
        return os.path.join(folder, base + "-from-blend.fbx")
    return os.path.join(os.getcwd(), "scene-from-blend.fbx")


def parse_output_path():
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1:]
        if args:
            return args[0]
    return default_output_path()


def main():
    output_path = parse_output_path()
    bpy.ops.export_scene.fbx(
        filepath=output_path,
        axis_forward="-Z",
        axis_up="Y",
        apply_unit_scale=True,
        bake_space_transform=True,
        add_leaf_bones=False,
        object_types={"ARMATURE", "MESH"},
        path_mode="COPY",
    )
    print("Exported FBX to: " + output_path)


if __name__ == "__main__":
    main()
