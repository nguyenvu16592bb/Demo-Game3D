"""BVH -> FBX retarget in Blender 5.1 (Demo-Game3D FBX mocap pipeline).

Takes a BVH motion clip (extracted from an imported video on the web page,
or a CMU BVH) and a rigged character (GLB / FBX / .blend) and retargets the
motion onto the character's rig, then exports an FBX with the baked clip.

  blender --background --python bvh_to_fbx_blender51.py -- \
      --bvh CLIP.bvh --char CHAR.glb --out OUT.fbx [--clip NAME]
      [--scale auto|FLOAT] [--no-root-motion] [--frames N] [--fps FPS]

Arguments (everything after `--`):
  --bvh FILE      BVH motion file (required). 31-joint CMU layout and the
                  31-joint MonkForm layout (same joint names) are supported;
                  any BVH with Hips/Spine/arms/legs parses, unknown joints
                  are skipped and reported.
  --char FILE     rigged character: .glb / .fbx / .blend (required).
  --out FILE      output .fbx (required). A .blend copy is saved next to it.
  --clip NAME     action/clip name in the FBX (default: BVH file stem).
  --scale auto|F  scale from BVH units to metres. `auto` (default) matches
                  the BVH rest height to the character mesh height and
                  prints the factor. CMU BVH units are ~0.057 m; a BVH
                  already in metres (MonkForm, root Y ~0.5-0.8) scales by
                  character_height / bvh_rest_height instead.
  --no-root-motion  keep the hips at their rest position (drop the BVH
                  root translation, keep only rotation + vertical bob off).
                  Default keeps full root motion and reports its travel.
  --frames N      bake only the first N BVH frames (default: all).
  --fps FPS       scene/export fps override (default: BVH frame time).

Method (no Blender BVH importer involved — the BVH is parsed here):
  1. Parse the BVH hierarchy (brace-matched, End Sites kept for height)
     + motion frames. Rest pose = all channel values zero.
  2. Map joints by anatomical role: the 23-role table from js/mapping.js
     (ROLES + ROLE_FALLBACKS, ported exactly) is applied to BOTH the BVH
     joint names and the target bone names; roles present on both sides
     are paired. Bones shared by several roles (Mixamo 21: Spine1 serves
     spine2/chest/upperChest) are reported as `shared`, never silently.
     BVH dummy joints with zero rotation on every frame (CMU LHipJoint /
     RHipJoint / LeftShoulder / RightShoulder) are skipped — unless the
     motion for that segment lives on a NEIGHBOUR joint. Some BVH
     exporters (the MonkForm video-mocap file) store the thigh swing on
     the parent LHipJoint and the arm swing on LeftShoulder, leaving
     LeftUpLeg / LeftArm at exactly 0. For a dummy canonical source the
     script substitutes, in order: (a) the parent, if the canonical
     joint sits at the parent's location (offset < 2% of rest height)
     and the parent moves; (b) the first moving descendant. One source
     joint drives at most one target bone; if the substitute is already
     claimed, the DEEPER target bone wins (upperArm beats shoulder: a
     frozen clavicle is invisible, a frozen upper arm breaks the whole
     arm chain) and the loser is reported skipped.
  3. Forward-kinematics the BVH per frame (BVH space, Y-up), convert to
     Blender space (x, y, z) -> (x, -z, y), and transfer each source bone
     onto the matching target bone with a REST-DIRECTION frame correction:
         R_target_world = R_src_anim * F_src * F_tgt^-1 * R_tgt_rest
     where F_src / F_tgt are orthonormal frames built from the bone's
     REST DIRECTION (head->tail) plus the character forward axis.
     The plain world-delta (R_src_anim * R_tgt_rest) is WRONG here and
     was the first version's bug: in BVH the rest rotation of every bone
     is identity while the bone itself points along its OFFSET, so the
     CMU T-pose rest has the thighs splayed 20 deg outward and the arms
     horizontal. The plain delta carried that 20 deg onto the Mixamo
     target (legs abducted, feet floated 0.10 m). The frame factor
     (F_src * F_tgt^-1) cancels the rest-direction mismatch, so the
     target bone points the same WORLD direction as the source bone.
     Target bone local rotation is solved from the desired world matrix
     through the parent chain (parents first). The root (hips) has no
     rest direction and keeps the plain world delta.
  4. Bake location+quaternion keyframes for the mapped bones only,
     verify (bone/frame counts, NaN scan, wrist swing forward vs lateral),
     export FBX (bake_anim, no leaf bones).

What it does NOT do: it cannot invent motion for target bones with no
BVH source (fingers, face, twists stay at rest — reported), and it does
not fix a wrong rest orientation: if the target rig faces +Y instead of
-Y the clip still bakes, but the wrist-swing check will flag it
(forward travel ~ lateral travel).

Run with Blender 5.1 headless; py_compile-clean, no network, no add-ons.
"""

import json
import math
import os
import re
import statistics
import sys

