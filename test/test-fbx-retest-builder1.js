// test-fbx-retest-builder1.js — builder 1, vòng "Kiểm thử lại tất cả trang
// FBX — sửa lỗi import FBX và Auto Gen AI" (2026-12-01).
//
// Hồi quy cho 2 lỗi trong ảnh chụp PC thật của user (trang live
// tools/fbx-auto-gen-ai.html, 08:50 2026-12-01):
//   LỖI 1 — nhanvat3_NeckFix.glb, bước 6/7: "Unexpected token 'with'".
//     Gốc: js/packs.js:6 import data/packs.json bằng import attribute
//     `with` (Chrome <123 / Firefox <139 không parse được); bước clip của
//     trang import động packs.js nên chết hẳn ở 71%. Trang này không còn
//     import packs.js ở bất cứ đường nào — clip Idle sinh nội bộ.
//   LỖI 2 — tripo_convert_soidown_Anims.fbx, bước 7/7:
//     "THREE.GLTFExporter: No valid image data found. Unable to process
//     texture." Gốc: FBX có Video ".fbm" (tên thư mục media nhúng, không
//     phải ảnh) -> FBXLoader cảnh báo 'Image type "fbm" is not supported'
//     -> map + normalMap có image=null -> GLTFExporter.processImage throw.
//     Trang bỏ các khe texture hỏng trước khi export, giữ texture tốt.
//   + Callbacks engine còn thiếu (remap/rebind/fixPose/runNeckAutofix):
//     engine tôn trọng {ok:false} ở rebind/fixPose (như neckAutofix đã
//     làm); kế hoạch không còn "[X KHÔNG LÀM ĐƯỢC] vì thiếu callback".
//   + Mapping 0%: form thú đo từ hình học; soidown bone_0..bone_25 map
//     theo cây xương (topology-quad 23/25); mesh-only -> null (chưa đo
//     được) thay vì 0% FAIL.
//
// Writes test/test-fbx-retest-builder1.json.
// Run: node test/test-fbx-retest-builder1.js
// (đọc file thật READ-ONLY; không copy file vào repo)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  buildLocalProceduralIdle, localProceduralSeamError, LOCAL_IDLE_TRACK_SPECS,
  isBrokenTextureImage, brokenTextureSlots,
  detectBodyFormFromGeometry, computeMappingForBones, mapQuadrupedByTopology,
  planScaleFix, parseFBXHeader, rebindRefusalReason, pickClipProbeBone,
  diagnoseToPlan, autoFix, renderPlan,
} from '../js/fbx-auto-gen-ai-app.js';
import { generateRig } from '../js/rig.js';
import { resolveBone } from '../js/testrig-measure.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-fbx-retest-builder1.json');
const HOME = process.env.HOME;
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// Cây xương soidown THẬT (đo bằng probe-inspect trong Chromium thật trên
// ~/workspace/UniRig/results/soidown_run/tripo_convert_soidown_Anims.fbx;
// đơn vị cm thô, Y-up, đầu hướng +Z, đuôi -Z).
const SOIDOWN_BONES = [
  ['bone_0', null, [0.195, 36.523, -17.383]],
  ['bone_1', 'bone_0', [0.195, 36.952, -6.640]],
  ['bone_2', 'bone_1', [0.195, 39.314, 5.466]],
  ['bone_12', 'bone_2', [-10.742, 27.605, 12.124]],
  ['bone_13', 'bone_12', [-10.742, 17.059, 12.921]],
  ['bone_14', 'bone_13', [-10.742, 7.692, 18.404]],
  ['bone_3', 'bone_2', [0.195, 42.455, 16.399]],
  ['bone_4', 'bone_3', [0.195, 45.586, 20.691]],
  ['bone_5', 'bone_4', [0.195, 48.354, 34.357]],
  ['bone_7', 'bone_4', [12.695, 67.470, 24.153]],
  ['bone_8', 'bone_4', [-12.305, 67.470, 24.153]],
  ['bone_6', 'bone_4', [0.195, 39.770, 38.284]],
  ['bone_9', 'bone_2', [11.133, 27.605, 12.124]],
  ['bone_10', 'bone_9', [11.133, 17.059, 12.921]],
  ['bone_11', 'bone_10', [11.133, 7.692, 18.404]],
  ['bone_22', 'bone_0', [-8.008, 30.273, -14.258]],
  ['bone_23', 'bone_22', [-9.570, 16.211, -13.867]],
  ['bone_24', 'bone_23', [-8.008, 11.523, -21.289]],
  ['bone_25', 'bone_24', [-8.789, 4.492, -18.164]],
  ['bone_18', 'bone_0', [8.398, 30.273, -14.258]],
  ['bone_19', 'bone_18', [9.961, 16.211, -13.867]],
  ['bone_20', 'bone_19', [8.398, 11.523, -21.289]],
  ['bone_21', 'bone_20', [9.180, 4.492, -18.164]],
  ['bone_15', 'bone_0', [0.195, 34.961, -25.195]],
  ['bone_16', 'bone_15', [2.930, 24.805, -33.398]],
  ['bone_17', 'bone_16', [8.008, 14.648, -38.867]],
].map(([name, parent, position]) => ({ name, parent, position }));
const SOIDOWN_BBOX = { min: [-26.022, 0, -50], max: [26.022, 81.339, 50.186] };

