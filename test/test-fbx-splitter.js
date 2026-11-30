// test-fbx-splitter.js — test js/fbx-splitter-app.js (pure helpers).
// 1) Synthetic unit tests: ten file (sanitize / output name), clamp khung,
//    cat track (noi suy bien, dich ve 0, quaternion chuan hoa, track rong),
//    cat clip (full-range = khong cat, cat that = dung duration + track),
//    ke hoach tach (chon tay / chon tat ca / cat khung / ten file).
// 2) REAL FBX files (READ-ONLY, never copied into the repo): header-only
//    parse of the Mixamo + rigged files in ~/workspace/user/files and
//    ~/workspace/nhanvat23 — asserts binary format + known versions
//    (Mixamo nv2 7700, Mixamo nv3 7300, Anims 7400, thieulam 7300,
//    measured 2026-11-30). Full load/split/verify chay o browser probe
//    ~/workspace/fbx-pages-test/fbx-splitter/.
// Writes test/test-fbx-splitter.json. Run: node test/test-fbx-splitter.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatBytes, formatNumber, describeClip, parseFBXHeader,
  sanitizeClipName, stripExtension, clipOutputName,
  clampFrameRange, trimTrackKeys, trimClipData, buildSplitPlan,
} from '../js/fbx-splitter-app.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-splitter.json');
const USER_FILES = path.resolve(process.env.HOME, 'workspace/user/files');
const NV23 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;

console.log('=== ten file ===');
check('sanitizeClipName: "Idle 01" -> Idle_01', sanitizeClipName('Idle 01') === 'Idle_01', sanitizeClipName('Idle 01'));
check('sanitizeClipName: "Attack/Combo" -> Attack_Combo', sanitizeClipName('Attack/Combo') === 'Attack_Combo');
check('sanitizeClipName: "Take 001" -> Take_001', sanitizeClipName('Take 001') === 'Take_001');
check('sanitizeClipName: "" -> clip', sanitizeClipName('') === 'clip');
check('sanitizeClipName: "  __Run__ " -> Run', sanitizeClipName('  __Run__ ') === 'Run');
check('sanitizeClipName: "Chạy nhanh" -> Ch_y_nhanh', sanitizeClipName('Chạy nhanh') === 'Ch_y_nhanh', sanitizeClipName('Chạy nhanh'));
check('stripExtension: "nhanvat2_Rigged_Anims.fbx" -> nhanvat2_Rigged_Anims',
  stripExtension('nhanvat2_Rigged_Anims.fbx') === 'nhanvat2_Rigged_Anims');
check('stripExtension: duong dan Windows giu ten goc',
  stripExtension('C:\\models\\hero.fbx') === 'hero');
check('clipOutputName: base + Idle -> nhanvat2_Rigged_Anims_Idle.glb',
  clipOutputName('nhanvat2_Rigged_Anims.fbx', 'Idle') === 'nhanvat2_Rigged_Anims_Idle.glb');
check('clipOutputName: clip co khoang trang/slash duoc lam sach',
  clipOutputName('mixamo.fbx', 'Attack/Combo 2') === 'mixamo_Attack_Combo_2.glb');
check('clipOutputName: 2 clip khac nhau -> 2 ten khac nhau',
  clipOutputName('a.fbx', 'Idle') !== clipOutputName('a.fbx', 'Run'));

console.log('\n=== clampFrameRange ===');
{
  const r = clampFrameRange(1, 60, 60);
  check('full range 1-60 giu nguyen', r.from === 1 && r.to === 60);
  const a = clampFrameRange(0, 999, 60);
  check('from<1 / to>max -> clamp ve 1-60', a.from === 1 && a.to === 60, `${a.from}-${a.to}`);
  const b = clampFrameRange(50, 10, 60);
  check('from>to -> dao lai 10-50', b.from === 10 && b.to === 50, `${b.from}-${b.to}`);
  const c = clampFrameRange('x', undefined, 30);
  check('from/to khong phai so -> 1-max', c.from === 1 && c.to === 30, `${c.from}-${c.to}`);
  const d = clampFrameRange(5, 5, 60);
  check('1 khung duy nhat 5-5 hop le', d.from === 5 && d.to === 5);
}

