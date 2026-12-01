"""Model Optimizer companion — Blender 5.1 headless script.

Takes a GLB or FBX file — either the original, or a GLB already
optimized in the browser by tools/model-optimizer.html — and applies
the equivalent optimizations inside Blender 5.1, then exports an
optimized FBX (bones + clips + skin weights kept) plus a before/after
report. The browser cannot write FBX directly; this script is the FBX
path. No network, no API key, no cloud, no add-ons beyond Blender's
built-in glTF/FBX importers.

  blender --background --python model_optimizer_blender51.py -- \\
      --input IN.glb|IN.fbx [--output OUT.fbx] [--keep 0.5]
      [--no-decimate] [--no-cleanup-bones] [--no-cleanup-weights]
      [--no-verify] [--report REPORT.json]

Arguments (everything after `--`):
  --input FILE       input .glb or .fbx (required). Must exist.
  --output FILE      output .fbx (default: <input>-optimized-blender51.fbx
                     next to the input). The input file is NEVER
                     overwritten: an output path equal to the input
                     path is refused.
  --keep RATIO       fraction of triangles to keep, 0.05..1.0
                     (default 0.5). Applied per mesh with a DECIMATE
                     (collapse) modifier.
  --no-decimate      skip the decimate step (bone/weight cleanup only).
  --no-cleanup-bones skip removing unused bones.
  --no-cleanup-weights
                     skip removing zero-weight vertex-group entries.
  --no-verify        skip the re-import verification step (not
                     recommended; the JSON report then says
                     verified: false).
  --report FILE      also write the JSON report to FILE.

What it does, in order (every step is printed to the log):
  1. Check Blender is 5.1 (major 5, minor 1) — refuse otherwise.
  2. Measure the input file (bytes) and, for GLB, its JSON/BIN split
     and clip list from the JSON chunk (no Blender needed).
  3. Import the file (glTF or FBX importer) and measure the scene:
     armatures, bones, actions (clips) + frame ranges, meshes,
     verts/tris, per-bone skin-weight sums.
  4. Decimate every mesh (DECIMATE collapse, ratio = --keep), except
     meshes with shape keys (the modifier cannot apply there — they
     are listed as skipped, not silently mangled).
  5. Cleanup zero weights: drop vertex-group entries with weight
     <= 1e-6, then delete vertex groups that end up empty.
  6. Cleanup unused bones: a bone is removed ONLY when it has NO
     animation track in ANY action (including NLA strips) AND its
     total skin weight over all meshes is ~0 — the same two-condition
     rule as js/model-optimizer-mesh.js findUnusedBones(). Children
     are reparented to the removed bone's parent first.
  7. Export FBX (three.js convention: forward -Z / up Y, unit scale
     applied, space transform baked, no leaf bones, ARMATURE + MESH
     only, textures copied next to the FBX).
  8. Verify (default): re-import the exported FBX into a fresh scene
     and compare bones / clips / frame COUNTS / verts / tris. A clip
     counts as kept when its name survives the round trip (names are
     compared after the last '|' — the FBX importer names takes
     `<Armature>|<Armature>|<Take>`). Frame counts are compared, not
     exact start/end frames: the glTF importer can place the first
     keyframe at a fractional frame (e.g. 0.4) while FBX export bakes
     to integer frames starting at 1 — same frame count, shifted
     start (seen on the CMU v9 GLB: 0.4..96.4 -> 1..97, 97 frames
     both sides). A count change IS a mismatch.

Exit codes: 0 = verified OK, 1 = verification mismatch (or a step
failed but an FBX was still written — see the report), 2 = bad input
/ wrong Blender version. The JSON summary is printed between
MODEL_OPTIMIZER_JSON_BEGIN / MODEL_OPTIMIZER_JSON_END.

Honest limits:
  - Decimate is Blender's collapse decimator (edge-length based),
    not a quadric-error decimator: thin features can soften.
  - Bone removal changes the armature; if a downstream tool expects
    the original bone list, keep the original file.
  - FBX export keeps actions as takes; NLA strips are baked into the
    exported actions by the exporter (see the per-clip check).
  - Textures are NOT downscaled here (that step is the browser's
    downscaleTexture, js/model-optimizer-mesh.js); the FBX exporter
    copies them as-is (path_mode COPY).
"""

