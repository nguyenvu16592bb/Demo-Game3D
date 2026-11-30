// test-fbx-pose-editor.js — test js/fbx-pose-editor-app.js (pure helpers)
// + tools/fbx-pose-editor.html (import map, element ids).
// 1) Synthetic unit tests: clamp/wrap góc, độ lệch Euler, preset
//    serialize/parse, tên preset, tên file GLB xuất, sessionStorage vắng
//    mặt (Node) không crash.
// 2) Ngưỡng biến dạng: DEFORM_DEG import từ js/rigbiendang.js phải = 15
//    và detectDeformation phải báo lệch > 15° (dùng đúng ngưỡng đó).
// 3) REAL FBX files (READ-ONLY, ngoài repo, không copy vào repo):
//    ~/workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx,
//    ~/workspace/nhanvat23/nhanvat2_Rigged_Anims.fbx,
//    ~/workspace/nhanvat23/nhanvat3_Rigged_Anims.fbx,
//    ~/workspace/.test-fbx/thieulam-Mixamo.fbx — parseFBXHeader phải nhận
//    diện binary + version hợp lệ.
// 4) Cây xương: buildBoneTree/flattenBoneTree trên danh sách xương Mixamo
//    41 khớp (tên lấy từ verify json của nhanvat2, nếu có).
// Writes test/test-fbx-pose-editor.json. Run: node test/test-fbx-pose-editor.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFORM_DEG, detectDeformation,
  SLIDER_LIMIT_DEG, clampAngleDeg, wrapDeg, eulerDeviationDeg,
  normalizeOffset, isZeroOffset, poseDeviation,
  POSE_PRESET_SESSION_KEY, PRESET_NAME_MAX, sanitizePresetName,
  serializePreset, parsePreset,
  savePresetToSession, listPresetsFromSession, loadPresetFromSession,
  deletePresetFromSession, poseExportFileName,
  parseFBXHeader, isFBX, buildBoneTree, flattenBoneTree,
} from '../js/fbx-pose-editor-app.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-fbx-pose-editor.json');
const HOME = process.env.HOME;
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- 1) góc thuần ----------
console.log('=== angle helpers ===');
check('SLIDER_LIMIT_DEG = 60', SLIDER_LIMIT_DEG === 60);
check('clampAngleDeg: 90 -> 60, -90 -> -60, 30 -> 30, NaN -> 0',
  clampAngleDeg(90) === 60 && clampAngleDeg(-90) === -60 && clampAngleDeg(30) === 30 && clampAngleDeg(NaN) === 0);
check('clampAngleDeg: giới hạn tùy chọn ±15', clampAngleDeg(20, 15) === 15 && clampAngleDeg(-20, 15) === -15);
check('wrapDeg: 370 -> 10, -190 -> 170, 180 -> 180, -180 -> -180',
  wrapDeg(370) === 10 && wrapDeg(-190) === 170 && wrapDeg(180) === 180 && wrapDeg(-180) === -180);
check('eulerDeviationDeg: lệch 1 trục 70° -> 70°',
  Math.abs(eulerDeviationDeg([70, 0, 0], [0, 0, 0]) - 70) < 1e-9);
check('eulerDeviationDeg: lệch 3 trục 10° -> ~17.32°',
  Math.abs(eulerDeviationDeg([10, 10, 10], [0, 0, 0]) - Math.sqrt(300)) < 1e-9);
check('eulerDeviationDeg: wrap qua ±180 (179 vs -179 -> 2°)',
  Math.abs(eulerDeviationDeg([179, 0, 0], [-179, 0, 0]) - 2) < 1e-9);
check('eulerDeviationDeg: giống nhau -> 0', eulerDeviationDeg([5, -3, 2], [5, -3, 2]) === 0);
check('normalizeOffset: [70,0,0] kẹp -> {x:60,y:0,z:0}',
  JSON.stringify(normalizeOffset([70, 0, 0])) === JSON.stringify({ x: 60, y: 0, z: 0 }));