console.log('=== LỖI 1: clip procedural nội bộ (không import packs.js) ===');
{
  const idle = buildLocalProceduralIdle();
  check('idle: đúng spec KIND_TRACKS.idle của packs.js (4 track)',
    idle.tracks.length === 4 && LOCAL_IDLE_TRACK_SPECS.length === 4,
    idle.tracks.map((t) => t.bone).join(','));
  check('idle: duration 2s, 24fps, 49 key/ track (48 khung + mối nối)',
    idle.duration === 2 && idle.fps === 24 && idle.tracks.every((t) => t.times.length === 49 && t.values.length === 49));
  check('idle: vòng liền mạch tuyệt đối (seam error = 0)',
    localProceduralSeamError(idle) === 0);
  check('idle: biên độ đúng spec (spine 2.5°, tay 3°, hips 0.005 m)',
    Math.max(...idle.tracks[0].values.map(Math.abs)) === 2.5
    && Math.max(...idle.tracks[1].values.map(Math.abs)) === 3
    && Math.max(...idle.tracks[3].values.map(Math.abs)) === 0.005);
  check('idle: procedural=true, kind=idle, không phải mocap',
    idle.procedural === true && idle.kind === 'idle');
  const appSrc = fs.readFileSync(path.join(ROOT, 'js/fbx-auto-gen-ai-app.js'), 'utf8');
  check('app: KHÔNG còn import packs.js ở bất cứ đường nào (tĩnh hay động)',
    !appSrc.includes("from './packs.js'") && !appSrc.includes("import('./packs.js')")
    && !appSrc.includes('generateProceduralClip'));
  // Hồi quy runtime: module trang phải load được khi import attributes
  // BỊ TẮT (mô phỏng trình duyệt cũ) — còn packs.js thì vẫn throw đúng
  // chuỗi lỗi user thấy ("Unexpected token 'with'").
  try {
    const out = execFileSync(process.execPath,
      ['--no-harmony-import-attributes', '--input-type=module', '-e',
        "await import('./js/fbx-auto-gen-ai-app.js'); console.log('APP-OK')"],
      { cwd: ROOT, encoding: 'utf8' });
    check('app: load được khi tắt import attributes (trình duyệt cũ)', out.includes('APP-OK'), out.trim());
  } catch (e) {
    check('app: load được khi tắt import attributes (trình duyệt cũ)', false, String(e.stdout || e.message).slice(0, 200));
  }
  try {
    execFileSync(process.execPath,
      ['--no-harmony-import-attributes', '--input-type=module', '-e',
        "await import('./js/packs.js')"],
      { cwd: ROOT, encoding: 'utf8' });
    check('packs.js: vẫn throw khi tắt import attributes (gốc lỗi 1)', false, 'không throw — ngoài dự kiến');
  } catch (e) {
    const msg = String((e.stdout || '') + (e.stderr || ''));
    check('packs.js: vẫn throw khi tắt import attributes (gốc lỗi 1)',
      msg.includes("Unexpected token 'with'"), msg.split('\n').slice(0, 3).join(' | '));
  }
}

