"""Rebuild an armature in Blender 5.1 from measured joints (Auto Rig Pro Gen AI).

The web page (tools/autorig-genai.html) measures landmarks from mesh
geometry and places joints; it exports a joints JSON file. This script
rebuilds that rig INSIDE Blender so the user can keep working there:

  blender --background [IN.blend] --python rebuild_rig_blender51.py \
      -- --joints joints.json [--out OUT.blend] [--armature NAME]

Arguments (everything after `--`):
  --joints FILE   joints JSON (required). Page format:
                  {"joints": [{"name": str, "parent": str|null,
                  "position": [x, y, z]}]} — positions are THREE Y-up world
                  metres; they are converted to Blender Z-up here:
                  (x, y, z) -> (x, -z, y).
                  A bare list [{"name":..., "parent":..., "position":...}]
                  is also accepted.
  --blend FILE    input .blend (optional). Without it, a new empty scene
                  is used and only the armature is built.
  --out FILE      output .blend (default: <blend>-autorig.blend next to
                  the input, or ./rebuilt-autorig.blend). The input file
                  is NEVER overwritten.
  --armature NAME name of the armature to build (default "AutoRigGenAI").
                  An existing armature with the same name is removed first.

What it does:
  * creates one bone per joint (head = measured position, tail = first
    child's head, or +0.10 m up for leaf bones),
  * sets the parent chain exactly as in the JSON (connected when the
    child head sits on the parent tail within 1 mm),
  * sets the roll of arm bones (names containing Arm/ForeArm) so the
    bone local X axis IS the elbow hinge axis (same math as the
    armfix work: hinge = upper-arm dir x facing(-Y); target dot 1.0),
    other bones keep roll 0,
  * prints a JSON summary (bone count, rolls, hinge dots, parent errors)
    and saves a COPY.

Skinning is NOT done here: the page already computes bind weights
(bindWeights) for the GLB export. In Blender, skin the mesh with
"Parent > Armature Deform > With Automatic Weights" if needed.
Run with Blender 5.1 headless; py_compile-clean, no network, no add-ons.
"""

import json
import math
import os
import sys

import bpy
from mathutils import Vector

FWD = Vector((0.0, -1.0, 0.0))  # character faces -Y in Blender


def parse_args(argv):
    args = {"joints": None, "blend": None, "out": None, "armature": "AutoRigGenAI"}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--joints" and i + 1 < len(argv):
            args["joints"] = argv[i + 1]; i += 2
        elif a == "--blend" and i + 1 < len(argv):
            args["blend"] = argv[i + 1]; i += 2
        elif a == "--out" and i + 1 < len(argv):
            args["out"] = argv[i + 1]; i += 2
        elif a == "--armature" and i + 1 < len(argv):
            args["armature"] = argv[i + 1]; i += 2
        else:
            i += 1
    return args


def load_joints(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    joints = data["joints"] if isinstance(data, dict) else data
    out = []
    for j in joints:
        # THREE Y-up (x, y, z) -> Blender Z-up (x, -z, y).
        x, y, z = (float(v) for v in j["position"])
        out.append({"name": str(j["name"]),
                    "parent": (str(j["parent"]) if j.get("parent") else None),
                    "head": Vector((x, -z, y))})
    return out


def hinge_target(eb):
    """Ideal local-X (hinge) axis for an arm bone, or None."""
    yb = (Vector(eb.tail) - Vector(eb.head)).normalized()
    if yb.length < 1e-9:
        return None
    a = yb.cross(FWD)
    if a.length < 1e-9:
        return None
    a.normalize()
    xd = -a
    zd = xd.cross(yb)
    if zd.y < 0:
        xd = a
    return xd, yb


def set_hinge_roll(eb):
    """Roll the bone so local X matches the hinge axis. Returns dot."""
    tgt = hinge_target(eb)
    if tgt is None:
        return None
    xd, yb = tgt
    x0 = eb.matrix.col[0].to_3d().normalized()
    cosang = max(-1.0, min(1.0, x0.dot(xd)))
    sinang = (x0.cross(xd)).dot(yb)
    delta = math.atan2(sinang, cosang)
    eb.roll += delta
    x1 = eb.matrix.col[0].to_3d().normalized()
    dot = x1.dot(xd)
    if dot < 0.9995:  # rotation sign was opposite; flip (armfix3 lesson)
        eb.roll -= 2 * delta
        x2 = eb.matrix.col[0].to_3d().normalized()
        dot = max(dot, x2.dot(xd))
    return dot


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    if not args["joints"]:
        print("ERROR: --joints joints.json is required")
        return 2
    joints = load_joints(args["joints"])
    print(f"joints: {len(joints)} from {args['joints']}")
    if args["blend"]:
        bpy.ops.wm.open_mainfile(filepath=args["blend"])
        print(f"opened {args['blend']}")
    elif not bpy.data.objects:
        # No file on the command line AND no --blend: start empty.
        bpy.ops.wm.read_factory_settings(use_empty=True)
        print("empty scene (no input .blend)")
    else:
        # The .blend was already opened by Blender from the command line
        # (blender --background IN.blend --python ...). Do NOT reset it:
        # read_factory_settings here used to wipe the opened mesh.
        print(f"using already-opened scene ({len(bpy.data.objects)} objects)")

    name = args["armature"]
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)
        print(f"removed existing armature {name!r}")
    arm_data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, arm_data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = arm.data.edit_bones
    children = {}
    for j in joints:
        if j["parent"]:
            children.setdefault(j["parent"], []).append(j["name"])
    created = {}
    for j in joints:
        eb = ebones.new(j["name"])
        eb.head = j["head"]
        kids = children.get(j["name"], [])
        if kids:
            # tail = first child's head (children share the parent tail)
            kid = next(x for x in joints if x["name"] == kids[0])
            eb.tail = kid["head"]
        else:
            eb.tail = j["head"] + Vector((0.0, 0.0, 0.10))
        if (eb.tail - eb.head).length < 1e-6:
            eb.tail = j["head"] + Vector((0.0, 0.0, 0.10))
        created[j["name"]] = eb
    parent_errors = []
    for j in joints:
        if not j["parent"]:
            continue
        parent = created.get(j["parent"])
        if parent is None:
            parent_errors.append(f"{j['name']}: missing parent {j['parent']!r}")
            continue
        eb = created[j["name"]]
        eb.parent = parent
        eb.use_connect = (eb.head - parent.tail).length <= 0.001
    hinge_dots = {}
    rolls_deg = {}
    for j in joints:
        low = j["name"].lower()
        if "arm" in low or "forearm" in low:
            dot = set_hinge_roll(created[j["name"]])
            hinge_dots[j["name"]] = None if dot is None else round(dot, 4)
            rolls_deg[j["name"]] = round(math.degrees(created[j["name"]].roll), 2)
    bpy.ops.object.mode_set(mode="OBJECT")
    out = args["out"]
    if not out:
        base = os.path.splitext(os.path.basename(args["blend"]))[0] if args["blend"] else "rebuilt"
        folder = os.path.dirname(os.path.abspath(args["blend"])) if args["blend"] else os.getcwd()
        out = os.path.join(folder, base + "-autorig.blend")
    bpy.ops.wm.save_as_mainfile(filepath=out)
    summary = {
        "ok": True,
        "bones": len(joints),
        "armature": name,
        "out": out,
        "parent_errors": parent_errors,
        "hinge_dots": hinge_dots,
        "rolls_deg": rolls_deg,
    }
    print("REBUILD_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("REBUILD_JSON_END")
    print("SAVED COPY:", out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
