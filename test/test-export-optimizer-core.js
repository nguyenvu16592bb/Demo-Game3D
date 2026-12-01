// test-export-optimizer-core.js — test js/export-optimizer-core.js (pure, Node-safe).
// 1) Synthetic fixtures (constant tracks, keyframe reduction at 3 limits,
//    resample, float16/int16 quantization, quality measurement incl. FK
//    wrist travel).
// 2) REAL GLB files (READ-ONLY, never copied into the repo): boss1
//    (14 clips) + nv2/nv3 v9 (24 animation entries each = 12 CMU clips +
//    12 *_Armature duplicates) — analyzeGLB totals + constant-track removal
//    on the real Walk clip, with joint measurements before/after.
// Writes test/test-export-optimizer-core.json. Run: node test/test-export-optimizer-core.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GATES, formatBytes,
  parseGLBBytes, extractClips, extractSkeleton, analyzeGLB,
  estimateClipBytes, estimateClipsBytes, countKeyframes,
  isConstantTrack, removeConstantTracks,
  sampleTrack, reduceKeyframes, resampleClip,
  float32ToFloat16, float16ToFloat32, quantizeClip,
  measureClipQuality,
} from '../js/export-optimizer-core.js';

const HOME = process.env.HOME;
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-export-optimizer-core.json');
const BOSS1 = path.resolve(HOME, 'workspace/user/files/boss1_rigged_14clips_14_1ua3.glb');
const BOSS1_SMOOTH = path.resolve(HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb');
const NV2 = path.resolve(HOME, 'workspace/UniRig/results/mixamo_new_run_fixed_v9/nhanvat2_1_mixamo_202228_CMU_Animated_v9.glb');
const NV3 = path.resolve(HOME, 'workspace/UniRig/results/mixamo_new_run_fixed_v9/nhanvat3_1_mixamo_202203_CMU_Animated_v9.glb');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps) => Math.abs(a - b) <= eps;