import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------------------
# Role table — port of js/mapping.js ROLES + ROLE_FALLBACKS (exact aliases).
# ---------------------------------------------------------------------------
ROLES = [
    ("hips", "Root / Hips", ["Hips", "Pelvis", "pelvis", "mixamorig:Hips", "CC_Base_Hip"]),
    ("spine", "Spine", ["Spine", "Spine1", "Spine01", "spine_01", "spine1", "spine", "CC_Base_Spine01"]),
    ("spine2", "Spine2", ["Spine2", "Spine02", "spine_02", "spine2", "spine.001", "CC_Base_Spine02"]),
    ("chest", "Chest", ["Chest", "spine_03", "spine3", "spine.002", "CC_Base_Chest"]),
    ("upperChest", "UpperChest", ["UpperChest", "spine_04", "spine.003", "CC_Base_UpperChest"]),
    ("neck", "Neck", ["Neck", "Neck01", "neck_01", "neck", "CC_Base_Neck"]),
    ("head", "Head", ["Head", "head", "CC_Base_Head"]),
    ("shoulderL", "Shoulder L", ["LeftShoulder", "Clavicle_L", "clavicle_l", "shoulder.L", "CC_Base_L_Clavicle"]),
    ("shoulderR", "Shoulder R", ["RightShoulder", "Clavicle_R", "clavicle_r", "shoulder.R", "CC_Base_R_Clavicle"]),
    ("upperArmL", "UpperArm L", ["LeftArm", "UpperArm_L", "upperarm_l", "shoulder_L", "upper_arm.L", "CC_Base_L_Upperarm"]),
    ("upperArmR", "UpperArm R", ["RightArm", "UpperArm_R", "upperarm_r", "shoulder_R", "upper_arm.R", "CC_Base_R_Upperarm"]),
    ("foreArmL", "ForeArm L", ["LeftForeArm", "ForeArm_L", "lowerarm_l", "forearm_l", "elbow_L", "forearm.L", "CC_Base_L_Forearm"]),
    ("foreArmR", "ForeArm R", ["RightForeArm", "ForeArm_R", "lowerarm_r", "forearm_r", "elbow_R", "forearm.R", "CC_Base_R_Forearm"]),
    ("handL", "Hand L", ["LeftHand", "Hand_L", "hand_l", "hand_L", "hand.L", "CC_Base_L_Hand"]),
    ("handR", "Hand R", ["RightHand", "Hand_R", "hand_r", "hand_R", "hand.R", "CC_Base_R_Hand"]),
    ("thighL", "Thigh L", ["LeftUpLeg", "Thigh_L", "thigh_l", "hip_L", "thigh.L", "CC_Base_L_Thigh"]),
    ("thighR", "Thigh R", ["RightUpLeg", "Thigh_R", "thigh_r", "hip_R", "thigh.R", "CC_Base_R_Thigh"]),
    ("calfL", "Calf L", ["LeftLeg", "Calf_L", "calf_l", "knee_L", "shin.L", "CC_Base_L_Calf"]),
    ("calfR", "Calf R", ["RightLeg", "Calf_R", "calf_r", "knee_R", "shin.R", "CC_Base_R_Calf"]),
    ("footL", "Foot L", ["LeftFoot", "Foot_L", "foot_l", "foot_L", "foot.L", "CC_Base_L_Foot"]),
    ("footR", "Foot R", ["RightFoot", "Foot_R", "foot_r", "foot_R", "foot.R", "CC_Base_R_Foot"]),
    ("toeL", "Toe L", ["LeftToeBase", "Toe_L", "toe_l", "toe.L", "toe0_L", "CC_Base_L_ToeBase"]),
    ("toeR", "Toe R", ["RightToeBase", "Toe_R", "toe_r", "toe.R", "toe0_R", "CC_Base_R_ToeBase"]),
]
ROLE_FALLBACKS = {
    "spine": ["Spine", "Spine1"],
    "spine2": ["Spine1", "Spine", "Chest"],
    "chest": ["Spine1", "Spine2", "Spine"],
    "upperChest": ["Chest", "Spine2", "Spine1"],
    "toeL": ["Foot_L", "foot_l", "ball_l", "LeftFoot"],
    "toeR": ["Foot_R", "foot_r", "ball_r", "RightFoot"],
}


def _strip_prefix(name):
    # Same as mapping.js stripPrefix: 'mixamorig:Hips' / 'mixamorigHips' /
    # 'ModelmixamorigHips' -> 'Hips'.
    name = re.sub(r"^Model(?=mixamorig:?)", "", name)
    return re.sub(r"^mixamorig:?", "", name)


