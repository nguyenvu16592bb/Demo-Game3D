"""Auto-rig a mesh-only model in Blender 5.1 — Auto Rig Pro Gen AI method.

Reproduces the web pipeline (js/autorig-measure.js -> js/autorig-place.js
-> js/autorig-verify.js) INSIDE Blender, reusing the three existing
Blender 5.1 scripts (rebuild_rig_blender51.py / fix_arm_rig_blender51.py /
check_arm_rig_blender51.py) for the armature build, the elbow hinge roll
and the bend test instead of rewriting them:

  blender --background --python autorig_genai_blender51.py -- \
      --mesh CHAR.glb [--profile basic35|standard64] [--out PREFIX]
      [--rounds N] [--armature NAME] [--no-bind]

Arguments (everything after `--`):
  --mesh FILE     mesh-only character: .glb / .fbx / .blend (required).
  --profile NAME  basic35 (Mixamo names, 35 joints) or standard64
                  (_L/_R names, 64 joints). Default: basic35.
  --out PREFIX    output prefix (default: <mesh-stem>-autorig). Writes
                  PREFIX.blend, PREFIX.fbx, PREFIX-joints.json and
                  PREFIX-verify.json. The input file is NEVER overwritten.
  --rounds N      max measure -> place -> verify -> fix rounds (default 3).
  --armature NAME armature name (default "AutoRigGenAI").
  --no-bind       skip automatic skin weights (verify still runs; pose
                  checks then measure the bare armature only).

Method (same contract as the web code — measure FIRST, ratios ONLY as a
flagged fallback, nothing silently guessed):
  MEASURE (Blender Z-up; character faces -Y, left = +X; feet at z0, H = height):
    headTop    highest vertex of the head region (|x-cx|,|y-cy| < 0.12H,
               above the chin); headCenter centroid of the head vertices.
    neck       narrowest horizontal cross-section (min x-extent of central
               vertices) between shoulder and chin; the neck joint is the
               centre of the whole contiguous narrow band, not one slice.
    shoulderL/R torso half-width at chest height: the x-histogram gap
               between the dense torso slab and the sparse arm tubes;
               shoulder z is the 0.78H ratio anchor (reported as such —
               the height IS measured, the anchor is not).
    elbow/wrist arm traced as a chain of thin cross-section centroids
               ("follow the tube") from the shoulder; wrist = chain end
               minus the 0.08H hand allowance; elbow = max deviation from
               the shoulder->wrist line when the arm bends (> 0.025H),
               else the midpoint.
    hipL/R     top of each leg column (centroid of the leg-cluster verts
               in the groin band); pelvisCenter = midpoint of hips.
    knee       same chain idea as the elbow (bend point, else midpoint
               of the hip->ankle chain). ankle = centroid of the
               leg-column verts in the [0.03H, 0.09H] band.
    chestCenter centroid of the torso verts in [0.62H, 0.74H].
    spine      centroids of torso cross-sections at t = 0.15/0.40/0.65/0.90
               between hip and neck.
    facing     toe direction (ankle -> farthest foot vertex) per foot;
               both feet must agree, else the -Y fallback is flagged.
  Every landmark = {pos, confidence, method: 'measured'|'fallback-ratio',
  detail}. Fallbacks use HEIGHT_RATIOS (chin 0.85, shoulder 0.78,
  elbow 0.63, wrist 0.49, groin 0.52, knee 0.28, ankle 0.06 — same numbers
  as js/rig.js) and are listed in `unmeasured` + the comparison table.
  PLACE: same joint lists + parents as js/rig.js PROFILES / PARENTS
  (basic35 35 bones, standard64 64 bones); measured landmarks direct,
  twists/interpolations between measured endpoints, feet/fingers/face
  from the ratio tables (flagged fallback-ratio, confidence <= 0.5).
  VERIFY (same gates as js/autorig-verify.js):
    testRig score >= 70, mapping coverage >= 0.8 (23 roles, js/mapping.js
    table), neck usable, poses passed fraction >= 0.5. The script NEVER
    reports PASS unless all four gates pass; failures are listed as
    `unfixed` with the reason.
  FIX (up to --rounds): re-set hinge rolls, snap the elbow onto the
  shoulder->wrist line (armfix3: offset 0.00 mm), snap off-mesh joints
  to the nearest mesh vertex, re-bind weights when a pose check fails.

Hinge roll (from fix_arm_rig_blender51.py): local X of each arm/leg bone
-> the elbow/knee hinge axis (bone dir x facing -Y); target dot >= 0.9995.

Known honest limit (measured on the web build, 2026-11-30): on the chibi
nv2, landmark measurement LOSES to plain height ratios against the 21
ground-truth joints of nv2_Rigged.glb (measured mean 99.2 mm, max
225.2 mm; ratios mean 66.6 mm, max 102 mm). This script prints the same
comparison table for ITS OWN measurements (measured vs ratio, mm per
landmark) so the Blender numbers can be judged, not assumed.
Run with Blender 5.1 headless; py_compile-clean, no network, no add-ons.
"""

import json
import math
import os
import re
import sys
import time

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

FWD = Vector((0.0, -1.0, 0.0))  # character faces -Y in Blender
HINGE_MIN_DOT = 0.9995
ELBOW_MAX_OFF_MM = 2.0
BEND_MAX_LATERAL_MM = 5.0
FALLBACK_CONFIDENCE = 0.4
FALLBACK_CONFIDENCE_LOW = 0.3
NEAR_RADIUS_FRAC = 0.05   # verify: joint must be within 0.05H of a vertex
SYMMETRY_MAX_REL_DIFF = 0.1
TEST_RIG_PASS = 70
MAPPING_MIN_COVERAGE = 0.8
POSES_MIN_FRAC = 0.5

HEIGHT_RATIOS = {"chin": 0.85, "shoulder": 0.78, "elbow": 0.63, "wrist": 0.49,
                 "groin": 0.52, "knee": 0.28, "ankle": 0.06}

# JS canonical frame (Y-up, x=+left, y=height frac, z=+forward) -> Blender
# Z-up (x, y, z) -> (x, -z, y); feet at z0. All ratio tables below are in
# JS fractions, converted by ratio_pos().
FALLBACK_CORE = {
    "Root": (0, "groin", 0), "Pelvis": (0, "groin", 0), "Hips": (0, "groin", 0),
    "Spine": (0, 0.60, 0), "Spine1": (0, 0.68, 0), "Spine01": (0, 0.60, 0),
    "Spine02": (0, 0.68, 0), "Spine03": (0, 0.69, 0), "Spine04": (0, 0.70, 0),
    "Spine05": (0, 0.71, 0), "Chest": (0, 0.72, 0), "UpperChest": (0, 0.76, 0),
    "Neck": (0, 0.80, 0), "Neck01": (0, 0.80, 0), "Neck02": (0, 0.84, 0),
    "Neck03": (0, 0.87, 0), "Head": (0, 0.90, 0),
}
FALLBACK_LIMB = {
    "Clavicle": (0.11, "shoulder", 0), "Shoulder": (0.11, "shoulder", 0),
    "UpperArm": (0.16, 0.76, 0), "Arm": (0.16, 0.76, 0),
    "ForeArm": (0.20, "elbow", 0), "Hand": (0.22, "wrist", 0),
    "Thigh": (0.06, 0.50, 0), "UpLeg": (0.06, 0.50, 0),
    "Calf": (0.07, "knee", 0), "Leg": (0.07, "knee", 0),
    "Foot": (0.07, "ankle", 0), "Toe": (0.07, 0.02, 0.09),
    "ToeBase": (0.07, 0.02, 0.09),
}
FALLBACK_SIDE = {
    "Talus": (0.07, 0.055, 0.01), "Calcaneus": (0.07, 0.04, -0.03),
    "MidFoot": (0.07, 0.035, 0.03), "Ball": (0.07, 0.02, 0.06),
    "ToeTip": (0.07, 0.01, 0.13), "Heel": (0.07, 0.03, -0.045),
    "Ankle": (0.07, 0.065, 0.01), "IKFoot": (0.07, 0.03, 0.04),
    "Palm": (0.22, 0.485, 0.01), "Wrist": (0.215, 0.505, 0),
    "Elbow": (0.195, 0.635, 0.01), "Knee": (0.07, 0.285, 0.01),
    "Weapon": (0.23, 0.465, 0.03), "IKHand": (0.22, 0.49, 0.03),
    "Eye": (0.03, 0.90, 0.04), "Brow": (0.03, 0.925, 0.035),
    "Cheek": (0.045, 0.875, 0.03), "MouthCorner": (0.02, 0.855, 0.035),
    "EyelidUpper": (0.03, 0.908, 0.045), "EyelidLower": (0.03, 0.892, 0.045),
    "ShoulderTwist": (0.135, 0.77, 0),
}
FALLBACK_FIXED = {
    "CenterOfMass": (0, 0.53, 0.01), "IKHandRoot": (0, 0.49, 0),
    "IKFootRoot": (0, 0.03, 0.02), "Interaction": (0, 0.52, 0.05),
    "Jaw": (0, 0.855, 0.02), "Tongue": (0, 0.862, 0.04),
}
FINGERS = {
    "Thumb": {"dx": 0.025, "y0": 0.475, "step": 0.012, "z": 0.015, "drift": 0.005},
    "Index": {"dx": 0.010, "y0": 0.470, "step": 0.015, "z": 0.005, "drift": 0},
    "Middle": {"dx": 0, "y0": 0.470, "step": 0.016, "z": 0.005, "drift": 0},
    "Ring": {"dx": -0.010, "y0": 0.470, "step": 0.015, "z": 0.005, "drift": 0},
    "Pinky": {"dx": -0.020, "y0": 0.470, "step": 0.012, "z": 0.005, "drift": 0},
}

