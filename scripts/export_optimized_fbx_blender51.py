"""Export an (optimized) GLB to FBX in Blender 5.1 — Export Optimizer.

Takes a GLB — either the original file or the `-optimized` GLB produced
by the export-optimizer page (tools/export-optimizer.html) — measures it,
exports FBX (all bones + all clips + skin weights), then re-imports the
FBX it just wrote and verifies the round trip before reporting.

  blender --background --python export_optimized_fbx_blender51.py \
      -- --input IN.glb [--output OUT.fbx] [--no-verify]

Arguments (everything after `--`):
  --input FILE    input .glb (required). Must exist and be a GLB file.
  --output FILE   output .fbx (default: <input>-blender51.fbx next to
                  the input). The input file is NEVER overwritten: an
                  output path equal to the input path is refused.
  --no-verify     skip the re-import verification step (not recommended;
                  the JSON report then says verified: false).

What it measures and prints (JSON summary between
EXPORTFBX_JSON_BEGIN / EXPORTFBX_JSON_END):
  * before: file bytes, GLB chunk split (JSON vs BIN), mesh count,
    vertex / triangle counts, skin joint count, animation (clip)
    names + channel counts, keyframe totals (from the GLB accessors),
  * in Blender: armature bone count, action count, mesh vertex-group
    (skin weight) stats — verts per group, max and mean weight,
  * after: FBX bytes, then the re-imported FBX measured the same way
    (bones, clips, weight stats) with per-clip PASS/FAIL.
  A clip counts as kept when its name survives the round trip; weights
  count as kept when every group's max weight matches within 0.01.
  Exit 0 = verified OK, 1 = verification mismatch, 2 = bad input.

FBX settings follow scripts/export_blend_to_fbx.py (three.js
convention: forward -Z / up Y, unit scale applied, space transform
baked, no leaf bones, ARMATURE + MESH only, textures copied next to
the FBX). A browser cannot write FBX directly — that is why this
Blender step exists.
Run with Blender 5.1 headless; py_compile-clean, no network, no add-ons.
"""

import hashlib
import json
import math
import os
import struct
import sys

import bpy

WEIGHT_TOL = 0.01