console.log('\n=== LỖI 2: texture hỏng (image null) ===');
{
  check('null -> hỏng (đúng trường hợp soidown: map/normalMap image=null)',
    isBrokenTextureImage(null).broken === true);
  check('undefined -> hỏng',
    isBrokenTextureImage(undefined).broken === true);
  check('ảnh 0x0 (tải lỗi/404) -> hỏng',
    isBrokenTextureImage({ width: 0, height: 0 }).broken === true);
  check('ảnh chưa tải xong (complete=false) -> hỏng',
    isBrokenTextureImage({ width: 64, height: 64, complete: false }).broken === true);
  check('naturalWidth=0 -> hỏng',
    isBrokenTextureImage({ width: 64, height: 64, naturalWidth: 0 }).broken === true);
  check('ImageBitmap 1024x1024 (nhanvat3) -> TỐT, giữ lại khi export',
    isBrokenTextureImage({ width: 1024, height: 1024 }).broken === false);
  check('canvas 512x512 -> TỐT',
    isBrokenTextureImage({ width: 512, height: 512 }).broken === false);
  check('DataTexture có data -> TỐT; không data -> hỏng',
    isBrokenTextureImage({ width: 4, height: 4, data: new Uint8Array(64) }).broken === false
    && isBrokenTextureImage({ width: 4, height: 4, data: null }).broken === true);
  const soidownMat = { map: { image: null }, normalMap: { image: null } };
  const slots = brokenTextureSlots(soidownMat);
  check('material soidown (map+normalMap null) -> liệt kê đúng 2 khe hỏng',
    slots.length === 2 && slots.map((s) => s.slot).join(',') === 'map,normalMap',
    JSON.stringify(slots));
  const goodMat = { map: { image: { width: 1024, height: 1024 } }, normalMap: { image: { width: 1024, height: 1024 } } };
  check('material tốt -> 0 khe hỏng (không bỏ nhầm texture thật)',
    brokenTextureSlots(goodMat).length === 0);
  check('material null/undefined -> [] (không crash)',
    brokenTextureSlots(null).length === 0 && brokenTextureSlots(undefined).length === 0);
  // File thật soidown: header FBX 7400 + UnitScaleFactor = 1.0 (đơn vị
  // gốc của FBX là cm) -> chiều cao 81.3 đơn vị = 81.3 cm = 0.81 m:
  // planScaleFix ×0.01 là ĐÚNG (không phải đơn vị m sẵn).
  const fbxPath = path.join(HOME, 'workspace/UniRig/results/soidown_run/tripo_convert_soidown_Anims.fbx');
  if (fs.existsSync(fbxPath)) {
    const buf = fs.readFileSync(fbxPath);
    check('soidown FBX thật: header binary 7400', parseFBXHeader(buf).version === 7400);
    const idx = buf.indexOf(Buffer.from('UnitScaleFactor', 'ascii'));
    // Layout property FBX: 'UnitScaleFactor' + S + len(6) + 'double' + S
    // + len(6) + 'Number' + S + len(0) + 'D' + double LE tại idx+43
    // (đo bằng tay trên file thật: 'D' ở idx+42, double 1.0 ở idx+43).
    const unit = idx >= 0 ? buf.readDoubleLE(idx + 43) : NaN;
    check('soidown FBX thật: UnitScaleFactor = 1.0 (đơn vị cm) -> 81.3 = 0.81 m',
      unit === 1.0, `UnitScaleFactor=${unit}`);
    const sc = planScaleFix(81.3);
    check('planScaleFix(81.3): scale ×0.01 -> 0.81 m (thú 4 chân cao ~0.8 m là hợp lý)',
      sc.action === 'scale' && sc.factor === 0.01 && Math.abs(81.3 * 0.01 - 0.81) < 0.005, sc.detail);
  } else {
    check('soidown FBX thật: có trên đĩa để kiểm UnitScaleFactor', false, fbxPath);
  }
}

console.log('\n=== Form detection từ hình học ===');
{
  check('soidown bbox (100.2 dài x 81.3 cao, ratio 1.23) -> quadruped',
    detectBodyFormFromGeometry(SOIDOWN_BBOX, null) === 'quadruped');
  check('nhanvat3 bbox (0.72 x 1.0 x 0.41) -> unknown (không phải thú; để tên xương quyết)',
    detectBodyFormFromGeometry({ min: [-0.359, 0, -0.204], max: [0.359, 1, 0.204] }, null) === 'unknown');
  check('bbox null -> unknown, không crash',
    detectBodyFormFromGeometry(null) === 'unknown');
}

