// test-videomocap-autogen.js — Node tests for js/videomocap-autogen.js
// ("Auto Gen — Video → Animation" one-button video-mocap pipeline).
// Pure parts + the orchestrator with fake deps (incl. the cancel path)
// + real staff-video landmarks when ~/workspace/.test-mocap/out/
// staff_landmarks.json is present (read-only).
// Run: node test/test-videomocap-autogen.js
import { writeFileSync } from 'node:fs';
import {
  chooseAutoSettings, clipMotionEnergy, findActiveRange, trimToActiveRange,
  seamError, loopCrossfade, expandLandmarkFrames, runVideoMocapAutoGen,
  AUTOGEN_CLEANUP_DEFAULTS, AUTOGEN_STEPS, AUTOGEN_STEP_COUNT, formatElapsed,
} from '../js/videomocap-autogen.js';
import { landmarksToClip } from '../js/mediapipe-map.js';
import { applyCleanupFilters } from '../js/cleanup-filters.js';
import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, pass: !!ok, detail: String(detail).slice(0, 240) });
  if (!ok) console.log('  FAIL', name, '-', String(detail).slice(0, 240));
  else console.log('  ok  ', name, detail ? '- ' + String(detail).slice(0, 160) : '');
}

const KEYS = ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'armR'];
const AXES = ['x', 'y', 'z'];
function syntheticClip({ duration = 10, fps = 10, valueAt = () => 0, name = 'synthetic' }) {
  const n = Math.round(duration * fps) + 1;
  const times = Array.from({ length: n }, (_, i) => i / fps);
  const tracks = [];
  for (const key of KEYS) {
    for (const axis of AXES) {
      tracks.push({
        key, axis, unit: 'deg', label: key + '.' + axis, times,
        values: times.map((t) => valueAt(key, axis, t)),
      });
    }
  }
  return { id: 'synthetic', name, duration, fps, frames: n, loop: false, tracks };
}

// --- 1. auto settings ---
{
  const s30 = chooseAutoSettings(30);
  check('auto-settings long video (30s) -> fps 5', s30.fps === 5 && s30.model === 'auto', JSON.stringify(s30));
  const s15 = chooseAutoSettings(15);
  check('auto-settings medium video (15s) -> fps 10', s15.fps === 10, JSON.stringify(s15));
  const s5 = chooseAutoSettings(5);
  check('auto-settings short video (5s) -> fps 15', s5.fps === 15, JSON.stringify(s5));
  const sBad = chooseAutoSettings(NaN);
  check('auto-settings unknown duration -> fps 10', sBad.fps === 10, JSON.stringify(sBad));
  check('auto-settings reason present', !!s30.reason && !!s5.reason, s30.reason + '/' + s5.reason);
}

// --- 2. motion energy + auto-trim on a fake track ---
// Still 0-1s, moving 1-9s (sine), still 9-10s: must cut ~1s at each end.
const trimClip = syntheticClip({
  valueAt: (key, axis, t) => {
    if (key !== 'armL' || axis !== 'x') return 0;
    if (t < 1 || t > 9) return 0;
    return 10 * Math.sin(2 * Math.PI * (t - 1));
  },
});
{
  const e = clipMotionEnergy(trimClip);
  check('motion energy length = frames-1', e.length === trimClip.frames - 1, String(e.length));
  check('motion energy ~0 while standing still', e[0] < 0.01 && e[e.length - 1] < 0.01, 'head=' + e[0].toFixed(3) + ' tail=' + e[e.length - 1].toFixed(3));
  check('motion energy high while moving', Math.max(...e) > 3, 'max=' + Math.max(...e).toFixed(2));
  const range = findActiveRange(trimClip);
  check('auto-trim finds ~1s still head', Math.abs(range.cutStartSec - 1) <= 0.2, 'cutStart=' + range.cutStartSec.toFixed(2));
  check('auto-trim finds ~1s still tail', Math.abs(range.cutEndSec - 1) <= 0.2, 'cutEnd=' + range.cutEndSec.toFixed(2));
  const res = trimToActiveRange(trimClip);
  check('auto-trim cuts both ends', res.trimmed && Math.abs(res.cutStartSec - 1) <= 0.2 && Math.abs(res.cutEndSec - 1) <= 0.2,
    'cut=' + res.cutStartSec.toFixed(2) + '/' + res.cutEndSec.toFixed(2) + ' newDur=' + res.clip.duration.toFixed(2));
  check('auto-trim keeps >= 1s of clip', res.clip.duration >= 1, String(res.clip.duration));
  const stillClip = syntheticClip({ valueAt: () => 0 });
  const resStill = trimToActiveRange(stillClip);
  check('auto-trim keeps an all-still clip whole', !resStill.trimmed && resStill.clip.duration === stillClip.duration, 'trimmed=' + resStill.trimmed);
}

