// rig-presets-extra.js — extra skeleton presets + "rename to standard".
// Pure, no DOM, no THREE. Extends (never edits) js/skeleton-presets.js,
// which only knows Mixamo + UE5 Manny. Added here: Mixamo 22 (the
// 22-bone Mixamo skeleton), Unity Humanoid, Rigify meta-rig, Chibi 21
// (the 21-bone hand rig used for nv2/nv3/xamtro), Quadruped 26.
//
// Renaming works through the 23 anatomical roles (js/mapping.js): each
// preset maps role -> bone name. A joint is renamed when its role is
// known; joints without a role keep their name and are listed in
// `unmapped` (counted, never silently dropped).

import { QUADRUPED_JOINTS, quadrupedRoleMap } from './rig-quadruped.js';

// role -> bone name for each standard. `null` = that role has no bone
// in this standard (reported as unmapped when renaming).
export const EXTRA_PRESETS = {
  mixamo22: {
    id: 'mixamo22', label: 'Mixamo 22',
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
  unityHumanoid: {
    id: 'unityHumanoid', label: 'Unity Humanoid',
    bones: {
      hips: 'Hips', spine: 'Spine', spine2: 'Chest', chest: 'Chest', upperChest: 'UpperChest',
      neck: 'Neck', head: 'Head',
      shoulderL: 'LeftShoulder', shoulderR: 'RightShoulder',
      upperArmL: 'LeftUpperArm', upperArmR: 'RightUpperArm',
      foreArmL: 'LeftLowerArm', foreArmR: 'RightLowerArm',
      handL: 'LeftHand', handR: 'RightHand',
      thighL: 'LeftUpperLeg', thighR: 'RightUpperLeg',
      calfL: 'LeftLowerLeg', calfR: 'RightLowerLeg',
      footL: 'LeftFoot', footR: 'RightFoot',
      toeL: 'LeftToes', toeR: 'RightToes',
    },
  },
  rigify: {
    id: 'rigify', label: 'Rigify meta-rig',
    bones: {
      hips: 'spine', spine: 'spine.001', spine2: 'spine.002', chest: 'spine.003', upperChest: 'spine.004',
      neck: 'neck', head: 'head',
      shoulderL: 'shoulder.L', shoulderR: 'shoulder.R',
      upperArmL: 'upper_arm.L', upperArmR: 'upper_arm.R',
      foreArmL: 'forearm.L', foreArmR: 'forearm.R',
      handL: 'hand.L', handR: 'hand.R',
      thighL: 'thigh.L', thighR: 'thigh.R',
      calfL: 'shin.L', calfR: 'shin.R',
      footL: 'foot.L', footR: 'foot.R',
      toeL: 'toe.L', toeR: 'toe.R',
    },
  },
  chibi21: {
    id: 'chibi21', label: 'Chibi 21',
    bones: {
      hips: 'Hips', spine: 'Spine', spine2: 'Spine1', chest: 'Spine1', upperChest: 'Spine1',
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
  quadruped26: {
    id: 'quadruped26', label: 'Quadruped 26',
    bones: quadrupedRoleMap(),
  },
};

export function listExtraPresets() {
  return Object.values(EXTRA_PRESETS).map((p) => ({ id: p.id, label: p.label }));
}

// The full joint-name list of a preset (for display / validation).
export function presetJointNames(presetId) {
  if (presetId === 'quadruped26') return [...QUADRUPED_JOINTS];
  const p = EXTRA_PRESETS[presetId];
  if (!p) return [];
  return [...new Set(Object.values(p.bones).filter(Boolean))];
}

// Rename a joint list to a preset's names using the role map
// (roleMap: {role: boneName} — js/mapping.js autoMap output).
// Returns {joints, table: [{old, new, mapped}], unmapped: [oldNames],
// mappedCount}. Parents are renamed consistently; joints with no role
// keep their name. Two joints renaming to the SAME name is detected and
// the second one keeps its old name (reported in `collisions`).
export function renameJointsToStandard(joints, roleMap, presetId) {
  const preset = EXTRA_PRESETS[presetId];
  if (!preset) return { joints, error: 'unknown preset: ' + presetId };
  const boneToRole = new Map();
  for (const [role, bone] of Object.entries(roleMap || {})) {
    if (bone && !boneToRole.has(bone)) boneToRole.set(bone, role);
  }
  const renamed = new Map();
  const table = [], unmapped = [], collisions = [];
  const usedNames = new Set();
  // Reverse lookup: preset bone name -> role (first role that uses it).
  // A joint whose name is ALREADY a bone name of this standard is
  // mapped (its name is correct for the standard), even when the role
  // map is ambiguous or missing for it.
  const nameToRole = new Map();
  for (const [role, bname] of Object.entries(preset.bones)) {
    if (bname && !nameToRole.has(bname)) nameToRole.set(bname, role);
  }
  for (const j of joints) {
    const role = boneToRole.get(j.name) || nameToRole.get(j.name);
    let next = j.name;
    let mapped = false;
    if (role && preset.bones[role]) {
      next = preset.bones[role];
      mapped = true;
    }
    if (mapped && usedNames.has(next)) {
      collisions.push({ old: j.name, wanted: next });
      next = j.name; // keep the old name rather than duplicating
      mapped = false;
    }
    usedNames.add(next);
    renamed.set(j.name, next);
    table.push({ old: j.name, new: next, mapped });
    if (!mapped) unmapped.push(j.name);
  }
  const out = joints.map((j) => ({
    name: renamed.get(j.name),
    parent: j.parent ? (renamed.get(j.parent) || j.parent) : null,
    position: [...j.position],
  }));
  return { joints: out, table, unmapped, collisions, mappedCount: table.filter((t) => t.mapped).length };
}
