// test-model-optimizer-integration.js — test TÍCH HỢP (b4, 2026-12-01) cho
// tools/model-optimizer.html + js/model-optimizer-app.js sau khi nối 3 module:
//   js/model-optimizer-fbx.js (phân tích FBX, đã inline hàm thuần — KHÔNG còn
//     import 3 module boot app khác), js/model-optimizer-anim.js (tối ưu clip),
//   js/model-optimizer-mesh.js (phần/tile, xương không dùng, texture, biến dạng).
// Chỉ test logic NỐI (pure, chạy dưới Node): chuyển đổi THREE clip <-> clip
// anim, preset, skeleton info, gộp report AutoClaw, quyết định xuất (giữ rig),
// dọn xương (plan + remap), kiểm biến dạng, lệch mesh, i18n MODEL-OPT, ID
// HTML mới. Phần trình duyệt thật (load file, export GLB, downscaleTexture
// bằng canvas) kiểm trong probe ~/workspace/model-optimizer-test/b4-integration/.
// Writes test/test-model-optimizer-integration.json.
// Run: node test/test-model-optimizer-integration.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  threeClipToAnimClip, animClipToTrackData, animPreset, ANIM_PRESETS,
  buildSkeletonInfo, collectSkinArrays, planBoneRemoval, poseMapFromObject,
  measureMeshDeviationMm, decideExportMode, mergeAnimReports,
  reparentRemovedBones, skeletonBoneNames, filterSkeletonBones,
  dropInvalidTextures, restoreInvalidTextures, isValidTextureImage,
  decimateTarget,
  mergeMeshes, quantizePositions, optimizeStats, extOf, MAX_BYTES,
} from '../js/model-optimizer-app.js';
import {
  optimizeClipAutoClaw, measureClip, DEFAULT_TOLERANCES,
} from '../js/model-optimizer-anim.js';
import {
  findUnusedBones, cleanupZeroWeights, textureDownscalePlan,
  checkDeformationAfterOptimize, DEFORM_DEG, MESH_DEFORM_MM,
} from '../js/model-optimizer-mesh.js';
import {
  analyzeFBX, estimateFBXPartSizes, BLENDER_EXPORT_INTERFACE, remapSkinIndices,
} from '../js/model-optimizer-fbx.js';
import { t } from '../js/i18n.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');
const OUT = path.join(DIR, 'test-model-optimizer-integration.json');
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- fake helpers ----------
function quatZ(deg) {
  const a = (deg * Math.PI / 180) / 2;
  return [0, 0, Math.sin(a), Math.cos(a)];
}
// Fake THREE clip: 1 xương tay xoay sin (quat) + Hips dịch chuyển, 61 keys/2s.
function fakeWalkClip() {
  const times = [];
  const rot = [];
  const pos = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 30;
    times.push(t);
    rot.push(...quatZ(20 * Math.sin(t * Math.PI)));
    pos.push(0, 0.05 * Math.sin(t * Math.PI * 2), 0);
  }
  return {
    name: 'Walk', duration: 2,
    tracks: [
      { name: 'mixamorig:LeftArm.quaternion', times: [...times], values: [...rot] },
      { name: 'Hips.position', times: [...times], values: [...pos] },
      { name: 'Head.morphTargetInfluences[0]', times: [0, 1], values: [0, 0] },
    ],
  };
}
function fakeObject() {
  // Cây giả kiểu THREE: traverse + isBone/isSkinnedMesh/isMesh.
  const mkBone = (name, parent, pos, rot) => ({
    name, isBone: true, parent,
    position: { x: pos[0], y: pos[1], z: pos[2] },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    rotation: { x: rot[0], y: rot[1], z: rot[2] },
    children: [],
  });
  const root = mkBone('Root', null, [0, 0, 0], [0, 0, 0]);
  const hips = mkBone('Hips', root, [0, 1.0, 0], [0, 0, 0]);
  const arm = mkBone('mixamorig:LeftArm', hips, [0.2, 0.4, 0], [0, 0, 0]);
  const hand = mkBone('mixamorig:LeftHand', arm, [0.25, 0, 0], [0, 0, 0]);
  const extra = mkBone('Extra_L', hips, [0.1, 0.1, 0], [0, 0, 0]);
  root.children = [hips]; hips.children = [arm, extra]; arm.children = [hand];
  const skinned = {
    name: 'Body', isSkinnedMesh: true, isMesh: true,
    geometry: {
      attributes: {
        position: { array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), count: 3 },
        skinIndex: { array: new Uint16Array([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]) },
        skinWeight: { array: new Float32Array([0.5, 0.5, 0, 0, 1, 0, 0, 0, 0.25, 0.25, 0.25, 0]) },
      },
      index: { array: new Uint16Array([0, 1, 2]), count: 3 },
    },
    skeleton: { bones: [root, hips, arm, hand, extra] },
    material: null,
    children: [],
  };
  const all = [root, hips, arm, hand, extra, skinned];
  const traverseObj = {
    children: [root, skinned],
    traverse(fn) { for (const o of all) fn(o); },
    animations: [],
  };
  return { traverseObj, bones: [root, hips, arm, hand, extra] };
}

