// skeleton-presets.js — skeleton presets for export/retarget (pure).
// Mixamo is the rig this clone already uses (21-bone hand rigs, generated
// rigs). UE5 Manny is the second preset (Unreal Engine 5's default
// character): the same 23 anatomical roles mapped to Manny bone names, so a
// clip can be exported (BVH here) with UE5-style joint names. The preset
// only renames joints on export — it does NOT re-rig the character.

export const PRESETS = {
  mixamo: {
    id: 'mixamo', label: 'Mixamo',
    bones: {
      hips: 'Hips', spine: 'Spine', spine2: 'Spine2', chest: 'Spine1', upperChest: 'Spine2',
      neck: 'Neck', head: 'Head',
      shoulderL: 'LeftShoulder', shoulderR: 'RightShoulder',
      upperArmL: 'LeftArm', upperArmR: 'RightArm',
      foreArmL: 'LeftForeArm', foreArmR: 'RightForeArm',
      handL: 'LeftHand', handR: 'RightHand',
      thighL: 'LeftUpLeg', thighR: 'RightUpLeg',
      calfL: 'LeftLeg', calfR: 'RightLeg',
      footL: 'LeftFoot', footR: 'RightFoot',
      toeL: 'LeftToeBase', toeR: 'RightToeBase',
    },
  },
  manny: {
    id: 'manny', label: 'UE5 Manny',
    bones: {
      hips: 'pelvis', spine: 'spine_01', spine2: 'spine_02', chest: 'spine_03', upperChest: 'spine_04',
      neck: 'neck_01', head: 'head',
      shoulderL: 'clavicle_l', shoulderR: 'clavicle_r',
      upperArmL: 'upperarm_l', upperArmR: 'upperarm_r',
      foreArmL: 'lowerarm_l', foreArmR: 'lowerarm_r',
      handL: 'hand_l', handR: 'hand_r',
      thighL: 'thigh_l', thighR: 'thigh_r',
      calfL: 'calf_l', calfR: 'calf_r',
      footL: 'foot_l', footR: 'foot_r',
      toeL: 'ball_l', toeR: 'ball_r',
    },
  },
};

export function listPresets() {
  return Object.values(PRESETS).map((p) => ({ id: p.id, label: p.label }));
}

// role -> export bone name for a preset (unknown preset -> Mixamo).
export function presetBoneNames(presetId) {
  const p = PRESETS[presetId] || PRESETS.mixamo;
  return { ...p.bones };
}

// Rename a joint list to a preset's names using the role map
// (state.mapping.map: role -> current bone name). Joints with no role keep
// their own name. Returns a NEW list (positions/parents unchanged).
export function renameJointsToPreset(joints, roleMap, presetId) {
  const names = presetBoneNames(presetId);
  const boneToRole = new Map();
  for (const [role, bone] of Object.entries(roleMap || {})) {
    if (bone && !boneToRole.has(bone)) boneToRole.set(bone, role);
  }
  const renamed = new Map(); // old name -> new name
  for (const j of joints) {
    const role = boneToRole.get(j.name);
    renamed.set(j.name, role && names[role] ? names[role] : j.name);
  }
  return joints.map((j) => ({
    name: renamed.get(j.name),
    parent: j.parent ? (renamed.get(j.parent) || j.parent) : null,
    position: [...j.position],
  }));
}
