"""Auto Gen Rig AI Pro — calibrate height-ratio predictions against a REAL rig
(Blender 5.1).

Runs ONLY inside Blender 5.1 (Scripting workspace or headless). It does NOT
run in a browser and needs NO API key, NO cloud model, NO AutoClaw account.

What it does: import one ALREADY-RIGGED file (GLB / FBX / OBJ / .blend),
read every bone head position as MEASURED, predict the same joints from the
height-ratio table (HEIGHT_RATIOS / CORE_PLACEMENT, same numbers as
js/rig.js — the "old" method), and write a calibration JSON:

  {
    "tool": "autorig_calibrate_blender51", "schema": "autorig-calibration/1",
    "source": {"file", "armature", "boneCount", "height_m", "form",
               "profile", ...},
    "generated_at": "<UTC ISO>",
    "perForm": { "<formId>": { "joints": { "<role>": {
                    "bone": "<bone name>",
                    "measured": [x, y, z],      // THREE Y-up metres
                    "predicted": [x, y, z],     // THREE Y-up metres
                    "errorMm": <float> } },
                 "meanErrorMm": <float>, "maxErrorMm": <float>,
                 "maxJoint": "<role>", "n": <int> } } },
    "summary": {"meanErrorMm", "maxErrorMm", "jointsCompared": <int>}
  }

Positions are THREE Y-up metres (x, y, z), the same frame the browser
side (js/autorig-measure.js / js/autorig-place.js) uses, so the JSON can
feed a calibration table directly. The per-joint error is the honest
distance between the real bone head and the ratio prediction — it is how
the "old" ratio method scores on a real file, and how much the measured
placement improves on it (compare with the generate script's
ground-truth table).

NOTE (2026-12-01): js/autorig-calibration.js (builder 1) did not exist in
the repo when this script was written, so this schema is defined here from
the task description (per-form, per-joint {measured, predicted, errorMm}
+ metadata source). If builder 1's file lands with a different field
name, align the two then — the numbers will not change.

Usage (headless, read-only — the input file is never written):
  blender --background --python autorig_calibrate_blender51.py -- \\
      --rig RIGGED.glb [--form auto|standard|quadruped]
      [--armature NAME] --out calibration.json

Prints a JSON summary between CALIBRATE_JSON_BEGIN/END.
"""

import json
import math
import os
import sys
import time
from datetime import datetime, timezone

import bpy
from mathutils import Vector

try:
    _SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
except NameError:
    _SCRIPT_DIR = os.getcwd()
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

# Reuse: ratio table, role maps, import + body-axis helpers live in the
# generate script — imported, not copied.
from autorig_generate_rig_blender51 import (  # noqa: E402
    ROLE_TO_BONE, BIPED_ROLES, QUAD_ROLES, ratio_joint_pos,
    import_mesh, select_body_meshes, world_verts, body_axis,
    blender_to_yup)