// ---------- 1) THREE clip <-> anim clip ----------
console.log('\n=== 1) threeClipToAnimClip / animClipToTrackData ===');
{
  const anim = threeClipToAnimClip(fakeWalkClip());
  check('chuyển được 2 track (quat + position), bỏ 1 track morph',
    anim.tracks.length === 2 && anim.skippedMorphTracks === 1, `tracks=${anim.tracks.length} skipped=${anim.skippedMorphTracks}`);
  check('track xoay: bone=mixamorig:LeftArm, axis=rotation, unit=quat',
    anim.tracks[0].bone === 'mixamorig:LeftArm' && anim.tracks[0].axis === 'rotation' && anim.tracks[0].unit === 'quat');
  check('track vị trí: bone=Hips, axis=translation, unit=m',
    anim.tracks[1].bone === 'Hips' && anim.tracks[1].axis === 'translation' && anim.tracks[1].unit === 'm');
  check('fps ước tính 30 từ khoảng key', anim.fps === 30, `fps=${anim.fps}`);
  check('duration giữ 2s', anim.duration === 2);
  const td = animClipToTrackData(anim);
  check('animClipToTrackData: 2 track, tên/kind đúng',
    td.length === 2 && td[0].name === 'mixamorig:LeftArm.quaternion' && td[0].kind === 'quaternion'
    && td[1].name === 'Hips.position' && td[1].kind === 'vector');
  check('round-trip: times/values giữ nguyên',
    td[0].times.length === 61 && td[0].values.length === 244 && td[1].values.length === 183);
  results.clipConvert = { tracks: anim.tracks.length, skippedMorph: anim.skippedMorphTracks, fps: anim.fps };
}

// ---------- 2) preset ----------
console.log('\n=== 2) preset animation ===');
{
  check('balanced = ngưỡng mặc định module anim (0,5°/1mm/24fps/16bit)',
    ANIM_PRESETS.balanced.rotTolDeg === DEFAULT_TOLERANCES.rotTolDeg
    && ANIM_PRESETS.balanced.posTolMm === DEFAULT_TOLERANCES.posTolMm
    && ANIM_PRESETS.balanced.targetFps === DEFAULT_TOLERANCES.targetFps
    && ANIM_PRESETS.balanced.rotBits === DEFAULT_TOLERANCES.rotBits);
  check('light/strong khác balanced', ANIM_PRESETS.light.rotTolDeg < 0.5 && ANIM_PRESETS.strong.rotTolDeg > 0.5);
  check('animPreset lạ rơi về balanced', animPreset('nope').rotTolDeg === 0.5);
  check('animPreset trả bản sao (sửa không đổi gốc)',
    (() => { const p = animPreset('balanced'); p.rotTolDeg = 9; return ANIM_PRESETS.balanced.rotTolDeg === 0.5; })());
}

// ---------- 3) skeleton info + FK cổ tay ----------
console.log('\n=== 3) buildSkeletonInfo ===');
{
  const { traverseObj } = fakeObject();
  const info = buildSkeletonInfo(traverseObj);
  check('tìm đủ 5 xương', info.bones.length === 5, `got ${info.bones.length}`);
  check('cha của LeftHand là LeftArm', info.bones.find((b) => b.name === 'mixamorig:LeftHand').parent === 'mixamorig:LeftArm');
  check('restOffset Hips = [0,1,0]', JSON.stringify(info.bones.find((b) => b.name === 'Hips').restOffset) === '[0,1,0]');
  check('wristBones nhận mixamorig:LeftHand (tên Mixamo)', info.wristBones.includes('mixamorig:LeftHand'), `got ${JSON.stringify(info.wristBones)}`);
  const m = measureClip(threeClipToAnimClip(fakeWalkClip()), info);
  check('measureClip FK: cổ tay đi được > 0 (tay xoay sin 20°)',
    m.wristTravelM != null && m.wristTravelM > 0.1, `wristTravelM=${m.wristTravelM}`);
  check('measureClip: maxJointRangeDeg ≈ 20°', Math.abs(m.maxJointRangeDeg - 20) < 0.6, `got ${m.maxJointRangeDeg}`);
  results.skeleton = { bones: info.bones.length, wristBones: info.wristBones, wristTravelM: m.wristTravelM };
}

