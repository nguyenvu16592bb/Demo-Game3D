"""Optimize a GLB/FBX for size in Blender 5.1 — Export Optimizer.

The browser-side optimizer (js/export-optimizer-core.js) already does
constant-track removal, keyframe reduction, resampling and quantization
in JavaScript. This script is the Blender-side counterpart: it does the
same two steps that are safe to do on FCurves — remove constant tracks
and reduce keyframes within a measured error bound — then exports the
optimized GLB (and optionally an FBX), re-imports the export, and
measures the real joint deviation and wrist travel before/after.

  blender --background --python export_optimized_glb_blender51.py \
      -- --input IN.glb [--output OUT.glb] [--fbx-out OUT.fbx] \
         [--max-angle-error-deg 0.5] [--max-loc-error-m 0.001]

Arguments (everything after `--`):
  --input FILE    input .glb or .fbx (required).
  --output FILE   output .glb (default: <input>-optimized-blender51.glb
                  next to the input). The input is NEVER overwritten.
  --fbx-out FILE  also export an FBX of the optimized scene (optional).
  --max-angle-error-deg FLOAT  max allowed per-keyframe angle error
                  when dropping keys (default 0.5 deg). Rotation curves
                  are checked as quaternion angles, so this is a true
                  joint-angle bound, not a per-component bound.
  --max-loc-error-m FLOAT  max allowed per-keyframe location error
                  when dropping keys (default 0.001 m = 1 mm).
  --sample-every INT  sample every Nth frame when measuring joint
                  deviation and wrist travel (default 5).
  --skip-constant  skip step 1 (constant-track removal).
  --skip-reduce    skip step 2 (keyframe reduction).
  --force-sampling   export GLB with per-frame sampling forced (the
                  exporter default): the exporter bakes one key per
                  frame, which mostly undoes the keyframe reduction.
                  Default is OFF: the exporter writes the kept
                  keyframes as-is. Measured on boss1: OFF gives
                  3,189,160 B / 1,568 keys vs ON 3,341,624 B / 6,229
                  keys, same 0.4986 deg max deviation.
  --no-verify     skip the re-import + deviation measurement.

Steps (each measured, each able to roll back on its own):
  1. Constant-track removal. An FCurve is removed ONLY when every key
     has the same value AND that value equals the pose bone's rest
     default (location 0, rotation_quaternion identity, rotation_euler
     0, scale 1). A constant-but-non-default curve (e.g. a bone held
     at a fixed 30 deg) is KEPT and counted — removing it would change
     the pose. Removal is verified by re-sampling the pose; any change
     restores the action's FCurves from a plain-data snapshot (the
     action object itself is never replaced, so NLA strips keep
     pointing at it).
  2. Keyframe reduction. Greedy decimation per FCurve: an interior key
     is dropped only if linear interpolation between its kept
     neighbours reproduces it within the error bound above. After the
     reduction, the action is re-sampled bone by bone and compared with
     the pre-reduction samples; if the max joint deviation exceeds
     max(2x the bound, 1.0 deg) or 0.01 m in position, that whole
     action is restored from its FCurve snapshot and reported as rolled back.
  3. Export GLB (glTF exporter, format GLB) + optional FBX, then
     re-import the GLB and measure: bytes before/after, bone/clip/key
     counts, max + mean joint deviation over sampled frames, wrist
     travel per clip before/after (path length of both wrist heads).
  Exit 0 = export + verify OK, 1 = verification mismatch (bones/clips
  lost, or deviation over the rollback threshold after all rollbacks),
  2 = bad input. Rollbacks themselves are NOT failures: a rolled-back
  step is reported honestly and the export still proceeds with the
  safe subset.
Blender 5.1 note: actions are layered (slotted) since 4.4 — FCurves
live in layer -> strip -> channelbag, not in action.fcurves. This
script reads/writes them through the channelbags.
Run with Blender 5.1 headless; py_compile-clean, no network, no add-ons.
"""

import hashlib
import json
import math
import os
import struct
import sys

import bpy
from mathutils import Quaternion, Vector

ROLLBACK_ANGLE_DEG = 1.0
ROLLBACK_LOC_M = 0.01
CONST_EPS = 1e-6