console.log('\n=== trimTrackKeys ===');
{
  // Position tuyen tinh: times [0,1,2], x = 0/10/20.
  const cut = trimTrackKeys([0, 1, 2], [0, 0, 0, 10, 0, 0, 20, 0, 0], 3, 0.5, 1.5);
  check('cat 0.5-1.5: times [0, 0.5, 1]', cut.times.length === 3 && approx(cut.times[0], 0) && approx(cut.times[1], 0.5) && approx(cut.times[2], 1), cut.times.join(','));
  check('cat 0.5-1.5: x noi suy 5 / 10 / 15',
    approx(cut.values[0], 5) && approx(cut.values[3], 10) && approx(cut.values[6], 15), cut.values.join(','));
}
{
  const cut = trimTrackKeys([0, 1, 2], [0, 0, 0, 10, 0, 0, 20, 0, 0], 3, 0, 2);
  check('full range: giu nguyen 3 key, bat dau 0',
    cut.times.length === 3 && cut.times[0] === 0 && cut.times[2] === 2 && cut.values[6] === 20);
}
{
  // Quaternion: identity -> xoay 90 do quanh Y (0, sin45, 0, cos45).
  const q = [0, 0, 0, 1, 0, 0.70710678, 0, 0.70710678];
  const cut = trimTrackKeys([0, 1], q, 4, 0.5, 0.5, { quaternion: true });
  check('1 khung (t0==t1): 1 key tai 0', cut.times.length === 1 && cut.times[0] === 0, cut.times.join(','));
  const len = Math.hypot(...cut.values);
  check('quaternion noi suy duoc chuan hoa (|q| = 1)', approx(len, 1, 1e-6), `|q|=${len}`);
  check('quaternion nlerp giua: y ~ sin(22.5deg)', approx(cut.values[1], 0.38268343, 1e-4), `y=${cut.values[1]}`);
}
{
  const cut = trimTrackKeys([], [], 3, 0, 1);
  check('track rong -> rong, khong crash', cut.times.length === 0 && cut.values.length === 0);
  const one = trimTrackKeys([0.7], [3, 4, 5], 3, 0, 1);
  check('track 1 key trong khoang -> 3 key (2 bien + key giua) cung gia tri',
    one.times.length === 3 && one.times[0] === 0 && approx(one.times[1], 0.7) && approx(one.times[2], 1)
    && one.values[0] === 3 && one.values[3] === 3 && one.values[6] === 3, one.times.join(','));
  const out = trimTrackKeys([5, 6], [1, 2, 3, 4, 5, 6], 3, 0, 1);
  check('key ngoai khoang -> clamp ve gia tri dau (bien 0 va 1)',
    out.times.length === 2 && out.values[0] === 1 && out.values[3] === 1);
}
{
  // Morph track itemSize 1.
  const cut = trimTrackKeys([0, 1, 2], [0, 0.5, 1], 1, 0.5, 1.5);
  check('morph track (itemSize 1): 0.25 / 0.5 / 0.75',
    cut.times.length === 3 && approx(cut.values[0], 0.25) && approx(cut.values[1], 0.5) && approx(cut.values[2], 0.75), cut.values.join(','));
}

console.log('\n=== trimClipData ===');
{
  const clip = {
    name: 'Run', duration: 2,
    tracks: [
      { name: 'Hips.position', times: [0, 1, 2], values: [0, 0, 0, 10, 0, 0, 20, 0, 0], itemSize: 3 },
      { name: 'Hips.quaternion', times: [0, 1, 2], values: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], itemSize: 4 },
    ],
  };
  const full = trimClipData(clip, 1, 61, 30);
  check('full range 1-61 @30fps: trimmed=false, tra clip goc',
    full.trimmed === false && full.clip === clip && full.frames === 61);
  const cut = trimClipData(clip, 16, 46, 30);
  check('cat khung 16-46: trimmed=true, duration 1.0s',
    cut.trimmed === true && approx(cut.clip.duration, 1.0), `dur=${cut.clip.duration}`);
  check('cat clip: track bat dau 0, ket thuc 1.0',
    approx(cut.clip.tracks[0].times[0], 0) && approx(cut.clip.tracks[0].times.at(-1), 1.0), cut.clip.tracks[0].times.join(','));
  check('cat clip: quaternion van chuan hoa',
    cut.clip.tracks[1].values.every((v, i) => i % 4 !== 3 || approx(Math.hypot(
      cut.clip.tracks[1].values[i - 3], cut.clip.tracks[1].values[i - 2],
      cut.clip.tracks[1].values[i - 1], v), 1, 1e-6)));
  check('cat clip: ten clip giu nguyen', cut.clip.name === 'Run');
  const noFps = trimClipData(clip, 1, 10, null);
  check('khong co fps -> khong cat duoc (trimmed=false)', noFps.trimmed === false && noFps.frames === null);
}