// ---------- 3b) wrist heuristic với tên đã sanitize (GLTF/FBXLoader) ----------
console.log('\n=== 3b) buildSkeletonInfo — tên xương sau sanitize ===');
{
  // GLTFLoader/FBXLoader sanitize tên node lúc nạp: 'Hand.L' -> 'HandL',
  // 'mixamorig:LeftHand' -> 'mixamorigLeftHand'. Heuristic phải nhận cả
  // hai dạng, nếu không wristTravelM null oan (bug gặp ở probe boss1).
  const mk = (name, parent) => ({
    name, isBone: true, parent: parent || null,
    position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, children: [],
  });
  const root = mk('Hips', null);
  const names = ['HandL', 'HandR', 'mixamorigLeftHand', 'wrist_R', 'bone_9', 'ShoulderL', 'LeftWrist'];
  const bones = names.map((n) => mk(n, root));
  const obj = { traverse(fn) { fn(root); bones.forEach(fn); } };
  const info = buildSkeletonInfo(obj);
  check("wristBones nhận 'HandL'/'HandR' (dạng sanitize của Hand.L/Hand.R)",
    info.wristBones.includes('HandL') && info.wristBones.includes('HandR'),
    `got ${JSON.stringify(info.wristBones)}`);
  check("wristBones nhận 'mixamorigLeftHand' (sanitize bỏ dấu ':')",
    info.wristBones.includes('mixamorigLeftHand'));
  check("wristBones nhận 'wrist_R' và 'LeftWrist'",
    info.wristBones.includes('wrist_R') && info.wristBones.includes('LeftWrist'));
  check("không nhận nhầm 'bone_9' / 'ShoulderL'",
    !info.wristBones.includes('bone_9') && !info.wristBones.includes('ShoulderL'));
  results.skeletonSanitized = { wristBones: info.wristBones };
}

// ---------- 4) tối ưu clip + gộp report (AutoClaw) ----------
console.log('\n=== 4) optimizeClipAutoClaw + mergeAnimReports ===');
{
  const { traverseObj } = fakeObject();
  const info = buildSkeletonInfo(traverseObj);
  const anim = threeClipToAnimClip(fakeWalkClip());
  const { clip, report } = optimizeClipAutoClaw(anim, info, {}, { ...animPreset('balanced') });
  check('tối ưu giảm keys', report.final.keys < report.baseline.keys,
    `${report.baseline.keys} -> ${report.final.keys}`);
  check('4 bước đều có trong report', report.steps.length === 4
    && report.steps.map((s) => s.name).join(',') === 'dropConstantTracks,reduceKeyframes,resampleClip,quantizeClip');
  check('mọi bước pass hoặc rollback có lý do',
    report.steps.every((s) => s.passed || (!s.passed && s.rolledBack && s.reason.length > 0)));
  check('lệch khớp tối đa trong cổng 0,5°',
    report.steps.every((s) => s.maxJointDevDeg <= 0.5), `worst=${Math.max(...report.steps.map((s) => s.maxJointDevDeg))}`);
  const merged = mergeAnimReports([{ name: 'Walk', report }, { name: 'Walk2', report }]);
  check('merge: cộng keys/bytes 2 clip', merged.keysBefore === report.baseline.keys * 2 && merged.clips.length === 2);
  check('merge: keysReductionPct đúng công thức',
    Math.abs(merged.keysReductionPct - ((report.baseline.keys - report.final.keys) / report.baseline.keys) * 100) < 0.01);
  check('merge: rollback count cộng dồn',
    merged.rolledBackSteps === report.steps.filter((s) => s.rolledBack).length * 2);
  check('merge: giữ cổ tay trước/sau từng clip (wristTravelBeforeM/AfterM)',
    merged.clips[0].wristTravelBeforeM === report.baseline.wristTravelM
    && merged.clips[0].wristTravelAfterM === report.final.wristTravelM);
  // Aggregate worst CHỈ tính bước PASS: bước resample bị rollback với
  // sai số lớn (vd 39,7° ở nv2) là phương án đã loại, không phải sai số
  // của clip xuất ra — tính cả nó sẽ báo "vượt cổng" oan.
  const mergedRb = mergeAnimReports([{
    name: 'X',
    report: {
      baseline: { keys: 100, bytesEst: 1000 },
      final: { keys: 50, bytesEst: 500 },
      steps: [
        { name: 'reduceKeyframes', passed: true, rolledBack: false, reason: '', keysBefore: 100, keysAfter: 50, maxErrDeg: 0.4, maxErrMm: 0.5, maxJointDevDeg: 0.3 },
        { name: 'resampleClip', passed: false, rolledBack: true, reason: 'maxErr 39.7° > 0.5°', keysBefore: 50, keysAfter: 50, maxErrDeg: 39.7, maxErrMm: 9, maxJointDevDeg: 0.856 },
      ],
    },
  }]);
  check('merge: worstErrDeg/worstJointDevDeg KHÔNG tính bước bị rollback (0,4°/0,3°, không phải 39,7°/0,856°)',
    mergedRb.worstErrDeg === 0.4 && mergedRb.worstJointDevDeg === 0.3,
    `got worstErrDeg=${mergedRb.worstErrDeg} worstJointDevDeg=${mergedRb.worstJointDevDeg}`);
  check('merge: vẫn đếm bước rollback = 1',
    mergedRb.rolledBackSteps === 1);
  results.animOptimize = {
    keysBefore: report.baseline.keys, keysAfter: report.final.keys,
    bytesBefore: report.baseline.bytesEst, bytesAfter: report.final.bytesEst,
    steps: report.steps.map((s) => ({ name: s.name, passed: s.passed, reason: s.reason })),
  };
}