PROFILES = {
    "basic35": ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
                "LeftShoulder", "RightShoulder", "LeftArm", "RightArm",
                "LeftForeArm", "RightForeArm", "LeftHand", "RightHand",
                "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg",
                "LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase",
                "LeftHandThumb1", "LeftHandIndex1", "LeftHandMiddle1",
                "LeftHandRing1", "LeftHandPinky1",
                "RightHandThumb1", "RightHandIndex1", "RightHandMiddle1",
                "RightHandRing1", "RightHandPinky1",
                "LeftEye", "RightEye", "Jaw"],
    "standard64": ["Root", "Pelvis", "Spine01", "Spine02", "Chest", "UpperChest",
                   "Neck01", "Neck02", "Head",
                   "Clavicle_L", "Clavicle_R", "UpperArm_L", "UpperArm_R",
                   "ForeArm_L", "ForeArm_R", "Hand_L", "Hand_R",
                   "UpperArmTwist_L", "UpperArmTwist_R",
                   "ForeArmTwist_L", "ForeArmTwist_R",
                   "Thumb01_L", "Index01_L", "Middle01_L", "Ring01_L", "Pinky01_L",
                   "Thumb02_L", "Index02_L", "Middle02_L", "Ring02_L", "Pinky02_L",
                   "Thumb01_R", "Index01_R", "Middle01_R", "Ring01_R", "Pinky01_R",
                   "Thumb02_R", "Index02_R", "Middle02_R", "Ring02_R", "Pinky02_R",
                   "Thigh_L", "Thigh_R", "Calf_L", "Calf_R", "Foot_L", "Foot_R",
                   "Talus_L", "Talus_R", "Calcaneus_L", "Calcaneus_R",
                   "MidFoot_L", "MidFoot_R", "Ball_L", "Ball_R", "Toe_L", "Toe_R",
                   "ThighTwist_L", "ThighTwist_R", "CalfTwist_L", "CalfTwist_R",
                   "CenterOfMass", "IKFoot_L", "IKFoot_R"],
}
PARENTS = {
    "Hips": None, "Spine": "Hips", "Spine1": "Spine", "Spine2": "Spine1",
    "Neck": "Spine2", "Head": "Neck",
    "LeftShoulder": "Spine2", "RightShoulder": "Spine2",
    "LeftArm": "LeftShoulder", "RightArm": "RightShoulder",
    "LeftForeArm": "LeftArm", "RightForeArm": "RightArm",
    "LeftHand": "LeftForeArm", "RightHand": "RightForeArm",
    "LeftUpLeg": "Hips", "RightUpLeg": "Hips",
    "LeftLeg": "LeftUpLeg", "RightLeg": "RightUpLeg",
    "LeftFoot": "LeftLeg", "RightFoot": "RightLeg",
    "LeftToeBase": "LeftFoot", "RightToeBase": "RightFoot",
    "Root": None, "Pelvis": "Root", "Spine01": "Pelvis", "Spine02": "Spine01",
    "Chest": "Spine02", "UpperChest": "Chest", "Neck01": "UpperChest",
    "Neck02": "Neck01",
    "Clavicle_L": "UpperChest", "Clavicle_R": "UpperChest",
    "UpperArm_L": "Clavicle_L", "UpperArm_R": "Clavicle_R",
    "ForeArm_L": "UpperArm_L", "ForeArm_R": "UpperArm_R",
    "Hand_L": "ForeArm_L", "Hand_R": "ForeArm_R",
    "UpperArmTwist_L": "UpperArm_L", "UpperArmTwist_R": "UpperArm_R",
    "ForeArmTwist_L": "ForeArm_L", "ForeArmTwist_R": "ForeArm_R",
    "Thigh_L": "Pelvis", "Thigh_R": "Pelvis",
    "Calf_L": "Thigh_L", "Calf_R": "Thigh_R",
    "Foot_L": "Calf_L", "Foot_R": "Calf_R",
    "Talus_L": "Foot_L", "Talus_R": "Foot_R",
    "Calcaneus_L": "Foot_L", "Calcaneus_R": "Foot_R",
    "MidFoot_L": "Foot_L", "MidFoot_R": "Foot_R",
    "Ball_L": "MidFoot_L", "Ball_R": "MidFoot_R",
    "Toe_L": "Ball_L", "Toe_R": "Ball_R",
    "ThighTwist_L": "Thigh_L", "ThighTwist_R": "Thigh_R",
    "CalfTwist_L": "Calf_L", "CalfTwist_R": "Calf_R",
    "CenterOfMass": "Pelvis", "IKFoot_L": "Foot_L", "IKFoot_R": "Foot_R",
}


def parent_of(name, profile):
    if name == "Head" and profile == "standard64":
        return "Neck02"
    if name in PARENTS:
        return PARENTS[name]
    m = re.match(r"^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)", name)
    if m:
        return "LeftHand" if m.group(1) == "Left" else "RightHand"
    if re.match(r"^(Left|Right)Eye$", name) or name == "Jaw":
        return "Head"
    m = re.match(r"^(Thumb|Index|Middle|Ring|Pinky)(01|02|03)_([LR])$", name)
    if m:
        hand = "Hand_" + m.group(3)
        if m.group(2) == "01":
            return hand
        return "%s0%d_%s" % (m.group(1), int(m.group(2)) - 1, m.group(3))
    return None


def parse_args(argv):
    args = {"mesh": None, "profile": "basic35", "out": None, "rounds": 3,
            "armature": "AutoRigGenAI", "no_bind": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--mesh" and i + 1 < len(argv):
            args["mesh"] = argv[i + 1]; i += 2
        elif a == "--profile" and i + 1 < len(argv):
            args["profile"] = argv[i + 1]; i += 2
        elif a == "--out" and i + 1 < len(argv):
            args["out"] = argv[i + 1]; i += 2
        elif a == "--rounds" and i + 1 < len(argv):
            args["rounds"] = max(1, int(argv[i + 1])); i += 2
        elif a == "--armature" and i + 1 < len(argv):
            args["armature"] = argv[i + 1]; i += 2
        elif a == "--no-bind":
            args["no_bind"] = True; i += 1
        else:
            i += 1
    return args


def import_mesh(path):
    ext = os.path.splitext(path)[1].lower()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext == ".glb":
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=path)
    else:
        raise ValueError("unsupported mesh file: %s (use .glb/.fbx/.blend)" % ext)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if not meshes:
        raise ValueError("no mesh found in %s" % path)
    return meshes


