// test-catrom.js — Node tests for js/catmullrom.js (pure Catmull-Rom +
// SQUAD pose curves). No Vietnamese strings in this file.
// Run: node test/test-catrom.js — writes test/test-catrom.js.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catmullRomPoint, slerpQuat, squadQuat, buildPoseCurve,
  samplePoseCurve, poseCurveMaxDeviation,
} from '../js/catmullrom.js';
import { eulerToQuatXYZ, quatToEulerXYZ } from '../js/clip-tracks.js';
import { bakePoseCurve, bakeDeviation } from '../js/clip-bake.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-catrom.json');

let pass = 0, fail = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? '' });
  if (ok) pass++; else { fail++; console.log('FAIL', name, detail ?? ''); }
}

// Sharp-corner overshoot: max excursion of the B->C segment outside the
// bounding box of [B, C]. Short middle leg (B=(1,0,0), C=(1.1,0,0)) makes
// the knot spacing uneven, which is where centripetal beats uniform.
function segmentOvershoot(pts, type) {
  const [p0, p1, p2, p3] = pts;
  let over = 0;
  for (let i = 0; i <= 200; i++) {
    const p = catmullRomPoint(p0, p1, p2, p3, i / 200, type);
    for (let k = 0; k < 3; k++) {
      const lo = Math.min(p1[k], p2[k]);
      const hi = Math.max(p1[k], p2[k]);
      over = Math.max(over, lo - p[k], p[k] - hi);
    }
  }
  return over;
}

const POSES = [
  { time: 0, name: 'a', joints: { armR: [0, 0, 0], spine: [10, 20, 0] }, hips: [0, 0, 0] },
  { time: 0.5, name: 'b', joints: { armR: [-45, 10, 30], spine: [5, -15, 8] }, hips: [0.01, 0.02, 0] },
  { time: 1.0, name: 'c', joints: { armR: [20, -30, 60], spine: [-8, 25, -12] }, hips: [-0.02, 0.01, 0.03] },
  { time: 1.5, name: 'd', joints: { armR: [0, 0, 0], spine: [0, 0, 0] }, hips: [0, 0, 0] },
];

// --- 1) curve passes exactly through control points -------------------
{
  const curve = buildPoseCurve(POSES);
  const dev = poseCurveMaxDeviation(curve);
  check('curve through control points: rot deviation < 1e-6 deg',
    dev.maxRotDeg < 1e-6, `maxRotDeg=${dev.maxRotDeg.toExponential(2)}`);
  check('curve through control points: pos deviation < 1e-9 m',
    dev.maxPosMm < 1e-6, `maxPosMm=${dev.maxPosMm.toExponential(2)} mm`);
  check('curve duration = last - first time', curve.duration === 1.5,
    `duration=${curve.duration}`);
  check('buildPoseCurve sorts poses by time',
    buildPoseCurve([POSES[3], POSES[0], POSES[2], POSES[1]]).poses[0].time === 0
    && buildPoseCurve([POSES[3], POSES[0]]).poses[1].time === 1.5);
  check('buildPoseCurve copies poses (caller edits do not leak)',
    (() => {
      const src = [{ time: 0, joints: { armR: [10, 0, 0] } }];
      const c = buildPoseCurve(src);
      src[0].joints.armR[0] = 99;
      return samplePoseCurve(c, 0).joints.armR[0] === 10;
    })());
}

