// test-autogen-mocap-fix.js — Node tests for the BOSS1-AUTOGEN89 fixes
// (lỗi 8 + lỗi 9, tools/animation.html, tripo_convert_nhanvat1.glb).
//
// Lỗi 8 — the Auto Gen error path: when a pipeline dep throws
// "Cannot read properties of null (reading 'map')", the orchestrator
// must reject with the FULL message verbatim (never truncated/rewrapped)
// and the onStep log must name the step that was running, so the UI can
// say WHERE it failed (setup = rig step, deform = deform step) instead
// of a bare "Auto Gen lỗi: ...". The i18n failedStep template carries
// both the step name and the full reason.
// Lỗi 9 — mocap playback on a VIRTUAL rig (generated rig, no THREE
// bones): virtualBoneMap resolves every clip key (coverage 1, was 0),
// and poseVirtualJoints re-poses the rig so the overlay skeleton moves
// (wrist/ankle travel > 0 on the real monkform clip). Uses the real
// landmarks at ~/workspace/fix-boss1-walk-test/autogen89/
// monkform-landmarks.json when present, else a synthetic clip.
// Run: node test/test-autogen-mocap-fix.js
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runVideoMocapAutoGen } from '../js/videomocap-autogen.js';
import { landmarksToClip } from '../js/mediapipe-map.js';
import { diagnosePlayback } from '../js/playback.js';
import { virtualBoneMap, poseVirtualJoints, virtualPlaybackDiag } from '../js/virtual-playback.js';
import { generateRig } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { t } from '../js/i18n.js';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, pass: !!ok, detail: String(detail).slice(0, 240) });
  if (!ok) console.log('  FAIL', name, '-', String(detail).slice(0, 240));
  else console.log('  ok  ', name, detail ? '- ' + String(detail).slice(0, 160) : '');
}

const NULL_MAP_MSG = "Cannot read properties of null (reading 'map')";

// --- synthetic clip (same shape as landmarksToClip output) ---
function syntheticClip() {
  const keys = ['hips', 'spine', 'armL', 'armR', 'legL', 'legR', 'head'];
  const times = [0, 0.5, 1];
  const tracks = [];
  for (const key of keys) {
    for (const axis of ['x', 'y', 'z']) {
      tracks.push({
        bone: key, axis, unit: 'deg', times,
        values: times.map((tt) => (key === 'armL' && axis === 'z' ? tt * 60 : tt * 10)),
      });
    }
  }
  return { id: 'syn', name: 'syn', duration: 1, fps: 10, frames: 3, loop: true, tracks };
}
function fakeFrames() {
  // 2 landmark frames (33 landmarks each) — only reused, never extracted.
  const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
  return [
    { time: 0, world: lm.map((a) => ({ x: a[0], y: a[1], z: a[2], visibility: 1 })), image: lm.map((a) => ({ x: a[0], y: a[1], z: a[2], visibility: 1 })) },
    { time: 1, world: lm.map((a) => ({ x: a[0], y: a[1], z: a[2], visibility: 1 })), image: lm.map((a) => ({ x: a[0], y: a[1], z: a[2], visibility: 1 })) },
  ];
}
function baseDeps(overrides = {}) {
  return {
    source: { landmarkFrames: fakeFrames(), extraction: { fps: 10, model: 'full' }, name: 'syn' },
    probeVideo: async () => { throw new Error('no probe in reused mode'); },
    extractVideo: async () => { throw new Error('no extract in reused mode'); },
    buildClip: () => syntheticClip(),
    ensureRig: async () => ({ created: false, neckFixed: false, profile: 'standard64', joints: 64 }),
    measureDeformation: () => ({ p95: 1.0, max: 5, passed: true }),
    autoGenFix: () => { throw new Error('autoGenFix must not run when deform passes'); },
    checkSimilarity: () => null,
    signal: null,
    ...overrides,
  };
}

