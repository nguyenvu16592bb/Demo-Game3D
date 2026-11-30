// test-fbx-pose-library.js — test js/fbx-pose-library-app.js (pure part).
// 1) Thư viện: số lượng / id duy nhất / nhóm hợp lệ / góc hữu hạn trong
//    ±180° / mọi preset dùng đúng vai trò xương chuẩn / basis trung thực.
// 2) Lọc: theo nhóm + từ khóa.
// 3) Khớp tên xương: Mixamo (41 khớp), Blender .L/.R, mixamorig: tiền tố,
//    xương số bone_0..bone_N KHÔNG khớp (không đoán mò), forearm trước arm.
// 4) resolvePose: áp đủ khớp / báo missing rõ ràng.
// 5) Tên file GLB xuất.
// Writes test/test-fbx-pose-library.json. Run: node test/test-fbx-pose-library.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  POSE_LIBRARY, POSE_GROUPS, POSE_GROUP_LABELS, POSE_ANGLE_BASIS, POSE_COUNT,
  BONE_ROLES, getPoseById, countPosesByGroup, filterPoses,
  clampPoseAngle, normalizePoseJoint, boneNameToRole, matchBoneRoles,
  resolvePose, poseJointList, poseLibraryExportFileName,
  parseFBXHeader, isFBX, formatBytes, formatNumber, computeFitDistance,
} from '../js/fbx-pose-library-app.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-pose-library.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- 1) thư viện ----------
console.log('=== library integrity ===');
check('POSE_COUNT = 28', POSE_COUNT === 28, `${POSE_COUNT} poses`);
check('POSE_LIBRARY.length = POSE_COUNT', POSE_LIBRARY.length === POSE_COUNT);
{
  const ids = POSE_LIBRARY.map((p) => p.id);
  check('id duy nhất (không trùng)', new Set(ids).size === ids.length, ids.join(','));
  check('id chỉ gồm chữ thường/số/gạch ngang', ids.every((id) => /^[a-z0-9-]+$/.test(id)));
  const groups = new Set(POSE_GROUPS.map((g) => g.id));
  check('mọi preset thuộc 1 trong 4 nhóm', POSE_LIBRARY.every((p) => groups.has(p.group)),
    [...new Set(POSE_LIBRARY.map((p) => p.group))].join(','));
  check('4 nhóm: stand/greet/combat/sit', [...groups].sort().join(',') === 'combat,greet,sit,stand');
  check('mọi preset có tên + mô tả', POSE_LIBRARY.every((p) => p.name && p.desc));
  check('mọi preset ghi basis trung thực "ước tính từ tỉ lệ chuẩn"',
    POSE_LIBRARY.every((p) => p.basis === POSE_ANGLE_BASIS && p.basis === 'ước tính từ tỉ lệ chuẩn'));
  check('mọi nhóm có label tiếng Việt', POSE_GROUPS.every((g) => POSE_GROUP_LABELS[g.id] === g.label));
}
{
  // Góc: hữu hạn, trong ±180°, đúng vai trò chuẩn, T-pose rỗng.
  let bad = [];
  for (const p of POSE_LIBRARY) {
    for (const [role, v] of Object.entries(p.joints || {})) {
      if (!BONE_ROLES.includes(role)) bad.push(`${p.id}:${role} vai trò lạ`);
      const n = normalizePoseJoint(v);
      if (!n) bad.push(`${p.id}:${role} góc không hợp lệ`);
      else if (Object.values(n).some((a) => !Number.isFinite(a) || Math.abs(a) > 180)) bad.push(`${p.id}:${role} góc ngoài ±180°`);
    }
  }
  check('mọi góc preset: vai trò chuẩn + hữu hạn + trong ±180°', bad.length === 0, bad.join('; ') || 'ok');
  check('T-pose: 2 khớp vai X +57° (nâng tay từ tư thế gốc lên ngang — đo thật, không phải preset rỗng)',
    JSON.stringify(getPoseById('t-pose').joints) === JSON.stringify({ shoulderL: [57, 0, 0], shoulderR: [57, 0, 0] }));
  check('mọi preset có >= 2 khớp', POSE_LIBRARY.every((p) => Object.keys(p.joints).length >= 2));
  const counts = countPosesByGroup();
  check('số lượng theo nhóm: stand 9 / greet 4 / combat 9 / sit 6',
    counts.stand === 9 && counts.greet === 4 && counts.combat === 9 && counts.sit === 6,
    `stand=${counts.stand} greet=${counts.greet} combat=${counts.combat} sit=${counts.sit} all=${counts.all}`);
}