// --- 2) centripetal vs uniform at a sharp corner -----------------------
{
  const pts = [[0, 0, 0], [1, 0, 0], [1.1, 0, 0], [1.1, 1, 0]];
  const uni = segmentOvershoot(pts, 'uniform');
  const cen = segmentOvershoot(pts, 'centripetal');
  check('uniform overshoots at sharp corner (> 0.05 m)', uni > 0.05,
    `uniform overshoot=${uni.toFixed(4)} m`);
  check('centripetal stays close at sharp corner (< 0.02 m)', cen < 0.02,
    `centripetal overshoot=${cen.toFixed(4)} m`);
  check('centripetal overshoot < uniform overshoot', cen < uni,
    `centripetal=${cen.toFixed(4)} uniform=${uni.toFixed(4)}`);
  // Endpoints exact for both types.
  for (const type of ['uniform', 'centripetal']) {
    const at0 = catmullRomPoint(...pts, 0, type);
    const at1 = catmullRomPoint(...pts, 1, type);
    check(`catmullRomPoint endpoints exact (${type})`,
      Math.abs(at0[0] - 1) < 1e-12 && Math.abs(at1[0] - 1.1) < 1e-12
      && Math.abs(at1[1] - 0) < 1e-12,
      `at0=${at0.map((v) => v.toFixed(3))} at1=${at1.map((v) => v.toFixed(3))}`);
  }
  check('catmullRomPoint rejects unknown type', (() => {
    try { catmullRomPoint(...pts, 0.5, 'bogus'); return false; }
    catch (e) { return /unknown type/.test(e.message); }
  })());
}

// --- 3) SQUAD passes through control quaternions -----------------------
{
  const q0 = eulerToQuatXYZ([0, 0, 0]);
  const q1 = eulerToQuatXYZ([30, 40, 0]);
  const q2 = eulerToQuatXYZ([-20, 10, 50]);
  const q3 = eulerToQuatXYZ([5, -5, 5]);
  const at0 = quatToEulerXYZ(squadQuat(q0, q1, q2, q3, 0));
  const at1 = quatToEulerXYZ(squadQuat(q0, q1, q2, q3, 1));
  const err = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));
  check('squadQuat t=0 is q1 exactly', err(at0, [30, 40, 0]) < 1e-6,
    `err=${err(at0, [30, 40, 0]).toExponential(2)}`);
  check('squadQuat t=1 is q2 exactly', err(at1, [-20, 10, 50]) < 1e-6,
    `err=${err(at1, [-20, 10, 50]).toExponential(2)}`);
  // Shortest arc: slerp between a quat and its negation must not spin 360.
  const qa = eulerToQuatXYZ([0, 0, 0]);
  const qbNeg = eulerToQuatXYZ([0, 0, 0]).map((v) => -v);
  const mid = quatToEulerXYZ(slerpQuat(qa, qbNeg, 0.5));
  check('slerpQuat takes shortest arc (q vs -q stays put)',
    Math.max(...mid.map(Math.abs)) < 1e-6, `mid=${mid.map((v) => v.toFixed(3))}`);
  // Degenerate SQUAD (q1 == q2) falls back to slerp, stays finite.
  const deg = squadQuat(q0, q1, q1, q3, 0.5);
  check('squadQuat degenerate segment falls back to slerp',
    deg.every(Number.isFinite) && Math.abs(quatToEulerXYZ(deg)[0] - 30) < 1e-6);
}

// --- 4) 2 poses degenerate to slerp / lerp -----------------------------
{
  const c = buildPoseCurve([
    { time: 0, joints: { armR: [0, 0, 0] }, hips: [0, 0, 0] },
    { time: 1, joints: { armR: [90, 0, 0] }, hips: [0, 0.1, 0] },
  ]);
  const mid = samplePoseCurve(c, 0.5);
  check('2 poses: rotation midpoint is slerp midpoint (45 deg)',
    Math.abs(mid.joints.armR[0] - 45) < 1e-6, `armR.x=${mid.joints.armR[0]}`);
  check('2 poses: hips midpoint is lerp midpoint',
    Math.abs(mid.hips[1] - 0.05) < 1e-12, `hips.y=${mid.hips[1]}`);
}

