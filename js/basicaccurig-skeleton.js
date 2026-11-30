// basicaccurig-skeleton.js — the AccuRIG standard deform skeleton (pure).
// AccuRIG (phần 3.2 của phân tích) tạo bộ xương biped chuẩn: Hips/Root,
// Spine, Chest, Neck, Head, Shoulder, UpperArm, ForeArm, Hand, Fingers,
// UpperLeg, LowerLeg, Foot, Toe. Đây là DEFORM skeleton — bộ xương dùng
// để biến dạng mesh, không phải control rig đầy đủ (không có IK/FK
// switch, control curves, constraint phức tạp — phần 6.3).
// Module này định nghĩa cây xương chuẩn đó + kiểm tra một rig đã tạo
// (Basic 35 / Standard 64 / Advanced 133 / Mixamo 21) phủ được bao
// nhiêu khớp chuẩn — khớp nào thiếu thì báo rõ, không giấu.

// {name, parent} — AccuRIG-style names (Mixamo-style, dễ đọc).
export const ACCURIG_SKELETON = [
  { name: 'Root', parent: null },
  { name: 'Hips', parent: 'Root' },
  { name: 'Spine', parent: 'Hips' },
  { name: 'Spine1', parent: 'Spine' },
  { name: 'Spine2', parent: 'Spine1' },
  { name: 'Chest', parent: 'Spine2' },
  { name: 'Neck', parent: 'Chest' },
  { name: 'Head', parent: 'Neck' },
  { name: 'Shoulder_L', parent: 'Chest' },
  { name: 'Shoulder_R', parent: 'Chest' },
  { name: 'UpperArm_L', parent: 'Shoulder_L' },
  { name: 'UpperArm_R', parent: 'Shoulder_R' },
  { name: 'ForeArm_L', parent: 'UpperArm_L' },
  { name: 'ForeArm_R', parent: 'UpperArm_R' },
  { name: 'Hand_L', parent: 'ForeArm_L' },
  { name: 'Hand_R', parent: 'ForeArm_R' },
  { name: 'Thumb1_L', parent: 'Hand_L' },
  { name: 'Thumb2_L', parent: 'Thumb1_L' },
  { name: 'Index1_L', parent: 'Hand_L' },
  { name: 'Index2_L', parent: 'Index1_L' },
  { name: 'Middle1_L', parent: 'Hand_L' },
  { name: 'Middle2_L', parent: 'Middle1_L' },
  { name: 'Ring1_L', parent: 'Hand_L' },
  { name: 'Ring2_L', parent: 'Ring1_L' },
  { name: 'Pinky1_L', parent: 'Hand_L' },
  { name: 'Pinky2_L', parent: 'Pinky1_L' },
  { name: 'Thumb1_R', parent: 'Hand_R' },
  { name: 'Thumb2_R', parent: 'Thumb1_R' },
  { name: 'Index1_R', parent: 'Hand_R' },
  { name: 'Index2_R', parent: 'Index1_R' },
  { name: 'Middle1_R', parent: 'Hand_R' },
  { name: 'Middle2_R', parent: 'Middle1_R' },
  { name: 'Ring1_R', parent: 'Hand_R' },
  { name: 'Ring2_R', parent: 'Ring1_R' },
  { name: 'Pinky1_R', parent: 'Hand_R' },
  { name: 'Pinky2_R', parent: 'Pinky1_R' },
  { name: 'UpperLeg_L', parent: 'Hips' },
  { name: 'UpperLeg_R', parent: 'Hips' },
  { name: 'LowerLeg_L', parent: 'UpperLeg_L' },
  { name: 'LowerLeg_R', parent: 'UpperLeg_R' },
  { name: 'Foot_L', parent: 'LowerLeg_L' },
  { name: 'Foot_R', parent: 'LowerLeg_R' },
  { name: 'Toe_L', parent: 'Foot_L' },
  { name: 'Toe_R', parent: 'Foot_R' },
];