// ---------- 5) xương không dùng + plan bỏ + remap ----------
console.log('\n=== 5) findUnusedBones + planBoneRemoval + remapSkinIndices ===');
{
  const { traverseObj } = fakeObject();
  const skin = collectSkinArrays(traverseObj);
  check('collectSkinArrays: 3 đỉnh × 4 slot = 12 joints/weights, jointCount=5',
    skin.joints.length === 12 && skin.weights.length === 12 && skin.jointCount === 5);
  const boneNames = ['Root', 'Hips', 'mixamorig:LeftArm', 'mixamorig:LeftHand', 'Extra_L'];
  const clips = [{ name: 'Walk', tracks: ['mixamorig:LeftArm', 'Hips'] }];
  const res = findUnusedBones(boneNames, clips, { joints: skin.joints, weights: skin.weights, jointCount: 5 });
  check('xương không dùng = LeftHand + Extra_L (không track, weight 0)',
    res.unused.length === 2 && res.unused.map((u) => u.bone).sort().join(',') === 'Extra_L,mixamorig:LeftHand',
    `unused=${JSON.stringify(res.unused.map((u) => u.bone))}`);
  check('evidence ghi rõ track + weight', res.unused[0].evidence.includes('track=0') && res.unused[0].evidence.includes('0.000000'));
  check('Root giữ lại (weight 1,75 > 0, tổ tiên xương đang dùng)',
    res.used.some((u) => u.bone === 'Root'));
  const plan = planBoneRemoval(boneNames, res.unused.map((u) => u.index));
  check('planBoneRemoval: oldToNew=[0,1,2,-1,-1], kept 3 tên',
    JSON.stringify(plan.oldToNew) === '[0,1,2,-1,-1]' && plan.keptNames.length === 3 && plan.removedCount === 2);
  const remapped = remapSkinIndices(new Uint16Array([0, 1, 2, 4, 3, 4]), plan.oldToNew);
  check('remapSkinIndices: xương đã bỏ GIỮ NGUYÊN index (contract gốc: weight của nó đã = 0 nên index trơ)',
    remapped[3] === 4 && remapped[5] === 4 && remapped[0] === 0 && remapped[2] === 2,
    `got [${Array.from(remapped)}]`);
  const remapped2 = remapSkinIndices(new Uint16Array([3, 2, 0]), [0, 1, -1, 2]);
  check('remapSkinIndices: xương còn lại được dời index mới (3 -> 2, 0 -> 0)',
    remapped2[0] === 2 && remapped2[2] === 0, `got [${Array.from(remapped2)}]`);
  results.unusedBones = { unused: res.unused, oldToNew: plan.oldToNew };
}

