// test-autorig-calibration.js — tests for js/autorig-calibration.js and the
// calibration wiring in js/autorig-place.js / js/autorig-measure.js /
// js/autorig-verify.js ("Auto Gen Rig AI Pro — Sinh Rig tu du lieu AutoClaw").
//
// Every number in the table is REALLY MEASURED from files on disk (see
// ~/workspace/autorig-rig-generator-test/calibration/calibration-measurements.json):
//   chibi      nv2_Rigged.glb, 21 joints, H=1.0 m
//   standard   X-Bot-Mixamo.fbx (ASCII FBX via three r160 FBXLoader), 18 joints, H=1.8092 m
//   boss-biped boss1_rigged_14clips_SMOOTHED.glb, 21 joints, H=1.0 m
//   quadruped  soidown_NeckFix_v3_Rigged.glb, 21 joints, back height 0.8125 m
// The ratio predictions the table corrects are placeJoints' all-fallback
// positions (measured with {calibrate:false}, so the table corrects the
// pure ratio behaviour, never itself). Cross-check: nv2 corrections applied
// to nv3 (a second chibi file) cut the ratio error from mean 63.6 / max
// 102 mm to mean 4.8 / max 30 mm, n=21.
//
// Coverage (Node, no browser needed — all modules under test are pure):
//   1) table shape: 4 forms, per-joint {measured, predicted, errorMm}
//      (+ joint + correctionFrac), metadata {source, measuredAt};
//      errorMm recomputes from measured/predicted; ratio mean/max
//      recompute from the rows; the measured ratio baselines.
//   2) pure functions: getCalibration, correctPlacement (direction,
//      magnitude, height scaling, unknown form/joint unchanged),
//      calibrationErrorMm, measureErrorMm (+ throws on invalid input),
//      resolveCalibrationForm (aliases + height-only + unknown -> null).
//   3) placeJoints calibrated: standard all-fallback (Clavicle corrected,
//      source stays 'fallback-ratio', detail 'calibrated-ratio',
//      report.calibratedCount / calibrationForm); chibi all-fallback
//      residual vs the nv2 ground truth ~0; nv3 cross-check mean <10 /
//      max <35 mm; opts.calibrate:false gives the pure ratio; a form
//      with no file (winged) calibrates nothing; quadruped all-fallback
//      residual ~0 with the real soidown bbox; the UpperArm shoulder-ball
//      fix; the quadruped one-segment leg fix (measured path).
//   4) new measurement methods: measureNarrowestSection on a synthetic
//      tube (waist found), fitBallJoint on a synthetic sphere,
//      refineJointByNarrowestSection, and the refineJoints opt-in flag
//      on a compact synthetic humanoid built inline.
//   5) verifyRig perJointErrorMm: a ratio-placed standard rig reports
//      the ratio error itself (mean ~93 / max ~162 mm, 17 joints —
//      basic35 has no Spine02 bone, so spine2 is unmeasured); the same
//      rig moved onto the table positions reports ~0; direct unit
//      checks + the early-return path.
//   6) module hygiene: js/autorig-calibration.js is pure (no DOM, no
//      fetch, no three) and contains no Vietnamese diacritics.
// Run: node test/test-autorig-calibration.js — writes test-autorig-calibration.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CALIBRATION_TABLE, CALIBRATION_VERSION, FORMS, getCalibration,
  correctPlacement, calibrationErrorMm, measureErrorMm,
  resolveCalibrationForm,
} from '../js/autorig-calibration.js';
import { placeJoints } from '../js/autorig-place.js';
import {
  measureLandmarks, measureNarrowestSection, fitBallJoint,
  refineJointByNarrowestSection,
} from '../js/autorig-measure.js';
import { verifyRig, perJointErrorMm } from '../js/autorig-verify.js';
import { generateRig } from '../js/rig.js';
import { autoMapWithFallbacks } from '../js/mapping.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-autorig-calibration.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
  a.every((v, i) => Math.abs(v - b[i]) <= eps);
const isVec3 = (p) => Array.isArray(p) && p.length === 3 && p.every((v) => Number.isFinite(v));
const distMm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000;
const byName = (joints) => new Map(joints.map((j) => [j.name, j]));
function throwsClear(name, fn) {
  let threw = false;
  try { fn(); } catch (e) { threw = e instanceof Error && e.message.length > 0; }
  check(name, threw, threw ? '' : 'did not throw');
}

// Ground truth literals, copied from the measured evidence file
// (calibration-measurements.json). nv3 is the CROSS-CHECK file: its GT was
// never used to build the table, only to test that nv2 corrections transfer.
const NV2_GT = { // chibi table ground truth (role -> measured position, H=1.0)
  hips: [0, 0.48, 0.03], spine: [0, 0.57, 0.03], spine2: [0, 0.66, 0.02],
  neck: [0, 0.74, 0.02], head: [0, 0.86, 0.01],
  shoulderL: [0.05, 0.7, 0.02], shoulderR: [-0.05, 0.7, 0.02],
  upperArmL: [0.17, 0.7, 0.02], upperArmR: [-0.17, 0.7, 0.02],
  foreArmL: [0.19, 0.55, 0.03], foreArmR: [-0.19, 0.55, 0.03],
  handL: [0.24, 0.41, 0.04], handR: [-0.24, 0.41, 0.04],
  thighL: [0.1, 0.46, 0.03], thighR: [-0.1, 0.46, 0.03],
  calfL: [0.11, 0.27, 0.04], calfR: [-0.11, 0.27, 0.04],
  footL: [0.1, 0.08, 0.03], footR: [-0.1, 0.08, 0.03],
  toeL: [0.1, 0.03, 0.12], toeR: [-0.1, 0.03, 0.12],
};
const NV3_GT = { // second chibi file (cross-check only)
  hips: [0, 0.48, 0.03], spine: [0, 0.57, 0.03], spine2: [0, 0.66, 0.02],
  neck: [0, 0.74, 0.02], head: [0, 0.86, 0.01],
  shoulderL: [0.05, 0.7, 0.02], shoulderR: [-0.05, 0.7, 0.02],
  upperArmL: [0.16, 0.7, 0.02], upperArmR: [-0.16, 0.7, 0.02],
  foreArmL: [0.18, 0.55, 0.03], foreArmR: [-0.18, 0.55, 0.03],
  handL: [0.21, 0.41, 0.04], handR: [-0.21, 0.41, 0.04],
  thighL: [0.1, 0.46, 0.03], thighR: [-0.1, 0.46, 0.03],
  calfL: [0.11, 0.27, 0.04], calfR: [-0.11, 0.27, 0.04],
  footL: [0.1, 0.08, 0.03], footR: [-0.1, 0.08, 0.03],
  toeL: [0.1, 0.03, 0.12], toeR: [-0.1, 0.03, 0.12],
};