# ---------------------------------------------------------------------------
# Landmark measurement (Blender Z-up; feet at z0; H = bbox height)
# ---------------------------------------------------------------------------
class Measurer:
    def __init__(self, meshes):
        self.meshes = meshes
        self.verts = []
        for m in meshes:
            mw = m.matrix_world
            self.verts.extend(mw @ Vector(v.co) for v in m.data.vertices)
        zs = [v.z for v in self.verts]
        xs = [v.x for v in self.verts]
        ys = [v.y for v in self.verts]
        self.z0, self.z1 = min(zs), max(zs)
        self.H = self.z1 - self.z0
        self.cx = (min(xs) + max(xs)) / 2.0
        self.cy = (min(ys) + max(ys)) / 2.0
        self.tree = KDTree(len(self.verts))
        for i, v in enumerate(self.verts):
            self.tree.insert(v, i)
        self.tree.balance()
        self.warnings = []
        self._bvh = None

    def inside_mesh(self, point):
        """Point-in-mesh via BVH ray cast (+X, object space of mesh 0).
        A correctly placed spine joint sits INSIDE the torso, ~100 mm from
        the nearest surface vertex — nearest-vertex distance alone would
        wrongly call it 'off-mesh' and snap it to the surface."""
        if self._bvh is None:
            dg = bpy.context.evaluated_depsgraph_get()
            self._bvh = BVHTree.FromObject(self.meshes[0], dg)
            self._bvh_mesh = self.meshes[0]
        mesh = self._bvh_mesh
        local = mesh.matrix_world.inverted() @ Vector(point)
        # ray +X in object space; odd hit count = inside
        origin = Vector((local.x, local.y, local.z))
        direction = Vector((1.0, 0.0, 0.0))
        hits = 0
        loc, _n, _i, _d = self._bvh.ray_cast(origin, direction)
        while loc is not None:
            hits += 1
            origin = loc + direction * 1e-4
            loc, _n, _i, _d = self._bvh.ray_cast(origin, direction)
        return hits % 2 == 1

    def frac(self, f):
        return self.z0 + f * self.H

    def _band(self, zlo, zhi, xlim=None, ylim=None):
        out = []
        for v in self.verts:
            if not (zlo <= v.z <= zhi):
                continue
            if xlim is not None and abs(v.x - self.cx) > xlim:
                continue
            if ylim is not None and abs(v.y - self.cy) > ylim:
                continue
            out.append(v)
        return out

    def _centroid(self, vs):
        if not vs:
            return None
        return Vector((sum(v.x for v in vs) / len(vs),
                       sum(v.y for v in vs) / len(vs),
                       sum(v.z for v in vs) / len(vs)))

    def neck_check(self):
        """Port of js/rig.js checkNeckHeadGeometry (the neck GATE in
        js/autorig-verify.js): count mesh vertices within 0.05H of neck
        candidate points (heights 0.78/0.80/0.82H, on the midline) and
        within 0.08H of head candidate points (0.88/0.90/0.92H). Neck
        counts EXCLUDE vertices at/above the chin (0.85H) so the jaw
        cannot impersonate a neck. usable = neck ok AND head ok.
        On the nv2 chibi there is no neck tube at all (0 verts in the
        central column, probe-verified), so this gate honestly FAILS."""
        chin_z = self.frac(0.85)
        neck_counts, head_counts = [], []
        for f in (0.78, 0.80, 0.82):
            pt = Vector((self.cx, self.cy, self.frac(f)))
            n = 0
            for _co, _i, _d in self.tree.find_range(pt, 0.05 * self.H):
                if self.verts[_i].z < chin_z:
                    n += 1
            neck_counts.append(n)
        for f in (0.88, 0.90, 0.92):
            pt = Vector((self.cx, self.cy, self.frac(f)))
            head_counts.append(len(self.tree.find_range(pt, 0.08 * self.H)))
        usable = max(neck_counts) > 0 and max(head_counts) > 0
        return {"neck_counts": neck_counts, "head_counts": head_counts,
                "usable": usable,
                "error": None if usable else
                "Neck has no surrounding geometry" if max(neck_counts) == 0
                else "Head has no surrounding geometry"}

    def ratio_pos(self, role):
        """HEIGHT_RATIOS fallback position (Blender coords) for a landmark role."""
        table = {
            "headTop": (0.0, 1.00, 0.0), "headCenter": (0.0, 0.90, 0.0),
            "neck": (0.0, 0.80, 0.0), "chestCenter": (0.0, 0.72, 0.0),
            "pelvisCenter": (0.0, 0.52, 0.0),
            "shoulderL": (0.11, 0.78, 0.0), "shoulderR": (-0.11, 0.78, 0.0),
            "elbowL": (0.20, 0.63, 0.0), "elbowR": (-0.20, 0.63, 0.0),
            "wristL": (0.22, 0.49, 0.0), "wristR": (-0.22, 0.49, 0.0),
            "hipL": (0.06, 0.50, 0.0), "hipR": (-0.06, 0.50, 0.0),
            "kneeL": (0.07, 0.28, 0.0), "kneeR": (-0.07, 0.28, 0.0),
            "ankleL": (0.07, 0.06, 0.0), "ankleR": (-0.07, 0.06, 0.0),
        }
        fx, fy, fz = table[role]
        return Vector((self.cx + fx * self.H, self.cy - fz * self.H, self.z0 + fy * self.H))

    def fallback(self, role, reason):
        self.warnings.append("FALLBACK_%s: %s; using HEIGHT_RATIOS guess" % (role.upper(), reason))
        return {"pos": self.ratio_pos(role), "confidence": FALLBACK_CONFIDENCE,
                "method": "fallback-ratio", "detail": reason}

    def measure(self):
        H, z0 = self.H, self.z0
        lm = {}
        chin_z = self.frac(HEIGHT_RATIOS["chin"])
        # --- head ---
        head_vs = [v for v in self.verts if v.z > chin_z
                   and abs(v.x - self.cx) < 0.15 * H and abs(v.y - self.cy) < 0.15 * H]
        if head_vs:
            top = max(head_vs, key=lambda v: v.z)
            lm["headTop"] = {"pos": Vector(top), "confidence": 0.9, "method": "measured",
                             "detail": "highest head-region vertex"}
            lm["headCenter"] = {"pos": self._centroid(head_vs), "confidence": 0.85,
                                "method": "measured",
                                "detail": "centroid of %d head vertices" % len(head_vs)}
        else:
            lm["headTop"] = self.fallback("headTop", "no vertices above the chin")
            lm["headCenter"] = self.fallback("headCenter", "no vertices above the chin")
        # --- neck: narrowest central slice between shoulder and chin ---
        sh_z, step = self.frac(HEIGHT_RATIOS["shoulder"]), 0.02 * H
        bands, z = [], sh_z
        while z < chin_z:
            vs = self._band(z, z + step, ylim=0.05 * H)
            if len(vs) >= 4:
                xs = [v.x for v in vs]
                bands.append((z + step / 2.0, max(xs) - min(xs), self._centroid(vs), len(vs)))
            z += step
        neck_ok = False
        # Chest width = the measured torso width (x-histogram gap at chest
        # height, same method as the shoulders). The raw band extent
        # (0.51 m on nv2) counts the hanging ARMS, not the torso (~0.21 m),
        # and made the pinch test pass vacuously.
        chest_w = 0.0
        _cband = [v for v in self._band(self.frac(0.62), self.frac(0.74))
                  if abs(v.y - self.cy) < 0.06 * H]
        _xs = sorted(abs(v.x - self.cx) for v in _cband)
        if len(_xs) > 50:
            _bins = {}
            for _x in _xs:
                _bins.setdefault(int(_x / (0.01 * H)), 0)
                _bins[int(_x / (0.01 * H))] += 1
            _peak = max(_bins.values())
            for _b in sorted(_bins):
                if _b * 0.01 * H < 0.06 * H:
                    continue
                if _bins[_b] < 0.2 * _peak:
                    chest_w = 2 * _b * 0.01 * H
                    break
        if bands:
            zb, w, cen, _n = min(bands, key=lambda b: b[1])
            if chest_w and w < 0.75 * chest_w:
                lm["neck"] = {"pos": Vector((cen.x, cen.y, zb)), "confidence": 0.85,
                              "method": "measured",
                              "detail": "narrowest central slice %.1f mm vs chest %.1f mm"
                              % (w * 1000, chest_w * 1000)}
                neck_ok = True
        if not neck_ok:
            # 2nd attempt: the neck tube itself — a narrow central column
            # (|x-cx|,|y-cy| < 0.06H) between shoulder and chin. On a chibi
            # the head is so wide that no horizontal slice pinches, but the
            # column of neck vertices can still be there.
            col = [v for v in self.verts
                   if self.frac(0.76) <= v.z <= self.frac(0.86)
                   and abs(v.x - self.cx) < 0.06 * H and abs(v.y - self.cy) < 0.06 * H]
            if len(col) >= 20 and chest_w:
                col_w = max(v.x for v in col) - min(v.x for v in col)
                if col_w < 0.75 * chest_w:
                    cen = self._centroid(col)
                    lm["neck"] = {"pos": Vector((cen.x, cen.y, cen.z)),
                                  "confidence": 0.7, "method": "measured",
                                  "detail": "neck-column centroid (%d verts, width %.1f mm vs chest %.1f mm)"
                                  % (len(col), col_w * 1000, chest_w * 1000)}
                    neck_ok = True
        if not neck_ok:
            w_min = min((b[1] for b in bands), default=0.0) * 1000
            lm["neck"] = self.fallback(
                "neck", "no pinch: narrowest slice %.1f mm vs chest %.1f mm (75%% = %.1f mm)"
                % (w_min, chest_w * 1000, 0.75 * chest_w * 1000))
        # --- shoulders: torso half-width via x-histogram gap at chest height ---
        sh = {}
        for side, sgn in (("L", 1), ("R", -1)):
            band = [v for v in self._band(self.frac(0.62), self.frac(0.74))
                    if (v.x - self.cx) * sgn > 0 and abs(v.y - self.cy) < 0.06 * H]
            xs = sorted(abs(v.x - self.cx) for v in band)
            edge = None
            if len(xs) > 50:
                # histogram 0.01H bins; first bin beyond 0.06H whose count
                # drops under 20% of the peak bin = torso edge (arm tubes
                # are sparse beyond it).
                bins = {}
                for x in xs:
                    bins.setdefault(int(x / (0.01 * H)), 0)
                    bins[int(x / (0.01 * H))] += 1
                peak = max(bins.values())
                for b in sorted(bins):
                    if b * 0.01 * H < 0.06 * H:
                        continue
                    if bins[b] < 0.2 * peak:
                        edge = b * 0.01 * H
                        break
            if edge is not None:
                # arm centreline at the torso edge: centroid y of the
                # arm-side verts in the shoulder band (the median y of
                # verts NEAR the edge is the torso wall's y, not the
                # arm's — probe: arm centreline y is ~-0.01, wall y +0.04).
                near = [v for v in band if (v.x - self.cx) * sgn > edge - 0.01 * H]
                y_c = (sum(v.y for v in near) / len(near)) if near else self.cy
                sh[side] = {"pos": Vector((self.cx + sgn * edge, y_c, self.frac(0.78))),
                            "confidence": 0.7, "method": "measured",
                            "detail": "torso-edge gap at chest height (%.1f mm half-width); "
                            "z is the 0.78H ratio anchor" % (edge * 1000)}
            else:
                sh[side] = self.fallback("shoulder" + side, "no torso/arm gap in x-histogram")
        lm["shoulderL"], lm["shoulderR"] = sh["L"], sh["R"]
        # --- arms: follow the tube from the shoulder ---
        for side, sgn in (("L", 1), ("R", -1)):
            S = lm["shoulder" + side]["pos"]
            chain = [Vector(S)]
            direction = Vector((0.35 * sgn, 0.0, -1.0)).normalized()
            prev = Vector(S)
            stalled = 0
            for _ in range(60):
                centre = prev + direction * (0.015 * H)
                found = None
                for radius in (0.045 * H, 0.06 * H):
                    vs = [self.verts[i] for _co, i, _d in
                          self.tree.find_range(centre, radius)]
                    # arm side only + below the shoulder: drops torso verts
                    vs = [v for v in vs if (v.x - self.cx) * sgn > (S.x - self.cx) * sgn - 0.02 * H
                          and v.z < S.z + 0.02 * H]
                    if len(vs) >= 3:
                        found = self._centroid(vs)
                        break
                if found is None:
                    break
                step = found - prev
                if step.length < 1e-6 or step.length > 0.06 * H:
                    break  # teleport = wrong tube (torso/head verts)
                if step.length < 0.005 * H:
                    # stalled in a dense sleeve blob: the ball centroid
                    # keeps returning the same spot (probe: R arm stalls
                    # at (-0.217, 0.037, 0.679) for 3 steps). Dead-reckon
                    # along the current direction instead of stopping.
                    stalled += 1
                    if stalled >= 4:
                        break
                    chain.append(Vector(centre))
                    prev = Vector(centre)
                    continue
                stalled = 0
                if len(chain) >= 3:
                    # guards only once the tube has separated from the
                    # shoulder cap: the first steps are noisy by nature
                    # (shoulder-cap verts pull the centroid up/inward).
                    if step.normalized().dot(direction) < 0.3:
                        break  # direction reversal = wandering, not a limb
                    if found.z > prev.z + 0.01 * H:
                        break  # climbing = into the head/shoulder, not down the arm
                direction = (direction * 0.5 + step.normalized() * 0.5).normalized()
                chain.append(found)
                prev = found
                if (found - S).length > 0.5 * H:
                    break
            if len(chain) >= 5 and (chain[-1] - S).length >= 0.15 * H:
                wrist_raw = chain[-1]
                # hand allowance: pull back 0.08H along the chain
                back = 0.08 * H
                wrist = Vector(wrist_raw)
                for k in range(len(chain) - 1, 0, -1):
                    seg = chain[k - 1] - chain[k]
                    if seg.length >= back:
                        wrist = chain[k] + seg.normalized() * back
                        break
                    back -= seg.length
                else:
                    wrist = chain[0]
                axis = wrist - S
                elbow, maxdev, maxdev_vec = None, -1.0, None
                for p in chain[1:-1]:
                    t = max(0.0, min(1.0, (p - S).dot(axis) / axis.length_squared))
                    proj = S + axis * t
                    dev_vec = p - proj
                    dev = dev_vec.length
                    if dev > maxdev:
                        maxdev, elbow, maxdev_vec = dev, Vector(p), dev_vec
                facing = lm.get("facing", {}).get("vec", Vector(FWD))
                if maxdev < 0.025 * H:
                    elbow = S + axis * 0.5
                    detail = "straight arm: elbow = midpoint of shoulder->wrist"
                elif maxdev_vec is not None and maxdev_vec.dot(facing) < 0:
                    # bend point deviates BACKWARD: that is the robe/sleeve
                    # flare, not a bent elbow (a real elbow bends forward).
                    elbow = S + axis * 0.5
                    detail = ("max-deviation point deviates backward (robe flare, "
                              "%.1f mm); elbow = midpoint" % (maxdev * 1000))
                else:
                    detail = "elbow = max deviation %.1f mm from shoulder->wrist line" % (maxdev * 1000)
                lm["elbow" + side] = {"pos": elbow, "confidence": 0.8, "method": "measured", "detail": detail}
                lm["wrist" + side] = {"pos": wrist, "confidence": 0.8, "method": "measured",
                                      "detail": "tube chain %d pts, length %.1f mm" % (len(chain), (chain[-1] - S).length * 1000)}
            else:
                lm["elbow" + side] = self.fallback("elbow" + side, "arm tube trace failed (%d pts)" % len(chain))
                lm["wrist" + side] = self.fallback("wrist" + side, "arm tube trace failed (%d pts)" % len(chain))
        # --- legs: clusters below the groin ---
        groin_z = self.frac(HEIGHT_RATIOS["groin"])
        for side, sgn in (("L", 1), ("R", -1)):
            # Inner box only: a long robe flares to ~0.24H at knee height,
            # so an unfiltered leg column measures the ROBE, not the leg.
            # Legs sit near the midline (|x| < 0.12H) and near cy in y.
            cluster = [v for v in self.verts
                       if v.z < groin_z and (v.x - self.cx) * sgn > 0.02 * H
                       and abs(v.x - self.cx) < 0.12 * H and abs(v.y - self.cy) < 0.09 * H]
            if len(cluster) < 50:
                lm["hip" + side] = self.fallback("hip" + side, "leg cluster too small (%d verts)" % len(cluster))
                lm["knee" + side] = self.fallback("knee" + side, "leg cluster too small")
                lm["ankle" + side] = self.fallback("ankle" + side, "leg cluster too small")
                continue
            top = [v for v in cluster if v.z > groin_z - 0.04 * H]
            hip = self._centroid(top) if top else self._centroid(cluster)
            hip = Vector((hip.x, hip.y, groin_z - 0.02 * H))
            lm["hip" + side] = {"pos": hip, "confidence": 0.8, "method": "measured",
                                "detail": "centroid of %d leg-cluster verts in groin band" % len(top)}
            # column centroids per z slice, groin -> feet
            slices = []
            z = groin_z - 0.02 * H
            while z > z0 + 0.02 * H:
                vs = [v for v in cluster if z - 0.02 * H <= v.z < z]
                if len(vs) >= 3:
                    slices.append(self._centroid(vs))
                z -= 0.02 * H
            ankle_band = [v for v in cluster if self.frac(0.03) <= v.z <= self.frac(0.09)]
            calf_band = [v for v in cluster if self.frac(0.10) <= v.z <= self.frac(0.20)]
            if ankle_band:
                a = self._centroid(ankle_band)
                cy_calf = self._centroid(calf_band).y if calf_band else a.y
                lm["ankle" + side] = {"pos": Vector((a.x, cy_calf, a.z)), "confidence": 0.8,
                                      "method": "measured",
                                      "detail": "centroid of %d ankle-band verts (y from calf column)" % len(ankle_band)}
            else:
                lm["ankle" + side] = self.fallback("ankle" + side, "no ankle-band verts")
            ankle = lm["ankle" + side]["pos"]
            if len(slices) >= 4:
                axis = ankle - hip
                knee, maxdev, maxdev_vec = None, -1.0, None
                for p in slices[1:-1]:
                    t = max(0.0, min(1.0, (p - hip).dot(axis) / axis.length_squared))
                    proj = hip + axis * t
                    dev_vec = p - proj
                    dev = dev_vec.length
                    if dev > maxdev:
                        maxdev, knee, maxdev_vec = dev, Vector(p), dev_vec
                facing = lm.get("facing", {}).get("vec", Vector(FWD))
                if maxdev < 0.025 * H:
                    knee = hip + axis * 0.5
                    detail = "straight leg: knee = midpoint of hip->ankle"
                elif maxdev_vec is not None and maxdev_vec.dot(facing) < 0:
                    # backward deviation = robe flare (probe: knee slice
                    # centroid at y +0.084 is the robe back, GT knee is
                    # the midpoint); use the midpoint.
                    knee = hip + axis * 0.5
                    detail = ("max-deviation point deviates backward (robe flare, "
                              "%.1f mm); knee = midpoint" % (maxdev * 1000))
                else:
                    detail = "knee = max deviation %.1f mm from hip->ankle line" % (maxdev * 1000)
                lm["knee" + side] = {"pos": knee, "confidence": 0.8, "method": "measured", "detail": detail}
            else:
                lm["knee" + side] = self.fallback("knee" + side, "leg column has %d slices" % len(slices))
        # --- pelvis / chest / spine ---
        if lm["hipL"]["method"] == "measured" and lm["hipR"]["method"] == "measured":
            lm["pelvisCenter"] = {"pos": (lm["hipL"]["pos"] + lm["hipR"]["pos"]) * 0.5,
                                  "confidence": 0.8, "method": "measured",
                                  "detail": "midpoint of measured hips"}
        else:
            lm["pelvisCenter"] = self.fallback("pelvisCenter", "one or both hips are fallbacks")
        chest_vs = self._band(self.frac(0.62), self.frac(0.74), xlim=0.15 * H)
        if chest_vs:
            lm["chestCenter"] = {"pos": self._centroid(chest_vs), "confidence": 0.8,
                                 "method": "measured",
                                 "detail": "centroid of %d torso verts [0.62H, 0.74H]" % len(chest_vs)}
        else:
            lm["chestCenter"] = self.fallback("chestCenter", "no torso verts in chest band")
        neck_z = lm["neck"]["pos"].z
        hip_z = lm["pelvisCenter"]["pos"].z
        spine = []
        for t in (0.15, 0.40, 0.65, 0.90):
            zz = hip_z + (neck_z - hip_z) * t
            vs = self._band(zz - 0.02 * H, zz + 0.02 * H, xlim=0.08 * H, ylim=0.08 * H)
            if vs:
                spine.append({"pos": self._centroid(vs), "confidence": 0.8, "method": "measured"})
            else:
                spine.append({"pos": Vector((self.cx, self.cy, zz)),
                              "confidence": FALLBACK_CONFIDENCE, "method": "fallback-ratio"})
        lm["spine"] = spine
        # --- facing: toe direction per foot ---
        toes = []
        for side, sgn in (("L", 1), ("R", -1)):
            ankle = lm["ankle" + side]["pos"]
            foot_vs = [v for v in self.verts if v.z < self.frac(0.10)
                       and (v.x - self.cx) * sgn > 0.02 * H]
            if foot_vs:
                far = max(foot_vs, key=lambda v: (Vector((v.x, v.y, 0)) - Vector((ankle.x, ankle.y, 0))).length)
                d = Vector((far.x - ankle.x, far.y - ankle.y, 0))
                if d.length > 1e-6:
                    toes.append(d.normalized())
        if len(toes) == 2 and toes[0].dot(toes[1]) > 0.5:
            facing = (toes[0] + toes[1]).normalized()
            lm["facing"] = {"vec": facing, "confidence": 0.8, "method": "measured",
                            "detail": "toe direction of both feet agrees"}
        else:
            lm["facing"] = {"vec": Vector(FWD), "confidence": FALLBACK_CONFIDENCE,
                            "method": "fallback-ratio",
                            "detail": "feet disagree or no foot verts; using -Y of the canonical frame as a guess"}
            self.warnings.append("FACING_FALLBACK: using -Y as a guess")
        # --- comparison table: measured landmark vs HEIGHT_RATIOS guess ---
        compare = {}
        for role, entry in lm.items():
            if role in ("spine", "facing") or entry["method"] != "measured":
                continue
            r = self.ratio_pos(role)
            d = entry["pos"] - r
            compare[role] = {"dx_mm": round(d.x * 1000, 1), "dy_mm": round(d.y * 1000, 1),
                             "dz_mm": round(d.z * 1000, 1), "dist_mm": round(d.length * 1000, 1)}
        lm["_compare_vs_ratio_mm"] = compare
        lm["_unmeasured"] = [k for k, v in lm.items()
                             if isinstance(v, dict) and v.get("method") == "fallback-ratio"]
        return lm