// ---------- 5b) gỡ xương: gắn con lên tổ tiên còn sống (không orphan) ----------
console.log('\n=== 5b) reparentRemovedBones ===');
{
  // Cây giả kiểu X-Bot: Spine (không dùng) là cha của Spine1 (đang dùng),
  // ShoulderL (không dùng) là cha của Arm (đang dùng). Bản cũ gỡ thẳng node
  // -> con rời cây -> exporter ghi joint null -> file xuất lỗi.
  const attachLog = [];
  const mk = (name, isBone) => ({
    name, isBone: !!isBone, parent: null, children: [],
    attach(child) {
      if (child.parent) child.parent.children = child.parent.children.filter((c) => c !== child);
      child.parent = this; this.children.push(child);
      attachLog.push([child.name, this.name]);
    },
    remove(child) { this.children = this.children.filter((c) => c !== child); child.parent = null; },
  });
  const root = mk('Root', false);
  const hips = mk('Hips', true);
  const spine = mk('Spine', true);
  const spine1 = mk('Spine1', true);
  const shoulderL = mk('ShoulderL', true);
  const arm = mk('Arm', true);
  const hand = mk('HandL', true);
  const leg = mk('Leg', true);
  const meshOnSpine = mk('ChestMesh', false);
  const link = (p, c) => { c.parent = p; p.children.push(c); };
  link(root, hips); link(hips, spine); link(hips, leg);
  link(spine, spine1); link(spine, meshOnSpine);
  link(spine1, shoulderL); link(shoulderL, arm); link(arm, hand);
  root.traverse = (fn) => {
    const walk = (o) => { fn(o); o.children.forEach(walk); };
    walk(root);
  };
  const removed = reparentRemovedBones(root, ['Spine', 'ShoulderL']);
  check('gỡ đúng 2 xương, sâu trước (ShoulderL rồi Spine)',
    JSON.stringify(removed) === '["ShoulderL","Spine"]', `got ${JSON.stringify(removed)}`);
  check('con của ShoulderL (Arm) được gắn lên Spine1 (tổ tiên còn sống gần nhất)',
    arm.parent === spine1 && attachLog.some(([c, p]) => c === 'Arm' && p === 'Spine1'));
  check('con của Spine (Spine1) được gắn lên Hips',
    spine1.parent === hips && attachLog.some(([c, p]) => c === 'Spine1' && p === 'Hips'));
  check('mesh con của Spine cũng được gắn lại (không mất mesh)',
    meshOnSpine.parent === hips);
  check('xương đã gỡ rời khỏi cây (parent null, không còn trong children của cha cũ)',
    spine.parent === null && shoulderL.parent === null
    && !hips.children.includes(spine) && !spine1.children.includes(shoulderL));
  check('xương đang dùng vẫn còn trong cây (HandL tới được từ root)',
    hand.parent === arm && arm.parent === spine1 && spine1.parent === hips);
  check('gỡ danh sách rỗng -> [] và cây không đổi',
    JSON.stringify(reparentRemovedBones(root, [])) === '[]' && hips.children.includes(spine1));
  results.reparent = { removed, attachLog };
}
// ---------- 5c) thứ tự skeleton ≠ thứ tự duyệt cây ----------
console.log('\n=== 5c) skeletonBoneNames + filterSkeletonBones ===');
{
  // X-Bot: thứ tự duyệt cây (Hips,Spine,Spine1…) khác thứ tự skeleton
  // (Hips,Spine1,Spine2,Head…). Dùng tên theo thứ tự duyệt cây để lọc
  // skel.bones theo index đã làm sai 6 xương, file xuất joint null.
  const mkBone = (name) => ({ name, isBone: true });
  const traverseOrder = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck'].map(mkBone);
  const skeletonOrder = ['Hips', 'Spine1', 'Spine2', 'Neck', 'Spine'].map(mkBone);
  const inverses = skeletonOrder.map((_, i) => `inv${i}`);
  const fakeObj = {
    traverse(fn) {
      traverseOrder.forEach(fn);
      fn({ isSkinnedMesh: true, skeleton: { bones: skeletonOrder, boneInverses: inverses } });
    },
  };
  check('skeletonBoneNames trả thứ tự skeleton, không phải thứ tự duyệt cây',
    JSON.stringify(skeletonBoneNames(fakeObj)) === '["Hips","Spine1","Spine2","Neck","Spine"]',
    `got ${JSON.stringify(skeletonBoneNames(fakeObj))}`);
  check('skeletonBoneNames: không có SkinnedMesh -> []',
    JSON.stringify(skeletonBoneNames({ traverse(fn) { fn({}); } })) === '[]');
  const f = filterSkeletonBones({ bones: skeletonOrder, boneInverses: inverses }, ['Spine']);
  check('filterSkeletonBones: bỏ theo tên, giữ đúng 4 xương còn lại theo thứ tự skeleton',
    JSON.stringify(f.bones.map((b) => b.name)) === '["Hips","Spine1","Spine2","Neck"]',
    `got ${JSON.stringify(f.bones.map((b) => b.name))}`);
  check('filterSkeletonBones: boneInverses giữ vị trí tương ứng (inv của Spine bị bỏ)',
    JSON.stringify(f.boneInverses) === '["inv0","inv1","inv2","inv3"]',
    `got ${JSON.stringify(f.boneInverses)}`);
  // Mô phỏng đúng lỗi X-Bot: index không dùng tính theo thứ tự duyệt cây
  // (Spine ở index 1) đem lọc skeleton theo index sẽ bỏ NHẦM Spine1.
  const wrongByIndex = skeletonOrder.filter((_, i) => i !== 1);
  check('đối chứng: lọc skeleton theo index duyệt-cây sẽ bỏ nhầm Spine1 (bug cũ)',
    wrongByIndex.some((b) => b.name === 'Spine') && !wrongByIndex.some((b) => b.name === 'Spine1'));
  results.skeletonOrder = { names: skeletonBoneNames(fakeObj), filtered: f.bones.map((b) => b.name) };
}