// --- 3. loop crossfade ---
// Linear ramp 0 -> 30 deg over the whole clip: seam 30 deg before.
const loopClip = syntheticClip({
  valueAt: (key, axis, t) => (key === 'armL' && axis === 'x' ? 30 * (t / 10) : 0),
});
{
  const before = seamError(loopClip);
  check('seam error before crossfade = 30 deg', Math.abs(before - 30) < 0.01, 'before=' + before.toFixed(2));
  const res = loopCrossfade(loopClip, 0.5);
  check('seam error after crossfade < before', res.seamAfter < res.seamBefore, 'before=' + res.seamBefore.toFixed(2) + ' after=' + res.seamAfter.toFixed(2));
  check('seam error after crossfade ~0', res.seamAfter < 0.5, 'after=' + res.seamAfter.toFixed(4));
  check('crossfade keeps clip duration', Math.abs(res.clip.duration - loopClip.duration) < 1e-9, String(res.clip.duration));
  check('crossfade marks clip as loop', res.clip.loop === true, String(res.clip.loop));
}

// --- 4. cleanup filters actually change a noisy track ---
{
  const noisy = syntheticClip({
    duration: 5, fps: 10,
    valueAt: (key, axis, t) => {
      if (key === 'hips' && axis === 'y') return 0.02 * Math.sin(2 * Math.PI * 2 * t); // 2 Hz bob
      if (key === 'armL' && axis === 'x') return 20 * Math.sin(2 * Math.PI * 0.5 * t) + 2 * Math.sin(2 * Math.PI * 7 * t); // jitter
      return 0;
    },
  });
  // applyCleanupFilters expects m-units on hips y: convert the hips track.
  const mNoisy = { ...noisy, tracks: noisy.tracks.map((tr) => ({ ...tr, unit: tr.key === 'hips' && tr.axis === 'y' ? 'm' : tr.unit })) };
  const before = mNoisy.tracks.find((t) => t.key === 'armL' && t.axis === 'x').values.join(',');
  const res = applyCleanupFilters(mNoisy, AUTOGEN_CLEANUP_DEFAULTS);
  const after = res.clip.tracks.find((t) => t.key === 'armL' && t.axis === 'x').values.join(',');
  check('cleanup defaults use all four filters', ['rootLock', 'footLock', 'kneePop', 'smoothing'].every((f) => AUTOGEN_CLEANUP_DEFAULTS[f]), JSON.stringify(AUTOGEN_CLEANUP_DEFAULTS));
  check('cleanup changes the track', before !== after, 'changed=' + res.applied.reduce((s, a) => s + a.changed, 0));
  check('cleanup reports per-filter results', res.applied.length >= 2 && res.applied.every((a) => Number.isFinite(a.maxDelta)), JSON.stringify(res.applied.map((a) => a.filter)));
}

