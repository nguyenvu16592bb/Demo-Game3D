// test-fbx-auto-gen-ai.js — test js/fbx-auto-gen-ai-app.js (pure helpers).
// 1) Unit tests: planScaleFix / planUpAxisFix (bước tự làm riêng cho FBX),
//    buildPipelineSteps, summarizeAnalysis, analyzePoseDeformation
//    (detectDeformation), diagnoseToPlan qua engine Auto AI, HONESTY_NOTE.
// 2) REAL FBX files (READ-ONLY, never copied into the repo): parse header
//    của nhanvat2/3_Rigged_Anims.fbx, thieulam-Mixamo.fbx, mesh-only
//    out-mixamo-meshonly.fbx, boss1_2048_Anims.fbx.
// Writes test/test-fbx-auto-gen-ai.json. Run: node test/test-fbx-auto-gen-ai.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  HONESTY_NOTE, HONESTY_SHORT, FBX_EXPORT_NOTE,
  formatBytes, planScaleFix, planUpAxisFix,
  buildPipelineSteps, summarizeAnalysis, analyzePoseDeformation,
  buildAutoFixDiagnosis, diagnoseToPlan, detectDeformation,
  DEFORM_DEG, MAPPING_MIN_PCT, TRACK_ROLE,
  parseFBXHeader, computeFitDistance,
  inputKind, listNames, formatBlendReportLines, blendConvertCommand,
  continuedFromBlendNote, blendStepLabel,
  decompressBlendGzipTimed, applyBlendGzipInfo, blendErrorReportLines,
  BLEND_GZIP_TIMEOUT_MS,
} from '../js/fbx-auto-gen-ai-app.js';
import { analyzeBlend, BLEND_LIMITS } from '../js/blend-import.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-auto-gen-ai.json');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const TESTFBX = path.resolve(process.env.HOME, 'workspace/.test-fbx');
const BOSS = path.resolve(process.env.HOME, 'workspace/UniRig/results/boss_monster_run');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

console.log('=== honesty strings (import dùng lại từ engine) ===');
check('HONESTY_NOTE: đúng chuỗi engine autogen-ai-fix.js',
  HONESTY_NOTE === 'Tự sửa theo luật đo được, chạy ngay trong trình duyệt — không phải AI trên cloud, không gọi API ngoài', HONESTY_NOTE);
check('HONESTY_SHORT: "Luật đo được, chạy trong trình duyệt — không phải AI cloud"',
  HONESTY_SHORT === 'Luật đo được, chạy trong trình duyệt — không phải AI cloud');
check('FBX_EXPORT_NOTE: nói rõ không xuất FBX trực tiếp, xuất GLB rồi đổi qua Blender',
  FBX_EXPORT_NOTE.includes('không xuất FBX trực tiếp') && FBX_EXPORT_NOTE.includes('GLB') && FBX_EXPORT_NOTE.includes('Blender'));

console.log('\n=== planScaleFix (bước tự làm riêng — tỉ lệ FBX) ===');
{
  const cm = planScaleFix(180);
  check('180 đơn vị -> scale cm→m ×0.01', cm.action === 'scale' && cm.factor === 0.01, cm.detail);
  check('1.8 m -> none (đã đúng m)', planScaleFix(1.8).action === 'none');
  check('50 đơn vị (biên dưới cm) -> scale', planScaleFix(50).action === 'scale');
  check('300 đơn vị (biên trên cm) -> scale', planScaleFix(300).action === 'scale');
  check('0.4 m (ngoài khoảng) -> unknown, không đoán', planScaleFix(0.4).action === 'unknown');
  check('500 đơn vị (ngoài khoảng) -> unknown, không đoán', planScaleFix(500).action === 'unknown');
  check('NaN -> unknown', planScaleFix(NaN).action === 'unknown');
}

