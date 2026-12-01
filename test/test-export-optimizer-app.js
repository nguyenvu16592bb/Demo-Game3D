// test-export-optimizer-app.js — test js/export-optimizer-app.js (pure helpers, Node-safe).
// 1) Synthetic unit tests (levels, validation, GLB analysis on REAL files
//    read-only, keyframe math: slerp / decimate / resample / quantize /
//    track error, compare table, wrist-bone picker, motion signature,
//    cancel token, step progress).
// 2) Static checks on tools/export-optimizer.html + index.html (1 card line)
//    + js/i18n.js (EXPORT-OPT block, old keys untouched).
// Writes test/test-export-optimizer-app.json. Run: node test/test-export-optimizer-app.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_BYTES, EXPORT_OPT_LEVELS, EXPORT_LEVEL_IDS, levelById, suggestLevel,
  validateExportFile, analyzeGLB,
  slerpQuat, quatAngleDeg, sampleValues, valueError,
  decimateKeys, isConstantTrack, resampleKeys, quantizeValues, trackErrorAt,
  buildExportCompareRows, findWristBoneNames,
  clipMotionSignature, motionSignaturesEqual,
  OPTIMIZE_STEPS, stepProgress, createCancelToken,
  normalizeCoreAnalysis, checkGatesLocal,
  formatBytes, reductionPercent,
} from '../js/export-optimizer-app.js';
// Builder-1 core (pure, Node-safe) — dùng để kiểm normalizeCoreAnalysis
// trên file thật: số logic của core vs số vật lý của trang này.
import * as b1 from '../js/export-optimizer-core.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-export-optimizer-app.json');
const HOME = process.env.HOME;
const BOSS1 = path.resolve(HOME, 'workspace/user/files/boss1_rigged_14clips_14_1ua3.glb');
const BOSS1_SMOOTH = path.resolve(HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb');
const NV2 = path.resolve(HOME, 'workspace/UniRig/results/mixamo_new_run_fixed_v9/nhanvat2_1_mixamo_202228_CMU_Animated_v9.glb');
const NV3 = path.resolve(HOME, 'workspace/UniRig/results/mixamo_new_run_fixed_v9/nhanvat3_1_mixamo_202203_CMU_Animated_v9.glb');
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- levels ----------
console.log('=== levels ===');
check('4 levels: light/medium/max/custom', EXPORT_LEVEL_IDS.join(',') === 'light,medium,max,custom');
check('levelById(max): 2 deg / 5 mm / 15 fps', (() => { const l = levelById('max'); return l.angleDeg === 2 && l.posMm === 5 && l.fps === 15; })());
check('levelById unknown falls back to medium', levelById('nope').id === 'medium');
check('suggestLevel: anim-heavy file -> max', suggestLevel(13762900, 8917444).id === 'max');
check('suggestLevel: anim-light file -> light', suggestLevel(3707512, 397168).id === 'light');
check('suggestLevel: no anim info -> medium', suggestLevel(1000000, 0).id === 'medium');

// ---------- validation ----------
console.log('=== validate ===');
check('validate .glb ok', validateExportFile('a.glb', 1000).ok);
check('validate .fbx ok', validateExportFile('a.fbx', 1000).ok);
check('validate .png rejected', !validateExportFile('a.png', 1000).ok);
check('validate >100MB rejected', !validateExportFile('a.glb', MAX_BYTES + 1).ok);
check('validate empty rejected', !validateExportFile('a.glb', 0).ok);

// ---------- analyzeGLB on REAL files (read-only) ----------
console.log('=== analyzeGLB (real files) ===');
function checkGLB(p, exp) {
  const buf = fs.readFileSync(p);
  const a = analyzeGLB(buf);
  const name = path.basename(p);
  check(`${name}: ok + total == file size (${buf.length})`, a.ok && a.total === buf.length, a.reason || '');
  check(`${name}: meshBytes == ${exp.mesh}`, a.meshBytes === exp.mesh, `got ${a.meshBytes}`);
  check(`${name}: animBytes == ${exp.anim}`, a.animBytes === exp.anim, `got ${a.animBytes}`);
  check(`${name}: textureBytes == ${exp.tex}`, a.textureBytes === exp.tex, `got ${a.textureBytes}`);
  check(`${name}: clips == ${exp.clips}, animKeys == ${exp.keys}`, a.clips.length === exp.clips && a.animKeys === exp.keys, `got ${a.clips.length} clips / ${a.animKeys} keys`);
  check(`${name}: tris == ${exp.tris}`, a.tris === exp.tris, `got ${a.tris}`);
  return a;
}
const aBoss1 = checkGLB(BOSS1, { mesh: 2315728, anim: 397168, tex: 792041, clips: 14, keys: 33660, tris: 50000 });
const aSmooth = checkGLB(BOSS1_SMOOTH, { mesh: 2315728, anim: 745888, tex: 792041, clips: 14, keys: 43032, tris: 50000 });
const aNv2 = checkGLB(NV2, { mesh: 2149944, anim: 8917444, tex: 2118890, clips: 24, keys: 669032, tris: 47000 });
const aNv3 = checkGLB(NV3, { mesh: 2182808, anim: 8917444, tex: 2280933, clips: 24, keys: 669032, tris: 47000 });
check('boss1 SMOOTHED carries orphaned bytes (other == 397168 == orig anim bytes)', aSmooth.otherBytes === 397168, `got ${aSmooth.otherBytes}`);
check('boss1 orig has no orphaned bytes', aBoss1.otherBytes === 0, `got ${aBoss1.otherBytes}`);
check('nv2 anim share is 65% (8917444/13762900)', Math.abs(aNv2.animBytes / aNv2.total - 0.648) < 0.005, `${(aNv2.animBytes / aNv2.total * 100).toFixed(1)}%`);
check('analyzeGLB rejects non-GLB', analyzeGLB(new Uint8Array([1, 2, 3, 4])).ok === false);
check('nv2 has 12 _Armature clips (duplicate candidates)', aNv2.clips.filter((c) => c.name.endsWith('_Armature')).length === 12, `got ${aNv2.clips.filter((c) => c.name.endsWith('_Armature')).length}`);
results.glbBreakdown = {
  boss1: { total: aBoss1.total, mesh: aBoss1.meshBytes, anim: aBoss1.animBytes, tex: aBoss1.textureBytes, json: aBoss1.jsonBytes, other: aBoss1.otherBytes },
  boss1Smooth: { total: aSmooth.total, mesh: aSmooth.meshBytes, anim: aSmooth.animBytes, tex: aSmooth.textureBytes, json: aSmooth.jsonBytes, other: aSmooth.otherBytes },
  nv2: { total: aNv2.total, mesh: aNv2.meshBytes, anim: aNv2.animBytes, tex: aNv2.textureBytes, json: aNv2.jsonBytes, other: aNv2.otherBytes },
  nv3: { total: aNv3.total, mesh: aNv3.meshBytes, anim: aNv3.animBytes, tex: aNv3.textureBytes, json: aNv3.jsonBytes, other: aNv3.otherBytes },
};

// ---------- quaternion / sampling math ----------
console.log('=== keyframe math ===');
const qIdent = [0, 0, 0, 1];
const q90z = [0, 0, Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)];
check('quatAngleDeg(ident, ident) == 0', quatAngleDeg(qIdent, qIdent) === 0);
check('quatAngleDeg(ident, 90deg Z) == 90', Math.abs(quatAngleDeg(qIdent, q90z) - 90) < 1e-9, `${quatAngleDeg(qIdent, q90z)}`);
check('slerp midpoint of 0->90deg is 45deg', Math.abs(quatAngleDeg(qIdent, slerpQuat(qIdent, q90z, 0.5)) - 45) < 1e-9);
check('sampleValues lerps vector midpoint', (() => {
  const v = sampleValues([0, 1, 2], [0, 0, 0, 2, 0, 0, 4, 0, 0], 3, 0.5, false);
  return Math.abs(v[0] - 1) < 1e-9;
})());
check('sampleValues clamps outside range', sampleValues([0, 1], [5, 6], 1, 99, false)[0] === 6);
check('valueError vector distance', Math.abs(valueError([0, 0, 0], [3, 4, 0], false) - 5) < 1e-9);