console.log('\n=== Mapping: soidown bone_0..bone_25 (topology-quad) ===');
{
  const q = mapQuadrupedByTopology(SOIDOWN_BONES, SOIDOWN_BBOX);
  results.soidownQuad = { summary: q.summary, map: q.map };
  check('quad-topo soidown: 23/25 (92%) >= 80% PASS (trước: 0%)',
    q.mapped === 23 && q.total === 25 && q.ready === true, q.summary);
  check('quad-topo: đầu = bone_5 (sọ), không phải tai bone_7/8',
    q.map.head === 'bone_5' && q.map.neck === 'bone_4' && q.map.chest === 'bone_3');
  check('quad-topo: cột sống pelvis->spine01->spine02 = bone_0->bone_1->bone_2',
    q.map.pelvis === 'bone_0' && q.map.spine01 === 'bone_1' && q.map.spine02 === 'bone_2');
  check('quad-topo: đuôi = bone_15/16/17 (không lẫn vào chân)',
    q.map.tail01 === 'bone_15' && q.map.tail02 === 'bone_16' && q.map.tail03 === 'bone_17');
  check('quad-topo: trái/phải KHÔNG hoán đổi (L = +X khi mặt +Z): chân trước L=bone_9, sau L=bone_18',
    q.map.shoulderFL === 'bone_9' && q.map.hipHL === 'bone_18'
    && q.map.shoulderFR === 'bone_12' && q.map.hipHR === 'bone_22');
  check('quad-topo: chân trước 3 đốt (không có paw riêng) -> pawFL/pawFR null, ghi rõ',
    q.map.pawFL === null && q.map.pawFR === null && q.map.elbowFL === 'bone_10' && q.map.wristFL === 'bone_11');
  check('quad-topo: chân sau đủ 4 đốt (pawHL=bone_21, pawHR=bone_25)',
    q.map.pawHL === 'bone_21' && q.map.pawHR === 'bone_25');
  const c = computeMappingForBones(SOIDOWN_BONES, 'quadruped', SOIDOWN_BBOX);
  check('computeMapping (quadruped): chọn topology-quad 23/25 thay vì tên 0/25',
    c.mapped === 23 && c.method === 'topology-quad', c.summary);
  const h = computeMappingForBones(SOIDOWN_BONES, 'human', SOIDOWN_BBOX);
  check('computeMapping (human): topology người chỉ 17/23 (74%) — ghi rõ, không đủ 80%',
    h.mapped === 17 && h.method === 'topology', h.summary);
  check('computeMapping: không xương -> null (chưa đo được, không báo 0%)',
    computeMappingForBones([], 'unknown') === null
    && computeMappingForBones(null, 'quadruped') === null);
}