console.log('\n=== planUpAxisFix (bước tự làm riêng — hướng FBX) ===');
{
  const cases = [
    [{ axis: 'y', headEnd: 'max' }, 'none', null, 0],
    [{ axis: 'y', headEnd: 'min' }, 'rotate', 'x', 180],
    [{ axis: 'z', headEnd: 'max' }, 'rotate', 'x', -90],
    [{ axis: 'z', headEnd: 'min' }, 'rotate', 'x', 90],
    [{ axis: 'x', headEnd: 'max' }, 'rotate', 'z', 90],
    [{ axis: 'x', headEnd: 'min' }, 'rotate', 'z', -90],
  ];
  for (const [up, action, axis, deg] of cases) {
    const r = planUpAxisFix(up);
    check(`up ${up.axis}-${up.headEnd} -> ${action}${axis ? ` ${axis} ${deg}°` : ''}`,
      r.action === action && r.axis === axis && r.angleDeg === deg, r.detail);
  }
  check('up null -> unknown, không tự xoay', planUpAxisFix(null).action === 'unknown');
}

console.log('\n=== buildPipelineSteps / summarizeAnalysis ===');
const riggedAnalysis = {
  fileName: 'nhanvat2_Rigged_Anims.fbx', fileSize: 3134124, fbxVersion: 7400,
  boneCount: 41, skinnedMeshes: 1, meshCount: 2, vertCount: 50000, triCount: 50000,
  clipNames: ['Idle', 'Run'], textureCount: 2, heightRaw: 1.8, heightM: 1.8,
  upAxis: { axis: 'y', headEnd: 'max', confidence: 'high' },
  deformed: false, maxDeg: 2.5, joints: [], hasRig: true, hasClips: true,
};
const meshOnlyAnalysis = {
  ...riggedAnalysis, fileName: 'meshonly.fbx', boneCount: 0, skinnedMeshes: 0,
  clipNames: [], textureCount: 0, hasRig: false, hasClips: false,
  upAxis: { axis: 'z', headEnd: 'max', confidence: 'high' },
};
{
  const steps = buildPipelineSteps(riggedAnalysis);
  check('pipeline rigged: 7 bước đúng thứ tự id',
    steps.map((s) => s.id).join(',') === 'analyze,scale-up,autofix,rig,mapping,clip,export');
  check('pipeline rigged: bước scale-up ghi "không cần" (đã m + Y-up)',
    steps[1].label.includes('không cần'));
  check('pipeline rigged: bước rig ghi "Giữ rig sẵn có"',
    steps[2 + 1].label.includes('Giữ rig sẵn có'));
  check('pipeline rigged: bước clip ghi "clip của file"',
    steps[5].label.includes('clip của file'));
  const steps2 = buildPipelineSteps(meshOnlyAnalysis);
  check('pipeline mesh-only: bước scale-up ghi xoay (Z-up)',
    steps2[1].label.includes('xoay'));
  check('pipeline mesh-only: bước rig ghi "Tự rig mesh-only"',
    steps2[3].label.includes('Tự rig mesh-only'));
  check('pipeline mesh-only: bước clip ghi "procedural"',
    steps2[5].label.includes('procedural'));
  const lines = summarizeAnalysis(riggedAnalysis);
  const text = lines.join('\n');
  check('summarizeAnalysis: có đủ rig/clip/texture/chiều cao/hướng/biến dạng',
    text.includes('41 xương') && text.includes('2 clip') && text.includes('2 texture')
    && text.includes('1.80 m') && text.includes('Y') && text.includes('không (khớp lệch'));
  check('formatBytes: 3134124 -> 2.99 MB', formatBytes(3134124) === '2.99 MB', formatBytes(3134124));
  check('computeFitDistance(1.8m) > 0 và hữu hạn',
    Number.isFinite(computeFitDistance(1.8)) && computeFitDistance(1.8) > 0);
  check('TRACK_ROLE: armL->upperArmL, legL->thighL, hips->hips',
    TRACK_ROLE.armL === 'upperArmL' && TRACK_ROLE.legL === 'thighL' && TRACK_ROLE.hips === 'hips');
}