// How each standard joint is named in the rigs this repo generates.
// Order matters: first match wins (a generated rig may carry several
// aliases for one joint, e.g. Spine + Spine1 both match the Spine role).
export const SKELETON_ALIASES = {
  Root: ['Root', 'Hips'],
  Hips: ['Hips', 'Pelvis'],
  Spine: ['Spine', 'Spine01', 'Spine1'],
  Spine1: ['Spine1', 'Spine01', 'Spine02'],
  Spine2: ['Spine2', 'Spine02'],
  Chest: ['Chest', 'Spine2', 'Spine02'],
  Neck: ['Neck', 'Neck01', 'Neck02'],
  Head: ['Head'],
  Shoulder_L: ['LeftShoulder', 'Clavicle_L'],
  Shoulder_R: ['RightShoulder', 'Clavicle_R'],
  UpperArm_L: ['LeftArm', 'UpperArm_L'],
  UpperArm_R: ['RightArm', 'UpperArm_R'],
  ForeArm_L: ['LeftForeArm', 'ForeArm_L'],
  ForeArm_R: ['RightForeArm', 'ForeArm_R'],
  Hand_L: ['LeftHand', 'Hand_L'],
  Hand_R: ['RightHand', 'Hand_R'],
  Thumb1_L: ['LeftHandThumb1', 'Thumb01_L'],
  Thumb2_L: ['Thumb02_L'],
  Index1_L: ['LeftHandIndex1', 'Index01_L'],
  Index2_L: ['Index02_L'],
  Middle1_L: ['LeftHandMiddle1', 'Middle01_L'],
  Middle2_L: ['Middle02_L'],
  Ring1_L: ['LeftHandRing1', 'Ring01_L'],
  Ring2_L: ['Ring02_L'],
  Pinky1_L: ['LeftHandPinky1', 'Pinky01_L'],
  Pinky2_L: ['Pinky02_L'],
  Thumb1_R: ['RightHandThumb1', 'Thumb01_R'],
  Thumb2_R: ['Thumb02_R'],
  Index1_R: ['RightHandIndex1', 'Index01_R'],
  Index2_R: ['Index02_R'],
  Middle1_R: ['RightHandMiddle1', 'Middle01_R'],
  Middle2_R: ['Middle02_R'],
  Ring1_R: ['RightHandRing1', 'Ring01_R'],
  Ring2_R: ['Ring02_R'],
  Pinky1_R: ['RightHandPinky1', 'Pinky01_R'],
  Pinky2_R: ['Pinky02_R'],
  UpperLeg_L: ['LeftUpLeg', 'Thigh_L'],
  UpperLeg_R: ['RightUpLeg', 'Thigh_R'],
  LowerLeg_L: ['LeftLeg', 'Calf_L'],
  LowerLeg_R: ['RightLeg', 'Calf_R'],
  Foot_L: ['LeftFoot', 'Foot_L'],
  Foot_R: ['RightFoot', 'Foot_R'],
  Toe_L: ['LeftToeBase', 'Toe_L', 'Ball_L'],
  Toe_R: ['RightToeBase', 'Toe_R', 'Ball_R'],
};

// Check how much of the AccuRIG standard skeleton a rig covers.
// joints: [{name}] (generated or imported). Returns {covered, total,
// coverage, missing: [standard names], map: {standardName: rigName|null}}.
export function skeletonCoverage(joints) {
  const names = new Set((joints || []).map((j) => (typeof j === 'string' ? j : j.name)));
  const map = {};
  const missing = [];
  for (const std of ACCURIG_SKELETON) {
    const aliases = SKELETON_ALIASES[std.name] || [std.name];
    const hit = aliases.find((a) => names.has(a)) || null;
    map[std.name] = hit;
    if (!hit) missing.push(std.name);
  }
  const covered = ACCURIG_SKELETON.length - missing.length;
  return {
    covered, total: ACCURIG_SKELETON.length,
    coverage: ACCURIG_SKELETON.length ? covered / ACCURIG_SKELETON.length : 0,
    missing, map,
  };
}

// The 23-role core (js/mapping.js) expressed in AccuRIG standard names —
// the minimum a rig needs before Test Animation makes sense.
export const ACCURIG_CORE_ROLES = [
  'Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'Shoulder_L', 'Shoulder_R', 'UpperArm_L', 'UpperArm_R',
  'ForeArm_L', 'ForeArm_R', 'Hand_L', 'Hand_R',
  'UpperLeg_L', 'UpperLeg_R', 'LowerLeg_L', 'LowerLeg_R',
  'Foot_L', 'Foot_R', 'Toe_L', 'Toe_R',
];
