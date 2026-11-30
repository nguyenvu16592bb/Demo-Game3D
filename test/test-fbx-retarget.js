// test-fbx-retarget.js — test js/fbx-retarget-app.js + tools/fbx-retarget.html.
// 1) Pure helpers (chuẩn hóa tên xương Mixamo, bảng map theo tên, sửa tay,
//    đổi tên track clip, toán quaternion, tên file GLB xuất).
// 2) REAL FBX files in ~/workspace/nhanvat23 + ~/workspace/user/files
//    (READ-ONLY, never copied into the repo): scanFBXStacks() must find the
//    exact AnimationStack names + curve counts, the inline Model reader must
//    find the exact LimbNode bone lists, and buildBoneMap() on those REAL
//    lists must map 21/21 (100%) — nv2/nv3 Rigged_Anims (21 xương, tên trần)
//    sang file Mixamo 41 xương (tiền tố mixamorig:). Bone lists below were
//    measured from the files, not guessed.
// 3) Static checks on the page: import map y hệt mẫu gltf-viewer.html
//    (three@0.160.0 jsdelivr), đủ id điều khiển, app import đúng luồng hiện
//    có (mapping.js tĩnh, auto-rig.js CHỈ động trong trình duyệt,
//    ProgressBar + Viewer + FBXLoader + GLTFExporter), bước Apply tự viết
//    (retargetClipData) + ngưỡng 80%, ghi rõ chỉ xuất GLB.
// Writes test/test-fbx-retarget.json. Run: node test/test-fbx-retarget.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DISPLAY_FPS, formatBytes, formatTime, timeToFrame, frameToTime,
  frameCount, displayClipName, normalizeBoneName, splitTrackName,
  buildBoneMap, summarizeRoles, countTracksByBone, quatAngleDeg,
  quatToEulerDeg, classifyJointDelta, jointDeltaLabel, retargetClipData,
  retargetFileName, MEASURE_FRACTIONS, APPLY_MIN_COVERAGE,
} from '../js/fbx-retarget-app.js';
import { scanFBXStacks } from '../js/fbx-animation-player-app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.resolve(HERE, 'test-fbx-retarget.json');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const USERFILES = path.resolve(process.env.HOME, 'workspace/user/files');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function approx(a, b, eps = 1e-6) { return Math.abs(a - b) <= eps; }

// Real bone lists, measured from the files (see section 2 asserts).
const BONES_21 = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
const BONES_41 = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2', 'mixamorig:Neck', 'mixamorig:Head', 'mixamorig:HeadTop_End', 'mixamorig:LeftShoulder', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand', 'mixamorig:LeftHandThumb1', 'mixamorig:LeftHandThumb2', 'mixamorig:LeftHandThumb3', 'mixamorig:LeftHandThumb4', 'mixamorig:LeftHandIndex1', 'mixamorig:LeftHandIndex2', 'mixamorig:LeftHandIndex3', 'mixamorig:LeftHandIndex4', 'mixamorig:RightShoulder', 'mixamorig:RightArm', 'mixamorig:RightForeArm', 'mixamorig:RightHand', 'mixamorig:RightHandThumb1', 'mixamorig:RightHandThumb2', 'mixamorig:RightHandThumb3', 'mixamorig:RightHandThumb4', 'mixamorig:RightHandIndex1', 'mixamorig:RightHandIndex2', 'mixamorig:RightHandIndex3', 'mixamorig:RightHandIndex4', 'mixamorig:LeftUpLeg', 'mixamorig:LeftLeg', 'mixamorig:LeftFoot', 'mixamorig:LeftToeBase', 'mixamorig:LeftToe_End', 'mixamorig:RightUpLeg', 'mixamorig:RightLeg', 'mixamorig:RightFoot', 'mixamorig:RightToeBase', 'mixamorig:RightToe_End'];