// ---------- 5d) bỏ texture không có dữ liệu ảnh trước khi xuất ----------
console.log('\n=== 5d) dropInvalidTextures / restoreInvalidTextures ===');
{
  // FBX thiếu thư mục .fbm -> texture image 0x0/chưa tải xong ->
  // GLTFExporter throw "No valid image data found" làm xuất thất bại
  // (bug gặp ở probe boss1fbx). Phải gỡ slot rỗng trước khi xuất, trả lại
  // sau khi xuất xong để viewport không mất texture.
  check('isValidTextureImage: canvas 512x512 hợp lệ',
    isValidTextureImage({ image: { width: 512, height: 512 } }) === true);
  check('isValidTextureImage: image 0x0 (texture FBX thiếu file) không hợp lệ',
    isValidTextureImage({ image: { width: 0, height: 0 } }) === false);
  check('isValidTextureImage: không có image không hợp lệ',
    isValidTextureImage({}) === false && isValidTextureImage(null) === false);
  check('isValidTextureImage: ảnh chưa tải xong (complete=false) không hợp lệ',
    isValidTextureImage({ image: { width: 1024, height: 1024, complete: false } }) === false);
  const goodTex = { name: 'basecolor', image: { width: 512, height: 512 } };
  const badTex = { name: 'base_color_texture', image: { width: 0, height: 0 } };
  const badTex2 = { name: 'normalmap_texture', image: { width: 1024, height: 1024, complete: false } };
  const mat = { map: goodTex, normalMap: badTex, roughnessMap: badTex2 };
  const mesh = { isMesh: true, material: mat };
  const obj = { traverse(fn) { fn(mesh); } };
  const dropped = dropInvalidTextures(obj);
  check('dropInvalidTextures: gỡ đúng 2 slot rỗng, giữ map tốt',
    dropped.length === 2 && mat.map === goodTex && mat.normalMap === null && mat.roughnessMap === null,
    `dropped=${JSON.stringify(dropped.map((d) => d.name))}`);
  check('dropInvalidTextures: ghi tên texture đã gỡ',
    dropped.map((d) => d.name).join(',') === 'base_color_texture,normalmap_texture');
  restoreInvalidTextures(dropped);
  check('restoreInvalidTextures: trả lại đủ 2 texture cho material',
    mat.normalMap === badTex && mat.roughnessMap === badTex2);
  check('dropInvalidTextures: object không có mesh -> []',
    dropInvalidTextures({ traverse(fn) { fn({}); } }).length === 0);
  results.dropTextures = { dropped: dropped.map((d) => d.name) };
}

// ---------- 5e) decimateTarget: mesh không index (FBX) ----------
console.log('\n=== 5e) decimateTarget ===');
{
  // Bug cũ: target tính từ positions.length/3 (= số đỉnh). Mesh FBX không
  // index: 150.000 đỉnh = 50.000 tri -> target 75.000 >= 50.000 tri thật
  // -> decimate trả về nguyên bản, GLB xuất vẫn 150.000 đỉnh.
  const indexed = decimateTarget(
    { positions: new Float32Array(30000), indices: new Uint32Array(9000) }, 0.5);
  check('mesh có index: 9000 index = 3000 tri -> target 1500',
    indexed.triCount === 3000 && indexed.target === 1500,
    `got ${JSON.stringify(indexed)}`);
  const nonIndexed = decimateTarget(
    { positions: new Float32Array(450000), indices: null }, 0.5);
  check('mesh FBX không index: 450000 số = 150000 đỉnh = 50000 tri -> target 25000',
    nonIndexed.triCount === 50000 && nonIndexed.target === 25000,
    `got ${JSON.stringify(nonIndexed)}`);
  const tiny = decimateTarget({ positions: new Float32Array(9), indices: null }, 0.5);
  check('mesh 1 tri: target tối thiểu 4 (không về 0)',
    tiny.triCount === 1 && tiny.target === 4);
  results.decimateTarget = { indexed, nonIndexed };
}

// ---------- 6) cleanupZeroWeights ----------
console.log('\n=== 6) cleanupZeroWeights ===');
{
  const res = cleanupZeroWeights({
    joints: [0, 1, -1, -1, 2, 0, -1, -1],
    weights: [0.6, 0.4, 0, 0, 0, 0, 0, 0],
    jointCount: 3,
  });
  check('bỏ 2 slot weight 0 có joint hợp lệ (đỉnh 2: joint 2 và 0 đều weight 0)',
    res.removedSlots === 2, `removed=${res.removedSlots}`);
  check('audit trước/sau: số đỉnh chưa gán không đổi',
    res.before.unassignedVertices === res.after.unassignedVertices);
  check('không đổi tổng weight từng đỉnh (slot 0 không đóng góp)',
    Math.abs(res.weights[0] + res.weights[1] - 1) < 1e-6);
}

// ---------- 7) kiểm biến dạng + lệch mesh ----------
console.log('\n=== 7) checkDeformationAfterOptimize + measureMeshDeviationMm ===');
{
  const { traverseObj } = fakeObject();
  const rest = poseMapFromObject(traverseObj);
  check('poseMap: 5 xương, Hips = [0,0,0]', Object.keys(rest).length === 5 && JSON.stringify(rest.Hips) === '[0,0,0]');
  const same = checkDeformationAfterOptimize({ pose: rest }, { pose: { ...rest } });
  check('pose giống hệt -> không biến dạng, maxJointDevDeg=0', !same.deformed && same.maxJointDevDeg === 0);
  const moved = { ...rest, 'mixamorig:LeftArm': [0, 0, DEFORM_DEG + 5] };
  const bad = checkDeformationAfterOptimize({ pose: rest }, { pose: moved });
  check(`pose lệch ${DEFORM_DEG + 5}° (> ngưỡng ${DEFORM_DEG}°) -> deformed`,
    bad.deformed && bad.maxJointDevDeg === DEFORM_DEG + 5);
  check('thiếu pose -> unmeasured, không báo deformed',
    checkDeformationAfterOptimize({}, { pose: rest }).unmeasured === true);
  // Lệch mesh: 2 object giả có cùng 1 mesh, đỉnh dịch 2mm ở đỉnh 2.
  const mkObj = (dx) => ({
    traverse(fn) {
      fn({
        name: 'Body', isMesh: true,
        geometry: { attributes: { position: { array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1 + dx, 0]) } } },
      });
    },
  });
  const dev0 = measureMeshDeviationMm(mkObj(0), mkObj(0));
  check('mesh giống hệt -> lệch 0 mm', dev0.maxMm === 0 && dev0.compared === 1);
  const dev2 = measureMeshDeviationMm(mkObj(0), mkObj(0.002));
  check('đỉnh dịch 0,002 m -> lệch 2 mm', dev2.maxMm === 2, `got ${dev2.maxMm}`);
  const devX = measureMeshDeviationMm(mkObj(0), { traverse(fn) {
    fn({ name: 'Body', isMesh: true, geometry: { attributes: { position: { array: new Float32Array([0, 0, 0]) } } } });
  } });
  check('số đỉnh khác nhau -> maxMm null (không bịa số)', devX.maxMm === null && devX.skipped === 1);
  results.deform = { deformDeg: DEFORM_DEG, meshMm: MESH_DEFORM_MM };
}