check('normalizeOffset: {x:10,y:20,z:30} giữ nguyên',
  JSON.stringify(normalizeOffset({ x: 10, y: 20, z: 30 })) === JSON.stringify({ x: 10, y: 20, z: 30 }));
check('normalizeOffset: null / số / thiếu trục -> null',
  normalizeOffset(null) === null && normalizeOffset(5) === null && normalizeOffset([1, 2]) === null);
check('isZeroOffset: {0,0,0} true, {0,5,0} false',
  isZeroOffset({ x: 0, y: 0, z: 0 }) === true && isZeroOffset({ x: 0, y: 5, z: 0 }) === false);

// ---------- 2) ngưỡng biến dạng (rigbiendang.js) ----------
console.log('\n=== deform threshold (rigbiendang.js) ===');
check('DEFORM_DEG = 15 (import từ js/rigbiendang.js, không hard-code)',
  DEFORM_DEG === 15, `DEFORM_DEG=${DEFORM_DEG}`);
{
  const rest = { mixamorig_Hips: [0, 0, 0], mixamorig_RightArm: [0, 0, 0], mixamorig_Spine: [0, 0, 0] };
  const small = { mixamorig_Hips: [3, 0, 0], mixamorig_RightArm: [0, 0, 0], mixamorig_Spine: [2, 0, 0] };
  const big = { mixamorig_Hips: [0, 0, 0], mixamorig_RightArm: [70, 0, 0], mixamorig_Spine: [0, 0, 0] };
  const dSmall = detectDeformation({ current: small, rest, eulerUnit: 'deg' });
  check('detectDeformation: lệch 3°/2° -> không biến dạng',
    dSmall.deformed === false && dSmall.maxDeg === 3, `maxDeg=${dSmall.maxDeg}`);
  const dBig = detectDeformation({ current: big, rest, eulerUnit: 'deg' });
  check('detectDeformation: lệch tay 70° (> 15°) -> biến dạng, liệt kê đúng khớp',
    dBig.deformed === true && dBig.joints.length === 1 && dBig.joints[0].deg === 70, JSON.stringify(dBig.joints));
  const dev = poseDeviation(big, rest);
  check('poseDeviation: maxDeg 70, 1 khớp vượt ngưỡng 15°',
    dev.maxDeg === 70 && dev.overThreshold.length === 1 && dev.changedCount === 1,
    `maxDeg=${dev.maxDeg}, over=${dev.overThreshold.length}`);
  const dev0 = poseDeviation(rest, rest);
  check('poseDeviation: tư thế gốc vs gốc -> maxDeg 0, 0 khớp đổi',
    dev0.maxDeg === 0 && dev0.changedCount === 0 && dev0.overThreshold.length === 0);
}

// ---------- 3) preset ----------
console.log('\n=== presets ===');
check('PRESET_NAME_MAX = 60, session key đúng',
  PRESET_NAME_MAX === 60 && POSE_PRESET_SESSION_KEY === 'fbx-pose-editor-presets-v1');
check('sanitizePresetName: trim + gộp khoảng trắng',
  sanitizePresetName('  Chào   tay phải ') === 'Chào tay phải');
