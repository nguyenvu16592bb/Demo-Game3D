// test-playback-loop.js — pure playback-loop logic (boss1-Walk fix round,
// builder 4).
// BUG 3: the viewer tick (js/viewer.js tick()) advanced playback with
//   time += min(clock.getDelta(), 0.1) * speed
// so on any frame slower than 100 ms (cloud/headless rendering, heavy
// scene) the timeline ran SLOWER than real time — up to 5x slow on a 500 ms
// frame — and it sampled tracks by PHASE (idx = floor(u * (n-1)),
// u = time/duration) instead of by TIME, which is wrong whenever a track's
// keyframes are not uniform, and it silently skipped every track whose
// bone was null in the bone map (`if (!bone) continue` — no diagnosis).
// FIX CONTRACT (builder 3): pure helpers, no THREE/DOM, in js/playback.js
// (or, if the builder prefers, in js/clip-tracks.js next to sampleTrackAt):
//   advancePlaybackTime({time, duration, speed = 1, loop = true}, dt)
//     -> {time, ended} — time advances by the FULL dt * speed (no 0.1 s
//     clamp losing time); loop wraps with % (even across several loops);
//     no-loop clamps at duration with ended = true; duration <= 0 is safe.
//   findSkippedTracks(clip, boneMap) -> [{bone, axis, unit}] — every track
//     whose boneMap[bone] is null/undefined (the tracks tick() skips).
//   diagnosePlayback(clip, boneMap) -> {total, played, skipped,
//     skippedTracks, coverage} — coverage = played / total.
// The viewer must USE these (time-based sampling via sampleTrackAt, full-dt
// advance, skipped-track diagnosis shown in the UI); the browser re-check
// measures wall-clock vs timeline speed on the real Walk clip.
// Section A below pins the existing pure samplers the fix must use
// (clip-tracks.js — real product code). Section B/C test the new contract
// via dynamic import: while js/playback.js does not exist they FAIL with an
// explicit message (that IS the phase-1 evidence), and pass once builder 3
// lands the module.
// Fixture (read-only): boss1 SMOOTHED GLB Walk, converted via importMocap.
// Run: node test/test-playback-loop.js (writes test-playback-loop.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor } from './glb-read.js';
import { importMocap } from '../js/mocap-import.js';
import { sampleTrackAt, nearestIndex, resampleTrackValues } from '../js/clip-tracks.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-playback-loop.json');
const BOSS1 = path.resolve(process.env.HOME, 'workspace/boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- B. contract: load the pure playback helpers ----------
// Primary home js/playback.js; fallback js/clip-tracks.js (same export
// names). Neither present yet (phase 1) -> every B/C check FAILs explicitly
// instead of crashing the file (the runner needs the summary line).
let PB = null, pbSource = null, pbLoadError = '';
try {
  const m = await import('../js/playback.js');
  if (typeof m.advancePlaybackTime === 'function' && typeof m.findSkippedTracks === 'function') {
    PB = m; pbSource = 'js/playback.js';
  } else pbLoadError = 'js/playback.js exists but lacks advancePlaybackTime/findSkippedTracks';
} catch (e) { pbLoadError = `js/playback.js: ${e.message}`; }
if (!PB) {
  try {
    const m = await import('../js/clip-tracks.js');
    if (typeof m.advancePlaybackTime === 'function' && typeof m.findSkippedTracks === 'function') {
      PB = m; pbSource = 'js/clip-tracks.js';
    } else pbLoadError += ' | js/clip-tracks.js lacks advancePlaybackTime/findSkippedTracks';
  } catch (e) { pbLoadError += ` | js/clip-tracks.js: ${e.message}`; }
}
check('playback helpers exist (js/playback.js, or js/clip-tracks.js)',
  !!PB, pbLoadError || `loaded from ${pbSource}`);
const adv = PB ? PB.advancePlaybackTime : null;
const skipped = PB ? PB.findSkippedTracks : null;
const diag = PB ? PB.diagnosePlayback : null;

// ---------- A. existing pure samplers (pins — the fix must use these) ----------
// A1. sampleTrackAt: linear, time-based (NOT phase-based).
check('sampleTrackAt: exact keyframes', sampleTrackAt({ times: [0, 1, 2], values: [0, 10, 20] }, 1) === 10);
check('sampleTrackAt: midpoint interpolates',
  near(sampleTrackAt({ times: [0, 1, 2], values: [0, 10, 20] }, 0.5), 5));
check('sampleTrackAt: clamps before first / after last',
  sampleTrackAt({ times: [0, 1, 2], values: [0, 10, 20] }, -1) === 0
  && sampleTrackAt({ times: [0, 1, 2], values: [0, 10, 20] }, 99) === 20);
check('sampleTrackAt: empty track is 0', sampleTrackAt({ times: [], values: [] }, 1) === 0);
// The phase-vs-time proof: non-uniform keyframes. At t = 1.0 the correct
// TIME-based sample is 30 + 60 * (0.8 / 1.8) = 56.67; the OLD tick formula
// (u = t/duration = 0.5, idx = floor(0.5 * 2) = 1) returns values[1] = 30.
const nonUniform = { times: [0, 0.2, 2.0], values: [0, 30, 90] };
check('sampleTrackAt: non-uniform times interpolate by TIME (56.67, not 30)',
  near(sampleTrackAt(nonUniform, 1.0), 30 + 60 * (0.8 / 1.8), 1e-9),
  `got ${sampleTrackAt(nonUniform, 1.0)}`);
check('old u-index formula is wrong on non-uniform times (documents bug 3)',
  Math.floor((1.0 / 2.0) * (nonUniform.times.length - 1)) === 1
  && nonUniform.values[Math.floor((1.0 / 2.0) * (nonUniform.times.length - 1))] === 30);
// A2. nearestIndex: binary search, ties go to the lower index.
check('nearestIndex: before first -> 0, after last -> hi, exact hit',
  nearestIndex([0, 1, 2], -5) === 0 && nearestIndex([0, 1, 2], 99) === 2
  && nearestIndex([0, 1, 2], 1) === 1);
check('nearestIndex: midpoint tie goes to the lower index',
  nearestIndex([0, 2], 1) === 0 && nearestIndex([0, 1, 3], 2) === 1);
check('nearestIndex: empty -> -1', nearestIndex([], 1) === -1);
// A3. resampleTrackValues: nearest-neighbour resample (spine-chain composer).
check('resampleTrackValues: resamples quats onto target times',
  JSON.stringify(resampleTrackValues([0, 1, 2], [0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0], [0.4, 1.6], 4))
  === JSON.stringify([0, 0, 0, 1, 0, 1, 0, 0]));

// ---------- B1. advancePlaybackTime: u / index / dt / loop wrap ----------
const D = 2; // duration 2 s
check('advance: time += dt * speed (0 + 0.5s @1x -> 0.5)',
  !!adv && near(adv({ time: 0, duration: D, speed: 1, loop: true }, 0.5).time, 0.5),
  adv ? JSON.stringify(adv({ time: 0, duration: D, speed: 1, loop: true }, 0.5)) : pbLoadError);
check('advance: speed 2x doubles the step (0 + 0.5s @2x -> 1.0)',
  !!adv && near(adv({ time: 0, duration: D, speed: 2, loop: true }, 0.5).time, 1.0));
check('advance: speed 0.5x halves the step (0 + 0.5s @0.5x -> 0.25)',
  !!adv && near(adv({ time: 0, duration: D, speed: 0.5, loop: true }, 0.5).time, 0.25));
check('advance: loop wraps (1.9 + 0.5s, dur 2 -> 0.4, not ended)',
  !!adv && (() => { const r = adv({ time: 1.9, duration: D, speed: 1, loop: true }, 0.5);
    return near(r.time, 0.4) && r.ended === false; })());
check('advance: exact boundary wraps to 0 (1.5 + 0.5s, dur 2 -> 0.0)',
  !!adv && near(adv({ time: 1.5, duration: D, speed: 1, loop: true }, 0.5).time, 0));
check('advance: multi-loop wrap (0 + 5.0s, dur 2 -> 1.0)',
  !!adv && near(adv({ time: 0, duration: D, speed: 1, loop: true }, 5.0).time, 1.0));
check('advance: dt is NOT clamped to 0.1 (0 + 0.5s slow frame -> 0.5, not 0.1)',
  !!adv && near(adv({ time: 0, duration: D, speed: 1, loop: true }, 0.5).time, 0.5),
  'old tick: min(dt, 0.1) advances only 0.1s on a 500 ms frame = 5x slow');
check('advance: dt = 0 changes nothing',
  !!adv && near(adv({ time: 1.2, duration: D, speed: 1, loop: true }, 0).time, 1.2));
check('advance: no-loop clamps at duration with ended=true (1.9 + 0.5s -> 2.0)',
  !!adv && (() => { const r = adv({ time: 1.9, duration: D, speed: 1, loop: false }, 0.5);
    return near(r.time, 2.0) && r.ended === true; })());
check('advance: no-loop, already at end, stays ended',
  !!adv && (() => { const r = adv({ time: 2.0, duration: D, speed: 1, loop: false }, 0.5);
    return near(r.time, 2.0) && r.ended === true; })());
check('advance: duration <= 0 is safe (time 0, ended)',
  !!adv && (() => { const r = adv({ time: 0, duration: 0, speed: 1, loop: true }, 0.5);
    return r.time === 0 && r.ended === true; })());
check('advance: u = time/duration stays in [0, 1) while looping',
  !!adv && (() => {
    let s = { time: 0, duration: D, speed: 1, loop: true };
    for (let i = 0; i < 200; i++) {
      s = { ...s, ...adv(s, 0.037) };
      const u = s.time / s.duration;
      if (!(u >= 0 && u < 1)) return false;
    }
    return true;
  })());

// ---------- B2. findSkippedTracks / diagnosePlayback (pure) ----------
const SEVEN_KEYS = ['hips', 'spine', 'armL', 'armR', 'legL', 'legR', 'head'];
const fakeBone = (k) => ({ name: k });
const fullMap = Object.fromEntries(SEVEN_KEYS.map((k) => [k, fakeBone(k)]));
const synthClip = {
  duration: 2,
  tracks: [
    { bone: 'hips', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 5, 0] },
    { bone: 'hips', axis: 'y', unit: 'deg', times: [0, 1, 2], values: [0, 0, 0] },
    { bone: 'armR', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, 20, 0] },
    { bone: 'armR', axis: 'z', unit: 'deg', times: [0, 1, 2], values: [0, 0, 0] },
    { bone: 'legL', axis: 'x', unit: 'deg', times: [0, 1, 2], values: [0, -30, 0] },
    { bone: 'spine', axis: 'y', unit: 'deg', times: [0, 1, 2], values: [0, 3, 0] },
  ],
};
check('skipped: full boneMap skips nothing',
  !!skipped && skipped(synthClip, fullMap).length === 0,
  skipped ? JSON.stringify(skipped(synthClip, fullMap)) : pbLoadError);
