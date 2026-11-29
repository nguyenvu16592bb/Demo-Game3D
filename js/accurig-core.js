// accurig-core.js — pure AccuRIG wizard logic (no THREE, no DOM).
// The browser wizard class lives in js/accurig-wizard.js and imports
// these helpers; the Node harness (test/test-accurig.js) imports them
// directly. See js/accurig-wizard.js for the honest-scope notes.
import { generateRig } from './rig.js';
import { filterFingerJoints } from './auto-rig-bind.js';

export const WIZARD_STEPS = [
  { id: 'load', n: 1, label: 'Load + Check Model' },
  { id: 'body', n: 2, label: 'Rig Body' },
  { id: 'hand', n: 3, label: 'Rig Hand' },
  { id: 'calibrate', n: 4, label: 'Calibrate' },
  { id: 'motions', n: 5, label: 'Add Motions + Export' },
];

const ARM_BAND_Y = [0.55, 0.85]; // height fractions — where arms live in T/A pose
const ARM_BAND_X = 0.15; // |x - centerX| beyond this = outside the torso core

// ---------- pure checks (Step 1) ----------
// T/A-pose heuristic: in T/A pose the arms spread into the band
// y in [0.55H, 0.85H] at |x| > 0.15H from the centre line; hanging arms
// leave almost nothing there. The mean arm angle is measured from the
// shoulder point (centreX ± 0.12H, 0.78H). Returns
// {pose: 'T'|'A'|'hanging'|'other', armAngleDeg, armVerts, warning}.
export function checkTPose(positions, height, centerX) {
  let count = 0, sumAngle = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1];
    const yF = y / height;
    if (yF < ARM_BAND_Y[0] || yF > ARM_BAND_Y[1]) continue;
    const dx = Math.abs(x - centerX);
    if (dx < ARM_BAND_X * height) continue;
    count++;
    const ang = Math.atan2(y - 0.78 * height, dx - 0.12 * height) * 180 / Math.PI;
    sumAngle += ang;
  }
  const armAngleDeg = count ? sumAngle / count : null;
  let pose = 'hanging';
  if (count >= 20 && armAngleDeg !== null) {
    if (armAngleDeg > -15) pose = 'T';
    else if (armAngleDeg >= -60) pose = 'A';
    else pose = 'other';
  }
  return {
    pose, armAngleDeg: armAngleDeg === null ? null : +armAngleDeg.toFixed(1), armVerts: count,
    warning: pose === 'T' || pose === 'A' ? '' : 'Nhân vật không ở tư thế T/A — tay buông/xếp sát thân; rig vẫn chạy nhưng khớp tay có thể lệch. Hãy xoay tay ra tư thế T/A rồi import lại.',
  };
}

// Facing estimate from the foot band (y < 0.10H): toes extend forward from
// the ankle, so the longer z-extent points the way the character faces.
export function estimateFacing(positions, height, centerZ = 0) {
  let maxZ = -Infinity, minZ = Infinity, count = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const y = positions[i + 1], z = positions[i + 2];
    if (y / height > 0.10) continue;
    count++;
    if (z > maxZ) maxZ = z;
    if (z < minZ) minZ = z;
  }
  if (!count) return { facing: 'unknown', confidence: 0, forward: 0, backward: 0 };
  const forward = maxZ - centerZ, backward = centerZ - minZ;
  const facing = forward >= backward ? '+Z' : '-Z';
  const confidence = (forward + backward) > 0 ? Math.max(forward, backward) / (forward + backward) : 0;
  return { facing, confidence: +confidence.toFixed(2), forward: +forward.toFixed(3), backward: +backward.toFixed(3) };
}

// Pelvis centre: median x of the pelvis band (y in [0.45H, 0.55H]).
export function pelvisCenterX(positions, height) {
  const xs = [];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const y = positions[i + 1];
    if (y / height >= 0.45 && y / height <= 0.55) xs.push(positions[i]);
  }
  if (!xs.length) return null;
  xs.sort((a, b) => a - b);
  return xs[Math.floor(xs.length / 2)];
}