// --- 5. orchestrator with fake deps: order, receipt, cancel ---
function fakeFrames(n = 40, fps = 10) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const world = Array.from({ length: 33 }, () => ({ x: 0, y: 1, z: 0, visibility: 0.9 }));
    world[11] = { x: -0.2, y: 1.4, z: 0, visibility: 0.95 }; // shoulder L
    world[12] = { x: 0.2, y: 1.4, z: 0, visibility: 0.95 }; // shoulder R
    world[13] = { x: -0.2 - 0.25 * Math.sin(2 * Math.PI * t), y: 1.1, z: 0, visibility: 0.95 }; // elbow L
    world[15] = { x: -0.2 - 0.5 * Math.sin(2 * Math.PI * t), y: 0.9, z: 0, visibility: 0.95 }; // wrist L
    world[23] = { x: -0.1, y: 0.9, z: 0, visibility: 0.95 };
    world[24] = { x: 0.1, y: 0.9, z: 0, visibility: 0.95 };
    frames.push({ time: t, world, image: null });
  }
  return frames;
}
function makeFakeDeps({ cancelAt = null, deformPass = true } = {}) {
  const seen = [];
  const deps = {
    source: { videoFile: { name: 'staff_test.mp4' } },
    probeVideo: async () => ({ durationSec: 4, width: 1280, height: 720 }),
    extractVideo: async (file, settings, onProgress) => {
      for (let i = 0; i <= 4; i++) { onProgress(i / 4, { frame: i, frames: 4 }); await new Promise((r) => setTimeout(r, 2)); }
      return { frames: fakeFrames(40), report: { fps: settings.fps, model: 'lite', delegate: 'CPU', confidence: 0.92, skippedStatic: 2, frames: 40, durationSec: 4 } };
    },
    buildClip: (frames, { extraction }) => landmarksToClip(frames, { fps: extraction.fps, smoothMode: 'one-euro', smoothStrength: 0.5 }),
    ensureRig: async () => ({ created: true, neckFixed: false, profile: 'standard64', joints: 64 }),
    measureDeformation: async () => ({ p95: 1.2, max: 4.1, passed: deformPass }),
    autoGenFix: async () => ({ rounds: [{ round: 1, score: 88, poses: 14, kept: true }], before: { score: 60, poses: 10 }, after: { score: 88, poses: 14 }, applied: true }),
    checkSimilarity: async () => ({ score: 12, status: 'FAIL', meanErr: 0.22, p95: 0.45 }),
    signal: null,
    _seen: seen,
  };
  return { deps, seen };
}
{
  const { deps, seen } = makeFakeDeps();
  const steps = [];
  const { clip, receipt } = await runVideoMocapAutoGen(deps, (s) => steps.push(s.id));
  const order = ['check', 'extract', 'clean', 'rig', 'cleanup', 'trim-loop', 'deform', 'similarity', 'save'];
  const seq = steps.filter((id, i) => steps.indexOf(id) === i);
  check('orchestrator runs steps in order', JSON.stringify(seq) === JSON.stringify(order), JSON.stringify(seq));
  check('orchestrator clip has tracks + frames', clip.tracks.length > 0 && clip.frames > 0, 'tracks=' + clip.tracks.length + ' frames=' + clip.frames);
  check('receipt has video name + auto settings', receipt.videoName === 'staff_test.mp4' && receipt.autoSettings && receipt.autoSettings.fps === 15,
    JSON.stringify(receipt.autoSettings));
  check('receipt records extraction (frames/confidence)', receipt.extraction && receipt.extraction.frames === 40 && receipt.meanConfidence != null,
    'frames=' + (receipt.extraction && receipt.extraction.frames) + ' conf=' + receipt.meanConfidence);
  check('receipt records rig creation', receipt.rig && receipt.rig.created === true && receipt.rig.joints === 64, JSON.stringify(receipt.rig));
  check('receipt records cleanup filters', receipt.cleanup && receipt.cleanup.applied.length > 0, JSON.stringify(receipt.cleanup && receipt.cleanup.applied.map((a) => a.filter)));
  check('receipt records trim + loop seam', receipt.trim && receipt.loop && Number.isFinite(receipt.loop.seamAfter), JSON.stringify(receipt.trim) + ' seam=' + (receipt.loop && receipt.loop.seamAfter));
  check('receipt records deformation', receipt.deformation && receipt.deformation.p95 === 1.2 && receipt.deformation.passed === true, JSON.stringify(receipt.deformation));
  check('receipt records low similarity honestly (no rounding up)', receipt.similarity && receipt.similarity.score === 12 && receipt.similarity.status === 'FAIL', JSON.stringify(receipt.similarity));
  check('receipt has final clip numbers', receipt.finalClip && receipt.finalClip.frames === clip.frames, JSON.stringify(receipt.finalClip));
}
{
  // Cancel mid-run: abort before extraction finishes.
  const { deps } = makeFakeDeps();
  const ctrl = new AbortController();
  deps.signal = ctrl.signal;
  deps.extractVideo = async (file, settings, onProgress) => {
    await new Promise((r) => setTimeout(r, 10));
    ctrl.abort();
    await new Promise((r) => setTimeout(r, 10));
    return { frames: [], report: null };
  };
  let code = null;
  try { await runVideoMocapAutoGen(deps, () => {}); } catch (e) { code = e.code; }
  check('cancel mid-run throws CANCELLED', code === 'CANCELLED', 'code=' + code);
}
{
  // Reused-landmarks source skips extraction entirely.
  const { deps } = makeFakeDeps();
  let extractCalled = false;
  deps.source = { landmarkFrames: fakeFrames(40).map((f) => ({ time: f.time, world: f.world.map((lm) => [lm.x, lm.y, lm.z, lm.visibility]) })), extraction: { fps: 10, model: 'lite', delegate: 'CPU' }, name: 'staff_reused.mp4' };
  deps.extractVideo = async () => { extractCalled = true; return { frames: [], report: null }; };
  const { receipt } = await runVideoMocapAutoGen(deps, () => {});
  check('reused landmarks skip extraction', !extractCalled && receipt.reusedFrames === 40, 'reused=' + receipt.reusedFrames);
  check('reused source reports video name', receipt.videoName === 'staff_reused.mp4', String(receipt.videoName));
}
{
  // Deformation FAIL triggers the Auto Gen fix path and re-measures.
  const { deps } = makeFakeDeps({ deformPass: false });
  let measureCalls = 0;
  deps.measureDeformation = async () => { measureCalls++; return measureCalls === 1 ? { p95: 2.8, max: 25, passed: false } : { p95: 1.5, max: 6, passed: true }; };
  const { receipt } = await runVideoMocapAutoGen(deps, () => {});
  check('deformation FAIL runs Auto Gen fix + re-measures', receipt.fix && receipt.fix.rounds.length === 1 && measureCalls === 2,
    'fixRounds=' + (receipt.fix && receipt.fix.rounds.length) + ' measureCalls=' + measureCalls);
  check('deformation after fix recorded', receipt.deformation && receipt.deformation.p95 === 1.5 && receipt.deformation.beforeFix === false, JSON.stringify(receipt.deformation));
}