// --- 5) errors + degenerate curves -------------------------------------
{
  check('buildPoseCurve throws on empty poses', (() => {
    try { buildPoseCurve([]); return false; }
    catch (e) { return /at least one pose/.test(e.message); }
  })());
  check('buildPoseCurve throws on duplicate time', (() => {
    try {
      buildPoseCurve([
        { time: 0, joints: {} },
        { time: 0, joints: {} },
      ]);
      return false;
    } catch (e) { return /duplicate pose time/.test(e.message); }
  })());
  check('buildPoseCurve throws on non-finite time', (() => {
    try { buildPoseCurve([{ time: NaN, joints: {} }]); return false; }
    catch (e) { return /finite/.test(e.message); }
  })());
  // 1 pose = constant curve.
  const c1 = buildPoseCurve([{ time: 0.5, joints: { armR: [12, -7, 3] }, hips: [0.01, 0.02, 0.03] }]);
  check('1 pose: duration is 0', c1.duration === 0, `duration=${c1.duration}`);
  for (const t of [0, 0.25, 0.5]) {
    const s = samplePoseCurve(c1, t);
    check(`1 pose: constant at t=${t}`,
      Math.abs(s.joints.armR[0] - 12) < 1e-9 && Math.abs(s.hips[2] - 0.03) < 1e-12);
  }
  // Clamping outside [0, duration].
  const c = buildPoseCurve(POSES);
  const lo = samplePoseCurve(c, -5);
  const hi = samplePoseCurve(c, 99);
  check('sample clamps below 0 to first pose',
    Math.abs(lo.joints.armR[0] - 0) < 1e-9 && Math.abs(lo.hips[0]) < 1e-12);
  check('sample clamps above duration to last pose',
    Math.abs(hi.joints.armR[0] - 0) < 1e-9 && Math.abs(hi.hips[0]) < 1e-12);
}

