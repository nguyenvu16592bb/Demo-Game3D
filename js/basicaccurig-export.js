// basicaccurig-export.js — export presets per engine (pure).
// AccuRIG step 6 (phần 3.6 + phần 12 của phân tích): FBX xuất ra phải
// dùng được trong Unity / Unreal / Blender / iClone — mỗi engine có
// quy ước tên xương + checklist kiểm tra sau import khác nhau. Trình
// duyệt KHÔNG xuất được FBX (chỉ GLB + BVH + script Blender) nên preset
// ở đây làm 2 việc: (1) đổi tên xương theo engine đích khi xuất BVH /
// script Blender, (2) checklist kiểm tra sau import để user tự làm nốt
// trong engine. Tên xương là quy ước chuẩn của từng engine:
//   Unity Humanoid — tên trong Avatar configurator (Hips, Spine, Chest,
//     Left Upper Arm, Left Forearm, Left Upper Leg, Left Lower Leg...).
//   Unreal Manny — UE5 default skeleton (pelvis, spine_01..04, neck_01,
//     clavicle_l, upperarm_l, lowerarm_l, thigh_l, calf_l, ball_l...).
//   Blender Rigify — meta-rig (pelvis, spine, chest, neck, head,
//     shoulder.L, upper_arm.L, forearm.L, hand.L, thigh.L, shin.L...).
//   iClone / ActorCore — CC_Base_* (Character Creator base names, cũng
//     là alias trong js/mapping.js).
// Roles: the 23 anatomical roles of js/mapping.js.

export const EXPORT_ROLES = [
  'hips', 'spine', 'spine2', 'chest', 'upperChest', 'neck', 'head',
  'shoulderL', 'shoulderR', 'upperArmL', 'upperArmR',
  'foreArmL', 'foreArmR', 'handL', 'handR',
  'thighL', 'thighR', 'calfL', 'calfR', 'footL', 'footR', 'toeL', 'toeR',
];

