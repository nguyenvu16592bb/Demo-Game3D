"""Fix the arm rig in a .blend (Blender 5.1) — Auto Rig Pro Gen AI.

Continues / repairs the arm part of a rig: re-places arm bones from
measured joints, re-sets the elbow hinge roll, smooths the arm skin
weights, and checks the elbow bend direction. It reproduces the
armfix work on nhanvat2_rig.blend (roll LeftArm -7.6 deg, LeftForeArm
-19.7 deg, mirrored on the right, hinge dot 1.0000) — run it on the
ORIGINAL file and compare with check_arm_rig_blender51.py.

  blender --background IN.blend --python fix_arm_rig_blender51.py \
      -- [--joints joints.json] [--out OUT.blend]

Arguments (everything after `--`):
  --blend FILE    input .blend (default: the file Blender opened, i.e.
                  the one given to --background; required in practice).
  --joints FILE   joints JSON from the page (optional). When given, the
                  arm bone heads/tails (Shoulder/Arm/ForeArm/Hand, both
                  sides, Mixamo or Standard64 names) are moved to the
                  measured positions (THREE Y-up -> Blender Z-up).
                  Without it, only roll + weights + bend check run.
  --out FILE      output .blend (default: <input>-armfix.blend next to
                  the input). The input file is NEVER overwritten.

Steps (all measured, all reported as JSON):
  1. move arm bones to the measured joint positions (when --joints),
  2. hinge roll: local X of each arm bone -> elbow hinge axis
     (upper-arm dir x facing -Y), target dot >= 0.9995 (armfix3 lesson:
     0.99 still left 19 mm of lateral drift on a 90 deg bend),
  3. smooth the arm vertex groups (shoulder/upper-arm/forearm/hand,
     both sides) with vertex_group_smooth, factor 0.5, repeat 2,
     best-effort per group — failures are reported, not hidden,
  4. bend check: rotate both forearms -90 deg about local X in pose
     mode and measure wrist travel forward (-Y) vs lateral (X),
     plus max mesh vertex displacement; the pose is restored after.
Run with Blender 5.1 headless; py_compile-clean, no network.
"""

import json
import math
import os
import sys

import bpy
from mathutils import Vector

FWD = Vector((0.0, -1.0, 0.0))  # character faces -Y in Blender
HINGE_MIN_DOT = 0.9995
ARM_PATTERNS = [
    ("LeftArm", ("leftarm", "upperarm_l", "upperarm.l", "arm.l")),
    ("LeftForeArm", ("leftforearm", "forearm_l", "forearm.l", "lowerarm.l")),
    ("LeftHand", ("lefthand", "hand_l", "hand.l")),
    ("RightArm", ("rightarm", "upperarm_r", "upperarm.r", "arm.r")),
    ("RightForeArm", ("rightforearm", "forearm_r", "forearm.r", "lowerarm.r")),
    ("RightHand", ("righthand", "hand_r", "hand.r")),
]