// ---------- 1) pure unit tests ----------
console.log('=== pure helpers ===');
check('normalizeBoneName mixamorig:Hips -> Hips', normalizeBoneName('mixamorig:Hips') === 'Hips');
check('normalizeBoneName mixamorigHips (không hai chấm) -> Hips', normalizeBoneName('mixamorigHips') === 'Hips');
check('normalizeBoneName ModelmixamorigHips (FBXLoader thêm Model) -> Hips', normalizeBoneName('ModelmixamorigHips') === 'Hips');
check('normalizeBoneName Modelmixamorig:Hips -> Hips', normalizeBoneName('Modelmixamorig:Hips') === 'Hips');
check('normalizeBoneName Armature|Hips -> Hips', normalizeBoneName('Armature|Hips') === 'Hips');
check('normalizeBoneName Hips giữ nguyên', normalizeBoneName('Hips') === 'Hips');
check('normalizeBoneName LeftToeBase giữ nguyên (không lột hậu tố)', normalizeBoneName('LeftToeBase') === 'LeftToeBase');
check('normalizeBoneName rỗng/null -> \'\'', normalizeBoneName('') === '' && normalizeBoneName(null) === '' && normalizeBoneName(undefined) === '');
check('splitTrackName mixamorig:Hips.quaternion', (() => { const r = splitTrackName('mixamorig:Hips.quaternion'); return r.node === 'mixamorig:Hips' && r.prop === 'quaternion'; })());
check('splitTrackName Hips.position', (() => { const r = splitTrackName('Hips.position'); return r.node === 'Hips' && r.prop === 'position'; })());
check('splitTrackName không dấu chấm -> prop rỗng', (() => { const r = splitTrackName('Hips'); return r.node === 'Hips' && r.prop === ''; })());