// ---------- decimate / constant / resample / quantize ----------
console.log('=== decimate / resample / quantize ===');
{
  // Straight line: all interior keys removable.
  const times = [0, 0.25, 0.5, 0.75, 1];
  const vals = [0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0];
  const d = decimateKeys(times, vals, 3, 0.001, false);
  check('decimate straight line keeps only 2 keys', d.kept === 2 && d.removed === 3, `kept=${d.kept}`);
  // V-shaped (peak at 0.5): peak key must survive.
  const vals2 = [0, 1, 2, 1, 0];
  const d2 = decimateKeys([0, 0.25, 0.5, 0.75, 1], vals2, 1, 0.1, false);
  check('decimate keeps peak key of V shape', d2.times.includes(0.5) && d2.kept === 3, `kept=${d2.kept} times=${d2.times}`);
  // Constant quat track collapses to 2 keys.
  const qt = [0, 0.5, 1];
  const qv = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const d3 = decimateKeys(qt, qv, 4, 0.5, true);
  check('decimate constant quat track keeps 2 keys', d3.kept === 2);
  check('isConstantTrack true for constant quat', isConstantTrack(qt, qv, 4, 0.5, true));
  check('isConstantTrack false for moving track', !isConstantTrack([0, 1], [0, 0, 0, 1, 0, 0, Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)], 4, 0.5, true));
  const r = resampleKeys([0, 0.3, 0.7, 2], [0, 1, 2, 3], 1, 10, 2, false);
  check('resample 2s @10fps gives 21 keys incl. end', r.kept === 21 && r.times[0] === 0 && r.times[r.times.length - 1] === 2, `kept=${r.kept}`);
  const q = quantizeValues([0.123456, 0.5, 0, 0.999999], 4, 2, true);
  const qLen = Math.hypot(0.12, 0.5, 0, 1.0); // làm tròn trước (0.12/0.5/0/1.0) rồi chuẩn hóa
  check('quantize rounds to 2 decimals + renormalizes quat', Math.abs(q[0] - 0.12 / qLen) < 1e-9 && Math.abs(Math.hypot(...q) - 1) < 1e-9, `q=${q}`);
  const e0 = trackErrorAt([0, 1], [0, 1], [0, 1], [0, 1], 1, false, 1, 5);
  check('trackErrorAt identical tracks == 0', e0.max === 0 && e0.mean === 0);
  const e1 = trackErrorAt([0, 1], [0, 0], [0, 1], [0, 2], 1, false, 1, 3);
  check('trackErrorAt shifted track: max 2, mean 1', Math.abs(e1.max - 2) < 1e-9 && Math.abs(e1.mean - 1) < 1e-9, `max=${e1.max} mean=${e1.mean}`);
}

