// test-videomocap-expanded.js — M6 video-mocap expansion (pure part).
// Tests the new pure helpers (js/videomocap-utils.js), the One Euro
// filter + outlier rejection + new landmarksToClip options
// (js/mediapipe-map.js), the shared detectForVideo timestamp counter +
// timestamp-error classification (regression for the second-extraction
// failure found by the real-browser repro 2026-11-29). The browser-only
// half (delegate fallback, model cache, seek timeout, cancel, static skip,
// second extraction, Foot Lock in the editor) is verified by the headless
// Chromium repro /tmp/repro-videomocap2.js against the local mirror — see
// docs/TOOLS-ROUND6-VIDEOMOCAP-EXPANDED.md for the measured numbers.
// Real data: the staff landmarks (~/workspace/.test-mocap/out/
// staff_landmarks.json, 240 frames at 24 fps, 2026-11-27). If the file is
// missing, the real-data checks are SKIPPED with a clear message.
// Run: node test/test-videomocap-expanded.js (writes test-videomocap-expanded.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FPS_OPTIONS, DEFAULT_VIDEO_FPS, MODEL_OPTIONS, MODEL_PROBE_MS_THRESHOLD,
  SEEK_TIMEOUT_MS, MAX_MODEL_RETRIES,
  chooseModelByProbeMs, classifyVideoError, frameDifference, shouldSkipFrame,
  estimateEta, promiseWithTimeout, nextDetectTimestamp,
} from '../js/videomocap-utils.js';
import {
  landmarksToClip, landmarksToRoleRotations, mediapipeToCharacterSpace,
  smoothValues, oneEuroFilter, rejectOutlierFrames,
} from '../js/mediapipe-map.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const STAFF = path.resolve(process.env.HOME, 'workspace/.test-mocap/out/staff_landmarks.json');
const OUT = path.join(DIR, 'test-videomocap-expanded.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ---------- 1. model choice by probe timing ----------
check('probe: 50 ms -> full (fast GPU)', chooseModelByProbeMs(50) === 'full');
check('probe: 119 ms -> full (just under the bar)', chooseModelByProbeMs(119) === 'full');
check(`probe: ${MODEL_PROBE_MS_THRESHOLD} ms -> lite (at the bar)`, chooseModelByProbeMs(MODEL_PROBE_MS_THRESHOLD) === 'lite');
check('probe: 7000 ms (SwiftShader) -> lite', chooseModelByProbeMs(7000) === 'lite');
check('probe: NaN / Infinity / undefined -> lite (never crash the choice)',
  chooseModelByProbeMs(NaN) === 'lite' && chooseModelByProbeMs(Infinity) === 'lite' && chooseModelByProbeMs(undefined) === 'lite');
check('options: fps 5/10/15/24, default 10, models auto/lite/full/heavy',
  JSON.stringify(FPS_OPTIONS) === '[5,10,15,24]' && DEFAULT_VIDEO_FPS === 10
  && JSON.stringify(MODEL_OPTIONS) === '["auto","lite","full","heavy"]'
  && SEEK_TIMEOUT_MS === 10000 && MAX_MODEL_RETRIES === 3);

// ---------- 2. error classification ----------
const errCases = [
  [Object.assign(new Error('cannot load video file'), { code: 'VIDEO_DECODE' }), 'VIDEO_DECODE'],
  [new Error('cannot load video file'), 'VIDEO_DECODE'],
  [new TypeError('Failed to fetch'), 'NETWORK'],
  [new Error('Failed to create WebGL context'), 'WEBGL_UNAVAILABLE'],
  [Object.assign(new Error('model download HTTP 503'), { code: 'MODEL_LOAD' }), 'MODEL_LOAD'],
  [new Error('cannot load tasks-vision runtime: vision_bundle.mjs 404'), 'WASM_LOAD'],
  [Object.assign(new Error('extraction cancelled by user'), { code: 'CANCELLED' }), 'CANCELLED'],
  [Object.assign(new Error('timed out after 10000 ms'), { code: 'SEEK_TIMEOUT' }), 'SEEK_TIMEOUT'],
  [new Error('something completely different'), 'UNKNOWN'],
];
for (const [err, want] of errCases) {
  check(`classify: "${err.message.slice(0, 40)}" -> ${want}`, classifyVideoError(err).code === want);
}

// ---------- 3. static-frame diff / skip ----------
check('frameDiff: identical frames -> 0, skip',
  frameDifference(new Uint8Array([10, 20, 30, 40]), new Uint8Array([10, 20, 30, 40])) === 0
  && shouldSkipFrame(0) === true);
check('frameDiff: camera noise (mean 1.0) -> skip, real move (mean 10) -> detect',
  near(frameDifference(new Uint8Array([100, 100, 100]), new Uint8Array([101, 99, 101])), 1.0, 0.01)
  && shouldSkipFrame(1.0) === true && shouldSkipFrame(10) === false);
check('frameDiff: different lengths / empty -> Infinity, never skip',
  frameDifference(new Uint8Array([1]), new Uint8Array([1, 2])) === Infinity
  && shouldSkipFrame(Infinity) === false);

// ---------- 4. ETA ----------
{
  const e0 = estimateEta(0, 100, 0);
  check('eta: nothing done yet -> no ETA (null, not a fake 0s)', e0.etaSec === null && e0.ratePerSec === 0);
  const e1 = estimateEta(10, 100, 7000);
  check('eta: 10/100 in 7 s -> ~1.43 fps, ~63 s left',
    near(e1.ratePerSec, 10 / 7, 0.01) && near(e1.etaSec, 63, 0.5),
    `rate=${e1.ratePerSec.toFixed(2)} eta=${e1.etaSec.toFixed(1)}`);
  const e2 = estimateEta(100, 100, 7000);
  check('eta: done -> 0 s left', e2.etaSec === 0);
}

// ---------- 5. seek timeout helper ----------
{
  const v = await promiseWithTimeout(Promise.resolve(42), 1000);
  check('promiseWithTimeout: fast promise resolves with its value', v === 42);
  const t0 = Date.now();
  let code = null;
  try {
    await promiseWithTimeout(new Promise(() => {}), 50);
  } catch (e) { code = e.code; }
  const dt = Date.now() - t0;
  check('promiseWithTimeout: hanging promise rejects SEEK_TIMEOUT in ~50 ms',
    code === 'SEEK_TIMEOUT' && dt >= 40 && dt < 500, `code=${code} dt=${dt}ms`);
}

// ---------- 6. One Euro filter ----------
{
  const times = [0, 0.1, 0.2, 0.3, 0.4];
  const c = oneEuroFilter([5, 5, 5, 5, 5], times);
  check('oneEuro: constant input stays constant', c.every((v) => v === 5));
  const step = oneEuroFilter([0, 0, 10, 10, 10], times);
  // Fair comparison: One Euro is CAUSAL (past only), the centered 3-frame
  // average peeks at the next frame — so compare against a causal
  // 3-frame average, which One Euro must beat on a step (5.27 vs 3.33),
  // while staying below raw and converging without overshoot.
  const causalMa2 = (0 + 0 + 10) / 3;
  check('oneEuro: a step passes through faster than a causal 3-frame average, converges, no overshoot',
    step[2] > causalMa2 && step[2] < 10 && step[4] > 8
    && step[2] <= step[3] && step[3] <= step[4] && step[4] <= 10,
    `oneEuro[2]=${step[2].toFixed(2)} causalMa[2]=${causalMa2.toFixed(2)} oneEuro[4]=${step[4].toFixed(2)}`);
  // Noisy sine: jitter (mean |delta|) must drop vs raw, and land near the
  // moving average (within 2x) — One Euro is not a magic wand.
  const noisy = [], tt = [];
  for (let i = 0; i < 40; i++) {
    tt.push(i / 15);
    noisy.push(Math.sin(i * 0.5) * 20 + (i % 2 === 0 ? 2.5 : -2.5));
  }
  const jitter = (arr) => arr.slice(1).reduce((s, v, i) => s + Math.abs(v - arr[i]), 0) / (arr.length - 1);
  const jRaw = jitter(noisy), jEuro = jitter(oneEuroFilter(noisy, tt)), jMa = jitter(smoothValues(noisy));
  check('oneEuro: noisy sine jitter drops vs raw and stays near the moving average',
    jEuro < jRaw * 0.9 && jEuro < jMa * 1.5 && jEuro > jMa * 0.3,
    `raw=${jRaw.toFixed(2)} oneEuro=${jEuro.toFixed(2)} ma=${jMa.toFixed(2)}`);
}

// ---------- 7. outlier rejection (synthetic) ----------
function synthLandmarks(overrides = {}) {
  // Plausible T-pose in character space (y-up, meters). Only the keys the
  // rotation builder reads matter; the rest are filled with zeros.
  const base = {
    nose: [0, 1.62, 0.1], left_ear: [0.08, 1.6, 0], right_ear: [-0.08, 1.6, 0],
    left_shoulder: [0.2, 1.45, 0], right_shoulder: [-0.2, 1.45, 0],
    left_elbow: [0.42, 1.45, 0], right_elbow: [-0.42, 1.45, 0],
    left_wrist: [0.62, 1.45, 0], right_wrist: [-0.62, 1.45, 0],
    left_hip: [0.1, 0.95, 0], right_hip: [-0.1, 0.95, 0],
    left_knee: [0.12, 0.5, 0], right_knee: [-0.12, 0.5, 0],
    left_ankle: [0.12, 0.1, 0], right_ankle: [-0.12, 0.1, 0],
    left_foot_index: [0.12, 0.05, 0.08], right_foot_index: [-0.12, 0.05, 0.08],
  };
  const names = ['nose', 'left_eye_inner', 'left_eye', 'left_eye_outer', 'right_eye_inner', 'right_eye', 'right_eye_outer', 'left_ear', 'right_ear', 'mouth_left', 'mouth_right', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_pinky', 'right_pinky', 'left_index', 'right_index', 'left_thumb', 'right_thumb', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle', 'left_heel', 'right_heel', 'left_foot_index', 'right_foot_index'];
  return names.map((n) => {
    const p = overrides[n] || base[n] || [0, 0, 0];
    return { x: p[0], y: p[1], z: p[2], visibility: 0.99 };
  });
}
function synthFrames(n, mutate = null) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const ov = mutate ? mutate(i) : {};
    out.push({ time: i / 15, world: synthLandmarks(ov), image: synthLandmarks(ov) });
  }
  return out;
}
{
  // One glitched frame: every key landmark jumps +0.5 m in x for 1 frame.
  const glitch = synthFrames(5, (i) => (i === 2
    ? { left_shoulder: [0.7, 1.45, 0], right_shoulder: [0.3, 1.45, 0], left_wrist: [1.12, 1.45, 0], right_wrist: [-0.12, 1.45, 0], left_hip: [0.6, 0.95, 0], right_hip: [0.4, 0.95, 0], left_ankle: [0.62, 0.1, 0], right_ankle: [0.38, 0.1, 0] }
    : {}));
  const r = rejectOutlierFrames(glitch, { threshold: 0.25 });
  check('outliers: a single +0.5 m glitch frame is dropped, neighbours kept',
    r.kept.length === 4 && r.dropped.length === 1 && r.dropped[0].index === 2,
    `kept=${r.kept.length} dropped=${JSON.stringify(r.dropped.map((d) => d.index))} dev=${r.dropped[0] ? r.dropped[0].deviation.toFixed(2) : '?'}`);
  // Continuous fast motion: every frame moves +0.1 m — neighbours do NOT
  // agree, so nothing is dropped (a staff swing must survive).
  const fast = synthFrames(5, (i) => {
    const dx = i * 0.1;
    return {
      left_shoulder: [0.2 + dx, 1.45, 0], right_shoulder: [-0.2 + dx, 1.45, 0],
      left_wrist: [0.62 + dx, 1.45, 0], right_wrist: [-0.62 + dx, 1.45, 0],
      left_hip: [0.1 + dx, 0.95, 0], right_hip: [-0.1 + dx, 0.95, 0],
      left_ankle: [0.12 + dx, 0.1, 0], right_ankle: [-0.12 + dx, 0.1, 0],
    };
  });
  const r2 = rejectOutlierFrames(fast, { threshold: 0.25 });
  check('outliers: continuous fast motion is NOT dropped', r2.kept.length === 5 && r2.dropped.length === 0);
  const tiny = synthFrames(2);
  const r3 = rejectOutlierFrames(tiny);
  check('outliers: < 3 frames cannot be judged — all kept', r3.kept.length === 2 && r3.dropped.length === 0);
}