{
  const m = buildBoneMap(BONES_21, BONES_41);
  check('buildBoneMap 21 -> 41: 21/21 (100%), không thiếu', m.mapped === 21 && m.total === 21 && m.coveragePct === 100 && m.missing.length === 0, m.summary || `${m.mapped}/${m.total}`);
  check('buildBoneMap 21 -> 41: Hips -> mixamorig:Hips, LeftToeBase -> mixamorig:LeftToeBase',
    m.map.Hips === 'mixamorig:Hips' && m.map.LeftToeBase === 'mixamorig:LeftToeBase' && m.map.Spine1 === 'mixamorig:Spine1');
  check('buildBoneMap: rows đủ 21, status matched hết', m.rows.length === 21 && m.rows.every((r) => r.status === 'matched'));
}
{
  const m = buildBoneMap(['Hips', 'Spine', 'LeftArm', 'BoneKhongCo'], BONES_41);
  check('buildBoneMap: xương lạ -> missing, ghi đúng tên, không bịa tên đích',
    m.mapped === 3 && m.total === 4 && m.coveragePct === 75 && m.missing.join(',') === 'BoneKhongCo' && m.map.BoneKhongCo === null);
  check('buildBoneMap rỗng -> 0/0, coverage 0 (không chia 0)', (() => { const e = buildBoneMap([], BONES_41); return e.mapped === 0 && e.total === 0 && e.coverage === 0 && e.coveragePct === 0; })());
}
{
  // Sửa tay 1 cặp lệch tên: nguồn 'LeftArm' bị map sai -> ép sang đích khác.
  const m = buildBoneMap(BONES_21, BONES_41, { LeftArm: 'mixamorig:LeftForeArm' });
  check('manual override: LeftArm -> mixamorig:LeftForeArm, status matched-manual, manualCount 1',
    m.map.LeftArm === 'mixamorig:LeftForeArm' && m.rows.find((r) => r.source === 'LeftArm').status === 'matched-manual' && m.manualCount === 1);
  const m2 = buildBoneMap(BONES_21, BONES_41, { LeftArm: null });
  check('manual override null: LeftArm tắt tay -> 20/21, status manual-off, missing gồm LeftArm',
    m2.mapped === 20 && m2.map.LeftArm === null && m2.missing.includes('LeftArm') && m2.rows.find((r) => r.source === 'LeftArm').status === 'manual-off');
  const m3 = buildBoneMap(BONES_21, BONES_41, { LeftArm: 'XuongKhongTonTai' });
  check('manual override tên đích không có trong file -> manual-invalid, ghi vào invalidOverrides, không đoán xương khác',
    m3.map.LeftArm === null && m3.rows.find((r) => r.source === 'LeftArm').status === 'manual-invalid' &&
    m3.invalidOverrides.length === 1 && m3.invalidOverrides[0].override === 'XuongKhongTonTai');
  const m4 = buildBoneMap(BONES_21, BONES_41, { XUONG_LẠ: 'mixamorig:Hips' });
  check('manual override cho xương nguồn không có -> bị bỏ qua (manualCount 0)',
    m4.manualCount === 0 && m4.mapped === 21);
}
{
  const r21 = summarizeRoles(BONES_21);
  check('summarizeRoles 21 xương: 23/23 vai trò, 4 shared (spine/spine2/chest/upperChest)',
    r21.mapped === 23 && r21.total === 23 && Object.keys(r21.shared).length === 4 &&
    r21.shared.spine === 'Spine' && r21.shared.spine2 === 'Spine1' && r21.shared.chest === 'Spine1' && r21.shared.upperChest === 'Spine1',
    r21.summary);
  const r41 = summarizeRoles(BONES_41);
  check('summarizeRoles 41 xương: 23/23 vai trò, 3 shared (spine/chest/upperChest)',
    r41.mapped === 23 && r41.total === 23 && Object.keys(r41.shared).length === 3 &&
    r41.shared.spine === 'mixamorig:Spine' && r41.shared.chest === 'mixamorig:Spine1' && r41.shared.upperChest === 'mixamorig:Spine2',
    r41.summary);
  const r0 = summarizeRoles([]);
  check('summarizeRoles []: 0/23, ready false', r0.mapped === 0 && r0.ready === false);
}
{
  const clip = {
    name: 'Armature|Attack', duration: 2.375,
    tracks: [
      { name: 'Hips.quaternion', times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] },
      { name: 'Hips.position', times: [0, 1], values: [0, 1, 0, 0, 1.1, 0] },
      { name: 'mixamorig:LeftArm.quaternion', times: [0], values: [0, 0, 0, 1] },
      { name: 'BoneKhongCo.quaternion', times: [0], values: [0, 0, 0, 1] },
      { name: 'LeftHand', times: [0], values: [0] },
    ],
  };
  const m = buildBoneMap(BONES_21, BONES_41);
  const r = retargetClipData(clip, m.map);
  check('retargetClipData: giữ 3 track, bỏ 2 (1 unmapped + 1 no-prop)',
    r.mappedTracks === 3 && r.droppedTracks === 2 && r.tracks.length === 3, `${r.mappedTracks} giữ / ${r.droppedTracks} bỏ`);
  check('retargetClipData: Hips.quaternion -> mixamorig:Hips.quaternion, Hips.position -> mixamorig:Hips.position',
    r.tracks[0].name === 'mixamorig:Hips.quaternion' && r.tracks[1].name === 'mixamorig:Hips.position');
  check('retargetClipData: tra cứu theo tên chuẩn hóa (track mixamorig:LeftArm -> mixamorig:LeftArm)',
    r.tracks[2].name === 'mixamorig:LeftArm.quaternion');
  check('retargetClipData: dropped ghi rõ node + lý do',
    r.dropped.some((d) => d.node === 'BoneKhongCo' && d.reason === 'unmapped') &&
    r.dropped.some((d) => d.node === 'LeftHand' && d.reason === 'no-prop'));
  check('retargetClipData: times/values giữ nguyên tham chiếu (không copy, không sửa)',
    r.tracks[0].times === clip.tracks[0].times && r.tracks[0].values === clip.tracks[0].values);
  check('retargetClipData: tên + duration giữ nguyên',
    r.name === 'Armature|Attack' && r.duration === 2.375);
  const e = retargetClipData({ name: 'X', duration: 0, tracks: [] }, m.map);
  check('retargetClipData clip rỗng -> 0 track, không crash', e.mappedTracks === 0 && e.droppedTracks === 0);
  const c = countTracksByBone(clip);
  check('countTracksByBone: Hips 2 track, mixamorig:LeftArm 1, BoneKhongCo 1',
    c.Hips === 2 && c['mixamorig:LeftArm'] === 1 && c.BoneKhongCo === 1);
}
check('quatAngleDeg: cùng quat -> 0°, ngược w -> 0° (dấu quat không đổi hướng)',
  approx(quatAngleDeg({ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0, w: 1 }), 0) &&
  approx(quatAngleDeg({ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0, w: -1 }), 0));