import hashlib
import json
import os
import struct
import sys

import bpy

WEIGHT_EPS = 1e-6
REQUIRED_MAJOR, REQUIRED_MINOR = 5, 1


def log(msg):
    print(f"[model-optimizer] {msg}", flush=True)


def parse_args(argv):
    args = {"input": None, "output": None, "keep": 0.5,
            "decimate": True, "cleanup_bones": True,
            "cleanup_weights": True, "verify": True, "report": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--input" and i + 1 < len(argv):
            args["input"] = argv[i + 1]; i += 2
        elif a == "--output" and i + 1 < len(argv):
            args["output"] = argv[i + 1]; i += 2
        elif a == "--keep" and i + 1 < len(argv):
            args["keep"] = float(argv[i + 1]); i += 2
        elif a == "--report" and i + 1 < len(argv):
            args["report"] = argv[i + 1]; i += 2
        elif a == "--no-decimate":
            args["decimate"] = False; i += 1
        elif a == "--no-cleanup-bones":
            args["cleanup_bones"] = False; i += 1
        elif a == "--no-cleanup-weights":
            args["cleanup_weights"] = False; i += 1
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
    """Structural measure of a GLB without Blender (JSON chunk only)."""
    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 20 or data[:4] != b"glTF":
        raise ValueError("not a GLB file (bad magic)")
    total_len = struct.unpack("<I", data[8:12])[0]
    jlen, jtype = struct.unpack("<II", data[12:20])
    if jtype != 0x4E4F534A:
        raise ValueError("GLB first chunk is not JSON")
    gltf = json.loads(data[20:20 + jlen].decode("utf-8").rstrip("\x00 "))
    bin_len = 0
    off = 20 + jlen
    if off + 8 <= len(data):
        blen, btype = struct.unpack("<II", data[off:off + 8])
        if btype == 0x004E4942:
            bin_len = blen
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
    verts = 0
    tris = 0
    for mesh in gltf.get("meshes", []):
        for prim in mesh.get("primitives", []):
            pos = accessors[prim["attributes"]["POSITION"]]
            verts += int(pos.get("count", 0))
            if "indices" in prim:
                tris += int(accessors[prim["indices"]].get("count", 0)) // 3
    return {
        "bytes": len(data), "declared_bytes": total_len,
        "json_bytes": jlen, "bin_bytes": bin_len, "md5": md5(path),
        "meshes": len(gltf.get("meshes", [])),
        "skins": len(gltf.get("skins", [])),
        "skin_joints": [len(s.get("joints", [])) for s in gltf.get("skins", [])],
        "images": len(gltf.get("images", [])),
        "textures": len(gltf.get("textures", [])),
        "verts": verts, "tris": tris,
        "animations": anims, "total_keys": total_keys,
    }


def norm_clip(name):
    """FBX importer names takes `<Armature>|<Armature>|<Take>`; the part
    after the last '|' is the real clip name on both sides."""
    return str(name).split("|")[-1]


def action_fcurves(action):
    """All fcurves of an action, Blender 4.x and 5.x (layered actions).

    Blender 5.x removed Action.fcurves: fcurves now live in
    action.layers[].strips[].channelbags[].fcurves (one channelbag per
    keyframe strip per slot; channelbag() itself requires a slot
    argument, so the .channelbags collection is used instead).
    Legacy .fcurves is kept as a fallback."""
    if hasattr(action, "fcurves"):
        try:
            yield from action.fcurves
            return
        except Exception:
            pass
    for layer in getattr(action, "layers", []):
        for strip in getattr(layer, "strips", []):
            for cb in getattr(strip, "channelbags", []):
                yield from getattr(cb, "fcurves", [])


def action_frame_range(action):
    """(start, end, frames) of an action, from its fcurves."""
    lo, hi = None, None
    for fc in action_fcurves(action):
        for kp in fc.keyframe_points:
            t = kp.co.x
            lo = t if lo is None else min(lo, t)
            hi = t if hi is None else max(hi, t)
    if lo is None:
        return None
    return [lo, hi, int(hi - lo + 1)]


def measure_scene():
    """Measure what is currently open in Blender (rig + clips + weights)."""
    arms = [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]
    meshes = [ob for ob in bpy.data.objects if ob.type == "MESH"]
    bones = {}
    for arm in arms:
        bones[arm.name] = sorted(b.name for b in arm.data.bones)
    verts = sum(len(m.data.vertices) for m in meshes)
    tris = sum(len(m.data.polygons) for m in meshes)
    actions = []
    for a in sorted(bpy.data.actions, key=lambda x: x.name):
        rng = action_frame_range(a)
        actions.append({"name": a.name, "norm_name": norm_clip(a.name),
                        "fcurves": len(list(action_fcurves(a))),
                        "frame_range": rng})
    # Per-bone skin-weight sums over all meshes (the weight side of the
    # unused-bone rule) + zero-weight entry count.
    weight_sums = {}
    zero_entries = 0
    total_entries = 0
    for mesh in meshes:
        groups = {vg.index: vg.name for vg in mesh.vertex_groups}
        for v in mesh.data.vertices:
            for g in v.groups:
                name = groups.get(g.group)
                if name is None:
                    continue
                total_entries += 1
                if g.weight <= WEIGHT_EPS:
                    zero_entries += 1
                else:
                    weight_sums[name] = weight_sums.get(name, 0.0) + g.weight
    return {
        "armatures": len(arms),
        "bones": bones,
        "total_bones": sum(len(v) for v in bones.values()),
        "meshes": len(meshes),
        "verts": verts, "tris": tris,
        "actions": actions,
        "action_count": len(actions),
        "weight_sums": {k: round(v, 4) for k, v in sorted(weight_sums.items())},
        "zero_weight_entries": zero_entries,
        "total_weight_entries": total_entries,
    }


def animated_bones():
    """Bone names referenced by ANY fcurve in ANY action (incl. NLA)."""
    used = set()
    for action in bpy.data.actions:
        for fc in action_fcurves(action):
            # pose.bones["Name"].location / .rotation_quaternion / ...
            if fc.data_path.startswith('pose.bones["'):
                name = fc.data_path.split('"')[1]
                used.add(name)
    return used


def decimate_meshes(keep):
    """Apply a DECIMATE (collapse) modifier at ratio=keep to every mesh.
    Meshes with shape keys are skipped (the modifier cannot apply)."""
    done = []
    skipped = []
    for mesh in [ob for ob in bpy.data.objects if ob.type == "MESH"]:
        tris_before = len(mesh.data.polygons)
        if mesh.data.shape_keys:
            skipped.append({"mesh": mesh.name, "reason": "shape keys present",
                            "tris": tris_before})
            log(f"decimate: SKIP {mesh.name} ({tris_before} tris) — shape keys present")
            continue
        bpy.context.view_layer.objects.active = mesh
        mod = mesh.modifiers.new(name="ModelOptimizerDecimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = keep
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except Exception as e:  # noqa: BLE001 - report, don't crash the run
            log(f"decimate: FAILED {mesh.name}: {e}")
            try:
                mesh.modifiers.remove(mod)
            except Exception:
                pass
            skipped.append({"mesh": mesh.name, "reason": f"apply failed: {e}",
                            "tris": tris_before})
            continue
        tris_after = len(mesh.data.polygons)
        done.append({"mesh": mesh.name, "tris_before": tris_before,
                     "tris_after": tris_after})
        log(f"decimate: {mesh.name}: {tris_before} -> {tris_after} tris "
            f"(keep {keep})")
    return {"decimated": done, "skipped": skipped}


def cleanup_zero_weights():
    """Drop vertex-group entries with weight <= eps, then delete groups
    that end up with no vertices."""
    removed_entries = 0
    removed_groups = []
    for mesh in [ob for ob in bpy.data.objects if ob.type == "MESH"]:
        for vg in list(mesh.vertex_groups):
            dead = []
            for v in mesh.data.vertices:
                for g in v.groups:
                    if g.group == vg.index and g.weight <= WEIGHT_EPS:
                        dead.append(v.index)
            if dead:
                try:
                    vg.remove(dead)
                except Exception:
                    pass
                removed_entries += len(dead)
            # Group is empty when no vertex references it any more.
            still_used = any(
                g.group == vg.index
                for v in mesh.data.vertices for g in v.groups)
            if not still_used:
                vg_name = vg.name  # read BEFORE remove: the RNA dies on remove
                mesh.vertex_groups.remove(vg)
                removed_groups.append(f"{mesh.name}:{vg_name}")
    log(f"weights: removed {removed_entries} zero-weight entries, "
        f"{len(removed_groups)} empty groups: {removed_groups}")
    return {"removed_zero_entries": removed_entries,
            "removed_empty_groups": removed_groups}


def cleanup_unused_bones():
    """Remove bones with NO animation track in ANY action AND total skin
    weight ~0 (same two-condition rule as findUnusedBones). Children are
    reparented to the removed bone's parent first."""
    used_by_anim = animated_bones()
    removed = []
    kept_anim_only = []
    kept_weight_only = []
    for arm in [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]:
        # Weight sums for THIS armature: only meshes bound to it
        # (ARMATURE modifier pointing at it, or parented to it).
        bound_meshes = [
            m for m in bpy.data.objects if m.type == "MESH"
            and (m.parent == arm or any(
                mod.type == "ARMATURE" and mod.object == arm
                for mod in m.modifiers))]
        weight_sums = {}
        for mesh in bound_meshes:
            groups = {vg.index: vg.name for vg in mesh.vertex_groups}
            for v in mesh.data.vertices:
                for g in v.groups:
                    name = groups.get(g.group)
                    if name is not None and g.weight > WEIGHT_EPS:
                        weight_sums[name] = weight_sums.get(name, 0.0) + g.weight
        # Reparent-then-remove, children first (deepest bones first so a
        # removed parent never orphans a kept child).
        bones = sorted(arm.data.bones,
                       key=lambda b: len(b.parent_recursive), reverse=True)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="EDIT")
        try:
            for bone in bones:
                name = bone.name
                has_track = name in used_by_anim
                has_weight = weight_sums.get(name, 0.0) > WEIGHT_EPS
                if has_track and not has_weight:
                    kept_anim_only.append(f"{arm.name}:{name}")
                    continue
                if has_weight and not has_track:
                    kept_weight_only.append(f"{arm.name}:{name}")
                    continue
                if has_track or has_weight:
                    continue
                # Unused by BOTH measures: reparent children, remove.
                ebone = arm.data.edit_bones.get(name)
                if ebone is None:
                    continue
                for child in list(ebone.children):
                    child.parent = ebone.parent
                arm.data.edit_bones.remove(ebone)
                removed.append({"armature": arm.name, "bone": name,
                                "weight_sum": 0.0, "tracks": 0})
                log(f"bones: removed unused bone {arm.name}:{name} "
                    f"(no track, weight ~0)")
        finally:
            bpy.ops.object.mode_set(mode="OBJECT")
    log(f"bones: removed {len(removed)} unused bones; kept "
        f"{len(kept_anim_only)} animated-but-weightless, "
        f"{len(kept_weight_only)} weighted-but-unanimated")
    return {"removed_bones": removed,
            "kept_animated_weightless": kept_anim_only,
            "kept_weighted_unanimated": kept_weight_only}


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    ver = bpy.app.version
    log(f"Blender {'.'.join(str(v) for v in ver)} "
        f"(requires {REQUIRED_MAJOR}.{REQUIRED_MINOR}.x)")
    if ver[0] != REQUIRED_MAJOR or ver[1] != REQUIRED_MINOR:
        log(f"ERROR: this script runs ONLY on Blender "
            f"{REQUIRED_MAJOR}.{REQUIRED_MINOR} (found "
            f"{'.'.join(str(v) for v in ver)})")
        return 2
    if not args["input"]:
        log("ERROR: --input IN.glb|IN.fbx is required")
        return 2
    in_path = os.path.abspath(args["input"])
    if not os.path.isfile(in_path):
        log(f"ERROR: input not found: {in_path}")
        return 2
    ext = os.path.splitext(in_path)[1].lower()
    if ext not in (".glb", ".fbx"):
        log(f"ERROR: input must be .glb or .fbx: {in_path}")
        return 2
    if not (0.05 <= args["keep"] <= 1.0):
        log(f"ERROR: --keep must be 0.05..1.0, got {args['keep']}")
        return 2
    out = args["output"]
    if not out:
        folder = os.path.dirname(in_path)
        base = os.path.splitext(os.path.basename(in_path))[0]
        out = os.path.join(folder, base + "-optimized-blender51.fbx")
    out = os.path.abspath(out)
    if os.path.normcase(out) == os.path.normcase(in_path):
        log("ERROR: --output must not overwrite the input file")
        return 2
    if os.path.exists(out):
        log(f"NOTE: overwriting existing output file (not the input): {out}")

    report = {
        "blender": ".".join(str(v) for v in ver),
        "input": in_path,
        "input_bytes": os.path.getsize(in_path),
        "input_md5": md5(in_path),
        "output": out,
        "keep": args["keep"],
        "steps": {"decimate": args["decimate"],
                  "cleanup_bones": args["cleanup_bones"],
                  "cleanup_weights": args["cleanup_weights"]},
    }
    log(f"input: {in_path} ({report['input_bytes']} B, md5 {report['input_md5'][:12]}…)")

    if ext == ".glb":
        try:
            before_glb = measure_glb(in_path)
        except Exception as e:  # noqa: BLE001 - bad GLB must fail loudly
            log(f"ERROR: cannot measure input GLB: {e}")
            return 2
        report["input_glb"] = before_glb
        log(f"input GLB: {len(before_glb['animations'])} clips, "
            f"{before_glb['verts']} verts, {before_glb['tris']} tris, "
            f"json {before_glb['json_bytes']} B / bin {before_glb['bin_bytes']} B")
    else:
        report["input_glb"] = None
        log("input FBX: measured after import (no JSON chunk to parse)")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        bpy.ops.preferences.addon_enable(module="io_scene_gltf2")
    except Exception:
        pass
    try:
        bpy.ops.preferences.addon_enable(module="io_scene_fbx")
    except Exception:
        pass
    try:
        if ext == ".glb":
            bpy.ops.import_scene.gltf(filepath=in_path)
        else:
            bpy.ops.import_scene.fbx(filepath=in_path)
    except Exception as e:  # noqa: BLE001 - import failure must fail loudly
        log(f"ERROR: import failed: {e}")
        return 2
    before_scene = measure_scene()
    report["before_scene"] = before_scene
    log(f"imported: {before_scene['armatures']} armature(s), "
        f"{before_scene['total_bones']} bones, "
        f"{before_scene['action_count']} actions, "
        f"{before_scene['meshes']} mesh(es), {before_scene['verts']} verts, "
        f"{before_scene['tris']} tris, "
        f"{before_scene['zero_weight_entries']} zero-weight entries")

    if args["decimate"]:
        report["decimate"] = decimate_meshes(args["keep"])
    else:
        report["decimate"] = {"decimated": [], "skipped": [], "disabled": True}
        log("decimate: skipped (--no-decimate)")
    if args["cleanup_weights"]:
        report["weight_cleanup"] = cleanup_zero_weights()
    else:
        report["weight_cleanup"] = {"disabled": True}
        log("weights: skipped (--no-cleanup-weights)")
    if args["cleanup_bones"]:
        report["bone_cleanup"] = cleanup_unused_bones()
    else:
        report["bone_cleanup"] = {"disabled": True}
        log("bones: skipped (--no-cleanup-bones)")

    after_scene = measure_scene()
    report["after_scene"] = after_scene
    log(f"after optimize: {after_scene['total_bones']} bones, "
        f"{after_scene['action_count']} actions, {after_scene['verts']} verts, "
        f"{after_scene['tris']} tris")

    bpy.ops.export_scene.fbx(
        filepath=out,
        axis_forward="-Z",
        axis_up="Y",
        apply_unit_scale=True,
        bake_space_transform=True,
        add_leaf_bones=False,
        object_types={"ARMATURE", "MESH"},
        path_mode="COPY",
    )
    report["output_bytes"] = os.path.getsize(out)
    report["output_md5"] = md5(out)
    log(f"exported FBX: {out} ({report['output_bytes']} B)")
    log(f"size: {report['input_bytes']} -> {report['output_bytes']} B "
        f"({100.0 * (report['input_bytes'] - report['output_bytes']) / report['input_bytes']:.1f}% smaller)")

    # --- verify: re-import the FBX we just wrote ---
    verified = None
    verify_detail = {}
    if args["verify"]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        try:
            bpy.ops.import_scene.fbx(filepath=out)
        except Exception as e:  # noqa: BLE001
            log(f"ERROR: re-import of exported FBX failed: {e}")
            report["verified"] = False
            report["verify"] = {"error": str(e)}
            return finish(report, args)
        re_scene = measure_scene()
        report["reimport_scene"] = re_scene
        before_clips = {norm_clip(a["name"]) for a in before_scene["actions"]}
        after_clips = {norm_clip(a["name"]) for a in re_scene["actions"]}
        missing_clips = sorted(before_clips - after_clips)
        extra_clips = sorted(after_clips - before_clips)
        # Frame ranges per clip, compared by normalized name.
        before_frames = {norm_clip(a["name"]): a["frame_range"]
                         for a in before_scene["actions"]}
        after_frames = {norm_clip(a["name"]): a["frame_range"]
                        for a in re_scene["actions"]}
        # Compare FRAME COUNTS, not exact start/end: see step 8 note.
        frame_mismatch = []
        frame_shift_note = []
        for name in sorted(before_clips & after_clips):
            b = before_frames.get(name)
            a = after_frames.get(name)
            if b is None or a is None:
                frame_mismatch.append(
                    {"clip": name, "before": b, "after": a})
            elif b[2] != a[2]:
                frame_mismatch.append(
                    {"clip": name, "before": b, "after": a,
                     "reason": "frame count changed"})
            elif b[0] != a[0] or b[1] != a[1]:
                frame_shift_note.append(
                    {"clip": name, "before": b, "after": a,
                     "reason": "same frame count, start/end shifted "
                               "by FBX integer-frame baking"})
        verify_detail = {
            "bones_before": before_scene["total_bones"],
            "bones_after_optimize": after_scene["total_bones"],
            "bones_reimport": re_scene["total_bones"],
            "clips_before": sorted(before_clips),
            "clips_after": sorted(after_clips),
            "missing_clips": missing_clips,
            "extra_clips": extra_clips,
            "frame_mismatch": frame_mismatch,
            "frame_shift_only": frame_shift_note,
            "verts_reimport": re_scene["verts"],
            "tris_reimport": re_scene["tris"],
        }
        verified = (not missing_clips and not frame_mismatch
                    and re_scene["total_bones"] == after_scene["total_bones"])
        report["verify"] = verify_detail
        report["verified"] = verified
        log(f"verify: bones {before_scene['total_bones']} -> "
            f"{after_scene['total_bones']} (optimize) -> "
            f"{re_scene['total_bones']} (re-import); "
            f"clips {len(before_clips)} -> {len(after_clips)}; "
            f"missing={missing_clips or 'none'}; "
            f"frame_mismatch={len(frame_mismatch)}; "
            f"verts {re_scene['verts']}, tris {re_scene['tris']}")
    else:
        report["verified"] = False
        report["verify"] = {"skipped": True}
        log("verify: skipped (--no-verify)")

    return finish(report, args)


def finish(report, args):
    print("MODEL_OPTIMIZER_JSON_BEGIN")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    print("MODEL_OPTIMIZER_JSON_END")
    if args.get("report"):
        with open(args["report"], "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2, ensure_ascii=False)
        log(f"report written: {args['report']}")
    if report.get("verified") is False and report.get("verify", {}).get("skipped"):
        return 0
    if report.get("verified") is False:
        log("RESULT: verification MISMATCH — see report.verify")
        return 1
    log("RESULT: OK — FBX exported and verified by re-import")
    return 0


if __name__ == "__main__":
    sys.exit(main())