check('sanitizePresetName: rỗng / quá dài / không phải chuỗi -> null',
  sanitizePresetName('') === null && sanitizePresetName('   ') === null &&
  sanitizePresetName('x'.repeat(61)) === null && sanitizePresetName(42) === null);
{
  const offsets = new Map([
    ['mixamorig_RightArm', { x: 0, y: 0, z: 45 }],
    ['mixamorig_Head', { x: 0, y: 0, z: 0 }], // 0 -> bỏ
    ['mixamorig_Spine', { x: 10, y: 0, z: 0 }],
  ]);
  const p = serializePreset('Chào tay', offsets);
  check('serializePreset: chỉ giữ xương khác 0 (2 xương), tên + savedAt',
    p !== null && p.name === 'Chào tay' && Object.keys(p.offsets).length === 2 &&
    p.offsets.mixamorig_RightArm.z === 45 && !('mixamorig_Head' in p.offsets),
    p ? JSON.stringify(Object.keys(p.offsets)) : 'null');
  const round = parsePreset(JSON.parse(JSON.stringify(p)));
  check('parsePreset: round-trip qua JSON giữ nguyên',
    round !== null && round.name === 'Chào tay' && round.offsets.mixamorig_Spine.x === 10);
  check('serializePreset: không có xương nào khác 0 -> null',
    serializePreset('Trống', new Map([['a', { x: 0, y: 0, z: 0 }]])) === null);
  check('serializePreset: tên rỗng -> null', serializePreset('', offsets) === null);
  check('parsePreset: offset vượt ±60 kẹp về 60',
    parsePreset({ name: 'X', offsets: { a: { x: 90, y: 0, z: 0 } } }).offsets.a.x === 60);
  check('parsePreset: sai định dạng -> null',
    parsePreset(null) === null && parsePreset({ name: 'X' }) === null &&
    parsePreset({ name: 'X', offsets: {} }) === null &&
    parsePreset({ name: '', offsets: { a: { x: 1, y: 0, z: 0 } } }) === null);
}
// Node không có sessionStorage: các hàm session phải trả về an toàn, không throw.
check('Node (không sessionStorage): save/list/load/delete trả null/[]/false, không throw',
  savePresetToSession('T', new Map([['a', { x: 1, y: 0, z: 0 }]])) === null &&
  Array.isArray(listPresetsFromSession()) && listPresetsFromSession().length === 0 &&
  loadPresetFromSession('T') === null && deletePresetFromSession('T') === false);
check('poseExportFileName: nhanvat2...fbx -> nhanvat2...-pose.glb',
  poseExportFileName('nhanvat2_1_mixamo_202228-28230600.fbx') === 'nhanvat2_1_mixamo_202228-28230600-pose.glb');
check('poseExportFileName: tên lạ -> làm sạch, rỗng -> fbx-pose-pose.glb',
  poseExportFileName('Thần Điêu (1).FBX') === 'Th_n_i_u_1-pose.glb' &&
  poseExportFileName('') === 'fbx-pose-pose.glb');

// ---------- 4) real FBX headers (read-only) ----------
console.log('\n=== real FBX files (read-only) ===');
const REAL_FILES = {
  nv2_mixamo: 'user/files/nhanvat2_1_mixamo_202228-28230600.fbx',
  nv2_anims: 'nhanvat23/nhanvat2_Rigged_Anims.fbx',
  nv3_anims: 'nhanvat23/nhanvat3_Rigged_Anims.fbx',
  thieulam: '.test-fbx/thieulam-Mixamo.fbx',
};
const realResults = {};
for (const [key, rel] of Object.entries(REAL_FILES)) {
  const full = path.join(HOME, 'workspace', rel);
  const exists = fs.existsSync(full);
  check(`${key}: file tồn tại (${rel})`, exists);
  if (!exists) { realResults[key] = { file: rel, exists: false }; continue; }
  const buf = fs.readFileSync(full);
  const h = parseFBXHeader(buf);
  check(`${key}: binary FBX, version ${h.version} trong [6000,9000]`,
    h.format === 'binary' && h.version >= 6000 && h.version <= 9000,
    `${h.format} v${h.version}, ${(buf.length / 1048576).toFixed(2)} MB`);
  check(`${key}: isFBX true, buffer rác false`, isFBX(buf) === true && isFBX(Buffer.from('hello world, not fbx at all........')) === false);
  realResults[key] = { file: rel, bytes: buf.length, format: h.format, version: h.version };
}