// --- LỖI 8.1: throw inside deform -> full message + step 'deform' ---
{
  const steps = [];
  const err = new Error(NULL_MAP_MSG);
  try {
    await runVideoMocapAutoGen(baseDeps({
      measureDeformation: () => { throw err; },
    }), (s) => steps.push(s));
    check('lỗi 8 deform throw rejects (not swallowed)', false, 'pipeline resolved');
  } catch (e) {
    check('lỗi 8 deform throw keeps FULL message verbatim', e.message === NULL_MAP_MSG, e.message);
    const last = steps[steps.length - 1];
    check('lỗi 8 deform throw names step deform', last && last.id === 'deform' && last.stepFrac === 0,
      `last step=${last ? last.id : 'none'} frac=${last ? last.stepFrac : '?'} progress=${last ? Math.round(last.progress * 100) : '?'}%`);
  }
}

// --- LỖI 8.2: throw inside ensureRig (setup) -> full message + step 'rig' ---
{
  const steps = [];
  try {
    await runVideoMocapAutoGen(baseDeps({
      ensureRig: async () => { throw new Error(NULL_MAP_MSG); },
    }), (s) => steps.push(s));
    check('lỗi 8 setup throw rejects (not swallowed)', false, 'pipeline resolved');
  } catch (e) {
    check('lỗi 8 setup throw keeps FULL message verbatim', e.message === NULL_MAP_MSG, e.message);
    const last = steps[steps.length - 1];
    check('lỗi 8 setup throw names step rig (not deform)', last && last.id === 'rig' && last.stepFrac === 0,
      `last step=${last ? last.id : 'none'} progress=${last ? Math.round(last.progress * 100) : '?'}%`);
  }
}

// --- LỖI 8.3: i18n failedStep template carries step + full reason ---
{
  const msg = t('vi', 'videomocapAutogen.failedStep', { step: 'Kiểm tra biến dạng', reason: NULL_MAP_MSG });
  check('lỗi 8 failedStep vi has step + full reason', msg.includes('Kiểm tra biến dạng') && msg.includes(NULL_MAP_MSG), msg);
  const msgEn = t('en', 'videomocapAutogen.failedStep', { step: 'Deformation check', reason: NULL_MAP_MSG });
  check('lỗi 8 failedStep en has step + full reason', msgEn.includes('Deformation check') && msgEn.includes(NULL_MAP_MSG), msgEn);
}