// ---------- compare rows / wrist / signature ----------
console.log('=== compare rows / wrist / signature ===');
{
  const rows = buildExportCompareRows(
    { bytes: 1000000, meshBytes: 500000, animBytes: 400000, textureBytes: 100000, jsonBytes: 10000, clips: 14, animKeys: 30000, wristBeforeM: 2.0 },
    { bytes: 700000, meshBytes: 500000, animBytes: 150000, textureBytes: 100000, jsonBytes: 8000, clips: 12, animKeys: 10000, maxAngleDeg: 1.23, meanAngleDeg: 0.4, maxPosMm: 3.5, wristAfterM: 1.96 },
  );
  const total = rows.find((r) => r.label.startsWith('Tổng'));
  check('compare rows: total delta 30%', total && total.deltaPct === 30, `got ${total?.deltaPct}`);
  check('compare rows: mesh delta 0%', rows.find((r) => r.label.startsWith('Mesh')).deltaPct === 0);
  check('compare rows: max joint error shown', rows.find((r) => r.label.includes('tối đa')).after === '1.23°');
  check('compare rows: wrist travel shown with delta', rows.find((r) => r.label.startsWith('Quãng cổ tay')).before === '2.000 m');
  check('formatBytes 1MB', formatBytes(1024 * 1024).includes('MB') || formatBytes(1024 * 1024).includes('1'));
  check('reductionPercent(1000, 700) == 30', reductionPercent(1000, 700) === 30);
}
{
  const w = findWristBoneNames(['mixamorig:Hips', 'mixamorig:LeftHand', 'mixamorig:RightHand', 'mixamorig:Head']);
  check('findWristBoneNames picks Mixamo hands', w.left === 'mixamorig:LeftHand' && w.right === 'mixamorig:RightHand' && w.kind === 'hand');
  const w2 = findWristBoneNames(['Hips', 'LeftWrist', 'RightWrist']);
  check('findWristBoneNames prefers wrist over hand', w2.left === 'LeftWrist' && w2.kind === 'wrist');
  const w3 = findWristBoneNames(['Hips', 'Spine']);
  check('findWristBoneNames none -> kind none', w3.kind === 'none' && w3.left === null);
}
{
  const mkTrack = (offset) => ({ times: [0, 1, 2], values: [0, 0, 0, 1 + offset, 0, 0, 2 + offset, 0, 0], itemSize: 3, isQuat: false, duration: 2 });
  const sigA = clipMotionSignature([mkTrack(0)]);
  const sigB = clipMotionSignature([mkTrack(0)]);
  const sigC = clipMotionSignature([mkTrack(0.5)]);
  check('motion signature: identical clips equal', motionSignaturesEqual(sigA, sigB));
  check('motion signature: different motion not equal', !motionSignaturesEqual(sigA, sigC));
  check('motion signature: order-independent', motionSignaturesEqual(
    clipMotionSignature([mkTrack(0), mkTrack(0.5)]),
    clipMotionSignature([mkTrack(0.5), mkTrack(0)]),
  ));
}