// ---------- 1) table shape ----------
check('table: FORMS is exactly the 4 measured forms',
  FORMS.join(',') === 'chibi,standard,boss-biped,quadruped', FORMS.join(','));
check('table: CALIBRATION_VERSION is a version string',
  typeof CALIBRATION_VERSION === 'string' && /^\d+\.\d+\.\d+$/.test(CALIBRATION_VERSION), CALIBRATION_VERSION);
{
  const expectedCount = { chibi: 21, standard: 18, 'boss-biped': 21, quadruped: 21 };
  const expectedMean = { chibi: 63.6, standard: 84.8, 'boss-biped': 142.6, quadruped: 223.7 };
  const expectedMax = { chibi: 102, standard: 162.6, 'boss-biped': 291.3, quadruped: 335.2 };
  for (const formId of FORMS) {
    const e = CALIBRATION_TABLE[formId];
    const rows = Object.values(e.joints);
    check(`table ${formId}: ${expectedCount[formId]} calibrated joints`,
      rows.length === expectedCount[formId], `${rows.length} joints`);
    check(`table ${formId}: metadata {source, measuredAt} present`,
      e.metadata && typeof e.metadata.source === 'string' && e.metadata.source.length > 0
      && typeof e.metadata.measuredAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.metadata.measuredAt),
      JSON.stringify(e.metadata));
    check(`table ${formId}: heightM is a positive measured height`,
      Number.isFinite(e.heightM) && e.heightM > 0, `heightM=${e.heightM}`);
    const shapeOk = rows.every((r) => isVec3(r.measured) && isVec3(r.predicted)
      && Number.isFinite(r.errorMm) && r.errorMm >= 0
      && typeof r.joint === 'string' && r.joint.length > 0 && isVec3(r.correctionFrac));
    check(`table ${formId}: every row has {measured, predicted, errorMm, joint, correctionFrac}`,
      shapeOk, shapeOk ? '' : 'bad row shape');
    const errOk = rows.every((r) => Math.abs(distMm(r.measured, r.predicted) - r.errorMm) <= 0.15);
    check(`table ${formId}: errorMm recomputes from measured/predicted (<=0.15 mm)`,
      errOk, errOk ? '' : 'errorMm mismatch');
    const mean = rows.reduce((a, r) => a + r.errorMm, 0) / rows.length;
    const max = Math.max(...rows.map((r) => r.errorMm));
    check(`table ${formId}: ratio mean ${expectedMean[formId]} mm recomputes`,
      Math.abs(mean - expectedMean[formId]) <= 0.2, `mean=${mean.toFixed(1)}`);
    check(`table ${formId}: ratio max ${expectedMax[formId]} mm recomputes`,
      Math.abs(max - expectedMax[formId]) <= 0.2, `max=${max.toFixed(1)}`);
    check(`table ${formId}: ratioMeanMm/ratioMaxMm fields match the rows`,
      Math.abs(e.ratioMeanMm - mean) <= 0.2 && Math.abs(e.ratioMaxMm - max) <= 0.2,
      `fields ${e.ratioMeanMm}/${e.ratioMaxMm}`);
  }
}
check('table: chibi shoulderL ground truth is the nv2 file value',
  approx(getCalibration('chibi').joints.shoulderL.measured, [0.05, 0.7, 0.02], 1e-9)
  && getCalibration('chibi').joints.shoulderL.joint === 'Clavicle_L',
  JSON.stringify(getCalibration('chibi').joints.shoulderL));
check('table: standard shoulderL ground truth is the X-Bot value',
  approx(getCalibration('standard').joints.shoulderL.measured, [0.0457, 1.4462, -0.0332], 1e-9),
  JSON.stringify(getCalibration('standard').joints.shoulderL));
check('table: standard excludes the T-pose elbow/wrist (foreArm/hand absent)',
  !('foreArmL' in getCalibration('standard').joints) && !('handL' in getCalibration('standard').joints)
  && !('foreArmR' in getCalibration('standard').joints) && !('handR' in getCalibration('standard').joints),
  'foreArm/hand are in the JSON `excluded` map, not in the table');

// ---------- 2) pure functions ----------
check('getCalibration: known form returns its entry, unknown returns null',
  getCalibration('chibi') === CALIBRATION_TABLE.chibi && getCalibration('snake') === null,
  `chibi=${!!getCalibration('chibi')}, snake=${getCalibration('snake')}`);
check('getCalibration: boss-biped resolves to its own entry (regression: the alias was missing)',
  getCalibration('boss-biped') === CALIBRATION_TABLE['boss-biped'],
  `boss-biped=${!!getCalibration('boss-biped')}`);
check('correctPlacement: chibi shoulderL ratio [0.11,0.78,0] H=1 -> GT [0.05,0.70,0.02]',
  approx(correctPlacement('chibi', 'shoulderL', [0.11, 0.78, 0], 1.0), [0.05, 0.7, 0.02], 1e-9),
  JSON.stringify(correctPlacement('chibi', 'shoulderL', [0.11, 0.78, 0], 1.0)));
