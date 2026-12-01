// test-ik-two-bone.js — tests for js/ik-two-bone.js (analytic 2-bone IK
// 3D with pole target + joint angles, wrapping js/ba-real.js).
// Pure Node, no THREE, no real files: synthetic arm/leg chains with
// known lengths. Run: node test/test-ik-two-bone.js — writes
// test/test-ik-two-bone.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  solveTwoBoneIK,
  solveLimbIK,
  classifyReach,
  poleDeviationDeg,
  alignMidToPole,
  endEffectorErrorMm,
  fkSegmentCheck,
  flexionDeg,
  interiorAngleDeg,
} from '../js/ik-two-bone.js';
import { solveTwoBoneIK3D } from '../js/ba-real.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-ik-two-bone.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const v3 = (v) => `[${v.map((x) => x.toFixed(3)).join(', ')}]`;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// --- fixtures ---------------------------------------------------------------
// Arm hanging straight down (boss1-sized): upper 0.28 m, forearm 0.26 m.
const ARM = { root: [0.18, 0.68, 0.06], mid: [0.18, 0.40, 0.06], end: [0.18, 0.14, 0.06] };
const LEG = { root: [0.155, 0.42, 0.07], mid: [0.155, 0.20, 0.07], end: [0.155, 0.05, 0.07] };
const ELBOW_POLE = [0, 0, -1]; // elbow points backward (+z-facing rig)
const KNEE_POLE = [0, 0, 1]; // knee points forward
const L1A = 0.28, L2A = 0.26, REACH_A = L1A + L2A;

// Independent law-of-cosines flexion for a solved triangle.
function expectedFlexion(l1, l2, d) {
  const cosI = Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2)));
  return 180 - (Math.acos(cosI) * 180) / Math.PI;
}

// --- 1) reachable target, elbow pole ---------------------------------------
{
  const target = [0.18, 0.38, 0.41]; // forward-down, dist ~0.461 < 0.54
  const r = solveTwoBoneIK(ARM.root, ARM.mid, ARM.end, target, ELBOW_POLE);
  check('reachable: ok', r.ok === true);
  check('reachable: reach=ok', r.reach === 'ok' && r.reachable === true);
  check('reachable: end error 0 mm', r.endErrorMm < 0.01, `${r.endErrorMm.toFixed(4)} mm`);
  check('reachable: end == target', dist(r.endPos, target) < 1e-9, v3(r.endPos));
  check('reachable: segments preserved', r.segmentCheck.l1ErrorMm < 0.001 && r.segmentCheck.l2ErrorMm < 0.001,
    `l1 ${r.segmentCheck.l1ErrorMm.toFixed(5)} mm, l2 ${r.segmentCheck.l2ErrorMm.toFixed(5)} mm`);
  check('reachable: pole deviation after ~0', r.poleDeviationAfterDeg < 0.01, `${r.poleDeviationAfterDeg.toFixed(4)} deg`);
  check('reachable: flexion matches law of cosines',
    near(r.midFlexAfterDeg, expectedFlexion(L1A, L2A, r.clampedDistM), 0.01),
    `got ${r.midFlexAfterDeg.toFixed(2)}, expected ${expectedFlexion(L1A, L2A, r.clampedDistM).toFixed(2)}`);
  check('reachable: rest flexion ~0', r.midFlexBeforeDeg < 0.01, `${r.midFlexBeforeDeg.toFixed(3)} deg`);
  check('reachable: root swung', r.rootSwingDeg > 1 && r.rootSwingDeg < 90, `${r.rootSwingDeg.toFixed(2)} deg`);
}

// --- 2) pole on the opposite side of the rest bend -------------------------
{
  // Rest elbow bent clearly FORWARD (+z) of the root->target line:
  // at the elbow's height the line sits at z ~0.27, the elbow at z 0.30.
  const bent = { root: [0, 0.68, 0], mid: [0, 0.45, 0.30], end: [0, 0.20, 0.32] };
  const target = [0, 0.38, 0.35];
  const r = solveTwoBoneIK(bent.root, bent.mid, bent.end, target, [0, 0, -1]);
  check('pole-flip: end error 0 mm', r.endErrorMm < 0.01, `${r.endErrorMm.toFixed(4)} mm`);
  check('pole-flip: pole deviation after ~0', r.poleDeviationAfterDeg < 0.01, `${r.poleDeviationAfterDeg.toFixed(4)} deg`);
  check('pole-flip: mid rotated toward pole', Math.abs(r.poleRotatedDeg) > 10, `${r.poleRotatedDeg.toFixed(1)} deg`);
  check('pole-flip: segments preserved', r.segmentCheck.l1ErrorMm < 0.001 && r.segmentCheck.l2ErrorMm < 0.001);
  // The elbow must end up BEHIND the root->target line (z smaller than the line).
  const lineZ = bent.root[2] + ((r.midPos[1] - bent.root[1]) / (target[1] - bent.root[1])) * (target[2] - bent.root[2]);
  check('pole-flip: elbow behind the line (z < line)', r.midPos[2] < lineZ, `mid z ${r.midPos[2].toFixed(3)} vs line ${lineZ.toFixed(3)}`);
}