// --- 7. progress bar contract (one shared 0-100% bar, 9 steps) ---
{
  check('progress steps: 9 steps in pipeline order', AUTOGEN_STEP_COUNT === 9 && AUTOGEN_STEPS.map((s) => s.id).join(',') === 'check,extract,clean,rig,cleanup,trim-loop,deform,similarity,save',
    AUTOGEN_STEPS.map((s) => s.id).join(','));
  let contiguous = AUTOGEN_STEPS[0].start === 0 && AUTOGEN_STEPS[AUTOGEN_STEPS.length - 1].end === 1;
  for (let i = 1; i < AUTOGEN_STEPS.length; i++) contiguous = contiguous && AUTOGEN_STEPS[i].start === AUTOGEN_STEPS[i - 1].end;
  check('progress steps: ranges contiguous 0 -> 1', contiguous, JSON.stringify(AUTOGEN_STEPS.map((s) => [s.start, s.end])));
  check('formatElapsed 0s / 65s / 125s', formatElapsed(0) === '0s' && formatElapsed(65) === '1m05s' && formatElapsed(125) === '2m05s',
    [formatElapsed(0), formatElapsed(65), formatElapsed(125)].join(' '));
}
{
  // Progress events: monotonic %, stepIndex 1..9 in order, elapsed time
  // never backwards, extract ETA passes through, sync steps carry no ETA.
  const { deps } = makeFakeDeps();
  deps.extractVideo = async (file, settings, onProgress) => {
    onProgress(0.5, { etaSec: 120, sampled: 20, total: 40 });
    await new Promise((r) => setTimeout(r, 2));
    onProgress(1, { etaSec: 0, sampled: 40, total: 40 });
    return { frames: fakeFrames(40), report: { fps: settings.fps, model: 'lite', delegate: 'CPU', confidence: 0.92, skippedStatic: 2, frames: 40, durationSec: 4 } };
  };
  const events = [];
  await runVideoMocapAutoGen(deps, (s) => events.push(s));
  const prog = events.map((e) => e.progress);
  check('progress bar: overall % never goes backwards', prog.every((p, i) => i === 0 || p >= prog[i - 1] - 1e-9), 'first=' + prog[0] + ' last=' + prog[prog.length - 1]);
  check('progress bar: starts at 0% and ends at 100%', prog[0] === 0 && prog[prog.length - 1] === 1, 'first=' + prog[0] + ' last=' + prog[prog.length - 1]);
  const idx = events.map((e) => e.stepIndex);
  check('progress bar: stepIndex runs 1..9 in order', idx.every((v, i) => i === 0 || v >= idx[i - 1]) && idx.includes(1) && idx.includes(9), 'idx=' + [...new Set(idx)].join(','));
  const el = events.map((e) => e.elapsedMs);
  check('progress bar: elapsed time never goes backwards', el.every((v, i) => i === 0 || v >= el[i - 1]), 'last=' + el[el.length - 1] + 'ms');
  const mid = events.find((e) => e.id === 'extract' && e.stepFrac === 0.5);
  check('progress bar: extract step reports measured frac + ETA', !!mid && mid.stepFrac === 0.5 && mid.stepEtaSec === 120 && mid.totalEtaSec === 120,
    mid ? JSON.stringify({ stepFrac: mid.stepFrac, stepEtaSec: mid.stepEtaSec, progress: mid.progress }) : 'no mid event');
  const cleanBegin = events.find((e) => e.id === 'clean' && e.stepFrac === 0);
  const cleanEnd = events.find((e) => e.id === 'clean' && e.stepFrac === 1);
  check('progress bar: sync steps report start/end with no fake ETA', !!cleanBegin && cleanBegin.stepEtaSec == null && !!cleanEnd && cleanEnd.progress === 0.58,
    'begin=' + (cleanBegin && cleanBegin.progress) + ' end=' + (cleanEnd && cleanEnd.progress));
}
{
  // Cancel AFTER extraction: CANCELLED carries the extracted frames so the
  // caller can save a draft clip instead of throwing the work away.
  const { deps } = makeFakeDeps();
  const ctrl = new AbortController();
  deps.signal = ctrl.signal;
  deps.ensureRig = async () => { ctrl.abort(); return { created: true, neckFixed: false, profile: 'standard64', joints: 64 }; };
  let err = null;
  try { await runVideoMocapAutoGen(deps, () => {}); } catch (e) { err = e; }
  check('cancel after extraction keeps frames for a draft', !!err && err.code === 'CANCELLED' && err.partialFrames && err.partialFrames.length === 40 && err.extraction && err.extraction.frames === 40,
    'code=' + (err && err.code) + ' frames=' + (err && err.partialFrames && err.partialFrames.length));
}
{
  // Cancel DURING extraction: the extractor's partial frames travel with
  // the error (the orchestrator does not swallow them).
  const { deps } = makeFakeDeps();
  const ctrl = new AbortController();
  deps.signal = ctrl.signal;
  deps.extractVideo = async () => {
    const e = new Error('cancelled'); e.code = 'CANCELLED'; e.partialFrames = fakeFrames(12); throw e;
  };
  let err = null;
  try { await runVideoMocapAutoGen(deps, () => {}); } catch (e) { err = e; }
  check('cancel during extraction keeps partial frames', !!err && err.code === 'CANCELLED' && err.partialFrames && err.partialFrames.length === 12,
    'frames=' + (err && err.partialFrames && err.partialFrames.length));
}