console.log('\n=== analyzePoseDeformation + diagnoseToPlan (engine Auto AI) ===');
{
  const rest = { Hips: [0, 0, 0, 1], RightArm: [0, 0, 0, 1], LeftUpLeg: [0, 0, 0, 1] };
  // Lệch 2 khớp cùng chiều (pose-bake): RightArm xoay X 70°, LeftUpLeg X 25°.
  const cur = {
    Hips: [0, 0, 0, 1],
    RightArm: [Math.sin(35 * Math.PI / 180), 0, 0, Math.cos(35 * Math.PI / 180)],
    LeftUpLeg: [Math.sin(12.5 * Math.PI / 180), 0, 0, Math.cos(12.5 * Math.PI / 180)],
  };
  const det = analyzePoseDeformation(cur, rest, null);
  check('deformed: 2 khớp lệch > 15°', det.deformed === true && det.joints.length === 2, `maxDeg ${det.maxDeg}`);
  check('ngưỡng DEFORM_DEG = 15', DEFORM_DEG === 15);
  const clean = analyzePoseDeformation(rest, rest, null);
  check('clean: tư thế nghỉ so với chính nó -> không biến dạng', clean.deformed === false && clean.maxDeg === 0);
  const diag = buildAutoFixDiagnosis(det, null);
  check('buildAutoFixDiagnosis: giữ joints + deformed', diag.deformed === true && diag.joints.length === 2);
  const plan = diagnoseToPlan(diag, 'human', { getPose: () => cur, getRestPose: () => rest, resetPose: () => {} });
  check('diagnoseToPlan: nguyên nhân pose-bake (2 khớp lệch cùng chiều)',
    plan.cause === 'pose-bake', `cause=${plan.cause}`);
  check('diagnoseToPlan: có bước reset-pose + recheck, honesty trong plan',
    plan.steps.some((s) => s.id === 'reset-pose') && plan.steps.some((s) => s.id === 'recheck')
    && plan.honesty === HONESTY_NOTE);
  check('MAPPING_MIN_PCT = 80', MAPPING_MIN_PCT === 80);
}

console.log('\n=== real FBX headers (read-only) ===');
const REAL_FILES = [
  { path: path.join(NV2, 'nhanvat2_Rigged_Anims.fbx'), note: 'rigged 41 khớp, 1.8 m' },
  { path: path.join(NV2, 'nhanvat3_Rigged_Anims.fbx'), note: 'rigged' },
  { path: path.join(TESTFBX, 'thieulam-Mixamo.fbx'), note: 'thieulam FBX' },
  { path: path.join(TESTFBX, 'out-mixamo-meshonly.fbx'), note: 'mesh-only (9.308 B)' },
  { path: path.join(BOSS, 'boss1_2048_Anims.fbx'), note: 'boss FBX' },
];
const fileResults = {};
for (const spec of REAL_FILES) {
  const name = path.basename(spec.path);
  const exists = fs.existsSync(spec.path);
  check(`${name}: file tồn tại (${spec.note})`, exists);
  if (!exists) { fileResults[name] = { exists: false }; continue; }
  const buf = fs.readFileSync(spec.path);
  let hdr = null, err = null;
  try { hdr = parseFBXHeader(buf); } catch (e) { err = e.message; }
  check(`${name}: parseFBXHeader -> binary, version ${hdr?.version ?? '?'}`,
    !!hdr && hdr.format === 'binary' && hdr.version >= 7000 && hdr.version <= 8000,
    err || `format=${hdr?.format} version=${hdr?.version}`);
  fileResults[name] = { exists: true, size: buf.length, format: hdr?.format, version: hdr?.version, note: spec.note };
}
// Ghi chú: tên file trong task (nhanvat2_1_mixamo_202228-28230600.fbx) KHÔNG
// tồn tại dưới dạng .fbx — chỉ có .glb cùng tên trong UniRig/results và
// ảnh chụp màn hình nhắc tên đó; test dùng nhanvat2_Rigged_Anims.fbx thay.
const namedFbx = path.join(process.env.HOME, 'workspace/nhanvat23/nhanvat2_1_mixamo_202228-28230600.fbx');
check('ghi chú: nhanvat2_1_mixamo_202228-28230600.fbx KHÔNG tồn tại (chỉ có .glb) — test dùng file rigged thật thay thế',
  !fs.existsSync(namedFbx));

