// mapping.js — 23 anatomical roles, auto-map by bone-name matching. Pure.
// Roles: Root/Hips is ONE role (Hips). Spine1 is an ALIAS candidate of the
// Spine role (not its own role) — that is why a Mixamo 21-bone rig maps
// 19/23 cleanly: Spine is ambiguous (Spine + Spine1 both match), Spine2 /
// Chest / UpperChest are missing. Manual fix (pick Spine->Spine,
// Chest->Spine1) raises coverage, exactly as on the real tool.
export const ROLES = [
  { id: 'hips', label: 'Root / Hips', aliases: ['Hips', 'Pelvis', 'pelvis', 'mixamorig:Hips', 'CC_Base_Hip'] },
  { id: 'spine', label: 'Spine', aliases: ['Spine', 'Spine1', 'Spine01', 'spine_01', 'spine1', 'CC_Base_Spine01'] },
  { id: 'spine2', label: 'Spine2', aliases: ['Spine2', 'Spine02', 'spine_02', 'spine2', 'CC_Base_Spine02'] },
  { id: 'chest', label: 'Chest', aliases: ['Chest', 'spine_03', 'spine3', 'CC_Base_Chest'] },
  { id: 'upperChest', label: 'UpperChest', aliases: ['UpperChest', 'spine_04', 'CC_Base_UpperChest'] },
  { id: 'neck', label: 'Neck', aliases: ['Neck', 'Neck01', 'neck_01', 'neck', 'CC_Base_Neck'] },
  { id: 'head', label: 'Head', aliases: ['Head', 'head', 'CC_Base_Head'] },
  { id: 'shoulderL', label: 'Shoulder L', aliases: ['LeftShoulder', 'Clavicle_L', 'clavicle_l', 'CC_Base_L_Clavicle'] },
  { id: 'shoulderR', label: 'Shoulder R', aliases: ['RightShoulder', 'Clavicle_R', 'clavicle_r', 'CC_Base_R_Clavicle'] },
  { id: 'upperArmL', label: 'UpperArm L', aliases: ['LeftArm', 'UpperArm_L', 'upperarm_l', 'shoulder_L', 'CC_Base_L_Upperarm'] },
  { id: 'upperArmR', label: 'UpperArm R', aliases: ['RightArm', 'UpperArm_R', 'upperarm_r', 'shoulder_R', 'CC_Base_R_Upperarm'] },
  { id: 'foreArmL', label: 'ForeArm L', aliases: ['LeftForeArm', 'ForeArm_L', 'lowerarm_l', 'forearm_l', 'elbow_L', 'CC_Base_L_Forearm'] },
  { id: 'foreArmR', label: 'ForeArm R', aliases: ['RightForeArm', 'ForeArm_R', 'lowerarm_r', 'forearm_r', 'elbow_R', 'CC_Base_R_Forearm'] },
  { id: 'handL', label: 'Hand L', aliases: ['LeftHand', 'Hand_L', 'hand_l', 'hand_L', 'CC_Base_L_Hand'] },
  { id: 'handR', label: 'Hand R', aliases: ['RightHand', 'Hand_R', 'hand_r', 'hand_R', 'CC_Base_R_Hand'] },
  { id: 'thighL', label: 'Thigh L', aliases: ['LeftUpLeg', 'Thigh_L', 'thigh_l', 'hip_L', 'CC_Base_L_Thigh'] },
  { id: 'thighR', label: 'Thigh R', aliases: ['RightUpLeg', 'Thigh_R', 'thigh_r', 'hip_R', 'CC_Base_R_Thigh'] },
  { id: 'calfL', label: 'Calf L', aliases: ['LeftLeg', 'Calf_L', 'calf_l', 'knee_L', 'CC_Base_L_Calf'] },
  { id: 'calfR', label: 'Calf R', aliases: ['RightLeg', 'Calf_R', 'calf_r', 'knee_R', 'CC_Base_R_Calf'] },
  { id: 'footL', label: 'Foot L', aliases: ['LeftFoot', 'Foot_L', 'foot_l', 'foot_L', 'CC_Base_L_Foot'] },
  { id: 'footR', label: 'Foot R', aliases: ['RightFoot', 'Foot_R', 'foot_r', 'foot_R', 'CC_Base_R_Foot'] },
  { id: 'toeL', label: 'Toe L', aliases: ['LeftToeBase', 'Toe_L', 'ball_l', 'toe0_L', 'CC_Base_L_ToeBase'] },
  { id: 'toeR', label: 'Toe R', aliases: ['RightToeBase', 'Toe_R', 'ball_r', 'toe0_R', 'CC_Base_R_ToeBase'] },
];

function stripPrefix(name) {
  // Mixamo names come as 'mixamorig:Hips' (colon) or 'mixamorigHips'
  // (no colon, e.g. thieulam-Rigged-Mocap.fbx). Strip both forms.
  return name.replace(/^mixamorig:?/, '');
}

// Auto-map: exact alias match (after stripping mixamorig: prefix).
// Case-SENSITIVE on purpose: 'Toe_L' and 'ball_l' are DIFFERENT bones on
// a standard64/ARP rig — matching case-insensitively makes the toe role
// ambiguous (2 candidates) and drops it. Puppet's lowercase names
// ('spine1', 'neck', 'hand_L'…) are listed as their own aliases below.
// Returns {map: {roleId: bone|null}, coverage, mapped, warnings[]}
// A role with >1 candidate is AMBIGUOUS: not counted as cleanly mapped until
// the user picks one manually (applyManualFix).
export function autoMap(boneNames) {
  const byName = new Map(boneNames.map((b) => [stripPrefix(b), b]));
  const map = {};
  const warnings = [];
  let mapped = 0;
  for (const role of ROLES) {
    const candidates = role.aliases.filter((a) => byName.has(stripPrefix(a)));
    // de-duplicate (same bone via several aliases counts once)
    const unique = [...new Set(candidates.map((a) => byName.get(stripPrefix(a))))];
    if (unique.length === 0) {
      map[role.id] = null;
      warnings.push({ role: role.id, level: role.id === 'chest' ? 'High' : 'Medium',
        text: `${role.label} missing — no bone matches this role.` });
    } else if (unique.length === 1) {
      map[role.id] = unique[0];
      mapped++;
    } else {
      map[role.id] = null; // ambiguous: needs a manual pick
      warnings.push({ role: role.id, level: 'High',
        text: `${role.label} ambiguous (${unique.length} candidates: ${unique.join(', ')}). Pick one manually.` });
    }
  }
  // The real tool reports Spine ambiguous + Chest missing as the 2 HIGH
  // warnings on a Mixamo 21-bone rig; Spine2/UpperChest missing are Medium.
  const coverage = mapped / ROLES.length;
  return { map, mapped, total: ROLES.length, coverage, warnings,
    ready: coverage >= 0.8,
    summary: `${mapped}/${ROLES.length} roles mapped (${Math.round(coverage * 100)}%)` };
}

export function applyManualFix(mapping, roleId, boneName) {
  const next = { ...mapping, map: { ...mapping.map, [roleId]: boneName } };
  const mapped = ROLES.filter((r) => next.map[r.id]).length;
  next.mapped = mapped;
  next.coverage = mapped / ROLES.length;
  next.ready = next.coverage >= 0.8;
  next.warnings = next.warnings.filter((w) => w.role !== roleId);
  next.summary = `${mapped}/${ROLES.length} roles mapped (${Math.round(next.coverage * 100)}%)`;
  return next;
}
