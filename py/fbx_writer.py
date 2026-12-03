#!/usr/bin/env python3
"""Write a skeleton-only FBX 7.5 (ASCII) animation clip.

Hand-written FBX ASCII 7500, following the format Blender/Mixamo/Unity
import. Conventions (validated against the repo's own euler helpers):
- Units: centimetres (UnitScaleFactor 1.0); rotations in degrees.
- Rotation order: XYZ (eEulerXYZ, RotationOrder 0) — the same convention as
  THREE.Euler 'XYZ' / js/clip-tracks.js quatToEulerXYZ, so the XYZ Euler
  angles written here recompose to exactly the solved quaternions.
- One Model (LimbNode) per joint, static Lcl Translation = T-pose rest
  offset, static Lcl Rotation = 0. Hips additionally gets T curves (root
  trajectory); every joint gets R curves. 240 keys per curve @ 24 fps.
- FBX time: 46186158000 units/second; frame i -> i * 46186158000 // 24.

Mixamo-65 mode (VIDEO-MOCAP-CMU 2026-12-03, decision 3 — phương án A):
  write_fbx(..., skeleton="mixamo65") writes the same motion on the
  65-joint Mixamo skeleton (names prefixed "mixamorig:", e.g.
  "mixamorig:LeftArm"), using cmu_to_mixamo65() to map the 28 CMU joints
  that have a Mixamo equivalent (same pairs as MOCAP_PRESETS
  "cmu31-mixamo41" in Demo-Game3D/js/fbx-retarget-app.js). The 3 CMU
  joints with no equivalent (LHipJoint, RHipJoint, Neck1) are dropped;
  the 37 Mixamo joints with no CMU source (24 Middle/Pinky/Ring finger
  joints + Index3/4 + Thumb2/3/4 + LeftToe_End + RightToe_End +
  HeadTop_End) keep rest rotation (0 deg) and a rest offset derived from
  the nearest measured CMU segment length (see cmu_to_mixamo65) — never
  copied from another finger.

UniRig-34 mode (ĐỘI 3, 2026-12-03 — nối đích UniRig):
  write_fbx(..., skeleton="unirig34") writes the same motion on the
  34-bone UniRig skeleton (bone_0..bone_33, bare names), using
  cmu_to_unirig34() to map the 28 CMU joints that have a UniRig
  equivalent (same pairs as MOCAP_PRESETS "cmu31-unirig34" in
  Demo-Game3D/js/fbx-retarget-app.js:410-448; parent chain bone_0..33
  measured from the real v9 GLB). The 3 CMU joints with no equivalent
  (LHipJoint, RHipJoint, Neck1) are dropped; the 6 UniRig joints with no
  CMU source (bone_12 index seg 3, bone_14/15 thumb seg 2/3, bone_22/24/25
  same on side B) keep rest rotation (0 deg) and a rest offset derived
  from the nearest measured CMU segment length. Left/right side A/B is
  NOT asserted (the GLB records no facing direction) — the preset maps
  A = Left; swap sides in the JS layer if a visual check shows it flipped.
  Root T curves go on bone_0 (write_fbx generalises the root name via
  ROOT = JOINTS[0] instead of hard-coding "Hips").
"""
import datetime

KTIME_PER_SEC = 46186158000

JOINT_ORDER = ["Hips",
    "LHipJoint", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
    "RHipJoint", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
    "LowerBack", "Spine", "Spine1", "Neck", "Neck1", "Head",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftFingerBase",
    "LeftHandIndex1", "LThumb",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightFingerBase",
    "RightHandIndex1", "RThumb"]
PARENT = {
    "Hips": None,
    "LHipJoint": "Hips", "LeftUpLeg": "LHipJoint", "LeftLeg": "LeftUpLeg",
    "LeftFoot": "LeftLeg", "LeftToeBase": "LeftFoot",
    "RHipJoint": "Hips", "RightUpLeg": "RHipJoint", "RightLeg": "RightUpLeg",
    "RightFoot": "RightLeg", "RightToeBase": "RightFoot",
    "LowerBack": "Hips", "Spine": "LowerBack", "Spine1": "Spine",
    "Neck": "Spine1", "Neck1": "Neck", "Head": "Neck1",
    "LeftShoulder": "Spine1", "LeftArm": "LeftShoulder",
    "LeftForeArm": "LeftArm", "LeftHand": "LeftForeArm",
    "LeftFingerBase": "LeftHand", "LeftHandIndex1": "LeftFingerBase",
    "LThumb": "LeftFingerBase",
    "RightShoulder": "Spine1", "RightArm": "RightShoulder",
    "RightForeArm": "RightArm", "RightHand": "RightForeArm",
    "RightFingerBase": "RightHand", "RightHandIndex1": "RightFingerBase",
    "RThumb": "RightFingerBase",
}

# ---------- Mixamo 65-joint skeleton (VIDEO-MOCAP-CMU 2026-12-03) ----------
# Bare joint names (no "mixamorig:" prefix — the prefix is added at write
# time). Verified against the Tripo target file
# tripo_rigged_5clips_2_187v.glb: 65 skin joints, all "mixamorig:*".
# 65 = 41 (MOCAP_PRESETS "cmu31-mixamo41") + 24 (Middle/Pinky/Ring
# fingers, 3 fingers x 4 segments x 2 hands).
MIXAMO65_JOINT_ORDER = [
    "Hips",
    "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "LeftToe_End",
    "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase", "RightToe_End",
    "Spine", "Spine1", "Spine2",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
    "LeftHandIndex1", "LeftHandIndex2", "LeftHandIndex3", "LeftHandIndex4",
    "LeftHandMiddle1", "LeftHandMiddle2", "LeftHandMiddle3", "LeftHandMiddle4",
    "LeftHandPinky1", "LeftHandPinky2", "LeftHandPinky3", "LeftHandPinky4",
    "LeftHandRing1", "LeftHandRing2", "LeftHandRing3", "LeftHandRing4",
    "LeftHandThumb1", "LeftHandThumb2", "LeftHandThumb3", "LeftHandThumb4",
    "Neck", "Head", "HeadTop_End",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand",
    "RightHandIndex1", "RightHandIndex2", "RightHandIndex3", "RightHandIndex4",
    "RightHandMiddle1", "RightHandMiddle2", "RightHandMiddle3", "RightHandMiddle4",
    "RightHandPinky1", "RightHandPinky2", "RightHandPinky3", "RightHandPinky4",
    "RightHandRing1", "RightHandRing2", "RightHandRing3", "RightHandRing4",
    "RightHandThumb1", "RightHandThumb2", "RightHandThumb3", "RightHandThumb4",
]
MIXAMO65_PARENT = {
    "Hips": None,
    "LeftUpLeg": "Hips", "LeftLeg": "LeftUpLeg", "LeftFoot": "LeftLeg",
    "LeftToeBase": "LeftFoot", "LeftToe_End": "LeftToeBase",
    "RightUpLeg": "Hips", "RightLeg": "RightUpLeg", "RightFoot": "RightLeg",
    "RightToeBase": "RightFoot", "RightToe_End": "RightToeBase",
    "Spine": "Hips", "Spine1": "Spine", "Spine2": "Spine1",
    "LeftShoulder": "Spine2", "LeftArm": "LeftShoulder",
    "LeftForeArm": "LeftArm", "LeftHand": "LeftForeArm",
    "LeftHandIndex1": "LeftHand", "LeftHandIndex2": "LeftHandIndex1",
    "LeftHandIndex3": "LeftHandIndex2", "LeftHandIndex4": "LeftHandIndex3",
    "LeftHandMiddle1": "LeftHand", "LeftHandMiddle2": "LeftHandMiddle1",
    "LeftHandMiddle3": "LeftHandMiddle2", "LeftHandMiddle4": "LeftHandMiddle3",
    "LeftHandPinky1": "LeftHand", "LeftHandPinky2": "LeftHandPinky1",
    "LeftHandPinky3": "LeftHandPinky2", "LeftHandPinky4": "LeftHandPinky3",
    "LeftHandRing1": "LeftHand", "LeftHandRing2": "LeftHandRing1",
    "LeftHandRing3": "LeftHandRing2", "LeftHandRing4": "LeftHandRing3",
    "LeftHandThumb1": "LeftHand", "LeftHandThumb2": "LeftHandThumb1",
    "LeftHandThumb3": "LeftHandThumb2", "LeftHandThumb4": "LeftHandThumb3",
    "Neck": "Spine2", "Head": "Neck", "HeadTop_End": "Head",
    "RightShoulder": "Spine2", "RightArm": "RightShoulder",
    "RightForeArm": "RightArm", "RightHand": "RightForeArm",
    "RightHandIndex1": "RightHand", "RightHandIndex2": "RightHandIndex1",
    "RightHandIndex3": "RightHandIndex2", "RightHandIndex4": "RightHandIndex3",
    "RightHandMiddle1": "RightHand", "RightHandMiddle2": "RightHandMiddle1",
    "RightHandMiddle3": "RightHandMiddle2", "RightHandMiddle4": "RightHandMiddle3",
    "RightHandPinky1": "RightHand", "RightHandPinky2": "RightHandPinky1",
    "RightHandPinky3": "RightHandPinky2", "RightHandPinky4": "RightHandPinky3",
    "RightHandRing1": "RightHand", "RightHandRing2": "RightHandRing1",
    "RightHandRing3": "RightHandRing2", "RightHandRing4": "RightHandRing3",
    "RightHandThumb1": "RightHand", "RightHandThumb2": "RightHandThumb1",
    "RightHandThumb3": "RightHandThumb2", "RightHandThumb4": "RightHandThumb3",
}

