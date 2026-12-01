// test-ik-spine.js — tests for js/ik-spine.js (IK cột sống + hông:
// nghiêng / cúi / ngồi, bù thăng bằng).
// Pure Node, no THREE, no browser. Synthetic spine + feet.
// Run: node test/test-ik-spine.js — writes test/test-ik-spine.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  distributeBend, supportPolygon, estimateCOM, balanceCheck,
  solveSpine, solveSpineTwist, solveSquat, maxBendBeforeImbalance,
  SPINE_LIMITS,
} from '../js/ik-spine.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-ik-spine.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// Cột sống thẳng: Hips 0.90 -> Head 1.60 (5 khớp, 4 đoạn 0.15-0.175 m).
const SPINE = [[0, 0.9, 0], [0, 1.05, 0], [0, 1.2, 0], [0, 1.35, 0], [0, 1.5, 0], [0, 1.6, 0]];
const FOOT_L = [0.1, 0.0, 0.02];
const FOOT_R = [-0.1, 0.0, 0.02];

// --- 1) distributeBend ---
{
  const d = distributeBend(30, 4, 15);
  check('s1: distributeBend 30 deg over 4 segments = 7.5 each',
    d.perSegmentDeg.every((v) => near(v, 7.5)) && near(d.appliedDeg, 30) && !d.clamped,
    `per=[${d.perSegmentDeg.join(', ')}] applied=${d.appliedDeg}`);
  const d2 = distributeBend(100, 4, 15);
  check('s2: distributeBend caps at sum of caps, reports unapplied',
    near(d2.appliedDeg, 60) && near(d2.unappliedDeg, 40) && d2.clamped === true,
    `applied=${d2.appliedDeg} unapplied=${d2.unappliedDeg}`);
  const d3 = distributeBend(-24, 4, 15);
  check('s3: distributeBend handles negative (lean back)',
    d3.perSegmentDeg.every((v) => near(v, -6)) && near(d3.appliedDeg, -24));
  check('s4: distributeBend 0 segments reports unapplied',
    distributeBend(10, 0).perSegmentDeg.length === 0 && near(distributeBend(10, 0).unappliedDeg, 10));
}

// --- 2) support polygon + balance ---
{
  const poly = supportPolygon(FOOT_L, FOOT_R, 0.05);
  check('s5: supportPolygon spans both feet + margin',
    near(poly.minX, -0.15) && near(poly.maxX, 0.15) && near(poly.minZ, -0.03) && near(poly.maxZ, 0.07),
    `poly=${JSON.stringify(poly)}`);
  const com = estimateCOM(SPINE);
  check('s6: estimateCOM sits above hips, near midline',
    Math.abs(com[0]) < 1e-9 && com[1] > 0.9 && com[1] < 1.6,
    `com=[${com.map((v) => v.toFixed(3)).join(', ')}]`);
  check('s7: balanceCheck balanced for upright COM',
    balanceCheck(com, FOOT_L, FOOT_R).balanced === true);
  const far = balanceCheck([0.5, 1.0, 0.5], FOOT_L, FOOT_R);
  check('s8: balanceCheck flags COM outside polygon with mm distance',
    far.balanced === false && far.outsideMm > 0,
    `outsideMm=${far.outsideMm} mm`);
}

// --- 3) solveSpine: cúi 0 / 15 / 30 / 45 ---
{
  const z0 = solveSpine(SPINE, FOOT_L, FOOT_R, 0, 0);
  check('s9: bend 0 leaves positions unchanged',
    z0.positions.every((p, i) => near(p[1], SPINE[i][1], 1e-4) && near(p[2], SPINE[i][2], 1e-4))
    && z0.hipShiftM === 0 && z0.balanceAfter.balanced === true);
  const b15 = solveSpine(SPINE, FOOT_L, FOOT_R, 15, 0);
  check('s10: bend 15 distributes evenly (5 segments -> 3 deg each)',
    b15.perSegmentBendDeg.length === 5 && b15.perSegmentBendDeg.every((v) => near(v, 3))
    && near(b15.appliedBendDeg, 15),
    `per=[${b15.perSegmentBendDeg.join(', ')}]`);
  check('s11: bend 15 moves head forward (+Z) and down',
    b15.positions[5][2] > 0.05 && b15.positions[5][1] < SPINE[5][1],
    `head=[${b15.positions[5].map((v) => v.toFixed(3)).join(', ')}]`);
  const b30 = solveSpine(SPINE, FOOT_L, FOOT_R, 30, 0);
  check('s12: bend 30 head further forward than bend 15, hips shift back',
    b30.positions[5][2] > b15.positions[5][2] && b30.hipShiftVec[2] < 0,
    `headZ30=${b30.positions[5][2].toFixed(3)} hipShift=[${b30.hipShiftVec.join(', ')}]`);
  check('s13: bend 30 stays balanced after hip compensation',
    b30.balanceAfter.balanced === true,
    `outsideMm=${b30.balanceAfter.outsideMm} hipShift=${b30.hipShiftM} m`);
  const b45 = solveSpine(SPINE, FOOT_L, FOOT_R, 45, 0);
  check('s14: bend 45 hip shift capped at maxHipShiftM',
    b45.hipShiftM <= SPINE_LIMITS.maxHipShiftM + 1e-9,
    `hipShift=${b45.hipShiftM} m cap=${SPINE_LIMITS.maxHipShiftM} m balanced=${b45.balanceAfter.balanced}`);
  check('s15: bend 45 per-segment stays within cap 15 deg',
    b45.perSegmentBendDeg.every((v) => v <= SPINE_LIMITS.maxPerSegmentDeg + 1e-9),
    `per=[${b45.perSegmentBendDeg.join(', ')}]`);
  const over = solveSpine(SPINE, FOOT_L, FOOT_R, 90, 0);
  check('s16: bend 90 clamped to maxTotalBendDeg 45, unapplied reported',
    near(over.appliedBendDeg, 45) && near(over.unappliedBendDeg, 45),
    `applied=${over.appliedBendDeg} unapplied=${over.unappliedBendDeg}`);
}