// --- 3) target out of reach -------------------------------------------------
{
  const target = [0.18, 0.38, 0.06 + 1.3 * REACH_A]; // 1.3x reach, straight forward
  const r = solveTwoBoneIK(ARM.root, ARM.mid, ARM.end, target, ELBOW_POLE);
  check('too-far: reachable=false', r.reachable === false && r.reach === 'too-far');
  check('too-far: chain straight (flex ~0)', r.midFlexAfterDeg < 0.5, `${r.midFlexAfterDeg.toFixed(3)} deg`);
  check('too-far: end at max reach', near(dist(r.endPos, ARM.root), REACH_A, 1e-5), `${dist(r.endPos, ARM.root).toFixed(6)} m`);
  check('too-far: end error == shortfall', near(r.endErrorMm, r.shortfallMm, 0.01),
    `err ${r.endErrorMm.toFixed(1)} mm vs shortfall ${r.shortfallMm.toFixed(1)} mm`);
  check('too-far: bones NOT lengthened', r.segmentCheck.l1ErrorMm < 0.001 && r.segmentCheck.l2ErrorMm < 0.001);
  check('too-far: clamped dist == L1+L2', near(r.clampedDistM, REACH_A, 1e-6));
}

// --- 4) target too close ----------------------------------------------------
{
  const target = [0.18, 0.68 - 0.01, 0.06]; // 10 mm below the root: inside |L1-L2| = 20 mm
  const r = solveTwoBoneIK(ARM.root, ARM.mid, ARM.end, target, ELBOW_POLE);
  check('too-close: reachable=false', r.reachable === false && r.reach === 'too-close');
  check('too-close: maximally folded (flex > 170)', r.midFlexAfterDeg > 170, `${r.midFlexAfterDeg.toFixed(2)} deg`);
  check('too-close: end error == shortfall', near(r.endErrorMm, r.shortfallMm, 0.01),
    `err ${r.endErrorMm.toFixed(1)} mm vs shortfall ${r.shortfallMm.toFixed(1)} mm`);
  check('too-close: end at min distance |L1-L2|', near(dist(r.endPos, ARM.root), Math.abs(L1A - L2A), 1e-5));
}

// --- 5) leg chain, knee pole forward ---------------------------------------
{
  const target = [0.155, 0.10, 0.45]; // step forward, dist ~0.50 < 0.37? no: check below
  const dRaw = dist(LEG.root, target);
  const r = solveTwoBoneIK(LEG.root, LEG.mid, LEG.end, target, KNEE_POLE);
  const reachLeg = 0.22 + 0.15;
  if (dRaw > reachLeg) {
    check('leg: out-of-reach target flagged too-far', r.reach === 'too-far', `dist ${dRaw.toFixed(3)} > reach ${reachLeg}`);
  } else {
    check('leg: end error 0 mm', r.endErrorMm < 0.01);
    check('leg: knee pole deviation after ~0', r.poleDeviationAfterDeg < 0.01, `${r.poleDeviationAfterDeg.toFixed(4)} deg`);
  }
  const target2 = [0.155, 0.12, 0.30]; // dist ~0.39 > 0.37 still far; use closer one
  const r2 = solveTwoBoneIK(LEG.root, LEG.mid, LEG.end, [0.155, 0.15, 0.25], KNEE_POLE);
  check('leg: in-reach end error 0 mm', r2.endErrorMm < 0.01, `${r2.endErrorMm.toFixed(4)} mm`);
  check('leg: in-reach knee pole deviation ~0', r2.poleDeviationAfterDeg < 0.01, `${r2.poleDeviationAfterDeg.toFixed(4)} deg`);
  check('leg: knee flexion matches law of cosines',
    near(r2.midFlexAfterDeg, expectedFlexion(0.22, 0.15, r2.clampedDistM), 0.01),
    `got ${r2.midFlexAfterDeg.toFixed(2)}, expected ${expectedFlexion(0.22, 0.15, r2.clampedDistM).toFixed(2)}`);
}

// --- 6) no pole: result must equal ba-real's solve --------------------------
{
  const target = [0.18, 0.38, 0.41];
  const r = solveTwoBoneIK(ARM.root, ARM.mid, ARM.end, target, null);
  const base = solveTwoBoneIK3D(ARM.root, ARM.mid, ARM.end, target);
  check('no-pole: mid == ba-real elbowPos', dist(r.midPos, base.elbowPos) < 1e-9, v3(r.midPos));
  check('no-pole: end == ba-real clampedTarget', dist(r.endPos, base.clampedTarget) < 1e-9);
  check('no-pole: shoulder/elbow deg passed through',
    near(r.shoulderDeg, base.shoulderDeg, 1e-9) && near(r.elbowDeg, base.elbowDeg, 1e-9));
}