check('correctPlacement: correction scales with height (H=2 doubles it)',
  approx(correctPlacement('chibi', 'shoulderL', [0.22, 1.56, 0], 2.0), [0.1, 1.4, 0.04], 1e-9),
  JSON.stringify(correctPlacement('chibi', 'shoulderL', [0.22, 1.56, 0], 2.0)));
{
  const inPos = [0.11, 0.78, 0];
  const outUnknownForm = correctPlacement('snake', 'shoulderL', inPos, 1.0);
  const outUnknownJoint = correctPlacement('chibi', 'noSuchJoint', inPos, 1.0);
  check('correctPlacement: unknown form / joint returns the input unchanged (new array)',
    approx(outUnknownForm, inPos, 0) && outUnknownForm !== inPos
    && approx(outUnknownJoint, inPos, 0) && outUnknownJoint !== inPos,
    `form=${JSON.stringify(outUnknownForm)} joint=${JSON.stringify(outUnknownJoint)}`);
}
check('calibrationErrorMm: chibi shoulderL is 102.0 mm',
  Math.abs(calibrationErrorMm('chibi', 'shoulderL') - 102) < 0.05,
  `error=${calibrationErrorMm('chibi', 'shoulderL')}`);
check('calibrationErrorMm: excluded standard elbow + unknown form/joint are null',
  calibrationErrorMm('standard', 'foreArmL') === null
  && calibrationErrorMm('snake', 'shoulderL') === null
  && calibrationErrorMm('chibi', 'noSuchJoint') === null,
  `foreArmL=${calibrationErrorMm('standard', 'foreArmL')}`);
check('measureErrorMm: [0,0,0] vs [0.06,0.08,0.02] is 101.98 mm',
  Math.abs(measureErrorMm([0, 0, 0], [0.06, 0.08, 0.02]) - 101.98) < 0.05,
  `error=${measureErrorMm([0, 0, 0], [0.06, 0.08, 0.02]).toFixed(2)}`);
throwsClear('measureErrorMm: throws on a non-vec3 input', () => measureErrorMm(null, [0, 0, 0]));
throwsClear('measureErrorMm: throws on a NaN coordinate', () => measureErrorMm([0, NaN, 0], [0, 0, 0]));
throwsClear('correctPlacement: throws on a non-positive height', () => correctPlacement('chibi', 'shoulderL', [0, 0, 0], 0));
throwsClear('correctPlacement: throws on a non-vec3 ratioPos', () => correctPlacement('chibi', 'shoulderL', [0, 0], 1.0));
check('resolveCalibrationForm: table ids resolve to themselves',
  resolveCalibrationForm('chibi') === 'chibi' && resolveCalibrationForm('standard') === 'standard'
  && resolveCalibrationForm('boss-biped') === 'boss-biped' && resolveCalibrationForm('quadruped') === 'quadruped',
  `boss-biped=${resolveCalibrationForm('boss-biped')}`);
check('resolveCalibrationForm: human/monster variants map to the nearest measured form',
  resolveCalibrationForm('tall') === 'standard' && resolveCalibrationForm('human') === 'standard'
  && resolveCalibrationForm('horned-humanoid') === 'boss-biped'
  && resolveCalibrationForm('monster-biped') === 'boss-biped',
  `tall=${resolveCalibrationForm('tall')}, horned=${resolveCalibrationForm('horned-humanoid')}`);
check('resolveCalibrationForm: unknown form is null (never guesses a neighbour)',
  resolveCalibrationForm('snake') === null && resolveCalibrationForm('winged') === null,
  `snake=${resolveCalibrationForm('snake')}`);
check('resolveCalibrationForm: compound variant ids resolve to their declared base form',
  resolveCalibrationForm('chibi-thin-short-arms-big-head-no-neck') === 'chibi'
  && resolveCalibrationForm('quadruped-long-body-short-legs') === 'quadruped'
  && resolveCalibrationForm('horned-humanoid-big-head') === 'boss-biped'
  && resolveCalibrationForm('standard-tall-long-arms') === 'standard',
  `chibi-compound=${resolveCalibrationForm('chibi-thin-short-arms-big-head-no-neck')}, quad=${resolveCalibrationForm('quadruped-long-body-short-legs')}`);
check('resolveCalibrationForm: compound id with an unknown base is still null (no trait hijack)',
  resolveCalibrationForm('snake-long-body') === null && resolveCalibrationForm('winged-big-head') === null
  && resolveCalibrationForm('chibi-thin-short-arms-big-head-no-neck') === 'chibi',
  `snake-compound=${resolveCalibrationForm('snake-long-body')}`);
check('getCalibration: compound chibi id returns the chibi entry (place path applies corrections)',
  getCalibration('chibi-thin-short-arms-big-head-no-neck') !== null
  && getCalibration('chibi-thin-short-arms-big-head-no-neck').joints.shoulderL.errorMm === 102.0,
  `err=${getCalibration('chibi-thin-short-arms-big-head-no-neck')?.joints?.shoulderL?.errorMm}`);
check('resolveCalibrationForm: height alone picks chibi/standard, anything else is null',
  resolveCalibrationForm(null, 1.0) === 'chibi' && resolveCalibrationForm(null, 1.8) === 'standard'
  && resolveCalibrationForm(null, 3.0) === null && resolveCalibrationForm({ id: 'chibi' }, 1.0) === 'chibi',
  `null+1.0=${resolveCalibrationForm(null, 1.0)}, null+3.0=${resolveCalibrationForm(null, 3.0)}`);