// ---------- 8) quyết định xuất (giữ rig mặc định) ----------
console.log('\n=== 8) decideExportMode ===');
{
  const rig = decideExportMode({ isSkinned: true, keepRig: true });
  check('file rig + giữ rig -> xuất GLB giữ rig, không strip, hậu tố -optimized.glb',
    !rig.stripSkin && rig.suffix === '-optimized.glb' && rig.label.includes('giữ rig'));
  const stat = decideExportMode({ isSkinned: true, keepRig: false });
  check('file rig + bỏ chọn -> strip, hậu tố -optimized-static.glb',
    stat.stripSkin && stat.suffix === '-optimized-static.glb');
  const plain = decideExportMode({ isSkinned: false, keepRig: false });
  check('file tĩnh -> không strip, hậu tố -optimized.glb', !plain.stripSkin && plain.suffix === '-optimized.glb');
}

// ---------- 9) fbx.js: không còn import gây side-effect + interface thật ----------
console.log('\n=== 9) model-optimizer-fbx.js — audit import + Blender interface ===');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/model-optimizer-fbx.js'), 'utf-8');
  check('KHÔNG import fbx-inspector-app.js', !src.includes("from './fbx-inspector-app.js'"));
  check('KHÔNG import fbx-auto-gen-ai-app.js', !src.includes("from './fbx-auto-gen-ai-app.js'"));
  check('KHÔNG import fbx-optimizer-app.js', !src.includes("from './fbx-optimizer-app.js'"));
  check('chỉ còn import thuần lod.js', (src.match(/^import .* from '\.\/lod\.js';/m) || []).length === 1
    && !src.includes("from './fbx-"));
  check('hàm thuần đã inline (analyzeFBXInspector + planScaleFix + remapSkinIndices)',
    src.includes('export function analyzeFBXInspector(') && src.includes('export function planScaleFix(')
    && src.includes('export function remapSkinIndices('));
  const cli = BLENDER_EXPORT_INTERFACE.cli;
  check('CLI thật: có --input/--output/--keep/--no-decimate/--no-cleanup-bones/--no-cleanup-weights/--no-verify/--report',
    ['--input', '--output', '--keep', '--no-decimate', '--no-cleanup-bones', '--no-cleanup-weights', '--no-verify', '--report'].every((f) => cli.includes(f)));
  check('CLI thật: KHÔNG có cờ giả --scale/--up-axis/--forward-axis/--keep-clips',
    !['--scale', '--up-axis', '--forward-axis', '--keep-clips'].some((f) => cli.includes(f)));
  // Đối chiếu CLI với script thật (đọc parse_args).
  const py = fs.readFileSync(path.join(ROOT, 'scripts/model_optimizer_blender51.py'), 'utf-8');
  check('script thật có đúng các cờ trong CLI (parse_args)',
    ['"--input"', '"--output"', '"--keep"', '"--report"', '"--no-decimate"', '"--no-cleanup-bones"', '"--no-cleanup-weights"', '"--no-verify"'].every((f) => py.includes(f)));
  check('script thật KHÔNG có cờ giả', !py.includes('"--scale"') && !py.includes('"--up-axis"'));
  results.blenderCli = cli;
}