console.log('\n=== buildSplitPlan ===');
{
  const clips = [
    { name: 'Idle', duration: 2, frames: 61, fpsEstimate: 30, tracks: 10, totalKeys: 100 },
    { name: 'Run', duration: 1, frames: 31, fpsEstimate: 30, tracks: 12, totalKeys: 120 },
    { name: 'Attack', duration: 1.5, frames: 46, fpsEstimate: 30, tracks: 11, totalKeys: 110 },
  ];
  const all = buildSplitPlan(clips, [0, 1, 2], new Map(), 'nv2.fbx');
  check('chon tat ca: 3 item', all.length === 3);
  check('plan: ten file theo ten clip',
    all[0].outName === 'nv2_Idle.glb' && all[1].outName === 'nv2_Run.glb' && all[2].outName === 'nv2_Attack.glb',
    all.map((p) => p.outName).join(', '));
  check('plan mac dinh: full khung, trimmed=false',
    all.every((p) => p.trimmed === false && p.fromFrame === 1 && p.toFrame === p.frames));
  const some = buildSplitPlan(clips, new Set([1]), new Map([[1, { from: 6, to: 20 }]]), 'nv2.fbx');
  check('chon tay 1 clip + cat khung: 1 item, trimmed=true, 6-20',
    some.length === 1 && some[0].clipName === 'Run' && some[0].trimmed === true && some[0].fromFrame === 6 && some[0].toFrame === 20);
  const none = buildSplitPlan(clips, [], new Map(), 'nv2.fbx');
  check('khong chon clip nao -> plan rong', none.length === 0);
  const clamped = buildSplitPlan(clips, [0], new Map([[0, { from: 0, to: 999 }]]), 'nv2.fbx');
  check('khoang cat vuot gioi han -> clamp ve 1-61',
    clamped[0].fromFrame === 1 && clamped[0].toFrame === 61 && clamped[0].trimmed === false);
}

console.log('\n=== describeClip (dinh nghia tai js/fbx-splitter-app.js) ===');
{
  const d = describeClip({
    name: 'Walk', duration: 1.0,
    tracks: [
      { name: 'Hips.position', times: Float32Array.from([0, 1 / 30, 2 / 30, 1]), values: new Float32Array(12) },
      { name: 'LeftArm.quaternion', times: Float32Array.from([0, 1 / 30, 2 / 30, 1]), values: new Float32Array(16) },
    ],
  });
  check('describeClip: 2 tracks, fps 30, frames 31',
    d.tracks === 2 && d.fpsEstimate === 30 && d.frames === 31, `fps=${d.fpsEstimate} frames=${d.frames}`);
  check('formatBytes: 4727888 -> 4.51 MB', formatBytes(4727888) === '4.51 MB');
  check('formatNumber re-export: 50000 -> 50,000', formatNumber(50000) === '50,000');
}

// ---------- real FBX files: header only (read-only) ----------
console.log('\n=== real FBX headers (read-only) ===');
const realFiles = {
  mixamo: { path: path.join(USER_FILES, 'nhanvat2_1_mixamo_202228-28230600.fbx'), version: 7700 },
  mixamoNv3: { path: path.join(USER_FILES, 'nhanvat3_1_mixamo_202203.fbx'), version: 7300 },
  nv2Anims: { path: path.join(NV23, 'nhanvat2_Rigged_Anims.fbx'), version: 7400 },
  nv3Anims: { path: path.join(NV23, 'nhanvat3_Rigged_Anims.fbx'), version: 7400 },
  thieulam: { path: path.join(USER_FILES, 'thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx'), version: 7300 },
};
const headerResults = {};
for (const [key, spec] of Object.entries(realFiles)) {
  const buf = fs.readFileSync(spec.path);
  const h = parseFBXHeader(buf);
  check(`${key}: binary FBX version ${spec.version}`,
    h.format === 'binary' && h.version === spec.version, `got ${h.format} ${h.version}, ${formatBytes(buf.length)}`);
  headerResults[key] = { file: path.basename(spec.path), size: buf.length, ...h };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-helper tests for js/fbx-splitter-app.js. Real FBX files are header-parsed read-only (no copies in the repo); full load/split/verify (clip counts, per-clip GLB export + re-parse) is verified in the real browser probe ~/workspace/fbx-pages-test/fbx-splitter/.',
  pass, fail,
  realHeaders: headerResults,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