# CMU 31 -> Mixamo 65 (28 mapped; same pairs as MOCAP_PRESETS
# "cmu31-mixamo41" in Demo-Game3D/js/fbx-retarget-app.js:296-372).
# Unmapped CMU joints (dropped, no equivalent): LHipJoint, RHipJoint,
# Neck1. The 37 unmapped Mixamo joints keep rest rotation (0 deg).
CMU_TO_MIXAMO65 = {
    "Hips": "Hips",
    "LeftUpLeg": "LeftUpLeg", "LeftLeg": "LeftLeg",
    "LeftFoot": "LeftFoot", "LeftToeBase": "LeftToeBase",
    "RightUpLeg": "RightUpLeg", "RightLeg": "RightLeg",
    "RightFoot": "RightFoot", "RightToeBase": "RightToeBase",
    "LowerBack": "Spine", "Spine": "Spine1", "Spine1": "Spine2",
    "Neck": "Neck", "Head": "Head",
    "LeftShoulder": "LeftShoulder", "LeftArm": "LeftArm",
    "LeftForeArm": "LeftForeArm", "LeftHand": "LeftHand",
    "LeftFingerBase": "LeftHandIndex1", "LeftHandIndex1": "LeftHandIndex2",
    "LThumb": "LeftHandThumb1",
    "RightShoulder": "RightShoulder", "RightArm": "RightArm",
    "RightForeArm": "RightForeArm", "RightHand": "RightHand",
    "RightFingerBase": "RightHandIndex1", "RightHandIndex1": "RightHandIndex2",
    "RThumb": "RightHandThumb1",
}


def cmu_to_mixamo65(rest_offs, local_euler_xyz):
    """Map a solved CMU clip to Mixamo-65 rest offsets + Euler XYZ.

    rest_offs: {(parent, joint): np.array([x, y, z])} in metres (CMU).
    local_euler_xyz: {cmu_joint: np.array (n_frames, 3)} in degrees.
    Returns (mixamo_rest_offs, mixamo_euler) with the same shapes, keyed
    by bare Mixamo joint names (no "mixamorig:" prefix).
    Rest offsets for the 37 unmapped Mixamo joints are DERIVED from the
    nearest measured CMU segment length (never copied rotation from
    another finger):
      * finger segments 2-4 / Middle/Pinky/Ring 1-4: same unit direction
        as the parent finger segment, length = the measured CMU index
        segment (LeftFingerBase -> LeftHandIndex1) of that hand;
      * Thumb2-4: direction of the CMU thumb segment, length = measured
        thumb segment (LeftFingerBase -> LThumb) of that hand;
      * LeftToe_End / RightToe_End: forward [0, 0, 1], length = measured
        toe segment (LeftFoot -> LeftToeBase) of that side;
      * HeadTop_End: up [0, 1, 0], length = measured head segment
        (Neck1 -> Head).
    """
    import numpy as np

    # --- Lỗi 3 (Fix2): tách OFFSET 0 theo template CMU thật ---
    # rest_offs đầu vào có thể chưa qua fixTemplateRestOffsets() bên JS
    # (chạy offline): LHipJoint>LeftUpLeg và LeftShoulder>LeftArm = 0 vì
    # solve map khớp trung gian về đúng landmark hông/vai. Tỉ lệ đo trên
    # file CMU thật 01_01.bvh: đùi 2,40/(2,40+7,16)=0,251; cánh tay
    # 3,58/(3,58+4,98)=0,418. Tổng độ dài đoạn giữ nguyên.
    rest_offs = dict(rest_offs)

    def _split(parent_a, mid, end, ratio):
        o1 = rest_offs.get((parent_a, mid))
        o2 = rest_offs.get((mid, end))
        if o1 is None or o2 is None:
            return
        total = o1 + o2
        if float(np.linalg.norm(o1)) < 1e-9 and float(np.linalg.norm(total)) > 1e-6:
            rest_offs[(parent_a, mid)] = total * ratio
            rest_offs[(mid, end)] = total * (1 - ratio)

    _split("LHipJoint", "LeftUpLeg", "LeftLeg", 0.251)
    _split("RHipJoint", "RightUpLeg", "RightLeg", 0.251)
    _split("LeftShoulder", "LeftArm", "LeftForeArm", 0.418)
    _split("RightShoulder", "RightArm", "RightForeArm", 0.418)

    def seg_len(parent, joint, default):
        v = rest_offs.get((parent, joint))
        if v is None:
            return default
        n = float(np.linalg.norm(v))
        return n if n > 1e-6 else default

    def unit(parent, joint, default):
        v = rest_offs.get((parent, joint))
        if v is None:
            return np.array(default, dtype=float)
        n = float(np.linalg.norm(v))
        return (v / n) if n > 1e-6 else np.array(default, dtype=float)

    n_frames = None
    for v in local_euler_xyz.values():
        n_frames = v.shape[0]
        break
    zeros = np.zeros((n_frames, 3)) if n_frames else np.zeros((0, 3))

    mix_rest = {}
    mix_euler = {}
    for cmu_joint, mix_joint in CMU_TO_MIXAMO65.items():
        mix_euler[mix_joint] = local_euler_xyz[cmu_joint]
    # Rest offsets of mapped joints: same vector, re-keyed by Mixamo parent.
    # CMU parent -> Mixamo parent via the same map (Hips stays Hips;
    # LHipJoint/RHipJoint are dropped, so LeftUpLeg's Mixamo parent is
    # Hips; Neck1 is dropped, so Head's Mixamo parent is Neck).
    # Special case — the thumb: CMU LThumb hangs off LeftFingerBase, but
    # Mixamo LeftHandThumb1 hangs off LeftHand, so its offset is the
    # hand->fingerbase vector PLUS the fingerbase->thumb vector.
    for (parent, joint), off in rest_offs.items():
        if joint not in CMU_TO_MIXAMO65:
            continue
        mix_joint = CMU_TO_MIXAMO65[joint]
        if joint in ("LThumb", "RThumb"):
            hand = "LeftHand" if joint == "LThumb" else "RightHand"
            fb = "LeftFingerBase" if joint == "LThumb" else "RightFingerBase"
            base = rest_offs.get((hand, fb))
            mix_rest[(hand, mix_joint)] = (base + off) if base is not None else off
        elif parent is None:
            mix_rest[(None, mix_joint)] = off
        elif parent in CMU_TO_MIXAMO65:
            mix_rest[(CMU_TO_MIXAMO65[parent], mix_joint)] = off
        elif parent in ("LHipJoint", "RHipJoint"):
            # LeftUpLeg/RightUpLeg: CMU offset was from the dropped
            # intermediate joint — use the direct Hips->thigh vector instead.
            mix_rest[("Hips", mix_joint)] = off
        elif parent == "Neck1":
            mix_rest[("Neck", mix_joint)] = off
        else:
            mix_rest[(parent, mix_joint)] = off
    # Hips itself has no rest offset entry (writer uses root_pos[0]).
    for mix_joint in MIXAMO65_JOINT_ORDER:
        if mix_joint not in mix_euler:
            mix_euler[mix_joint] = zeros
    for side, pfx in (("Left", "Left"), ("Right", "Right")):
        fb = f"{pfx}FingerBase"
        idx_len = seg_len(fb, f"{pfx}HandIndex1", 0.05)
        idx_dir = unit(fb, f"{pfx}HandIndex1", [1 if side == "Left" else -1, 0, 0])
        hand_dir = unit(f"{pfx}Hand", fb, [1 if side == "Left" else -1, 0, 0])
        thumb_len = seg_len(fb, "LThumb" if side == "Left" else "RThumb", 0.05)
        thumb_dir = unit(fb, "LThumb" if side == "Left" else "RThumb",
                         [-0.55 if side == "Left" else 0.55, 0, 0.83])
        toe_len = seg_len(f"{pfx}Foot", f"{pfx}ToeBase", 0.05)
        # Index 3/4 continue the index chain.
        mix_rest[(f"{pfx}HandIndex2", f"{pfx}HandIndex3")] = idx_dir * idx_len
        mix_rest[(f"{pfx}HandIndex3", f"{pfx}HandIndex4")] = idx_dir * idx_len
        # Middle/Pinky/Ring: same direction + length as the index finger.
        for finger in ("Middle", "Pinky", "Ring"):
            base = f"{pfx}Hand{finger}1"
            mix_rest[(f"{pfx}Hand", base)] = hand_dir * idx_len
            for k in (1, 2, 3):
                mix_rest[(f"{pfx}Hand{finger}{k}", f"{pfx}Hand{finger}{k + 1}")] = idx_dir * idx_len
        # Thumb 2-4 continue the thumb chain.
        for k in (1, 2, 3):
            mix_rest[(f"{pfx}HandThumb{k}", f"{pfx}HandThumb{k + 1}")] = thumb_dir * thumb_len
        # Toe end: forward from the toe base.
        mix_rest[(f"{pfx}ToeBase", f"{pfx}Toe_End")] = np.array([0.0, 0.0, toe_len])
    head_len = seg_len("Neck1", "Head", 0.05)
    mix_rest[("Head", "HeadTop_End")] = np.array([0.0, head_len, 0.0])
    # --- Lỗi 3 (Fix2): chia cột sống Mixamo thành 3 đoạn đều ---
    # Mixamo Hips>Spine = 0 (CMU LowerBack trùng vị trí Hips — zero đúng
    # template, không phải lỗi đo). Chia đều đoạn Hips>Spine2 thành 3
    # đoạn cho Spine/Spine1/Spine2 (như fix JS trong buildMixamo65Joints:
    # 3 đoạn 0,1607 m, tổng 0,4822 m). Rest rotation của cột sống là
    # identity nên offset local cộng trực tiếp được. Idempotent: đã chia
    # đều thì total/3 ra đúng giá trị cũ.
    sp = mix_rest.get(("Hips", "Spine"))
    s1 = mix_rest.get(("Spine", "Spine1"))
    s2 = mix_rest.get(("Spine1", "Spine2"))
    if sp is not None and s1 is not None and s2 is not None:
        total = sp + s1 + s2
        if float(np.linalg.norm(total)) > 1e-6:
            third = total / 3.0
            mix_rest[("Hips", "Spine")] = third
            mix_rest[("Spine", "Spine1")] = third
            mix_rest[("Spine1", "Spine2")] = third
    return mix_rest, mix_euler