def parse_args(argv):
    args = {"input": None, "output": None, "verify": True}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--input" and i + 1 < len(argv):
            args["input"] = argv[i + 1]; i += 2
        elif a == "--output" and i + 1 < len(argv):
            args["output"] = argv[i + 1]; i += 2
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
    gltf = json.loads(data[20:20 + jlen])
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
            acc = accessors[sampler["input"]]
            keys += int(acc.get("count", 0))
        total_keys += keys
        anims.append({"name": anim.get("name"),
                      "channels": len(anim.get("channels", [])),
                      "samplers": len(anim.get("samplers", [])),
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
        "bytes": len(data),
        "declared_bytes": total_len,
        "json_bytes": jlen,
        "bin_bytes": bin_len,
        "md5": md5(path),
        "meshes": len(gltf.get("meshes", [])),
        "nodes": len(gltf.get("nodes", [])),
        "skins": len(gltf.get("skins", [])),
        "skin_joints": [len(s.get("joints", [])) for s in gltf.get("skins", [])],
        "images": len(gltf.get("images", [])),
        "textures": len(gltf.get("textures", [])),
        "materials": len(gltf.get("materials", [])),
        "verts": verts,
        "tris": tris,
        "animations": anims,
        "total_keys": total_keys,
    }


def norm_clip(name):
    """Normalize a clip name for comparison. The FBX importer names
    takes `<Armature>|<Armature>|<Take>` (e.g. `BossRig|BossRig|Idle`),
    while the GLB side uses the bare take name (`Idle`). The part after
    the last `|` is the real clip name on both sides."""
    return name.split("|")[-1]


def measure_scene():
    """Measure what is currently open in Blender (rig + clips + weights)."""
    arms = [ob for ob in bpy.data.objects if ob.type == "ARMATURE"]
    meshes = [ob for ob in bpy.data.objects if ob.type == "MESH"]
    bones = {}
    for arm in arms:
        bones[arm.name] = len(arm.data.bones)
    verts = sum(len(m.data.vertices) for m in meshes)
    tris = sum(len(m.data.polygons) for m in meshes)
    actions = sorted(a.name for a in bpy.data.actions)
    nla_strips = {}
    for arm in arms:
        if arm.animation_data:
            for track in arm.animation_data.nla_tracks:
                for strip in track.strips:
                    nla_strips.setdefault(arm.name, []).append(strip.name)
    # skin-weight stats: one pass over vertices, accumulate per group.
    weight_stats = {}
    for mesh in meshes:
        groups = {vg.index: vg.name for vg in mesh.vertex_groups}
        acc = {name: {"verts": 0, "max": 0.0, "sum": 0.0}
               for name in groups.values()}
        for v in mesh.data.vertices:
            for g in v.groups:
                name = groups.get(g.group)
                if name is None:
                    continue
                a = acc[name]
                a["verts"] += 1
                a["max"] = max(a["max"], g.weight)
                a["sum"] += g.weight
        for name, a in acc.items():
            weight_stats[f"{mesh.name}:{name}"] = {
                "verts": a["verts"],
                "max": round(a["max"], 4),
                "mean": round(a["sum"] / a["verts"], 4) if a["verts"] else 0.0,
            }
    return {
        "armatures": len(arms),
        "bones": bones,
        "total_bones": sum(bones.values()),
        "meshes": len(meshes),
        "verts": verts,
        "tris": tris,
        "actions": actions,
        "action_count": len(actions),
        "nla_strips": nla_strips,
        "weight_stats": weight_stats,
    }


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    if not args["input"]:
        print("ERROR: --input IN.glb is required")
        return 2
    in_path = os.path.abspath(args["input"])
    if not os.path.isfile(in_path):
        print(f"ERROR: input not found: {in_path}")
        return 2
    if not in_path.lower().endswith(".glb"):
        print(f"ERROR: input must be a .glb file: {in_path}")
        return 2
    out = args["output"]
    if not out:
        folder = os.path.dirname(in_path)
        base = os.path.splitext(os.path.basename(in_path))[0]
        out = os.path.join(folder, base + "-blender51.fbx")
    out = os.path.abspath(out)
    if os.path.normcase(out) == os.path.normcase(in_path):
        print("ERROR: --output must not overwrite the input file")
        return 2
    if os.path.exists(out):
        print(f"NOTE: overwriting existing output file (not the input): {out}")

    try:
        before_glb = measure_glb(in_path)
    except Exception as e:  # noqa: BLE001 - bad GLB must fail loudly
        print(f"ERROR: cannot measure input GLB: {e}")
        return 2
    print(f"input: {in_path} ({before_glb['bytes']} B, "
          f"{len(before_glb['animations'])} clips, "
          f"{before_glb['verts']} verts, {before_glb['tris']} tris)")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        bpy.ops.preferences.addon_enable(module="io_scene_gltf2")
    except Exception:
        pass
    try:
        bpy.ops.import_scene.gltf(filepath=in_path)
    except Exception as e:  # noqa: BLE001 - import failure must fail loudly
        print(f"ERROR: GLB import failed: {e}")
        return 2
    before_scene = measure_scene()
    print(f"imported: {before_scene['armatures']} armature(s), "
          f"{before_scene['total_bones']} bones, "
          f"{before_scene['action_count']} actions, "
          f"{before_scene['verts']} verts")

    try:
        bpy.ops.preferences.addon_enable(module="io_scene_fbx")
    except Exception:
        pass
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
    after_bytes = os.path.getsize(out)
    print(f"exported FBX: {out} ({after_bytes} B)")

    summary = {
        "ok": True,
        "input": in_path,
        "output": out,
        "before_glb": before_glb,
        "before_scene": before_scene,
        "fbx_bytes": after_bytes,
        "fbx_md5": md5(out),
        "verified": False,
        "verify": {},
    }

    if args["verify"]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        try:
            bpy.ops.import_scene.fbx(filepath=out)
        except Exception as e:  # noqa: BLE001 - verify import failure is a result
            summary["ok"] = False
            summary["verify"]["error"] = f"FBX re-import failed: {e}"
            print("EXPORTFBX_JSON_BEGIN")
            print(json.dumps(summary, indent=2))
            print("EXPORTFBX_JSON_END")
            return 1
        after_scene = measure_scene()
        summary["after_scene"] = after_scene
        v = {}
        v["bones_before"] = before_scene["total_bones"]
        v["bones_after"] = after_scene["total_bones"]
        v["bones_match"] = v["bones_before"] == v["bones_after"]
        # Clip names: FBX import may keep takes as actions or as NLA
        # strips; accept either source as the clip list. Names are
        # normalized (FBX `Armature|Armature|Take` -> `Take`).
        before_clips = set(norm_clip(n) for n in before_scene["actions"])
        after_clips = set(norm_clip(n) for n in after_scene["actions"])
        for strips in after_scene["nla_strips"].values():
            after_clips.update(norm_clip(s) for s in strips)
        v["clips_before"] = sorted(before_clips)
        v["clips_after"] = sorted(after_clips)
        v["clips_after_raw"] = sorted(after_scene["actions"])
        v["clips_missing"] = sorted(before_clips - after_clips)
        v["clips_extra"] = sorted(after_clips - before_clips)
        v["clips_match"] = not v["clips_missing"]
        # Weight check: every before-group must exist after with max
        # weight within tolerance. A group that is EMPTY before (0
        # verts / max 0.0 — e.g. the Root group the glTF importer
        # creates although no vertex uses it) may be dropped by the
        # FBX round trip; that is reported, not counted as a failure.
        wfail = []
        dropped_empty = []
        for key, st in before_scene["weight_stats"].items():
            group = key.split(":", 1)[1]
            match = None
            for k2, st2 in after_scene["weight_stats"].items():
                if k2.split(":", 1)[1] == group:
                    match = st2
                    break
            if match is None:
                if st["verts"] == 0 or st["max"] == 0.0:
                    dropped_empty.append(group)
                else:
                    wfail.append(f"{group}: missing after re-import")
            elif abs(match["max"] - st["max"]) > WEIGHT_TOL:
                wfail.append(f"{group}: max {st['max']} -> {match['max']}")
        v["weight_failures"] = wfail
        v["dropped_empty_groups"] = dropped_empty
        v["weights_match"] = not wfail
        v["verts_before"] = before_scene["verts"]
        v["verts_after"] = after_scene["verts"]
        v["verts_match"] = v["verts_before"] == v["verts_after"]
        summary["verify"] = v
        summary["verified"] = bool(v["bones_match"] and v["clips_match"]
                                   and v["weights_match"] and v["verts_match"])
        summary["ok"] = summary["verified"]
        print(f"verify: bones {v['bones_before']}->{v['bones_after']} "
              f"({'OK' if v['bones_match'] else 'FAIL'}), clips "
              f"{len(v['clips_before'])}->{len(v['clips_after'])} "
              f"({'OK' if v['clips_match'] else 'FAIL: ' + str(v['clips_missing'])}), "
              f"weights {'OK' if v['weights_match'] else 'FAIL: ' + str(wfail)}, "
              f"verts {v['verts_before']}->{v['verts_after']}")
    else:
        summary["verify"] = {"skipped": True}

    print("EXPORTFBX_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("EXPORTFBX_JSON_END")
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