check('quatAngleDeg: xoay Y 90° -> 90°',
  approx(quatAngleDeg({ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }), 90, 1e-4));
{
  const e = quatToEulerDeg({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 });
  check('quatToEulerDeg: xoay Y 90° -> (0, 90, 0)', approx(e.y, 90, 1e-4) && approx(e.x, 0, 1e-4) && approx(e.z, 0, 1e-4));
}
check('classifyJointDelta: 0/5 ok, 5.1/15 warn, 15.1 bad; NaN bad',
  classifyJointDelta(0) === 'ok' && classifyJointDelta(5) === 'ok' &&
  classifyJointDelta(5.1) === 'warn' && classifyJointDelta(15) === 'warn' &&
  classifyJointDelta(15.1) === 'bad' && classifyJointDelta(NaN) === 'bad');
check('jointDeltaLabel: 3 -> Khớp tốt, 10 -> Lệch nhẹ, 30 -> Chênh lớn',
  jointDeltaLabel(3) === 'Khớp tốt' && /Lệch nhẹ/.test(jointDeltaLabel(10)) && /Chênh lớn/.test(jointDeltaLabel(30)));
check('displayClipName Armature|Attack -> Attack', displayClipName('Armature|Attack\0\u0001AnimStack') === 'Attack');
check('displayClipName mixamo.com -> mixamo.com', displayClipName('mixamo.com\0\u0001AnimStack') === 'mixamo.com');
check('displayClipName rỗng -> Clip không tên', displayClipName('') === 'Clip không tên');
check('formatTime 0 -> 0:00.0, 65.25 -> 1:05.3', formatTime(0) === '0:00.0' && formatTime(65.25) === '1:05.3');
check('formatBytes 2438360 -> 2.33 MB (÷1048576)', formatBytes(2438360) === '2.33 MB');
check('timeToFrame/frameToTime/frameCount @30fps: 1s -> 30 khung',
  timeToFrame(1) === 30 && frameToTime(30) === 1 && frameCount(2.375) === 71 && DISPLAY_FPS === 30);
check('MEASURE_FRACTIONS = 25/50/75%', MEASURE_FRACTIONS.join(',') === '0.25,0.5,0.75');
check('APPLY_MIN_COVERAGE = 0.8 (giống validation js/retarget.js)', APPLY_MIN_COVERAGE === 0.8);
check('retargetFileName: tên đích + clip, ký tự lạ -> -',
  retargetFileName('nhanvat2_1_mixamo_202228-28230600.fbx', 'Attack') === 'nhanvat2_1_mixamo_202228-28230600-retarget-Attack.glb');
check('retargetFileName: clip có khoảng trắng -> -',
  retargetFileName('model.fbx', 'My Clip 1') === 'model-retarget-My-Clip-1.glb');