// Symmetry: left/right vertex balance + bbox extent balance around centerX.
export function checkSymmetry(positions, centerX) {
  let left = 0, right = 0, minX = Infinity, maxX = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (x < centerX - 0.005) left++;
    else if (x > centerX + 0.005) right++;
  }
  const total = left + right;
  const asymmetry = total ? Math.abs(left - right) / total : 1;
  const leftExtent = centerX - minX, rightExtent = maxX - centerX;
  const extentDiff = Math.max(leftExtent, rightExtent) > 0
    ? Math.abs(leftExtent - rightExtent) / Math.max(leftExtent, rightExtent) : 1;
  const ok = asymmetry < 0.1 && extentDiff < 0.15;
  return { left, right, asymmetry: +asymmetry.toFixed(3), extentDiff: +extentDiff.toFixed(3), ok,
    warning: ok ? '' : `Nhân vật lệch đối xứng (chênh ${Math.round(asymmetry * 100)}% số đỉnh, ${Math.round(extentDiff * 100)}% bề rộng) — khớp tay/chân 2 bên có thể không đối xứng.` };
}

// ---------- pure rig edits (Steps 2–3) ----------
export function isArmJoint(name) {
  if (/^(Clavicle|Scapula|UpperArm|ForeArm|Hand|Thumb|Index|Middle|Ring|Pinky|Wrist|Palm|Elbow|ShoulderTwist|Weapon|IKHand)/.test(name)) return true;
  if (/^(Left|Right)(Shoulder|Arm|ForeArm|Hand)/.test(name)) return true;
  return false;
}
export function jointSide(name) {
  if (name.endsWith('_L') || name.startsWith('Left')) return 'left';
  if (name.endsWith('_R') || name.startsWith('Right')) return 'right';
  return null;
}

// AccuRIG "adjustable shoulders": width (rộng/hẹp — scale arm-chain x
// around the centre line), height (cao/thấp — shift arm-chain y),
// slope (xiên — tilt the shoulder line, left up / right down).
export function adjustShoulders(joints, { width = 1, height = 0, slope = 0 } = {}, centerX = 0) {
  const moved = [];
  const out = joints.map((j) => {
    if (!isArmJoint(j.name)) return j;
    const side = jointSide(j.name);
    const p = [...j.position];
    p[0] = centerX + (p[0] - centerX) * width;
    p[1] += height + (side === 'left' ? slope : side === 'right' ? -slope : 0);
    moved.push(j.name);
    return { ...j, position: p };
  });
  return { joints: out, moved };
}

// Hand chain of one side (Wrist/Palm + finger joints).
export function handChainForSide(joints, side) {
  const suffix = side === 'right' ? '_R' : '_L';
  const prefix = side === 'right' ? 'Right' : 'Left';
  return joints.filter((j) => {
    const n = j.name;
    if (n === `Hand${suffix}` || n === `Wrist${suffix}` || n === `Palm${suffix}`) return true;
    if (/^(Thumb|Index|Middle|Ring|Pinky)\d{2}_[LR]$/.test(n)) return n.endsWith(suffix);
    if (/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)\d$/.test(n)) return n.startsWith(prefix);
    return false;
  });
}

// Canonical hand joints for one side, from the profile (rig frame).
export function canonicalHandJoints(profileId, height, side, fingerCount) {
  const rig = generateRig(profileId, height);
  const filtered = filterFingerJoints(rig.joints, fingerCount);
  return handChainForSide(filtered.joints, side);
}

export function replaceHandJoints(joints, side, newHand) {
  const oldHand = handChainForSide(joints, side);
  const oldNames = new Set(oldHand.map((j) => j.name));
  const kept = joints.filter((j) => !oldNames.has(j.name));
  return { joints: [...kept, ...newHand.map((j) => ({ ...j, position: [...j.position] }))],
    removed: oldHand.map((j) => j.name), added: newHand.map((j) => j.name) };
}