// ---------- 10) i18n MODEL-OPT + ID HTML + hàm cũ còn nguyên ----------
console.log('\n=== 10) i18n MODEL-OPT + HTML + hàm cũ ===');
{
  const keys = ['modelOptFbxTitle', 'modelOptPartsTitle', 'modelOptAnimTitle', 'modelOptAnimRun',
    'modelOptTexTitle', 'modelOptSkelTitle', 'modelOptSkelRun', 'modelOptDeformTitle',
    'modelOptKeepRig', 'modelOptStatic', 'modelOptBlenderBtn', 'modelOptBlenderNote',
    'modelOptNoApiKey', 'modelOptNoDraco', 'modelOptRigKept', 'modelOptCancelled'];
  const missing = keys.filter((k) => t('vi', k) === k || t('en', k) === k);
  check('16 key MODEL-OPT có đủ vi + en', missing.length === 0, missing.length ? `thiếu: ${missing.join(',')}` : '');
  const html = fs.readFileSync(path.join(ROOT, 'tools/model-optimizer.html'), 'utf-8');
  const ids = ['btn-anim', 'btn-tex', 'btn-skel', 'btn-blender', 'opt-keep-rig', 'opt-apply-scale',
    'sel-anim-preset', 'anim-rot-tol', 'anim-pos-tol', 'anim-fps', 'anim-rot-bits', 'anim-pos-bits',
    'anim-bake', 'sel-tex-target', 'opt-progress', 'opt-progress-fill', 'opt-progress-text',
    'opt-progress-cancel', 'fbx-panel', 'parts-panel', 'anim-panel', 'tex-panel', 'skel-panel', 'deform-panel'];
  const missingIds = ids.filter((id) => !html.includes(`id="${id}"`));
  check('HTML có đủ ID mới (panel + nút + progress)', missingIds.length === 0, missingIds.length ? `thiếu: ${missingIds.join(',')}` : '');
  check('HTML ghi rõ hành vi mới (giữ rig + clip) + giới hạn (không Draco/meshopt, không FBX trực tiếp)',
    html.includes('GIỮ rig + clip') && html.includes('Draco/meshopt') && html.includes('không xuất FBX trực tiếp'));
  check('HTML không còn câu cũ "file xuất là GLB tĩnh" ở what-box',
    !html.includes('file đã rig xuất thành GLB tĩnh') && !html.includes('Xuất GLB đã tối ưu (file đã rig xuất thành GLB tĩnh)'));
  check('hàm cũ còn nguyên: mergeMeshes/quantizePositions/optimizeStats/extOf/MAX_BYTES=100MB',
    typeof mergeMeshes === 'function' && typeof quantizePositions === 'function'
    && typeof optimizeStats === 'function' && typeof extOf === 'function' && MAX_BYTES === 100 * 1024 * 1024);
  check('mergeMeshes cũ vẫn đúng (2 mesh -> 1)',
    (() => {
      const m = mergeMeshes([
        { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) },
        { positions: new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1]), indices: new Uint32Array([0, 1, 2]) },
      ]);
      return m.positions.length === 18 && m.indices[3] === 3;
    })());
  check('quantizePositions + optimizeStats cũ vẫn đúng',
    Math.abs(quantizePositions(new Float32Array([1.23456]), 2)[0] - 1.23) < 1e-6
    && optimizeStats({ tris: 100, verts: 50, bytes: 1000 }, { tris: 40, verts: 25, bytes: 400 }).trisReductionPct === 60);
  results.i18nKeys = keys.length;
  results.htmlIds = ids.length;
}

// ---------- 11) analyzeFBX + estimateFBXPartSizes trên object giả ----------
console.log('\n=== 11) analyzeFBX trên object giả (nối fbx.js) ===');
{
  const { traverseObj } = fakeObject();
  traverseObj.animations = [{ name: 'Walk', duration: 2, tracks: [
    { name: 'mixamorig:LeftArm.quaternion', times: [0, 1, 2], values: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] },
  ] }];
  traverseObj.userData = { unitScaleFactor: 1 };
  const rep = analyzeFBX(traverseObj, 'fake.fbx', null);
  check('analyzeFBX: 5 xương, 1 clip, chiều cao đo được',
    rep.joints === 5 && rep.clips.length === 1 && rep.height != null, `joints=${rep.joints} height=${rep.height}`);
  check('analyzeFBX: units cm (factor 1 từ loader), cao 0,01 m (bbox y=1 đơn vị ×1/100)',
    rep.units === 'cm' && rep.file.unitScaleFactor === 1 && rep.height === 0.01, `height=${rep.height}`);
  check('analyzeFBX: scaleFix action=none (cao thô 1,0 trong khoảng m [0,5, 3])',
    rep.scaleFix && rep.scaleFix.action === 'none', `action=${rep.scaleFix && rep.scaleFix.action}`);
  const parts = estimateFBXPartSizes(traverseObj);
  check('estimateFBXPartSizes: mesh+animation+texture+json=total',
    parts.mesh + parts.animation + parts.texture + parts.json === parts.total && parts.total > 0);
  check('textureDownscalePlan: 4096x2048 -> 1024x512 giảm 93,75% pixel thô',
    Math.abs(textureDownscalePlan(4096, 2048, 1024).savedPct - 93.75) < 0.01);
  results.fakeAnalyze = { joints: rep.joints, clips: rep.clips.length, height: rep.height, units: rep.units, partsTotal: parts.total };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Test tích hợp b4: nối 3 module model-optimizer vào app (pure, Node). Phần trình duyệt thật kiểm trong probe ~/workspace/model-optimizer-test/b4-integration/.',
  pass, fail, ...results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
