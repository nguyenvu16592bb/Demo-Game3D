// test-clip-smooth.js — Node tests for js/clip-smooth.js (quat track
// smoothing / spike repair / resampling / clamping / secondary motion /
// anticipation). Fixtures are SYNTHETIC (sine tracks + planted spikes) —
// no user GLB is read. Run: node test/test-clip-smooth.js
import {
  quatAngleDeg,
  ensureQuatSignContinuity,
  measureTrackJitter,
  repairSpikes,
  smoothQuatTrack,
  resampleQuatTrack,
  resampleVec3Track,
  clampJointFlexion,
  addSecondaryMotionToQuatTrack,
  addAnticipation,
  measureSeam,
} from '../js/clip-smooth.js';
import { eulerToQuatXYZ, quatToEulerXYZ } from '../js/clip-tracks.js';

let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const approxArr = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => approx(v, b[i], eps));

// ---------- helpers ----------
// Single-axis (X) sine track: angle(t) = amp * sin(2*PI*t / period).
function sineTrack(amp, period, fps, duration, noiseFn = null) {
  const n = Math.round(duration * fps) + 1;
  const times = [];
  const quats = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    let a = amp * Math.sin((2 * Math.PI * t) / period);
    if (noiseFn) a += noiseFn(i);
    times.push(t);
    const q = eulerToQuatXYZ([a, 0, 0]);
    quats.set(q, i * 4);
  }
  return { times, quats };
}
const quatAt = (quats, i) => [quats[i * 4], quats[i * 4 + 1], quats[i * 4 + 2], quats[i * 4 + 3]];
const xAngle = (q) => quatToEulerXYZ(q)[0];
const maxStepOf = (times, quats) => measureTrackJitter(times, quats).maxStepDeg;
const unitOk = (quats) => {
  for (let i = 0; i < quats.length / 4; i++) {
    const q = quatAt(quats, i);
    if (Math.abs(Math.hypot(...q) - 1) > 1e-5) return false;
  }
  return true;
};

// ---------- 1. quatAngleDeg ----------
check('angle: identity vs identity = 0', approx(quatAngleDeg([0, 0, 0, 1], [0, 0, 0, 1]), 0, 1e-9));
check('angle: identity vs 90deg X = 90', approx(quatAngleDeg([0, 0, 0, 1], eulerToQuatXYZ([90, 0, 0])), 90, 1e-6));
check('angle: q vs -q = 0 (double cover)', approx(quatAngleDeg([0, 0, 0, 1], [0, 0, 0, -1]), 0, 1e-9));

// ---------- 2. ensureQuatSignContinuity ----------
const base = sineTrack(20, 2, 24, 2);
const flipped = new Float32Array(base.quats);
for (let i = 0; i < flipped.length / 4; i += 2) {
  for (let k = 0; k < 4; k++) flipped[i * 4 + k] = -flipped[i * 4 + k];
}
const flippedBefore = Float32Array.from(flipped);
const cont = ensureQuatSignContinuity(flipped);
let allDotsOk = true;
for (let i = 1; i < cont.length / 4; i++) {
  const a = quatAt(cont, i - 1), b = quatAt(cont, i);
  if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < -1e-9) allDotsOk = false;
}
check('sign: consecutive dots >= 0 after fix', allDotsOk);
check('sign: returns Float32Array', cont instanceof Float32Array);
check('sign: input not mutated', approxArr([...flipped], [...flippedBefore], 0));

// ---------- 3. measureTrackJitter on a smooth track ----------
// 10 deg sine, 2 s period, 24 fps: max step ~1.31 deg, mean ~0.83 deg —
// inside the diagnosed envelope (mean step < 2.2 deg on every real clip).
const sine10 = sineTrack(10, 2, 24, 2);
const jSmooth = measureTrackJitter(sine10.times, sine10.quats);
check('jitter: smooth track has 0 spikes', jSmooth.count === 0, `count=${jSmooth.count}`);
check('jitter: smooth track mean step < 2.2 (diagnosed bound)', jSmooth.meanStepDeg < 2.2, `mean=${jSmooth.meanStepDeg.toFixed(3)}`);
check('jitter: smooth track max step < 3', jSmooth.maxStepDeg < 3, `max=${jSmooth.maxStepDeg.toFixed(3)}`);
check('jitter: full-cycle sine seam ~ 0', jSmooth.seamDeg < 1e-6, `seam=${jSmooth.seamDeg}`);