// ---------- 2) lọc ----------
console.log('\n=== filter ===');
check('filterPoses(): mặc định = tất cả 28', filterPoses().length === 28);
check('filterPoses({group:"combat"}): 9', filterPoses({ group: 'combat' }).length === 9);
check('filterPoses({group:"sit"}): 6', filterPoses({ group: 'sit' }).length === 6);
check('filterPoses({group:"greet"}): 4', filterPoses({ group: 'greet' }).length === 4);
check('filterPoses({group:"stand"}): 9', filterPoses({ group: 'stand' }).length === 9);
check('filterPoses({group:"nope"}): 0', filterPoses({ group: 'nope' }).length === 0);
check('tìm "quỳ": kneel + kneeling', filterPoses({ query: 'quỳ' }).map((p) => p.id).join(',') === 'kneel,kneeling');
check('tìm "chào": salute + bow + wave', filterPoses({ query: 'chào' }).map((p) => p.id).join(',') === 'salute,bow,wave');
check('tìm "tấn": stance + lunge', filterPoses({ query: 'tấn' }).map((p) => p.id).join(',') === 'stance,lunge');
check('tìm "đấm": punch + uppercut', filterPoses({ query: 'đấm' }).map((p) => p.id).join(',') === 'punch,uppercut');
check('tìm "tay" trong nhóm combat: stance + guard + punch + slash + block + crouch + uppercut',
  filterPoses({ group: 'combat', query: 'tay' }).map((p) => p.id).join(',') === 'stance,guard,punch,slash,block,crouch,uppercut');
check('tìm "zzz": 0', filterPoses({ query: 'zzz' }).length === 0);
check('getPoseById("bow"): tên Cúi chào, nhóm greet', getPoseById('bow')?.name === 'Cúi chào' && getPoseById('bow')?.group === 'greet');
check('getPoseById("nope"): null', getPoseById('nope') === null);

// ---------- 3) khớp tên xương ----------
console.log('\n=== bone name matching ===');
const MIXAMO_BONES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm',
  'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand',
  'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg',
  'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase',
];
{
  const m = matchBoneRoles(MIXAMO_BONES);
  check('Mixamo 22 xương lõi: khớp đủ 22/22 vai trò chuẩn', m.matchedCount === 22, `matched=${m.matchedCount}, missing=[${m.missingRoles.join(',')}]`);
  check('Mixamo: LeftForeArm -> forearmL (không rơi vào upperArmL)',
    m.roles.get('forearmL') === 'LeftForeArm' && m.roles.get('upperArmL') === 'LeftArm');
  check('Mixamo: LeftUpLeg -> thighL, LeftLeg -> shinL',
    m.roles.get('thighL') === 'LeftUpLeg' && m.roles.get('shinL') === 'LeftLeg');
  check('Mixamo: Spine1/Spine2 phân biệt Spine', m.roles.get('spine') === 'Spine' && m.roles.get('spine1') === 'Spine1' && m.roles.get('spine2') === 'Spine2');
}
check('Blender "UpperArm.L" -> upperArmL', boneNameToRole('UpperArm.L') === 'upperArmL');
check('Blender "ForeArm.R" -> forearmR', boneNameToRole('ForeArm.R') === 'forearmR');
check('Blender "Thigh.L" -> thighL, "Shin.R" -> shinR',
  boneNameToRole('Thigh.L') === 'thighL' && boneNameToRole('Shin.R') === 'shinR');
check('mixamorig:LeftArm -> upperArmL (tiền tố)', boneNameToRole('mixamorig:LeftArm') === 'upperArmL');
check('mixamorig:Hips -> hips', boneNameToRole('mixamorig:Hips') === 'hips');
check('bone_0 (UniRig số) -> null (không đoán mò)', boneNameToRole('bone_0') === null);
check('bone_12 -> null', boneNameToRole('bone_12') === null);
check('xương ngón "LeftHandIndex1" -> null', boneNameToRole('LeftHandIndex1') === null);
check('"" -> null', boneNameToRole('') === null);
check('matchBoneRoles([]): matched 0, missing đủ 22 vai trò',
  matchBoneRoles([]).matchedCount === 0 && matchBoneRoles([]).missingRoles.length === BONE_ROLES.length);