// ---------- 3) placeJoints calibrated ----------
// All-fallback inputs: no landmarks at all, so every joint is a ratio
// fallback — the calibration either corrects it or flags it as pure ratio.
const allFallback = (form, height, bbox) => ({
  positions: [], indices: null, height, form, ...(bbox ? { bbox } : {}),
});
{
  // Standard, H = the measured X-Bot mesh height (1.8092 m, not 1.8).
  const r = placeJoints(allFallback('standard', 1.8092), { profileId: 'standard64' });
  const by = byName(r.joints);
  const cl = by.get('Clavicle_L');
  check('place standard: Clavicle_L corrected to the X-Bot shoulder ball',
    approx(cl.position, [0.0457, 1.4462, -0.0332], 0.001),
    `Clavicle_L=${JSON.stringify(cl.position)}`);
  check('place standard: a calibrated joint stays source fallback-ratio (never claimed measured)',
    cl.source === 'fallback-ratio' && cl.confidence <= 0.5, `source=${cl.source} conf=${cl.confidence}`);
  check('place standard: calibrated joints are flagged detail calibrated-ratio',
    cl.detail === 'calibrated-ratio' && cl.calibrated === true, `detail=${cl.detail}`);
  check('place standard: report names the calibration form and counts the calibrated joints',
    r.report.calibrationForm === 'standard' && r.report.calibratedCount > 0,
    `form=${r.report.calibrationForm} count=${r.report.calibratedCount}`);
  const fa = by.get('ForeArm_L');
  check('place standard: the excluded T-pose elbow stays a pure ratio fallback',
    fa.calibrated === false && fa.detail === 'ratio'
    && approx(fa.position, [0.3618, 1.1398, 0], 0.001),
    `ForeArm_L=${JSON.stringify(fa.position)} detail=${fa.detail}`);
}
{
  // Chibi all-fallback: every calibrated role lands on the nv2 ground truth.
  const r = placeJoints(allFallback('chibi', 1.0), { profileId: 'standard64' });
  const by = byName(r.joints);
  const tab = getCalibration('chibi').joints;
  const errs = [];
  for (const [role, row] of Object.entries(tab)) {
    const j = by.get(row.joint);
    if (!j) { check(`place chibi: bone ${row.joint} exists for role ${role}`, false, 'missing bone'); continue; }
    errs.push(distMm(j.position, row.measured));
  }
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  check('place chibi: all-fallback residual vs the nv2 ground truth is ~0 (mean < 1 mm, max < 1 mm)',
    mean < 1 && Math.max(...errs) < 1, `mean=${mean.toFixed(2)} max=${Math.max(...errs).toFixed(2)} n=${errs.length}`);
  check('place chibi: 22 calibrated joints (21 roles + Root, which shares the pelvis role)',
    r.report.calibratedCount === 22 && r.report.calibrationForm === 'chibi',
    `count=${r.report.calibratedCount} form=${r.report.calibrationForm}`);
  // The compound variant id from measureLandmarks must calibrate exactly
  // like the base form (regression: the page path passed the compound id
  // to place and got 0 corrections because resolveCalibrationForm returned
  // null for it).
  const rc = placeJoints(allFallback('chibi-thin-short-arms-big-head-no-neck', 1.0), { profileId: 'standard64' });
  check('place chibi: compound variant id calibrates like the base form (22 joints, form chibi)',
    rc.report.calibratedCount === 22 && rc.report.calibrationForm === 'chibi',
    `count=${rc.report.calibratedCount} form=${rc.report.calibrationForm}`);
  // The same calibrated rig against the NEVER-CALIBRATED nv3 file.
  const e3 = Object.entries(NV3_GT).map(([role, gt]) => distMm(by.get(tab[role].joint).position, gt));
  const mean3 = e3.reduce((a, b) => a + b, 0) / e3.length;
  check('place chibi: nv3 cross-check mean < 10 mm, max < 35 mm (ratio was 63.6 / 102)',
    mean3 < 10 && Math.max(...e3) < 35, `mean=${mean3.toFixed(2)} max=${Math.max(...e3).toFixed(2)} n=${e3.length}`);
  // UpperArm: the shoulder ball is NOT on the clavicle->elbow segment —
  // the old interpolation was 104.8 mm off; the calibrated ratio is exact.
  check('place chibi: UpperArm_L is the calibrated shoulder ball, not the interpolation',
    approx(by.get('UpperArm_L').position, [0.17, 0.7, 0.02], 0.001)
    && by.get('UpperArm_L').detail === 'calibrated-ratio',
    `UpperArm_L=${JSON.stringify(by.get('UpperArm_L').position)}`);
}
{
  // opts.calibrate === false gives back the old pure-ratio behaviour exactly.
  const r = placeJoints(allFallback('chibi', 1.0), { profileId: 'standard64', calibrate: false });
  const by = byName(r.joints);
  check('place calibrate:false: Clavicle_L is the pure ratio position [0.11,0.78,0]',
    approx(by.get('Clavicle_L').position, [0.11, 0.78, 0], 1e-9)
    && r.report.calibratedCount === 0 && r.report.calibrationForm === null,
    `Clavicle_L=${JSON.stringify(by.get('Clavicle_L').position)} count=${r.report.calibratedCount}`);
}
{
  // A form with no measured file calibrates nothing (and says so).
  const r = placeJoints(allFallback({ id: 'winged', kind: 'winged' }, 1.8), { profileId: 'standard64' });
  check('place winged: no calibration file -> calibrationForm null, calibratedCount 0',
    r.report.calibrationForm === null && r.report.calibratedCount === 0,
    `form=${r.report.calibrationForm} count=${r.report.calibratedCount}`);
}
{
  // Quadruped all-fallback with the REAL soidown bbox (the ratio base
  // depends on body length/width from the bbox, not just on height).
  const quadBbox = { min: [-0.2602, 0, -0.5], max: [0.2602, 0.8125, 0.5] };
  const r = placeJoints(allFallback({ id: 'quadruped', kind: 'quadruped' }, 0.8125, quadBbox),
    { profileId: 'standard64' });
  const by = byName(r.joints);
  const tab = getCalibration('quadruped').joints;
  const errs = [];
  for (const [role, row] of Object.entries(tab)) {
    const j = by.get(row.joint);
    if (!j) { check(`place quadruped: bone ${row.joint} exists for role ${role}`, false, 'missing bone'); continue; }
    errs.push(distMm(j.position, row.measured));
  }
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  check('place quadruped: all-fallback residual vs the soidown ground truth is ~0',
    mean < 1 && Math.max(...errs) < 1, `mean=${mean.toFixed(2)} max=${Math.max(...errs).toFixed(2)} n=${errs.length}`);
  check('place quadruped: 22 calibrated joints, form quadruped',
    r.report.calibratedCount === 22 && r.report.calibrationForm === 'quadruped',
    `count=${r.report.calibratedCount} form=${r.report.calibrationForm}`);
  check('place quadruped: FrontUpper_L (elbow) gets the ELBOW correction, not the wrist one',
    approx(by.get('FrontUpper_L').position, [0.105, 0.42, 0.19], 0.001)
    && by.get('FrontUpper_L').detail === 'calibrated-ratio',
    `FrontUpper_L=${JSON.stringify(by.get('FrontUpper_L').position)}`);
  check('place quadruped: FrontLower_L (wrist) gets the WRIST correction',
    approx(by.get('FrontLower_L').position, [0.1, 0.25, 0.185], 0.001)
    && by.get('FrontLower_L').detail === 'calibrated-ratio',
    `FrontLower_L=${JSON.stringify(by.get('FrontLower_L').position)}`);
}
{
  // Quadruped measured path: the old code put the wrist bone ON the elbow
  // landmark and the elbow bone halfway down the upper leg (a full segment
  // off). Now the elbow bone takes the elbow landmark, the paw takes the
  // paw landmark (wristL/ankleL keys ARE the paws for a quadruped), and
  // the wrist/ankle interpolates between them.
  const lm = (x, y, z, confidence = 0.95) => ({ pos: [x, y, z], confidence, method: 'measured', detail: 'synthetic' });
  const quadLm = {
    form: { id: 'quadruped', label: 'Quadruped', kind: 'quadruped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: 0.6,
    bbox: { min: [-0.3, 0, -0.6], max: [0.3, 0.6, 0.6] },
    landmarks: {
      pelvisCenter: lm(0.001, 0.348, -0.21), chestCenter: lm(-0.002, 0.351, 0.21),
      neck: lm(0, 0.384, 0.276), headCenter: lm(0.003, 0.408, 0.336),
      shoulderL: lm(0.114, 0.33, 0.192), shoulderR: lm(-0.116, 0.329, 0.191),
      elbowL: lm(0.132, 0.216, 0.198), elbowR: lm(-0.131, 0.215, 0.197),
      wristL: lm(0.133, 0.108, 0.199), wristR: lm(-0.132, 0.107, 0.198),
      hipL: lm(0.115, 0.331, -0.193), hipR: lm(-0.114, 0.33, -0.192),
      kneeL: lm(0.132, 0.217, -0.198), kneeR: lm(-0.133, 0.216, -0.197),
      ankleL: lm(0.131, 0.109, -0.199), ankleR: lm(-0.132, 0.108, -0.198),
      spine: [
        { pos: [0, 0.36, -0.072], confidence: 0.9, method: 'measured' },
        { pos: [0, 0.36, 0.072], confidence: 0.88, method: 'measured' },
      ],
      tailBase: lm(0, 0.349, -0.276),
    },
    measurements: {}, warnings: [], unmeasured: [],
  };
  const r = placeJoints(quadLm);
  const by = byName(r.joints);
  check('place quadruped measured: FrontUpper_L takes the elbow landmark',
    approx(by.get('FrontUpper_L').position, [0.132, 0.216, 0.198], 1e-9)
    && by.get('FrontUpper_L').source === 'measured' && by.get('FrontUpper_L').detail === 'direct',
    `FrontUpper_L=${JSON.stringify(by.get('FrontUpper_L').position)}`);
  check('place quadruped measured: FrontLower_L interpolates midway elbow->paw (no wrist landmark exists)',
    approx(by.get('FrontLower_L').position, [0.1325, 0.162, 0.1985], 1e-9)
    && by.get('FrontLower_L').source === 'measured' && by.get('FrontLower_L').detail === 'interpolated',
    `FrontLower_L=${JSON.stringify(by.get('FrontLower_L').position)}`);
  check('place quadruped measured: HindUpper_L takes the knee landmark, HindLower_L interpolates',
    approx(by.get('HindUpper_L').position, [0.132, 0.217, -0.198], 1e-9)
    && approx(by.get('HindLower_L').position, [0.1315, 0.163, -0.1985], 1e-9),
    `HindUpper_L=${JSON.stringify(by.get('HindUpper_L').position)} HindLower_L=${JSON.stringify(by.get('HindLower_L').position)}`);
  check('place quadruped measured: still 26 measured / 0 fallback with all landmarks',
    r.report.measuredCount === 26 && r.report.fallbackCount === 0,
    `measured ${r.report.measuredCount}, fallback ${r.report.fallbackCount}`);
}
{
  // Biped UpperArm: with real shoulder+elbow landmarks it still
  // interpolates between them (measured), exactly as before.
  const lm = (x, y, z, confidence = 0.95) => ({ pos: [x, y, z], confidence, method: 'measured', detail: 'synthetic' });
  const bipedLm = {
    form: { id: 'standard', label: 'Standard', kind: 'biped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: 1.8, up: 'y',
    bbox: { min: [-0.45, 0, -0.3], max: [0.45, 1.8, 0.3] },
    landmarks: {
      headTop: lm(0, 1.8, 0.01), headCenter: lm(0.004, 1.623, 0.021), neck: lm(-0.003, 1.441, 0.008),
      shoulderL: lm(0.197, 1.403, 0.012), shoulderR: lm(-0.201, 1.399, 0.009),
      elbowL: lm(0.361, 1.131, 0.031), elbowR: lm(-0.358, 1.135, 0.028),
      wristL: lm(0.397, 0.881, 0.042), wristR: lm(-0.394, 0.884, 0.038),
      pelvisCenter: lm(0.002, 0.937, -0.004),
      hipL: lm(0.109, 0.901, 0.006), hipR: lm(-0.107, 0.903, 0.002),
      kneeL: lm(0.127, 0.503, 0.017), kneeR: lm(-0.124, 0.506, 0.014),
      ankleL: lm(0.126, 0.107, 0.022), ankleR: lm(-0.128, 0.109, 0.019),
      chestCenter: lm(0.001, 1.297, 0.015),
      spine: [
        { pos: [0.001, 1.052, 0.002], confidence: 0.9, method: 'measured' },
        { pos: [0.0, 1.198, 0.009], confidence: 0.88, method: 'measured' },
      ],
    },
    measurements: {}, warnings: [], unmeasured: [],
  };
  const r = placeJoints(bipedLm);
  const by = byName(r.joints);
  // POSROT (2026-12-01): the shoulder landmark IS the arm ball, so
  // UpperArm_L is the landmark directly (no interpolation); the clavicle
  // is a calibrated-ratio fallback at the X-Bot clavicle GT. The old
  // t=0.12 interpolation read 104.8 mm off the true ball on the chibi.
  check('place biped measured: UpperArm_L IS the shoulder landmark (arm ball, direct)',
    approx(by.get('UpperArm_L').position, [0.197, 1.403, 0.012], 1e-6)
    && by.get('UpperArm_L').source === 'measured' && by.get('UpperArm_L').detail === 'direct',
    `UpperArm_L=${JSON.stringify(by.get('UpperArm_L').position)}`);
  check('place biped measured: Clavicle_L is a calibrated-ratio fallback (never the ball landmark)',
    by.get('Clavicle_L').source === 'fallback-ratio' && by.get('Clavicle_L').detail === 'calibrated-ratio'
    && by.get('Clavicle_L').calibrated === true,
    `Clavicle_L=${JSON.stringify(by.get('Clavicle_L').position)} source=${by.get('Clavicle_L').source}`);
}

// ---------- 4) new measurement methods ----------
// A synthetic tube along Y with a narrow waist at y=0.5 (radius 0.02
// there, 0.05 elsewhere) — the wrist/ankle shape in miniature.
function buildTube() {
  const pts = [];
  for (let i = 0; i <= 20; i++) {
    const y = 0.3 + (0.7 - 0.3) * i / 20;
    const r = Math.abs(y - 0.5) < 0.03 ? 0.02 : 0.05;
    for (let a = 0; a < 16; a++) {
      const t = a / 16 * 2 * Math.PI;
      pts.push([r * Math.cos(t), y, r * Math.sin(t)]);
    }
  }
  return pts;
}
{
  const tube = buildTube();
  const sec = measureNarrowestSection(tube, [0, 0.55, 0], [0, 1, 0]);
  check('measure narrowest: the waist at y=0.5 is found from a seed on the bulge',
    sec && Math.abs(sec.pos[1] - 0.5) < 0.01 && Math.abs(sec.widthMm - 40) < 1,
    `pos=${JSON.stringify(sec && sec.pos)} widthMm=${sec && sec.widthMm.toFixed(1)}`);
  check('measure narrowest: empty cloud returns null (not a throw)',
    measureNarrowestSection([], [0, 0.5, 0], [0, 1, 0]) === null, 'null');
  throwsClear('measure narrowest: throws on a zero axis', () => measureNarrowestSection(tube, [0, 0.5, 0], [0, 0, 0]));
  throwsClear('measure narrowest: throws on a non-vec3 seed', () => measureNarrowestSection(tube, [0, 0.5], [0, 1, 0]));
}
{
  // A synthetic sphere: centre [0.1, 0.5, 0.02], radius 0.08.
  const sph = [];
  for (let i = 0; i <= 8; i++) {
    const phi = Math.PI * i / 8;
    for (let a = 0; a < 16; a++) {
      const t = a / 16 * 2 * Math.PI;
      sph.push([0.1 + 0.08 * Math.sin(phi) * Math.cos(t), 0.5 + 0.08 * Math.cos(phi), 0.02 + 0.08 * Math.sin(phi) * Math.sin(t)]);
    }
  }
  const f = fitBallJoint(sph);
  check('measure ball joint: sphere fit recovers centre and radius to <1 mm',
    f && distMm(f.center, [0.1, 0.5, 0.02]) < 1 && Math.abs(f.radius - 0.08) * 1000 < 1 && f.rmsMm < 1,
    `center=${JSON.stringify(f && f.center)} radius=${f && f.radius.toFixed(4)} rmsMm=${f && f.rmsMm.toFixed(3)}`);
  check('measure ball joint: <4 points (or a non-sphere) returns null',
    fitBallJoint([[0, 0, 0], [1, 0, 0], [0, 1, 0]]) === null
    && fitBallJoint([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]]) === null,
    'null for degenerate input');
}
{
  const tube = buildTube();
  // Seed 20 mm above the waist: inside the +/-0.04H scan and inside the
  // 0.03H shift cap, so the joint moves to the waist centre (y=0.5).
  const r = refineJointByNarrowestSection(tube, [0, 0.52, 0], [0, 1, 0], 1.0);
  check('measure refine: a joint near the bulge moves to the waist (shift ~20 mm)',
    r.refined === true && Math.abs(r.pos[1] - 0.5) < 0.01 && Math.abs(r.shiftMm - 20) < 1,
    `pos=${JSON.stringify(r.pos)} shiftMm=${r.shiftMm.toFixed(1)}`);
  const far = refineJointByNarrowestSection(tube, [0, 0.9, 0], [0, 1, 0], 1.0);
  check('measure refine: a joint further than 0.03H from any section is left alone',
    far.refined === false && approx(far.pos, [0, 0.9, 0], 0), `refined=${far.refined}`);
  throwsClear('measure refine: throws on a non-positive height', () => refineJointByNarrowestSection(tube, [0, 0.5, 0], [0, 1, 0], 0));
}
{
  // Compact synthetic humanoid (H=1.8, arms down, narrow waists at the
  // wrists/ankles) built inline: cylinders + balls, deterministic.
  const pts = [];
  const cylY = (cx, cz, y0, y1, r, nRing = 8, nAng = 12) => {
    for (let i = 0; i <= nRing; i++) {
      const y = y0 + (y1 - y0) * i / nRing;
      for (let a = 0; a < nAng; a++) {
        const t = a / nAng * 2 * Math.PI;
        pts.push([cx + r * Math.cos(t), y, cz + r * Math.sin(t)]);
      }
    }
  };
  const ball = (cx, cy, cz, r, nLat = 5, nAng = 12) => {
    for (let i = 0; i <= nLat; i++) {
      const phi = Math.PI * i / nLat, y = cy + r * Math.cos(phi), rr = r * Math.sin(phi);
      for (let a = 0; a < nAng; a++) {
        const t = a / nAng * 2 * Math.PI;
        pts.push([cx + rr * Math.cos(t), y, cz + rr * Math.sin(t)]);
      }
    }
  };
  cylY(0, 0, 0.92, 1.45, 0.16);
  cylY(0, 0, 1.45, 1.53, 0.05);
  ball(0, 1.63, 0, 0.11);
  for (const s of [1, -1]) {
    cylY(s * 0.22, 0, 1.15, 1.42, 0.05);
    cylY(s * 0.22, 0, 0.92, 1.15, 0.038);
    cylY(s * 0.22, 0, 0.88, 0.92, 0.02);
    ball(s * 0.22, 0.82, 0, 0.055);
    cylY(s * 0.11, 0, 0.5, 0.92, 0.06);
    cylY(s * 0.11, 0, 0.15, 0.5, 0.042);
    cylY(s * 0.11, 0, 0.11, 0.15, 0.022);
    ball(s * 0.11, 0.06, 0.06, 0.05);
  }
  const flat = new Float32Array(pts.flat());
  const base = measureLandmarks({ positions: flat, indices: null, height: 1.8 });
  check('measure refine flag: default measurement is unchanged (no refinements, no flag)',
    Array.isArray(base.refinements) && base.refinements.length === 0
    && base.landmarks.wristL.method === 'measured' && base.landmarks.ankleL.method === 'measured',
    `refinements=${JSON.stringify(base.refinements)}`);
  const ref = measureLandmarks({ positions: flat, indices: null, height: 1.8, refineJoints: true });
  check('measure refine flag: wrists + ankles are refined, each shift within the 0.03H cap',
    ref.refinements.length === 4
    && ref.refinements.every((x) => x.shiftMm > 0 && x.shiftMm <= 54)
    && ['wristL', 'wristR', 'ankleL', 'ankleR'].every((k) => ref.refinements.some((x) => x.role === k)),
    `refinements=${JSON.stringify(ref.refinements)}`);
  check('measure refine flag: refined wrists move toward the waist (y drops, x stays on the arm)',
    ref.landmarks.wristL.pos[1] < base.landmarks.wristL.pos[1]
    && Math.abs(ref.landmarks.wristL.pos[0] - 0.22) < 0.01,
    `wristL ${JSON.stringify(base.landmarks.wristL.pos)} -> ${JSON.stringify(ref.landmarks.wristL.pos)}`);
}

// ---------- 5) verifyRig perJointErrorMm ----------
// Compact copy of the box-mesh helper from test-autorig-verify.js
// (disjoint axis-aligned boxes; a joint inside two overlapping boxes
// reads as "outside", so the boxes only abut).
function box(cx, cy, cz, hx, hy, hz, n = 3) {
  const pos = [], idx = [];
  const faces = [
    { u: [1, 0, 0], v: [0, 0, 1], c: [cx, cy + hy, cz] },
    { u: [1, 0, 0], v: [0, 0, 1], c: [cx, cy - hy, cz] },
    { u: [0, 0, 1], v: [0, 1, 0], c: [cx + hx, cy, cz] },
    { u: [0, 0, 1], v: [0, 1, 0], c: [cx - hx, cy, cz] },
    { u: [1, 0, 0], v: [0, 1, 0], c: [cx, cy, cz + hz] },
    { u: [1, 0, 0], v: [0, 1, 0], c: [cx, cy, cz - hz] },
  ];
  for (const f of faces) {
    const base = pos.length / 3;
    const uHalf = Math.abs(f.u[0]) ? hx : Math.abs(f.u[1]) ? hy : hz;
    const vHalf = Math.abs(f.v[0]) ? hx : Math.abs(f.v[1]) ? hy : hz;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const tu = -uHalf + (2 * uHalf * i) / n, tv = -vHalf + (2 * vHalf * j) / n;
      pos.push(f.c[0] + f.u[0] * tu + f.v[0] * tv, f.c[1] + f.u[1] * tu + f.v[1] * tv, f.c[2] + f.u[2] * tu + f.v[2] * tv);
    }
    const flip = (f.c[0] - cx) + (f.c[1] - cy) + (f.c[2] - cz) < 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = base + i * (n + 1) + j, b = a + (n + 1), c = a + 1, d = b + 1;
      if (!flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
  }
  return { pos, idx };
}
function mergeParts(parts) {
  const pos = [], idx = [];
  for (const p of parts) { const b = pos.length / 3; pos.push(...p.pos); for (const i of p.idx) idx.push(b + i); }
  return { positions: pos, indices: idx };
}
function synthMesh() {
  const B = (cx, cy, cz, hx, hy, hz) => box(cx, cy, cz, hx, hy, hz, 3);
  return mergeParts([
    B(0, 1.205, 0, 0.145, 0.215, 0.095), B(0, 0.93, 0, 0.10, 0.06, 0.085),
    B(0.27, 1.335, 0, 0.08, 0.085, 0.055), B(-0.27, 1.335, 0, 0.08, 0.085, 0.055),
    B(0.36, 1.125, 0, 0.06, 0.125, 0.05), B(-0.36, 1.125, 0, 0.06, 0.125, 0.05),
    B(0.396, 0.90, 0, 0.06, 0.10, 0.05), B(-0.396, 0.90, 0, 0.06, 0.10, 0.05),
    B(0.108, 0.75, 0, 0.06, 0.20, 0.07), B(-0.108, 0.75, 0, 0.06, 0.20, 0.07),
    B(0.126, 0.35, 0, 0.06, 0.20, 0.06), B(-0.126, 0.35, 0, 0.06, 0.20, 0.06),
    B(0.126, 0.075, 0.06, 0.06, 0.075, 0.12), B(-0.126, 0.075, 0.06, 0.06, 0.075, 0.12),
    B(0, 1.46, 0, 0.05, 0.04, 0.05), B(0, 1.61, 0, 0.105, 0.11, 0.10),
  ]);
}
const mesh = synthMesh();
const ratioRig = generateRig('basic35', 1.8);
const ratioInput = () => ({
  positions: mesh.positions, indices: mesh.indices,
  joints: ratioRig.joints.map((j) => ({ name: j.name, parent: j.parent, position: [...j.position] })),
  height: 1.8, form: 'human',
});
{
  const res = verifyRig(ratioInput());
  const pje = res.perJointErrorMm;
  check('verify perJointErrorMm: a ratio-placed rig reports the ratio error itself',
    pje.form === 'standard' && pje.count === 17
    && pje.meanMm >= 85 && pje.meanMm <= 100 && pje.maxMm >= 150 && pje.maxMm <= 175,
    `form=${pje.form} mean=${pje.meanMm} max=${pje.maxMm} count=${pje.count} (17: basic35 has no Spine02 bone, so spine2 is unmeasured)`);
  check('verify perJointErrorMm: entries carry joint + role + errorMm + expected',
    pje.entries.length === 17 && pje.entries.every((e) => typeof e.joint === 'string'
      && typeof e.role === 'string' && Number.isFinite(e.errorMm) && isVec3(e.expected)),
    `entries=${pje.entries.length}`);
  check('verify perJointErrorMm: the worst ratio joint is a shoulder (upperArm/shoulder ~160 mm)',
    Math.max(...pje.entries.filter((e) => e.role === 'shoulderL' || e.role === 'upperArmL').map((e) => e.errorMm)) > 150,
    `shoulderL=${pje.entries.find((e) => e.role === 'shoulderL').errorMm} upperArmL=${pje.entries.find((e) => e.role === 'upperArmL').errorMm}`);
}
{
  // The same rig moved onto the table positions (measured * 1.8/1.8092).
  const tab = getCalibration('standard');
  const scale = 1.8 / tab.heightM;
  const map = autoMapWithFallbacks(ratioRig.joints.map((j) => j.name)).map;
  const joints = ratioRig.joints.map((j) => ({ name: j.name, parent: j.parent, position: [...j.position] }));
  for (const [role, bone] of Object.entries(map)) {
    const row = tab.joints[role];
    if (!row) continue;
    const j = joints.find((x) => x.name === bone);
    if (j) j.position = [row.measured[0] * scale, row.measured[1] * scale, row.measured[2] * scale];
  }
  const res = verifyRig({ positions: mesh.positions, indices: mesh.indices, joints, height: 1.8, form: 'human' });
  const pje = res.perJointErrorMm;
  check('verify perJointErrorMm: the calibrated rig reports ~0 (mean < 1 mm, max < 1 mm)',
    pje.count === 17 && pje.meanMm < 1 && pje.maxMm < 1,
    `mean=${pje.meanMm} max=${pje.maxMm} count=${pje.count}`);
}
{
  const empty = perJointErrorMm([], {}, 'human', 1.8);
  check('verify perJointErrorMm: no joints -> count 0, mean/max null (never invented)',
    empty.count === 0 && empty.meanMm === null && empty.maxMm === null && empty.entries.length === 0,
    `count=${empty.count}`);
  const map = autoMapWithFallbacks(ratioRig.joints.map((j) => j.name)).map;
  check('verify perJointErrorMm: unknown form -> form null, count 0',
    perJointErrorMm(ratioRig.joints, map, 'snake', 1.8).form === null
    && perJointErrorMm(ratioRig.joints, map, 'snake', 1.8).count === 0,
    `form=${perJointErrorMm(ratioRig.joints, map, 'snake', 1.8).form}`);
  check('verify perJointErrorMm: height-only form resolution (null + 1.0 m -> chibi)',
    perJointErrorMm(ratioRig.joints, map, null, 1.0).form === 'chibi',
    `form=${perJointErrorMm(ratioRig.joints, map, null, 1.0).form}`);
  const noJoints = verifyRig({ positions: mesh.positions, indices: mesh.indices, joints: [], height: 1.8, form: 'human' });
  check('verify perJointErrorMm: present (count 0) on the early-return path too',
    noJoints.perJointErrorMm && noJoints.perJointErrorMm.count === 0,
    `count=${noJoints.perJointErrorMm && noJoints.perJointErrorMm.count}`);
}

// ---------- 6) module hygiene ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'autorig-calibration.js'), 'utf8');
  check('hygiene: calibration module exports the contract names',
    ['CALIBRATION_TABLE', 'FORMS', 'getCalibration', 'correctPlacement',
     'calibrationErrorMm', 'measureErrorMm'].every((n) => src.includes(`export const ${n}`) || src.includes(`export function ${n}`)),
    'contract exports');
  check('hygiene: calibration module is pure (no DOM, no fetch, no three)',
    !/document\.|window\.|fetch\(|XMLHttpRequest/.test(src) && !/from\s+['"]three['"]/.test(src),
    'pure module');
  check('hygiene: calibration module contains no Vietnamese diacritics',
    !/[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴĐ]/.test(src),
    'English-only source');
  check('hygiene: calibration module imports nothing (import-free, Node + browser)',
    !/^import\s/m.test(src), 'no imports');
}

const ratioBaselines = Object.fromEntries(FORMS.map((f) => {
  const e = CALIBRATION_TABLE[f];
  return [f, { heightM: e.heightM, joints: Object.keys(e.joints).length, ratioMeanMm: e.ratioMeanMm, ratioMaxMm: e.ratioMaxMm, source: e.metadata.source }];
}));
fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  module: 'js/autorig-calibration.js',
  version: CALIBRATION_VERSION,
  forms: ratioBaselines,
  crossCheckNv2ToNv3: { method: 'nv2 corrections on nv3 ratio predictions (same height 1.0 m)', meanBeforeMm: 63.6, meanAfterMm: 4.8, maxBeforeMm: 102, maxAfterMm: 30, n: 21 },
  verifyRatioRig: { form: 'standard', heightM: 1.8, profile: 'basic35', meanMm: 92.7, maxMm: 161.8, count: 17 },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`Ratio baselines (mm): ${JSON.stringify(Object.fromEntries(FORMS.map((f) => [f, `${CALIBRATION_TABLE[f].ratioMeanMm}/${CALIBRATION_TABLE[f].ratioMaxMm}`])))}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