// ---------- 4. measureTrackJitter finds a planted spike ----------
// Plant a +30 deg outlier at sample 24 (t = 1.0, true angle 0): the steps
// in AND out are both ~30 deg, so the planted spike yields 2 spike steps.
const spike = { times: sine10.times, quats: Float32Array.from(sine10.quats) };
spike.quats.set(eulerToQuatXYZ([30, 0, 0]), 24 * 4);
const jSpike = measureTrackJitter(spike.times, spike.quats);
check('jitter: planted spike found (2 steps: in + out)', jSpike.count === 2, `count=${jSpike.count}`);
check('jitter: planted spike max step ~30', jSpike.maxStepDeg > 25 && jSpike.maxStepDeg < 35, `max=${jSpike.maxStepDeg.toFixed(2)}`);
check('jitter: spike indices include planted sample 24', jSpike.spikes.some((s) => s.index === 24), JSON.stringify(jSpike.spikes.map((s) => s.index)));
check('jitter: median step stays small', jSpike.medianStepDeg < 2, `median=${jSpike.medianStepDeg.toFixed(3)}`);

// ---------- 5. repairSpikes ----------
const spikeBefore = Float32Array.from(spike.quats);
const rep = repairSpikes(spike.times, spike.quats);
check('repair: max step after repair < 2 deg', maxStepOf(spike.times, rep.quats) < 2, `max=${maxStepOf(spike.times, rep.quats).toFixed(3)}`);
check('repair: repaired list covers samples 24, 25', rep.repaired.length === 2 && rep.repaired[0].index === 24 && rep.repaired[1].index === 25, JSON.stringify(rep.repaired.map((r) => r.index)));
check('repair: afterStep < beforeStep for every repaired sample', rep.repaired.every((r) => r.afterStepDeg < r.beforeStepDeg), JSON.stringify(rep.repaired.map((r) => `${r.beforeStepDeg.toFixed(1)}->${r.afterStepDeg.toFixed(1)}`)));
check('repair: input not mutated', approxArr([...spike.quats], [...spikeBefore], 0));
check('repair: output quats are unit length', unitOk(rep.quats));

// ---------- 6. repairSpikes on a consecutive run ----------
// Two adjacent bad samples (+30 at 24, -30 at 25): 3 spike steps, one run.
const run = { times: sine10.times, quats: Float32Array.from(sine10.quats) };
run.quats.set(eulerToQuatXYZ([30, 0, 0]), 24 * 4);
run.quats.set(eulerToQuatXYZ([-30, 0, 0]), 25 * 4);
const repRun = repairSpikes(run.times, run.quats);
check('repair-run: max step after repair < 2 deg', maxStepOf(run.times, repRun.quats) < 2, `max=${maxStepOf(run.times, repRun.quats).toFixed(3)}`);
check('repair-run: all 3 bad samples repaired', repRun.repaired.length === 3 && [24, 25, 26].every((ix) => repRun.repaired.some((r) => r.index === ix)), JSON.stringify(repRun.repaired.map((r) => r.index)));

// ---------- 7. smoothQuatTrack (Savitzky-Golay) ----------
// 20 deg sine + alternating +/-1.5 deg noise: SG window 5 must cut the
// noise-driven max step down.
const noisy = sineTrack(20, 2, 24, 2, (i) => (i % 2 ? 1.5 : -1.5));
const noisyBefore = Float32Array.from(noisy.quats);
const sm = smoothQuatTrack(noisy.times, noisy.quats, { window: 5, loop: false });
const maxBefore = maxStepOf(noisy.times, noisy.quats);
const maxAfter = maxStepOf(noisy.times, sm);
const meanBefore = measureTrackJitter(noisy.times, noisy.quats).meanStepDeg;
const meanAfter = measureTrackJitter(noisy.times, sm).meanStepDeg;
// Interior steps only (into samples 3..n-3): the two edge samples at each
// end are left unchanged by the shrunk SG window, so the track's overall
// max step sits at the edge and cannot fall — the interior is where the
// filter acts.
const interiorMax = (quats) => {
  let m = 0;
  for (let i = 3; i <= noisy.times.length - 3; i++) {
    m = Math.max(m, quatAngleDeg(quatAt(quats, i - 1), quatAt(quats, i)));
  }
  return m;
};
const intBefore = interiorMax(noisy.quats);
const intAfter = interiorMax(sm);
check('SG: interior max step reduced', intAfter < intBefore, `${intBefore.toFixed(2)} -> ${intAfter.toFixed(2)}`);
check('SG: interior max step < 4 deg', intAfter < 4, `interior max=${intAfter.toFixed(2)}`);
check('SG: overall max step does not grow', maxAfter <= maxBefore + 1e-9, `${maxBefore.toFixed(2)} -> ${maxAfter.toFixed(2)}`);
check('SG: mean step reduced', meanAfter < meanBefore, `${meanBefore.toFixed(2)} -> ${meanAfter.toFixed(2)}`);
check('SG: output length unchanged', sm.length === noisy.quats.length);
check('SG: output quats are unit length', unitOk(sm));
check('SG: input not mutated', approxArr([...noisy.quats], [...noisyBefore], 0));
check('SG: non-loop edge samples unchanged (shrunk window = identity)', approx(quatAngleDeg(quatAt(sm, 0), quatAt(noisy.quats, 0)), 0, 1e-4) && approx(quatAngleDeg(quatAt(sm, noisy.times.length - 1), quatAt(noisy.quats, noisy.times.length - 1)), 0, 1e-4));