# ---------------------------------------------------------------------------
# Placement (Blender coords; ratio fallbacks converted from the JS tables)
# ---------------------------------------------------------------------------
def _yof(v, H):
    return HEIGHT_RATIOS[v] * H if isinstance(v, str) else v * H


def ratio_joint_pos(name, H, z0, cx, cy, landmarks):
    """Port of js/autorig-place.js fallbackPos(): JS fractions -> Blender.
    Used ONLY for joints with no measured landmark (feet chain, fingers,
    face, IK, twists are interpolated instead — see place_joints)."""
    base = name
    side = None
    m = re.match(r"^(.+)_(L|R)$", name)
    if m:
        base, side = m.group(1), m.group(2)
    sgn = -1 if side == "R" else 1
    # fingers: Thumb01_L / Index02_R / ThumbTip_L
    m = re.match(r"^(Thumb|Index|Middle|Ring|Pinky)(01|02|03|Tip)_(L|R)$", name)
    if m:
        finger, seg, lr = m.group(1), m.group(2), m.group(3)
        seg = 4 if seg == "Tip" else int(seg)
        s = -1 if lr == "R" else 1
        f = FINGERS[finger]
        return Vector((cx + (0.22 * s + (f["dx"] + f["drift"] * (seg - 1)) * s) * H,
                       cy - (f["z"] + 0.002 * (seg - 1)) * H,
                       z0 + (f["y0"] - f["step"] * (seg - 1)) * H))
    m = re.match(r"^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)1$", name)
    if m:
        s = -1 if m.group(1) == "Right" else 1
        f = FINGERS[m.group(2)]
        return Vector((cx + (0.22 * s + f["dx"] * s) * H, cy - f["z"] * H, z0 + f["y0"] * H))
    if name in FALLBACK_CORE:
        x, y, z = FALLBACK_CORE[name]
        return Vector((cx + x * H, cy - z * H, z0 + _yof(y, H)))
    if name in FALLBACK_FIXED:
        x, y, z = FALLBACK_FIXED[name]
        return Vector((cx + x * H, cy - z * H, z0 + y * H))
    if base in FALLBACK_SIDE:
        x, y, z = FALLBACK_SIDE[base]
        return Vector((cx + x * sgn * H, cy - z * H, z0 + y * H))
    if base in FALLBACK_LIMB:
        x, y, z = FALLBACK_LIMB[base]
        return Vector((cx + x * sgn * H, cy - z * H, z0 + _yof(y, H)))
    m = re.match(r"^(Left|Right)(Shoulder|Arm|ForeArm|Hand|UpLeg|Leg|Foot|ToeBase|Eye)$", name)
    if m:
        s = -1 if m.group(1) == "Right" else 1
        key = m.group(2)
        if key == "Eye":
            return Vector((cx + 0.03 * s * H, cy - 0.04 * H, z0 + 0.90 * H))
        x, y, z = FALLBACK_LIMB[key]
        return Vector((cx + x * s * H, cy - z * H, z0 + _yof(y, H)))
    return Vector((cx, cy, z0 + HEIGHT_RATIOS["groin"] * H))