// ---------- 5) cây xương Mixamo ----------
console.log('\n=== bone tree (Mixamo 41 khớp) ===');
let boneNames = null;
const verifyPath = path.join(HOME, 'workspace/nhanvat23/nhanvat2_verify_fbx.json');
try {
  const v = JSON.parse(fs.readFileSync(verifyPath, 'utf8'));
  const names = v.bones || v.boneNames || v.skeleton || null;
  if (Array.isArray(names) && names.length) boneNames = names.map((n) => (typeof n === 'string' ? n : n.name)).filter(Boolean);
} catch { /* fallback: danh sách Mixamo chuẩn */ }
if (!boneNames) {
  boneNames = ['mixamorig_Hips', 'mixamorig_Spine', 'mixamorig_Spine1', 'mixamorig_Spine2', 'mixamorig_Neck', 'mixamorig_Head',
    'mixamorig_LeftShoulder', 'mixamorig_LeftArm', 'mixamorig_LeftForeArm', 'mixamorig_LeftHand',
    'mixamorig_RightShoulder', 'mixamorig_RightArm', 'mixamorig_RightForeArm', 'mixamorig_RightHand',
    'mixamorig_LeftUpLeg', 'mixamorig_LeftLeg', 'mixamorig_LeftFoot', 'mixamorig_LeftToeBase',
    'mixamorig_RightUpLeg', 'mixamorig_RightLeg', 'mixamorig_RightFoot', 'mixamorig_RightToeBase'];
}
{
  // Cha suy từ tên Mixamo: Hips là gốc; Spine<-Hips; Shoulder/UpLeg<-Hips...
  const parentOf = (n) => {
    if (n === 'mixamorig_Hips') return null;
    if (n === 'mixamorig_Spine') return 'mixamorig_Hips';
    if (n === 'mixamorig_Spine1') return 'mixamorig_Spine';
    if (n === 'mixamorig_Spine2') return 'mixamorig_Spine1';
    if (n === 'mixamorig_Neck') return 'mixamorig_Spine2';
    if (n === 'mixamorig_Head') return 'mixamorig_Neck';
    if (n.startsWith('mixamorig_LeftShoulder') || n.startsWith('mixamorig_RightShoulder')) return 'mixamorig_Spine2';
    if (n.includes('LeftArm')) return 'mixamorig_LeftShoulder';
    if (n.includes('RightArm')) return 'mixamorig_RightShoulder';
    if (n.includes('LeftForeArm')) return 'mixamorig_LeftArm';
    if (n.includes('RightForeArm')) return 'mixamorig_RightArm';
    if (n.includes('LeftHand')) return 'mixamorig_LeftForeArm';
    if (n.includes('RightHand')) return 'mixamorig_RightForeArm';
    if (n.includes('LeftUpLeg')) return 'mixamorig_Hips';
    if (n.includes('RightUpLeg')) return 'mixamorig_Hips';
    if (n.includes('LeftLeg')) return 'mixamorig_LeftUpLeg';
    if (n.includes('RightLeg')) return 'mixamorig_RightUpLeg';
    if (n.includes('LeftFoot')) return 'mixamorig_LeftLeg';
    if (n.includes('RightFoot')) return 'mixamorig_RightLeg';
    if (n.includes('LeftToeBase')) return 'mixamorig_LeftFoot';
    if (n.includes('RightToeBase')) return 'mixamorig_RightFoot';
    return null;
  };
  const flat = boneNames.map((name) => ({ name, parentName: parentOf(name) }));
  const tree = buildBoneTree(flat);
  const rows = flattenBoneTree(tree);
  check(`buildBoneTree/flatten: ${boneNames.length} xương vào -> ${rows.length} xương ra, không mất/không trùng`,
    rows.length === boneNames.length && new Set(rows.map((r) => r.name)).size === boneNames.length,
    `${rows.length} rows`);
  check('buildBoneTree: 1 gốc duy nhất là Hips',
    tree.length === 1 && tree[0].name === 'mixamorig_Hips', `roots=${tree.map((t) => t.name).join(',')}`);
  const head = rows.find((r) => r.name === 'mixamorig_Head');
  check('flattenBoneTree: Head ở độ sâu 5 (Hips>Spine>Spine1>Spine2>Neck>Head)',
    head && head.depth === 5, head ? `depth=${head.depth}` : 'không thấy Head');
}