def auto_map_with_fallbacks(bone_names):
    """Port of mapping.js autoMapWithFallbacks. Returns dict with map,
    mapped, total, coverage, strict_mapped, shared, warnings, summary."""
    by_name = {_strip_prefix(b): b for b in bone_names}
    strict_map, warnings, mapped = {}, [], 0
    for role_id, label, aliases in ROLES:
        cands = [by_name[_strip_prefix(a)] for a in aliases if _strip_prefix(a) in by_name]
        uniq = list(dict.fromkeys(cands))
        if not uniq:
            strict_map[role_id] = None
            warnings.append({"role": role_id, "level": "High" if role_id == "chest" else "Medium",
                             "text": "%s missing — no bone matches this role." % label})
        elif len(uniq) == 1:
            strict_map[role_id] = uniq[0]
            mapped += 1
        else:
            strict_map[role_id] = None
            warnings.append({"role": role_id, "level": "High",
                             "text": "%s ambiguous (%d candidates: %s). Pick one manually."
                             % (label, len(uniq), ", ".join(uniq))})
    result = dict(strict_map)
    shared, strict_mapped = {}, mapped
    for role_id, _label, _aliases in ROLES:
        if result[role_id]:
            continue
        fb = None
        for a in ROLE_FALLBACKS.get(role_id, []):
            if _strip_prefix(a) in by_name:
                fb = by_name[_strip_prefix(a)]
                break
        if fb:
            result[role_id] = fb
            shared[role_id] = fb
            mapped += 1
    coverage = mapped / len(ROLES)
    left = [w for w in warnings if not result[w["role"]]]
    summary = "%d/%d roles mapped (%d%%)" % (mapped, len(ROLES), round(coverage * 100))
    if shared:
        summary += ", %d shared (%s)" % (len(shared), ", ".join("%s->%s" % kv for kv in shared.items()))
    return {"map": result, "mapped": mapped, "total": len(ROLES), "coverage": coverage,
            "strict_mapped": strict_mapped, "shared": shared, "warnings": left,
            "ready": coverage >= 0.8, "summary": summary}


# ---------------------------------------------------------------------------
# BVH parser (brace-matched; End Sites kept as children named "End Site").
# ---------------------------------------------------------------------------
class BvhJoint:
    __slots__ = ("name", "offset", "channels", "children", "parent")

    def __init__(self, name, parent=None):
        self.name = name
        self.offset = Vector((0.0, 0.0, 0.0))
        self.channels = []  # e.g. ["Xposition","Yposition","Zposition","Zrotation",...]
        self.children = []
        self.parent = parent


_TOKEN_RE = re.compile(r"[{}]|[^\s{}]+")


def parse_bvh(path):
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        text = f.read()
    hier_text, _, motion_text = text.partition("MOTION")
    tokens = _TOKEN_RE.findall(hier_text)
    pos = [0]

    def peek():
        return tokens[pos[0]] if pos[0] < len(tokens) else None

    def nxt():
        t = tokens[pos[0]]
        pos[0] += 1
        return t

    def parse_joint(name, parent):
        joint = BvhJoint(name, parent)
        assert nxt() == "{", "expected { after %s" % name
        while True:
            t = nxt()
            if t == "}":
                return joint
            if t == "OFFSET":
                joint.offset = Vector((float(nxt()), float(nxt()), float(nxt())))
            elif t == "CHANNELS":
                n = int(nxt())
                joint.channels = [nxt() for _ in range(n)]
            elif t in ("JOINT", "ROOT"):
                child = parse_joint(nxt(), joint)
                joint.children.append(child)
            elif t == "End":
                # "End Site { OFFSET ... }"
                assert nxt() == "Site"
                assert nxt() == "{"
                end = BvhJoint("End Site", joint)
                while True:
                    t2 = nxt()
                    if t2 == "}":
                        break
                    if t2 == "OFFSET":
                        end.offset = Vector((float(nxt()), float(nxt()), float(nxt())))
                joint.children.append(end)
            # unknown tokens are skipped

    root = None
    while pos[0] < len(tokens):
        t = nxt()
        if t in ("ROOT", "JOINT"):
            root = parse_joint(nxt(), None)
        elif t == "HIERARCHY":
            continue
        else:
            continue
    # motion
    m = re.search(r"Frames:\s*(\d+)\s*\nFrame Time:\s*([0-9.]+)", motion_text)
    if not m:
        raise ValueError("BVH MOTION block has no Frames/Frame Time")
    n_frames, frame_time = int(m.group(1)), float(m.group(2))
    mot_lines = motion_text.splitlines()
    data_start = 0
    for k, ln in enumerate(mot_lines):
        if ln.strip().startswith("Frame Time:"):
            data_start = k + 1
            break
    lines = [ln for ln in mot_lines[data_start:] if ln.strip()]
    frames = []
    for ln in lines[:n_frames]:
        frames.append([float(v) for v in ln.split()])
    if len(frames) != n_frames:
        raise ValueError("BVH has %d frames, header says %d" % (len(frames), n_frames))
    return root, frames, frame_time


def iter_joints(root):
    """Depth-first pre-order: BVH motion channels follow the hierarchy
    order, so channel offsets MUST be counted in DFS order (the old BFS
    order mis-assigned channels and flagged Spine/RightHand as dummy)."""
    out = []

    def walk(j):
        out.append(j)
        for c in j.children:
            walk(c)

    walk(root)
    return out


