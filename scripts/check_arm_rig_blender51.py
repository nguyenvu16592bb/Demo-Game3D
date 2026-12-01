"""Check the arm rig in a .blend (Blender 5.1) — Auto Rig Pro Gen AI.

Read-only diagnostic (never writes the file): for each arm bone it
reports the measured roll, the elbow hinge-axis alignment, the elbow
offset from the shoulder->wrist line, the elbow interior angle, the
arm skin-weight stats, and a 90 deg elbow-bend test (wrist travel
forward vs lateral + mesh displacement). With --joints it also reports
the per-bone head error in mm against the measured joints JSON.

  blender --background FILE.blend --python check_arm_rig_blender51.py \
      -- [--joints joints.json]

Reference values (nhanvat2_rig.blend, 21 bones, Blender Z-up):
  original : rolls 0.0 deg, hinge dot ~0.86-0.93 (FAIL), elbow offset
             15.8 mm inward, 90 deg bend lateral drift ~53 mm.
  armfix   : rolls LeftArm -7.6 / LeftForeArm -19.7 deg (mirrored
             right), hinge dot 1.0000 (PASS), drift smaller.
  armfix2  : elbow moved outward; rolls LeftArm -19.5 /
             LeftForeArm -7.5 deg, hinge dot 1.0000.
  armfix3  : elbow offset 0.00 mm, 90 deg bend lateral drift 0.00 mm,
             hinge dot 1.0000, forearm roll 0.0 deg, interior 180.0 deg.

Thresholds: hinge dot >= 0.9995 PASS (armfix3 lesson: 0.99 still left
19 mm of lateral drift on a 90 deg bend); elbow offset <= 2 mm PASS;
90 deg bend lateral drift <= 5 mm PASS. The script exits 0 and reports
PASS/FAIL per check in the JSON summary — it never fails silently.
Run with Blender 5.1 headless; py_compile-clean, no network.
"""

import json
import math
import sys

import bpy
from mathutils import Vector

FWD = Vector((0.0, -1.0, 0.0))  # character faces -Y in Blender
HINGE_MIN_DOT = 0.9995
ELBOW_MAX_OFF_MM = 2.0
BEND_MAX_LATERAL_MM = 5.0
ARM_SLOTS = [
    ("LeftArm", ("LeftArm", "UpperArm_L")),
    ("LeftForeArm", ("LeftForeArm", "ForeArm_L")),
    ("LeftHand", ("LeftHand", "Hand_L")),
    ("RightArm", ("RightArm", "UpperArm_R")),
    ("RightForeArm", ("RightForeArm", "ForeArm_R")),
    ("RightHand", ("RightHand", "Hand_R")),
]