# ---------- UniRig 34-bone skeleton (ĐỘI 3, 2026-12-03) ----------
# Bare joint names bone_0..bone_33. Parent chain MEASURED from the real v9
# GLB (~/workspace/UniRig/results/mixamo_new_run_fixed_v9/
# nhanvat2_1_mixamo_202228_CMU_Animated_v9.glb — 34 skin joints):
#   bone_0 root, children bone_1 (spine), bone_26 (leg A), bone_30 (leg B);
#   bone_3 children bone_4 (neck), bone_6 (arm A), bone_16 (arm B);
#   bone_9 children bone_10 (index A), bone_13 (thumb A) — side B mirrors.
# Map = MOCAP_PRESETS "cmu31-unirig34" (js/fbx-retarget-app.js:410-448):
# 28 mapped, 3 unmapped CMU joints (LHipJoint, RHipJoint, Neck1).
# Side A (bone_6..15, x+) / side B (bone_16..25, x−): left/right NOT
# asserted — preset maps A = Left; swap in the JS layer if flipped.
UNIRIG34_JOINT_ORDER = [f"bone_{i}" for i in range(34)]
UNIRIG34_PARENT = {
    "bone_0": None,
    "bone_1": "bone_0", "bone_2": "bone_1", "bone_3": "bone_2",
    "bone_4": "bone_3", "bone_5": "bone_4",
    "bone_6": "bone_3", "bone_7": "bone_6", "bone_8": "bone_7",
    "bone_9": "bone_8",
    "bone_10": "bone_9", "bone_11": "bone_10", "bone_12": "bone_11",
    "bone_13": "bone_9", "bone_14": "bone_13", "bone_15": "bone_14",
    "bone_16": "bone_3", "bone_17": "bone_16", "bone_18": "bone_17",
    "bone_19": "bone_18",
    "bone_20": "bone_19", "bone_21": "bone_20", "bone_22": "bone_21",
    "bone_23": "bone_19", "bone_24": "bone_23", "bone_25": "bone_24",
    "bone_26": "bone_0", "bone_27": "bone_26", "bone_28": "bone_27",
    "bone_29": "bone_28",
    "bone_30": "bone_0", "bone_31": "bone_30", "bone_32": "bone_31",
    "bone_33": "bone_32",
}
# CMU 31 -> UniRig 34 (28 mapped; same pairs as MOCAP_PRESETS
# "cmu31-unirig34"). Unmapped CMU joints (dropped, no equivalent):
# LHipJoint, RHipJoint, Neck1. The 6 unmapped UniRig joints
# (bone_12/22 index seg 3, bone_14/15/24/25 thumb seg 2/3) keep rest
# rotation (0 deg).
CMU_TO_UNIRIG34 = {
    "Hips": "bone_0",
    "LowerBack": "bone_1", "Spine": "bone_2", "Spine1": "bone_3",
    "Neck": "bone_4", "Head": "bone_5",
    "LeftShoulder": "bone_6", "LeftArm": "bone_7",
    "LeftForeArm": "bone_8", "LeftHand": "bone_9",
    "LeftFingerBase": "bone_10", "LeftHandIndex1": "bone_11",
    "LThumb": "bone_13",
    "RightShoulder": "bone_16", "RightArm": "bone_17",
    "RightForeArm": "bone_18", "RightHand": "bone_19",
    "RightFingerBase": "bone_20", "RightHandIndex1": "bone_21",
    "RThumb": "bone_23",
    "LeftUpLeg": "bone_26", "LeftLeg": "bone_27",
    "LeftFoot": "bone_28", "LeftToeBase": "bone_29",
    "RightUpLeg": "bone_30", "RightLeg": "bone_31",
    "RightFoot": "bone_32", "RightToeBase": "bone_33",
}
UNIRIG34_REST_JOINTS = ["bone_12", "bone_14", "bone_15",
                        "bone_22", "bone_24", "bone_25"]


def cmu_to_unirig34(rest_offs, local_euler_xyz, swap_sides=False):
    """Map a solved CMU clip to UniRig-34 rest offsets + Euler XYZ.

    rest_offs: {(parent, joint): np.array([x, y, z])} in metres (CMU).
    local_euler_xyz: {cmu_joint: np.array (n_frames, 3)} in degrees.
    swap_sides: mirror the A/B side mapping (bone_6..15 <-> bone_16..25)
    when a visual check shows the preset's A = Left assumption flipped.
    Returns (unirig_rest_offs, unirig_euler) keyed by bare bone_N names.
    Rest offsets for the 6 unmapped UniRig joints are DERIVED from the
    nearest measured CMU segment length (never copied rotation from
    another finger):
      * bone_12 / bone_22 (index seg 3): same unit direction as the
        parent index segment, length = measured CMU index segment
        (FingerBase -> HandIndex1) of that hand;
      * bone_14/15, bone_24/25 (thumb seg 2/3): direction of the CMU
        thumb segment, length = measured thumb segment
        (FingerBase -> LThumb/RThumb) of that hand.
    """
    import numpy as np

    def seg_len(parent, joint, default):
        v = rest_offs.get((parent, joint))
        if v is None:
            return default
        n = float(np.linalg.norm(v))
        return n if n > 1e-6 else default

    def unit(parent, joint, default):
        v = rest_offs.get((parent, joint))
        if v is None:
            return np.array(default, dtype=float)
        n = float(np.linalg.norm(v))
        return (v / n) if n > 1e-6 else np.array(default, dtype=float)

    def swap(bone):
        m = bone.startswith("bone_")
        if not m:
            return bone
        n = int(bone[5:])
        if 6 <= n <= 15:
            return f"bone_{n + 10}"
        if 16 <= n <= 25:
            return f"bone_{n - 10}"
        return bone

    mapping = {c: (swap(b) if swap_sides else b)
               for c, b in CMU_TO_UNIRIG34.items()}
    n_frames = None
    for v in local_euler_xyz.values():
        n_frames = v.shape[0]
        break
    zeros = np.zeros((n_frames, 3)) if n_frames else np.zeros((0, 3))

    uni_rest = {}
    uni_euler = {}
    for cmu_joint, bone in mapping.items():
        uni_euler[bone] = local_euler_xyz[cmu_joint]
    # Rest offsets of mapped joints: same vector, re-keyed by UniRig parent.
    # CMU parent -> UniRig parent via the same map (Hips stays bone_0;
    # LHipJoint/RHipJoint are dropped, so the thigh's UniRig parent is
    # bone_0; Neck1 is dropped, so Head's UniRig parent is bone_4).
    # Special case — the thumb: CMU LThumb hangs off LeftFingerBase, but
    # UniRig bone_13 hangs off bone_9 (hand), so its offset is the
    # hand->fingerbase vector PLUS the fingerbase->thumb vector.
    for (parent, joint), off in rest_offs.items():
        if joint not in mapping:
            continue
        bone = mapping[joint]
        if joint in ("LThumb", "RThumb"):
            hand = "LeftHand" if joint == "LThumb" else "RightHand"
            fb = "LeftFingerBase" if joint == "LThumb" else "RightFingerBase"
            base = rest_offs.get((hand, fb))
            uni_rest[(mapping[hand], bone)] = (base + off) if base is not None else off
        elif parent is None:
            uni_rest[(None, bone)] = off
        elif parent in mapping:
            uni_rest[(mapping[parent], bone)] = off
        elif parent in ("LHipJoint", "RHipJoint"):
            # Thigh: CMU offset was from the dropped intermediate joint —
            # use the direct bone_0->thigh vector instead.
            uni_rest[("bone_0", bone)] = off
        elif parent == "Neck1":
            uni_rest[(mapping["Neck"], bone)] = off
        else:
            uni_rest[(parent, bone)] = off
    # bone_0 itself has no rest offset entry (writer uses root_pos[0]).
    for bone in UNIRIG34_JOINT_ORDER:
        if bone not in uni_euler:
            uni_euler[bone] = zeros
    for side, pfx in (("Left", "Left"), ("Right", "Right")):
        fb = f"{pfx}FingerBase"
        idx_len = seg_len(fb, f"{pfx}HandIndex1", 0.05)
        idx_dir = unit(fb, f"{pfx}HandIndex1", [1 if side == "Left" else -1, 0, 0])
        thumb_len = seg_len(fb, "LThumb" if side == "Left" else "RThumb", 0.05)
        thumb_dir = unit(fb, "LThumb" if side == "Left" else "RThumb",
                         [-0.55 if side == "Left" else 0.55, 0, 0.83])
        idx1 = mapping[f"{pfx}HandIndex1"]
        thumb1 = mapping["LThumb" if side == "Left" else "RThumb"]
        idx_n = int(idx1[5:])
        thumb_n = int(thumb1[5:])
        # Index seg 3 continues the index chain.
        uni_rest[(idx1, f"bone_{idx_n + 1}")] = idx_dir * idx_len
        # Thumb seg 2/3 continue the thumb chain.
        uni_rest[(thumb1, f"bone_{thumb_n + 1}")] = thumb_dir * thumb_len
        uni_rest[(f"bone_{thumb_n + 1}", f"bone_{thumb_n + 2}")] = thumb_dir * thumb_len
    return uni_rest, uni_euler