def fk_bvh(root, frame_values):
    """Forward kinematics in BVH space (Y-up, BVH units). Returns
    {joint: (world_pos Vector, world_rot Matrix 3x3)} for every joint
    except End Sites (their world pos is returned too, rotation identity).
    Channel order is honoured as listed (M = M @ R_axis per channel)."""
    # channel start index per joint, in hierarchy order
    starts, idx = {}, 0
    for j in iter_joints(root):
        starts[j.name + str(id(j))] = idx
        idx += len(j.channels)
    out = {}

    def walk(joint, parent_pos, parent_rot, cursor):
        # cursor = channel index into frame_values for this joint
        pos = Vector(joint.offset)
        rot = Matrix.Identity(3)
        cur = cursor
        loc = Vector((0.0, 0.0, 0.0))
        for ch in joint.channels:
            v = frame_values[cur]
            cur += 1
            if ch == "Xposition":
                loc.x = v
            elif ch == "Yposition":
                loc.y = v
            elif ch == "Zposition":
                loc.z = v
            elif ch == "Xrotation":
                rot = rot @ Matrix.Rotation(math.radians(v), 3, "X")
            elif ch == "Yrotation":
                rot = rot @ Matrix.Rotation(math.radians(v), 3, "Y")
            elif ch == "Zrotation":
                rot = rot @ Matrix.Rotation(math.radians(v), 3, "Z")
        if joint.parent is None:
            # root: motion position replaces the offset (offset is 0 anyway)
            world_pos = loc + parent_rot @ pos
            world_rot = parent_rot @ rot
        else:
            world_pos = parent_pos + parent_rot @ pos
            world_rot = parent_rot @ rot
        out[joint] = (world_pos, world_rot)
        child_cursor = cur
        # children consume channels AFTER this joint's channels, in order
        for child in joint.children:
            child_cursor = walk(child, world_pos, world_rot, child_cursor)
        return child_cursor

    walk(root, Vector((0.0, 0.0, 0.0)), Matrix.Identity(3), 0)
    return out


def direction_frame(direction, fwd=None):
    """Orthonormal frame (columns X, Y, Z) with Y = bone rest direction
    and X as close as possible to perpendicular-to-forward. Used for the
    rest-direction correction in the retarget (see step 3)."""
    if fwd is None:
        fwd = FWD_REF
    y = Vector(direction).normalized()
    x = fwd.cross(y)
    if x.length < 1e-6:
        x = Vector((1.0, 0.0, 0.0)) if abs(y.x) < 0.9 else Vector((0.0, 1.0, 0.0))
    else:
        x.normalize()
    z = x.cross(y)
    m = Matrix.Identity(3)
    m.col[0], m.col[1], m.col[2] = x, y, z
    return m


FWD_REF = Vector((0.0, -1.0, 0.0))  # character faces -Y in Blender

# BVH (x, y, z) Y-up -> Blender (x, -z, y) Z-up. Orthogonal, so inverse = transpose.
C_BVH_TO_BLENDER = Matrix(((1.0, 0.0, 0.0),
                           (0.0, 0.0, -1.0),
                           (0.0, 1.0, 0.0)))


def bvh_to_blender_rot(r_bvh):
    return C_BVH_TO_BLENDER @ r_bvh @ C_BVH_TO_BLENDER.transposed()


def bvh_to_blender_pos(p_bvh, scale):
    return C_BVH_TO_BLENDER @ (p_bvh * scale)


# ---------------------------------------------------------------------------
# CLI / character import
# ---------------------------------------------------------------------------
def parse_args(argv):
    args = {"bvh": None, "char": None, "out": None, "clip": None,
            "scale": "auto", "no_root_motion": False, "frames": None, "fps": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--bvh" and i + 1 < len(argv):
            args["bvh"] = argv[i + 1]; i += 2
        elif a == "--char" and i + 1 < len(argv):
            args["char"] = argv[i + 1]; i += 2
        elif a == "--out" and i + 1 < len(argv):
            args["out"] = argv[i + 1]; i += 2
        elif a == "--clip" and i + 1 < len(argv):
            args["clip"] = argv[i + 1]; i += 2
        elif a == "--scale" and i + 1 < len(argv):
            args["scale"] = argv[i + 1]; i += 2
        elif a == "--no-root-motion":
            args["no_root_motion"] = True; i += 1
        elif a == "--frames" and i + 1 < len(argv):
            args["frames"] = int(argv[i + 1]); i += 2
        elif a == "--fps" and i + 1 < len(argv):
            args["fps"] = float(argv[i + 1]); i += 2
        else:
            i += 1
    return args


def import_character(path):
    ext = os.path.splitext(path)[1].lower()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext == ".glb":
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=path)
    else:
        raise ValueError("unsupported character file: %s (use .glb/.fbx/.blend)" % ext)
    arms = [o for o in bpy.data.objects if o.type == "ARMATURE"]
    if not arms:
        raise ValueError("no armature found in %s" % path)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    # The glTF importer leaves an 'Icosphere' mesh object in the scene
    # (not part of the character — the GLB itself has 1 mesh). It is a
    # 2 m sphere at the origin: counting it would report the character
    # as 2.00 m tall and export a junk sphere into the FBX.
    kept, dropped = [], []
    for m in meshes:
        (dropped if m.name == "Icosphere" else kept).append(m)
    if dropped:
        print("excluded non-character mesh(es): %s" % [m.name for m in dropped])
    return arms[0], kept