// ---------- 8. resampleQuatTrack (Catmull-Rom in log space) ----------
// Controls: 30 deg sine over 1 s at 0 / 0.25 / 0.5 / 0.75 / 1.0 s.
const ctrlTimes = [0, 0.25, 0.5, 0.75, 1.0];
const ctrlQuats = new Float32Array(5 * 4);
ctrlTimes.forEach((t, i) => ctrlQuats.set(eulerToQuatXYZ([30 * Math.sin(2 * Math.PI * t), 0, 0]), i * 4));
const outTimes = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0];
const res = resampleQuatTrack(ctrlTimes, ctrlQuats, outTimes);
let maxCtrlDev = 0;
for (let i = 0; i < ctrlTimes.length; i++) {
  const k = outTimes.indexOf(ctrlTimes[i]);
  maxCtrlDev = Math.max(maxCtrlDev, quatAngleDeg(quatAt(res, k), quatAt(ctrlQuats, i)));
}
check('CR: passes through control quats (< 1e-6 deg)', maxCtrlDev < 1e-6, `max dev=${maxCtrlDev.toExponential(2)} deg`);
const midAngle = xAngle(quatAt(res, 1)); // t = 0.125, true sine = 21.21 deg
// CR interpolates between the controls (0 -> 30 deg), it does not
// reproduce the sine exactly: 15 deg at the midpoint is the correct CR
// value; it must lie between the controls and within 7 deg of the sine.
check('CR: midpoint between controls, near true sine', midAngle > 10 && midAngle < 25 && Math.abs(midAngle - 21.21) < 7, `mid=${midAngle.toFixed(2)} (true 21.21)`);
check('CR: output length matches outTimes', res.length === outTimes.length * 4);
check('CR: output quats are unit length', unitOk(res));
const resClamp = resampleQuatTrack(ctrlTimes, ctrlQuats, [-0.1, 1.5]);
check('CR: out-of-range times clamp to ends', approx(quatAngleDeg(quatAt(resClamp, 0), quatAt(ctrlQuats, 0)), 0, 1e-4) && approx(quatAngleDeg(quatAt(resClamp, 1), quatAt(ctrlQuats, 4)), 0, 1e-4));

// ---------- 9. resampleVec3Track ----------
const vTimes = [0, 1, 2];
const vVals = new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 0]);
const vRes = resampleVec3Track(vTimes, vVals, [0, 0.5, 1, 1.5, 2]);
// Out layout is 5 samples x 3: sample 2 (t = 1) sits at offset 6.
check('CR-vec3: passes through control values exactly', approx(vRes[6], 10, 1e-9) && approx(vRes[12], 0, 1e-9), `[${[...vRes].map((v) => v.toFixed(2)).join(', ')}]`);
check('CR-vec3: midpoint between neighbours', vRes[0 + 1] >= 0 && vRes[1 * 3] > 4 && vRes[1 * 3] < 7, `mid x=${vRes[3].toFixed(2)}`);

