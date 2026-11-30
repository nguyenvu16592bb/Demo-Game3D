// test-clip-bake.js — Node tests for js/clip-bake.js (pose-curve baking).
// No Vietnamese strings in this file.
// Run: node test/test-clip-bake.js — writes test/test-clip-bake.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPoseCurve } from '../js/catmullrom.js';
import { bakePoseCurve, bakeDeviation } from '../js/clip-bake.js';
import { combineAxisTracksToQuats } from '../js/clip-tracks.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-clip-bake.json');

let pass = 0, fail = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? '' });
  if (ok) pass++; else { fail++; console.log('FAIL', name, detail ?? ''); }
}

const POSES = [
  { time: 0, joints: { armR: [0, 0, 0], spine: [10, 20, 0], head: [0, 0, 0] }, hips: [0, 0, 0] },
  { time: 0.5, joints: { armR: [-45, 10, 30], spine: [5, -15, 8], head: [8, 5, 0] }, hips: [0.01, 0.02, 0] },
  { time: 1.0, joints: { armR: [20, -30, 60], spine: [-8, 25, -12], head: [-6, 0, 4] }, hips: [-0.02, 0.01, 0.03] },
  { time: 1.5, joints: { armR: [0, 0, 0], spine: [0, 0, 0], head: [0, 0, 0] }, hips: [0, 0, 0] },
  { time: 2.0, joints: { armR: [-30, 15, -20], spine: [12, 0, 5], head: [4, -8, 0] }, hips: [0, 0.03, -0.01] },
];
const curve = buildPoseCurve(POSES);

// --- 1) frame / key counts ------------------------------------------------
{
  const b = bakePoseCurve(curve, { fps: 30 });
  check('30 fps: frames = fps * duration (60)', b.frames === 60, `frames=${b.frames}`);
  check('30 fps: keys = frames + 1 (61)', b.tracks.every((t) => t.times.length === 61),
    `keys=${b.tracks[0].times.length}`);
  check('30 fps: first time 0, last time = duration',
    b.tracks[0].times[0] === 0 && Math.abs(b.tracks[0].times[60] - 2) < 1e-12);
  check('30 fps: times evenly spaced at 1/fps',
    b.tracks[0].times.every((t, i) => Math.abs(t - i / 30) < 1e-12));
}

// --- 2) bake matches the curve --------------------------------------------
{
  const b = bakePoseCurve(curve, { fps: 30 });
  const d = bakeDeviation(b, curve);
  check('bake 30 fps matches curve: maxRotDeg < 0.5 deg',
    d.maxRotDeg < 0.5, `maxRotDeg=${d.maxRotDeg.toFixed(4)} deg`);
  check('bake 30 fps matches curve: maxPosMm < 0.5 mm',
    d.maxPosMm < 0.5, `maxPosMm=${d.maxPosMm.toFixed(4)} mm`);
  // Baked keys at the control-pose times reproduce the poses.
  const armRx = b.tracks.find((t) => t.bone === 'armR' && t.axis === 'x');
  check('baked key at t=0.5 reproduces pose (armR.x = -45)',
    Math.abs(armRx.values[15] - (-45)) < 1e-6, `value=${armRx.values[15]}`);
}

// --- 3) other frame rates ---------------------------------------------------
{
  for (const fps of [24, 60]) {
    const b = bakePoseCurve(curve, { fps });
    check(`${fps} fps: frames = fps * duration (${2 * fps})`, b.frames === 2 * fps,
      `frames=${b.frames}`);
    check(`${fps} fps: keys = frames + 1`, b.tracks.every((t) => t.times.length === 2 * fps + 1));
    const d = bakeDeviation(b, curve);
    check(`${fps} fps: bake deviation small (rot < 0.5 deg)`, d.maxRotDeg < 0.5,
      `maxRotDeg=${d.maxRotDeg.toFixed(4)} deg`);
  }
  const d24 = bakeDeviation(bakePoseCurve(curve, { fps: 24 }), curve);
  const d60 = bakeDeviation(bakePoseCurve(curve, { fps: 60 }), curve);
  check('higher fps bakes closer to the curve (60 < 24)',
    d60.maxRotDeg < d24.maxRotDeg,
    `60fps=${d60.maxRotDeg.toFixed(4)} 24fps=${d24.maxRotDeg.toFixed(4)}`);
}

// --- 4) procClip format + downstream compat ---------------------------------
{
  const b = bakePoseCurve(curve, { fps: 30, id: 'test_baked', name: 'test_baked' });
  check('baked clip kind is spline-baked', b.kind === 'spline-baked');
  check('baked clip procedural is false', b.procedural === false);
  check('baked clip splineBaked is true', b.splineBaked === true);
  check('baked clip has id/name/duration/fps/frames',
    b.id === 'test_baked' && b.name === 'test_baked' && b.duration === 2
    && b.fps === 30 && b.frames === 60);
  check('rotation tracks are unit deg', b.tracks.filter((t) => t.unit === 'deg').length === 9,
    `deg tracks=${b.tracks.filter((t) => t.unit === 'deg').length} (3 bones x 3 axes)`);
  check('every bone has all 3 rotation axes',
    ['armR', 'spine', 'head'].every((bone) =>
      ['x', 'y', 'z'].every((axis) =>
        b.tracks.some((t) => t.bone === bone && t.axis === axis && t.unit === 'deg'))));
  check('hips y track (unit m) always present when poses have hips',
    b.tracks.some((t) => t.bone === 'hips' && t.axis === 'y' && t.unit === 'm'));
  check('hips x/z tracks present when amplitude > 1e-9 m',
    ['x', 'z'].every((axis) =>
      b.tracks.some((t) => t.bone === 'hips' && t.axis === axis && t.unit === 'm')));
  // combineAxisTracksToQuats (the exporter path) runs on the baked clip.
  const quats = combineAxisTracksToQuats(b.tracks);
  check('combineAxisTracksToQuats runs on baked clip',
    quats.length === 3 && quats.every((q) => q.times.length === 61 && q.quats.length === 61 * 4),
    `bones=${quats.map((q) => q.bone).join(',')}`);
  check('combined quats are unit length',
    quats.every((q) => {
      for (let i = 0; i < q.quats.length; i += 4) {
        const len = Math.hypot(q.quats[i], q.quats[i + 1], q.quats[i + 2], q.quats[i + 3]);
        if (Math.abs(len - 1) > 1e-9) return false;
      }
      return true;
    }));
  // No hips position: no 'm' tracks at all.
  const c2 = buildPoseCurve([
    { time: 0, joints: { armR: [0, 0, 0] } },
    { time: 1, joints: { armR: [30, 0, 0] } },
  ]);
  const b2 = bakePoseCurve(c2, { fps: 30 });
  check('poses without hips produce no m tracks',
    b2.tracks.every((t) => t.unit === 'deg'));
  // Flat hips x/z (all zero) produce only the y track.
  const c3 = buildPoseCurve([
    { time: 0, joints: { armR: [0, 0, 0] }, hips: [0, 0, 0] },
    { time: 1, joints: { armR: [30, 0, 0] }, hips: [0, 0.05, 0] },
  ]);
  const b3 = bakePoseCurve(c3, { fps: 30 });
  check('flat hips x/z produce no x/z tracks (only y)',
    b3.tracks.filter((t) => t.unit === 'm').length === 1
    && b3.tracks.some((t) => t.bone === 'hips' && t.axis === 'y' && t.unit === 'm'));
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, results }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