def place_joints(landmarks, profile, H, z0, cx, cy):
    """Returns {name: {parent, pos, source, confidence, detail}}.
    source is 'measured' | 'interpolated' | 'fallback-ratio'."""
    store = {}

    def put(name, pos, source, conf, detail):
        store[name] = {"parent": parent_of(name, profile), "pos": Vector(pos),
                       "source": source, "confidence": conf, "detail": detail}

    def direct(name, lm_key):
        m = landmarks.get(lm_key)
        if m and m["method"] == "measured":
            put(name, m["pos"], "measured", m["confidence"], "direct from measured landmark")
            return store[name]
        put(name, ratio_joint_pos(name, H, z0, cx, cy, landmarks),
            "fallback-ratio", FALLBACK_CONFIDENCE,
            "no measured landmark for '%s'; placed from height ratio" % lm_key)
        return store[name]

    def interp(name, a, b, t):
        ja, jb = store.get(a), store.get(b)
        if ja and jb and ja["source"] == "measured" and jb["source"] == "measured":
            put(name, ja["pos"].lerp(jb["pos"], t), "measured",
                min(ja["confidence"], jb["confidence"]),
                "interpolated %.2f between measured %s and %s" % (t, a, b))
        elif ja and jb:
            put(name, ja["pos"].lerp(jb["pos"], t), "interpolated",
                min(ja["confidence"], jb["confidence"]),
                "interpolated %.2f between %s and %s" % (t, a, b))
        else:
            put(name, ratio_joint_pos(name, H, z0, cx, cy, landmarks),
                "fallback-ratio", FALLBACK_CONFIDENCE_LOW,
                "endpoints missing; placed from height ratio")

    def spine_at(t):
        # Linear interpolation between the measured spine points
        # (t = 0.15/0.40/0.65/0.90), not nearest-index: nearest-index put
        # Spine at the 0.40 point (z 0.62) when the 1/3 point is z 0.60.
        pts = landmarks.get("spine") or []
        ts = (0.15, 0.40, 0.65, 0.90)
        measured = [p for p in pts if p["method"] == "measured"]
        if len(measured) < 2:
            return None, None
        if t <= ts[0]:
            p = pts[0]
            return (p["pos"], p["confidence"]) if p["method"] == "measured" else (None, None)
        if t >= ts[-1]:
            p = pts[-1]
            return (p["pos"], p["confidence"]) if p["method"] == "measured" else (None, None)
        for k in range(len(ts) - 1):
            if ts[k] <= t <= ts[k + 1]:
                a, b = pts[k], pts[k + 1]
                if a["method"] != "measured" or b["method"] != "measured":
                    return None, None
                f = (t - ts[k]) / (ts[k + 1] - ts[k])
                return a["pos"].lerp(b["pos"], f), min(a["confidence"], b["confidence"])
        return None, None

    def place_spine(name, t):
        p, c = spine_at(t)
        if p is not None:
            put(name, p, "measured", c, "measured spine point")
            return store[name]
        pelvis, chest = store.get("Pelvis") or store.get("Hips"), store.get("Chest") or store.get("Spine2")
        if pelvis and chest and pelvis["source"] == "measured" and chest["source"] == "measured":
            put(name, pelvis["pos"].lerp(chest["pos"], t), "measured",
                min(pelvis["confidence"], chest["confidence"]),
                "interpolated %.2f between measured pelvis and chest" % t)
            return store[name]
        put(name, ratio_joint_pos(name, H, z0, cx, cy, landmarks),
            "fallback-ratio", FALLBACK_CONFIDENCE,
            "no measured spine point and no measured pelvis/chest; placed from height ratio")
        return store[name]

    if profile == "basic35":
        direct("Hips", "pelvisCenter")
        direct("Neck", "neck")
        direct("Head", "headCenter")
        direct("Spine2", "chestCenter")
        place_spine("Spine", 1 / 3)
        place_spine("Spine1", 2 / 3)
        for side, lm_s in (("Left", "L"), ("Right", "R")):
            direct(side + "Shoulder", "shoulder" + lm_s)
            direct(side + "ForeArm", "elbow" + lm_s)
            direct(side + "Hand", "wrist" + lm_s)
            direct(side + "UpLeg", "hip" + lm_s)
            direct(side + "Leg", "knee" + lm_s)
            direct(side + "Foot", "ankle" + lm_s)
            interp(side + "Arm", side + "Shoulder", side + "ForeArm", 0.12)
            put(side + "ToeBase", ratio_joint_pos(side + "ToeBase", H, z0, cx, cy, landmarks),
                "fallback-ratio", FALLBACK_CONFIDENCE,
                "no landmark key for '%sToeBase'; placed from foot-chain ratio offsets off the ankle" % side)
            for f in ("Thumb", "Index", "Middle", "Ring", "Pinky"):
                nm = side + "Hand" + f + "1"
                put(nm, ratio_joint_pos(nm, H, z0, cx, cy, landmarks),
                    "fallback-ratio", FALLBACK_CONFIDENCE,
                    "no landmark key for finger joint '%s'; placed from finger ratio offsets off the hand" % nm)
            eye = side + "Eye"
            put(eye, ratio_joint_pos(eye, H, z0, cx, cy, landmarks),
                "fallback-ratio", FALLBACK_CONFIDENCE,
                "no landmark key for '%s'; placed from face ratio offsets off the head" % eye)
        put("Jaw", ratio_joint_pos("Jaw", H, z0, cx, cy, landmarks),
            "fallback-ratio", FALLBACK_CONFIDENCE,
            "no landmark key for 'Jaw'; placed from face ratio offsets off the head")
    else:  # standard64
        direct("Pelvis", "pelvisCenter")
        direct("Root", "pelvisCenter")
        direct("Chest", "chestCenter")
        direct("Neck01", "neck")
        direct("Head", "headCenter")
        place_spine("Spine01", 1 / 3)
        place_spine("Spine02", 2 / 3)
        interp("UpperChest", "Chest", "Neck01", 0.5)
        interp("Neck02", "Neck01", "Head", 0.5)
        for suf, lm_s in (("L", "L"), ("R", "R")):
            direct("Clavicle_" + suf, "shoulder" + lm_s)
            direct("ForeArm_" + suf, "elbow" + lm_s)
            direct("Hand_" + suf, "wrist" + lm_s)
            direct("Thigh_" + suf, "hip" + lm_s)
            direct("Calf_" + suf, "knee" + lm_s)
            direct("Foot_" + suf, "ankle" + lm_s)
            interp("UpperArm_" + suf, "Clavicle_" + suf, "ForeArm_" + suf, 0.12)
            interp("UpperArmTwist_" + suf, "UpperArm_" + suf, "ForeArm_" + suf, 0.25)
            interp("ForeArmTwist_" + suf, "ForeArm_" + suf, "Hand_" + suf, 0.25)
            interp("ThighTwist_" + suf, "Thigh_" + suf, "Calf_" + suf, 0.25)
            interp("CalfTwist_" + suf, "Calf_" + suf, "Foot_" + suf, 0.25)
            for n in ("Talus", "Calcaneus", "MidFoot", "Ball", "Toe"):
                nm = n + "_" + suf
                put(nm, ratio_joint_pos(nm, H, z0, cx, cy, landmarks),
                    "fallback-ratio", FALLBACK_CONFIDENCE,
                    "no landmark key for '%s'; placed from foot-chain ratio offsets off the ankle" % nm)
            for f in ("Thumb", "Index", "Middle", "Ring", "Pinky"):
                for seg in ("01", "02"):
                    nm = "%s%s_%s" % (f, seg, suf)
                    put(nm, ratio_joint_pos(nm, H, z0, cx, cy, landmarks),
                        "fallback-ratio", FALLBACK_CONFIDENCE,
                        "no landmark key for finger joint '%s'; placed from finger ratio offsets off the hand" % nm)
            put("CenterOfMass" if suf == "L" else "CenterOfMass",
                ratio_joint_pos("CenterOfMass", H, z0, cx, cy, landmarks),
                "fallback-ratio", FALLBACK_CONFIDENCE,
                "no landmark key for 'CenterOfMass'; placed from fixed height-ratio point")
            put("IKFoot_" + suf, ratio_joint_pos("IKFoot_" + suf, H, z0, cx, cy, landmarks),
                "fallback-ratio", FALLBACK_CONFIDENCE,
                "no landmark key for 'IKFoot_%s'; placed from fixed height-ratio point" % suf)
    return store


# ---------------------------------------------------------------------------
# Armature build (from rebuild_rig_blender51.py) + hinge roll (from
# fix_arm_rig_blender51.py, extended to the leg bones as well)
# ---------------------------------------------------------------------------
def hinge_target(eb):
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


HINGE_BONE_SUBSTRINGS = ("arm", "forearm", "upleg", "leg", "thigh", "calf")


