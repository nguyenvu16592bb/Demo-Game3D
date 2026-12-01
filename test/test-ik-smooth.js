// test-ik-smooth.js — Node tests for js/ik-smooth.js (One Euro filter +
// Savitzky-Golay + ease in/out + jitter measurement on IK target series).
// Fixtures are SYNTHETIC vec3 series (sine + alternating noise) — no user
// GLB is read. Real-file numbers live in
// ~/workspace/ik-expansion-test/smooth-skin/measurements.json.
// Run: node test/test-ik-smooth.js
import {
  createOneEuroFilter,
  createOneEuroVec3,
  oneEuroFilterSeries,
  savitzkyGolayCoeffs,
  savitzkyGolaySmoothSeries,
  smoothstep,
  easeWeights,
  applyEaseBlend,
  measureJitterMm,
  jitterReduction,
  smoothIkTargets,
} from '../js/ik-smooth.js';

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
// Sine target (metres) + alternating +/- noise (metres) at fps.
function noisySine(amp, period, fps, duration, noiseAmp) {
  const n = Math.round(duration * fps) + 1;
  const times = [];
  const samples = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    times.push(t);
    const s = amp * Math.sin((2 * Math.PI * t) / period) + (i % 2 ? noiseAmp : -noiseAmp);
    samples[i * 3] = s; samples[i * 3 + 1] = 0; samples[i * 3 + 2] = 0;
  }
  return { times, samples };
}

// ---------- 1. smoothstep ----------
check('smoothstep: 0 -> 0, 1 -> 1, 0.5 -> 0.5', approx(smoothstep(0), 0) && approx(smoothstep(1), 1) && approx(smoothstep(0.5), 0.5));
check('smoothstep: clamps outside [0,1]', approx(smoothstep(-2), 0) && approx(smoothstep(5), 1));
check('smoothstep: 1/3 -> 7/27 (~0.259), 2/3 -> 20/27 (~0.741)',
  approx(smoothstep(1 / 3), 7 / 27, 1e-9) && approx(smoothstep(2 / 3), 20 / 27, 1e-9));

// ---------- 2. Savitzky-Golay coefficients ----------
const sg5 = savitzkyGolayCoeffs(5, 2);
check('SG coeffs: window 5 poly 2 = [-3,12,17,12,-3]/35',
  approxArr(sg5.coeffs, [-3 / 35, 12 / 35, 17 / 35, 12 / 35, -3 / 35], 1e-12));
check('SG coeffs: window 5 coefficients sum to 1', approx(sg5.coeffs.reduce((s, v) => s + v, 0), 1, 1e-12));
const sg7 = savitzkyGolayCoeffs(7, 2);
check('SG coeffs: window 7 poly 2 = [-2,3,6,7,6,3,-2]/21',
  approxArr(sg7.coeffs, [-2 / 21, 3 / 21, 6 / 21, 7 / 21, 6 / 21, 3 / 21, -2 / 21], 1e-12));
check('SG coeffs: window 7 coefficients sum to 1', approx(sg7.coeffs.reduce((s, v) => s + v, 0), 1, 1e-12));
check('SG coeffs: poly 3 gives the SAME smoothing coefficients as poly 2 (symmetric window)',
  approxArr(savitzkyGolayCoeffs(5, 3).coeffs, sg5.coeffs, 1e-12)
  && approxArr(savitzkyGolayCoeffs(7, 3).coeffs, sg7.coeffs, 1e-12));
check('SG coeffs: window 3 throws', (() => { try { savitzkyGolayCoeffs(3); return false; } catch (e) { return e instanceof RangeError; } })());
check('SG coeffs: poly 4 throws', (() => { try { savitzkyGolayCoeffs(5, 4); return false; } catch (e) { return e instanceof RangeError; } })());

// ---------- 3. measureJitterMm ----------
const rampTimes = [0, 1, 2, 3, 4].map((i) => i / 24);
const ramp = new Float32Array([0, 0, 0, 0.01, 0, 0, 0.02, 0, 0, 0.03, 0, 0, 0.04, 0, 0]);
const jRamp = measureJitterMm(ramp);
check('jitter: linear ramp = 0 mm (midpoint interpolation exact)', jRamp.jitterMm < 1e-3, `jitter=${jRamp.jitterMm}`);
check('jitter: constant series = 0 mm', measureJitterMm(new Float32Array(12)).jitterMm === 0);
check('jitter: < 3 samples -> 0, count 0', (() => { const j = measureJitterMm(new Float32Array([0, 0, 0, 1, 0, 0])); return j.jitterMm === 0 && j.count === 0; })());
const noisy = noisySine(0.05, 2, 24, 2, 0.002); // +/-2 mm alternating noise
const jNoisy = measureJitterMm(noisy.samples);
check('jitter: +/-2 mm alternating noise measures ~2 mm (not 0)', jNoisy.jitterMm > 1.5 && jNoisy.jitterMm < 3, `jitter=${jNoisy.jitterMm.toFixed(3)} mm`);
check('jitter: maxMm ~ 2x jitter on alternating noise', jNoisy.maxMm > jNoisy.jitterMm, `max=${jNoisy.maxMm.toFixed(3)}`);
check('jitter: count = (n-2)*3', jNoisy.count === (noisy.times.length - 2) * 3, `count=${jNoisy.count}`);