console.log('\n=== Mapping: tên Mixamo + rig người tên chung ===');
{
  // Mixamo 21 xương — tên chuẩn, map theo tên phải >= 80%.
  const mixamo = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
    'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
    'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
    'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase']
    .map((name) => ({ name, parent: null, position: [0, 0, 0] }));
  const mm = computeMappingForBones(mixamo, 'human');
  check('Mixamo 21: map theo tên >= 80% (method=name)',
    mm && mm.coverage >= 0.8 && mm.method === 'name', mm && mm.summary);
  // Rig người tên chung THẬT: nv2 UniRig 29 xương (đo bằng probe-inspect
  // trong Chromium thật trên nhanvat2_1_rigged.glb; đơn vị m). Chân gắn
  // vào bone_1 (chậu), không phải bone_0 (root) — autoMapByTopology thẳng
  // chỉ được 15/23; topologyHumanBest (thử lại với bone_1 làm gốc) phải
  // đạt 23/23.
  const NV2_UNIRIG = [
    ['bone_0', null, [0.002, 0.268, 0.021]], ['bone_1', 'bone_0', [0.002, 0.314, 0.018]],
    ['bone_2', 'bone_1', [0.002, 0.420, 0.018]], ['bone_3', 'bone_2', [0.002, 0.529, 0.006]],
    ['bone_4', 'bone_3', [0.037, 0.525, 0.010]], ['bone_5', 'bone_4', [0.115, 0.510, 0.018]],
    ['bone_6', 'bone_5', [0.217, 0.432, 0.025]], ['bone_7', 'bone_6', [0.303, 0.369, 0.061]],
    ['bone_8', 'bone_7', [0.295, 0.342, 0.104]], ['bone_9', 'bone_7', [0.334, 0.330, 0.107]],
    ['bone_10', 'bone_7', [0.346, 0.326, 0.076]], ['bone_11', 'bone_7', [0.350, 0.326, 0.057]],
    ['bone_12', 'bone_3', [-0.033, 0.525, 0.010]], ['bone_13', 'bone_12', [-0.111, 0.510, 0.018]],
    ['bone_14', 'bone_13', [-0.213, 0.432, 0.025]], ['bone_15', 'bone_14', [-0.299, 0.369, 0.057]],
    ['bone_16', 'bone_15', [-0.291, 0.342, 0.104]], ['bone_17', 'bone_15', [-0.330, 0.330, 0.104]],
    ['bone_18', 'bone_15', [-0.342, 0.326, 0.076]], ['bone_19', 'bone_15', [-0.346, 0.326, 0.057]],
    ['bone_20', 'bone_3', [0.002, 0.580, 0.010]],
    ['bone_21', 'bone_1', [0.084, 0.268, 0.021]], ['bone_22', 'bone_21', [0.088, 0.143, 0.033]],
    ['bone_23', 'bone_22', [0.096, 0.053, 0.002]], ['bone_24', 'bone_23', [0.107, 0.006, 0.084]],
    ['bone_25', 'bone_1', [-0.080, 0.268, 0.021]], ['bone_26', 'bone_25', [-0.084, 0.143, 0.033]],
    ['bone_27', 'bone_26', [-0.092, 0.053, 0.002]], ['bone_28', 'bone_27', [-0.104, 0.006, 0.084]],
  ].map(([name, parent, position]) => ({ name, parent, position }));
  const gm = computeMappingForBones(NV2_UNIRIG, 'human');
  results.nv2Unirig = { summary: gm && gm.summary, method: gm && gm.method };
  check('nv2 UniRig 29 xương tên chung: topology người 23/23 (100%) — chân qua re-root bone_1',
    gm && gm.mapped === 23 && gm.method === 'topology', gm && gm.summary);
  check('nv2 UniRig: chậu bone_1, đầu bone_20, đùi L bone_21 / R bone_25, ngón L bone_24 / R bone_28',
    gm && gm.map.hips === 'bone_1' && gm.map.head === 'bone_20'
    && gm.map.thighL === 'bone_21' && gm.map.thighR === 'bone_25'
    && gm.map.toeL === 'bone_24' && gm.map.toeR === 'bone_28',
    gm && JSON.stringify(gm.map));
  // Rig người tên chung TỔNG HỢP: generateRig standard64 rồi đổi tên ->
  // bone_N. HẠN CHẾ ĐÃ BIẾT (ghi lại để báo coordinator sửa js/mapping.js):
  // autoMapByTopology dừng chuỗi khi gặp xương twist (UpperArmTwist_L,
  // ForeArmTwist_L, ThighTwist_L...) và khi bàn chân có 4 con
  // (Talus/Calcaneus/MidFoot/IKFoot) nên chỉ được 11/23 dù đã re-root
  // (chân gắn vào Pelvis, không phải Root). Rig UniRig thật không có
  // xương twist nên không bị; rig fallback của trang dùng tên thật nên
  // map theo tên, không đi đường topology. Test khóa đúng số đo hiện tại
  // (11/23) để lần sau sửa mapping.js sẽ thấy số này tăng.
  const rig = generateRig('standard64', 1.8, null);
  const rename = new Map(rig.joints.map((j, i) => [j.name, `bone_${i}`]));
  const generic = rig.joints.map((j) => ({
    name: rename.get(j.name),
    parent: j.parent ? rename.get(j.parent) : null,
    position: j.position,
  }));
  const sm = computeMappingForBones(generic, 'human');
  results.standard64Renamed = { summary: sm && sm.summary, method: sm && sm.method };
  check('Standard64 đổi tên bone_N: 11/23 (hạn chế twist đã biết — xem chú thích, không giấu)',
    sm && sm.mapped === 11 && sm.total === 23, sm && sm.summary);
  // Tên lệch chuẩn hóa: ForeArm<->LowerArm, Thigh<->UpperLeg, Calf<->LowerLeg
  // (alias đã có trong js/mapping.js — trang chỉ cần gọi đúng mapper).
  const aliasBones = [
    'Hips', 'Spine', 'Spine1', 'Neck', 'Head',
    'Shoulder.L', 'UpperArm.L', 'LowerArm.L', 'Hand.L',
    'Shoulder.R', 'UpperArm.R', 'LowerArm.R', 'Hand.R',
    'UpperLeg.L', 'LowerLeg.L', 'Foot.L', 'Toe.L',
    'UpperLeg.R', 'LowerLeg.R', 'Foot.R', 'Toe.R',
  ].map((name) => ({ name, parent: null, position: [0, 0, 0] }));
  const am = computeMappingForBones(aliasBones, 'human');
  check('Tên lệch (UpperArm/LowerArm/UpperLeg/LowerLeg): map được tay + chân',
    am && am.map.upperArmL && am.map.foreArmL && am.map.thighL && am.map.calfL,
    am && am.summary);
}