console.log('\n=== .blend / GLB input (js/blend-import.js + helpers) ===');
// Fixture .blend TỔNG HỢP (cùng layout với test/test-blend-import.js):
// VM không có Blender nên KHÔNG có file .blend thật — buffer tự tạo
// theo đúng layout .blend (header 5.1 + block OB/ME/AR/AC mẫu).
{
  const enc = new TextEncoder();
  const concat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  };
  const u32buf = (v, le) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, le); return b; };
  const buildHeader = ({ version = '510', pointer = '_', endian = 'v' } = {}) =>
    concat(enc.encode('BLENDER'), enc.encode(pointer + endian + version));
  const buildBlock = (code, data, { pointerSize = 8, littleEndian = true, sdnaIndex = 0, count = 1 } = {}) =>
    concat(enc.encode(code), u32buf(data.length, littleEndian), new Uint8Array(pointerSize),
      u32buf(sdnaIndex, littleEndian), u32buf(count, littleEndian), data);
  const buildIDData = (name, pointerSize = 8) => {
    const data = new Uint8Array(4 * pointerSize + 66);
    data.set(enc.encode(name), 4 * pointerSize);
    return data;
  };
  const sampleBlend = concat(
    buildHeader(),
    buildBlock('OB  ', buildIDData('OBCube', 8)),
    buildBlock('ME  ', buildIDData('MECube', 8)),
    buildBlock('AR  ', buildIDData('ARArmature', 8)),
    buildBlock('AC  ', buildIDData('ACWalk', 8)),
    buildBlock('ENDB', new Uint8Array(0), { count: 0 }),
  );
  check('inputKind: .blend -> blend (kể cả .BLEND hoa)', inputKind('hero.blend') === 'blend' && inputKind('HERO.BLEND') === 'blend');
  check('inputKind: .glb -> glb, .fbx -> fbx', inputKind('hero.glb') === 'glb' && inputKind('hero.fbx') === 'fbx');
  check('inputKind: .txt / rỗng -> null (không nhận)', inputKind('hero.txt') === null && inputKind('') === null);
  check('BLEND_LIMITS: 6 mã phần không đọc được', BLEND_LIMITS.length === 6
    && BLEND_LIMITS.join(',') === 'mesh-vertices,skin-weights,animation-curves,modifiers,materials-textures,shape-keys');
  const rep = await analyzeBlend(sampleBlend);
  check('analyzeBlend (fixture tổng hợp): ok, Blender 5.1, 5 block',
    rep.ok === true && rep.header.versionLabel === '5.1' && rep.totalBlocks === 5,
    `ok=${rep.ok} version=${rep.header?.versionLabel} blocks=${rep.totalBlocks}`);
  check('analyzeBlend: tên OB/ME/AR/AC đọc được', rep.names.objectNames.join(',') === 'OBCube'
    && rep.names.meshNames.join(',') === 'MECube' && rep.names.armatureNames.join(',') === 'ARArmature'
    && rep.names.actionNames.join(',') === 'ACWalk');
  check('analyzeBlend: unreadable = BLEND_LIMITS', rep.unreadable.length === 6 && rep.unreadable.every((c) => BLEND_LIMITS.includes(c)));
  check('analyzeBlend: không nén (compressed false)', rep.compressed === false);
  const repGz = await analyzeBlend(zlib.gzipSync(sampleBlend));
  check('analyzeBlend gzip: ok, compressed true, tên vẫn đọc được',
    repGz.ok === true && repGz.compressed === true && repGz.names.objectNames.join(',') === 'OBCube');
  // Sửa gzip 2026-12-01: handleBlend giải nén trước rồi mới analyzeBlend(raw)
  // nên report mất cờ nén + sai fileSize; applyBlendGzipInfo khôi phục từ
  // bước gzip / File gốc; decompressBlendGzipTimed chặn treo DecompressionStream.
  check('BLEND_GZIP_TIMEOUT_MS: 15000', BLEND_GZIP_TIMEOUT_MS === 15000);
  const rawGz = await decompressBlendGzipTimed(zlib.gzipSync(sampleBlend));
  check('decompressBlendGzipTimed: gzip fixture -> 524 B, đầu BLENDER',
    rawGz.length === sampleBlend.length && new TextDecoder().decode(rawGz.slice(0, 7)) === 'BLENDER');
  const repPlain2 = await analyzeBlend(sampleBlend);
  applyBlendGzipInfo(repPlain2, { name: 'hero.blend', size: 98 }, { compressed: true });
  const gzText = formatBlendReportLines(repPlain2, 'hero.blend').join('\n');
  check('applyBlendGzipInfo (gzip): báo cáo ghi "Nén: gzip" + "(98 B)" + cảnh báo gzip',
    gzText.includes('Nén: gzip (đã giải nén để đọc)') && gzText.includes('File: hero.blend (98 B)')
    && gzText.includes('File was gzip-compressed') && gzText.includes('Block: 5 block') && gzText.includes('OBCube'));
  const repPlain3 = await analyzeBlend(sampleBlend);
  applyBlendGzipInfo(repPlain3, { name: 'hero.blend', size: 524 }, { compressed: false });
  check('applyBlendGzipInfo (không nén): giữ "không nén" + "(524 B)"',
    formatBlendReportLines(repPlain3, 'hero.blend').join('\n').includes('Nén: không nén')
    && repPlain3.fileSize === 524 && repPlain3.compressed === false);
  const errLines = blendErrorReportLines('hero.blend', new Error('Không giải nén được file .blend nén gzip')).join('\n');
  check('blendErrorReportLines: có tên file + đúng message lỗi, không gán NOT_BLEND',
    errLines.includes('File: hero.blend') && errLines.includes('Không giải nén được') && !errLines.includes('NOT_BLEND'));
  const repBad = await analyzeBlend(enc.encode('NOTBLENDER--v510xxxxxxxxxxxx'));
  check('analyzeBlend file header sai: ok false, NOT_BLEND', repBad.ok === false && repBad.code === 'NOT_BLEND');
  const lines = formatBlendReportLines(rep, 'hero.blend');
  const text = lines.join('\n');
  check('formatBlendReportLines: có Blender 5.1 + pointer 8 B + little-endian',
    text.includes('Blender: 5.1') && text.includes('pointer 8 B') && text.includes('little-endian'), lines[1]);
  check('formatBlendReportLines: có Block: 5 block + tên OBCube/MECube/ARArmature/ACWalk',
    text.includes('Block: 5 block') && text.includes('OBCube') && text.includes('ACWalk'));
  check('formatBlendReportLines: NÊU RÕ phần không đọc được (đỉnh mesh, skin weight, curve animation)',
    text.includes('Không đọc được: đỉnh mesh, skin weight, curve animation'));
  check('formatBlendReportLines: câu trung thực "Trình duyệt không đọc hết file .blend — cần chuyển đổi trong Blender trước"',
    text.includes('Trình duyệt không đọc hết file .blend — cần chuyển đổi trong Blender trước'));
  const badLines = formatBlendReportLines(repBad, 'hero.blend').join('\n');
  check('formatBlendReportLines (file lỗi): có mã BLEND: NOT_BLEND', badLines.includes('BLEND: NOT_BLEND'));
  check('listNames: 12 tên -> hiện 10 + "+2"', listNames(Array.from({ length: 12 }, (_, i) => `OB${i}`)) === 'OB0, OB1, OB2, OB3, OB4, OB5, OB6, OB7, OB8, OB9 +2');
  check('listNames: rỗng -> —', listNames([]) === '—');
  check('blendConvertCommand GLB: đúng lệnh CLI', blendConvertCommand('hero.blend') === 'blender --background hero.blend --python export_blend_to_glb.py -- out.glb', blendConvertCommand('hero.blend'));
  check('blendConvertCommand FBX: đúng lệnh CLI', blendConvertCommand('hero.blend', 'fbx') === 'blender --background hero.blend --python export_blend_to_fbx.py -- out.fbx');
  const pend = { fileName: 'hero.blend', version: '5.1' };
  check('continuedFromBlendNote: tên khớp (hero.glb) -> ghi khớp tên gốc',
    continuedFromBlendNote(pend, 'hero.glb').includes('khớp tên gốc'));
  check('continuedFromBlendNote: tên khác (other.glb) -> ghi "file chuyển đổi", không khẳng định khớp tên',
    continuedFromBlendNote(pend, 'other.glb').includes('file chuyển đổi') && !continuedFromBlendNote(pend, 'other.glb').includes('khớp tên gốc'));
  check('continuedFromBlendNote: pending null -> null', continuedFromBlendNote(null, 'hero.glb') === null);
  check('blendStepLabel: bắt đầu "0. Phân tích .blend"',
    blendStepLabel({ fileName: 'hero.blend', version: '5.1', totalBlocks: 5 }).startsWith('0. Phân tích .blend'));
  const stepsBlend = buildPipelineSteps(riggedAnalysis, { blend: { fileName: 'hero.blend', version: '5.1', totalBlocks: 5 } });
  check('buildPipelineSteps với .blend: 8 bước, bước đầu id blend',
    stepsBlend.length === 8 && stepsBlend[0].id === 'blend' && stepsBlend[0].label.startsWith('0. Phân tích .blend'));
  check('buildPipelineSteps không .blend: vẫn 7 bước như cũ', buildPipelineSteps(riggedAnalysis).length === 7);
  const html = fs.readFileSync(path.resolve(process.env.HOME, 'workspace/Demo-Game3D/tools/fbx-auto-gen-ai.html'), 'utf8');
  check('HTML: file input accept gồm .blend và .glb', html.includes('accept=".fbx,.blend,.glb"'));
  check('HTML: nút Import đổi nhãn "Import FBX / Blend / GLB"', html.includes('Import FBX / Blend / GLB'));
  check('HTML: dropzone nhận .blend / .glb', html.includes('Kéo-thả file .fbx / .blend / .glb'));
  check('HTML: có bước "0. Phân tích .blend" trong danh sách bước', html.includes('0. Phân tích .blend'));
  check('HTML: có link tải script export GLB + FBX (download)',
    html.includes('href="../scripts/export_blend_to_glb.py"') && html.includes('download="export_blend_to_glb.py"')
    && html.includes('href="../scripts/export_blend_to_fbx.py"') && html.includes('download="export_blend_to_fbx.py"'));
  check('HTML: có câu trung thực về giới hạn .blend', html.includes('Trình duyệt không đọc hết file .blend — cần chuyển đổi trong Blender trước'));
  check('HTML: có #blend-report + #blend-convert + #blend-cli + nút sao chép lệnh',
    html.includes('id="blend-report"') && html.includes('id="blend-convert"') && html.includes('id="blend-cli"') && html.includes('id="btn-copy-blend-cli"'));
  check('HTML: hướng dẫn 2 cách chạy trong Blender (dòng lệnh + Scripting UI)',
    html.includes('Dòng lệnh') && html.includes('Scripting') && html.includes('Run Script'));
  const appSrc = fs.readFileSync(path.resolve(process.env.HOME, 'workspace/Demo-Game3D/js/fbx-auto-gen-ai-app.js'), 'utf8');
  check('JS: không còn reject .blend bằng "Chỉ nhận file .fbx"', !appSrc.includes("Chỉ nhận file .fbx'"));
  check('JS: dùng analyzeBlend + runSteps cho .blend', appSrc.includes('analyzeBlend') && appSrc.includes('runSteps'));
  check('JS: bước gzip dùng decompressBlendGzipTimed + applyBlendGzipInfo (chặn treo DecompressionStream, báo cáo gzip đúng)',
    appSrc.includes('decompressBlendGzipTimed') && appSrc.includes('applyBlendGzipInfo') && appSrc.includes('blendErrorReportLines'));
  check('JS: GLB qua GLTFLoader.parseAsync', appSrc.includes('GLTFLoader') && appSrc.includes('parseAsync'));
  check('JS: có biến session pendingBlend', appSrc.includes('pendingBlend'));
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-helper tests for FBX Auto Gen AI + read-only FBX header checks. The named task file nhanvat2_1_mixamo_202228-28230600.fbx does not exist as .fbx (only .glb); nhanvat2_Rigged_Anims.fbx (rigged, 41 joints, 1.8 m) is used instead.',
  files: fileResults,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