// --- 4) nghiêng + twist ---
{
  const lean = solveSpine(SPINE, FOOT_L, FOOT_R, 0, 20);
  check('s17: lean 20 moves head sideways (-X), stays balanced',
    lean.positions[5][0] < -0.05 && lean.balanceAfter.balanced === true,
    `headX=${lean.positions[5][0].toFixed(3)} hipShift=${lean.hipShiftM}`);
  const tw = solveSpineTwist(SPINE, 24);
  check('s18: twist 24 over 5 segments = 4.8 each, positions unchanged',
    tw.perSegmentTwistDeg.every((v) => near(v, 4.8)) && near(tw.appliedTwistDeg, 24)
    && tw.positions.every((p, i) => near(p[1], SPINE[i][1], 1e-9)),
    `per=[${tw.perSegmentTwistDeg.join(', ')}]`);
  const tw2 = solveSpineTwist(SPINE, 100);
  check('s19: twist caps at maxTwistDeg 40 and per-segment cap 8',
    near(tw2.appliedTwistDeg, 40) && tw2.perSegmentTwistDeg.every((v) => v <= 8 + 1e-9)
    && near(tw2.unappliedTwistDeg, 60),
    `applied=${tw2.appliedTwistDeg} unapplied=${tw2.unappliedTwistDeg}`);
}

// --- 5) ngồi (squat) ---
{
  const sq = solveSquat(SPINE, FOOT_L, FOOT_R, 0.1, { legLengthM: 0.9 });
  check('s20: squat 0.1 m drops hips by 0.1 m',
    near(sq.positions[0][1], SPINE[0][1] - 0.1, 1e-4),
    `hipY=${sq.positions[0][1].toFixed(3)}`);
  check('s21: squat bends spine forward to compensate',
    sq.appliedBendDeg > 0 && sq.positions[5][2] > 0,
    `bend=${sq.appliedBendDeg}° headZ=${sq.positions[5][2].toFixed(3)}`);
  check('s22: squat reports positive knee-bend estimate',
    sq.kneeBendEstimateDeg > 0 && sq.kneeBendEstimateDeg < 180,
    `kneeEst=${sq.kneeBendEstimateDeg}°`);
}

// --- 6) cúi tối đa còn thăng bằng (đo được) ---
{
  const m = maxBendBeforeImbalance(SPINE, FOOT_L, FOOT_R);
  check('s23: maxBendBeforeImbalance within [0, 45]',
    m.maxBalancedBendDeg >= 0 && m.maxBalancedBendDeg <= SPINE_LIMITS.maxTotalBendDeg,
    `maxBalanced=${m.maxBalancedBendDeg}° atLimit=${m.atLimit}`);
  check('s24: at maxBalanced bend the spine is still balanced',
    solveSpine(SPINE, FOOT_L, FOOT_R, m.maxBalancedBendDeg, 0).balanceAfter.balanced === true,
    `maxBalanced=${m.maxBalancedBendDeg}°`);
  // Chân đứng rộng hơn -> cúi được sâu hơn (hoặc bằng).
  const mWide = maxBendBeforeImbalance(SPINE, [0.25, 0, 0.02], [-0.25, 0, 0.02]);
  check('s25: wider stance does not reduce max balanced bend',
    mWide.maxBalancedBendDeg >= m.maxBalancedBendDeg,
    `narrow=${m.maxBalancedBendDeg}° wide=${mWide.maxBalancedBendDeg}°`);
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failures }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