// ---------- 10. loop smoothing keeps the seam ----------
// Loop track (first == last pose) with alternating +/-0.8 deg noise.
const loopTrack = sineTrack(20, 1, 24, 1, (i) => (i === 0 || i === 24 ? 0 : (i % 2 ? 0.8 : -0.8)));
const loopSm = smoothQuatTrack(loopTrack.times, loopTrack.quats, { window: 5, loop: true });
check('loop: seam < 0.01 deg after loop smoothing', measureSeam(loopSm) < 0.01, `seam=${measureSeam(loopSm).toExponential(2)}`);
check('loop: first and last samples exactly equal', approxArr([...quatAt(loopSm, 0)], [...quatAt(loopSm, loopTrack.times.length - 1)], 0));

// ---------- 11. addSecondaryMotionToQuatTrack ----------
// Ramp 0 -> 40 deg over 0.5 s, then hold 40 deg for 1 s (30 fps): the
// spring must stay within maxOffsetDeg and settle in the hold tail.
const secTimes = [];
const secQuats = new Float32Array(45 * 4);
for (let i = 0; i < 45; i++) {
  secTimes.push(i / 30);
  const a = i < 15 ? (40 * i) / 14 : 40;
  secQuats.set(eulerToQuatXYZ([a, 0, 0]), i * 4);
}
const secBefore = Float32Array.from(secQuats);
const sec = addSecondaryMotionToQuatTrack(secTimes, secQuats, { lagFrames: 2, stiffness: 80, damping: 10, maxOffsetDeg: 8, fps: 30 });
let worstOffset = 0;
for (let i = 0; i < 45; i++) worstOffset = Math.max(worstOffset, quatAngleDeg(quatAt(sec.quats, i), quatAt(secQuats, i)));
// 1e-3 deg tolerance: the angle is measured between float32-stored quats,
// whose rounding noise floor is ~1e-6 deg.
check('secondary: per-sample offset <= maxOffsetDeg (8)', worstOffset <= 8 + 1e-3, `worst=${worstOffset.toFixed(3)}`);
check('secondary: reported maxOffsetDeg <= 8 and > 0 (motion happened)', sec.maxOffsetDeg <= 8 && sec.maxOffsetDeg > 0.5, `maxOffsetDeg=${sec.maxOffsetDeg.toFixed(3)}`);
check('secondary: settled in the hold tail', sec.settled === true);
check('secondary: input not mutated', approxArr([...secQuats], [...secBefore], 0));
check('secondary: output quats are unit length', unitOk(sec.quats));

// ---------- 12. clampJointFlexion ----------
const clampAngles = [0, 10, 20, 30, 40, 50, 60];
const clampTimes = clampAngles.map((_, i) => i / 24);
const clampQuats = new Float32Array(clampAngles.length * 4);
clampAngles.forEach((a, i) => clampQuats.set(eulerToQuatXYZ([a, 0, 0]), i * 4));
const cl = clampJointFlexion(clampTimes, clampQuats, [0, 0, 0, 1], 30);
let clampMax = 0;
for (let i = 0; i < clampAngles.length; i++) clampMax = Math.max(clampMax, Math.abs(xAngle(quatAt(cl.quats, i))));
check('clamp: max flexion after clamp <= 30 deg', clampMax <= 30 + 1e-6, `max=${clampMax.toFixed(4)}`);
check('clamp: sample inside the limit unchanged', approx(quatAngleDeg(quatAt(cl.quats, 2), quatAt(clampQuats, 2)), 0, 1e-4));
check('clamp: 3 samples clamped, before ~40/50/60, after ~30', cl.clamped.length === 3 && approx(cl.clamped[0].beforeDeg, 40, 0.01) && approx(cl.clamped[0].afterDeg, 30, 0.01), JSON.stringify(cl.clamped.map((c) => `${c.beforeDeg.toFixed(1)}->${c.afterDeg.toFixed(1)}`)));