// ---------- inline Model (bone) reader for binary FBX ----------
// Chỉ đọc tên Model + type (LimbNode) — cùng cách đi node với scanFBXStacks.
function readFBXModels(filePath) {
  const buf = fs.readFileSync(filePath);
  const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const version = dv.getUint32(23, true);
  const is64 = version >= 7500;
  const hs = is64 ? 24 : 12;
  const dec = new TextDecoder('utf-8');
  const models = [];
  let guard = 0;
  const readUint = (off, b) => (b === 8 ? Number(dv.getBigUint64(off, true)) : b === 4 ? dv.getUint32(off, true) : dv.getUint8(off));
  function readProp(off) {
    const t = String.fromCharCode(u8[off]); off += 1;
    switch (t) {
      case 'S': { const len = dv.getUint32(off, true); off += 4; return [dec.decode(u8.subarray(off, off + len)), off + len]; }
      case 'I': return [dv.getInt32(off, true), off + 4];
      case 'L': return [Number(dv.getBigInt64(off, true)), off + 8];
      case 'F': return [dv.getFloat32(off, true), off + 4];
      case 'D': return [dv.getFloat64(off, true), off + 8];
      case 'Y': return [dv.getInt16(off, true), off + 2];
      case 'C': return [u8[off] !== 0, off + 1];
      case 'R': { const len = dv.getUint32(off, true); off += 4; return [null, off + len]; }
      case 'f': case 'd': case 'l': case 'i': case 'b': { off += 8; const cl = dv.getUint32(off, true); off += 4; return [null, off + cl]; }
      default: throw new Error('kiểu property không nhận ra: ' + t);
    }
  }
  function readNode(off) {
    if (++guard > 300000) throw new Error('quá nhiều node');
    const endOff = readUint(off, is64 ? 8 : 4);
    if (endOff === 0) return null;
    const numProps = readUint(off + (is64 ? 8 : 4), is64 ? 8 : 4);
    const propLen = readUint(off + (is64 ? 16 : 8), is64 ? 8 : 4);
    const nameLen = u8[off + hs];
    const name = dec.decode(u8.subarray(off + hs + 1, off + hs + 1 + nameLen));
    let p = off + hs + 1 + nameLen;
    const props = [];
    for (let i = 0; i < numProps; i++) { const [v, n] = readProp(p); props.push(v); p = n; }
    if (name === 'Model') models.push({ name: String(props[1]).split('\0')[0], type: props[2] });
    p = off + hs + 1 + nameLen + propLen;
    while (p < endOff) { const ce = readNode(p); if (ce === null) break; p = ce; }
    return endOff;
  }
  let off = 27;
  while (off < u8.length - 13) { const n = readNode(off); if (n === null) break; off = n; }
  return models;
}