// --- 6) SQUAD large-angle regression (179 deg flip fix) -----------------
// Repro: armR idle [0,0,-3] -> wave [0,0,120] -> attack [-70,0,0] ->
// bow [0,0,0]. Pairwise quat angles 123.0 / 131.6 / 70.0 deg. Before the
// fix the wave->attack SQUAD jumped 179.12 deg in one step (u=0.45 to
// 0.50): the final slerp's shortest-arc flip switched arcs when
// dot(inner, outer) crossed zero mid-segment (+0.032 at u=0.45,
// -0.082 at u=0.50). After the fix the segment uses segment-fixed
// endpoint signs (raw inner slerps), so the step stays close to slerp.
{
  const qIdle = eulerToQuatXYZ([0, 0, -3]);
  const qWave = eulerToQuatXYZ([0, 0, 120]);
  const qAttack = eulerToQuatXYZ([-70, 0, 0]);
  const qBow = eulerToQuatXYZ([0, 0, 0]);
  const qAngle = (a, b) => {
    const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
    return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
  };
  const maxStep = (fn, n) => {
    let prev = null;
    let mx = 0;
    for (let i = 0; i <= n; i++) {
      const q = fn(i / n);
      if (prev) mx = Math.max(mx, qAngle(prev, q));
      prev = q;
    }
    return mx;
  };
  const squadStep20 = maxStep((u) => squadQuat(qIdle, qWave, qAttack, qBow, u), 20);
  const slerpStep20 = maxStep((u) => slerpQuat(qWave, qAttack, u), 20);
  const squadStep200 = maxStep((u) => squadQuat(qIdle, qWave, qAttack, qBow, u), 200);
  check('SQUAD repro pairwise angles are 123.0 / 131.6 / 70.0 deg',
    Math.abs(qAngle(qIdle, qWave) - 123.0) < 0.1
    && Math.abs(qAngle(qWave, qAttack) - 131.6) < 0.1
    && Math.abs(qAngle(qAttack, qBow) - 70.0) < 0.1,
    `angles=${[qAngle(qIdle, qWave), qAngle(qWave, qAttack), qAngle(qAttack, qBow)].map((v) => v.toFixed(1)).join(' / ')}`);
  check('SQUAD wave->attack max step <= 10 deg over 20 samples (was 179.12)',
    squadStep20 <= 10, `maxStep=${squadStep20.toFixed(2)} deg`);
  check('SQUAD wave->attack max step <= 2 deg over 200 samples',
    squadStep200 <= 2, `maxStep=${squadStep200.toFixed(2)} deg`);
  check('SQUAD vs slerp max-step ratio <= 2 on wave->attack',
    squadStep20 / slerpStep20 <= 2,
    `squad=${squadStep20.toFixed(2)} slerp=${slerpStep20.toFixed(2)} ratio=${(squadStep20 / slerpStep20).toFixed(2)}`);
  // Double-cover invariance: negating any control quat (same rotation)
  // must not change the curve (the old tangent code logged the long way
  // around for a negated neighbour).
  const neg = (q) => q.map((v) => -v);
  let maxNegDiff = 0;
  for (const args of [
    [neg(qIdle), qWave, qAttack, qBow],
    [qIdle, qWave, qAttack, neg(qBow)],
    [neg(qIdle), neg(qWave), neg(qAttack), neg(qBow)],
  ]) {
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      maxNegDiff = Math.max(maxNegDiff,
        qAngle(squadQuat(qIdle, qWave, qAttack, qBow, u), squadQuat(...args, u)));
    }
  }
  check('SQUAD invariant to negating any control quat (< 1e-4 deg)',
    maxNegDiff < 1e-4, `maxDiff=${maxNegDiff.toExponential(2)} deg`);
  // Deterministic sweep over large-angle chains (fixed seed, so the
  // bound is reproducible): uniform random quats + random Euler poses
  // with axes up to +/-150 deg.
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function randQuat(r) {
    const u1 = r(), u2 = r(), u3 = r();
    const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
    return [a * Math.sin(2 * Math.PI * u2), a * Math.cos(2 * Math.PI * u2),
      b * Math.sin(2 * Math.PI * u3), b * Math.cos(2 * Math.PI * u3)];
  }
  function randEulerQuat(r) {
    return eulerToQuatXYZ([(r() * 300 - 150), (r() * 300 - 150), (r() * 300 - 150)]);
  }
  let worstStep = 0;
  let worstRatio = 0;
  let worstRatioAll = 0;
  for (const gen of [randQuat, randEulerQuat]) {
    const r = mulberry32(20261201);
    for (let k = 0; k < 200; k++) {
      const qs = [gen(r), gen(r), gen(r), gen(r)];
      const m = maxStep((u) => squadQuat(...qs, u), 20);
      const s = maxStep((u) => slerpQuat(qs[1], qs[2], u), 20);
      worstStep = Math.max(worstStep, m);
      if (s >= 5) worstRatio = Math.max(worstRatio, m / s);
      if (s > 1e-9) worstRatioAll = Math.max(worstRatioAll, m / s);
    }
  }
  check('random large-angle chains: max step <= 15 deg over 20 samples',
    worstStep <= 15, `worst=${worstStep.toFixed(2)} deg (200 uniform + 200 euler chains)`);
  check('random chains: SQUAD/slerp max-step ratio <= 2 where slerp step >= 5 deg',
    worstRatio <= 2, `worst ratio=${worstRatio.toFixed(2)}`);
  check('random chains: SQUAD/slerp max-step ratio <= 6 overall',
    worstRatioAll <= 6, `worst ratio=${worstRatioAll.toFixed(2)}`);
  // Bake through the wave PEAK (at=1.0): before the fix bakeDeviation
  // was 136.01 deg; the page worked around it by sampling the wave
  // mid-swing instead of the peak.
  const curve = buildPoseCurve([
    { time: 0, name: 'idle', joints: { armR: [0, 0, -3] } },
    { time: 0.6, name: 'wave', joints: { armR: [0, 0, 120] } },
    { time: 1.2, name: 'attack', joints: { armR: [-70, 0, 0] } },
    { time: 1.8, name: 'bow', joints: { armR: [0, 0, 0] } },
    { time: 2.4, name: 'idle2', joints: { armR: [0, 0, 3] } },
  ]);
  const dev = poseCurveMaxDeviation(curve);
  check('large-angle curve passes through control poses (~0)',
    dev.maxRotDeg < 1e-6, `maxRotDeg=${dev.maxRotDeg.toExponential(2)} deg`);
  const baked = bakePoseCurve(curve, { fps: 30, name: 'spline_baked', id: 'spline_baked' });
  const bd = bakeDeviation(baked, curve);
  check('bake through wave peak: bakeDeviation < 1 deg (was 136.01)',
    bd.maxRotDeg < 1, `maxRotDeg=${bd.maxRotDeg.toFixed(2)} deg frames=${baked.frames}`);
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, results }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