// ---------- 8. landmarksToClip with the new options (synthetic) ----------
{
  const glitch = synthFrames(5, (i) => (i === 2
    ? { left_shoulder: [0.7, 1.45, 0], right_shoulder: [0.3, 1.45, 0], left_wrist: [1.12, 1.45, 0], right_wrist: [-0.12, 1.45, 0], left_hip: [0.6, 0.95, 0], right_hip: [0.4, 0.95, 0], left_ankle: [0.62, 0.1, 0], right_ankle: [0.38, 0.1, 0] }
    : {}));
  const c = landmarksToClip(glitch, { id: 'x-glitch', name: 'glitch', fps: 15, source: 'video', smoothMode: 'one-euro', outlierThreshold: 0.25, extraction: { model: 'lite', delegate: 'CPU', fps: 15, skippedStatic: 3 } });
  check('clip: glitch frame dropped before build (5 -> 4), outlier recorded, warning present',
    c.frames === 4 && c.outlierDropped.length === 1 && c.warnings.some((w) => w.code === 'outlier-frames-dropped'),
    `frames=${c.frames} dropped=${c.outlierDropped.length}`);
  check('clip: smoothMode + extraction receipt recorded on the clip',
    c.smoothMode === 'one-euro' && c.smooth === true && c.skippedFrames === 3
    && c.extraction && c.extraction.model === 'lite' && c.extraction.delegate === 'CPU',
    `smoothMode=${c.smoothMode} skipped=${c.skippedFrames}`);
  const plain = landmarksToClip(synthFrames(5), { id: 'x-plain', name: 'plain', fps: 15, source: 'video' });
  check('clip: old defaults unchanged (moving-average, no rejection, smooth=true)',
    plain.smoothMode === 'moving-average' && plain.smooth === true
    && plain.outlierDropped.length === 0 && plain.frames === 5 && plain.extraction === null);
  const raw = landmarksToClip(synthFrames(5), { id: 'x-raw', name: 'raw', fps: 15, source: 'video', smooth: false });
  check('clip: smooth:false still means no smoothing', raw.smoothMode === 'none' && raw.smooth === false);
}