export const EXPORT_PRESETS = {
  unity: {
    id: 'unity', label: 'Unity — Humanoid', engine: 'Unity',
    note: 'FBX import vào Unity → Rig → Humanoid → Configure Avatar → dùng animation Mixamo hoặc animation khác. Unity nhận diện avatar theo TÊN XƯƠNG.',
    boneMap: {
      hips: 'Hips', spine: 'Spine', spine2: 'Spine', chest: 'Chest', upperChest: 'Chest',
      neck: 'Neck', head: 'Head',
      shoulderL: 'Left Shoulder', shoulderR: 'Right Shoulder',
      upperArmL: 'Left Upper Arm', upperArmR: 'Right Upper Arm',
      foreArmL: 'Left Forearm', foreArmR: 'Right Forearm',
      handL: 'Left Hand', handR: 'Right Hand',
      thighL: 'Left Upper Leg', thighR: 'Right Upper Leg',
      calfL: 'Left Lower Leg', calfR: 'Right Lower Leg',
      footL: 'Left Foot', footR: 'Right Foot',
      toeL: 'Left Toes', toeR: 'Right Toes',
    },
    checklist: [
      'Import FBX/GLB vào Unity, chọn model → Rig → Animation Type: Humanoid.',
      'Bấm Configure Avatar — kiểm tra không có xương nào báo đỏ/thiếu (đặc biệt Chest và Toes).',
      'Avatar phải ở T-pose: tay dang ngang, chân thẳng, mặt quay +Z.',
      'Kiểm tra scale: nhân vật cao ~1 m trong Scene (1 unit = 1 m).',
      'Gán animation Mixamo: kéo clip vào Animator, kiểm tra tay/chân không bị xoắn ngược.',
      'Nếu avatar báo lỗi: đổi tên xương theo bảng trên rồi import lại.',
    ],
  },
  unreal: {
    id: 'unreal', label: 'Unreal Engine — Mannequin', engine: 'Unreal Engine 5',
    note: 'Import FBX → tạo Skeleton → Retarget sang Mannequin bằng Retarget Manager. UE5 retarget theo TÊN XƯƠNG + rest pose.',
    boneMap: {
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
    checklist: [
      'Import FBX vào Unreal (Import Content) — kiểm tra Skeleton được tạo, không báo lỗi bone.',
      'Mở Retarget Manager → chọn IK Rig của Mannequin → Retarget sang skeleton mới.',
      'Kiểm tra root motion: animation chạy tại chỗ hay chạy tới — bật/tắt Root Motion trong clip.',
      'Kiểm tra bone orientation: tay/chân không bị xoay ngược 180° (lỗi thường gặp khi rest pose khác).',
      'Test animation Mannequin mẫu (Third Person) lên nhân vật mới.',
      'Nếu retarget lệch: kiểm tra T-pose/A-pose của file gốc khớp với Mannequin.',
    ],
  },
  blender: {
    id: 'blender', label: 'Blender — Rigify', engine: 'Blender',
    note: 'Chạy script .py trong Blender (Scripting → Run) để tạo armature + vertex groups, rồi sửa weight tiếp trong Blender và xuất FBX. Rigify là control rig chuyên nghiệp — AccuRIG chỉ là điểm khởi đầu.',
    boneMap: {
      hips: 'pelvis', spine: 'spine', spine2: 'spine.001', chest: 'chest', upperChest: 'chest',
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
    checklist: [
      'Import model gốc vào Blender, chạy rig_blender.py (Scripting workspace → Open → Run).',
      'Chọn armature → Pose Mode, xoay thử 1 xương tay — da phải đi theo.',
      'Sửa weight: Weight Paint mode, cọ Smooth/Add/Subtract, kiểm tra nách/háng/gối/khuỷu/cổ.',
      'Muốn control rig chuyên nghiệp: dùng Rigify (Add → Armature → Human Meta-Rig → Generate Rig) trên xương đã có.',
      'Xuất FBX: File → Export → FBX (chọn Armature + Mesh, Apply Transform).',
      'Kiểm tra trong Blender trước khi đưa sang Unity/Unreal: scale, rest pose, bone naming.',
    ],
  },
  iclone: {
    id: 'iclone', label: 'iClone / ActorCore', engine: 'Reallusion iClone',
    note: 'Pipeline mạnh nhất của AccuRIG: nhân vật đưa vào iClone dùng được animation ActorCore (4.500+ clip). Tên xương CC_Base_* là chuẩn Character Creator.',
    boneMap: {
      hips: 'CC_Base_Hip', spine: 'CC_Base_Spine01', spine2: 'CC_Base_Spine02',
      chest: 'CC_Base_Chest', upperChest: 'CC_Base_UpperChest',
      neck: 'CC_Base_Neck', head: 'CC_Base_Head',
      shoulderL: 'CC_Base_L_Clavicle', shoulderR: 'CC_Base_R_Clavicle',
      upperArmL: 'CC_Base_L_Upperarm', upperArmR: 'CC_Base_R_Upperarm',
      foreArmL: 'CC_Base_L_Forearm', foreArmR: 'CC_Base_R_Forearm',
      handL: 'CC_Base_L_Hand', handR: 'CC_Base_R_Hand',
      thighL: 'CC_Base_L_Thigh', thighR: 'CC_Base_R_Thigh',
      calfL: 'CC_Base_L_Calf', calfR: 'CC_Base_R_Calf',
      footL: 'CC_Base_L_Foot', footR: 'CC_Base_R_Foot',
      toeL: 'CC_Base_L_ToeBase', toeR: 'CC_Base_R_ToeBase',
    },
    checklist: [
      'Import FBX vào iClone/Character Creator — nhân vật phải nhận đúng CC_Base_* bones.',
      'Áp animation ActorCore mẫu: nhân vật phải chạy được ngay, không xoắn tay/chân.',
      'Kiểm tra facial: AccuRIG không tạo facial rig — biểu cảm làm trong Character Creator.',
      'Muốn dùng Motion LIVE / mocap: kết nối qua iClone, không qua AccuRIG.',
      'Xuất từ iClone sang Unity/Unreal: dùng iClone → Export FBX (giữ nguyên CC skeleton).',
      'Kiểm tra EULA của Reallusion nếu dùng thương mại.',
    ],
  },
};

export function listExportPresets() {
  return Object.values(EXPORT_PRESETS).map((p) => ({ id: p.id, label: p.label, engine: p.engine }));
}

// Validate a preset: all 23 roles mapped, no duplicate target names
// (except the two known shared bones: Unity maps spine2->Spine and
// upperChest->Chest — Unity Humanoid really does reuse those slots, so
// duplicates there are allowed and listed, not hidden).
export function validatePreset(presetId) {
  const p = EXPORT_PRESETS[presetId];
  if (!p) return { ok: false, presetId, missing: EXPORT_ROLES.slice(), duplicates: [], note: 'preset không tồn tại' };
  const missing = EXPORT_ROLES.filter((r) => !p.boneMap[r]);
  const seen = new Map();
  const duplicates = [];
  for (const r of EXPORT_ROLES) {
    const name = p.boneMap[r];
    if (!name) continue;
    if (seen.has(name)) duplicates.push({ name, roles: [seen.get(name), r] });
    else seen.set(name, r);
  }
  const allowedDupes = presetId === 'unity' || presetId === 'blender'
    ? duplicates.filter((d) => !(
      (d.name === 'Spine' && d.roles.includes('spine') && d.roles.includes('spine2')) ||
      (d.name === 'Chest' && d.roles.includes('chest') && d.roles.includes('upperChest')) ||
      (d.name === 'spine' && d.roles.includes('spine') && d.roles.includes('spine2')) ||
      (d.name === 'chest' && d.roles.includes('chest') && d.roles.includes('upperChest'))))
    : duplicates;
  return {
    ok: missing.length === 0 && allowedDupes.length === 0,
    presetId, missing, duplicates: allowedDupes,
    note: allowedDupes.length ? `Tên trùng chưa giải thích: ${allowedDupes.map((d) => d.name).join(', ')}` : null,
  };
}

// Rename a joint list to an export preset's names using the role map
// (autoMap result: role -> current bone name). Joints with no role keep
// their own name. Parents are renamed consistently. Returns a NEW list.
//
// Tên xuất PHẢI duy nhất: preset Unity/Unreal đổi cả spine và spine2 về
// cùng 1 tên ('Spine'), cả chest và upperChest về 'Chest'. Trước đây 2
// khớp trùng tên làm khớp con có parent trùng tên chính nó (self-parent)
// → buildBVH đệ quy vô hạn ("Maximum call stack size exceeded") và file
// BVH/script Blender có 2 xương cùng tên. Khớp trùng sau giữ tên gốc,
// nếu vẫn trùng thì thêm hậu tố .002/.003 kiểu Blender.
export function renameJointsToExport(joints, roleMap, presetId) {
  const p = EXPORT_PRESETS[presetId];
  if (!p) return joints.map((j) => ({ ...j, position: [...j.position] }));
  const boneToRole = new Map();
  for (const [role, bone] of Object.entries(roleMap || {})) {
    if (bone && !boneToRole.has(bone)) boneToRole.set(bone, role);
  }
  const used = new Set();
  const finalName = new Map(); // tên gốc -> tên xuất duy nhất (lần đầu gặp)
  const finalNames = []; // tên xuất theo vị trí — luôn duy nhất kể cả khi tên gốc vào đã trùng
  for (const j of joints) {
    const role = boneToRole.get(j.name);
    let target = role && p.boneMap[role] ? p.boneMap[role] : j.name;
    if (used.has(target)) target = j.name;
    if (used.has(target)) {
      let k = 2;
      while (used.has(`${j.name}.${String(k).padStart(3, '0')}`)) k++;
      target = `${j.name}.${String(k).padStart(3, '0')}`;
    }
    used.add(target);
    finalNames.push(target);
    if (!finalName.has(j.name)) finalName.set(j.name, target);
  }
  return joints.map((j, i) => ({
    name: finalNames[i],
    parent: j.parent ? (finalName.get(j.parent) || j.parent) : null,
    position: [...j.position],
  }));
}

// The bone-name table for one preset: [{role, rigBone, exportName}] —
// rigBone null means the role is unmapped on the current rig.
export function presetBoneTable(presetId, roleMap) {
  const p = EXPORT_PRESETS[presetId];
  if (!p) return [];
  return EXPORT_ROLES.map((role) => ({
    role, rigBone: (roleMap && roleMap[role]) || null, exportName: p.boneMap[role] || null,
  }));
}