def build_armature(joints, profile, name):
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)
    arm_data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, arm_data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = arm.data.edit_bones
    children = {}
    for jname, j in joints.items():
        if j["parent"]:
            children.setdefault(j["parent"], []).append(jname)
    created = {}
    for jname in PROFILES[profile]:
        j = joints[jname]
        eb = ebones.new(jname)
        eb.head = j["pos"]
        kids = children.get(jname, [])
        if kids:
            eb.tail = joints[kids[0]]["pos"]
        else:
            eb.tail = j["pos"] + Vector((0.0, 0.0, 0.10))
        if (eb.tail - eb.head).length < 1e-6:
            eb.tail = j["pos"] + Vector((0.0, 0.0, 0.10))
        created[jname] = eb
    parent_errors = []
    for jname in PROFILES[profile]:
        j = joints[jname]
        if not j["parent"]:
            continue
        parent = created.get(j["parent"])
        if parent is None:
            parent_errors.append("%s: missing parent %r" % (jname, j["parent"]))
            continue
        eb = created[jname]
        eb.parent = parent
        eb.use_connect = (eb.head - parent.tail).length <= 0.001
    hinge_dots, rolls_deg = {}, {}
    for jname in PROFILES[profile]:
        low = jname.lower()
        if any(s in low for s in HINGE_BONE_SUBSTRINGS):
            dot = set_hinge_roll(created[jname])
            hinge_dots[jname] = None if dot is None else round(dot, 4)
            rolls_deg[jname] = round(math.degrees(created[jname].roll), 2)
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm, parent_errors, hinge_dots, rolls_deg


def re_roll_hinge(arm):
    """Re-set hinge rolls on the existing armature (edit mode)."""
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    dots, rolls = {}, {}
    for eb in arm.data.edit_bones:
        low = eb.name.lower()
        if any(s in low for s in HINGE_BONE_SUBSTRINGS):
            dot = set_hinge_roll(eb)
            dots[eb.name] = None if dot is None else round(dot, 4)
            rolls[eb.name] = round(math.degrees(eb.roll), 2)
    bpy.ops.object.mode_set(mode="OBJECT")
    return dots, rolls


# ---------------------------------------------------------------------------
# Mapping (port of js/mapping.js autoMapWithFallbacks, strict part only —
# the full table lives in bvh_to_fbx_blender51.py; here only the role
# aliases needed to score coverage on the built bone names).
# ---------------------------------------------------------------------------
ROLE_ALIASES = [
    ("hips", ["Hips", "Pelvis", "pelvis"]),
    ("spine", ["Spine", "Spine1", "Spine01", "spine_01", "spine1", "spine"]),
    ("spine2", ["Spine2", "Spine02", "spine_02", "spine2", "spine.001"]),
    ("chest", ["Chest", "spine_03", "spine3", "spine.002"]),
    ("upperChest", ["UpperChest", "spine_04", "spine.003"]),
    ("neck", ["Neck", "Neck01", "neck_01", "neck"]),
    ("head", ["Head", "head"]),
    ("shoulderL", ["LeftShoulder", "Clavicle_L", "clavicle_l", "shoulder.L"]),
    ("shoulderR", ["RightShoulder", "Clavicle_R", "clavicle_r", "shoulder.R"]),
    ("upperArmL", ["LeftArm", "UpperArm_L", "upperarm_l", "shoulder_L", "upper_arm.L"]),
    ("upperArmR", ["RightArm", "UpperArm_R", "upperarm_r", "shoulder_R", "upper_arm.R"]),
    ("foreArmL", ["LeftForeArm", "ForeArm_L", "lowerarm_l", "forearm_l", "elbow_L", "forearm.L"]),
    ("foreArmR", ["RightForeArm", "ForeArm_R", "lowerarm_r", "forearm_r", "elbow_R", "forearm.R"]),
    ("handL", ["LeftHand", "Hand_L", "hand_l", "hand_L", "hand.L"]),
    ("handR", ["RightHand", "Hand_R", "hand_r", "hand_R", "hand.R"]),
    ("thighL", ["LeftUpLeg", "Thigh_L", "thigh_l", "hip_L", "thigh.L"]),
    ("thighR", ["RightUpLeg", "Thigh_R", "thigh_r", "hip_R", "thigh.R"]),
    ("calfL", ["LeftLeg", "Calf_L", "calf_l", "knee_L", "shin.L"]),
    ("calfR", ["RightLeg", "Calf_R", "calf_r", "knee_R", "shin.R"]),
    ("footL", ["LeftFoot", "Foot_L", "foot_l", "foot_L", "foot.L"]),
    ("footR", ["RightFoot", "Foot_R", "foot_r", "foot_R", "foot.R"]),
    ("toeL", ["LeftToeBase", "Toe_L", "toe_l", "toe.L", "toe0_L"]),
    ("toeR", ["RightToeBase", "Toe_R", "toe_r", "toe.R", "toe0_R"]),
]
ROLE_FALLBACKS_PY = {
    "spine": ["Spine", "Spine1"], "spine2": ["Spine1", "Spine", "Chest"],
    "chest": ["Spine1", "Spine2", "Spine"], "upperChest": ["Chest", "Spine2", "Spine1"],
    "toeL": ["Foot_L", "foot_l", "ball_l", "LeftFoot"],
    "toeR": ["Foot_R", "foot_r", "ball_r", "RightFoot"],
}


def mapping_coverage(bone_names):
    by_name = {re.sub(r"^mixamorig:?", "", b): b for b in bone_names}
    mapping, mapped = {}, 0
    for role, aliases in ROLE_ALIASES:
        uniq = list(dict.fromkeys(by_name[re.sub(r"^mixamorig:?", "", a)]
                                  for a in aliases if re.sub(r"^mixamorig:?", "", a) in by_name))
        if len(uniq) == 1:
            mapping[role] = uniq[0]
            mapped += 1
        else:
            mapping[role] = None
    shared = {}
    for role, _aliases in ROLE_ALIASES:
        if mapping[role]:
            continue
        for a in ROLE_FALLBACKS_PY.get(role, []):
            if a in by_name:
                mapping[role] = by_name[a]
                shared[role] = by_name[a]
                mapped += 1
                break
    return {"mapped": mapped, "total": len(ROLE_ALIASES),
            "coverage": mapped / len(ROLE_ALIASES), "shared": shared, "map": mapping}


# ---------------------------------------------------------------------------
# Verify (gates from js/autorig-verify.js: testRig >= 70, mapping >= 0.8,
# neck usable, poses >= 0.5). Score 0-100, built from measured checks.
# ---------------------------------------------------------------------------
ARM_SLOTS = {
    "L": {"upper": ("LeftArm", "UpperArm_L"), "fore": ("LeftForeArm", "ForeArm_L"),
          "hand": ("LeftHand", "Hand_L"), "thigh": ("LeftUpLeg", "Thigh_L"),
          "calf": ("LeftLeg", "Calf_L"), "foot": ("LeftFoot", "Foot_L")},
    "R": {"upper": ("RightArm", "UpperArm_R"), "fore": ("RightForeArm", "ForeArm_R"),
          "hand": ("RightHand", "Hand_R"), "thigh": ("RightUpLeg", "Thigh_R"),
          "calf": ("RightLeg", "Calf_R"), "foot": ("RightFoot", "Foot_R")},
}


def _resolve(arm, names):
    for n in names:
        if n in arm.data.bones:
            return n
    for n in names:
        for b in arm.data.bones:
            if n.lower() in b.name.lower():
                return b.name
    return None


def _hinge_dot(arm, bone_name):
    b = arm.data.bones[bone_name]
    head, tail = Vector(b.head_local), Vector(b.tail_local)
    yb = (tail - head).normalized()
    a = yb.cross(FWD)
    if a.length < 1e-9:
        return None
    a.normalize()
    xd = -a
    if xd.cross(yb).y < 0:
        xd = a
    return b.matrix_local.col[0].to_3d().normalized().dot(xd)


def _elbow_offset(arm, upper, fore, hand):
    """Elbow offset from the upper-arm-head -> wrist line (same definition
    as scripts/check_arm_rig_blender51.py). NOTE: GT nv2_Rigged itself
    measures 15.5 mm here (34.9 mm from the shoulder head) — the 2 mm
    gate is stricter than the ground-truth rig, so a FAIL here does not
    by itself mean the rig is broken; the number is reported, not hidden."""
    s = Vector(arm.data.bones[upper].head_local)
    e = Vector(arm.data.bones[fore].head_local)
    w = Vector(arm.data.bones[hand].head_local)
    axis = w - s
    ln = axis.length
    if ln < 1e-9:
        return None
    axis_n = axis / ln
    proj = s + axis_n * ((e - s).dot(axis_n))
    return (e - proj).length * 1000.0


def _hinge_axis(arm, bone_name):
    """World-space hinge axis of a bone at rest (= its local X after the
    hinge roll), as a Vector in armature space."""
    b = arm.data.bones[bone_name]
    head, tail = Vector(b.head_local), Vector(b.tail_local)
    yb = (tail - head).normalized()
    a = yb.cross(FWD)
    if a.length < 1e-9:
        return None
    a.normalize()
    xd = -a
    if xd.cross(yb).y < 0:
        xd = a
    return xd


def _bend_test(arm, meshes, fore_name, hand_name, angle_deg):
    """Rotate a forearm/calf about local X, measure end travel forward vs
    lateral. Returns dict; pose is restored afterwards.
    The honest hinge metric is the travel ALONG the hinge axis
    (delta . hinge_axis): a perfect hinge moves the end perpendicular to
    its axis. Raw world-X travel also includes the arm's outward slant
    (a slanted arm's hand genuinely moves sideways when it flexes), so
    gating on raw lateral drift would fail a correct slanted rig."""
    result = {}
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

        def end_pos(name):
            pb = arm.pose.bones.get(name)
            return arm.matrix_world @ Vector(pb.head) if pb else None

        w0 = end_pos(hand_name)
        pb = arm.pose.bones.get(fore_name)
        if pb:
            pb.rotation_mode = "XYZ"
            pb.rotation_euler = (math.radians(angle_deg), 0.0, 0.0)
        bpy.context.view_layer.update()
        w1 = end_pos(hand_name)
        if w0 is not None and w1 is not None:
            d = w1 - w0
            result = {"forward_m": round(-d.y, 4), "lateral_m": round(abs(d.x), 4),
                      "delta": [round(v, 4) for v in d]}
            xd = _hinge_axis(arm, fore_name)
            if xd is not None:
                result["hinge_drift_m"] = round(abs(d.dot(xd)), 4)
                result["hinge_axis"] = [round(v, 3) for v in xd]
        if mesh and rest:
            dg = bpy.context.evaluated_depsgraph_get()
            ev = mesh.evaluated_get(dg)
            me = ev.to_mesh()
            disps = [(Vector(v.co) - r).length for v, r in zip(me.vertices, rest)]
            ev.to_mesh_clear()
            result["mesh_max_disp_m"] = round(max(disps), 4)
            result["mesh_verts_over_0.30m"] = sum(1 for v in disps if v > 0.30)
        if pb:
            pb.rotation_euler = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
    except Exception as e:  # noqa: BLE001 - bend test is diagnostic only
        result["error"] = str(e)
    return result