// ---------- 2) real FBX files (read-only) ----------
console.log('\n=== real FBX files (stacks + bone lists + map 21->41) ===');
const FILES = {
  nv2Anims: {
    path: path.join(NV2, 'nhanvat2_Rigged_Anims.fbx'),
    stacks: ['Armature|Attack\0\u0001AnimStack', 'Armature|Idle\0\u0001AnimStack', 'Armature|Run\0\u0001AnimStack'],
    displayNames: ['Attack', 'Idle', 'Run'], curves: 594, curveNodes: 198, bones: BONES_21,
  },
  nv3Anims: {
    path: path.join(NV2, 'nhanvat3_Rigged_Anims.fbx'),
    stacks: ['Armature|Attack\0\u0001AnimStack', 'Armature|Idle\0\u0001AnimStack', 'Armature|Run\0\u0001AnimStack'],
    displayNames: ['Attack', 'Idle', 'Run'], curves: 594, curveNodes: 198, bones: BONES_21,
  },
  mixamoTarget: {
    path: path.join(USERFILES, 'nhanvat2_1_mixamo_202228-28230600.fbx'),
    stacks: ['mixamo.com\0\u0001AnimStack'], displayNames: ['mixamo.com'],
    curves: 207, curveNodes: 43, bones: BONES_41,
  },
  thieulam: {
    path: path.join(USERFILES, 'thieulam-Mixamo.fbx'),
    stacks: ['mixamo.com\0\u0001AnimStack'], displayNames: ['mixamo.com'],
    curves: 207, curveNodes: 43, bones: BONES_41,
  },
};
const inventory = {};
for (const [key, spec] of Object.entries(FILES)) {
  const buf = fs.readFileSync(spec.path);
  const r = scanFBXStacks(buf);
  check(`${key} ${path.basename(spec.path)}: ${spec.stacks.length} AnimationStack đúng tên`,
    r.stackCount === spec.stacks.length && r.stacks.map((s) => s.name).join('|') === spec.stacks.join('|'),
    r.stacks.map((s) => s.name).join(', ') || '(không có)');
  check(`${key}: tên hiển thị ${spec.displayNames.join(' / ')}`,
    r.stacks.map((s) => s.displayName).join('|') === spec.displayNames.join('|'));
  check(`${key}: ${spec.curves} AnimationCurve, ${spec.curveNodes} AnimationCurveNode`,
    r.animationCurveCount === spec.curves && r.animationCurveNodeCount === spec.curveNodes,
    `${r.animationCurveCount} curves, ${r.animationCurveNodeCount} curveNodes`);
  const models = readFBXModels(spec.path);
  const bones = models.filter((m) => m.type === 'LimbNode').map((m) => m.name);
  check(`${key}: ${spec.bones.length} xương LimbNode, đúng tên từng xương (thứ tự trong file)`,
    bones.length === spec.bones.length && bones.join('|') === spec.bones.join('|'),
    `${bones.length} xương: ${bones.slice(0, 3).join(', ')}…`);
  inventory[key] = {
    file: path.basename(spec.path), bytes: buf.length, version: r.version,
    stacks: r.stacks.map((s) => s.name), displayNames: r.stacks.map((s) => s.displayName),
    animationCurveCount: r.animationCurveCount, animationCurveNodeCount: r.animationCurveNodeCount,
    modelCount: r.modelCount, bones,
  };
}
{
  // Map thật: clip nguồn nv2 (21 xương tên trần) -> đích Mixamo (41 xương).
  const m = buildBoneMap(inventory.nv2Anims.bones, inventory.mixamoTarget.bones);
  check('REAL nv2 -> mixamo target: 21/21 (100%), thiếu 0 — đủ ngưỡng Apply 80%',
    m.mapped === 21 && m.total === 21 && m.coverage >= APPLY_MIN_COVERAGE && m.missing.length === 0);
  const m3 = buildBoneMap(inventory.nv3Anims.bones, inventory.thieulam.bones);
  check('REAL nv3 -> thieulam: 21/21 (100%), thiếu 0',
    m3.mapped === 21 && m3.total === 21 && m3.missing.length === 0);
  const same = buildBoneMap(inventory.mixamoTarget.bones, inventory.mixamoTarget.bones);
  check('REAL mixamo -> chính nó: 41/41 (100%) — chế độ "dùng clip trong chính file đích"',
    same.mapped === 41 && same.total === 41);
  const back = buildBoneMap(inventory.mixamoTarget.bones, inventory.nv2Anims.bones);
  check('REAL mixamo 41 -> nv2 21: chỉ 21/41 map được (20 xương tay/ngón + _End thiếu — ghi rõ, không bịa)',
    back.mapped === 21 && back.total === 41 && back.missing.length === 20 &&
    back.missing.includes('mixamorig:LeftHandThumb1') && back.missing.includes('mixamorig:HeadTop_End'),
    `thiếu: ${back.missing.slice(0, 4).join(', ')}…`);
  // Retarget clip thật (dạng plain): 21 track xương nv2 -> 21 track Mixamo.
  const plainClip = {
    name: 'Armature|Run', duration: 2.375,
    tracks: inventory.nv2Anims.bones.flatMap((b) => [
      { name: `${b}.quaternion`, times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] },
      { name: `${b}.position`, times: [0, 1], values: [0, 0, 0, 0, 0, 0] },
    ]),
  };
  const rr = retargetClipData(plainClip, m.map);
  check('REAL retargetClipData nv2 Run (42 track): giữ 42, bỏ 0, track đầu -> mixamorig:Hips.quaternion',
    rr.mappedTracks === 42 && rr.droppedTracks === 0 && rr.tracks[0].name === 'mixamorig:Hips.quaternion' &&
    rr.tracks[1].name === 'mixamorig:Hips.position');
}

// ---------- 3) static checks: page + app ----------
console.log('\n=== static checks: tools/fbx-retarget.html + js/fbx-retarget-app.js ===');
const html = fs.readFileSync(path.join(REPO, 'tools/fbx-retarget.html'), 'utf8');
const appJs = fs.readFileSync(path.join(REPO, 'js/fbx-retarget-app.js'), 'utf8');
const gltfHtml = fs.readFileSync(path.join(REPO, 'tools/gltf-viewer.html'), 'utf8');
function importMapBlock(text) {
  const m = text.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  return m ? m[1].trim() : '';
}
check('import map của trang MỚI y hệt mẫu gltf-viewer.html (dòng 8-11)',
  importMapBlock(html) === importMapBlock(gltfHtml), importMapBlock(html).replace(/\s+/g, ' '));