def mesh_height(meshes):
    """Mesh bbox height in Blender metres (Z range, world space)."""
    zmin, zmax = None, None
    for m in meshes:
        for corner in m.bound_box:
            z = (m.matrix_world @ Vector(corner)).z
            zmin = z if zmin is None else min(zmin, z)
            zmax = z if zmax is None else max(zmax, z)
    if zmin is None:
        return None
    return zmax - zmin


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    if not args["bvh"] or not args["char"] or not args["out"]:
        print("ERROR: --bvh BVH --char CHAR.glb --out OUT.fbx are required")
        return 2
    clip_name = args["clip"] or os.path.splitext(os.path.basename(args["bvh"]))[0]

    # ---- 1. parse BVH ----
    root, frames, frame_time = parse_bvh(args["bvh"])
    bvh_joints = [j for j in iter_joints(root) if j.name != "End Site"]
    bvh_names = [j.name for j in bvh_joints]
    n_frames = len(frames)
    if args["frames"]:
        n_frames = min(n_frames, args["frames"])
    bvh_fps = 1.0 / frame_time if frame_time > 0 else 24.0
    print("BVH: %s — %d joints, %d frames @ %.2f fps (baking %d)"
          % (args["bvh"], len(bvh_joints), len(frames), bvh_fps, n_frames))
    # dummy joints: zero rotation on every sampled frame (sample <= 200 frames)
    sample_idx = list(range(0, len(frames), max(1, len(frames) // 200)))
    # channel offsets per joint (hierarchy order)
    chan_off, idx = {}, 0
    for j in bvh_joints:
        chan_off[id(j)] = idx
        idx += len(j.channels)
    dummy = []
    for j in bvh_joints:
        off = chan_off[id(j)]
        rot_vals = [abs(frames[f][off + k]) for f in sample_idx
                    for k, ch in enumerate(j.channels) if "rotation" in ch]
        if rot_vals and max(rot_vals) == 0.0:
            dummy.append(j.name)
    print("BVH dummy joints (0 rotation on all sampled frames, skipped): %s" % dummy)

    # rest pose (zero channels) + rest height incl. End Sites
    zero = [0.0] * idx
    rest_fk = fk_bvh(root, zero)
    # Root Y position channel index (root channels list 'Xposition',
    # 'Yposition', 'Zposition' first, but do not assume the order).
    ypos_idx = root.channels.index("Yposition") if "Yposition" in root.channels else 1
    root_ys = [fr[ypos_idx] for fr in frames]
    median_root_y = statistics.median(root_ys)
    min_root_y = min(root_ys)
    rest_height_units = max(p.y for p, _r in rest_fk.values()) + median_root_y
    print("BVH rest height: %.2f units (median root Y %.2f + head %.2f); "
          "root Y min %.2f median %.2f max %.2f"
          % (rest_height_units, median_root_y,
             max(p.y for p, _r in rest_fk.values()),
             min_root_y, median_root_y, max(root_ys)))

    # ---- 2. import character ----
    arm, meshes = import_character(args["char"])
    print("character: %s — armature %r, %d bones, %d meshes"
          % (args["char"], arm.name, len(arm.data.bones), len(meshes)))
    tgt_names = [b.name for b in arm.data.bones]
    char_h = mesh_height(meshes)
    print("character mesh height: %s m" % ("%.4f" % char_h if char_h else "n/a (no mesh)"))
    # armature object must be identity for the matrix math below
    mw = arm.matrix_world
    rot_dev = max(abs(v) for row in (mw.to_3x3() - Matrix.Identity(3)) for v in row)
    if rot_dev > 1e-6 or mw.translation.length > 1e-6:
        print("WARNING: armature object transform is not identity — applying it")
        bpy.context.view_layer.objects.active = arm
        arm.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bpy.ops.object.mode_set(mode="OBJECT")

    # ---- 4. role mapping (both sides, same table) ----
    src_map = auto_map_with_fallbacks(bvh_names)
    tgt_map = auto_map_with_fallbacks(tgt_names)

    # ---- 3. scale ----
    # auto = target hips height / BVH ground-contact hips height (MIN root
    # Y, the moment a foot is on the floor). NOT total-height matching:
    # the CMU skeleton's legs are ~65% of its height, the chibi nv2's
    # ~48%, so height-matching (scale 0.039) would float nv2's feet
    # ~0.18 m above the floor. Hips-matching keeps the feet on the
    # ground; the price is a smaller motion amplitude (reported).
    hips_z = None
    if args["scale"] == "auto":
        hips_tgt_name = tgt_map["map"].get("hips")
        if not hips_tgt_name:
            print("ERROR: --scale auto needs a hips bone on the target; pass --scale FLOAT")
            return 2
        hips_z = Vector(arm.data.bones[hips_tgt_name].head_local).z
        scale = hips_z / min_root_y
        print("scale BVH->metres: %.6f (target hips %.3f m / BVH min root Y %.2f units; "
              "height-match would be %.6f)"
              % (scale, hips_z, min_root_y, char_h / rest_height_units if char_h else 0))
    else:
        scale = float(args["scale"])
        print("scale BVH->metres: %.6f (explicit)" % scale)
    print("BVH roles: " + src_map["summary"])
    print("target roles: " + tgt_map["summary"])
    joint_by_name = {j.name: j for j in bvh_joints}
    tgt_depth = {}
    def _tgt_depth(name):
        d, b = 0, next(b for b in arm.data.bones if b.name == name)
        while b.parent is not None:
            d += 1
            b = b.parent
        return d
    pairs = []          # (role, src_joint, tgt_bone)
    conflicts, skipped, substitutes = [], [], []
    used_tgt = {}       # tgt bone -> (role, src)
    used_src = {}       # src joint -> (role, tgt)
    pending = []        # roles whose canonical source is dummy
    def claim(role_id, s, t):
        used_tgt[t] = (role_id, s)
        used_src[s] = (role_id, t)
        pairs.append((role_id, s, t))
    # pass 1: canonical sources that actually move
    for role_id, _label, _aliases in ROLES:
        s = src_map["map"].get(role_id)
        t = tgt_map["map"].get(role_id)
        if not s or not t:
            skipped.append(role_id)
            continue
        if s in dummy:
            pending.append(role_id)
            continue
        if t in used_tgt and used_tgt[t][1] != s:
            conflicts.append("%s: %s already drives %s (from %s), %s ignored"
                             % (role_id, t, used_tgt[t][0], used_tgt[t][1], s))
            skipped.append(role_id + " (shared-bone conflict)")
            continue
        claim(role_id, s, t)
    # pass 2: dummy canonicals -> parent (same location) or first moving
    # descendant; deeper target bone wins a source conflict
    for role_id in pending:
        s_canon = src_map["map"][role_id]
        t = tgt_map["map"].get(role_id)
        j = joint_by_name[s_canon]
        sub = None
        # (a) parent, if the canonical joint sits on the parent AND the
        # parent is a dedicated joint for this chain (exactly one child:
        # LHipJoint -> LeftUpLeg). A branching parent (Spine1 -> Neck +
        # both shoulders) is a different body segment, not a substitute.
        p = j.parent
        if (p is not None and p.name not in dummy and p.name != "End Site"
                and j.offset.length < 0.02 * rest_height_units
                and len(p.children) == 1):
            sub = p.name
        # (b) first moving descendant (DFS)
        if sub is None:
            stack = list(j.children)
            while stack and sub is None:
                c = stack.pop(0)
                if c.name not in dummy and c.name != "End Site":
                    sub = c.name
                else:
                    stack = list(c.children) + stack
        if sub is None:
            skipped.append(role_id + " (dummy " + s_canon + ", no moving neighbour)")
            continue
        if t in used_tgt and used_tgt[t][1] != sub:
            skipped.append(role_id + " (target " + t + " already driven by "
                           + used_tgt[t][0] + ")")
            continue
        if sub in used_src:
            other_role, other_t = used_src[sub]
            if _tgt_depth(t) > _tgt_depth(other_t):
                pairs[:] = [pr for pr in pairs if pr[0] != other_role]
                del used_tgt[other_t]
                skipped.append(other_role + " (source " + sub + " reassigned to " + role_id + ")")
                substitutes.append("%s: %s dummy, using %s (reassigned from %s)"
                                   % (role_id, s_canon, sub, other_role))
            else:
                skipped.append(role_id + " (dummy " + s_canon + "; " + sub
                               + " already drives " + other_role + ")")
                continue
        else:
            substitutes.append("%s: %s dummy, using %s" % (role_id, s_canon, sub))
        claim(role_id, sub, t)
    print("paired roles: %d/23  skipped: %s" % (len(pairs), skipped))
    for c in conflicts:
        print("CONFLICT: " + c)
    for s in substitutes:
        print("SUBSTITUTE: " + s)
    if len(pairs) < 10:
        print("ERROR: too few paired roles (%d) — refusing to bake a broken clip" % len(pairs))
        return 2
    # rest-direction frames per mapped pair (Blender space)
    def rest_dir_src(joint):
        # direction head -> first descendant head in the zero-pose FK
        # (recurse: zero-offset joints like LeftUpLeg / LeftArm sit
        # exactly on their parent; the offset alone also fails for
        # zero-offset joints like Spine1)
        p0 = Vector(rest_fk[joint][0])
        stack = list(joint.children)
        while stack:
            child = stack.pop(0)
            d = Vector(rest_fk[child][0]) - p0
            if d.length > 1e-6:
                return C_BVH_TO_BLENDER @ d.normalized()
            stack = list(child.children) + stack
        return None

    frame_src, frame_tgt = {}, {}
    for role, s_name, t_name in pairs:
        s_joint = next(j for j in bvh_joints if j.name == s_name)
        d_s = rest_dir_src(s_joint)
        b = arm.data.bones[t_name]
        d_t = (Vector(b.tail_local) - Vector(b.head_local))
        d_t = d_t.normalized() if d_t.length > 1e-9 else None
        if d_s is not None and d_t is not None:
            frame_src[t_name] = direction_frame(d_s)
            frame_tgt[t_name] = direction_frame(d_t)
        else:
            # no rest direction (root-like bone): factor stays identity
            frame_src[t_name] = Matrix.Identity(3)
            frame_tgt[t_name] = Matrix.Identity(3)
            print("frame fallback (identity) for %s: d_s=%s d_t=%s" % (t_name, d_s, d_t))
    src_by_name = {j.name: j for j in bvh_joints}
    # source rest world rotations (Blender space) per joint
    src_rest = {j: bvh_to_blender_rot(r) for j, (_p, r) in rest_fk.items() if j.name != "End Site"}
    src_rest_pos = {j: bvh_to_blender_pos(p, scale) for j, (p, _r) in rest_fk.items() if j.name != "End Site"}
    # target rest matrices (armature space)
    tgt_rest = {b.name: Matrix(b.matrix_local) for b in arm.data.bones}
    tgt_rest_rot = {n: m.to_3x3() for n, m in tgt_rest.items()}
    # parent chain order: parents first
    def depth(bone):
        d, b = 0, bone
        while b.parent is not None:
            d += 1
            b = b.parent
        return d
    tgt_bones_sorted = sorted(arm.data.bones, key=depth)
    tgt_parent = {b.name: (b.parent.name if b.parent else None) for b in arm.data.bones}
    pair_by_tgt = {t: (role, s) for role, s, t in pairs}
    hips_role = pair_by_tgt.get(tgt_map["map"].get("hips") or "")
    hips_tgt = tgt_map["map"].get("hips")
    hips_src = src_map["map"].get("hips")

    # ---- 5. bake ----
    scene = bpy.context.scene
    scene.render.fps = int(round(args["fps"] or bvh_fps))
    scene.frame_start = 1
    scene.frame_end = n_frames
    action = bpy.data.actions.new(name=clip_name)
    if not arm.animation_data:
        arm.animation_data_create()
    arm.animation_data.action = action
    # ensure quaternion mode on mapped bones
    for _role, _s, t in pairs:
        arm.pose.bones[t].rotation_mode = "QUATERNION"
    # recenter: the BVH root position is absolute (the CMU subject
    # starts at XZ (0.28, 0.55) m in the capture volume). Subtract the
    # frame-1 XZ so the baked clip starts at the origin; Z (height)
    # is kept as recorded.
    _r0 = bvh_to_blender_pos(fk_bvh(root, frames[0])[root][0], scale)
    root_xz0 = Vector((_r0.x, _r0.y, 0.0))
    print("root recentered: frame-1 XZ offset (%.3f, %.3f) m removed"
          % (root_xz0.x, root_xz0.y))
    root_travel = []
    for fi in range(n_frames):
        frame = frames[fi]
        # frame FIRST: evaluating the action must not overwrite the
        # matrix_basis values we are about to set for this frame.
        scene.frame_set(fi + 1)
        src_fk = fk_bvh(root, frame)
        # desired armature-space matrices, parents first
        desired = {}
        for bone in tgt_bones_sorted:
            t = bone.name
            if t not in pair_by_tgt:
                desired[t] = tgt_rest[t]  # unmapped: rest
                continue
            role, s_name = pair_by_tgt[t]
            s_joint = src_by_name[s_name]
            src_pos, src_rot = src_fk[s_joint]
            r_src_anim = bvh_to_blender_rot(src_rot)
            if t == hips_tgt and s_name == hips_src:
                # root: no rest direction; plain world delta
                r_delta = r_src_anim @ src_rest[s_joint].transposed()
                r_tgt_world = r_delta @ tgt_rest_rot[t]
            else:
                # rest-direction frame correction (see step 3)
                r_tgt_world = (r_src_anim @ frame_src[t]
                               @ frame_tgt[t].transposed() @ tgt_rest_rot[t])
            if t == hips_tgt and s_name == hips_src:
                if args["no_root_motion"]:
                    loc = tgt_rest[t].translation
                else:
                    # The BVH root position channel is the ABSOLUTE hips
                    # position (height above the floor + travel), NOT an
                    # offset from rest — the BVH rest hips sit at y=0
                    # (all channels zero). Adding the target rest hips
                    # height on top double-counts it (bug: feet floated
                    # 0.59 m above the floor on the first Walk bake).
                    loc = bvh_to_blender_pos(src_pos, scale) - root_xz0
                    root_travel.append(loc)
                m = Matrix.Translation(loc) @ r_tgt_world.to_4x4()
            else:
                parent = tgt_parent[t]
                parent_m = desired[parent] if parent else Matrix.Identity(4)
                # local rest transform of this bone relative to its parent
                parent_rest = tgt_rest[parent] if parent else Matrix.Identity(4)
                local_rest = parent_rest.inverted() @ tgt_rest[t]
                loc = (parent_m @ local_rest).translation
                m = Matrix.Translation(loc) @ r_tgt_world.to_4x4()
            desired[t] = m
        # convert desired world matrices -> matrix_basis, then keyframe
        for bone in tgt_bones_sorted:
            t = bone.name
            if t not in pair_by_tgt:
                continue
            parent = tgt_parent[t]
            parent_m = desired[parent] if parent else Matrix.Identity(4)
            parent_rest = tgt_rest[parent] if parent else Matrix.Identity(4)
            basis = tgt_rest[t].inverted() @ parent_rest @ parent_m.inverted() @ desired[t]
            pb = arm.pose.bones[t]
            pb.matrix_basis = basis
        for _role, _s, t in pairs:
            pb = arm.pose.bones[t]
            pb.keyframe_insert(data_path="location", frame=fi + 1)
            pb.keyframe_insert(data_path="rotation_quaternion", frame=fi + 1)
        if (fi + 1) % 100 == 0:
            print("baked %d/%d frames" % (fi + 1, n_frames))
    print("baked %d frames x %d bones (%d keyed bones)" % (n_frames, len(arm.data.bones), len(pairs)))

    # ---- 6. verify on the baked action (no export yet) ----
    def bone_head_world(bone_name, frame_no):
        scene.frame_set(frame_no)
        bpy.context.view_layer.update()
        pb = arm.pose.bones[bone_name]
        return arm.matrix_world @ Vector(pb.head)

    # NaN scan over sampled frames
    nan_found = False
    for fi in range(0, n_frames, max(1, n_frames // 20)):
        scene.frame_set(fi + 1)
        bpy.context.view_layer.update()
        for _role, _s, t in pairs:
            q = arm.pose.bones[t].rotation_quaternion
            if not all(math.isfinite(v) for v in q):
                nan_found = True
    # wrist swing: forward (-Y, character faces -Y) vs lateral (X),
    # measured RELATIVE to the hips — the absolute world position
    # includes the 1.7 m root travel of the walk and would fake a
    # 1.6 m "swing". Relative swing is the real arm motion.
    hand_l = tgt_map["map"].get("handL")
    hand_r = tgt_map["map"].get("handR")
    hips_bone = tgt_map["map"].get("hips")
    swing = {}
    for side, hand in (("L", hand_l), ("R", hand_r)):
        if not hand or not hips_bone:
            continue
        # Full clip AND steady state (last 75%): CMU clips often start
        # in a T-pose for calibration, so the first frames contain a
        # T-pose -> hang drop that is not part of the walk (it inflates
        # the lateral range and wrecks the L/R phase correlation).
        rel_all, rel_steady = [], []
        for fi in range(0, n_frames, max(1, n_frames // 60)):
            w = bone_head_world(hand, fi + 1)
            h = bone_head_world(hips_bone, fi + 1)
            rel_all.append(w - h)
            if fi + 1 >= n_frames // 4:
                rel_steady.append(w - h)

        def _ranges(rel):
            ys = [p.y for p in rel]
            xs = [p.x for p in rel]
            return {"forward_m": round(max(ys) - min(ys), 4),
                    "lateral_m": round(max(xs) - min(xs), 4),
                    "vertical_m": round(max(p.z for p in rel) - min(p.z for p in rel), 4)}
        swing[side] = {"full_clip": _ranges(rel_all), "steady_last75pct": _ranges(rel_steady)}
    if root_travel:
        xs = [p.x for p in root_travel]
        ys = [p.y for p in root_travel]
        travel = math.hypot(max(xs) - min(xs), max(ys) - min(ys))
    else:
        travel = 0.0
    print("verify: NaN in sampled rotations: %s" % nan_found)
    print("verify: wrist swing (sampled %d frames): %s" % (min(61, n_frames), json.dumps(swing)))
    print("verify: root XZ travel: %.3f m (root motion %s)" % (travel, "OFF" if args["no_root_motion"] else "ON"))

    # restore rest pose for export cleanliness (action holds the motion)
    for pb in arm.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    scene.frame_set(1)

    # ---- 7. export FBX (+ .blend copy) ----
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.fbx(
        filepath=args["out"], use_selection=True,
        object_types={"ARMATURE", "MESH"},
        bake_anim=True, bake_anim_use_all_bones=True,
        bake_anim_use_nla_strips=False, bake_anim_use_all_actions=False,
        bake_anim_step=1.0, bake_anim_simplify_factor=0.0,
        add_leaf_bones=False, apply_scale_options="FBX_SCALE_ALL",
        axis_forward="-Z", axis_up="Y")
    blend_out = os.path.splitext(args["out"])[0] + ".blend"
    bpy.ops.wm.save_as_mainfile(filepath=blend_out)
    fbx_bytes = os.path.getsize(args["out"]) if os.path.exists(args["out"]) else 0
    summary = {
        "ok": True,
        "bvh": args["bvh"], "char": args["char"], "out": args["out"],
        "clip": clip_name, "fps": scene.render.fps,
        "frames_baked": n_frames, "frames_total": len(frames),
        "scale": round(scale, 6),
        "scale_basis": {"target_hips_z_m": round(hips_z, 4) if args["scale"] == "auto" else None,
                        "bvh_min_root_y_units": round(min_root_y, 2),
                        "bvh_median_root_y_units": round(median_root_y, 2),
                        "bvh_rest_height_units": round(rest_height_units, 2),
                        "char_height_m": round(char_h, 4) if char_h else None},
        "bvh_joints": len(bvh_joints), "target_bones": len(tgt_names),
        "paired_roles": len(pairs),
        "pairs": [[r, s, t] for r, s, t in pairs],
        "skipped_roles": skipped,
        "conflicts": conflicts,
        "shared": {"bvh": src_map["shared"], "target": tgt_map["shared"]},
        "dummy_joints_skipped": dummy,
        "fbx_bytes": fbx_bytes, "blend": blend_out,
        "nan_in_sampled_rotations": nan_found,
        "wrist_swing_m": swing,
        "root_travel_m": round(travel, 4),
        "root_motion": not args["no_root_motion"],
    }
    print("BVH2FBX_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("BVH2FBX_JSON_END")
    print("SAVED FBX:", args["out"], "(%d bytes)" % fbx_bytes)
    return 0


if __name__ == "__main__":
    sys.exit(main())