def _fmt_floats(vals):
    return ",".join(f"{v:.6f}" for v in vals)


def _fmt_ints(vals):
    return ",".join(str(int(v)) for v in vals)


def _write_fbx_ascii(path, rest_offs, local_euler_xyz, root_pos, n_frames, fps, name="MonkForm",
                      skeleton="cmu31"):
    """Write a skeleton-only FBX 7.5 (ASCII) animation clip.

    (Legacy path — kept so old tooling/tests can still read the text form.
    write_fbx() now defaults to the BINARY 7.4 writer below: Blender 5.1.2
    refuses ASCII FBX entirely, so ASCII must never be the default export.)

    skeleton="cmu31" (default): the 31 CMU joints, bare names — the call
    solve_clip.py has always used. skeleton="mixamo65": the 65 Mixamo
    joints, names prefixed "mixamorig:"; rest_offs / local_euler_xyz must
    already be keyed by bare Mixamo joint names (see cmu_to_mixamo65()).
    skeleton="unirig34": the 34 UniRig bones (bone_0..bone_33, bare names);
    rest_offs / local_euler_xyz must already be keyed by bone_N names
    (see cmu_to_unirig34()). Root T curves go on bone_0.
    """
    import numpy as np
    if skeleton == "mixamo65":
        JOINTS = MIXAMO65_JOINT_ORDER
        PARENTS = MIXAMO65_PARENT
        name_prefix = "mixamorig:"
        skeleton_label = "Mixamo 65-joint skeleton"
        ROOT = "Hips"
    elif skeleton == "unirig34":
        JOINTS = UNIRIG34_JOINT_ORDER
        PARENTS = UNIRIG34_PARENT
        name_prefix = ""
        skeleton_label = "UniRig 34-bone skeleton"
        ROOT = "bone_0"
    elif skeleton == "cmu31":
        JOINTS = JOINT_ORDER
        PARENTS = PARENT
        name_prefix = ""
        skeleton_label = "CMU 31-joint skeleton"
        ROOT = "Hips"
    else:
        raise ValueError(f'write_fbx: skeleton lạ "{skeleton}" (chỉ cmu31 / mixamo65 / unirig34)')
    now = datetime.datetime.now()
    end_time = (n_frames - 1) * KTIME_PER_SEC // fps
    key_times = [i * KTIME_PER_SEC // fps for i in range(n_frames)]

    # deterministic unique ids
    ids = {}
    nxt = [1000000]
    def new_id():
        nxt[0] += 1
        return nxt[0]
    scene_id = new_id()
    model_id = {j: new_id() for j in JOINTS}
    stack_id = new_id()
    layer_id = new_id()
    node_id = {}   # (joint, 'T'|'R') -> id
    curve_id = {}  # (joint, 'T'|'R', axis 0/1/2) -> id
    for j in JOINTS:
        node_id[(j, "R")] = new_id()
        for a in range(3):
            curve_id[(j, "R", a)] = new_id()
    node_id[(ROOT, "T")] = new_id()
    for a in range(3):
        curve_id[(ROOT, "T", a)] = new_id()

    def ts():
        return (f"\t\tVersion: 1000\n\t\tYear: {now.year}\n\t\tMonth: {now.month}\n"
                f"\t\tDay: {now.day}\n\t\tHour: {now.hour}\n\t\tMinute: {now.minute}\n"
                f"\t\tSecond: {now.second}\n\t\tMillisecond: 0")

    out = []
    a = out.append
    a("; FBX 7.5.0 project file")
    a(f"; Created by {name} mocap exporter (Python, MediaPipe Pose) — {skeleton_label}")
    a("; ----------------------------------------------------")
    a("")
    a("FBXHeaderExtension:  {")
    a("\tFBXHeaderVersion: 1003")
    a("\tFBXVersion: 7500")
    a("\tEncryptionType: 0")
    a("\tCreationTimeStamp:  {")
    a(ts())
    a("\t}")
    a(f'\tCreator: "{name} mocap exporter (Python, MediaPipe Pose)"')
    a("\tSceneInfo: \"SceneInfo::GlobalInfo\", \"UserData\" {")
    a('\t\tType: "UserData"')
    a("\t\tVersion: 100")
    a("\t\tMetaData:  {")
    a("\t\t\tVersion: 100")
    a(f'\t\t\tTitle: "{name}"')
    a('\t\t\tSubject: ""')
    a('\t\t\tAuthor: ""')
    a('\t\t\tKeywords: ""')
    a('\t\t\tRevision: ""')
    a(f'\t\t\tComment: "Shaolin bare-hand form, {n_frames} frames @ {int(fps)} fps, {skeleton_label}"')
    a("\t\t}")
    a("\t\tProperties70:  {")
    a("\t\t}")
    a("\t}")
    a("}")
    a("FileId:  {")
    a("\tFBXHeaderVersion: 1003")
    a("\tFBXVersion: 7500")
    a("\tEncryptionType: 0")
    a("\tCreationTimeStamp:  {")
    a(ts())
    a("\t}")
    a(f'\tCreator: "{name} mocap exporter (Python, MediaPipe Pose)"')
    a("}")
    a(f'CreationTime: "{now:%Y-%m-%d %H:%M:%S}:000"')
    a(f'Creator: "{name} mocap exporter (Python, MediaPipe Pose)"')
    a("Documents:  {")
    a("\tCount: 1")
    a('\tDocument: 1234567890, "Scene", "Scene" {')
    a("\t\tProperties70:  {")
    a('\t\t\tP: "SourceObject", "object", "", ""')
    a(f'\t\t\tP: "ActiveAnimStackName", "KString", "", "", "{name}"')
    a("\t\t}")
    a("\t\tRootNode: 0")
    a("\t}")
    a("}")
    a("References:  {")
    a("}")
    n_models = 1 + len(JOINTS)   # Scene + 31 joints
    n_curve_nodes = len(JOINTS) + 1  # R per joint + T for the root
    n_curves = len(JOINTS) * 3 + 3   # R x/y/z per joint + T x/y/z for the root
    a("Definitions:  {")
    a("\tVersion: 100")
    a("\tCount: 5")
    a('\tObjectType: "GlobalSettings" {')
    a("\t\tCount: 1")
    a("\t}")
    a('\tObjectType: "Model" {')
    a(f"\t\tCount: {n_models}")
    a('\t\tPropertyTemplate: "FbxNode" {')
    a("\t\t\tProperties70:  {")
    a('\t\t\t\tP: "QuaternionInterpolate", "enum", "", "", 0')
    a('\t\t\t\tP: "RotationOffset", "Vector3D", "Vector", "", 0,0,0')
    a('\t\t\t\tP: "RotationPivot", "Vector3D", "Vector", "", 0,0,0')
    a('\t\t\t\tP: "ScalingOffset", "Vector3D", "Vector", "", 0,0,0')
    a('\t\t\t\tP: "ScalingPivot", "Vector3D", "Vector", "", 0,0,0')
    a('\t\t\t\tP: "TranslationActive", "bool", "", "", 0')
    a('\t\t\t\tP: "RotationActive", "bool", "", "", 0')
    a('\t\t\t\tP: "ScalingActive", "bool", "", "", 0')
    a('\t\t\t\tP: "InheritType", "enum", "", "", 1')
    a('\t\t\t\tP: "ScalingMax", "Vector3D", "Vector", "", 0,0,0')
    a('\t\t\t\tP: "DefaultAttributeIndex", "int", "Integer", "", 0')
    a('\t\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A", 0,0,0')
    a('\t\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A", 0,0,0')
    a('\t\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A", 1,1,1')
    a('\t\t\t\tP: "RotationOrder", "enum", "", "", 0')
    a("\t\t\t}")
    a("\t\t}")
    a("\t}")
    a('\tObjectType: "AnimationStack" {')
    a("\t\tCount: 1")
    a('\t\tPropertyTemplate: "FbxAnimStack" {')
    a("\t\t\tProperties70:  {")
    a('\t\t\t\tP: "Description", "KString", "", "", ""')
    a('\t\t\t\tP: "LocalStart", "KTime", "Time", "", 0')
    a('\t\t\t\tP: "LocalStop", "KTime", "Time", "", 0')
    a('\t\t\t\tP: "ReferenceStart", "KTime", "Time", "", 0')
    a('\t\t\t\tP: "ReferenceStop", "KTime", "Time", "", 0')
    a("\t\t\t}")
    a("\t\t}")
    a("\t}")
    a('\tObjectType: "AnimationLayer" {')
    a("\t\tCount: 1")
    a('\t\tPropertyTemplate: "FbxAnimLayer" {')
    a("\t\t\tProperties70:  {")
    a('\t\t\t\tP: "Weight", "double", "Number", "", 100')
    a('\t\t\t\tP: "Mute", "bool", "", "", 0')
    a('\t\t\t\tP: "Solo", "bool", "", "", 0')
    a('\t\t\t\tP: "Lock", "bool", "", "", 0')
    a('\t\t\t\tP: "Color", "ColorRGB", "Color", "", 0.8,0.8,0.8')
    a("\t\t\t}")
    a("\t\t}")
    a("\t}")
    a('\tObjectType: "AnimationCurveNode" {')
    a(f"\t\tCount: {n_curve_nodes}")
    a('\t\tPropertyTemplate: "FbxAnimCurveNode" {')
    a("\t\t\tProperties70:  {")
    a('\t\t\t\tP: "d|X", "bool", "", "", 0')
    a('\t\t\t\tP: "d|Y", "bool", "", "", 0')
    a('\t\t\t\tP: "d|Z", "bool", "", "", 0')
    a("\t\t\t}")
    a("\t\t}")
    a("\t}")
    a('\tObjectType: "AnimationCurve" {')
    a(f"\t\tCount: {n_curves}")
    a("\t}")
    a("}")

    a("Objects:  {")
    a("\tGlobalSettings:  {")
    a("\t\tVersion: 1000")
    a("\t\tProperties70:  {")
    a('\t\t\tP: "UpAxis", "int", "Integer", "", 1')
    a('\t\t\tP: "UpAxisSign", "int", "Integer", "", 1')
    a('\t\t\tP: "FrontAxis", "int", "Integer", "", 2')
    a('\t\t\tP: "FrontAxisSign", "int", "Integer", "", 1')
    a('\t\t\tP: "CoordAxis", "int", "Integer", "", 0')
    a('\t\t\tP: "CoordAxisSign", "int", "Integer", "", 1')
    a('\t\t\tP: "OriginalUpAxis", "int", "Integer", "", 1')
    a('\t\t\tP: "OriginalUpAxisSign", "int", "Integer", "", 1')
    a('\t\t\tP: "UnitScaleFactor", "double", "Number", "", 1')
    a('\t\t\tP: "OriginalUnitScaleFactor", "double", "Number", "", 1')
    a('\t\t\tP: "AmbientColor", "ColorRGB", "Color", "", 0,0,0')
    a('\t\t\tP: "DefaultCamera", "KString", "", "", "Producer Perspective"')
    a('\t\t\tP: "TimeMode", "enum", "", "", 11')
    a('\t\t\tP: "TimeProtocol", "enum", "", "", 2')
    a('\t\t\tP: "SnapOnFrameMode", "enum", "", "", 0')
    a('\t\t\tP: "TimeSpanStart", "KTime", "Time", "", 0')
    a(f'\t\t\tP: "TimeSpanStop", "KTime", "Time", "", {end_time}')
    a(f'\t\t\tP: "CustomFrameRate", "double", "Number", "", {int(fps)}')
    a("\t\t}")
    a("\t}")
    # Scene root
    a(f'\tModel: {scene_id}, "Model::Scene", "Null" {{')
    a("\t\tVersion: 232")
    a("\t\tProperties70:  {")
    a('\t\t\tP: "InheritType", "enum", "", "", 1')
    a('\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A", 0,0,0')
    a('\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A", 0,0,0')
    a('\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A", 1,1,1')
    a("\t\t}")
    a('\t\tShading: T')
    a('\t\tCulling: "CullingOff"')
    a("\t}")
    # Joint models
    for j in JOINTS:
        parent = PARENTS[j]
        off = rest_offs[(parent, j)] if parent else np.zeros(3)
        if j == ROOT:
            off = root_pos[0] * 100.0  # cm, frame-0 root position
        else:
            off = off * 100.0  # metres -> cm
        a(f'\tModel: {model_id[j]}, "Model::{name_prefix}{j}", "LimbNode" {{')
        a("\t\tVersion: 232")
        a("\t\tProperties70:  {")
        a('\t\t\tP: "InheritType", "enum", "", "", 1')
        a(f'\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A", {off[0]:.4f},{off[1]:.4f},{off[2]:.4f}')
        a('\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A", 0,0,0')
        a('\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A", 1,1,1')
        a('\t\t\tP: "RotationOrder", "enum", "", "", 0')
        a("\t\t}")
        a('\t\tShading: T')
        a('\t\tCulling: "CullingOff"')
        a("\t}")
    # AnimationStack / Layer
    a(f'\tAnimationStack: {stack_id}, "AnimStack::{name}", "" {{')
    a("\t\tProperties70:  {")
    a('\t\t\tP: "Description", "KString", "", "", ""')
    a('\t\t\tP: "LocalStart", "KTime", "Time", "", 0')
    a(f'\t\t\tP: "LocalStop", "KTime", "Time", "", {end_time}')
    a('\t\t\tP: "ReferenceStart", "KTime", "Time", "", 0')
    a(f'\t\t\tP: "ReferenceStop", "KTime", "Time", "", {end_time}')
    a("\t\t}")
    a("\t}")
    a(f'\tAnimationLayer: {layer_id}, "AnimLayer::BaseLayer", "" {{')
    a("\t\tProperties70:  {")
    a('\t\t\tP: "Weight", "double", "Number", "", 100')
    a('\t\t\tP: "Mute", "bool", "", "", 0')
    a('\t\t\tP: "Solo", "bool", "", "", 0')
    a('\t\t\tP: "Lock", "bool", "", "", 0')
    a('\t\t\tP: "Color", "ColorRGB", "Color", "", 0.8,0.8,0.8')
    a("\t\t}")
    a("\t}")
    # Curve nodes + curves
    for j in JOINTS:
        for kind in (("T",) if j == ROOT else ()) + ("R",):
            nid = node_id[(j, kind)]
            a(f'\tAnimationCurveNode: {nid}, "AnimCurveNode::{kind}", "" {{')
            a("\t\tProperties70:  {")
            a('\t\t\tP: "d|X", "bool", "", "", 1')
            a('\t\t\tP: "d|Y", "bool", "", "", 1')
            a('\t\t\tP: "d|Z", "bool", "", "", 1')
            a("\t\t}")
            a("\t}")
            for ax in range(3):
                cid = curve_id[(j, kind, ax)]
                if kind == "T":
                    vals = root_pos[:, ax] * 100.0  # cm
                else:
                    vals = local_euler_xyz[j][:, ax]  # degrees
                a(f'\tAnimationCurve: {cid}, "AnimCurve::", "" {{')
                a("\t\tDefault: 0")
                a("\t\tKeyVer: 4008")
                a(f"\t\tKeyTime: {_fmt_ints(key_times)}")
                a(f"\t\tKeyValueFloat: {_fmt_floats(vals)}")
                a(f"\t\tKeyAttrFlags: {_fmt_ints([0] * n_frames)}")
                a(f"\t\tKeyAttrDataFloat: {_fmt_floats([0.0] * (4 * n_frames))}")
                a(f"\t\tKeyAttrRefCount: {n_frames}")
                a("\t}")
    a("}")
    # Connections
    a("Connections:  {")
    a(f'\t;Model::{name_prefix}{ROOT}, Model::Scene')
    a(f'\tC: "OO", {model_id[ROOT]}, {scene_id}')
    for j in JOINTS:
        parent = PARENTS[j]
        if parent:
            a(f'\t;Model::{name_prefix}{j}, Model::{name_prefix}{parent}')
            a(f'\tC: "OO", {model_id[j]}, {model_id[parent]}')
    for j in JOINTS:
        for kind in (("T",) if j == ROOT else ()) + ("R",):
            nid = node_id[(j, kind)]
            prop = "Lcl Translation" if kind == "T" else "Lcl Rotation"
            a(f'\t;AnimCurveNode::{kind}, Model::{name_prefix}{j}')
            a(f'\tC: "OP", {nid}, {model_id[j]}, "{prop}"')
            for ax, ch in enumerate("XYZ"):
                cid = curve_id[(j, kind, ax)]
                a(f'\t;AnimCurve::, AnimCurveNode::{kind}')
                a(f'\tC: "OP", {cid}, {nid}, "d|{ch}"')
            a(f'\t;AnimCurveNode::{kind}, AnimLayer::BaseLayer')
            a(f'\tC: "OO", {nid}, {layer_id}')
    a(f'\t;AnimLayer::BaseLayer, AnimStack::{name}')
    a(f'\tC: "OO", {layer_id}, {stack_id}')
    a("}")
    a("Takes:  {")
    a(f'\tCurrent: "{name}"')
    a("}")
    a("")
    with open(path, "w") as fh:
        fh.write("\n".join(out))
    return {
        "models": n_models, "curve_nodes": n_curve_nodes, "curves": n_curves,
        "keys_per_curve": n_frames, "end_time_ktime": end_time,
    }


# ======================================================================
# FBX BINARY 7.4 writer (TEAM 1 fix2 — Lỗi 1: Blender từ chối ASCII)
#
# File FBX ASCII 7.5 cũ bị Blender 5.1.2 headless từ chối nhập
# ("ASCII FBX files are not supported") và nhóm F RigClaude FAIL F.magic
# (đòi magic binary "Kaydara FBX Binary"). Writer này ghi FBX BINARY
# 7.4 thật (header "Kaydara FBX Binary", node records với end-offset +
# property types), port từ js/export-fbx.js của chính repo — writer đó
# đã được kiểm chứng nhập được Blender 5.1.2 (đối chiếu file ref.fbx do
# Blender xuất). Chỉ khác: skeleton-only (không mesh/material/skin),
# đơn vị cm + UnitScaleFactor 1.0 như writer ASCII cũ (GIỮ NGUYÊN ngữ
# nghĩa số: Lcl Translation cm, T curves cm, R curves độ Euler XYZ),
# nên giá trị animation đọc lại phải giống hệt bản ASCII.
#
# Cấu trúc (theo export-fbx.js, đã kiểm chứng):
#   - Header: magic 23 byte 'Kaydara FBX Binary  \0\x1a\0' + uint32 7400.
#   - Node record (version < 7500): uint32 endOffset, uint32 numProperties,
#     uint32 propertyListLen, uint8 nameLen, name, properties, children,
#     rồi 13-byte null record sau children (và sau danh sách top-level).
#     endOffset tuyệt đối, tính từ đầu file.
#   - Property types: Y int16, C bool, I int32, F float32, D float64,
#     L int64, S string, R raw; mảng f/d/l/i/b (count, encoding 0, byteLen,
#     data — luôn không nén, không cần zlib trong Pyodide).
#   - Tên object dạng long name 'Tên\x00\x01Lớp' (vd 'mixamorig:Hips\x00\x01Model').
#   - KeyAttrFlags 24836 (0x6104: linear + auto tangent) như Blender ghi;
#     KeyAttrRefCount là mảng int32 toàn 1 (không phải 1 số như ASCII).
#   - Footer đúng layout Blender: 13-byte null, FOOT_ID 16 byte,
#     4 byte 0, đệm 0 tới bội 16, uint32 version, 120 byte 0, FOOT_MAGIC.
#   - NodeAttribute 'Skeleton' + BindPose (ma trận world chỉ tịnh tiến,
#     suy từ rest offsets) để Blender hiện xương đúng và Mixamo/Unity
#     nhận bind pose; không có mesh nên KHÔNG có Geometry/Material/Skin.
#   - Hips nối OO tới root 0 (không có Model Scene Null như bản ASCII).
#
# Giới hạn (chỉ ghi cái đã kiểm được): skeleton + 1 clip animation, không
# mesh/texture/morph/scale animation. Mixamo/Unity: CHƯA kiểm nhận file
# này (chỉ kiểm Blender 5.1.2 nhập + parser binary + file-validator) —
# xem REPORT.md; đừng ghi "Mixamo nhận" khi chưa kiểm.
# ======================================================================
import struct

FBX_BINARY_VERSION = 7400
_FBX_HEAD_MAGIC = bytes([
    0x4b, 0x61, 0x79, 0x64, 0x61, 0x72, 0x61, 0x20, 0x46, 0x42, 0x58, 0x20,
    0x42, 0x69, 0x6e, 0x61, 0x72, 0x79, 0x20, 0x20, 0x00, 0x1a, 0x00,
])  # 'Kaydara FBX Binary  \0\x1a\0' (23 bytes)
_FBX_FOOT_ID = bytes([
    0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66,
    0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e,
])
_FBX_FOOT_MAGIC = bytes([
    0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e,
    0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b,
])
_FBX_LINEAR_KEY_FLAGS = 24836  # 0x6104, như Blender ghi cho key tuyến tính
_FBX_ANIM_CURVE_KEY_VER = 4008


class _BinWriter:
    """Byte buffer little-endian (port BinWriter trong js/export-fbx.js)."""

    def __init__(self):
        self.chunks = []
        self.len = 0

    def raw(self, b):
        b = bytes(b)
        self.chunks.append(b)
        self.len += len(b)
        return self

    def u8(self, v):
        return self.raw(struct.pack("<B", v & 0xFF))

    def i16(self, v):
        return self.raw(struct.pack("<h", v))

    def i32(self, v):
        return self.raw(struct.pack("<i", v))

    def u32(self, v):
        return self.raw(struct.pack("<I", v & 0xFFFFFFFF))

    def f32(self, v):
        return self.raw(struct.pack("<f", float(v)))

    def f64(self, v):
        return self.raw(struct.pack("<d", float(v)))

    def i64(self, v):
        return self.raw(struct.pack("<q", int(v)))

    def bytes(self):
        return b"".join(self.chunks)


def _utf8(s):
    return str(s).encode("utf-8")


# Một property: (type_code, value). Mảng: list/tuple số (kiểu 'l' nhận int).
def _prop_size(p):
    t, v = p
    if t == "Y":
        return 1 + 2
    if t == "C":
        return 1 + 1
    if t in ("I", "F"):
        return 1 + 4
    if t in ("D", "L"):
        return 1 + 8
    if t == "S":
        return 1 + 4 + len(_utf8(v))
    if t == "R":
        return 1 + 4 + len(v)
    if t in ("f", "d", "l", "i", "b"):
        return 1 + 12 + len(v) * {"f": 4, "d": 8, "l": 8, "i": 4, "b": 1}[t]
    raise ValueError(f"fbx binary: kiểu property lạ {t!r}")


def _write_prop(w, p):
    t, v = p
    w.u8(ord(t))
    if t == "Y":
        w.i16(v)
    elif t == "C":
        w.u8(1 if v else 0)
    elif t == "I":
        w.i32(v)
    elif t == "F":
        w.f32(v)
    elif t == "D":
        w.f64(v)
    elif t == "L":
        w.i64(v)
    elif t == "S":
        b = _utf8(v)
        w.u32(len(b)).raw(b)
    elif t == "R":
        w.u32(len(v)).raw(v)
    elif t in ("f", "d", "l", "i", "b"):
        fmt = {"f": "<f", "d": "<d", "l": "<q", "i": "<i", "b": "<B"}[t]
        w.u32(len(v)).u32(0)
        w.u32(len(v) * {"f": 4, "d": 8, "l": 8, "i": 4, "b": 1}[t])
        if t == "b":
            w.raw(bytes(1 if x else 0 for x in v))
        else:
            w.raw(b"".join(struct.pack(fmt, x) for x in v))
    else:
        raise ValueError(f"fbx binary: kiểu property lạ {t!r}")


# Node cây: (name, [props], [children]).
def _node(name, props=(), children=()):
    return (name, list(props), list(children))


def _I(v):
    return ("I", int(v))


def _D(v):
    return ("D", float(v))


def _L(v):
    return ("L", int(v))


def _S(v):
    return ("S", str(v))


def _C(v):
    return ("C", bool(v))


def _arrD(v):
    return ("d", [float(x) for x in v])


def _arrF(v):
    return ("f", [float(x) for x in v])


def _arrI(v):
    return ("i", [int(x) for x in v])


def _arrL(v):
    return ("l", [int(x) for x in v])


def _P(name, type_label, type_flags, anim_flags, values):
    return _node("P", [_S(name), _S(type_label), _S(type_flags), _S(anim_flags)] + list(values))


def _p_int(n, v):
    return _P(n, "int", "Integer", "", [_I(v)])


def _p_double(n, v):
    return _P(n, "double", "Number", "", [_D(v)])


def _p_number(n, v, anim=""):
    return _P(n, "Number", "", anim, [_D(v)])


def _p_enum(n, v):
    return _P(n, "enum", "", "", [_I(v)])


def _p_string(n, v):
    return _P(n, "KString", "", "", [_S(v)])


def _p_ktime(n, v):
    return _P(n, "KTime", "Time", "", [_L(v)])


def _p_color(n, v):
    return _P(n, "ColorRGB", "Color", "", [_D(v[0]), _D(v[1]), _D(v[2])])


def _p_lcl(kind, v, anim="A"):
    return _P(kind, kind, "", anim, [_D(v[0]), _D(v[1]), _D(v[2])])


def _properties70(entries):
    return _node("Properties70", [], list(entries))


def _long_name(name, cls):
    """'Tên\x00\x01Lớp' — dạng tên dài FBX (xem js/export-fbx.js)."""
    s = str(name if name is not None else "").replace("\x00", "").strip() or cls
    return f"{s}\x00\x01{cls}"


def _node_byte_size(n):
    name, props, children = n
    size = 13 + len(_utf8(name))
    for p in props:
        size += _prop_size(p)
    for c in children:
        size += _node_byte_size(c)
    if children:
        size += 13  # null record sau children
    return size


def _write_node(w, n, offset):
    name, props, children = n
    size = _node_byte_size(n)
    end_offset = offset + size
    prop_len = sum(_prop_size(p) for p in props)
    w.u32(end_offset).u32(len(props)).u32(prop_len)
    name_b = _utf8(name)
    w.u8(len(name_b)).raw(name_b)
    for p in props:
        _write_prop(w, p)
    child_off = offset + 13 + len(name_b) + prop_len
    for c in children:
        _write_node(w, c, child_off)
        child_off += _node_byte_size(c)
    if children:
        w.raw(b"\x00" * 13)  # null record
    return end_offset


def parse_fbx_binary(path_or_bytes):
    """Parser tối thiểu cho FBX binary 7.x (chỉ để kiểm tra lại file đã ghi).

    Trả (version, [node]) với node = (tên, props, [con]); props mảng ->
    ('arr', kiểu, số phần tử). Ném ValueError nếu không phải FBX binary.
    Cùng format với _fbx_parse trong RigClaude (validate-fbx).
    """
    buf = path_or_bytes if isinstance(path_or_bytes, (bytes, bytearray)) \
        else open(path_or_bytes, "rb").read()
    buf = bytes(buf)
    if len(buf) < 27 or buf[:18] != b"Kaydara FBX Binary":
        raise ValueError("không có magic Kaydara FBX Binary")
    ver = struct.unpack("<I", buf[23:27])[0]

    def parse_node(off):
        end, nprop, plen = struct.unpack("<III", buf[off:off + 12])
        nl = buf[off + 12]
        name = buf[off + 13:off + 13 + nl].decode("ascii", "replace")
        p = off + 13 + nl
        props = []
        pend = p + plen
        while p < pend:
            t = chr(buf[p])
            p += 1
            if t == "Y":
                props.append(struct.unpack("<h", buf[p:p + 2])[0]); p += 2
            elif t == "C":
                props.append(bool(buf[p])); p += 1
            elif t == "I":
                props.append(struct.unpack("<i", buf[p:p + 4])[0]); p += 4
            elif t == "F":
                props.append(struct.unpack("<f", buf[p:p + 4])[0]); p += 4
            elif t == "D":
                props.append(struct.unpack("<d", buf[p:p + 8])[0]); p += 8
            elif t == "L":
                props.append(struct.unpack("<q", buf[p:p + 8])[0]); p += 8
            elif t in "SR":
                ln = struct.unpack("<I", buf[p:p + 4])[0]; p += 4
                v = buf[p:p + ln]; p += ln
                props.append(v.decode("utf-8", "replace") if t == "S" else v)
            elif t in "fdlbi":
                alen, enc, clen = struct.unpack("<III", buf[p:p + 12]); p += 12
                data = buf[p:p + clen]; p += clen
                if enc == 1:
                    # Lazy import: chi can khi gap mang nen (writer cua ta
                    # luon ghi encoding 0; Pyodide co san zlib nhung de
                    # chac chan khong phu thuoc o muc import module).
                    import zlib
                    data = zlib.decompress(data)
                props.append(("arr", t, alen, data))
            else:
                raise ValueError(f"kiểu property FBX lạ {t!r} tại offset {p}")
        children = []
        while p < end:
            if buf[p:p + 13] == b"\x00" * 13:
                p += 13
                break
            ch, p = parse_node(p)
            children.append(ch)
        return (name, props, children), p

    off = 27
    tops = []
    while off < len(buf):
        if buf[off:off + 13] == b"\x00" * 13:
            break
        node, off = parse_node(off)
        tops.append(node)
    return ver, tops


def _write_fbx_binary(path, rest_offs, local_euler_xyz, root_pos, n_frames, fps,
                      name="MonkForm", skeleton="cmu31"):
    """Write a skeleton-only FBX 7.4 (BINARY) animation clip.

    Cùng dữ liệu/đơn vị với _write_fbx_ascii (cm, Euler XYZ độ) — chỉ đổi
    container sang binary để Blender nhập được.
    """
    import numpy as np
    if skeleton == "mixamo65":
        JOINTS = MIXAMO65_JOINT_ORDER
        PARENTS = MIXAMO65_PARENT
        name_prefix = "mixamorig:"
        ROOT = "Hips"
    elif skeleton == "unirig34":
        JOINTS = UNIRIG34_JOINT_ORDER
        PARENTS = UNIRIG34_PARENT
        name_prefix = ""
        ROOT = "bone_0"
    elif skeleton == "cmu31":
        JOINTS = JOINT_ORDER
        PARENTS = PARENT
        name_prefix = ""
        ROOT = "Hips"
    else:
        raise ValueError(f'write_fbx: skeleton lạ "{skeleton}" (chỉ cmu31 / mixamo65 / unirig34)')
    now = datetime.datetime.now()
    end_time = (n_frames - 1) * KTIME_PER_SEC // fps
    key_times = [i * KTIME_PER_SEC // fps for i in range(n_frames)]

    nxt = [1000000]

    def new_id():
        nxt[0] += 1
        return nxt[0]

    doc_id = new_id()
    model_id = {j: new_id() for j in JOINTS}
    attr_id = {j: new_id() for j in JOINTS}
    pose_id = new_id()
    stack_id = new_id()
    layer_id = new_id()
    node_id = {}
    curve_id = {}
    for j in JOINTS:
        node_id[(j, "R")] = new_id()
        for a in range(3):
            curve_id[(j, "R", a)] = new_id()
    node_id[(ROOT, "T")] = new_id()
    for a in range(3):
        curve_id[(ROOT, "T", a)] = new_id()

    def rest_cm(j):
        """Lcl Translation (cm) của khớp — giống hệt bản ASCII."""
        parent = PARENTS[j]
        if j == ROOT:
            return np.asarray(root_pos[0], dtype=float) * 100.0
        return np.asarray(rest_offs[(parent, j)], dtype=float) * 100.0

    def bone_size(j):
        # Độ dài hiển thị xương: tới khớp con đầu tiên, else 0.1 (như export-fbx.js).
        for c in JOINTS:
            if PARENTS.get(c) == j:
                v = rest_offs.get((j, c))
                if v is not None:
                    n = float(np.linalg.norm(v))
                    if n > 0:
                        return n
        return 0.1

    def world_matrix_cm(j):
        """Ma trận world T-pose (chỉ tịnh tiến, cột-major 16 số, đơn vị cm).

        Cộng dồn rest offsets từ Hips xuống; Hips world = root_pos[0].
        Dùng cho BindPose (export-fbx.js ghi matrixWorld thật; ở đây rest
        rotation = 0 nên tịnh tiến là đủ và khớp đúng Lcl Translation).
        """
        chain = []
        cur = j
        while cur is not None:
            chain.append(cur)
            cur = PARENTS[cur]
        chain.reverse()
        pos = np.zeros(3)
        for c in chain:
            pos = pos + rest_cm(c)
        return [1.0, 0.0, 0.0, 0.0,
                0.0, 1.0, 0.0, 0.0,
                0.0, 0.0, 1.0, 0.0,
                float(pos[0]), float(pos[1]), float(pos[2]), 1.0]

    # ---------- Objects ----------
    objects_children = []
    connections = []
    n_attr = n_models = n_curves = n_curve_nodes = 0
    for j in JOINTS:
        off = rest_cm(j)
        n_models += 1
        objects_children.append(_node("Model", [
            _L(model_id[j]), _S(_long_name(name_prefix + j, "Model")), _S("LimbNode"),
        ], [
            _node("Version", [_I(232)]),
            _properties70([
                _p_lcl("Lcl Translation", [float(off[0]), float(off[1]), float(off[2])]),
                _p_lcl("Lcl Rotation", [0.0, 0.0, 0.0]),
                _p_lcl("Lcl Scaling", [1.0, 1.0, 1.0]),
                _p_int("DefaultAttributeIndex", 0),
                _p_enum("InheritType", 1),
            ]),
            _node("MultiLayer", [_I(0)]),
            _node("MultiTake", [_I(0)]),
            _node("Shading", [_C(True)]),
            _node("Culling", [_S("CullingOff")]),
        ]))
        n_attr += 1
        objects_children.append(_node("NodeAttribute", [
            _L(attr_id[j]), _S(_long_name(name_prefix + j, "NodeAttribute")), _S("LimbNode"),
        ], [
            _node("TypeFlags", [_S("Skeleton")]),
            _properties70([_p_double("Size", bone_size(j))]),
        ]))
        parent = PARENTS[j]
        connections.append(_node("C", [_S("OO"), _L(model_id[j]),
                                       _L(model_id[parent] if parent else 0)]))
        connections.append(_node("C", [_S("OO"), _L(attr_id[j]), _L(model_id[j])]))

    # BindPose (rest = T-pose hiện tại).
    pose_children = [
        _node("Type", [_S("BindPose")]),
        _node("Version", [_I(100)]),
        _node("NbPoseNodes", [_I(len(JOINTS))]),
    ]
    for j in JOINTS:
        pose_children.append(_node("PoseNode", [], [
            _node("Node", [_L(model_id[j])]),
            _node("Matrix", [_arrD(world_matrix_cm(j))]),
        ]))
    objects_children.append(_node("Pose", [
        _L(pose_id), _S(_long_name(name, "Pose")), _S("BindPose"),
    ], pose_children))

    # AnimationStack / Layer.
    objects_children.append(_node("AnimationStack", [
        _L(stack_id), _S(_long_name(name, "AnimStack")), _S(""),
    ], [
        _properties70([
            _p_ktime("LocalStart", 0),
            _p_ktime("LocalStop", end_time),
            _p_ktime("ReferenceStart", 0),
            _p_ktime("ReferenceStop", end_time),
        ]),
    ]))
    objects_children.append(_node("AnimationLayer", [
        _L(layer_id), _S(_long_name(name, "AnimLayer")), _S(""),
    ]))
    connections.append(_node("C", [_S("OO"), _L(layer_id), _L(stack_id)]))

    # Curve nodes + curves. Tên node PHẢI đúng 'T'/'R' (như export-fbx.js:
    # three.js FBXLoader tra rawTracks.T/.R/.S theo tên; sai tên là mất node).
    for j in JOINTS:
        for kind in (("T",) if j == ROOT else ()) + ("R",):
            nid = node_id[(j, kind)]
            n_curve_nodes += 1
            default = ([float(root_pos[0][a]) * 100.0 for a in range(3)] if kind == "T"
                       else [0.0, 0.0, 0.0])
            objects_children.append(_node("AnimationCurveNode", [
                _L(nid), _S(_long_name(kind, "AnimCurveNode")), _S(""),
            ], [
                _properties70([
                    _p_number("d|X", default[0], "A"),
                    _p_number("d|Y", default[1], "A"),
                    _p_number("d|Z", default[2], "A"),
                ]),
            ]))
            prop = "Lcl Translation" if kind == "T" else "Lcl Rotation"
            connections.append(_node("C", [_S("OP"), _L(nid), _L(model_id[j]), _S(prop)]))
            for ax, ch in enumerate("XYZ"):
                cid = curve_id[(j, kind, ax)]
                n_curves += 1
                if kind == "T":
                    vals = [float(v) for v in (root_pos[:, ax] * 100.0)]
                else:
                    vals = [float(v) for v in local_euler_xyz[j][:, ax]]
                objects_children.append(_node("AnimationCurve", [
                    _L(cid), _S(_long_name("", "AnimCurve")), _S(""),
                ], [
                    _node("Default", [_D(vals[0] if vals else 0.0)]),
                    _node("KeyVer", [_I(_FBX_ANIM_CURVE_KEY_VER)]),
                    _node("KeyTime", [_arrL(key_times)]),
                    _node("KeyValueFloat", [_arrF(vals)]),
                    _node("KeyAttrFlags", [_arrI([_FBX_LINEAR_KEY_FLAGS] * n_frames)]),
                    _node("KeyAttrDataFloat", [_arrF([0.0] * (4 * n_frames))]),
                    _node("KeyAttrRefCount", [_arrI([1] * n_frames)]),
                ]))
                connections.append(_node("C", [_S("OP"), _L(cid), _L(nid), _S(f"d|{ch}")]))
            connections.append(_node("C", [_S("OO"), _L(nid), _L(layer_id)]))

    # ---------- top-level ----------
    def _timestamp_children():
        return [
            _node("Version", [_I(1000)]),
            _node("Year", [_I(now.year)]),
            _node("Month", [_I(now.month)]),
            _node("Day", [_I(now.day)]),
            _node("Hour", [_I(now.hour)]),
            _node("Minute", [_I(now.minute)]),
            _node("Second", [_I(now.second)]),
            _node("Millisecond", [_I(now.microsecond // 1000)]),
        ]

    gmt_str = (f"{now.month:02d}/{now.day:02d}/{now.year} "
               f"{now.hour:02d}:{now.minute:02d}:{now.second:02d}."
               f"{now.microsecond // 1000:03d}")
    date_str = (f"{now.year}-{now.month:02d}-{now.day:02d} "
                f"{now.hour:02d}:{now.minute:02d}:{now.second:02d}:"
                f"{now.microsecond // 1000:03d}")
    header_ext = _node("FBXHeaderExtension", [], [
        _node("FBXHeaderVersion", [_I(1003)]),
        _node("FBXVersion", [_I(FBX_BINARY_VERSION)]),
        _node("EncryptionType", [_I(0)]),
        _node("CreationTimeStamp", [], _timestamp_children()),
        _node("Creator", [_S("Demo-Game3D FBX Exporter 1.0 (py/fbx_writer.py)")]),
        _node("SceneInfo", [_S("GlobalInfo\x00\x01SceneInfo"), _S("UserData")], [
            _node("Type", [_S("UserData")]),
            _node("Version", [_I(100)]),
            _node("MetaData", [], [
                _node("Version", [_I(100)]),
                _node("Title", [_S("")]),
                _node("Subject", [_S("")]),
                _node("Author", [_S("")]),
                _node("Keywords", [_S("")]),
                _node("Revision", [_S("")]),
                _node("Comment", [_S("")]),
            ]),
            _properties70([
                _p_string("DocumentUrl", ""),
                _P("SrcDocumentUrl", "KString", "Url", "", [_S("")]),
                _P("Original", "Compound", "", "", []),
                _p_string("Original|ApplicationVendor", "Demo-Game3D"),
                _p_string("Original|ApplicationName", "Demo-Game3D FBX Exporter"),
                _p_string("Original|ApplicationVersion", "1.0"),
                _P("Original|DateTime_GMT", "DateTime", "", "", [_S(gmt_str)]),
                _p_string("Original|FileName", ""),
            ]),
        ]),
    ])
    global_settings = _node("GlobalSettings", [], [
        _node("Version", [_I(1000)]),
        _properties70([
            _p_int("UpAxis", 1),
            _p_int("UpAxisSign", 1),
            _p_int("FrontAxis", 2),
            _p_int("FrontAxisSign", 1),
            _p_int("CoordAxis", 0),
            _p_int("CoordAxisSign", 1),
            _p_int("OriginalUpAxis", 1),
            _p_int("OriginalUpAxisSign", 1),
            _p_double("UnitScaleFactor", 1.0),
            _p_double("OriginalUnitScaleFactor", 1.0),
            _p_color("AmbientColor", [0, 0, 0]),
            _p_string("DefaultCamera", "Producer Perspective"),
            _p_enum("TimeMode", 11),
            _p_ktime("TimeSpanStart", 0),
            _p_ktime("TimeSpanStop", end_time),
            _p_double("CustomFrameRate", float(fps)),
        ]),
    ])
    documents = _node("Documents", [], [
        _node("Count", [_I(1)]),
        _node("Document", [_L(doc_id), _S("Scene"), _S("Scene")], [
            _properties70([
                _P("SourceObject", "object", "", "", []),
                _p_string("ActiveAnimStackName", name),
            ]),
            _node("RootNode", [_L(0)]),
        ]),
    ])
    definitions = _node("Definitions", [], [
        _node("Version", [_I(100)]),
        _node("Count", [_I(8)]),
        _node("ObjectType", [_S("GlobalSettings")], [_node("Count", [_I(1)])]),
        _node("ObjectType", [_S("NodeAttribute")], [_node("Count", [_I(n_attr)])]),
        _node("ObjectType", [_S("Model")], [_node("Count", [_I(n_models)])]),
        _node("ObjectType", [_S("Pose")], [_node("Count", [_I(1)])]),
        _node("ObjectType", [_S("AnimationStack")], [_node("Count", [_I(1)])]),
        _node("ObjectType", [_S("AnimationLayer")], [_node("Count", [_I(1)])]),
        _node("ObjectType", [_S("AnimationCurveNode")], [_node("Count", [_I(n_curve_nodes)])]),
        _node("ObjectType", [_S("AnimationCurve")], [_node("Count", [_I(n_curves)])]),
    ])
    takes = _node("Takes", [], [
        _node("Current", [_S(name)]),
        _node("Take", [_S(name)], [
            _node("FileName", [_S(f"{name}.tak")]),
            _node("LocalTime", [_L(0), _L(end_time)]),
            _node("ReferenceTime", [_L(0), _L(end_time)]),
        ]),
    ])
    top_level = [
        header_ext,
        _node("FileId", [("R", b"\x00" * 16)]),
        _node("CreationTime", [_S(date_str)]),
        _node("Creator", [_S("Demo-Game3D FBX Exporter 1.0 (py/fbx_writer.py)")]),
        global_settings,
        documents,
        _node("References", []),
        definitions,
        _node("Objects", [], objects_children),
        _node("Connections", [], connections),
        takes,
    ]

    w = _BinWriter()
    w.raw(_FBX_HEAD_MAGIC)
    w.u32(FBX_BINARY_VERSION)
    offset = 27
    for n in top_level:
        _write_node(w, n, offset)
        offset += _node_byte_size(n)
    w.raw(b"\x00" * 13)  # top-level null record
    # Footer (layout Blender — xem js/export-fbx.js).
    w.raw(_FBX_FOOT_ID)
    w.u32(0)
    pad = ((w.len + 15) & ~15) - w.len
    if pad == 0:
        pad = 16
    w.raw(b"\x00" * pad)
    w.u32(FBX_BINARY_VERSION)
    w.raw(b"\x00" * 120)
    w.raw(_FBX_FOOT_MAGIC)
    data = w.bytes()
    with open(path, "wb") as fh:
        fh.write(data)
    return {
        "format": "binary", "fbx_version": FBX_BINARY_VERSION,
        "models": n_models, "node_attributes": n_attr,
        "curve_nodes": n_curve_nodes, "curves": n_curves,
        "keys_per_curve": n_frames, "end_time_ktime": end_time,
        "bytes": len(data),
    }


def write_fbx(path, rest_offs, local_euler_xyz, root_pos, n_frames, fps, name="MonkForm",
              skeleton="cmu31", format="binary"):
    """Write a skeleton-only FBX animation clip.

    format="binary" (MẶC ĐỊNH — bắt buộc từ fix2): FBX 7.4 binary thật,
    Blender 5.1.2 nhập được. format="ascii": FBX 7.5 ASCII cũ (chỉ để
    tương thích ngược / so sánh; Blender từ chối nhập).
    skeleton="cmu31" (31 khớp, tên trần) hoặc "mixamo65" (65 khớp,
    tên "mixamorig:*"; rest_offs / local_euler_xyz phải key theo tên
    Mixamo trần — xem cmu_to_mixamo65()).
    """
    if format == "ascii":
        return dict(_write_fbx_ascii(path, rest_offs, local_euler_xyz, root_pos,
                                     n_frames, fps, name, skeleton),
                    format="ascii", fbx_version=7500)
    if format == "binary":
        return _write_fbx_binary(path, rest_offs, local_euler_xyz, root_pos,
                                 n_frames, fps, name, skeleton)
    raise ValueError(f'write_fbx: format lạ "{format}" (chỉ binary / ascii)')