def parse_args(argv):
    args = {"joints": None, "blend": None, "out": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--joints" and i + 1 < len(argv):
            args["joints"] = argv[i + 1]; i += 2
        elif a == "--blend" and i + 1 < len(argv):
            args["blend"] = argv[i + 1]; i += 2
        elif a == "--out" and i + 1 < len(argv):
            args["out"] = argv[i + 1]; i += 2
        else:
            i += 1
    return args


def load_joints(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    joints = data["joints"] if isinstance(data, dict) else data
    out = {}
    for j in joints:
        x, y, z = (float(v) for v in j["position"])
        out[str(j["name"])] = Vector((x, -z, y))
    return out


def match_bone(bones, key):
    low = key.lower()
    for b in bones:
        if b.name.lower() == low:
            return b
    for b in bones:
        if low in b.name.lower():
            return b
    return None


def find_arm_bones(bones):
    found = {}
    for canon, patterns in ARM_PATTERNS:
        for pat in patterns:
            b = match_bone(bones, pat)
            if b:
                found[canon] = b.name
                break
    return found


def hinge_target(eb):
    yb = (Vector(eb.tail) - Vector(eb.head)).normalized()
    if yb.length < 1e-9:
        return None
    a = yb.cross(FWD)
    if a.length < 1e-9:
        return None
    a.normalize()
    xd = -a
    if xd.cross(yb).y < 0:
        xd = a
    return xd, yb


def set_hinge_roll(eb):
    tgt = hinge_target(eb)
    if tgt is None:
        return None
    xd, yb = tgt
    x0 = eb.matrix.col[0].to_3d().normalized()
    cosang = max(-1.0, min(1.0, x0.dot(xd)))
    sinang = (x0.cross(xd)).dot(yb)
    delta = math.atan2(sinang, cosang)
    eb.roll += delta
    dot = eb.matrix.col[0].to_3d().normalized().dot(xd)
    if dot < HINGE_MIN_DOT:
        eb.roll -= 2 * delta
        dot = max(dot, eb.matrix.col[0].to_3d().normalized().dot(xd))
    return dot


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    in_path = args["blend"] or bpy.data.filepath
    if not in_path:
        print("ERROR: no input .blend (pass --blend FILE.blend)")
        return 2
    if args["blend"]:
        bpy.ops.wm.open_mainfile(filepath=in_path)
    print(f"input: {in_path}")
    joints = load_joints(args["joints"]) if args["joints"] else {}
    arms = [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]
    if not arms:
        print("ERROR: no armature in file")
        return 2
    arm = arms[0]
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    summary = {"ok": True, "input": in_path, "armature": arm.name,
               "moved": {}, "rolls_deg": {}, "hinge_dots": {},
               "weight_smooth": {}, "bend_check": {}}
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = arm.data.edit_bones
    found = find_arm_bones(list(ebones))
    summary["arm_bones"] = found
    # 1. move arm bones to measured positions (head = joint, tail = next joint)
    chain = {"L": ["LeftArm", "LeftForeArm", "LeftHand"],
             "R": ["RightArm", "RightForeArm", "RightHand"]}
    name_by_canon = {}
    for canon, real in found.items():
        name_by_canon[canon] = real
    # measured positions are keyed by the JSON joint names; try both
    # Mixamo names and Standard64 names for each chain slot.
    slot_keys = {
        "LeftArm": ["LeftArm", "UpperArm_L"], "LeftForeArm": ["LeftForeArm", "ForeArm_L"],
        "LeftHand": ["LeftHand", "Hand_L"],
        "RightArm": ["RightArm", "UpperArm_R"], "RightForeArm": ["RightForeArm", "ForeArm_R"],
        "RightHand": ["RightHand", "Hand_R"],
    }
    if joints:
        for side, slots in chain.items():
            for k, slot in enumerate(slots):
                real = name_by_canon.get(slot)
                if not real:
                    continue
                pos = None
                for key in slot_keys[slot]:
                    if key in joints:
                        pos = joints[key]
                        break
                if pos is None:
                    continue
                eb = ebones[real]
                eb.head = pos
                if k + 1 < len(slots):
                    nxt = None
                    for key in slot_keys[slots[k + 1]]:
                        if key in joints:
                            nxt = joints[key]
                            break
                    if nxt is not None:
                        eb.tail = nxt
                summary["moved"][slot] = [round(v, 4) for v in pos]
        # keep the shoulder bone's tail on the (moved) arm head
        for side, shoulder_keys, arm_slot in (
                ("L", ["LeftShoulder", "Clavicle_L"], "LeftArm"),
                ("R", ["RightShoulder", "Clavicle_R"], "RightArm")):
            arm_pos = None
            for key in slot_keys[arm_slot]:
                if key in joints:
                    arm_pos = joints[key]
                    break
            if arm_pos is None:
                continue
            for key in shoulder_keys:
                sh = ebones.get(key)
                if sh is not None:
                    sh.tail = arm_pos
                    break
    # 2. hinge roll on the 4 arm bones
    for slot in ("LeftArm", "LeftForeArm", "RightArm", "RightForeArm"):
        real = name_by_canon.get(slot)
        if not real:
            continue
        eb = ebones[real]
        dot = set_hinge_roll(eb)
        summary["hinge_dots"][slot] = None if dot is None else round(dot, 4)
        summary["rolls_deg"][slot] = round(math.degrees(eb.roll), 2)
    bpy.ops.object.mode_set(mode="OBJECT")
    # 3. smooth arm vertex groups (best-effort, reported per group).
    # vertex_group_smooth is a weight-paint operator: it only polls in
    # WEIGHT_PAINT mode with the mesh active.
    meshes = [ob for ob in bpy.data.objects if ob.type == "MESH"]
    for mesh in meshes:
        bpy.ops.object.mode_set(mode="OBJECT")
        bpy.context.view_layer.objects.active = mesh
        mesh.select_set(True)
        bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
        for slot, real in name_by_canon.items():
            gi = mesh.vertex_groups.find(real)
            if gi < 0:
                continue
            mesh.vertex_groups.active_index = gi
            try:
                bpy.ops.object.vertex_group_smooth(factor=0.5, repeat=2)
                summary["weight_smooth"][f"{mesh.name}:{real}"] = "smoothed"
            except Exception as e:  # noqa: BLE001 - operator may not exist
                summary["weight_smooth"][f"{mesh.name}:{real}"] = f"skipped: {e}"
        bpy.ops.object.mode_set(mode="OBJECT")
        mesh.select_set(False)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    # 4. bend check: forearms -90 deg about local X, measure wrist travel
    try:
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        mesh = meshes[0] if meshes else None
        rest = None
        if mesh:
            ev = mesh.evaluated_get(dg)
            me = ev.to_mesh()
            rest = [Vector(v.co) for v in me.vertices]
            ev.to_mesh_clear()

        def wrist(name):
            if not name:
                return None
            pb = arm.pose.bones.get(name)
            return arm.matrix_world @ Vector(pb.head) if pb else None

        w0 = {s: wrist(name_by_canon.get("LeftHand" if s == "L" else "RightHand"))
              for s in ("L", "R")}
        for slot in ("LeftForeArm", "RightForeArm"):
            real = name_by_canon.get(slot)
            if not real:
                continue
            pb = arm.pose.bones.get(real)
            if pb:
                pb.rotation_mode = "XYZ"
                pb.rotation_euler = (math.radians(-90.0), 0.0, 0.0)
        bpy.context.view_layer.update()
        for s in ("L", "R"):
            real = name_by_canon.get("LeftHand" if s == "L" else "RightHand")
            if not real or w0[s] is None:
                continue
            w1 = wrist(real)
            d = w1 - w0[s]
            summary["bend_check"][s] = {
                "forward_m": round(-d.y, 4), "lateral_m": round(abs(d.x), 4),
                "delta": [round(v, 4) for v in d],
            }
        if mesh and rest:
            dg = bpy.context.evaluated_depsgraph_get()
            ev = mesh.evaluated_get(dg)
            me = ev.to_mesh()
            disps = [(Vector(v.co) - r).length for v, r in zip(me.vertices, rest)]
            ev.to_mesh_clear()
            summary["bend_check"]["mesh_max_disp_m"] = round(max(disps), 4)
            summary["bend_check"]["mesh_verts_over_0.30m"] = sum(1 for d in disps if d > 0.30)
        for slot in ("LeftForeArm", "RightForeArm"):
            real = name_by_canon.get(slot)
            pb = arm.pose.bones.get(real) if real else None
            if pb:
                pb.rotation_euler = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
    except Exception as e:  # noqa: BLE001 - bend check is diagnostic only
        summary["bend_check"]["error"] = str(e)
    out = args["out"]
    if not out:
        folder = os.path.dirname(os.path.abspath(in_path))
        base = os.path.splitext(os.path.basename(in_path))[0]
        out = os.path.join(folder, base + "-armfix.blend")
    bpy.ops.wm.save_as_mainfile(filepath=out)
    summary["out"] = out
    print("FIXARM_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("FIXARM_JSON_END")
    print("SAVED COPY:", out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