def verify_rig(arm, meshes, measurer, landmarks, profile, neck_check=None):
    """Returns (score 0-100, gates dict, detail dict). Never inflates: a
    gate is True only when its measured numbers clear the threshold."""
    H = measurer.H
    bone_names = [b.name for b in arm.data.bones]
    detail, tests = {}, []
    score = 0.0

    def add(test_id, label, points, passed, extra=None):
        nonlocal score
        if passed:
            score += points
        tests.append({"id": test_id, "label": label, "points": points,
                      "passed": bool(passed), **(extra or {})})

    # 1. bone count (10)
    add("bone_count", "bone count == profile (%d)" % len(PROFILES[profile]), 10,
        len(bone_names) == len(PROFILES[profile]),
        {"bones": len(bone_names), "expected": len(PROFILES[profile])})
    # 2. joints placed on the body (30, proportional): a joint passes when
    # it is INSIDE the mesh volume (spine joints sit ~100 mm from the
    # nearest surface vertex — correctly) or within 0.05H of a vertex.
    near_radius = NEAR_RADIUS_FRAC * H
    near_ok, near_bad = 0, []
    for b in arm.data.bones:
        head = Vector(b.head_local)
        _co, _i, dist = measurer.tree.find(head)
        inside = measurer.inside_mesh(head)
        if inside or dist <= near_radius:
            near_ok += 1
        else:
            near_bad.append({"joint": b.name, "nearest_mm": round(dist * 1000, 1),
                             "inside": inside})
    frac_near = near_ok / max(1, len(bone_names))
    add("joints_near", "joints inside the mesh or within %.0f mm of a vertex"
        % (near_radius * 1000),
        30 * frac_near, frac_near >= 0.9,
        {"near": near_ok, "total": len(bone_names), "bad": near_bad[:8]})
    # 3. symmetry L/R limb lengths + heights (10)
    sym_bad = []
    for a_names, b_names, label in (
            (("LeftArm", "UpperArm_L"), ("RightArm", "UpperArm_R"), "upperArm"),
            (("LeftForeArm", "ForeArm_L"), ("RightForeArm", "ForeArm_R"), "foreArm"),
            (("LeftUpLeg", "Thigh_L"), ("RightUpLeg", "Thigh_R"), "thigh"),
            (("LeftLeg", "Calf_L"), ("RightLeg", "Calf_R"), "calf")):
        na, nb = _resolve(arm, a_names), _resolve(arm, b_names)
        if na and nb:
            la, lb = arm.data.bones[na].length, arm.data.bones[nb].length
            rel = abs(la - lb) / max(la, lb) if max(la, lb) > 0 else 0.0
            if rel > SYMMETRY_MAX_REL_DIFF:
                sym_bad.append({"pair": label, "rel_diff": round(rel, 3)})
    add("symmetry", "L/R limb lengths within 10%%", 10, not sym_bad, {"bad": sym_bad})
    # 4. hinge dots (15, proportional over 8 arm+leg bones)
    dots, dot_bad = {}, []
    for side in ("L", "R"):
        for key in ("upper", "fore", "thigh", "calf"):
            nm = _resolve(arm, ARM_SLOTS[side][key])
            if nm:
                d = _hinge_dot(arm, nm)
                dots[nm] = None if d is None else round(d, 4)
                if d is None or d < HINGE_MIN_DOT:
                    dot_bad.append({"bone": nm, "dot": dots[nm]})
    frac_dot = 1.0 - len(dot_bad) / max(1, len(dots))
    add("hinge", "hinge dot >= 0.9995 (arm+leg)", 15 * frac_dot,
        not dot_bad, {"dots": dots, "bad": dot_bad})
    # 5. elbow offset (10)
    offs, off_bad = {}, []
    for side in ("L", "R"):
        u = _resolve(arm, ARM_SLOTS[side]["upper"])
        f = _resolve(arm, ARM_SLOTS[side]["fore"])
        h = _resolve(arm, ARM_SLOTS[side]["hand"])
        if u and f and h:
            off = _elbow_offset(arm, u, f, h)
            offs[side] = None if off is None else round(off, 2)
            if off is None or off > ELBOW_MAX_OFF_MM:
                off_bad.append({"side": side, "offset_mm": offs[side]})
    add("elbow_offset", "elbow offset <= 2 mm", 10, not off_bad,
        {"offsets_mm": offs, "bad": off_bad})
    # 6+7. pose checks: elbow bend L/R (-90 deg), knee bend L/R (+90 deg)
    poses = {"passed": 0, "total": 0, "results": []}
    bend_detail = {}
    for side in ("L", "R"):
        f = _resolve(arm, ARM_SLOTS[side]["fore"])
        h = _resolve(arm, ARM_SLOTS[side]["hand"])
        if f and h:
            r = _bend_test(arm, meshes, f, h, -90.0)
            bend_detail["elbow" + side] = r
            drift = r.get("hinge_drift_m", r.get("lateral_m", 9))
            ok = drift * 1000 <= BEND_MAX_LATERAL_MM
            poses["total"] += 1
            poses["passed"] += 1 if ok else 0
            poses["results"].append({"id": "elbow" + side, "passed": bool(ok),
                                     "hinge_drift_mm": round(drift * 1000, 1),
                                     "lateral_mm": round(r.get("lateral_m", 9) * 1000, 1)})
        c = _resolve(arm, ARM_SLOTS[side]["calf"])
        ft = _resolve(arm, ARM_SLOTS[side]["foot"])
        if c and ft:
            r = _bend_test(arm, meshes, c, ft, +90.0)
            bend_detail["knee" + side] = r
            drift = r.get("hinge_drift_m", r.get("lateral_m", 9))
            ok = drift * 1000 <= BEND_MAX_LATERAL_MM
            poses["total"] += 1
            poses["passed"] += 1 if ok else 0
            poses["results"].append({"id": "knee" + side, "passed": bool(ok),
                                     "hinge_drift_mm": round(drift * 1000, 1),
                                     "lateral_mm": round(r.get("lateral_m", 9) * 1000, 1)})
    frac_pose = poses["passed"] / max(1, poses["total"])
    add("poses_elbow", "90 deg elbow bend hinge drift <= 5 mm", 15 * frac_pose,
        frac_pose >= 0.5, {"poses": poses})
    add("poses_knee", "90 deg knee bend hinge drift <= 5 mm", 10 * frac_pose,
        frac_pose >= 0.5, {"poses": poses})
    score = round(score, 1)
    # mapping + neck gates. Neck gate = checkNeckHeadGeometry (web
    # criterion: verts around the neck/head check points), NOT the
    # landmark method — a measured neck landmark and a usable neck
    # column are different claims.
    mapping = mapping_coverage(bone_names)
    neck = landmarks.get("neck", {})
    neck_ok = bool(neck_check and neck_check.get("usable"))
    gates = {
        "testRig": score >= TEST_RIG_PASS,
        "mapping": mapping["coverage"] >= MAPPING_MIN_COVERAGE,
        "neck": bool(neck_ok),
        "poses": poses["total"] > 0 and frac_pose >= POSES_MIN_FRAC,
    }
    detail = {"tests": tests, "mapping": mapping,
              "neck": {"pass": neck_ok, "detail": neck.get("detail"),
                       "method": neck.get("method"),
                       "check": neck_check},
              "poses": poses, "bend_detail": bend_detail,
              "hinge_dots": dots, "elbow_offsets_mm": offs}
    return score, gates, detail


def bind_weights(arm, meshes):
    """Parent meshes to the armature with automatic weights. Returns dict."""
    t0 = time.time()
    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    try:
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        groups = {}
        for m in meshes:
            groups[m.name] = len(m.vertex_groups)
        return {"ok": True, "seconds": round(time.time() - t0, 1), "groups": groups}
    except Exception as e:  # noqa: BLE001 - binding may fail on odd meshes
        return {"ok": False, "seconds": round(time.time() - t0, 1), "error": str(e)}


def snap_elbows_to_line(arm, joints):
    """NOT USED as a fix anymore (kept for reference): snapping the elbow
    onto the shoulder->wrist line forces a straight arm, but the
    ground-truth nv2 rig has its elbow 34.9 mm off that line (15.5 mm off
    the upper-arm-head line) — the chibi arm is genuinely bent at the
    shoulder, and the snap moved the elbow AWAY from ground truth.
    The elbow offset is reported as an issue instead of 'fixed'. Returns []."""
    return []


SNAP_WHITELIST_SUBSTRINGS = ("hips", "spine", "neck", "chest", "pelvis", "root",
                               "shoulder", "clavicle", "arm", "forearm", "hand",
                               "upleg", "thigh", "leg", "calf", "foot")