check('skipped: missing armR is reported (2 axis tracks), null and absent both count',
  !!skipped && (() => {
    const m = { ...fullMap, armR: null }; delete m.legL;
    const s = skipped(synthClip, m);
    return s.length === 3
      && s.filter((t) => t.bone === 'armR').length === 2
      && s.filter((t) => t.bone === 'legL').length === 1;
  })());
check('skipped: empty clip skips nothing; null boneMap skips everything',
  !!skipped && skipped({ tracks: [] }, fullMap).length === 0
  && skipped(synthClip, null).length === 6);
check('diagnose: totals + coverage (full map 6/6 = 1.0)',
  !!diag && (() => { const d = diag(synthClip, fullMap);
    return d.total === 6 && d.played === 6 && d.skipped === 0 && d.coverage === 1; })(),
  diag ? JSON.stringify(diag(synthClip, fullMap)) : pbLoadError);
check('diagnose: missing armR -> played 4/6, coverage 2/3, skipped lists armR',
  !!diag && (() => { const d = diag(synthClip, { ...fullMap, armR: null });
    return d.total === 6 && d.played === 4 && d.skipped === 2
      && near(d.coverage, 4 / 6) && d.skippedTracks.every((t) => t.bone === 'armR'); })());

// ---------- C. real boss1 Walk clip through the same contract ----------
check('fixture: boss1 SMOOTHED GLB exists', fs.existsSync(BOSS1), BOSS1);
const gltf = parseGLB(BOSS1);
const walkAnim = gltf.json.animations.find((a) => a.name === 'Walk');
const propOf = { rotation: 'quaternion', translation: 'position', scale: 'scale' };
const restPose = {};
for (const n of gltf.json.nodes) {
  if (n.name) restPose[n.name] = { quaternion: n.rotation || [0, 0, 0, 1], position: n.translation || [0, 0, 0] };
}
const walkParsed = {
  fileName: 'boss1_rigged_14clips_SMOOTHED.glb', restPose,
  sourceBones: gltf.json.skins[0].joints.map((ji) => gltf.json.nodes[ji].name),
  animations: [{ name: 'Walk', tracks: walkAnim.channels.map((ch) => {
    const s = walkAnim.samplers[ch.sampler];
    return { name: `${gltf.json.nodes[ch.target.node].name}.${propOf[ch.target.path]}`,
      times: [...readAccessor(gltf, s.input).data], values: [...readAccessor(gltf, s.output).data] };
  }) }],
};
const walkClip = importMocap(walkParsed).clips[0];
check('real Walk: converted clip has 22 tracks, duration ~1.37 s',
  walkClip.tracks.length === 22 && near(walkClip.duration, 1.37, 0.01),
  `tracks=${walkClip.tracks.length} duration=${walkClip.duration}`);
