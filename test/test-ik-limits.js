// test-ik-limits.js — tests for js/ik-limits.js (joint limit table +
// clamp / violation checks + signed flexion).
// Pure Node, no THREE, no real files. Run: node test/test-ik-limits.js —
// writes test/test-ik-limits.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JOINT_LIMITS,
  limitFor,
  clampJointAngle,
  checkJointAngles,
  checkMeasuredRange,
  signedFlexionDeg,
} from '../js/ik-limits.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-ik-limits.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// --- 1) table values (task-given) --------------------------------------------
check('table: elbow 0..145', JOINT_LIMITS.elbow.min === 0 && JOINT_LIMITS.elbow.max === 145);
check('table: knee 0..140', JOINT_LIMITS.knee.min === 0 && JOINT_LIMITS.knee.max === 140);
check('table: wrist -70..70', JOINT_LIMITS.wrist.min === -70 && JOINT_LIMITS.wrist.max === 70);
check('table: ankle -45..45', JOINT_LIMITS.ankle.min === -45 && JOINT_LIMITS.ankle.max === 45);
check('limitFor: elbow copy', limitFor('elbow').max === 145 && limitFor('elbow') !== JOINT_LIMITS.elbow);
check('limitFor: unknown -> null', limitFor('shoulder') === null);

// --- 2) clamp: inside stays, outside clamps with signed violation ------------
{
  const inside = clampJointAngle('elbow', 90);
  check('clamp: inside unchanged', inside.valueDeg === 90 && inside.clamped === false && inside.violationDeg === 0);
  const over = clampJointAngle('elbow', 160);
  check('clamp: elbow 160 -> 145, violation +15', over.valueDeg === 145 && over.clamped === true && over.violationDeg === 15);
  const under = clampJointAngle('elbow', -10);
  check('clamp: elbow -10 -> 0, violation -10', under.valueDeg === 0 && under.clamped === true && under.violationDeg === -10);
  const knee = clampJointAngle('knee', 141);
  check('clamp: knee 141 -> 140, violation +1', knee.valueDeg === 140 && knee.violationDeg === 1);
  const wristHi = clampJointAngle('wrist', 71);
  check('clamp: wrist 71 -> 70, violation +1', wristHi.valueDeg === 70 && wristHi.violationDeg === 1);
  const wristLo = clampJointAngle('wrist', -71);
  check('clamp: wrist -71 -> -70, violation -1', wristLo.valueDeg === -70 && wristLo.violationDeg === -1);
  const ankleHi = clampJointAngle('ankle', 46);
  check('clamp: ankle 46 -> 45, violation +1', ankleHi.valueDeg === 45 && ankleHi.violationDeg === 1);
  const ankleLo = clampJointAngle('ankle', -46);
  check('clamp: ankle -46 -> -45, violation -1', ankleLo.valueDeg === -45 && ankleLo.violationDeg === -1);
  check('clamp: boundary max is inside (elbow 145)', clampJointAngle('elbow', 145).clamped === false);
  check('clamp: boundary min is inside (wrist -70)', clampJointAngle('wrist', -70).clamped === false);
  const unk = clampJointAngle('shoulder', 200);
  check('clamp: unknown joint unchanged + flagged', unk.valueDeg === 200 && unk.unknownJoint === true && unk.violationDeg === null);
}

// --- 3) checkJointAngles ------------------------------------------------------
{
  const ok = checkJointAngles({ elbow: 90, knee: 60, wrist: 20, ankle: -10 });
  check('check: all inside -> ok', ok.ok === true && ok.violations.length === 0);
  const bad = checkJointAngles({ elbow: 150, knee: 60, wrist: -80, ankle: 0 });
  check('check: 2 violations found', bad.ok === false && bad.violations.length === 2);
  check('check: elbow violation +5', bad.violations.find((v) => v.joint === 'elbow')?.overDeg === 5);
  check('check: wrist violation -10', bad.violations.find((v) => v.joint === 'wrist')?.overDeg === -10);
  check('check: clamped map', bad.clamped.elbow === 145 && bad.clamped.wrist === -70 && bad.clamped.knee === 60);
  const withUnknown = checkJointAngles({ elbow: 90, shoulder: 200 });
  check('check: unknown joint listed, not a violation', withUnknown.ok === true && withUnknown.unknown.includes('shoulder'));
  check('check: empty set -> ok', checkJointAngles({}).ok === true);
}