// ---------- 9. detectForVideo timestamps: monotonic across runs ----------
// Regression test for the real-browser bug found 2026-11-29: the cached
// landmarker is reused across extractions, so a per-extraction counter
// restarting at 0 made the SECOND extraction fail with "Packet timestamp
// mismatch ... minimum expected timestamp is 37001 but received 1000".
// The shared counter must keep increasing no matter how many runs use it.
{
  const first = [nextDetectTimestamp(), nextDetectTimestamp(), nextDetectTimestamp()];
  const second = [nextDetectTimestamp(), nextDetectTimestamp()];
  const all = [...first, ...second];
  check('timestamps: strictly increasing across two simulated runs',
    all.every((v, i) => i === 0 || v > all[i - 1]) && all.every((v) => Number.isInteger(v) && v >= 1),
    `run1=${first.join(',')} run2=${second.join(',')}`);
}
// The same timestamp-mismatch message must classify as TIMESTAMP, NOT
// WASM_LOAD — the MediaPipe stack trace contains "pursuit/wasm/…", which
// a bare /wasm/i used to misread as a runtime-load failure.
{
  const tsErr = new Error('INVALID_ARGUMENT: CalculatorGraph::Run() failed: Packet timestamp mismatch on a calculator receiving from stream "norm_rect". Current minimum expected timestamp is 37001 but received 1000. === Source Location Trace: === research/drishti/app/pursuit/wasm/graph_utils.cc:196');
  check('classify: timestamp mismatch (+wasm in the stack trace) -> TIMESTAMP, not WASM_LOAD',
    classifyVideoError(tsErr).code === 'TIMESTAMP');
  const wasmErr = new Error('Failed to fetch vision_wasm_internal.wasm');
  check('classify: genuine wasm fetch failure still -> WASM_LOAD',
    classifyVideoError(wasmErr).code === 'WASM_LOAD');
}