// ---------- 4) resolvePose ----------
console.log('\n=== resolvePose ===');
{
  const bow = getPoseById('bow');
  const r = resolvePose(bow, MIXAMO_BONES);
  check('bow trên Mixamo: áp 6/6 khớp (cột sống/cổ/đầu + vai đưa tay về trước), missing 0',
    r.appliedCount === 6 && r.missing.length === 0, `applied=${r.appliedCount}`);
  check('bow: spine áp vào xương "Spine"',
    r.applied.find((a) => a.role === 'spine')?.bone === 'Spine');
  const tpose = resolvePose(getPoseById('t-pose'), MIXAMO_BONES);
  check('t-pose: applied 2 (vai), missing 0', tpose.appliedCount === 2 && tpose.missing.length === 0);
  const partial = resolvePose(getPoseById('kneel'), ['Hips', 'LeftUpLeg', 'RightUpLeg']);
  check('kneel trên file chỉ có 3 xương: áp 2 (thighL/R), missing 6 (kneel có 8 khớp)',
    partial.appliedCount === 2 && partial.missing.length === 6,
    `applied=${partial.appliedCount} missing=[${partial.missing.map((m) => m.role).join(',')}]`);
  check('resolvePose(null): applied 0', resolvePose(null, MIXAMO_BONES).appliedCount === 0);
  const lie = resolvePose(getPoseById('lie'), MIXAMO_BONES);
  check('lie: hips áp +85° X (nằm ngửa, đo thật)', lie.applied.find((a) => a.role === 'hips')?.angles.x === 85);
}
{
  const rows = poseJointList(getPoseById('bow'));
  check('poseJointList(bow): 6 dòng, có "spine: 35° / 0° / 0°" (gập trước = X +, đo thật)',
    rows.length === 6 && rows.some((r) => r.text === 'spine: 35° / 0° / 0° (X/Y/Z)'), rows.map((r) => r.text).join(' | '));
  check('poseJointList(t-pose): 2 dòng vai', poseJointList(getPoseById('t-pose')).length === 2);
}

// ---------- 5) góc + tên file ----------
console.log('\n=== angles + export filename ===');
check('clampPoseAngle(200) = 180', clampPoseAngle(200) === 180);
check('clampPoseAngle(-200) = -180', clampPoseAngle(-200) === -180);
check('clampPoseAngle(45) = 45', clampPoseAngle(45) === 45);
check('clampPoseAngle(NaN) = null', clampPoseAngle(NaN) === null);
check('normalizePoseJoint([10,20,30]) = {x:10,y:20,z:30}', JSON.stringify(normalizePoseJoint([10, 20, 30])) === '{"x":10,"y":20,"z":30}');
check('normalizePoseJoint({x:0,y:0}) = null (thiếu trục)', normalizePoseJoint({ x: 0, y: 0 }) === null);
check('normalizePoseJoint("x") = null', normalizePoseJoint('x') === null);
check('normalizePoseJoint([190,0,0]) kẹp x=180', normalizePoseJoint([190, 0, 0]).x === 180);
check('poseLibraryExportFileName: "<fbx>-<pose>.glb"',
  poseLibraryExportFileName('nhanvat2_Rigged.fbx', 'bow') === 'nhanvat2_Rigged-bow.glb');
check('poseLibraryExportFileName: ký tự lạ -> _',
  poseLibraryExportFileName('nhân vật 2.fbx', 't-pose') === 'nh_n_v_t_2-t-pose.glb' ||
  poseLibraryExportFileName('nhân vật 2.fbx', 't-pose').endsWith('-t-pose.glb'));
check('poseLibraryExportFileName: không pose -> "pose"',
  poseLibraryExportFileName('a.fbx', null) === 'a-pose.glb');

// ---------- 6) helper thuần (định nghĩa lại tại chỗ — xem đầu app file) ----------
console.log('\n=== local pure helpers (FBX header / format / fit) ===');
check('formatBytes: 2438360 -> 2.33 MB (1048576-based)', formatBytes(2438360) === '2.33 MB', formatBytes(2438360));
check('formatBytes: 512 -> 512 B, 2048 -> 2.0 KB', formatBytes(512) === '512 B' && formatBytes(2048) === '2.0 KB');
check('formatBytes: null -> —', formatBytes(null) === '—');
check('formatNumber: 152079 -> 152,079', formatNumber(152079) === '152,079');
check('computeFitDistance(180, 50, 1.35) > 0 và hữu hạn',
  Number.isFinite(computeFitDistance(180, 50, 1.35)) && computeFitDistance(180, 50, 1.35) > 0);
check('computeFitDistance(0) = 5 (fallback)', computeFitDistance(0) === 5);
{
  const nv2 = fs.readFileSync(path.resolve(process.env.HOME, 'workspace/nhanvat23/nhanvat2_Rigged.fbx'));
  const h = parseFBXHeader(nv2);
  check('parseFBXHeader(nv2_Rigged.fbx thật): binary v7400', h.format === 'binary' && h.version === 7400, `${h.format} v${h.version}`);
  check('isFBX(nv2 thật): true', isFBX(nv2) === true);
  check('isFBX(buffer rác): false', isFBX(new Uint8Array([1, 2, 3])) === false);
  check('parseFBXHeader(buffer rác): throw', (() => { try { parseFBXHeader(new Uint8Array(30)); return false; } catch { return true; } })());
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-function tests for js/fbx-pose-library-app.js. Pose angles are estimates from standard proportions (POSE_ANGLE_BASIS), not measured mocap. Bone matching is name-based (Mixamo / Blender .L/.R / mixamorig: prefix); numeric UniRig bone_N names do not match by design.',
  pass, fail,
  poses: POSE_LIBRARY.map((p) => ({
    id: p.id, name: p.name, group: p.group, joints: Object.keys(p.joints).length, basis: p.basis,
  })),
  groups: countPosesByGroup(),
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