check('import map: three@0.160.0 qua cdn.jsdelivr.net (build/three.module.js)',
  html.includes('"three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"'));
check('import map: three/addons/ -> examples/jsm/ cùng bản 0.160.0',
  html.includes('"three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"'));
check('trang nạp đúng module app mới',
  html.includes('<script type="module" src="../js/fbx-retarget-app.js"></script>'));
check('trang KHÔNG import trần three (mọi import three đều qua import map)',
  !/from\s+['"]three['"]/.test(html) && !/import\(['"]three['"]\)/.test(html));
const REQUIRED_IDS = ['file-target-input', 'file-source-input', 'btn-import-target', 'btn-import-target2',
  'btn-import-target3', 'btn-import-source', 'btn-what', 'what-box', 'char-status', 'viewport',
  'empty-state', 'opt-use-target-clips', 'target-info', 'source-info', 'clip-list', 'clip-count',
  'btn-apply', 'btn-reset-map', 'btn-measure', 'btn-export-glb', 'btn-play', 'btn-stop', 'seek',
  'time-label', 'frame-label', 'speed-select', 'opt-loop', 'opt-grid', 'btn-wire2', 'btn-skeleton2',
  'btn-fit', 'btn-reset-view', 'map-summary', 'map-missing', 'map-rows', 'angle-summary', 'angle-rows',
  'bone-rows', 'bone-moving-count', 'results', 'progress-box', 'steps', 'next-label', 'toast'];
for (const id of REQUIRED_IDS) {
  const count = (html.match(new RegExp(`id="${id}"`, 'g')) || []).length;
  check(`HTML: id="${id}" xuất hiện đúng 1 lần`, count === 1, `tìm thấy ${count}`);
}
check('HTML: 6 bước quy trình (đích, nguồn, mapping, Apply, phát+đo, xuất GLB)',
  (html.match(/<span class="step/g) || []).length === 6);
check('HTML: tốc độ 0.25x/0.5x/1x/2x đủ 4 lựa chọn, mặc định 1x',
  ['value="0.25"', 'value="0.5"', 'value="1" selected', 'value="2"'].every((s) => html.includes(s)));
check('HTML: seek là range slider tua timeline',
  /<input type="range" id="seek"/.test(html));
check('HTML: nói rõ không rig lại + chỉ xuất GLB (không xuất FBX trực tiếp)',
  html.includes('KHÔNG rig lại') && html.includes('không xuất FBX trực tiếp'));
check('app: import tĩnh mapping.js (luồng mapping hiện có) — autoMapWithFallbacks + ROLES',
  /import \{ autoMapWithFallbacks, ROLES \} from '\.\/mapping\.js';/.test(appJs));
check('app: KHÔNG import tĩnh auto-rig.js (browser-only, import THREE) — chỉ import động trong trình duyệt',
  !/^import .* from '\.\/auto-rig\.js';/m.test(appJs) && appJs.includes("await import('./auto-rig.js')"));
check('app: dùng measureBoneRotation của auto-rig.js làm kiểm smoke sau Apply',
  appJs.includes('measureBoneRotation') && appJs.includes("measureBoneRotation(target.fbx, bone, 'x', 30)"));
check('app: import FBXLoader + GLTFExporter từ three/addons',
  appJs.includes("import('three/addons/loaders/FBXLoader.js')") &&
  appJs.includes("import('three/addons/exporters/GLTFExporter.js')"));
check('app: dùng Viewer (không tạo OrbitControls riêng — Viewer đã có)',
  appJs.includes("import('./viewer.js')") && !appJs.includes('OrbitControls'));
check('app: KHÔNG dùng viewer.play() procedural (trang này chỉ phát clip đã gắn)',
  !appJs.includes('viewer.play('));
check('app: Apply dùng retargetClipData (map tên + copy track) + ngưỡng 80%',
  appJs.includes('retargetClipData(plain, boneMapResult.map)') && appJs.includes('animCoverage < APPLY_MIN_COVERAGE'));
check('app: CHỐNG DỒN TƯ THẾ — Apply dừng action cũ + viewer.resetPose() trước khi tạo action mới',
  appJs.includes('viewer.resetPose()') && appJs.includes('target.mixer.stopAllAction()'));
check('app: đo góc trước/sau dùng summarizeRoles + quatAngleDeg + classifyJointDelta',
  appJs.includes('summarizeRoles(source.bones') && appJs.includes('quatAngleDeg(sQuats[k], tq)') &&
  appJs.includes('classifyJointDelta(maxDelta)'));
check('app: xuất GLB qua GLTFExporter (binary + animations) + tên file retargetFileName',
  appJs.includes('exporter.parse(target.fbx, resolve, reject, { binary: true, animations: [retargetedClip] })') &&
  appJs.includes('retargetFileName(target.file.name'));
// HỒI QUY (2026-11-30): FBXLoader r160 KHÔNG có parseAsync (chỉ
// GLTFLoader/GLTFExporter mới có) — gọi loader.parseAsync() ném
// "TypeError: loader.parseAsync is not a function" và không nạp được
// file FBX nào; parse() trả về THREE.Group trực tiếp, KHÔNG phải
// {scene} như GLTFLoader, nên target.fbx.scene / source.fbx.scene
// đều là undefined. Mẫu: test/test-fbx-animation-player.js dòng ~299-312.
check('app: HỒI QUY parseAsync — KHÔNG gọi loader.parseAsync (r160 không có)',
  !appJs.includes('loader.parseAsync'));
check('app: HỒI QUY parseAsync — nạp FBX bằng loader.parse(buf, \'\') đồng bộ, cả 2 chỗ (đích + nguồn)',
  (appJs.match(/const fbx = loader\.parse\(buf, ''\);/g) || []).length === 2);
check('app: HỒI QUY fbx.scene — KHÔNG còn fbx.scene / target.fbx.scene / source.fbx.scene (parse trả về Group trực tiếp)',
  !appJs.includes('fbx.scene') && !appJs.includes('target.fbx.scene') && !appJs.includes('source.fbx.scene'));
check('app: HỒI QUY fbx.scene — setObject + AnimationMixer + traverse + clips dùng fbx (Group) trực tiếp',
  appJs.includes('viewer.setObject(fbx);') && appJs.includes('new THREE.AnimationMixer(fbx)') &&
  appJs.includes('fbx.traverse(') && appJs.includes('target.fbx.traverse(') &&
  appJs.includes('clips: fbx.animations || []') && appJs.includes('measureBoneRotation(target.fbx, bone,') &&
  appJs.includes('exporter.parse(target.fbx, resolve, reject,'));
check('app: ProgressBar có Hủy thật (signal.aborted kiểm giữa các bước Apply/nạp/xuất)',
  appJs.includes('bar.start(4,') && appJs.includes('bar.signal.aborted') && appJs.includes('cancellable: true'));
check('app: phát clip đã gắn dùng AnimationMixer + clipAction + mixer.update(0) khi tua',
  appJs.includes('new THREE.AnimationMixer') && appJs.includes('target.mixer.clipAction(retargetedClip)') &&
  appJs.includes('target.mixer.update(0)'));
check('app: KHÔNG sửa / KHÔNG ghi đè file gốc — không có fetch POST / PUT tới GitHub',
  !/fetch\(.*(api\.github\.com|method: 'POST'|method: 'PUT')/.test(appJs));

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Read-only test on real FBX files (no files copied into the repo). Stack names + curve counts come from scanFBXStacks() (js/fbx-animation-player-app.js); LimbNode bone lists come from the inline Model reader in this file. Grounded: nv2/nv3 Rigged_Anims.fbx have 21 plain-named bones + 3 clips (Attack/Idle/Run, 594 curves); nhanvat2_1_mixamo_202228-28230600.fbx + thieulam-Mixamo.fbx have 41 mixamorig: bones + 1 mixamo.com stack (207 curves). buildBoneMap() maps 21/21 (100%) nv2->Mixamo target; reverse 41->21 maps only 21/41 (20 finger/_End bones honestly missing).',
  inventory,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