// --- 4) checkMeasuredRange ----------------------------------------------------
{
  const within = checkMeasuredRange('knee', 2, 95);
  check('measured: knee 2..95 within 0..140', within.withinTable === true && within.exceededByDeg === 0);
  const over = checkMeasuredRange('elbow', 0, 150);
  check('measured: elbow max 150 contradicts table by 5', over.withinTable === false && over.exceededByDeg === 5);
  const under = checkMeasuredRange('wrist', -75, 10);
  check('measured: wrist min -75 contradicts table by 5', under.withinTable === false && under.exceededByDeg === 5);
  const exact = checkMeasuredRange('ankle', -45, 45);
  check('measured: ankle exactly at bounds -> within', exact.withinTable === true);
  const unk = checkMeasuredRange('shoulder', 0, 10);
  check('measured: unknown joint flagged', unk.unknownJoint === true && unk.withinTable === false);
}

// --- 5) signedFlexionDeg -------------------------------------------------------
// Hanging arm: shoulder (0,1,0), elbow (0,0.7,0). Straight wrist (0,0.4,0)
// -> 0. Forward-bent wrist (0,0.45,0.15): flexion = 180 - acos(-0.857) =
// ~31 deg, positive (toward facing +z). Backward-bent -> -31 deg.
{
  const S = [0, 1, 0], E = [0, 0.7, 0];
  check('signed: straight = 0', near(signedFlexionDeg(S, E, [0, 0.4, 0]), 0, 1e-9));
  const fwd = signedFlexionDeg(S, E, [0, 0.45, 0.15]);
  check('signed: forward bend positive ~+31', fwd > 0 && near(fwd, 31.0, 0.5), `${fwd.toFixed(2)} deg`);
  const back = signedFlexionDeg(S, E, [0, 0.45, -0.15]);
  check('signed: backward bend negative ~-31', back < 0 && near(back, -31.0, 0.5), `${back.toFixed(2)} deg`);
  check('signed: forward/backward symmetric', near(fwd, -back, 1e-9));
  // 90-degree forward bend: wrist straight forward from the elbow.
  const fwd90 = signedFlexionDeg(S, E, [0, 0.7, 0.3]);
  check('signed: 90 deg forward bend = +90', near(fwd90, 90, 0.01), `${fwd90.toFixed(2)} deg`);
  // Knee, same geometry, facing +z: forward bend is positive too.
  const kneeFwd = signedFlexionDeg([0, 0.46, 0], [0, 0.27, 0], [0, 0.12, 0.15]);
  check('signed: knee forward bend positive', kneeFwd > 0, `${kneeFwd.toFixed(2)} deg`);
  // Degenerate: distal segment points along facing (straight forward
  // from the elbow) -> hinge axis undefined -> unsigned fallback (90).
  const degen = signedFlexionDeg([0, 1, 0], [0, 0.7, 0], [0, 0.7, 0.3]);
  check('signed: distal along facing -> unsigned positive', near(degen, 90, 0.01), `${degen.toFixed(2)} deg`);
  // Zero-length segment -> 0, no crash.
  check('signed: coincident joints -> 0', signedFlexionDeg(E, E, E) === 0);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Tests for js/ik-limits.js. Table: elbow 0-145, knee 0-140, wrist -70..70, ankle -45..45 (deg). Signed flexion: + = distal segment toward facing (+z).',
  table: JOINT_LIMITS,
  pass, fail, failures,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