def parse_args(argv):
    args = {"rig": None, "form": "auto", "out": None, "armature": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--rig", "--form", "--out", "--armature") and i + 1 < len(argv):
            args[a[2:]] = argv[i + 1]
            i += 2
        else:
            i += 1
    return args


def detect_profile(bone_names):
    """Which profile table matches the bone names best (by name hits)."""
    best, best_hits = "basic35", -1
    for profile, table in ROLE_TO_BONE.items():
        hits = sum(1 for b in table.values() if b in bone_names)
        # also count .L/.R and mixamorig: spellings
        alt = {n.replace("_L", ".L").replace("_R", ".R") for n in table.values()}
        hits += sum(1 for b in alt if b in bone_names)
        if hits > best_hits:
            best, best_hits = profile, hits
    return best, best_hits


def bone_to_role(bone_name, profile):
    """Resolve a real bone name to a role id (Mixamo / standard64 /
    basic35 / .L/.R / mixamorig: spellings)."""
    table = ROLE_TO_BONE[profile]
    inv = {b: r for r, b in table.items()}
    name = bone_name.replace("mixamorig:", "")
    if name in inv:
        return inv[name]
    alt = name.replace("LowerArm", "ForeArm").replace("LowerLeg", "Calf")
    alt = alt.replace("UpperLeg", "Thigh")
    alt = alt.replace(".L", "_L").replace(".R", "_R")
    if alt in inv:
        return inv[alt]
    # Stem fallback: a bone named "UpperArm.L" / "LowerArm.R" /
    # "Shoulder_L" matches no table value exactly (standard64 wants
    # "UpperArm_L", basic35 wants "LeftArm"), so resolve by stem +
    # side. Do NOT scan the quadruped table for a biped rig: it maps
    # "Shoulder_L" to "shoulderFL" (front leg), which is not a biped
    # role (measured on boss1: Shoulder.L became shoulderFL and the
    # ratio prediction fell back to the hips).
    stem = name
    for suf in (".L", ".R", "_L", "_R"):
        if stem.endswith(suf):
            stem = stem[:-2]
            break
    stem = stem.replace("LowerArm", "ForeArm").replace("LowerLeg", "Calf")
    stem = stem.replace("UpperLeg", "Thigh")
    stem = stem.replace("Left", "").replace("Right", "")
    stems = {"Shoulder": "shoulder", "Clavicle": "shoulder",
             "UpperArm": "upperArm", "Arm": "upperArm",
             "ForeArm": "foreArm", "Hand": "hand", "Wrist": "hand",
             "Thigh": "thigh", "Calf": "calf", "Foot": "foot",
             "Toe": "toe", "ToeBase": "toe",
             "Spine": "spine", "Spine01": "spine", "Spine02": "spine2",
             "Spine2": "spine2",
             # NOTE: "Spine1" is deliberately NOT mapped: a rig with
             # both Spine and Spine1 (nv2) would collapse two bones
             # onto the one "spine" role and the later bone overwrites
             # the first (measured: mean shifted 68.4 -> 67.7 mm for
             # the wrong reason). Spine1 has no role in BIPED_ROLES.
             "Chest": "chest", "UpperChest": "upperChest",
             "Neck": "neck", "Neck01": "neck", "Head": "head",
             "Hips": "hips", "Pelvis": "hips", "Root": "hips"}
    if stem in stems:
        role = stems[stem]
        if role in ("hips", "spine", "spine2", "chest", "upperChest",
                    "neck", "head"):
            return role
        side = "R" if (bone_name.endswith((".R", "_R"))
                       or bone_name.startswith("Right")) else "L"
        return role + side
    return None


def run_calibrate(args):
    t0 = time.time()
    rig_path = args["rig"]
    if not rig_path or not os.path.isfile(rig_path):
        raise ValueError("rig file not found: %s" % rig_path)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    print("[1/4] import %s (read-only)" % rig_path)
    meshes = import_mesh(rig_path)
    meshes, dropped = select_body_meshes(meshes)
    arms = [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]
    if not arms:
        raise ValueError("no armature in %s" % rig_path)
    if args["armature"]:
        arm = next((o for o in arms if o.name == args["armature"]), None)
        if arm is None:
            raise ValueError("armature %r not in file (have %s)"
                             % (args["armature"], [o.name for o in arms]))
    else:
        arm = max(arms, key=lambda o: len(o.data.bones))
    bone_names = [b.name for b in arm.data.bones]
    print("      armature %r: %d bones" % (arm.name, len(bone_names)))
    if len(arms) > 1:
        print("      note: %d armatures in file, using the largest" % len(arms))
    # ---- height + body frame from the mesh (fallback: armature bbox) ----
    pts = world_verts(meshes) if meshes else []
    if pts:
        mn = [min(p[k] for p in pts) for k in range(3)]
        mx = [max(p[k] for p in pts) for k in range(3)]
        H = mx[2] - mn[2]
        feet_z = mn[2]
        cx, cy = body_axis(pts, H, feet_z)
        frame_src = "mesh bbox (%d verts)" % len(pts)
    else:
        heads = [arm.matrix_world @ b.head_local for b in arm.data.bones]
        zs = [h.z for h in heads]
        H = max(zs) - min(zs)
        feet_z = min(zs)
        cx = sum(h.x for h in heads) / len(heads)
        cy = sum(h.y for h in heads) / len(heads)
        frame_src = "armature bbox (no mesh in file)"
    print("      height %.3f m, frame from %s" % (H, frame_src))
    # ---- form: quadruped when the body is much longer than tall ----
    long_size = 0.0
    if pts:
        mnx, mxx = min(p[0] for p in pts), max(p[0] for p in pts)
        mny, mxy = min(p[1] for p in pts), max(p[1] for p in pts)
        long_size = max(mxx - mnx, mxy - mny)
    is_quad = (long_size / H > 1.2) if H > 0 else False
    if args["form"] == "quadruped":
        is_quad = True
    elif args["form"] == "standard":
        is_quad = False
    form_id = "quadruped" if is_quad else "standard"
    profile = "quadruped26" if is_quad else detect_profile(bone_names)[0]
    print("      form=%s profile=%s (detected from bone names)"
          % (form_id, profile))
    ctx = {"H": H, "feet_z": feet_z, "cx": cx, "cy": cy,
           "shoulder_half": 0.11 * H, "hip_half": 0.06 * H}
    # refine hip/shoulder halves from the real bone heads when present
    roles = QUAD_ROLES if is_quad else BIPED_ROLES
    print("[2/4] measure %d bone heads, predict by height ratio" % len(bone_names))
    joints_out = {}
    for b in arm.data.bones:
        role = bone_to_role(b.name, profile)
        if role is None:
            continue
        hw = arm.matrix_world @ b.head_local
        measured_bl = (hw.x, hw.y, hw.z)
        pred_bl = ratio_joint_pos(b.name, profile, ctx)
        err_mm = math.dist(measured_bl, pred_bl) * 1000.0
        joints_out[role] = {
            "bone": b.name,
            "measured": [round(v, 5) for v in blender_to_yup(measured_bl)],
            "predicted": [round(v, 5) for v in blender_to_yup(pred_bl)],
            "errorMm": round(err_mm, 1),
        }
        print("      %-10s %-14s measured %s  ratio-err %7.1f mm"
              % (role, b.name, joints_out[role]["measured"],
                 joints_out[role]["errorMm"]))
    missing = [r for r in roles if r not in joints_out]
    if missing:
        print("      roles with no bone in this rig (not compared): %s" % missing)
    errs = [j["errorMm"] for j in joints_out.values()]
    mean_err = sum(errs) / len(errs) if errs else None
    max_err = max(errs) if errs else None
    max_joint = max(joints_out, key=lambda r: joints_out[r]["errorMm"]) \
        if joints_out else None
    print("[3/4] summary: n=%d mean %.1f mm max %.1f mm (%s)"
          % (len(errs), mean_err or 0.0, max_err or 0.0, max_joint))
    out_path = args["out"]
    if not out_path:
        base = os.path.splitext(os.path.basename(rig_path))[0]
        out_path = os.path.join(os.getcwd(), base + "-calibration.json")
    result = {
        "tool": "autorig_calibrate_blender51",
        "schema": "autorig-calibration/1",
        "version": "1.0.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": {"file": os.path.abspath(rig_path),
                   "basename": os.path.basename(rig_path),
                   "armature": arm.name, "boneCount": len(bone_names),
                   "height_m": round(H, 4), "form": form_id,
                   "profile": profile, "frame": frame_src,
                   "dropped_junk_meshes": dropped},
        "perForm": {form_id: {
            "joints": joints_out,
            "meanErrorMm": round(mean_err, 1) if mean_err is not None else None,
            "maxErrorMm": round(max_err, 1) if max_err is not None else None,
            "maxJoint": max_joint, "n": len(joints_out)}},
        "summary": {"meanErrorMm": round(mean_err, 1) if mean_err is not None else None,
                    "maxErrorMm": round(max_err, 1) if max_err is not None else None,
                    "jointsCompared": len(joints_out),
                    "rolesMissing": missing},
        "elapsed_s": round(time.time() - t0, 1),
    }
    print("[4/4] write %s" % out_path)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=1)
    return result


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    try:
        result = run_calibrate(args)
    except Exception as e:  # noqa: BLE001 - report, do not crash silently
        import traceback
        traceback.print_exc()
        print("CALIBRATE_JSON_BEGIN")
        print(json.dumps({"ok": False, "error": str(e),
                          "input": args.get("rig")}, indent=2))
        print("CALIBRATE_JSON_END")
        return 1
    print("CALIBRATE_JSON_BEGIN")
    print(json.dumps(result, indent=2))
    print("CALIBRATE_JSON_END")
    return 0


if __name__ == "__main__":
    sys.exit(main())