// ---------- 6) HTML: import map + ids ----------
console.log('\n=== tools/fbx-pose-editor.html ===');
{
  const html = fs.readFileSync(path.resolve(DIR, '../tools/fbx-pose-editor.html'), 'utf8');
  check('HTML: import map three@0.160.0 qua cdn.jsdelivr.net (giống mẫu gltf-viewer)',
    html.includes('"three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"') &&
    html.includes('"three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"'));
  check('HTML: nạp đúng js/fbx-pose-editor-app.js (module)',
    html.includes('<script type="module" src="../js/fbx-pose-editor-app.js"></script>'));
  const ids = ['file-input', 'btn-import', 'viewport', 'bone-tree', 'bone-search', 'bone-count',
    'rot-x', 'rot-y', 'rot-z', 'rot-x-val', 'rot-y-val', 'rot-z-val', 'bone-selected-name',
    'btn-reset-bone', 'btn-reset-all', 'dev-max', 'dev-changed', 'dev-warn', 'dev-list',
    'preset-name', 'btn-preset-save', 'preset-select', 'btn-preset-load', 'btn-preset-delete',
    'btn-export-glb', 'btn-screenshot', 'btn-fit', 'load-progress', 'export-progress',
    'fbx-status', 'file-list', 'results', 'toast', 'empty-state', 'drop-hint'];
  const missing = ids.filter((id) => !html.includes(`id="${id}"`));
  check(`HTML: đủ ${ids.length} id mà app.js cần`, missing.length === 0, missing.length ? `thiếu: ${missing.join(', ')}` : '');
  check('HTML: ghi rõ trình duyệt không xuất FBX trực tiếp (chỉ GLB)',
    html.includes('không xuất FBX trực tiếp'));
  check('HTML: slider giới hạn ±60 trong markup', html.includes('min="-60" max="60"'));
  check('HTML: 1 dòng phân biệt với FBX Animation Player (chỉ phát clip)',
    html.includes('Chỉnh tư thế — khác') && html.includes('fbx-animation-player.html') &&
    html.includes('không phát clip/timeline'));
  check('HTML: KHÔNG có phần tử phát clip/timeline/playlist (đó là việc của Animation Player)',
    !/id="(seek|playlist|btn-play|btn-pause|btn-stop|speed-select|opt-loop|opt-autoplay)"/.test(html));
  const appJs = fs.readFileSync(path.resolve(DIR, '../js/fbx-pose-editor-app.js'), 'utf8');
  check('app.js: KHÔNG import tĩnh "three" (chỉ dynamic import trong trình duyệt)',
    !/^import .* from 'three';/m.test(appJs) && appJs.includes("await import('three')"));
  check('app.js: import DEFORM_DEG từ ./rigbiendang.js (không hard-code 15)',
    appJs.includes("from './rigbiendang.js'") && appJs.includes('DEFORM_DEG'));
  check('app.js: dùng GLTFExporter (xuất GLB), không có FBX writer',
    appJs.includes('GLTFExporter') && !/FBXExporter/i.test(appJs));
  check('app.js: KHÔNG phát clip (không AnimationMixer — đó là việc của Animation Player)',
    !appJs.includes('AnimationMixer') && !/playClip|mixer\.clipAction|mixer\.update/.test(appJs));
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Test pure helpers của FBX Pose Editor + header của 4 file FBX thật (read-only, ngoài repo). DEFORM_DEG=15 import từ js/rigbiendang.js. Slider ±60°, cảnh báo lệch > 15° so với tư thế gốc.',
  pass, fail,
  realFiles: realResults,
  boneCount: boneNames ? boneNames.length : 0,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
