// test-secondary-motion.js — Node tests for js/secondary-motion.js
// (spring secondary motion, foot-plant lock, foot-slide measurement).
// No Vietnamese strings in this file.
// Run: node test/test-secondary-motion.js — writes test/test-secondary-motion.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createSpring, stepSpring, applySecondaryMotion, measureFootSlide,
  settleCheck, DEFAULT_PART_PARAMS,
} from '../js/secondary-motion.js';
import { generateProceduralClip } from '../js/packs.js';
import { buildPoseCurve } from '../js/catmullrom.js';
import { bakePoseCurve } from '../js/clip-bake.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-secondary-motion.json');

let pass = 0, fail = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? '' });
  if (ok) pass++; else { fail++; console.log('FAIL', name, detail ?? ''); }
}

const runClip = () => generateProceduralClip({ id: 'run', name: 'run', duration: 1.2, kind: 'run', form: 'human' });
const walkClip = () => generateProceduralClip({ id: 'walk', name: 'walk', duration: 1.2, kind: 'walk', form: 'human' });

// Spline-baked walk-like clip (the real input shape: baked from a curve).
function splineWalkClip() {
  const poses = [];
  for (let i = 0; i <= 4; i++) {
    const t = i * 0.3;
    const s = Math.sin((2 * Math.PI * t) / 1.2);
    poses.push({
      time: t,
      joints: {
        legL: [28 * s, 0, 0], legR: [-28 * s, 0, 0],
        armL: [-22 * s, 0, 0], armR: [22 * s, 0, 0], spine: [4 * s, 0, 0],
      },
      hips: [0, 0.03 * Math.cos((2 * Math.PI * t) / 0.6), 0],
    });
  }
  return bakePoseCurve(buildPoseCurve(poses), { fps: 24 });
}

// --- 1) spring: overshoot, then decay -----------------------------------
{
  const s = createSpring({ stiffness: 100, damping: 5 });
  check('createSpring starts at rest', s.x === 0 && s.v === 0, `x=${s.x} v=${s.v}`);
  const xs = [];
  let maxX = 0;
  for (let i = 0; i < 240; i++) {
    const x = stepSpring(s, 1, 1 / 60, { stiffness: 100, damping: 5 });
    xs.push(x);
    maxX = Math.max(maxX, x);
  }
  check('underdamped spring overshoots its target (max > 1)',
    maxX > 1.2, `maxX=${maxX.toFixed(3)} (target 1)`);
  check('spring converges to its target (|x - 1| < 0.01 after 4 s)',
    Math.abs(xs[239] - 1) < 0.01, `final=${xs[239].toFixed(4)}`);
  // Settle on the deviation from target (the series that decays to 0).
  const times = xs.map((_, i) => i / 60);
  const dev = xs.map((x) => x - 1);
  const sc = settleCheck(dev, times, 5);
  check('spring deviation settles below 5% of peak', sc.settled === true,
    `settled=${sc.settled} settleTimeS=${sc.settleTimeS}`);
  check('spring settle time is finite and < 4 s',
    sc.settleTimeS !== null && sc.settleTimeS < 4,
    `settleTimeS=${sc.settleTimeS}`);
  // A series that never decays does not settle.
  const flat = times.map(() => 1);
  const sc2 = settleCheck(flat, times, 5);
  check('settleCheck reports unsettled for a constant series',
    sc2.settled === false && sc2.settleTimeS === null);
  // Flat zero series is settled at once.
  const sc3 = settleCheck(times.map(() => 0), times, 5);
  check('settleCheck on a zero series is settled at 0',
    sc3.settled === true && sc3.settleTimeS === 0);
}

// --- 2) defaults ----------------------------------------------------------
{
  check('default head params are k~120 c~14 lag 0.05',
    DEFAULT_PART_PARAMS.head.stiffness === 120
    && DEFAULT_PART_PARAMS.head.damping === 14
    && DEFAULT_PART_PARAMS.head.lagSec === 0.05);
  check('default hand params are softer (k~80 c~10 lag 0.08)',
    DEFAULT_PART_PARAMS.handL.stiffness === 80
    && DEFAULT_PART_PARAMS.handL.damping === 10
    && DEFAULT_PART_PARAMS.handL.lagSec === 0.08);
  check('default foot params are stiffest (k~180 c~20 lag 0.03)',
    DEFAULT_PART_PARAMS.footL.stiffness === 180
    && DEFAULT_PART_PARAMS.footL.damping === 20
    && DEFAULT_PART_PARAMS.footL.lagSec === 0.03);
}