console.log('\n=== Engine: callbacks nối đủ + tôn trọng {ok:false} ===');
{
  // ctx stub: pose không biến dạng, cổng FAIL (mapping 0%, neck FAIL,
  // Test Rig thấp, 2 pose fail) + đủ 4 callback như trang sau sửa.
  const pose = { Hips: [0, 0, 0, 1], Spine: [0, 0, 0, 1] };
  const calls = [];
  const ctx = {
    form: 'quadruped',
    getPose: () => ({ ...pose }),
    getRestPose: () => ({ ...pose }),
    resetPose: () => {},
    setJointPose: () => {},
    stopClip: () => {},
    boneNames: SOIDOWN_BONES.map((b) => b.name),
    bones: SOIDOWN_BONES.map((b) => ({ name: b.name })),
    runMapping: () => ({ mapped: 0, total: 23, coverage: 0 }),
    runNeckCheck: () => ({ usable: false, neck: { counts: [0, 0, 0] }, head: { counts: [0, 0, 0] } }),
    runTestRig: () => ({
      weightMaxDev: 0.5, unweightedFrac: 0.5, stretchP95: 5, stretchMax: 20,
      poseChecks: {
        passed: 12, total: 14,
        results: [
          { id: 'head-yaw-90', label: 'Head yaw 90°', passed: false, reason: 'p95 9.9 / max 99' },
          { id: 'armL-raise-120', label: 'Arm L raise 120°', passed: false, reason: 'p95 8.8 / max 88' },
        ],
      },
    }),
    remap: ({ form } = {}) => { calls.push(`remap:${form}`); return { summary: '23/25 roles mapped (92%, topology-quad)', coverage: 0.92, mapped: 23, total: 25 }; },
    runNeckAutofix: () => { calls.push('neckAutofix'); return { ok: false, status: 'not-applicable', reason: 'Kiểm tra cổ kiểu người không áp dụng cho thân ngang 4 chân.' }; },
    rebind: () => { calls.push('rebind'); return { ok: false, reason: 'REBIND-REFUSED: rig nhập sẵn, không có khớp generate để bind lại.' }; },
    fixPose: (poseId) => { calls.push(`fixPose:${poseId}`); return { ok: false, reason: `FIXPOSE-REFUSED: sửa ${poseId} cần refit khớp + skin, trang chưa có máy refit.` }; },
  };
  // Kế hoạch phải đo trên gates THẬT (res.gates của autoFix) — gọi
  // diagnoseToPlan với gates=null sẽ ra plan 'clean' rỗng, không có nghĩa.
  const res = await autoFix(ctx, { maxRounds: 1 });
  results.engineStub = { fixed: res.fixed, rounds: res.rounds, calls, steps: res.steps, unfixable: res.unfixable };
  const planLines = renderPlan(null, diagnoseToPlan(
    { deformed: false, joints: [], meshMm: null, gates: res.gates }, 'quadruped', ctx,
  ));
  check('plan: KHÔNG còn dòng "[X KHÔNG LÀM ĐƯỢC] vì thiếu callback" khi đủ callback',
    !planLines.some((l) => l.includes('KHÔNG LÀM ĐƯỢC') && l.includes('thiếu callback')),
    planLines.slice(0, 4).join(' | '));
  const rebindStep = res.steps.find((s) => s.id === 'rebind');
  check('engine: rebind trả {ok:false} -> step FAIL thật (không báo ok bịa như trước)',
    !!rebindStep && rebindStep.ok === false && String(rebindStep.detail).includes('REBIND-REFUSED'),
    rebindStep ? JSON.stringify(rebindStep) : 'không có step rebind');
  const fixSteps = res.steps.filter((s) => s.id.startsWith('fix-pose-'));
  check('engine: fixPose trả {ok:false} -> step FAIL thật với lý do',
    fixSteps.length >= 1 && fixSteps.every((s) => s.ok === false && String(s.detail).includes('FIXPOSE-REFUSED')),
    JSON.stringify(fixSteps));
  const remapStep = res.steps.find((s) => s.id === 'remap');
  check('engine: remap chạy thật (callback nối) -> step OK',
    !!remapStep && remapStep.ok === true, remapStep ? JSON.stringify(remapStep) : 'không có step remap');
  check('engine: unfixable ghi rõ lý do rebind/fixPose (không còn "thiếu callback")',
    (res.unfixable || []).some((u) => String(u.reason).includes('REBIND-REFUSED'))
    && (res.unfixable || []).some((u) => String(u.reason).includes('FIXPOSE-REFUSED'))
    && !(res.unfixable || []).some((u) => String(u.reason).includes('thiếu callback')),
    JSON.stringify(res.unfixable));
  check('engine: không báo fixed=true khi cổng còn FAIL',
    res.fixed === false, `fixed=${res.fixed}`);
}