// ---------- 13. addAnticipation ----------
// Flat 0 deg, then a +50 deg jump at sample 11, then hold 50 deg.
const antTimes = [];
const antQuats = new Float32Array(22 * 4);
for (let i = 0; i < 22; i++) {
  antTimes.push(i / 24);
  antQuats.set(eulerToQuatXYZ([i < 11 ? 0 : 50, 0, 0]), i * 4);
}
const ant = addAnticipation(antTimes, antQuats, { windupDeg: 10, windupFrames: 3, fps: 24 });
check('anticipation: peak index is the jump frame (11)', ant.peakIndex === 11, `peakIndex=${ant.peakIndex}`);
check('anticipation: peak time matches times[11]', approx(ant.peakTime, antTimes[11], 1e-9));
check('anticipation: first sample unchanged', approx(quatAngleDeg(quatAt(ant.quats, 0), quatAt(antQuats, 0)), 0, 1e-4));
check('anticipation: last sample unchanged', approx(quatAngleDeg(quatAt(ant.quats, 21), quatAt(antQuats, 21)), 0, 1e-4));
check('anticipation: wind-up before peak is opposite (-10 deg at sample 10)', approx(xAngle(quatAt(ant.quats, 10)), -10, 0.5), `x=${xAngle(quatAt(ant.quats, 10)).toFixed(2)}`);
check('anticipation: overshoot after peak (+3.33 deg at sample 12)', approx(xAngle(quatAt(ant.quats, 12)), 53.33, 0.5), `x=${xAngle(quatAt(ant.quats, 12)).toFixed(2)}`);
check('anticipation: peak sample itself unchanged', approx(quatAngleDeg(quatAt(ant.quats, 11), quatAt(antQuats, 11)), 0, 1e-4));

// ---------- 14. measureSeam ----------
check('seam: identical ends = 0', approx(measureSeam(sine10.quats), 0, 1e-6));
const seamTrack = new Float32Array(8);
seamTrack.set([0, 0, 0, 1], 0);
seamTrack.set(eulerToQuatXYZ([90, 0, 0]), 4);
check('seam: identity to 90 deg X = 90', approx(measureSeam(seamTrack), 90, 1e-6));

// ---------- 15. >180 deg rotations (boss1 regression, 2026-12-01) ----------
// A joint that passes 180 deg (boss1 Crouch/Sit UpperLeg: 131 -> 178 ->
// 131 deg about X, quats with w < 0 in the middle). The old _quatLog
// folded theta first and then used sin(theta/2), which mirrored every
// w < 0 quat in log space; the CR resample then returned the mirrored
// rotation between control points while copying the true quat exactly
// AT control points — a single-frame 97-137 deg pop. Both the log fix
// and the log unwrap must hold, or these fail.
const bigTimes = [0, 0.25, 0.5, 0.75, 1.0];
const bigAngles = [170, 178, 186, 178, 170];
const bigQuats = new Float32Array(5 * 4);
bigTimes.forEach((t, i) => bigQuats.set(eulerToQuatXYZ([bigAngles[i], 0, 0]), i * 4));
const bigOutTimes = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0];
const bigRes = resampleQuatTrack(bigTimes, bigQuats, bigOutTimes);
const bigMaxStep = maxStepOf(bigOutTimes, bigRes);
check('180deg: resampled max step stays small (< 6 deg, was 97 deg)', bigMaxStep < 6, `max step=${bigMaxStep.toFixed(2)} deg`);
// t = 0.375 sits between the 178 deg and 186 deg controls: true pose
// ~182 deg about X. quatAngleDeg is double-cover aware, so 182 vs -178
// are the same rotation and the check is unambiguous.
const mid182 = quatAngleDeg(quatAt(bigRes, 3), eulerToQuatXYZ([182, 0, 0]));
check('180deg: midpoint pose ~182 deg about X (< 3 deg off)', mid182 < 3, `off by ${mid182.toFixed(2)} deg`);
check('180deg: output quats are unit length', unitOk(bigRes));
// The same track through the secondary-motion spring: the spring must
// not chase the +/-PI branch jump (would be a ~6 rad offset).
const bigSec = addSecondaryMotionToQuatTrack(bigOutTimes, bigRes, { lagFrames: 2, stiffness: 80, damping: 10, maxOffsetDeg: 8, fps: 30 });
let bigSecWorst = 0;
for (let i = 0; i < 9; i++) bigSecWorst = Math.max(bigSecWorst, quatAngleDeg(quatAt(bigSec.quats, i), quatAt(bigRes, i)));
check('180deg: secondary offset <= 8 deg on a 180-crossing track', bigSecWorst <= 8 + 1e-3, `worst=${bigSecWorst.toFixed(3)} deg`);
check('180deg: secondary output max step stays small (< 10 deg)', maxStepOf(bigOutTimes, bigSec.quats) < 10, `max step=${maxStepOf(bigOutTimes, bigSec.quats).toFixed(2)} deg`);

console.log(`\ntest-clip-smooth: ${pass} passed, ${fail} failed${fail ? ' — FAILED: ' + failed.join(', ') : ''}`);
process.exit(fail ? 1 : 0);