check('real Walk: time-based sampling of legL.x at t=0.6833 is between its bracketing keys',
  (() => {
    const tr = walkClip.tracks.find((t) => t.bone === 'legL' && t.axis === 'x');
    const v = sampleTrackAt(tr, 0.6833);
    const i = tr.times.findIndex((t) => t > 0.6833);
    const lo = tr.values[i - 1], hi = tr.values[i];
    return v >= Math.min(lo, hi) - 1e-9 && v <= Math.max(lo, hi) + 1e-9;
  })());
check('real Walk: full 7-key boneMap skips nothing',
  !!skipped && skipped(walkClip, fullMap).length === 0,
  skipped ? JSON.stringify(skipped(walkClip, fullMap)) : pbLoadError);
check('real Walk: boneMap missing armR skips exactly its 3 axis tracks',
  !!skipped && (() => { const s = skipped(walkClip, { ...fullMap, armR: null });
    return s.length === 3 && s.every((t) => t.bone === 'armR'); })());
check('real Walk: diagnose with armR missing -> played 19/22, coverage 19/22',
  !!diag && (() => { const d = diag(walkClip, { ...fullMap, armR: null });
    return d.total === 22 && d.played === 19 && d.skipped === 3 && near(d.coverage, 19 / 22); })());

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  playbackSource: pbSource,
  playbackLoadError: pbLoadError || null,
  walkClip: { tracks: walkClip.tracks.length, duration: walkClip.duration, frames: walkClip.frames },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