// --- 3) foot slide: lock holds --------------------------------------------
{
  for (const [label, make] of [['procedural walk', walkClip], ['procedural run', runClip], ['spline-baked walk', splineWalkClip]]) {
    const clip = make();
    const before = measureFootSlide(clip, {});
    const { report } = applySecondaryMotion(clip, {});
    check(`${label}: foot slide after <= before (left)`,
      report.footSlideAfterMm.leftMm <= report.footSlideBeforeMm.leftMm + 1e-9,
      `before=${before.leftMm.toFixed(2)} after=${report.footSlideAfterMm.leftMm.toFixed(2)} mm`);
    check(`${label}: foot slide after <= before (right)`,
      report.footSlideAfterMm.rightMm <= report.footSlideBeforeMm.rightMm + 1e-9,
      `before=${before.rightMm.toFixed(2)} after=${report.footSlideAfterMm.rightMm.toFixed(2)} mm`);
    check(`${label}: slide is actually measured (> 0 before)`,
      before.leftMm > 10, `before=${before.leftMm.toFixed(2)} mm`);
    check(`${label}: foot secondary motion survives the lock (> 1 deg)`,
      report.maxSecondaryDeg.footL > 1,
      `maxSecondaryDeg.footL=${report.maxSecondaryDeg.footL.toFixed(2)} deg`);
  }
  // No leg tracks -> no slide.
  const attack = generateProceduralClip({ id: 'attack', name: 'attack', duration: 1.6, kind: 'attack', form: 'human' });
  const s0 = measureFootSlide(attack, {});
  check('clip without leg tracks has zero foot slide',
    s0.leftMm === 0 && s0.rightMm === 0, JSON.stringify(s0));
}

// --- 4) lag / overshoot / settle on the run clip ---------------------------
{
  const { report } = applySecondaryMotion(runClip(), {});
  check('head lag > 0 ms', report.lagMs.head > 0, `lagMs.head=${report.lagMs.head.toFixed(1)}`);
  check('hand lag > 0 ms', report.lagMs.handL > 0 && report.lagMs.handR > 0,
    `handL=${report.lagMs.handL.toFixed(1)} handR=${report.lagMs.handR.toFixed(1)}`);
  check('foot lag > 0 ms', report.lagMs.footL > 0, `lagMs.footL=${report.lagMs.footL.toFixed(1)}`);
  check('head secondary motion is non-zero', report.maxSecondaryDeg.head > 0,
    `maxSecondaryDeg.head=${report.maxSecondaryDeg.head.toFixed(2)} deg`);
  check('hand secondary motion is non-zero', report.maxSecondaryDeg.handR > 0,
    `maxSecondaryDeg.handR=${report.maxSecondaryDeg.handR.toFixed(2)} deg`);
  check('overshootPct is a finite number per part',
    Object.values(report.overshootPct).every(Number.isFinite),
    JSON.stringify(report.overshootPct));
  check('settleTimeS is set and < 1 s (rest tail)',
    report.settleTimeS !== null && report.settleTimeS < 1,
    `settleTimeS=${report.settleTimeS}`);
  // The clip itself carries no rest tail: same frame count as the input.
  const clip = runClip();
  const { clip: out } = applySecondaryMotion(clip, {});
  check('output clip has no rest tail appended (same key count)',
    out.tracks.find((t) => t.bone === 'armR' && t.axis === 'x').times.length
    === clip.tracks.find((t) => t.bone === 'armR' && t.axis === 'x').times.length);
}

// --- 5) disabled parts + no mutation --------------------------------------
{
  const clip = runClip();
  const snapshot = JSON.stringify(clip);
  const allOff = { head: { enabled: false }, handL: { enabled: false }, handR: { enabled: false }, footL: { enabled: false }, footR: { enabled: false } };
  const { clip: outOff, report: repOff } = applySecondaryMotion(clip, { parts: allOff });
  check('all parts disabled: clip is unchanged',
    JSON.stringify(outOff) === snapshot);
  check('all parts disabled: report is all zeros',
    Object.values(repOff.lagMs).every((v) => v === 0)
    && Object.values(repOff.maxSecondaryDeg).every((v) => v === 0),
    JSON.stringify(repOff.lagMs));
  // Single part disabled: that part gets no track, others still move.
  const { clip: outOne } = applySecondaryMotion(clip, { parts: { handR: { enabled: false } } });
  check('handR disabled: no handR track is created',
    !outOne.tracks.some((t) => t.bone === 'handR'));
  check('handR disabled: handL still gets its track',
    outOne.tracks.some((t) => t.bone === 'handL'));
  // The input clip is never mutated.
  const clip2 = runClip();
  const snap2 = JSON.stringify(clip2);
  applySecondaryMotion(clip2, {});
  check('input clip is not mutated', JSON.stringify(clip2) === snap2);
  // Custom params are honoured: a stiffer head spring moves less.
  const soft = applySecondaryMotion(runClip(), { parts: { head: { stiffness: 40, damping: 8, lagSec: 0.05 } } }).report;
  const stiff = applySecondaryMotion(runClip(), { parts: { head: { stiffness: 300, damping: 30, lagSec: 0.05 } } }).report;
  check('stiffer head spring gives a smaller head offset than a soft one',
    stiff.maxSecondaryDeg.head < soft.maxSecondaryDeg.head,
    `soft=${soft.maxSecondaryDeg.head.toFixed(2)} stiff=${stiff.maxSecondaryDeg.head.toFixed(2)} deg`);
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, results }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
