// test-export-metre.js — A3-2 (2026-11-30): relative 'm' tracks (hips bob)
// must export as absolute .position tracks in the GLB, not be skipped.
// Pure functions in js/export.js (no THREE/DOM): sampleMetreTrack +
// buildMetrePositionTracks. Wiring (exportCharacterGLB + meshy-pipeline.js
// call site) verified by code reading — see docs; this file tests the math.
// Run: node test/test-export-metre.js (writes test/test-export-metre.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
// js/export.js imports bare 'three' (GLTFExporter in exportCharacterGLB) —
// resolve it via the repo hooks; the export import MUST stay dynamic
// (same pattern as test-auto-rig-smoke.js / test-multiform.js).
register('./three-resolve-hook.mjs', import.meta.url);
register('./three-addons-hook.mjs', import.meta.url);
const { sampleMetreTrack, buildMetrePositionTracks } = await import('../js/export.js');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-export-metre.json');
let pass = 0, fail = 0; const failures = [];
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; failures.push(name); console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const arrClose = (a, b, eps = 1e-9) => a.length === b.length && a.every((v, i) => close(v, b[i], eps));

// --- sampleMetreTrack ---
check('sample: empty track -> 0', sampleMetreTrack({ times: [], values: [] }, 0.5) === 0);
check('sample: before first -> first value',
  sampleMetreTrack({ times: [1, 2], values: [10, 20] }, 0) === 10);
check('sample: after last -> last value (clamp, no extrapolate)',
  sampleMetreTrack({ times: [1, 2], values: [10, 20] }, 5) === 20);
check('sample: exact key time -> that value',
  sampleMetreTrack({ times: [0, 1, 2], values: [0, 10, 0] }, 1) === 10);
check('sample: midpoint interpolates linearly (0.5 of 0->10 = 5)',
  close(sampleMetreTrack({ times: [0, 1], values: [0, 10] }, 0.5), 5));
check('sample: quarter point 0.25 of 0->8 = 2',
  close(sampleMetreTrack({ times: [0, 2], values: [0, 8] }, 0.5), 2));
check('sample: negative offsets interpolate (bob down)',
  close(sampleMetreTrack({ times: [0, 1], values: [0.05, -0.03] }, 0.5), 0.01));
check('sample: single-key track -> that value everywhere',
  sampleMetreTrack({ times: [0.5], values: [7] }, 99) === 7);

// --- buildMetrePositionTracks: single Y bob ---
{
  const out = buildMetrePositionTracks(
    [{ bone: 'Hips', axis: 'y', times: [0, 0.5, 1], values: [0, 0.05, 0] }],
    new Map([['Hips', [0, 1.0, 0]]]));
  check('build: one bone -> one position track', out.length === 1 && out[0].bone === 'Hips');
  check('build: times kept', arrClose(out[0].times, [0, 0.5, 1]));
  check('build: absolute = base + offset (bob peak 1.05)',
    arrClose(out[0].values, [0, 1.0, 0, 0, 1.05, 0, 0, 1.0, 0]));
}
// --- two axes, union of times ---
{
  const out = buildMetrePositionTracks([
    { bone: 'Hips', axis: 'y', times: [0, 1], values: [0, 0.04] },
    { bone: 'Hips', axis: 'x', times: [0, 0.5, 1], values: [0, 0.02, 0] },
  ], new Map([['Hips', [0.1, 1.0, -0.2]]]));
  check('build: two axes -> still one track per bone', out.length === 1);
  check('build: times = sorted union [0, 0.5, 1]', arrClose(out[0].times, [0, 0.5, 1]));
  // t=0.5: y interp 0->0.04 = 0.02; x = 0.02 -> [0.12, 1.02, -0.2]
  check('build: per-axis interpolation at union time',
    arrClose(out[0].values, [0.1, 1.0, -0.2, 0.12, 1.02, -0.2, 0.1, 1.04, -0.2]));
}
// --- guards / edge cases ---
check('build: empty input -> []', buildMetrePositionTracks([], new Map()).length === 0);
check('build: null input -> []', buildMetrePositionTracks(null, new Map()).length === 0);
check('build: unknown bone (no base) skipped',
  buildMetrePositionTracks(
    [{ bone: 'Nope', axis: 'y', times: [0], values: [1] }],
    new Map([['Hips', [0, 1, 0]]])).length === 0);
check('build: bad axis skipped',
  buildMetrePositionTracks(
    [{ bone: 'Hips', axis: 'w', times: [0], values: [1] }],
    new Map([['Hips', [0, 1, 0]]])).length === 0);
check('build: empty times skipped',
  buildMetrePositionTracks(
    [{ bone: 'Hips', axis: 'y', times: [], values: [] }],
    new Map([['Hips', [0, 1, 0]]])).length === 0);
{
  const out = buildMetrePositionTracks([
    { bone: 'Hips', axis: 'y', times: [0, 0, 0.5, 0.5, 1], values: [0, 0, 0.05, 0.05, 0] },
  ], new Map([['Hips', [0, 1, 0]]]));
  check('build: duplicate times deduped', arrClose(out[0].times, [0, 0.5, 1]));
}
{
  // Two bones stay separate tracks.
  const out = buildMetrePositionTracks([
    { bone: 'Hips', axis: 'y', times: [0, 1], values: [0, 0.02] },
    { bone: 'Spine', axis: 'y', times: [0, 1], values: [0, -0.01] },
  ], new Map([['Hips', [0, 1, 0]], ['Spine', [0, 1.2, 0]]]));
  check('build: two bones -> two tracks', out.length === 2);
  const spine = out.find((o) => o.bone === 'Spine');
  check('build: spine bob absolute (1.19 at t=1)',
    spine && arrClose(spine.values, [0, 1.2, 0, 0, 1.19, 0]));
}

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), pass, fail, failures }, null, 2));
if (fail) process.exit(1);