// --- 6. real staff-video landmarks (when present, read-only) ---
const STAFF = join(homedir(), 'workspace', '.test-mocap', 'out', 'staff_landmarks.json');
if (existsSync(STAFF)) {
  const raw = JSON.parse(readFileSync(STAFF, 'utf8'));
  check('real staff landmarks file has 240 frames', raw.frames === 240 && raw.times.length === 240, 'frames=' + raw.frames);
  const frames = raw.times.map((t, i) => ({
    time: t,
    world: (raw.world ? raw.world[i] : raw.frames ? raw.frames[i].world : []).map((lm) => Array.isArray(lm) ? { x: lm[0], y: lm[1], z: lm[2], visibility: lm[3] ?? 1 } : lm),
    image: null,
  }));
  // The file's shape: times + world as [frame][33][x,y,z,vis]? probe it.
  const shapeOk = frames.length === 240 && frames.every((f) => f.world && f.world.length === 33);
  check('real staff landmarks expand to 33-joint frames', shapeOk, 'worldLen=' + (frames[0] && frames[0].world && frames[0].world.length));
  if (shapeOk) {
    const clip = landmarksToClip(frames, { fps: 10, smoothMode: 'one-euro', smoothStrength: 0.5 });
    check('real staff clip builds via landmarksToClip', clip.tracks.length > 0 && clip.frames > 0, 'tracks=' + clip.tracks.length + ' frames=' + clip.frames);
    const range = findActiveRange(clip);
    console.log('  info real staff trim: cutStart=' + range.cutStartSec.toFixed(2) + 's cutEnd=' + range.cutEndSec.toFixed(2) + 's trimmed=' + range.trimmed);
    const trimmed = trimToActiveRange(clip);
    const looped = loopCrossfade(trimmed.clip, 0.5);
    console.log('  info real staff loop: seamBefore=' + looped.seamBefore.toFixed(2) + ' seamAfter=' + looped.seamAfter.toFixed(2) + ' crossfade=' + looped.crossfadeSec + 's');
    check('real staff trim cuts within tolerance', range.cutStartSec >= 0 && range.cutStartSec < 5 && range.cutEndSec >= 0 && range.cutEndSec < 5,
      'cut=' + range.cutStartSec.toFixed(2) + '/' + range.cutEndSec.toFixed(2));
    check('real staff loop seam after < before', looped.seamAfter < looped.seamBefore, 'before=' + looped.seamBefore.toFixed(2) + ' after=' + looped.seamAfter.toFixed(2));
  }
} else {
  console.log('  skip real staff landmarks: file not found at ' + STAFF);
}

const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;
console.log(`\ntest-videomocap-autogen: ${passed} passed, ${failed} failed`);
writeFileSync(new URL('./test-videomocap-autogen.json', import.meta.url), JSON.stringify({ passed, failed, results, at: new Date().toISOString() }, null, 2));
process.exit(failed ? 1 : 0);