// ---------- normalizeCoreAnalysis + checkGatesLocal (builder-1 core) ----------
console.log('=== normalizeCoreAnalysis / checkGatesLocal ===');
{
  // Core builder-1 đếm trùng accessor thời gian dùng chung (nv2: 14
  // accessor input cho 2496 sampler) nên anim logic > anim vật lý;
  // normalize phải giữ số VẬT LÝ (cộng lại = kích thước file).
  const cases = [
    [BOSS1, 3707512, 397168, 583440],
    [BOSS1_SMOOTH, 4817112, 745888, 745888],
    [NV2, 13762900, 8917444, 11579400],
    [NV3, 13957816, 8917444, 11579400],
  ];
  for (const [p, total, physAnim, logicAnim] of cases) {
    const buf = fs.readFileSync(p);
    const b = b1.analyzeGLB(buf);
    const n = normalizeCoreAnalysis(b, analyzeGLB(buf));
    const name = path.basename(p);
    check(`${name}: normalized total == file size`, n.total === total, `got ${n.total}`);
    check(`${name}: normalized animBytes == physical ${physAnim} (not logical ${logicAnim})`, n.animBytes === physAnim, `got ${n.animBytes}`);
    check(`${name}: animBytesLogical == core ${logicAnim}`, n.animBytesLogical === logicAnim, `got ${n.animBytesLogical}`);
    check(`${name}: parts + skin + container overhead (28B headers + ≤7B padding) == total`, (() => {
      const parts = n.meshBytes + n.animBytes + n.textureBytes + n.jsonBytes + n.otherBytes + (n.skinBytes || 0);
      const overhead = total - parts;
      return overhead >= 28 && overhead <= 35;
    })(), `overhead=${total - (n.meshBytes + n.animBytes + n.textureBytes + n.jsonBytes + n.otherBytes + (n.skinBytes || 0))}`);
    check(`${name}: normalized clips carry constantChannels`, n.clips.every((c) => Number.isFinite(c.constantChannels)));
  }
  check('normalizeCoreAnalysis(null) falls back to physical', normalizeCoreAnalysis(null, analyzeGLB(fs.readFileSync(BOSS1))).total === 3707512);
  check('checkGatesLocal: within gates passes', checkGatesLocal({ maxAngleDeg: 0.4, maxPosMm: 0.9 }, { maxAngleErrDeg: 0.5, maxPosErrMm: 1 }).pass);
  check('checkGatesLocal: angle over gate fails with reason', (() => {
    const r = checkGatesLocal({ maxAngleDeg: 0.6, maxPosMm: 0.9 }, { maxAngleErrDeg: 0.5, maxPosErrMm: 1 });
    return !r.pass && r.failures.length === 1 && /góc/.test(r.failures[0]);
  })());
  check('checkGatesLocal: wrist not measured -> wristChecked false (skipped, never passed)', (() => {
    const r = checkGatesLocal({ maxAngleDeg: 0.4, maxPosMm: 0.9, wristMeasured: false, wristTravelKeptPct: null }, {});
    return r.pass && r.wristChecked === false;
  })());
  check('checkGatesLocal: wrist kept 97% < 98% fails', !checkGatesLocal({ maxAngleDeg: 0.4, maxPosMm: 0.9, wristMeasured: true, wristTravelKeptPct: 97 }, {}).pass);
  check('checkGatesLocal: wrist kept 99% passes', checkGatesLocal({ maxAngleDeg: 0.4, maxPosMm: 0.9, wristMeasured: true, wristTravelKeptPct: 99 }, {}).pass);
}