// ---------- Save / Load Bone Definition (Step 5) ----------
export function saveBoneDefinition(joints, meta = {}) {
  return {
    version: 1, app: 'Demo-Game3D AccuRIG wizard',
    profile: meta.profile || null, fingerCount: meta.fingerCount ?? null,
    savedAt: new Date().toISOString(),
    joints: joints.map((j) => ({ name: j.name, parent: j.parent || null, position: [...j.position] })),
  };
}
export function loadBoneDefinition(jsonText) {
  let obj;
  try { obj = JSON.parse(jsonText); } catch (e) { return { ok: false, error: `JSON lỗi: ${e.message}` }; }
  if (!obj || !Array.isArray(obj.joints) || !obj.joints.length) return { ok: false, error: 'File không có mảng joints.' };
  const names = new Set();
  const joints = [];
  for (const j of obj.joints) {
    if (typeof j.name !== 'string' || !j.name) return { ok: false, error: 'Khớp thiếu tên.' };
    if (names.has(j.name)) return { ok: false, error: `Tên khớp trùng: ${j.name}.` };
    names.add(j.name);
    if (!Array.isArray(j.position) || j.position.length !== 3 || j.position.some((v) => !Number.isFinite(v))) {
      return { ok: false, error: `Khớp ${j.name} có position không hợp lệ.` };
    }
    joints.push({ name: j.name, parent: j.parent || null, position: [...j.position] });
  }
  for (const j of joints) {
    if (j.parent && !names.has(j.parent)) return { ok: false, error: `Khớp ${j.name} có parent ${j.parent} không tồn tại.` };
  }
  return { ok: true, joints, meta: { profile: obj.profile || null, fingerCount: obj.fingerCount ?? null, savedAt: obj.savedAt || null } };
}

// Mask Unused Bones: drop bones not used by the selected clip (plus their
// ancestors are kept by the caller — this function only filters).
export function maskUnusedBones(joints, usedNames) {
  const used = new Set(usedNames);
  const masked = joints.filter((j) => !used.has(j.name)).map((j) => j.name);
  return { joints: joints.filter((j) => used.has(j.name)), masked };
}

// Bones used by a clip: the role-mapped bones of its tracks + ancestors.
export function clipUsedBones(procClip, roleBoneMap, joints) {
  const keyToRole = { hips: 'hips', spine: 'spine', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR', head: 'head' };
  const parentByName = new Map(joints.map((j) => [j.name, j.parent]));
  const used = new Set();
  const addWithAncestors = (name) => {
    let cur = name;
    while (cur) { used.add(cur); cur = parentByName.get(cur) || null; }
  };
  for (const tr of procClip.tracks) {
    const role = keyToRole[tr.bone];
    const bone = role ? roleBoneMap[role] : null;
    if (bone) addWithAncestors(bone);
  }
  return [...used];
}

// ---------- per-step validation ----------
export function validateWizardStep(stepId, ctx) {
  const issues = [];
  if (stepId === 'load') {
    if (!ctx.character) issues.push('Chưa tải nhân vật.');
  } else if (stepId === 'body') {
    if (!ctx.rig) issues.push('Chưa tạo rig body.');
  } else if (stepId === 'hand') {
    if (!ctx.handDoneR) issues.push('Chưa xong tay phải.');
    if (!ctx.handDoneL) issues.push('Chưa xong tay trái.');
  } else if (stepId === 'calibrate') {
    if (!ctx.calibrated) issues.push('Chưa chạy thử tư thế mẫu.');
  } else if (stepId === 'motions') {
    if (!ctx.clipSelected) issues.push('Chưa chọn clip để gắn.');
  }
  return { ok: issues.length === 0, issues };
}