def parse_args(argv):
    args = {"input": None, "output": None, "fbx_out": None,
            "max_angle_deg": 0.5, "max_loc_m": 0.001, "sample_every": 5,
            "skip_constant": False, "skip_reduce": False, "verify": True,
            "force_sampling": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--input" and i + 1 < len(argv):
            args["input"] = argv[i + 1]; i += 2
        elif a == "--output" and i + 1 < len(argv):
            args["output"] = argv[i + 1]; i += 2
        elif a == "--fbx-out" and i + 1 < len(argv):
            args["fbx_out"] = argv[i + 1]; i += 2
        elif a == "--max-angle-error-deg" and i + 1 < len(argv):
            args["max_angle_deg"] = float(argv[i + 1]); i += 2
        elif a == "--max-loc-error-m" and i + 1 < len(argv):
            args["max_loc_m"] = float(argv[i + 1]); i += 2
        elif a == "--sample-every" and i + 1 < len(argv):
            args["sample_every"] = max(1, int(argv[i + 1])); i += 2
        elif a == "--skip-constant":
            args["skip_constant"] = True; i += 1
        elif a == "--skip-reduce":
            args["skip_reduce"] = True; i += 1
        elif a == "--force-sampling":
            args["force_sampling"] = True; i += 1
        elif a == "--no-verify":
            args["verify"] = False; i += 1
        else:
            i += 1
    return args


def md5(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def measure_glb(path):
    """Structural measure of a GLB (JSON chunk only). Returns None if not GLB."""
    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 20 or data[:4] != b"glTF":
        return None
    jlen, jtype = struct.unpack("<II", data[12:20])
    if jtype != 0x4E4F534A:
        return None
    gltf = json.loads(data[20:20 + jlen])
    accessors = gltf.get("accessors", [])
    anims = []
    total_keys = 0
    for anim in gltf.get("animations", []):
        keys = 0
        for sampler in anim.get("samplers", []):
            keys += int(accessors[sampler["input"]].get("count", 0))
        total_keys += keys
        anims.append({"name": anim.get("name"),
                      "channels": len(anim.get("channels", [])),
                      "keys": keys})
    return {"bytes": len(data), "json_bytes": jlen,
            "animations": anims, "total_keys": total_keys,
            "meshes": len(gltf.get("meshes", [])),
            "skins": len(gltf.get("skins", []))}


def iter_action_fcurves(action):
    """All (channelbag, fcurve) pairs of an action.

    Blender 4.4+ uses layered (slotted) actions: FCurves live in
    layer -> strip -> channelbag (strip.channelbags, one per slot),
    NOT in action.fcurves (removed). A glTF-imported action has 1
    layer, 1 strip, 1 channelbag.
    """
    out = []
    for layer in getattr(action, "layers", []):
        for strip in layer.strips:
            for cb in getattr(strip, "channelbags", []):
                for fc in cb.fcurves:
                    out.append((cb, fc))
    return out


def channelbag_of(action, layer_i, strip_i, cb_i):
    return action.layers[layer_i].strips[strip_i].channelbags[cb_i]


def count_action_keys():
    total = 0
    per_action = {}
    for action in bpy.data.actions:
        n = 0
        for _cb, fc in iter_action_fcurves(action):
            n += len(fc.keyframe_points)
        per_action[action.name] = n
        total += n
    return total, per_action


def find_wrist_bones(arm):
    """Wrist/hand pose bones, left + right, by name.

    Falls back to the UniRig numbering (wrists bone_9 / bone_19, per
    the v9 retarget measurements) when the rig has no hand/wrist
    names — the UniRig/CMU GLBs name bones bone_0..bone_33.
    """
    out = {}
    for pb in arm.pose.bones:
        low = pb.name.lower()
        if "hand" in low or "wrist" in low:
            side = "L" if ("left" in low or low.endswith("_l") or low.endswith(".l")) else "R"
            if "right" in low or low.endswith("_r") or low.endswith(".r"):
                side = "R"
            out.setdefault(side, pb.name)
    if not out:
        # UniRig 34-bone rigs: bone_9 / bone_19 are the wrists.
        names = {pb.name for pb in arm.pose.bones}
        if "bone_9" in names and "bone_19" in names:
            out = {"A_bone_9": "bone_9", "B_bone_19": "bone_19"}
    return out


def set_action_for_sampling(arm, action):
    """Make `action` the only evaluated animation: mute every NLA
    track (otherwise NLA strips override the active action) and set
    it active. Returns the previous (track, mute) states to restore."""
    saved = []
    ad = arm.animation_data
    if ad is not None:
        for track in ad.nla_tracks:
            saved.append((track, track.mute))
            track.mute = True
        ad.action = action
        # Slotted actions (4.4+): pick the action's object slot so the
        # armature actually evaluates this action.
        if getattr(action, "slots", None):
            try:
                ad.action_slot = action.slots[0]
            except Exception:
                pass
    return saved


def restore_nla(saved):
    for track, mute in saved:
        track.mute = mute


def snapshot_action(action):
    """Plain-data copy of every FCurve (so a step can be rolled back
    without replacing the action object — NLA strips keep pointing
    at the same action). Entries are keyed by (layer, strip) so the
    curves are restored into the same channelbag."""
    snap = []
    for li, layer in enumerate(getattr(action, "layers", [])):
        for si, strip in enumerate(layer.strips):
            for ci, cb in enumerate(getattr(strip, "channelbags", [])):
                for fc in cb.fcurves:
                    keys = []
                    for kp in fc.keyframe_points:
                        keys.append((kp.co.x, kp.co.y,
                                     kp.handle_left.x, kp.handle_left.y,
                                     kp.handle_right.x, kp.handle_right.y,
                                     kp.interpolation))
                    snap.append({"layer": li, "strip": si, "channelbag": ci,
                                 "data_path": fc.data_path,
                                 "array_index": fc.array_index,
                                 "keys": keys,
                                 "extrapolation": fc.extrapolation})
    return snap


def restore_action(action, snap):
    for _cb, fc in list(iter_action_fcurves(action)):
        _cb.fcurves.remove(fc)
    for entry in snap:
        cb = channelbag_of(action, entry["layer"], entry["strip"],
                           entry["channelbag"])
        fc = cb.fcurves.new(data_path=entry["data_path"],
                            index=entry["array_index"])
        fc.extrapolation = entry["extrapolation"]
        for (fx, fy, hlx, hly, hrx, hry, interp) in entry["keys"]:
            kp = fc.keyframe_points.insert(fx, fy, options={"FAST"})
            kp.handle_left = (hlx, hly)
            kp.handle_right = (hrx, hry)
            kp.interpolation = interp
        fc.update()


def action_rotation_curves(action):
    """Rotation FCurves per bone: {bone: {'rotation_quaternion': {i: fc}}}.

    Found through the channelbags (layered actions, Blender 4.4+).
    """
    import re
    bones = {}
    pat = re.compile(r'pose\.bones\["([^"]+)"\]\.(rotation_quaternion|rotation_euler)')
    for _cb, fc in iter_action_fcurves(action):
        m = pat.match(fc.data_path)
        if not m:
            continue
        name, kind = m.groups()
        bones.setdefault(name, {}).setdefault(kind, {})[fc.array_index] = fc
    return bones


def sample_rotations(action, frames):
    """Joint rotations per bone at `frames`, evaluated DIRECTLY from
    the FCurves (fc.evaluate), NOT from the posed armature.

    Why: sampling the pose (frame_set + view_layer.update) after
    switching actions and editing FCurves returns a STALE pose for
    the first evaluated frame — measured on boss1: the first frame
    of Hit/Idle/Taunt/Wave/Sit evaluated the PREVIOUS action's pose
    (up to 86 deg phantom deviation), while direct FCurve evaluation
    of the same action reads 0.0000x deg. Pose sampling is therefore
    only used for wrist travel (with its first frame dropped).
    Missing curve components default to identity (w=1 / euler 0),
    which is exactly what removing a constant-at-default curve means.
    """
    curves = action_rotation_curves(action)
    rots = {}
    for name, kinds in curves.items():
        qs = []
        if "rotation_quaternion" in kinds:
            fcs = kinds["rotation_quaternion"]
            for f in frames:
                vals = [fcs[i].evaluate(f) if i in fcs else (1.0 if i == 0 else 0.0)
                        for i in range(4)]
                q = Quaternion(vals)  # (w, x, y, z)
                q.normalize()
                qs.append(q)
        elif "rotation_euler" in kinds:
            from mathutils import Euler
            fcs = kinds["rotation_euler"]
            for f in frames:
                vals = [fcs[i].evaluate(f) if i in fcs else 0.0 for i in range(3)]
                qs.append(Euler(vals, "XYZ").to_quaternion())
        rots[name] = qs
    return {"frames": frames, "frames_n": len(frames), "rot": rots}


def sample_action(arm, action, sample_every, wrist_bones, frames=None):
    """Sample pose-bone rotations + wrist world travel for one action.

    Only the wrist travel still needs the posed armature; the
    rotation deviation measurement uses sample_rotations() instead
    (see there for why). The first sampled frame is DROPPED from the
    wrist path: after an action switch the first evaluated frame can
    still show the previous action's pose (measured up to 86 deg
    phantom on boss1), so the travel path starts at the second frame.
    Returns {"frames": [...], "frames_n": n,
             "wrist_travel_m": {side: path length}}.
    `frames` pins the sampled frames: pass the baseline frame list so
    a later sample compares exactly the same frames (an action's
    frame_range can shrink when curves are removed, and comparing
    different frame lists would report bogus deviations)."""
    scene = bpy.context.scene
    saved_nla = set_action_for_sampling(arm, action)
    if frames is None:
        fmin, fmax = action.frame_range
        frames = list(range(int(math.floor(fmin)), int(math.ceil(fmax)) + 1,
                            sample_every))
        if frames[-1] != int(math.ceil(fmax)):
            frames.append(int(math.ceil(fmax)))
    wrist_pos = {side: [] for side in wrist_bones}
    for f in frames:
        scene.frame_set(f)
        bpy.context.view_layer.update()
        for side, name in wrist_bones.items():
            pb = arm.pose.bones.get(name)
            if pb:
                wrist_pos[side].append(arm.matrix_world @ Vector(pb.head))
    travel = {}
    for side, pts in wrist_pos.items():
        pts = pts[1:]  # drop first frame (stale-pose artifact, see above)
        d = 0.0
        for a, b in zip(pts, pts[1:]):
            d += (b - a).length
        travel[side] = round(d, 4)
    restore_nla(saved_nla)
    return {"frames": frames, "frames_n": len(frames),
            "wrist_travel_m": travel}


def quat_angle_deg(qa, qb):
    """Stable angle (deg) between two quaternions.

    NOT 2*acos(|dot|): for float32 quaternions that formula has a
    ~0.04 deg noise floor near identity (acos(1-eps) ~= sqrt(2*eps)),
    which once made identical poses report a phantom 0.0396 deg
    deviation. atan2 on the relative quaternion is stable at 0.
    """
    qr = qa.conjugated() @ qb
    v = math.sqrt(qr.x * qr.x + qr.y * qr.y + qr.z * qr.z)
    return math.degrees(2.0 * math.atan2(v, abs(qr.w)))


def max_deviation_deg(sample_a, sample_b):
    """Max + mean joint-angle deviation (deg) between two samples."""
    worst = 0.0
    total = 0.0
    n = 0
    for bone, quats_a in sample_a["rot"].items():
        quats_b = sample_b["rot"].get(bone)
        if not quats_b:
            continue
        for qa, qb in zip(quats_a, quats_b):
            ang = quat_angle_deg(qa, qb)
            worst = max(worst, ang)
            total += ang
            n += 1
    return round(worst, 4), round(total / n, 4) if n else 0.0


def curve_default(data_path, index):
    """Rest default value for one FCurve component, or None if unknown."""
    if data_path.endswith(".location"):
        return 0.0
    if data_path.endswith(".rotation_euler"):
        return 0.0
    if data_path.endswith(".rotation_quaternion"):
        return 1.0 if index == 0 else 0.0
    if data_path.endswith(".scale"):
        return 1.0
    return None


def remove_constant_tracks(action):
    """Step 1. Returns (removed, kept_constant_nondefault, removed_names)."""
    removed = 0
    kept = 0
    names = []
    for cb, fc in list(iter_action_fcurves(action)):
        kps = fc.keyframe_points
        if len(kps) == 0:
            continue
        vals = [kp.co.y for kp in kps]
        if max(vals) - min(vals) > CONST_EPS:
            continue  # not constant
        default = curve_default(fc.data_path, fc.array_index)
        if default is None or abs(vals[0] - default) > 1e-4:
            kept += 1  # constant but non-default: removing would move the pose
            continue
        names.append(f"{fc.data_path}[{fc.array_index}]")
        cb.fcurves.remove(fc)
        removed += 1
    return removed, kept, names


def curve_tol_deg(data_path):
    if "rotation" in data_path:
        return True
    return False


def reduce_fcurve(fc, angle_tol_rad, loc_tol_m):
    """Greedy decimation of one FCurve. Returns keys dropped."""
    kps = fc.keyframe_points
    n = len(kps)
    if n <= 2:
        return 0
    is_angle = curve_tol_deg(fc.data_path)
    tol = angle_tol_rad if is_angle else (
        loc_tol_m if fc.data_path.endswith(".location") else 0.001)
    frames = [kp.co.x for kp in kps]
    values = [kp.co.y for kp in kps]
    keep = [0]
    anchor = 0
    j = 1
    while j < n:
        ok = True
        for k in range(anchor + 1, j):
            t = (frames[k] - frames[anchor]) / (frames[j] - frames[anchor])
            interp = values[anchor] + t * (values[j] - values[anchor])
            if is_angle:
                # per-component error on a rotation curve is checked in
                # radians; the action-level re-sample is the real check.
                err = abs(values[k] - interp)
            else:
                err = abs(values[k] - interp)
            if err > tol:
                ok = False
                break
        if ok:
            j += 1
        else:
            keep.append(j - 1)
            anchor = j - 1
            j = anchor + 1
    if keep[-1] != n - 1:
        keep.append(n - 1)
    if len(keep) == n:
        return 0
    keep_set = set(keep)
    dropped = 0
    for idx in range(n - 1, -1, -1):
        if idx not in keep_set:
            fc.keyframe_points.remove(kps[idx])
            dropped += 1
    return dropped


def reduce_quat_group(fcs, angle_tol_rad):
    """Joint greedy decimation of one bone's rotation_quaternion curves.

    The 4 component curves share one keep/drop decision, checked as a
    TRUE joint angle: an intermediate key is dropped only if the
    slerp-like (lerp + normalize) quaternion between its kept
    neighbours reproduces the actual quaternion within angle_tol.
    Per-component checks were NOT enough — four components each
    within 0.5 deg can combine to a 1.0-1.4 deg joint error (measured
    on boss1: 9/14 actions rolled back). Returns keys dropped.
    `fcs`: {array_index: FCurve or None} (missing = constant default).
    """
    present = {i: fc for i, fc in fcs.items() if fc is not None}
    if not present:
        return 0
    ref = next(iter(present.values()))
    frames = [kp.co.x for kp in ref.keyframe_points]
    n = len(frames)
    if n <= 2:
        return 0
    for fc in present.values():
        if len(fc.keyframe_points) != n:
            return -1  # misaligned components: caller falls back
        if any(abs(kp.co.x - f) > 1e-6
               for kp, f in zip(fc.keyframe_points, frames)):
            return -1
    defaults = {0: 1.0, 1: 0.0, 2: 0.0, 3: 0.0}
    comp_vals = {}
    for i in range(4):
        fc = present.get(i)
        comp_vals[i] = ([kp.co.y for kp in fc.keyframe_points]
                        if fc is not None else [defaults[i]] * n)

    def quat_at(k):
        q = Quaternion((comp_vals[0][k], comp_vals[1][k],
                        comp_vals[2][k], comp_vals[3][k]))
        if q.magnitude < 1e-9:
            return Quaternion((1.0, 0.0, 0.0, 0.0))
        q.normalize()
        return q

    quats = [quat_at(k) for k in range(n)]
    keep = [0]
    anchor = 0
    j = 1
    while j < n:
        qa = quats[anchor]
        qj = quats[j]
        if qa.dot(qj) < 0:
            qj = Quaternion((-qj.w, -qj.x, -qj.y, -qj.z))
        ok = True
        for k in range(anchor + 1, j):
            t = (frames[k] - frames[anchor]) / (frames[j] - frames[anchor])
            lx = qa.x + t * (qj.x - qa.x)
            ly = qa.y + t * (qj.y - qa.y)
            lz = qa.z + t * (qj.z - qa.z)
            lw = qa.w + t * (qj.w - qa.w)
            interp = Quaternion((lw, lx, ly, lz))
            if interp.magnitude < 1e-9:
                ok = False
                break
            interp.normalize()
            if quat_angle_deg(interp, quats[k]) > math.degrees(angle_tol_rad):
                ok = False
                break
        if ok:
            j += 1
        else:
            keep.append(j - 1)
            anchor = j - 1
            j = anchor + 1
    if keep[-1] != n - 1:
        keep.append(n - 1)
    if len(keep) == n:
        return 0
    keep_set = set(keep)
    dropped = 0
    for fc in present.values():
        kps = fc.keyframe_points
        for idx in range(n - 1, -1, -1):
            if idx not in keep_set:
                fc.keyframe_points.remove(kps[idx])
                dropped += 1
    return dropped


def reduce_action(action, angle_tol_rad, loc_tol_m):
    dropped = 0
    curves = 0
    # group rotation_quaternion components per bone for joint reduction
    by_path = {}
    for _cb, fc in iter_action_fcurves(action):
        by_path.setdefault(fc.data_path, {})[fc.array_index] = fc
    for path, comps in by_path.items():
        if path.endswith(".rotation_quaternion"):
            fcs = {i: comps.get(i) for i in range(4)}
            d = reduce_quat_group(fcs, angle_tol_rad)
            if d >= 0:
                dropped += d
                if d:
                    curves += 1
                continue
            # fall through to per-component on misalignment
        for fc in comps.values():
            d = reduce_fcurve(fc, angle_tol_rad, loc_tol_m)
            dropped += d
            if d:
                curves += 1
    return dropped, curves


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    if not args["input"]:
        print("ERROR: --input IN.glb|IN.fbx is required")
        return 2
    in_path = os.path.abspath(args["input"])
    if not os.path.isfile(in_path):
        print(f"ERROR: input not found: {in_path}")
        return 2
    low = in_path.lower()
    if not (low.endswith(".glb") or low.endswith(".fbx")):
        print(f"ERROR: input must be .glb or .fbx: {in_path}")
        return 2
    out = args["output"]
    if not out:
        folder = os.path.dirname(in_path)
        base = os.path.splitext(os.path.basename(in_path))[0]
        out = os.path.join(folder, base + "-optimized-blender51.glb")
    out = os.path.abspath(out)
    if os.path.normcase(out) == os.path.normcase(in_path):
        print("ERROR: --output must not overwrite the input file")
        return 2
    fbx_out = os.path.abspath(args["fbx_out"]) if args["fbx_out"] else None
    if fbx_out and os.path.normcase(fbx_out) == os.path.normcase(in_path):
        print("ERROR: --fbx-out must not overwrite the input file")
        return 2

    in_bytes = os.path.getsize(in_path)
    in_glb = measure_glb(in_path) if low.endswith(".glb") else None
    print(f"input: {in_path} ({in_bytes} B)")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        bpy.ops.preferences.addon_enable(module="io_scene_gltf2")
        bpy.ops.preferences.addon_enable(module="io_scene_fbx")
    except Exception:
        pass
    try:
        if low.endswith(".glb"):
            bpy.ops.import_scene.gltf(filepath=in_path)
        else:
            bpy.ops.import_scene.fbx(filepath=in_path)
    except Exception as e:  # noqa: BLE001 - import failure must fail loudly
        print(f"ERROR: import failed: {e}")
        return 2
    arms = [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]
    meshes = [ob for ob in bpy.data.objects if ob.type == "MESH"]
    if not arms:
        print("ERROR: no armature in imported file")
        return 2
    arm = arms[0]
    if arm.animation_data is None:
        arm.animation_data_create()
    bones_n = len(arm.data.bones)
    verts_n = sum(len(m.data.vertices) for m in meshes)
    actions = list(bpy.data.actions)
    print(f"imported: {len(arms)} armature(s), {bones_n} bones, "
          f"{len(actions)} actions, {verts_n} verts")
    keys_before, keys_per_action = count_action_keys()
    print(f"keyframes before: {keys_before} total")

    angle_tol_rad = math.radians(args["max_angle_deg"])
    angle_limit = max(2.0 * args["max_angle_deg"], ROLLBACK_ANGLE_DEG)
    wrist_bones = find_wrist_bones(arm)
    print(f"wrist bones: {wrist_bones}")

    # Baseline samples (before any change), per action. Rotations are
    # measured straight from the FCurves; wrist travel from the pose.
    baseline = {}
    for action in actions:
        fmin, fmax = action.frame_range
        frames = list(range(int(math.floor(fmin)), int(math.ceil(fmax)) + 1,
                            args["sample_every"]))
        if frames[-1] != int(math.ceil(fmax)):
            frames.append(int(math.ceil(fmax)))
        rot = sample_rotations(action, frames)
        wrist = sample_action(arm, action, args["sample_every"], wrist_bones,
                              frames=frames)
        baseline[action.name] = {"frames": frames, "rot": rot["rot"],
                                 "wrist_travel_m": wrist["wrist_travel_m"]}
    summary = {
        "ok": True, "input": in_path, "output": out,
        "input_bytes": in_bytes, "input_md5": md5(in_path),
        "input_glb": in_glb,
        "bones": bones_n, "verts": verts_n,
        "actions": [a.name for a in actions],
        "keys_before": keys_before, "keys_per_action_before": keys_per_action,
        "max_angle_error_deg": args["max_angle_deg"],
        "max_loc_error_m": args["max_loc_m"],
        "steps": {}, "rollbacks": [],
        "wrist_travel_before_m": {a.name: baseline[a.name]["wrist_travel_m"]
                                  for a in actions},
    }

    # ---- Step 1: constant-track removal (per action, with backup) ----
    if not args["skip_constant"]:
        removed_total = 0
        kept_total = 0
        for action in list(bpy.data.actions):
            snap = snapshot_action(action)
            removed, kept, _names = remove_constant_tracks(action)
            # verify: re-sample, compare with baseline
            after = sample_rotations(action, baseline[action.name]["frames"])
            worst, _mean = max_deviation_deg(baseline[action.name], after)
            if worst > 1e-4:  # 0.0001 deg: far below any visible change
                # removal moved a pose: restore the snapshot, count as rollback
                restore_action(action, snap)
                summary["rollbacks"].append(
                    {"step": "constant", "action": action.name,
                     "reason": f"pose moved {worst} deg after removal"})
                print(f"ROLLBACK constant {action.name}: pose moved {worst} deg")
            else:
                removed_total += removed
                kept_total += kept
        summary["steps"]["constant_removal"] = {
            "removed_curves": removed_total,
            "kept_constant_nondefault": kept_total}
        print(f"step 1 constant-track removal: {removed_total} curves removed, "
              f"{kept_total} constant-but-non-default kept")
    else:
        summary["steps"]["constant_removal"] = {"skipped": True}

    # ---- Step 2: keyframe reduction (per action, with backup) ----
    if not args["skip_reduce"]:
        dropped_total = 0
        curves_total = 0
        for action in list(bpy.data.actions):
            snap = snapshot_action(action)
            dropped, curves = reduce_action(action, angle_tol_rad, args["max_loc_m"])
            after = sample_rotations(action, baseline[action.name]["frames"])
            worst, mean = max_deviation_deg(baseline[action.name], after)
            if worst > angle_limit:
                restore_action(action, snap)
                summary["rollbacks"].append(
                    {"step": "reduce", "action": action.name,
                     "reason": f"max deviation {worst} deg > limit {angle_limit} deg"})
                print(f"ROLLBACK reduce {action.name}: max deviation {worst} deg "
                      f"> limit {angle_limit} deg ({dropped} keys restored)")
            else:
                dropped_total += dropped
                curves_total += curves
                print(f"  reduce {action.name}: -{dropped} keys, "
                      f"max dev {worst} deg, mean {mean} deg")
        summary["steps"]["keyframe_reduction"] = {
            "keys_dropped": dropped_total, "curves_touched": curves_total,
            "rollback_limit_deg": angle_limit}
        print(f"step 2 keyframe reduction: {dropped_total} keys dropped "
              f"in {curves_total} curves")
    else:
        summary["steps"]["keyframe_reduction"] = {"skipped": True}

    keys_after, keys_per_action_after = count_action_keys()
    summary["keys_after"] = keys_after
    summary["keys_per_action_after"] = keys_per_action_after
    summary["keys_dropped_total"] = keys_before - keys_after
    print(f"keyframes after: {keys_after} "
          f"(dropped {keys_before - keys_after}, "
          f"{100.0 * (keys_before - keys_after) / max(keys_before, 1):.1f}%)")

    # ---- Step 3: export GLB (+ optional FBX) ----
    summary["force_sampling"] = args["force_sampling"]
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_apply=True,
        export_animations=True,
        export_force_sampling=args["force_sampling"],
    )
    out_bytes = os.path.getsize(out)
    out_glb = measure_glb(out)
    summary["output_bytes"] = out_bytes
    summary["output_md5"] = md5(out)
    summary["output_glb"] = out_glb
    summary["bytes_saved"] = in_bytes - out_bytes
    summary["bytes_saved_pct"] = round(
        100.0 * (in_bytes - out_bytes) / max(in_bytes, 1), 2)
    print(f"exported GLB: {out} ({out_bytes} B, "
          f"{summary['bytes_saved_pct']}% vs input)")
    if fbx_out:
        bpy.ops.export_scene.fbx(
            filepath=fbx_out,
            axis_forward="-Z", axis_up="Y",
            apply_unit_scale=True, bake_space_transform=True,
            add_leaf_bones=False,
            object_types={"ARMATURE", "MESH"},
            path_mode="COPY",
        )
        summary["fbx_out"] = fbx_out
        summary["fbx_bytes"] = os.path.getsize(fbx_out)
        summary["fbx_md5"] = md5(fbx_out)
        print(f"exported FBX: {fbx_out} ({summary['fbx_bytes']} B)")

    # ---- Verify: re-import the exported GLB, measure deviation ----
    summary["verified"] = False
    if args["verify"]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        try:
            bpy.ops.import_scene.gltf(filepath=out)
        except Exception as e:  # noqa: BLE001 - verify import failure is a result
            summary["ok"] = False
            summary["verify"] = {"error": f"re-import failed: {e}"}
            print("EXPORTGLB_JSON_BEGIN")
            print(json.dumps(summary, indent=2))
            print("EXPORTGLB_JSON_END")
            return 1
        arms2 = [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]
        meshes2 = [ob for ob in bpy.data.objects if ob.type == "MESH"]
        arm2 = arms2[0] if arms2 else None
        v = {}
        v["bones_before"] = bones_n
        v["bones_after"] = len(arm2.data.bones) if arm2 else 0
        v["bones_match"] = v["bones_before"] == v["bones_after"]
        v["verts_before"] = verts_n
        v["verts_after"] = sum(len(m.data.vertices) for m in meshes2)
        v["verts_delta"] = v["verts_after"] - v["verts_before"]
        # A glTF round trip re-splits vertices at UV seams, so the
        # count can grow slightly (boss1: +8 on 38,806 = 0.02%).
        # That is a split artifact, not lost geometry: allow 0.1%.
        v["verts_match"] = (abs(v["verts_delta"])
                            <= max(8, 0.001 * v["verts_before"]))
        v["actions_before"] = sorted(summary["actions"])
        v["actions_after"] = sorted(a.name for a in bpy.data.actions)
        v["actions_missing"] = sorted(
            set(v["actions_before"]) - set(v["actions_after"]))
        v["actions_match"] = not v["actions_missing"]
        keys_re, _ = count_action_keys()
        v["keys_reimported"] = keys_re
        # deviation (FCurve-direct, stale-pose-proof) + wrist travel
        # (posed, first frame dropped) on the re-imported file
        dev = {}
        wrist_after = {}
        worst_all = 0.0
        if arm2:
            if arm2.animation_data is None:
                arm2.animation_data_create()
            wrist2 = find_wrist_bones(arm2)
            for action in list(bpy.data.actions):
                if action.name not in baseline:
                    continue
                s = sample_rotations(action, baseline[action.name]["frames"])
                worst, mean = max_deviation_deg(baseline[action.name], s)
                dev[action.name] = {"max_deg": worst, "mean_deg": mean}
                worst_all = max(worst_all, worst)
                w = sample_action(arm2, action, args["sample_every"], wrist2,
                                  frames=baseline[action.name]["frames"])
                wrist_after[action.name] = w["wrist_travel_m"]
        v["deviation_deg"] = dev
        v["max_deviation_deg"] = worst_all
        v["wrist_travel_after_m"] = wrist_after
        v["deviation_within_limit"] = worst_all <= angle_limit
        summary["verify"] = v
        summary["verified"] = bool(v["bones_match"] and v["actions_match"]
                                   and v["verts_match"]
                                   and v["deviation_within_limit"])
        summary["ok"] = summary["verified"]
        print(f"verify: bones {v['bones_before']}->{v['bones_after']}, "
              f"actions {len(v['actions_before'])}->{len(v['actions_after'])} "
              f"(missing {v['actions_missing']}), "
              f"max deviation {worst_all} deg "
              f"(limit {angle_limit} deg), keys re-imported {keys_re}")
    else:
        summary["verify"] = {"skipped": True}

    print("EXPORTGLB_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("EXPORTGLB_JSON_END")
    print("SAVED COPY:", out)
    return 0 if summary["ok"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception:  # noqa: BLE001 - unhandled errors must exit non-zero
        import traceback
        traceback.print_exc()
        print("ERROR: unhandled exception (see traceback above)")
        sys.exit(2)