// ---------- 4. One Euro filter ----------
{
  const f = createOneEuroFilter({ freq: 24, minCutoff: 1, beta: 0, dCutoff: 1 });
  check('oneeuro: first sample passes through unchanged', f.filter(5, 0) === 5);
  check('oneeuro: constant input stays constant', f.filter(5, 1 / 24) === 5 && f.filter(5, 2 / 24) === 5);
}
check('oneeuro: freq <= 0 throws', (() => { try { createOneEuroFilter({ freq: 0 }); return false; } catch (e) { return e instanceof RangeError; } })());
check('oneeuro: beta < 0 throws', (() => { try { createOneEuroFilter({ beta: -1 }); return false; } catch (e) { return e instanceof RangeError; } })());
{
  const f = createOneEuroFilter({ freq: 24, minCutoff: 1, beta: 0.5, dCutoff: 1 });
  const before = Float32Array.from(noisy.samples);
  const out = oneEuroFilterSeries(noisy.samples, noisy.times, { freq: 24, minCutoff: 1, beta: 0.5, dCutoff: 1 });
  const red = jitterReduction(noisy.samples, out);
  check('oneeuro: alternating +/-2 mm noise jitter falls > 50%', red.reductionPct > 50, `${red.beforeMm.toFixed(2)} -> ${red.afterMm.toFixed(2)} mm (${red.reductionPct.toFixed(1)}%)`);
  check('oneeuro: output length unchanged', out.length === noisy.samples.length);
  check('oneeuro: input not mutated', approxArr([...noisy.samples], [...before], 0));
  check('oneeuro: factor > 1 on noisy series', red.factor > 1, `factor=${red.factor.toFixed(2)}`);
  void f;
}
{
  // Slow sine WITHOUT noise: One Euro must track it when the cutoff is
  // well above the signal frequency — lag of a 1st-order low-pass at
  // minCutoff 1 Hz on a 0.5 Hz sine is ~21 mm (measured), so tracking
  // needs minCutoff 5 Hz here (lag ~5.7 deg -> ~5 mm). The lag is real
  // filter behaviour, not a bug: low cutoff = smooth but laggy.
  const clean = noisySine(0.05, 2, 24, 2, 0);
  const out = oneEuroFilterSeries(clean.samples, clean.times, { freq: 24, minCutoff: 5, beta: 0.1, dCutoff: 1 });
  let worst = 0;
  for (let i = 0; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] - clean.samples[i]));
  check('oneeuro: slow clean sine tracked within 6 mm at minCutoff 5 Hz', worst * 1000 < 6, `worst=${(worst * 1000).toFixed(3)} mm`);
}
{
  const v = createOneEuroVec3({ freq: 24, minCutoff: 1, beta: 0, dCutoff: 1 });
  check('oneeuro-vec3: first sample passes through', approxArr(v.filter([1, 2, 3], 0), [1, 2, 3], 0));
  v.reset();
  check('oneeuro-vec3: after reset, first sample passes through again', approxArr(v.filter([9, 9, 9], 5), [9, 9, 9], 0));
}

// ---------- 5. Savitzky-Golay series ----------
{
  const before = Float32Array.from(noisy.samples);
  const sm = savitzkyGolaySmoothSeries(noisy.samples, { window: 5, poly: 2 });
  const red = jitterReduction(noisy.samples, sm);
  check('SG5: alternating noise jitter falls > 50%', red.reductionPct > 50, `${red.beforeMm.toFixed(2)} -> ${red.afterMm.toFixed(2)} mm (${red.reductionPct.toFixed(1)}%)`);
  check('SG5: input not mutated', approxArr([...noisy.samples], [...before], 0));
  check('SG5: output length unchanged', sm.length === noisy.samples.length);
  // Edge samples (first/last 2) are left unchanged — shrunk window = identity.
  check('SG5: edge samples unchanged', approx(sm[0], noisy.samples[0], 1e-9) && approx(sm[sm.length - 1], noisy.samples[noisy.samples.length - 1], 1e-9));
  const sm7 = savitzkyGolaySmoothSeries(noisy.samples, { window: 7, poly: 3 });
  const red7 = jitterReduction(noisy.samples, sm7);
  check('SG7 poly3: jitter falls (window 7 smooths at least as much as window 5)', red7.afterMm <= red.afterMm + 1e-9, `SG5 after=${red.afterMm.toFixed(3)} SG7 after=${red7.afterMm.toFixed(3)}`);
  check('SG7: poly 3 == poly 2 output (same coefficients)', approxArr([...sm7], [...savitzkyGolaySmoothSeries(noisy.samples, { window: 7, poly: 2 })], 1e-9));
}
{
  // SG preserves a linear ramp exactly (polynomial degree <= 2).
  const sm = savitzkyGolaySmoothSeries(ramp, { window: 5 });
  let worst = 0;
  for (let i = 0; i < ramp.length; i++) worst = Math.max(worst, Math.abs(sm[i] - ramp[i]));
  check('SG5: linear ramp preserved (< 1e-6 m)', worst < 1e-6, `worst=${worst.toExponential(2)}`);
  // Too short for the window: returned unchanged.
  const tiny = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]);
  check('SG5: series shorter than window returned unchanged', approxArr([...savitzkyGolaySmoothSeries(tiny, { window: 5 })], [...tiny], 0));
}