// ---------- 10. real staff landmarks: smoothing + outliers ----------
let realJson = { skipped: true, reason: 'staff_landmarks.json not found' };
if (fs.existsSync(STAFF)) {
  const staff = JSON.parse(fs.readFileSync(STAFF, 'utf8'));
  const realFrames = [];
  for (let i = 0; i < staff.frames; i++) {
    if (!staff.detected[i]) continue;
    const worldRaw = staff.world[i].map((p, j) => ({ x: p[0], y: p[1], z: p[2], visibility: staff.visibility[i][j] }));
    const world = mediapipeToCharacterSpace(worldRaw);
    const image = staff.normalized[i].map((p, j) => ({ x: p[0], y: p[1], z: p[2], visibility: staff.visibility[i][j] }));
    realFrames.push({ time: staff.times[i], world, image });
  }
  const rej = rejectOutlierFrames(realFrames, { threshold: 0.25 });
  check('real staff: outlier rejection drops few frames (< 5% of 240)',
    rej.dropped.length < 12, `dropped=${rej.dropped.length} (${rej.dropped.map((d) => d.index).join(',') || 'none'})`);
  const jitterOf = (clip, bone, axis) => {
    const tr = clip.tracks.find((t) => t.bone === bone && t.axis === axis);
    const v = tr.values;
    return v.slice(1).reduce((s, x, i) => s + Math.abs(x - v[i]), 0) / (v.length - 1);
  };
  const cNone = landmarksToClip(realFrames, { id: 'x-staff-none', name: 'staff none', fps: 24, source: 'video', smoothMode: 'none' });
  const cMa = landmarksToClip(realFrames, { id: 'x-staff-ma', name: 'staff ma', fps: 24, source: 'video', smoothMode: 'moving-average' });
  const cEuro = landmarksToClip(realFrames, { id: 'x-staff-euro', name: 'staff euro', fps: 24, source: 'video', smoothMode: 'one-euro' });
  const jNone = (jitterOf(cNone, 'armL', 'z') + jitterOf(cNone, 'armR', 'z')) / 2;
  const jMa = (jitterOf(cMa, 'armL', 'z') + jitterOf(cMa, 'armR', 'z')) / 2;
  const jEuro = (jitterOf(cEuro, 'armL', 'z') + jitterOf(cEuro, 'armR', 'z')) / 2;
  check('real staff: all three smooth modes build 240-frame / 22-track clips',
    cNone.frames === 240 && cMa.frames === 240 && cEuro.frames === 240
    && cNone.tracks.length === 22 && cMa.tracks.length === 22 && cEuro.tracks.length === 22);
  check('real staff: One Euro jitter drops vs raw and stays near the moving average',
    jEuro < jNone && jEuro < jMa * 1.5 && jEuro > jMa * 0.5,
    `raw=${jNone.toFixed(2)} oneEuro=${jEuro.toFixed(2)} ma=${jMa.toFixed(2)} deg/frame`);
  realJson = {
    skipped: false, frames: realFrames.length,
    outlierDropped: rej.dropped.length,
    jitter: { none: +jNone.toFixed(3), movingAverage: +jMa.toFixed(3), oneEuro: +jEuro.toFixed(3) },
    smoothModes: { none: cNone.smoothMode, ma: cMa.smoothMode, euro: cEuro.smoothMode },
  };
} else {
  console.log('SKIP real staff checks: staff_landmarks.json not found');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  probeThresholdMs: MODEL_PROBE_MS_THRESHOLD,
  real: realJson,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