// --- LỖI 9: virtual rig (standard64, unbound) + real monkform clip ---
const LM = join(homedir(), 'workspace/fix-boss1-walk-test/autogen89/monkform-landmarks.json');
const rig = generateRig('standard64', 1.8);
const mapping = autoMap(rig.joints.map((j) => j.name)).map;
let clip;
if (existsSync(LM)) {
  const lm = JSON.parse(readFileSync(LM, 'utf8'));
  const frames = lm.frames.map((f) => ({
    time: f.time,
    world: f.world.map((a) => ({ x: a[0], y: a[1], z: a[2], visibility: a[3] })),
    image: f.image ? f.image.map((a) => ({ x: a[0], y: a[1], z: a[2], visibility: a[3] })) : null,
  }));
  clip = landmarksToClip(frames, {
    id: 'mocap-video-test', name: 'temp', fps: 24, source: 'video',
    smooth: true, smoothMode: 'one-euro', outlierThreshold: 0.25,
    extraction: { fps: 24, model: 'full' },
  });
  check('lỗi 9 real monkform clip builds (240f, 22 tracks)', clip.frames === 240 && clip.tracks.length === 22,
    `frames=${clip.frames} tracks=${clip.tracks.length}`);
} else {
  console.log('  skip real monkform landmarks: file not found at ' + LM);
  clip = syntheticClip();
}
{
  const vmap = virtualBoneMap(rig.joints, mapping);
  const clipKeys = [...new Set(clip.tracks.map((tr) => tr.bone))];
  const unresolved = clipKeys.filter((k) => !vmap[k]);
  check('lỗi 9 virtualBoneMap resolves every clip key', unresolved.length === 0,
    `keys=${clipKeys.join(',')} unresolved=${unresolved.join(',') || 'none'}`);
  const nullMap = {};
  for (const k of Object.keys(vmap)) nullMap[k] = null;
  const before = diagnosePlayback(clip, nullMap);
  check('lỗi 9 coverage BEFORE fix is 0 (null map = old THREE-only path)', before.coverage === 0 && before.played === 0,
    `played=${before.played}/${before.total}`);
  const after = virtualPlaybackDiag(clip, rig.joints, mapping);
  check('lỗi 9 coverage AFTER fix is 1 on virtual rig', after.coverage === 1 && after.played === after.total,
    `played=${after.played}/${after.total} skipped=${after.skipped}`);
}
{
  // Posed wrist/ankle must actually travel (the overlay visibly moves).
  const posedAt = (tt) => {
    const m = new Map(poseVirtualJoints(rig.joints, clip, mapping, tt).map((j) => [j.name, j.position]));
    return m;
  };
  const wrist = (m) => m.get(mapping.handL);
  const ankle = (m) => m.get(mapping.footL);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let wristTravel = 0, ankleTravel = 0;
  let prevW = null, prevA = null;
  for (let tt = 0; tt <= clip.duration; tt += 0.5) {
    const m = posedAt(tt);
    const w = wrist(m), a = ankle(m);
    if (prevW) { wristTravel = Math.max(wristTravel, dist(w, prevW)); ankleTravel = Math.max(ankleTravel, dist(a, prevA)); }
    prevW = w; prevA = a;
  }
  // Step-to-step travel underestimates the full range; the dense measure
  // (node-virtual-playback-measure.mjs) reports 0.59 m wrist / 0.91 m
  // ankle max pairwise. Here: any visible step motion counts.
  check('lỗi 9 posed wrist moves between phases', wristTravel > 0.05, `max step=${wristTravel.toFixed(3)} m`);
  check('lỗi 9 posed ankle moves between phases', ankleTravel > 0.05, `max step=${ankleTravel.toFixed(3)} m`);
  const t0 = posedAt(0), t6 = posedAt(Math.min(6, clip.duration));
  check('lỗi 9 pose at t=6 differs from rest (t=0)', dist(wrist(t0), wrist(t6)) > 0.05 || dist(ankle(t0), ankle(t6)) > 0.05,
    `wrist d=${dist(wrist(t0), wrist(t6)).toFixed(3)} ankle d=${dist(ankle(t0), ankle(t6)).toFixed(3)}`);
  const before = rig.joints.map((j) => [...j.position]);
  poseVirtualJoints(rig.joints, clip, mapping, 3);
  check('lỗi 9 poseVirtualJoints never mutates input joints',
    rig.joints.every((j, i) => j.position.every((v, k) => v === before[i][k])), 'input positions unchanged');
}
{
  check('lỗi 9 poseVirtualJoints tolerates empty joints', Array.isArray(poseVirtualJoints([], clip, mapping, 1)) && poseVirtualJoints([], clip, mapping, 1).length === 0, '[]');
  check('lỗi 9 virtualBoneMap tolerates null mapping', Object.values(virtualBoneMap(rig.joints, null)).every((v) => v === null || typeof v === 'object'), 'no throw');
  check('lỗi 9 virtualBoneMap tolerates no joints', Object.values(virtualBoneMap([], mapping)).every((v) => v === null), 'all null');
}

const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;
console.log(`\ntest-autogen-mocap-fix: ${passed} passed, ${failed} failed`);
writeFileSync(new URL('./test-autogen-mocap-fix.json', import.meta.url), JSON.stringify({ passed, failed, results, at: new Date().toISOString() }, null, 2));
process.exit(failed ? 1 : 0);