def snap_offmesh_joints(arm, measurer, joints):
    """Fix: snap a joint to the nearest mesh vertex ONLY when it is OUTSIDE
    the mesh volume, farther than 0.05H from any vertex, within 0.15H of
    one, and a whitelisted core joint placed by ratio fallback. Measured
    joints are never moved (their landmark IS the measurement), interior
    joints are never moved (spine joints sit inside the torso by design),
    and fingers/face/IK/twist joints are never moved (their ratio offsets
    deliberately sit off the surface). Returns fixes."""
    H = measurer.H
    fixed = []
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for eb in arm.data.edit_bones:
        name = eb.name
        if joints.get(name, {}).get("source") != "fallback-ratio":
            continue
        low = name.lower()
        if not any(s in low for s in SNAP_WHITELIST_SUBSTRINGS):
            continue
        head = Vector(eb.head)
        _co, _i, dist = measurer.tree.find(head)
        if dist <= NEAR_RADIUS_FRAC * H or dist > 0.15 * H:
            continue
        if measurer.inside_mesh(head):
            continue
        co, _i2, _d2 = measurer.tree.find(head)
        eb.head = Vector(co)
        joints[name]["pos"] = Vector(co)
        joints[name]["source"] = "snapped-to-mesh"
        fixed.append({"joint": name, "action": "snap-to-nearest-vertex",
                      "moved_mm": round(dist * 1000, 1)})
    bpy.ops.object.mode_set(mode="OBJECT")
    return fixed


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    if not args["mesh"]:
        print("ERROR: --mesh CHAR.glb is required")
        return 2
    if args["profile"] not in PROFILES:
        print("ERROR: --profile must be basic35 or standard64, got %r" % args["profile"])
        return 2
    stem = os.path.splitext(os.path.basename(args["mesh"]))[0]
    out_prefix = args["out"] or os.path.join(os.getcwd(), stem + "-autorig")
    print("mesh: %s  profile: %s  rounds: %d" % (args["mesh"], args["profile"], args["rounds"]))

    meshes = import_mesh(args["mesh"])
    n_verts = sum(len(m.data.vertices) for m in meshes)
    print("meshes: %d, vertices: %d" % (len(meshes), n_verts))
    measurer = Measurer(meshes)
    print("height H = %.4f m (feet z %.4f, head z %.4f), centre (%.4f, %.4f)"
          % (measurer.H, measurer.z0, measurer.z1, measurer.cx, measurer.cy))

    neck_chk = measurer.neck_check()
    print("neck check (js/rig.js checkNeckHeadGeometry): neck counts %s head counts %s -> %s"
          % (neck_chk["neck_counts"], neck_chk["head_counts"],
             "usable" if neck_chk["usable"] else "NOT usable: " + str(neck_chk["error"])))
    t0 = time.time()
    landmarks = measurer.measure()
    print("measure: %.1f s, %d warnings" % (time.time() - t0, len(measurer.warnings)))
    for w in measurer.warnings:
        print("  WARN " + w)
    for role in ("headTop", "headCenter", "neck", "shoulderL", "shoulderR",
                 "elbowL", "elbowR", "wristL", "wristR", "hipL", "hipR",
                 "kneeL", "kneeR", "ankleL", "ankleR", "pelvisCenter", "chestCenter"):
        e = landmarks.get(role)
        if e:
            print("  %-12s %-14s conf %.2f pos [%.3f %.3f %.3f] %s"
                  % (role, e["method"], e["confidence"], e["pos"].x, e["pos"].y, e["pos"].z, e["detail"]))
    print("  facing: %s %s" % (landmarks["facing"]["method"],
                               [round(v, 2) for v in landmarks["facing"]["vec"]]))
    cmp_table = landmarks.get("_compare_vs_ratio_mm", {})
    if cmp_table:
        errs = [v["dist_mm"] for v in cmp_table.values()]
        print("  measured-vs-ratio: mean %.1f mm, max %.1f mm over %d landmarks"
              % (sum(errs) / len(errs), max(errs), len(errs)))
        for role, v in cmp_table.items():
            print("    %-12s dist %6.1f mm (dx %6.1f, dy %6.1f, dz %6.1f)"
                  % (role, v["dist_mm"], v["dx_mm"], v["dy_mm"], v["dz_mm"]))

    joints = place_joints(landmarks, args["profile"], measurer.H, measurer.z0,
                          measurer.cx, measurer.cy)
    n_meas = sum(1 for j in joints.values() if j["source"] == "measured")
    n_fb = sum(1 for j in joints.values() if j["source"] == "fallback-ratio")
    print("placed %d joints: %d measured/interpolated, %d fallback-ratio"
          % (len(joints), n_meas, n_fb))

    arm, parent_errors, hinge_dots, rolls_deg = build_armature(
        joints, args["profile"], args["armature"])
    print("built armature %r: %d bones, hinge dots min %s, parent errors %s"
          % (arm.name, len(arm.data.bones),
             min([d for d in hinge_dots.values() if d is not None], default=None),
             parent_errors))
    print("  rolls deg: %s" % rolls_deg)

    bind = {"ok": None, "skipped": True}
    if not args["no_bind"]:
        bind = bind_weights(arm, meshes)
        print("bind: %s" % bind)

    # ---- verify -> fix loop ----
    fixed_all, unfixed_all = [], []
    last_score, last_gates, last_detail = 0, {}, {}
    rounds_run = 0
    for rnd in range(1, args["rounds"] + 1):
        rounds_run = rnd
        score, gates, detail = verify_rig(arm, meshes, measurer, landmarks,
                                          args["profile"], neck_check=neck_chk)
        last_score, last_gates, last_detail = score, gates, detail
        print("ROUND %d: score %.1f/100 gates %s" % (rnd, score, gates))
        for t in detail["tests"]:
            print("  [%s] %s: %s" % ("PASS" if t["passed"] else "FAIL", t["id"], t["label"]))
        print("  mapping: %d/%d (%.0f%%) shared %s"
              % (detail["mapping"]["mapped"], detail["mapping"]["total"],
                 detail["mapping"]["coverage"] * 100, detail["mapping"]["shared"]))
        print("  poses: %d/%d  neck: %s" % (detail["poses"]["passed"], detail["poses"]["total"],
                                            detail["neck"]))
        if all(gates.values()):
            print("ALL GATES PASS — stopping after round %d" % rnd)
            break
        if rnd == args["rounds"]:
            break
        # --- fixes for the next round (order matters: head moves first,
        # hinge roll LAST — moving a bone head invalidates its roll) ---
        round_fixed = []
        elb = snap_elbows_to_line(arm, joints)
        round_fixed.extend(elb)
        off = snap_offmesh_joints(arm, measurer, joints)
        round_fixed.extend(off)
        dots, rolls = re_roll_hinge(arm)
        round_fixed.append({"action": "re-roll-hinge", "dots": dots})
        pose_failed = any(not p["passed"] for p in detail["poses"]["results"])
        if pose_failed and not args["no_bind"]:
            b2 = bind_weights(arm, meshes)
            round_fixed.append({"action": "re-bind-weights", "result": b2})
        fixed_all.extend(round_fixed)
        print("  fixes for round %d: %s" % (rnd + 1, json.dumps(round_fixed, default=str)[:800]))
        # unfixed = still-failing tests after the last round are collected below
    # unfixed: every failing test in the final round
    for t in last_detail.get("tests", []):
        if not t["passed"]:
            unfixed_all.append({"test": t["id"], "label": t["label"],
                                "detail": {k: v for k, v in t.items() if k not in ("id", "label", "passed", "points")}})
    if not last_gates.get("neck"):
        unfixed_all.append({"test": "neck", "label": "neck check",
                            "detail": last_detail.get("neck")})
    overall_pass = bool(last_gates) and all(last_gates.values())
    print("FINAL: score %.1f/100, gates %s, OVERALL %s"
          % (last_score, last_gates, "PASS" if overall_pass else "FAIL"))

    # ---- export ----
    blend_out = out_prefix + ".blend"
    fbx_out = out_prefix + ".fbx"
    joints_out = out_prefix + "-joints.json"
    verify_out = out_prefix + "-verify.json"
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.fbx(filepath=fbx_out, use_selection=True,
                             object_types={"ARMATURE", "MESH"},
                             bake_anim=False, add_leaf_bones=False,
                             apply_scale_options="FBX_SCALE_ALL",
                             axis_forward="-Z", axis_up="Y")
    bpy.ops.wm.save_as_mainfile(filepath=blend_out)
    # joints JSON in THREE Y-up format (compatible with rebuild_rig_blender51.py)
    joints_json = {"joints": [
        {"name": n, "parent": j["parent"],
         "position": [round(j["pos"].x, 4), round(j["pos"].z, 4), round(-j["pos"].y, 4)],
         "source": j["source"], "confidence": j["confidence"]}
        for n, j in joints.items()]}
    with open(joints_out, "w", encoding="utf-8") as f:
        json.dump(joints_json, f, indent=2)
    landmarks_json = {}
    for k, v in landmarks.items():
        if k.startswith("_"):
            continue
        if k == "spine":
            landmarks_json[k] = [{"pos": [round(p["pos"].x, 4), round(p["pos"].y, 4), round(p["pos"].z, 4)],
                                  "method": p["method"], "confidence": p["confidence"]} for p in v]
        elif k == "facing":
            landmarks_json[k] = {"vec": [round(c, 4) for c in v["vec"]],
                                 "method": v["method"], "confidence": v["confidence"]}
        else:
            landmarks_json[k] = {"pos": [round(v["pos"].x, 4), round(v["pos"].y, 4), round(v["pos"].z, 4)],
                                 "method": v["method"], "confidence": v["confidence"],
                                 "detail": v["detail"]}
    summary = {
        "ok": True, "mesh": args["mesh"], "profile": args["profile"],
        "height_m": round(measurer.H, 4), "vertices": n_verts,
        "bones": len(arm.data.bones), "armature": arm.name,
        "landmarks": landmarks_json,
        "measured_vs_ratio_mm": cmp_table,
        "measured_vs_ratio_mean_mm": round(
            sum(v["dist_mm"] for v in cmp_table.values()) / max(1, len(cmp_table)), 1) if cmp_table else None,
        "measured_vs_ratio_max_mm": max((v["dist_mm"] for v in cmp_table.values()), default=None),
        "unmeasured_landmarks": landmarks.get("_unmeasured", []),
        "warnings": measurer.warnings,
        "parent_errors": parent_errors,
        "hinge_dots": hinge_dots, "rolls_deg": rolls_deg,
        "bind": bind, "neck_check": neck_chk, "rounds_run": rounds_run,
        "score": last_score, "gates": last_gates, "overall_pass": overall_pass,
        "verify_detail": last_detail,
        "fixed": fixed_all, "unfixed": unfixed_all,
        "files": {"blend": blend_out, "fbx": fbx_out,
                  "joints_json": joints_out, "verify_json": verify_out},
    }
    with open(verify_out, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print("AUTORIG_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("AUTORIG_JSON_END")
    print("SAVED:", blend_out, "|", fbx_out, "|", joints_out, "|", verify_out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