console.log('\n=== Hồi quy sau kiểm trình duyệt: autoFix không đo lại cổng sau bước thất bại ===');
{
  // Soidown kẹt bước autofix > 428 s: engine đo lại toàn bộ cổng (Test
  // Rig 150k verts) SAU MỖI BƯỚC, kể cả bước thất bại — 13 bước × 3 vòng
  // ≈ 45 lần đo. Nay: chỉ đo lại sau bước thành công, và dừng sớm khi cả
  // vòng không bước nào thành công (kế hoạch vòng sau giống hệt).
  let testRigCalls = 0;
  const pose2 = { Hips: [0, 0, 0, 1], Spine: [0, 0, 0, 1] };
  const ctx2 = {
    form: 'quadruped',
    getPose: () => ({ ...pose2 }),
    getRestPose: () => ({ ...pose2 }),
    resetPose: () => {},
    setJointPose: () => {},
    stopClip: () => {},
    boneNames: SOIDOWN_BONES.map((b) => b.name),
    bones: SOIDOWN_BONES.map((b) => ({ name: b.name })),
    runMapping: () => ({ mapped: 0, total: 23, coverage: 0 }),
    runNeckCheck: () => ({ usable: false, neck: { counts: [0, 0, 0] }, head: { counts: [0, 0, 0] } }),
    runTestRig: () => {
      testRigCalls++;
      return {
        weightMaxDev: 0.5, unweightedFrac: 0.5, stretchP95: 5, stretchMax: 20,
        poseChecks: {
          passed: 12, total: 14,
          results: [
            { id: 'head-yaw-90', label: 'Head yaw 90°', passed: false, reason: 'p95 9.9 / max 99' },
            { id: 'armL-raise-120', label: 'Arm L raise 120°', passed: false, reason: 'p95 8.8 / max 88' },
          ],
        },
      };
    },
    remap: () => { throw new Error('remap fail (stub: mọi bước đều thất bại)'); },
    runNeckAutofix: () => ({ ok: false, status: 'not-applicable', reason: 'cổ kiểu người không áp dụng cho thú.' }),
    rebind: () => ({ ok: false, reason: 'REBIND-REFUSED (stub).' }),
    fixPose: (poseId) => ({ ok: false, reason: `FIXPOSE-REFUSED: ${poseId} (stub).` }),
  };
  const res2 = await autoFix(ctx2, { maxRounds: 3 });
  results.engineNoRescan = { rounds: res2.rounds, testRigCalls, fixed: res2.fixed };
  check('autoFix: cả vòng không bước nào thành công -> dừng sau vòng 1 (không chạy đủ 3 vòng)',
    res2.rounds === 1, `rounds=${res2.rounds} (trước sửa: 3)`);
  check('autoFix: chỉ đo Test Rig 2 lần (đầu vòng + cuối vòng) thay vì ~15 lần/vòng',
    testRigCalls === 2, `runTestRig calls=${testRigCalls} (trước sửa: 1 + 13 bước + 1 cuối vòng = 15/vòng)`);
  check('autoFix: vẫn báo fixed=false trung thực khi cổng còn FAIL',
    res2.fixed === false, `fixed=${res2.fixed}`);
}