// ---------- progress / cancel ----------
console.log('=== progress / cancel ===');
check('OPTIMIZE_STEPS has 7 steps', OPTIMIZE_STEPS.length === 7);
check('stepProgress(0,0) == 0', stepProgress(0, 0) === 0);
check('stepProgress(6,1) == 100', stepProgress(6, 1) === 100);
check('stepProgress mid-step is between bounds', stepProgress(2, 0.5) > stepProgress(2, 0) && stepProgress(2, 0.5) < stepProgress(3, 0));
{
  const tok = createCancelToken();
  check('cancel token starts un-cancelled', tok.cancelled === false);
  let threw = false;
  try { tok.throwIfCancelled(); } catch { threw = true; }
  check('throwIfCancelled does not throw before cancel', !threw);
  tok.cancel();
  threw = false;
  try { tok.throwIfCancelled(); } catch (e) { threw = e.message === 'cancelled'; }
  check('throwIfCancelled throws "cancelled" after cancel', threw);
}

// ---------- static checks: html / index / i18n ----------
console.log('=== static (html / index / i18n) ===');
{
  const htmlPath = path.resolve(DIR, '..', 'tools', 'export-optimizer.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  check('html: import map three@0.160.0 via cdn.jsdelivr.net (three + three/addons/)',
    html.includes('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js') &&
    html.includes('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/'));
  check('html: loads ../js/export-optimizer-app.js as module', html.includes('src="../js/export-optimizer-app.js"'));
  check('html: file input accepts .glb/.gltf/.fbx', /accept="\.glb,\.gltf,\.fbx"/.test(html));
  check('html: level radios light/medium/max/custom present',
    ['value="light"', 'value="medium"', 'value="max"', 'value="custom"'].every((s) => html.includes(s)));
  check('html: custom threshold inputs (angle/pos/fps) present',
    html.includes('id="inp-angle"') && html.includes('id="inp-pos"') && html.includes('id="inp-fps"'));
  check('html: progress host + optimize/export/verify + blender script link present',
    html.includes('id="opt-progress-host"') && html.includes('id="btn-optimize"') &&
    html.includes('id="btn-export"') && html.includes('id="btn-verify"') &&
    html.includes('id="btn-blender-script"') && html.includes('scripts/export_optimized_fbx_blender51.py'));
  check('html: compare section (2 viewports + clip select + time slider + capture) present',
    html.includes('id="viewport-orig"') && html.includes('id="viewport-opt"') &&
    html.includes('id="sel-compare-clip"') && html.includes('id="compare-time"') &&
    html.includes('id="btn-capture"') && html.includes('id="shot-orig"') && html.includes('id="shot-opt"'));
  check('html: states no API key / no cloud model', html.includes('không API key') && html.includes('không model cloud'));
  check('html: states browser cannot export FBX directly', html.includes('không xuất trực tiếp FBX'));
  check('html: states no Draco/meshopt encoder in browser', html.includes('Draco/meshopt'));
  check('html: 390px stacking rule for compare grid/shots present',
    html.includes('@media (max-width: 900px)') && html.includes('.compare-grid, .compare-shots { grid-template-columns: 1fr; }'));
  const indexHtml = fs.readFileSync(path.resolve(DIR, '..', 'index.html'), 'utf8');
  const cardLines = indexHtml.split('\n').filter((l) => l.includes('tools/export-optimizer.html'));
  check('index.html: exactly 1 card line to tools/export-optimizer.html', cardLines.length === 1, `got ${cardLines.length}`);
  check('index.html: card uses i18n keys homeCardExportOpt', cardLines[0]?.includes('data-i18n="homeCardExportOpt"') === true);
  const i18n = fs.readFileSync(path.resolve(DIR, '..', 'js', 'i18n.js'), 'utf8');
  check('i18n.js: EXPORT-OPT block present (vi + en)', (i18n.match(/EXPORT-OPT/g) || []).length === 2);
  check('i18n.js: exportOpt keys present in both dicts',
    i18n.includes("exportOptTitle: 'Export Tối Ưu GLB/FBX'") && i18n.includes("exportOptTitle: 'Export Optimizer GLB/FBX'"));
  check('i18n.js: old key homeCardViewer untouched', i18n.includes("homeCardViewer: 'Trình xem 3D'"));
  const appJs = fs.readFileSync(path.resolve(DIR, '..', 'js', 'export-optimizer-app.js'), 'utf8');
  check('app js: does NOT import fbx-viewer-app (its init would crash this page)',
    !appJs.includes("from './fbx-viewer-app.js'"));
  check('app js: does NOT import glb-optimizer-app (its init would hijack same-id DOM)',
    !appJs.includes("from './glb-optimizer-app.js'"));
  check('app js: defines formatBytes + reductionPercent locally',
    appJs.includes('export function formatBytes') && appJs.includes('export function reductionPercent'));
  check('app js: attaches GLTFLoader animations to the scene (obj.animations = animations)',
    appJs.includes('obj.animations = animations')); // GLTFLoader trả animations riêng, scene không có sẵn
  check('app js: imports builder-1 core (js/export-optimizer-core.js)',
    appJs.includes("import('./export-optimizer-core.js')"));
  check('app js: does NOT import autoclaw.js (its transitive imports auto-run foreign page inits)',
    !appJs.includes("import('./export-optimizer-autoclaw.js')"));
  check('app js: documents why autoclaw.js is not imported',
    appJs.includes('autoclaw.js') && appJs.includes('KHÔNG import được'));
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Read-only test on real GLB files (never copied into the repo). analyzeGLB breakdowns are byte-exact vs the independent probe (mesh/anim/texture/clips/keys/tris).',
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