// --- 7) degenerate inputs ----------------------------------------------------
{
  const r1 = solveTwoBoneIK([0, 0, 0], [0, 0, 0], [0, -0.5, 0], [0, -0.4, 0.2], ELBOW_POLE);
  check('degenerate: zero-length upper bone -> ok=false', r1.ok === false && r1.reason === 'zero-length bone');
  const r2 = solveTwoBoneIK(ARM.root, ARM.mid, ARM.end, [...ARM.root], ELBOW_POLE);
  check('degenerate: target on root -> ok=false', r2.ok === false && r2.reason === 'target-at-root');
  const r3 = solveTwoBoneIK(ARM.root, ARM.mid, ARM.end, [0.18, 0.40, 0.06], ELBOW_POLE); // target ON the elbow
  check('degenerate: target on elbow is reachable, folded', r3.ok === true && r3.reach === 'ok' && r3.endErrorMm < 0.01);
  check('degenerate: target on elbow flex ~117.7', near(r3.midFlexAfterDeg, expectedFlexion(L1A, L2A, 0.28), 0.5), `${r3.midFlexAfterDeg.toFixed(2)} deg`);
}

// --- 8) classifyReach boundaries --------------------------------------------
{
  check('classify: dist == max -> ok', classifyReach(REACH_A, L1A, L2A).status === 'ok');
  check('classify: dist == min -> ok', classifyReach(Math.abs(L1A - L2A), L1A, L2A).status === 'ok');
  check('classify: dist > max -> too-far', classifyReach(REACH_A + 0.001, L1A, L2A).status === 'too-far');
  check('classify: dist < min -> too-close', classifyReach(Math.abs(L1A - L2A) - 0.001, L1A, L2A).status === 'too-close');
  check('classify: shortfall exact', near(classifyReach(REACH_A + 0.1, L1A, L2A).shortfallM, 0.1, 1e-9));
}

// --- 9) helpers --------------------------------------------------------------
{
  check('endEffectorErrorMm: exact', near(endEffectorErrorMm([0, 0, 0], [0, 0, 0.123]), 123, 1e-9));
  check('endEffectorErrorMm: reachable ~0', endEffectorErrorMm([1, 2, 3], [1, 2, 3]) === 0);
  const fk = fkSegmentCheck(ARM.root, ARM.mid, ARM.end, L1A, L2A);
  check('fkSegmentCheck: rest lengths exact', fk.l1ErrorMm < 1e-9 && fk.l2ErrorMm < 1e-9);
  check('flexionDeg: straight = 0', near(flexionDeg(ARM.root, ARM.mid, ARM.end), 0, 1e-9));
  check('interiorAngleDeg: straight = 180', near(interiorAngleDeg(ARM.root, ARM.mid, ARM.end), 180, 1e-9));
  const bent90 = { a: [0, 1, 0], b: [0, 0, 0], c: [1, 0, 0] };
  check('flexionDeg: right angle = 90', near(flexionDeg(bent90.a, bent90.b, bent90.c), 90, 1e-9));
  const al = alignMidToPole([0, 0, 0], [0, -0.28, 0.10], [0, -0.40, 0.35], [0, 0, -1]);
  check('alignMidToPole: deviation after ~0', al.deviationAfterDeg < 0.01, `${al.deviationAfterDeg.toFixed(4)} deg`);
  check('alignMidToPole: lengths preserved',
    near(dist([0, 0, 0], al.midPos), dist([0, 0, 0], [0, -0.28, 0.10]), 1e-9) &&
    near(dist(al.midPos, [0, -0.40, 0.35]), dist([0, -0.28, 0.10], [0, -0.40, 0.35]), 1e-9));
  check('poleDeviationDeg: null pole = 0', poleDeviationDeg([0, 0, 0], [0, -1, 0], [0, -2, 0], null) === 0);
  check('poleDeviationDeg: pole parallel to axis = 0',
    poleDeviationDeg([0, 0, 0], [0.1, -1, 0], [0, -2, 0], [0, -1, 0]) === 0);
}

// --- 10) solveLimbIK convenience ---------------------------------------------
{
  const r = solveLimbIK({ name: 'armL', ...ARM }, [0.18, 0.38, 0.41], ELBOW_POLE);
  check('solveLimbIK: chain name echoed', r.chain === 'armL');
  check('solveLimbIK: end error 0 mm', r.endErrorMm < 0.01);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Synthetic-chain tests for js/ik-two-bone.js (wraps ba-real solveTwoBoneIK3D; pole enforced by rotating the mid joint about root->end, lengths + end preserved). Lengths in metres, errors in mm.',
  fixtures: { arm: { l1: L1A, l2: L2A, reach: REACH_A }, leg: { l1: 0.22, l2: 0.15, reach: 0.37 } },
  pass, fail, failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