def parse_args(argv):
    args = {"joints": None, "blend": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--joints" and i + 1 < len(argv):
            args["joints"] = argv[i + 1]; i += 2
        elif a == "--blend" and i + 1 < len(argv):
            args["blend"] = argv[i + 1]; i += 2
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


def hinge_target(head, tail):
    yb = (Vector(tail) - Vector(head)).normalized()
    if yb.length < 1e-9:
        return None
    a = yb.cross(FWD)
    if a.length < 1e-9:
        return None
    a.normalize()
    xd = -a
    if xd.cross(yb).y < 0:
        xd = a
    return xd


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    in_path = args["blend"] or bpy.data.filepath
    if args["blend"]:
        bpy.ops.wm.open_mainfile(filepath=in_path)
    print(f"input (read-only): {in_path}")
    joints = load_joints(args["joints"]) if args["joints"] else {}
    arms = [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]
    summary = {"ok": True, "input": in_path, "armatures": len(arms),
               "bones": {}, "arms": {}, "bend_check": {}, "checks": {}}
    if not arms:
        summary["ok"] = False
        summary["error"] = "no armature in file"
        print("CHECK_JSON_BEGIN")
        print(json.dumps(summary, indent=2))
        print("CHECK_JSON_END")
        return 0
    arm = arms[0]
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    rolls = {eb.name: math.degrees(eb.roll) for eb in arm.data.edit_bones}
    heads = {eb.name: Vector(eb.head) for eb in arm.data.edit_bones}
    tails = {eb.name: Vector(eb.tail) for eb in arm.data.edit_bones}
    bpy.ops.object.mode_set(mode="OBJECT")
    for b in arm.data.bones:
        summary["bones"][b.name] = {
            "head": [round(v, 4) for v in b.head_local],
            "tail": [round(v, 4) for v in b.tail_local],
            "roll_deg": round(rolls.get(b.name, 0.0), 2),
            "parent": b.parent.name if b.parent else None,
            "length_m": round(b.length, 4),
        }
    # per-side arm detail (resolve real bone names from the slots)
    def resolve(names):
        for n in names:
            if n in heads:
                return n
        for n in names:
            for h in heads:
                if n.lower() in h.lower():
                    return h
        return None

    def local_x(name):
        b = arm.data.bones[name]
        return b.matrix_local.col[0].to_3d().normalized()

    for side in ("L", "R"):
        slots = [s for s in ARM_SLOTS if s[0].startswith("Left" if side == "L" else "Right")]
        real = {}
        for slot, names in slots:
            real[slot] = resolve(names)
        ua = real.get("LeftArm" if side == "L" else "RightArm")
        fa = real.get("LeftForeArm" if side == "L" else "RightForeArm")
        ha = real.get("LeftHand" if side == "L" else "RightHand")
        det = {"bones": real, "rolls_deg": {s: (round(rolls.get(real[s], 0.0), 2) if real[s] else None) for s in real}}
        if ua and fa:
            xd = hinge_target(heads[ua], tails[ua])
            det["hinge_dot_upper"] = round(local_x(ua).dot(xd), 4) if xd else None
            xd2 = hinge_target(heads[fa], tails[fa])
            det["hinge_dot_fore"] = round(local_x(fa).dot(xd2), 4) if xd2 else None
        if ua and fa and ha:
            s_pos, e_pos, w_pos = heads[ua], heads[fa], heads[ha]
            axis = w_pos - s_pos
            ln = axis.length
            axis_n = axis / ln if ln > 0 else axis
            proj = s_pos + axis_n * ((e_pos - s_pos).dot(axis_n))
            off = e_pos - proj
            det["elbow_offset_mm"] = round(off.length * 1000, 2)
            det["elbow_offset_dir"] = [round(v, 4) for v in off]
            v1 = (s_pos - e_pos).normalized()
            v2 = (w_pos - e_pos).normalized()
            det["elbow_interior_deg"] = round(math.degrees(v1.angle(v2)), 2)
        if joints:
            errs = {}
            for slot, names in slots:
                if not real.get(slot):
                    continue
                for key in names:
                    if key in joints:
                        errs[slot] = round((heads[real[slot]] - joints[key]).length * 1000, 1)
                        break
            det["head_err_mm_vs_measured"] = errs
        summary["arms"][side] = det
    # hinge pass/fail
    dots = []
    for side in ("L", "R"):
        for k in ("hinge_dot_upper", "hinge_dot_fore"):
            v = summary["arms"][side].get(k)
            if v is not None:
                dots.append(v)
    summary["checks"]["hinge_dot_min"] = min(dots) if dots else None
    summary["checks"]["hinge_pass"] = bool(dots) and min(dots) >= HINGE_MIN_DOT
    offs = [summary["arms"][s].get("elbow_offset_mm") for s in ("L", "R")]
    offs = [o for o in offs if o is not None]
    summary["checks"]["elbow_offset_max_mm"] = max(offs) if offs else None
    summary["checks"]["elbow_pass"] = bool(offs) and max(offs) <= ELBOW_MAX_OFF_MM
    # weight stats for arm vertex groups
    wstats = {}
    for mesh in [ob for ob in bpy.data.objects if ob.type == "MESH"]:
        for vg in mesh.vertex_groups:
            if "arm" not in vg.name.lower() and "hand" not in vg.name.lower():
                continue
            weights = []
            for v in mesh.data.vertices:
                for g in v.groups:
                    if g.group == vg.index:
                        weights.append(g.weight)
            if weights:
                wstats[f"{mesh.name}:{vg.name}"] = {
                    "verts": len(weights),
                    "max": round(max(weights), 3),
                    "mean": round(sum(weights) / len(weights), 3),
                }
    summary["arm_weight_groups"] = wstats
    # 90 deg bend test (pose is restored afterwards)
    try:
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        meshes = [ob for ob in bpy.data.objects if ob.type == "MESH"]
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

        fore = {s: summary["arms"][s]["bones"].get("LeftForeArm" if s == "L" else "RightForeArm") for s in ("L", "R")}
        hand = {s: summary["arms"][s]["bones"].get("LeftHand" if s == "L" else "RightHand") for s in ("L", "R")}
        w0 = {s: wrist(hand[s]) for s in ("L", "R")}
        for s in ("L", "R"):
            pb = arm.pose.bones.get(fore[s]) if fore[s] else None
            if pb:
                pb.rotation_mode = "XYZ"
                pb.rotation_euler = (math.radians(-90.0), 0.0, 0.0)
        bpy.context.view_layer.update()
        lats = []
        for s in ("L", "R"):
            if not hand[s] or w0[s] is None:
                continue
            d = wrist(hand[s]) - w0[s]
            summary["bend_check"][s] = {
                "forward_m": round(-d.y, 4), "lateral_m": round(abs(d.x), 4),
                "delta": [round(v, 4) for v in d],
            }
            lats.append(abs(d.x))
        if mesh and rest:
            dg = bpy.context.evaluated_depsgraph_get()
            ev = mesh.evaluated_get(dg)
            me = ev.to_mesh()
            disps = [(Vector(v.co) - r).length for v, r in zip(me.vertices, rest)]
            ev.to_mesh_clear()
            summary["bend_check"]["mesh_max_disp_m"] = round(max(disps), 4)
            summary["bend_check"]["mesh_verts_over_0.30m"] = sum(1 for d in disps if d > 0.30)
        summary["checks"]["bend_lateral_max_mm"] = round(max(lats) * 1000, 2) if lats else None
        summary["checks"]["bend_pass"] = bool(lats) and max(lats) * 1000 <= BEND_MAX_LATERAL_MM
        for s in ("L", "R"):
            pb = arm.pose.bones.get(fore[s]) if fore[s] else None
            if pb:
                pb.rotation_euler = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
    except Exception as e:  # noqa: BLE001 - bend check is diagnostic only
        summary["bend_check"]["error"] = str(e)
    print("CHECK_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("CHECK_JSON_END")
    return 0


if __name__ == "__main__":
    sys.exit(main())