// ---------- 6. easeWeights + applyEaseBlend ----------
{
  const w = easeWeights(10, 3);
  check('ease: w[0]=0 (IK starts at raw)', approx(w[0], 0, 1e-12));
  check('ease: w[1]=smoothstep(1/3), w[2]=smoothstep(2/3)', approx(w[1], 7 / 27, 1e-9) && approx(w[2], 20 / 27, 1e-9));
  check('ease: middle samples fully filtered (w=1)', w[3] === 1 && w[6] === 1);
  check('ease: w[9]=0 (IK ends at raw)', approx(w[9], 0, 1e-12));
  check('ease: easeFrames=0 -> all weights 1', [...easeWeights(5, 0)].every((v) => v === 1));
  const raw = new Float32Array([0, 0, 0, 10, 0, 0, 20, 0, 0]);
  const filt = new Float32Array([5, 0, 0, 15, 0, 0, 25, 0, 0]);
  const blended = applyEaseBlend(raw, filt, [0, 0.5, 1]);
  check('ease-blend: w=0 -> raw, w=0.5 -> midpoint, w=1 -> filtered',
    approx(blended[0], 0) && approx(blended[3], 12.5) && approx(blended[6], 25));
  check('ease-blend: mismatched lengths throw', (() => { try { applyEaseBlend(raw, filt.slice(0, 3), [0, 0.5, 1]); return false; } catch (e) { return e instanceof TypeError; } })());
}

// ---------- 7. jitterReduction ----------
{
  const red = jitterReduction(noisy.samples, noisy.samples);
  check('jitterReduction: identical series -> 0% reduction, factor 1', approx(red.reductionPct, 0) && approx(red.factor, 1));
  const zero = jitterReduction(new Float32Array(12), new Float32Array(12));
  check('jitterReduction: zero jitter both sides -> 0%, factor 1', zero.beforeMm === 0 && zero.afterMm === 0 && zero.reductionPct === 0 && zero.factor === 1);
}

// ---------- 8. smoothIkTargets pipeline ----------
{
  const before = Float32Array.from(noisy.samples);
  const res = smoothIkTargets(noisy.samples, noisy.times, {
    oneEuro: { freq: 24, minCutoff: 1, beta: 0.5, dCutoff: 1 },
    sg: { window: 5, poly: 2 },
    easeFrames: 3,
  });
  check('pipeline: jitter falls > 50% end to end', res.reductionPct > 50, `${res.jitterBefore.jitterMm.toFixed(2)} -> ${res.jitterAfter.jitterMm.toFixed(2)} mm (${res.reductionPct.toFixed(1)}%)`);
  check('pipeline: jitterBefore matches direct measure', approx(res.jitterBefore.jitterMm, jNoisy.jitterMm, 1e-9));
  check('pipeline: output length unchanged', res.samples.length === noisy.samples.length);
  check('pipeline: input not mutated', approxArr([...noisy.samples], [...before], 0));
  check('pipeline: first + last samples equal raw (ease weight 0 at ends)',
    approx(res.samples[0], noisy.samples[0], 1e-9) && approx(res.samples[res.samples.length - 3], noisy.samples[noisy.samples.length - 3], 1e-9));
  check('pipeline: flags report both stages applied + easeFrames', res.oneEuroApplied === true && res.sgApplied === true && res.easeFrames === 3);
  const skip = smoothIkTargets(noisy.samples, noisy.times, { skipOneEuro: true, skipSG: true, easeFrames: 0 });
  check('pipeline: skipping both stages returns input values (jitter unchanged)',
    approx(skip.jitterAfter.jitterMm, skip.jitterBefore.jitterMm, 1e-9) && approxArr([...skip.samples], [...noisy.samples], 1e-9));
  check('pipeline: empty series returns empty + zero jitter', (() => { const r = smoothIkTargets(new Float32Array(0), []); return r.samples.length === 0 && r.jitterBefore.jitterMm === 0; })());
  check('pipeline: non-increasing times throw', (() => { try { smoothIkTargets(noisy.samples, [0, 0, ...noisy.times.slice(2)]); return false; } catch (e) { return e instanceof RangeError; } })());
}

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failed.join('\n')); process.exit(1); }