console.log('\n=== Hồi quy sau kiểm trình duyệt: xương đo clip cho thú 4 chân ===');
{
  // Soidown sau sửa: clip probe rơi về bones[0] (gốc tĩnh) vì map thú
  // không có handR/footL — báo 0.0 mm dù clip có chuyển động. Nay ưu
  // tiên cổ tay/bàn chân thú trước khi rơi về xương đầu tiên.
  const quad = computeMappingForBones(SOIDOWN_BONES, 'quadruped', SOIDOWN_BBOX);
  check('clip probe (thú): chọn wristFL=bone_11 thay vì gốc tĩnh bone_0',
    pickClipProbeBone(quad?.map, 'bone_0') === 'bone_11',
    `probe=${pickClipProbeBone(quad?.map, 'bone_0')}`);
  check('clip probe (người): vẫn ưu tiên handR như cũ',
    pickClipProbeBone({ handR: 'RightHand', footL: 'LeftFoot' }, 'Hips') === 'RightHand');
  check('clip probe: không có vai trò nào -> rơi về xương đầu tiên',
    pickClipProbeBone({}, 'bone_0') === 'bone_0'
    && pickClipProbeBone(null, 'bone_0') === 'bone_0');
}

console.log('\n=== Hồi quy sau kiểm trình duyệt: mapping truyền cho Test Rig phải là plain map ===');
{
  // collectTestRigInput từng truyền CẢ object {map, mapped, total, ...}
  // vào measureTestRig — nhưng resolveBone đọc mapping[role] trực tiếp
  // nên mọi pose báo sai "missing bone for role ..." dù map đã có xương
  // (soidown sau sửa: mapping 92% PASS nhưng pose vẫn "missing bone").
  // Trang nay truyền .map — kiểm đúng bằng resolveBone thật.
  const quad = computeMappingForBones(SOIDOWN_BONES, 'quadruped', SOIDOWN_BBOX);
  const jointPositions = Object.fromEntries(SOIDOWN_BONES.map((b) => [b.name, b.position]));
  const plainMap = quad?.map || null;
  check('Test Rig nhận plain map: resolveBone(head) = bone_5 (không còn "missing bone")',
    resolveBone('head', jointPositions, plainMap) === 'bone_5',
    `resolveBone(head)=${resolveBone('head', jointPositions, plainMap)}`);
  check('HỒI QUY: object bọc {map,...} làm resolveBone trả null (đúng lỗi cũ)',
    resolveBone('head', jointPositions, quad) === null,
    'truyền cả object bọc -> null (đây là lỗi đã sửa ở collectTestRigInput)');
  check('Test Rig nhận plain map: resolveBone(shoulderFL) = bone_9, resolveBone(hipHR) = bone_22',
    resolveBone('shoulderFL', jointPositions, plainMap) === 'bone_9'
    && resolveBone('hipHR', jointPositions, plainMap) === 'bone_22');
}

console.log('\n=== Hồi quy sau kiểm trình duyệt: rebind chỉ rig tự tạo ===');
{
  // soidown kẹt bước autofix > 432 s vì engine gọi rebind 3 vòng trên da
  // nhập sẵn (skinWeights 150k verts ≈ 10,6 s/vòng) và còn ghi đè da thật
  // bằng da 2-xương-gần-nhất. Mirror rigbiendangRebind (js/app.js): chỉ
  // rig do trang tự tạo mới được bind lại.
  check('rebind: rig nhập sẵn (soidown/Mixamo) -> từ chối, giữ da thật',
    (rebindRefusalReason({ rigGenerated: false, skinnedMeshes: 1, boneCount: 26 }) || '').includes('Rig nhập sẵn'),
    rebindRefusalReason({ rigGenerated: false, skinnedMeshes: 1, boneCount: 26 }));
  check('rebind: rig tự tạo (pipeline/fallback) + có da + có xương -> được phép (null)',
    rebindRefusalReason({ rigGenerated: true, skinnedMeshes: 1, boneCount: 26 }) === null);
  check('rebind: không xương -> từ chối',
    (rebindRefusalReason({ rigGenerated: true, skinnedMeshes: 1, boneCount: 0 }) || '').includes('Không có xương'));
  check('rebind: không skinned mesh -> từ chối',
    (rebindRefusalReason({ rigGenerated: true, skinnedMeshes: 0, boneCount: 26 }) || '').includes('Không có skinned mesh'));
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