// ---------- synthetic fixtures ----------
// Arm swinging around Z: rotation track, 31 keys @30fps, 0..90 deg sine.
// (Z, not Y: the arm hangs down -Y from the shoulder, so a Y rotation
// would spin it in place and the wrist would barely move.)
function quatZ(deg) {
  const r = (deg * Math.PI) / 180 / 2;
  return [0, 0, Math.sin(r), Math.cos(r)];
}
function makeSwingClip() {
  const times = [];
  const rot = [];
  for (let i = 0; i <= 30; i++) {
    times.push(i / 30);
    rot.push(...quatZ(90 * Math.sin((i / 30) * Math.PI)));
  }
  return {
    name: 'Swing',
    duration: 1,
    // Rest pose: needed by removeConstantTracks() — a constant track is
    // only losslessly removable when its value EQUALS the rest value.
    rest: {
      'UpperArm.R': { translation: [0.2, 0.4, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      Hips: { translation: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    },
    tracks: [
      { node: 'UpperArm.R', path: 'rotation', times: [...times], values: rot, itemSize: 4 },
      { node: 'Hips', path: 'translation', times: [...times], values: times.flatMap((t) => [0, 0.05 * Math.sin(t * Math.PI * 2), 0]), itemSize: 3 },
      { node: 'UpperArm.R', path: 'scale', times: [...times], values: times.flatMap(() => [1, 1, 1]), itemSize: 3 },
      { node: 'Hips', path: 'scale', times: [...times], values: times.flatMap(() => [1, 1, 1]), itemSize: 3 },
    ],
  };
}
const SKELETON = {
  nodes: [
    { name: 'Root', parent: null, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    { name: 'Hips', parent: 'Root', translation: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    { name: 'UpperArm.R', parent: 'Hips', translation: [0.2, 0.4, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    { name: 'Hand.R', parent: 'UpperArm.R', translation: [0, -0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  ],
  wristNodes: ['Hand.R'],
};

// ---------- constant tracks (synthetic) ----------
console.log('=== constant tracks (synthetic) ===');
{
  const clip = makeSwingClip();
  check('isConstantTrack: scale track constant', isConstantTrack(clip.tracks[2]) === true);
  check('isConstantTrack: rotation swing NOT constant', isConstantTrack(clip.tracks[0]) === false);
  check('isConstantTrack: hips translation NOT constant', isConstantTrack(clip.tracks[1]) === false);
  const r = removeConstantTracks(clip);
  check('removeConstantTracks: removes exactly the 2 scale tracks', r.removedCount === 2 && r.keptCount === 2, `removed=${r.removedCount}`);
  check('removeConstantTracks: nothing bakeable (constants equal rest)', r.bakeableCount === 0);
  // Bakeable case: constant rotation that DIFFERS from the rest pose
  // (like boss1's held-bent elbows) must be KEPT, reported, never dropped.
  const held = JSON.parse(JSON.stringify(clip));
  const heldTimes = held.tracks[0].times;
  held.tracks[0] = { node: 'UpperArm.R', path: 'rotation', times: [...heldTimes], values: heldTimes.flatMap(() => quatZ(30)), itemSize: 4 };
  const rb = removeConstantTracks(held);
  check('removeConstantTracks: constant rotation != rest is BAKEABLE, not removed',
    rb.bakeableCount === 1 && rb.removedCount === 2 && rb.clip.tracks.length === 2, `bakeable=${rb.bakeableCount} removed=${rb.removedCount} keptTracks=${rb.clip.tracks.length}`);
  check('removeConstantTracks: bakeable bytes reported (writer bakes into node TRS first)',
    rb.bytesBakeable > 0 && rb.bakeableChannels[0].node === 'UpperArm.R', `${formatBytes(rb.bytesBakeable)}`);
  check('removeConstantTracks: no-rest clip is conservative (constant -> bakeable, not removed)',
    removeConstantTracks({ name: 'x', duration: 1, tracks: [clip.tracks[2]] }).removedCount === 0);
  check('removeConstantTracks: bytesSaved = sum of removed track bytes',
    r.bytesSaved === clip.tracks[2].times.length * 4 + clip.tracks[2].values.length * 4
      + clip.tracks[3].times.length * 4 + clip.tracks[3].values.length * 4, `${formatBytes(r.bytesSaved)}`);
  const q = measureClipQuality(clip, r.clip, { removedConstantTracks: r.removedChannels.map((t) => ({ node: t.node, path: t.path })) });
  check('removeConstantTracks: joint error EXACTLY 0 after removal', q.maxAngleErrDeg === 0 && q.maxPosErrMm === 0, `angle=${q.maxAngleErrDeg} pos=${q.maxPosErrMm}`);
}

// ---------- reduceKeyframes: 3 limits ----------
console.log('=== reduceKeyframes (synthetic swing, 31 keys/track) ===');
{
  const clip = makeSwingClip();
  const r01 = reduceKeyframes(clip, { maxAngleErrDeg: 0.1, maxPosErrMm: 0.1 });
  const r05 = reduceKeyframes(clip, { maxAngleErrDeg: 0.5, maxPosErrMm: 1 });
  const r2 = reduceKeyframes(clip, { maxAngleErrDeg: 2, maxPosErrMm: 5 });
  check('reduce 0.1 deg: measured angle error <= 0.1 deg', r01.maxAngleErrDeg <= 0.1, `${r01.maxAngleErrDeg.toFixed(4)} deg, removed ${r01.removedKeys} keys`);
  check('reduce 0.5 deg: measured angle error <= 0.5 deg', r05.maxAngleErrDeg <= 0.5, `${r05.maxAngleErrDeg.toFixed(4)} deg, removed ${r05.removedKeys} keys`);
  check('reduce 2 deg: measured angle error <= 2 deg', r2.maxAngleErrDeg <= 2, `${r2.maxAngleErrDeg.toFixed(4)} deg, removed ${r2.removedKeys} keys`);
  check('reduce: looser limit removes MORE keys (0.1 < 0.5 < 2 deg)',
    r01.removedKeys < r05.removedKeys && r05.removedKeys < r2.removedKeys,
    `0.1deg:${r01.removedKeys} 0.5deg:${r05.removedKeys} 2deg:${r2.removedKeys}`);
  check('reduce: first/last keyframes always kept',
    r2.clip.tracks[0].times[0] === 0 && r2.clip.tracks[0].times[r2.clip.tracks[0].times.length - 1] === 1);
  check('reduce: withinLimits true at default gates', r05.withinLimits === true);
}

// ---------- resample ----------
console.log('=== resampleClip ===');
{
  const clip = makeSwingClip(); // 30 fps
  // At the DEFAULT 1 mm position gate the 15 fps resample is REFUSED:
  // the hips bob (50 mm sine) interpolates with 1.09 mm error at 15 fps.
  // That refusal is correct behaviour — the test asserts it, then retries
  // with a 2 mm gate where the resample is honestly applied.
  const refused = resampleClip(clip, 15);
  check('resample 30->15 fps: REFUSED at default 1 mm gate (honest, not forced)',
    refused.applied === false && /vượt giới hạn/.test(refused.reason), refused.reason);
  const r15 = resampleClip(clip, 15, { maxPosErrMm: 2 });
  check('resample 30->15 fps: applied with 2 mm gate', r15.applied === true, `keys ${r15.keysBefore} -> ${r15.keysAfter}`);
  check('resample 30->15 fps: measured error within the 2 mm gate',
    r15.maxAngleErrDeg <= 0.5 && r15.maxPosErrMm <= 2, `${r15.maxAngleErrDeg.toFixed(4)} deg / ${r15.maxPosErrMm.toFixed(3)} mm`);
  check('resample 30->15 fps: 16 keys per track (0..1s step 1/15 + endpoint)',
    r15.clip.tracks[0].times.length === 16, `${r15.clip.tracks[0].times.length} keys`);
  const r60 = resampleClip(clip, 60);
  check('resample 30->60 fps: NOT applied (fps not lower)', r60.applied === false && r60.clip.tracks[0].times.length === 31);
}

// ---------- quantize ----------
console.log('=== quantizeClip ===');
{
  const clip = makeSwingClip();
  const f16 = quantizeClip(clip, 'float16');
  const i16 = quantizeClip(clip, 'int16');
  check('quantize float16: measured angle error small (< 0.05 deg)', f16.maxAngleErrDeg < 0.05, `${f16.maxAngleErrDeg.toFixed(5)} deg`);
  // Measured, not assumed: on rotation quats (per-track range ~[-1, 1])
  // int16 steps (range/65535 ~ 3e-5) are FINER than float16 mantissa
  // steps near 1.0 (~5e-4), so int16 measures SMALLER here. On a
  // translation track with a metres-wide range the order can flip —
  // the test asserts the measured numbers, not a universal order.
  check('quantize int16: measured angle error smaller than float16 on this clip (range ±1)',
    i16.maxAngleErrDeg < f16.maxAngleErrDeg, `int16=${i16.maxAngleErrDeg.toFixed(5)} deg vs f16=${f16.maxAngleErrDeg.toFixed(5)} deg`);
  check('quantize int16: error still small (< 0.05 deg on this clip)', i16.maxAngleErrDeg < 0.05, `${i16.maxAngleErrDeg.toFixed(5)} deg`);
  check('quantize: bytesAfter < bytesBefore for both modes', f16.bytesAfter < f16.bytesBefore && i16.bytesAfter < i16.bytesBefore,
    `f16 saved ${formatBytes(f16.bytesSaved)}, int16 saved ${formatBytes(i16.bytesSaved)}`);
  check('quantize float16 roundtrip: 1.0 -> 1.0, 0.5 -> 0.5',
    float16ToFloat32(float32ToFloat16(1)) === 1 && float16ToFloat32(float32ToFloat16(0.5)) === 0.5);
  check('quantize: unknown mode throws', (() => { try { quantizeClip(clip, 'int8'); return false; } catch { return true; } })());
}

// ---------- measureClipQuality: known offsets + wrist travel ----------
console.log('=== measureClipQuality (synthetic) ===');
{
  const a = makeSwingClip();
  const q0 = measureClipQuality(a, a, { skeleton: SKELETON });
  check('measure identical clips: all errors 0, wrist kept 100%',
    q0.maxAngleErrDeg === 0 && q0.maxPosErrMm === 0 && approx(q0.wristTravelKeptPct, 100, 0.01), `wrist=${q0.wristTravelBeforeM.toFixed(3)} m`);
  check('measure: wrist travel measured (> 0.5 m) on swinging arm', q0.wristTravelBeforeM > 0.5, `${q0.wristTravelBeforeM.toFixed(3)} m`);
  // Shift every rotation key by +1 deg around Z.
  const b = JSON.parse(JSON.stringify(a));
  for (let i = 0; i < b.tracks[0].values.length; i += 4) {
    const q = b.tracks[0].values.slice(i, i + 4);
    const ang = 2 * Math.atan2(q[2], q[3]) + (Math.PI / 180);
    b.tracks[0].values[i + 2] = Math.sin(ang / 2);
    b.tracks[0].values[i + 3] = Math.cos(ang / 2);
  }
  const q1 = measureClipQuality(a, b, { skeleton: SKELETON });
  check('measure +1 deg rotation offset: max angle error ~= 1 deg', approx(q1.maxAngleErrDeg, 1, 0.01), `${q1.maxAngleErrDeg.toFixed(4)} deg`);
  check('measure: perJoint worst joint is UpperArm.R', q1.perJoint[0].node === 'UpperArm.R');
  check('measure without skeleton: wrist fields null (never claimed)',
    measureClipQuality(a, a).wristTravelKeptPct === null && measureClipQuality(a, a).wristMeasured === false);
}

// ---------- real GLB: analyzeGLB ----------
console.log('=== analyzeGLB (real files) ===');
const real = {};
for (const [label, file] of [['boss1', BOSS1], ['boss1-smooth', BOSS1_SMOOTH], ['nv2', NV2], ['nv3', NV3]]) {
  if (!fs.existsSync(file)) { console.log(`SKIP ${label}: file missing ${file}`); continue; }
  const bytes = fs.readFileSync(file);
  const a = analyzeGLB(bytes);
  real[label] = a;
  console.log(`-- ${label}: total=${a.totalBytes} mesh=${a.mesh.bytes} verts=${a.mesh.vertices} tris=${a.mesh.triangles} anim=${a.animations.totalBytes} clips=${a.animations.clips.length} images=${a.images.bytes}`);
}
if (real.boss1) {
  const a = real.boss1;
  check('analyze boss1: total 3,707,512 B', a.totalBytes === 3707512, `${a.totalBytes}`);
  check('analyze boss1: 14 clips, 924 channels, 583,440 anim bytes',
    a.animations.clips.length === 14 && a.animations.channels === 924 && a.animations.totalBytes === 583440,
    `clips=${a.animations.clips.length} ch=${a.animations.channels} anim=${a.animations.totalBytes}`);
  check('analyze boss1: mesh 38,764 verts / 50,000 tris / 2,315,728 B',
    a.mesh.vertices === 38764 && a.mesh.triangles === 50000 && a.mesh.bytes === 2315728);
  check('analyze boss1: images 792,041 B (21.4% of file)', a.images.bytes === 792041);
  check('analyze boss1: animation is only 15.7% of file (mesh+texture dominate)',
    Math.abs((100 * a.animations.totalBytes) / a.totalBytes - 15.7) < 0.2);
}
if (real.nv2) {
  const a = real.nv2;
  check('analyze nv2: total 13,762,900 B, 24 animation entries (12 CMU + 12 *_Armature dup)',
    a.totalBytes === 13762900 && a.animations.clips.length === 24, `clips=${a.animations.clips.length}`);
  check('analyze nv2: animation 11,579,400 B = 84.1% of file',
    a.animations.totalBytes === 11579400 && Math.abs((100 * a.animations.totalBytes) / a.totalBytes - 84.1) < 0.2);
  check('analyze nv2: 2,496 channels, 2,022 of them constant',
    a.animations.channels === 2496 && a.animations.clips.reduce((s, c) => s + c.constantChannels, 0) === 2022);
}
if (real.nv3) {
  check('analyze nv3: total 13,957,816 B, anim 11,579,400 B, 2,026 constant channels',
    real.nv3.totalBytes === 13957816 && real.nv3.animations.totalBytes === 11579400
    && real.nv3.animations.clips.reduce((s, c) => s + c.constantChannels, 0) === 2026);
}

// ---------- real GLB: constant-track removal on boss1 Walk ----------
console.log('=== removeConstantTracks (real boss1 Walk) ===');
if (real.boss1) {
  const walk = real.boss1.clips.find((c) => c.name === 'Walk');
  check('boss1 Walk found (66 channels)', walk && walk.tracks.length === 66);
  const r = removeConstantTracks(walk);
  check('boss1 Walk: 52 constant channels removed (= rest), 2 bakeable (elbows held bent)',
    r.removedCount === 52 && r.bakeableCount === 2, `removed=${r.removedCount} bakeable=${r.bakeableCount} kept=${r.keptCount}`);
  check('boss1 Walk: bakeable tracks are LowerArm.L/R rotation (held ~5.8 deg off rest)',
    r.bakeableChannels.map((b) => `${b.node}.${b.path}`).sort().join(',') === 'LowerArm.L.rotation,LowerArm.R.rotation',
    r.bakeableSummary.join(' | '));
  check('boss1 Walk: bytes 37,752 -> 9,108 (saved 28,644 B, -75.9%); +1,320 B more if elbows baked',
    r.bytesBefore === 37752 && r.bytesAfter === 9108 && r.bytesSaved === 28644 && r.bytesBakeable === 1320,
    `before=${r.bytesBefore} after=${r.bytesAfter} saved=${r.bytesSaved} bakeable=${r.bytesBakeable}`);
  const q = measureClipQuality(walk, r.clip, {
    skeleton: real.boss1.skeleton,
    removedConstantTracks: r.removedChannels.map((t) => ({ node: t.node, path: t.path })),
  });
  check('boss1 Walk after constant removal: joint error EXACTLY 0 (angle + position)',
    q.maxAngleErrDeg === 0 && q.maxPosErrMm === 0, `angle=${q.maxAngleErrDeg} pos=${q.maxPosErrMm}`);
  check('boss1 Walk after constant removal: wrist travel kept 100% (measured via FK)',
    approx(q.wristTravelKeptPct, 100, 0.01), `wrist ${q.wristTravelBeforeM?.toFixed(3)} m -> ${q.wristTravelAfterM?.toFixed(3)} m`);
  // All 14 boss1 clips: constant removal totals.
  let totRemoved = 0, totSaved = 0, totBake = 0;
  for (const c of real.boss1.clips) {
    const rr = removeConstantTracks(c);
    totRemoved += rr.removedCount; totSaved += rr.bytesSaved; totBake += rr.bakeableCount;
  }
  check('boss1 all 14 clips: 794 constant channels removed (= rest), 7 bakeable',
    totRemoved === 794 && totBake === 7, `removed=${totRemoved} bakeable=${totBake}`);
  console.log(`    boss1 constant-removal total saved: ${formatBytes(totSaved)} (anim 583,440 -> ${formatBytes(583440 - totSaved)})`);
  real.boss1ConstSaved = totSaved;
}

// ---------- real GLB: reduce + quantize on boss1 Walk (kept tracks only) ----------
console.log('=== reduce + quantize (real boss1 Walk, after constant removal) ===');
if (real.boss1) {
  const walk = real.boss1.clips.find((c) => c.name === 'Walk');
  const stripped = removeConstantTracks(walk).clip;
  const red = reduceKeyframes(stripped, { maxAngleErrDeg: 0.5, maxPosErrMm: 1 });
  check('boss1 Walk reduce 0.5 deg: measured error within limit',
    red.maxAngleErrDeg <= 0.5 && red.maxPosErrMm <= 1,
    `angle=${red.maxAngleErrDeg.toFixed(4)} deg pos=${red.maxPosErrMm.toFixed(3)} mm removed=${red.removedKeys}/${red.keysBefore} keys`);
  check('boss1 Walk reduce 0.5 deg: removes keys (not a no-op)', red.removedKeys > 0, `removed ${red.removedKeys}`);
  const q16 = quantizeClip(stripped, 'float16');
  check('boss1 Walk quantize float16: angle error < 0.05 deg', q16.maxAngleErrDeg < 0.05, `${q16.maxAngleErrDeg.toFixed(5)} deg`);
  const qi16 = quantizeClip(stripped, 'int16');
  check('boss1 Walk quantize int16: angle error smaller than float16 (quat range ±1, measured)',
    qi16.maxAngleErrDeg < q16.maxAngleErrDeg,
    `int16=${qi16.maxAngleErrDeg.toFixed(5)} deg vs f16=${q16.maxAngleErrDeg.toFixed(5)} deg`);
  console.log(`    Walk stripped bytes=${estimateClipBytes(stripped)} reduce->${red.bytesAfter} f16->${q16.bytesAfter} int16->${qi16.bytesAfter}`);
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
const summary = { pass, fail, date: new Date().toISOString(),
  realTotals: real.boss1 ? { boss1AnimBytes: real.boss1.animations.totalBytes, boss1ConstSaved: real.boss1ConstSaved || null } : null,
  nv2AnimBytes: real.nv2 ? real.nv2.animations.totalBytes : null };
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log('Wrote ' + OUT);
if (fail) process.exitCode = 1;
