// test-autogen-posrot-position.js — POSROT regression tests (2026-12-01).
//
// "Sửa lỗi Auto Gen AI — vị trí + rotation": the shoulder is the ARM
// BALL (not the clavicle), the quadruped neck is axis-aware, standard
// elbow/wrist stay UNMEASURED (no arms-down Mixamo file exists).
//
// Coverage (Node, no browser needed):
//   A) shoulder ball: table roles (ball vs clavicle GT) + placeJoints
//      puts the landmark into UpperArm (direct) and the calibrated
//      ratio into Clavicle (never the landmark); basic35 / winged /
//      four-armed follow the ball.
//   B) wrist pressed to the torso: a wrist landmark near the torso
//      centre is placed exactly (no snapping); boss handR GT recorded.
//   C) quadruped neck: GT [0, 0.58, 0.19] + correctPlacement + the
//      quad place path (the axis-aware measurement itself is covered
//      by the wolf neck checks in test-autorig-measure.js).
//   D) thigh: chibi thighL GT + Thigh_L direct from the hip landmark.
//   E) standard elbow/wrist: CHƯA ĐO ĐƯỢC — absent from the table,
//      present in `excluded` with the real T-pose values; no correction
//      is ever applied for them.
//   F) excluded rows are internally consistent (errorMm + correctionFrac
//      recompute); CALIBRATION_VERSION is 1.1.0.
//   G) i18n: the 5 AUTOGEN-POSROT keys resolve in vi + en.
//
// The measurement-side regressions (chibi armBend g-factor, wolf neck,
// blob pressed arm, bent knees) live in test-autorig-measure.js
// (179 checks); this file covers the placement + calibration side.
// Run: node test/test-autogen-posrot-position.js
import { placeJoints } from '../js/autorig-place.js';
import { CALIBRATION_TABLE, CALIBRATION_VERSION, calibrationErrorMm, correctPlacement } from '../js/autorig-calibration.js';
import { t } from '../js/i18n.js';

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
const byName = (joints) => new Map(joints.map((j) => [j.name, j]));
const distMm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000;
function lm(x, y, z, confidence = 0.95) {
  return { pos: [x, y, z], confidence, method: 'measured', detail: 'synthetic' };
}

// Standard fixture (H = 1.8 m), same shape as test-autorig-place.js.
const H = 1.8;
function makeLandmarks(overrides = {}) {
  const base = {
    form: { id: 'standard', label: 'Standard', kind: 'biped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: H, up: 'y',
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
  return { ...base, ...overrides, landmarks: { ...base.landmarks, ...(overrides.landmarks || {}) } };
}
// Chibi fixture (H = 1.0 m): landmarks AT the nv2 GT rig values.
function makeChibiLandmarks() {
  return {
    form: { id: 'chibi', label: 'Chibi', kind: 'biped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: 1.0, up: 'y',
    bbox: { min: [-0.36, 0, -0.2], max: [0.36, 1.0, 0.2] },
    landmarks: {
      headTop: lm(0, 1.0, 0.02), headCenter: lm(0, 0.864, 0.02), neck: lm(0, 0.73, 0.02),
      shoulderL: lm(0.17, 0.7, 0.02), shoulderR: lm(-0.17, 0.7, 0.02),
      elbowL: lm(0.19, 0.55, 0.03), elbowR: lm(-0.19, 0.55, 0.03),
      wristL: lm(0.24, 0.41, 0.04), wristR: lm(-0.24, 0.41, 0.04),
      pelvisCenter: lm(0, 0.48, 0.03),
      hipL: lm(0.1, 0.46, 0.03), hipR: lm(-0.1, 0.46, 0.03),
      kneeL: lm(0.11, 0.27, 0.04), kneeR: lm(-0.11, 0.27, 0.04),
      ankleL: lm(0.1, 0.08, 0.03), ankleR: lm(-0.1, 0.08, 0.03),
      chestCenter: lm(0, 0.62, 0.02),
      spine: [{ pos: [0, 0.57, 0.03], confidence: 0.9, method: 'measured' }],
    },
    measurements: {}, warnings: [], unmeasured: [],
  };
}
// Quadruped fixture (H = 0.6 m back height), same shape as test-autorig-place.js.
function makeQuadLandmarks() {
  const base = makeLandmarks({
    form: { id: 'quadruped', label: 'Quadruped', kind: 'quadruped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: 0.6,
    bbox: { min: [-0.3, 0, -0.6], max: [0.3, 0.6, 0.6] },
  });
  base.landmarks.pelvisCenter = lm(0.001, 0.348, -0.21);
  base.landmarks.chestCenter = lm(-0.002, 0.351, 0.21);
  base.landmarks.neck = lm(0, 0.384, 0.276);
  base.landmarks.headCenter = lm(0.003, 0.408, 0.336);
  base.landmarks.shoulderL = lm(0.114, 0.33, 0.192);
  base.landmarks.shoulderR = lm(-0.116, 0.329, 0.191);
  base.landmarks.elbowL = lm(0.132, 0.216, 0.198);
  base.landmarks.elbowR = lm(-0.131, 0.215, 0.197);
  base.landmarks.wristL = lm(0.133, 0.108, 0.199);
  base.landmarks.wristR = lm(-0.132, 0.107, 0.198);
  base.landmarks.hipL = lm(0.115, 0.331, -0.193);
  base.landmarks.hipR = lm(-0.114, 0.33, -0.192);
  base.landmarks.kneeL = lm(0.132, 0.217, -0.198);
  base.landmarks.kneeR = lm(-0.133, 0.216, -0.197);
  base.landmarks.ankleL = lm(0.131, 0.109, -0.199);
  base.landmarks.ankleR = lm(-0.132, 0.108, -0.198);
  return base;
}

// ---------- A) shoulder = arm ball ----------
check('A: chibi table keeps ball and clavicle as separate roles (upperArmL [0.17,0.7,0.02] vs shoulderL [0.05,0.7,0.02])',
  approx(CALIBRATION_TABLE.chibi.joints.upperArmL.measured, [0.17, 0.7, 0.02], 1e-9)
  && approx(CALIBRATION_TABLE.chibi.joints.shoulderL.measured, [0.05, 0.7, 0.02], 1e-9)
  && CALIBRATION_TABLE.chibi.joints.upperArmL.joint === 'UpperArm_L'
  && CALIBRATION_TABLE.chibi.joints.shoulderL.joint === 'Clavicle_L',
  `ball=${JSON.stringify(CALIBRATION_TABLE.chibi.joints.upperArmL.measured)} clavicle=${JSON.stringify(CALIBRATION_TABLE.chibi.joints.shoulderL.measured)}`);
check('A: standard table keeps ball and clavicle separate (upperArmL [0.1516,1.4409,-0.0555] vs shoulderL [0.0457,1.4462,-0.0332])',
  approx(CALIBRATION_TABLE.standard.joints.upperArmL.measured, [0.1516, 1.4409, -0.0555], 1e-9)
  && approx(CALIBRATION_TABLE.standard.joints.shoulderL.measured, [0.0457, 1.4462, -0.0332], 1e-9),
  `ball=${JSON.stringify(CALIBRATION_TABLE.standard.joints.upperArmL.measured)}`);
{
  const full = placeJoints(makeLandmarks());
  const by = byName(full.joints);
  check('A: place standard64 — UpperArm_L/R ARE the shoulder landmarks (ball, direct, exact)',
    approx(by.get('UpperArm_L').position, [0.197, 1.403, 0.012], 1e-6)
    && approx(by.get('UpperArm_R').position, [-0.201, 1.399, 0.009], 1e-6)
    && by.get('UpperArm_L').source === 'measured' && by.get('UpperArm_L').detail === 'direct',
    `UpperArm_L=${JSON.stringify(by.get('UpperArm_L').position)}`);
  check('A: place standard64 — Clavicle_L/R are calibrated-ratio (X-Bot clavicle GT scaled to H=1.8), never the landmark',
    by.get('Clavicle_L').source === 'fallback-ratio' && by.get('Clavicle_L').detail === 'calibrated-ratio'
    && by.get('Clavicle_L').calibrated === true
    && approx(by.get('Clavicle_L').position, [0.0457, 1.4462, -0.0332].map((v) => v * H / 1.8092), 1e-3),
    `Clavicle_L=${JSON.stringify(by.get('Clavicle_L').position)}`);
  check('A: place standard64 — ball and clavicle are 105+ mm apart (the old interpolation hid this)',
    distMm(by.get('UpperArm_L').position, by.get('Clavicle_L').position) > 100,
    `distance=${distMm(by.get('UpperArm_L').position, by.get('Clavicle_L').position).toFixed(1)} mm`);
}
{
  const chibi = placeJoints(makeChibiLandmarks());
  const by = byName(chibi.joints);
  check('A: place chibi (H=1.0, GT landmarks) — UpperArm_L is the nv2 ball [0.17,0.7,0.02], Clavicle_L is the nv2 clavicle [0.05,0.7,0.02]',
    approx(by.get('UpperArm_L').position, [0.17, 0.7, 0.02], 1e-6)
    && approx(by.get('Clavicle_L').position, [0.05, 0.7, 0.02], 1e-6)
    && by.get('UpperArm_L').source === 'measured' && by.get('Clavicle_L').source === 'fallback-ratio',
    `UpperArm_L=${JSON.stringify(by.get('UpperArm_L').position)} Clavicle_L=${JSON.stringify(by.get('Clavicle_L').position)}`);
  const b35 = placeJoints(makeChibiLandmarks(), { profileId: 'basic35' });
  const b35by = byName(b35.joints);
  check('A: place basic35 chibi — LeftArm is the ball landmark, LeftShoulder is the calibrated-ratio clavicle',
    approx(b35by.get('LeftArm').position, [0.17, 0.7, 0.02], 1e-6)
    && approx(b35by.get('LeftShoulder').position, [0.05, 0.7, 0.02], 1e-6)
    && b35by.get('LeftArm').source === 'measured' && b35by.get('LeftShoulder').source === 'fallback-ratio',
    `LeftArm=${JSON.stringify(b35by.get('LeftArm').position)} LeftShoulder=${JSON.stringify(b35by.get('LeftShoulder').position)}`);
}
{
  const winged = placeJoints(makeLandmarks({ form: { id: 'winged', label: 'Winged', kind: 'winged', confidence: 0.9, method: 'measured', reason: 'synthetic' } }));
  const wb = byName(winged.joints);
  check('A: winged — WingRoot_L hangs off the UpperArm ball (x/y = ball, z = -0.06H behind), parent stays Clavicle_L',
    approx(wb.get('WingRoot_L').position, [0.197, 1.403, -0.06 * H], 1e-6)
    && wb.get('WingRoot_L').parent === 'Clavicle_L',
    `WingRoot_L=${JSON.stringify(wb.get('WingRoot_L').position)} parent=${wb.get('WingRoot_L').parent}`);
  const four = placeJoints(makeLandmarks({ form: { id: 'four-armed', label: 'Four-armed', kind: 'four-armed', confidence: 0.9, method: 'measured', reason: 'synthetic' } }));
  const fb = byName(four.joints);
  check('A: four-armed — Shoulder2_L sits 0.12H below the UpperArm ball (not the clavicle)',
    Math.abs((fb.get('Shoulder2_L').position[1] - fb.get('UpperArm_L').position[1]) - (-0.12 * H)) < 1e-6
    && fb.get('Shoulder2_L').parent === 'Chest',
    `Shoulder2_L y=${fb.get('Shoulder2_L').position[1].toFixed(3)} UpperArm_L y=${fb.get('UpperArm_L').position[1].toFixed(3)}`);
}

// ---------- B) wrist pressed to the torso ----------
{
  // nv2-like pressed arm: the wrist landmark sits close to the torso
  // centre (x = 0.08 at H = 1.8) instead of out at the arm's side.
  const pressed = makeLandmarks({ landmarks: { wristL: lm(0.08, 0.41, 0.04) } });
  const r = placeJoints(pressed);
  const by = byName(r.joints);
  check('B: pressed-arm wrist landmark is placed exactly (no snap to the torso centre or to ratio)',
    approx(by.get('Hand_L').position, [0.08, 0.41, 0.04], 1e-6) && by.get('Hand_L').source === 'measured',
    `Hand_L=${JSON.stringify(by.get('Hand_L').position)}`);
  check('B: boss-biped handR GT is recorded ([-0.355,0.27,0.135], ratio error 291.3 mm) for the pressed-hand fallback',
    approx(CALIBRATION_TABLE['boss-biped'].joints.handR.measured, [-0.355, 0.27, 0.135], 1e-9)
    && Math.abs(CALIBRATION_TABLE['boss-biped'].joints.handR.errorMm - 291.3) < 0.05,
    JSON.stringify(CALIBRATION_TABLE['boss-biped'].joints.handR));
}

// ---------- C) quadruped neck ----------
check('C: quadruped neck GT is [0,0.58,0.19] (ratio error 276.6 mm — the old swapped reading was 420 mm off)',
  approx(CALIBRATION_TABLE.quadruped.joints.neck.measured, [0, 0.58, 0.19], 1e-9)
  && Math.abs(CALIBRATION_TABLE.quadruped.joints.neck.errorMm - 276.6) < 0.05,
  JSON.stringify(CALIBRATION_TABLE.quadruped.joints.neck));
check('C: correctPlacement moves the quad ratio neck [0,0.52,0.46] to the GT [0,0.58,0.19] at H=0.8125',
  approx(correctPlacement('quadruped', 'neck', [0, 0.52, 0.46], 0.8125), [0, 0.58, 0.19], 1e-3),
  JSON.stringify(correctPlacement('quadruped', 'neck', [0, 0.52, 0.46], 0.8125)));
{
  const quad = placeJoints(makeQuadLandmarks());
  const by = byName(quad.joints);
  check('C: place quadruped — Neck is the measured neck landmark (direct)',
    approx(by.get('Neck').position, [0, 0.384, 0.276], 1e-6) && by.get('Neck').source === 'measured',
    `Neck=${JSON.stringify(by.get('Neck').position)}`);
}

// ---------- D) thigh ----------
check('D: chibi thighL GT is [0.1,0.46,0.03] (ratio error 64 mm)',
  approx(CALIBRATION_TABLE.chibi.joints.thighL.measured, [0.1, 0.46, 0.03], 1e-9)
  && Math.abs(CALIBRATION_TABLE.chibi.joints.thighL.errorMm - 64) < 0.05,
  JSON.stringify(CALIBRATION_TABLE.chibi.joints.thighL));
{
  const chibi = placeJoints(makeChibiLandmarks());
  const by = byName(chibi.joints);
  check('D: place chibi — Thigh_L is the hip landmark directly ([0.1,0.46,0.03])',
    approx(by.get('Thigh_L').position, [0.1, 0.46, 0.03], 1e-6) && by.get('Thigh_L').source === 'measured',
    `Thigh_L=${JSON.stringify(by.get('Thigh_L').position)}`);
}

// ---------- E) standard elbow/wrist — CHƯA ĐO ĐƯỢC ----------
check('E: standard foreArm/hand are NOT calibration rows (chưa đo được — no arms-down Mixamo file found 2026-12-01)',
  !('foreArmL' in CALIBRATION_TABLE.standard.joints) && !('handL' in CALIBRATION_TABLE.standard.joints)
  && !('foreArmR' in CALIBRATION_TABLE.standard.joints) && !('handR' in CALIBRATION_TABLE.standard.joints),
  'foreArm/hand absent from joints');
check('E: standard foreArm/hand ARE recorded in `excluded` with the real T-pose values (foreArm 313.7 mm, hand 640.2 mm)',
  CALIBRATION_TABLE.standard.excluded
  && Math.abs(CALIBRATION_TABLE.standard.excluded.foreArmL.errorMm - 313.7) < 0.05
  && Math.abs(CALIBRATION_TABLE.standard.excluded.handL.errorMm - 640.2) < 0.05
  && approx(CALIBRATION_TABLE.standard.excluded.foreArmL.measured, [0.43, 1.4409, -0.0555], 1e-9)
  && approx(CALIBRATION_TABLE.standard.excluded.handL.measured, [0.7133, 1.4409, -0.0555], 1e-9),
  `foreArmL err=${CALIBRATION_TABLE.standard.excluded?.foreArmL?.errorMm} handL err=${CALIBRATION_TABLE.standard.excluded?.handL?.errorMm}`);
check('E: excluded rows say why (T-pose source, does not transfer to arms-down)',
  ['foreArmL', 'foreArmR', 'handL', 'handR'].every((r) =>
    /T-pose source/.test(CALIBRATION_TABLE.standard.excluded[r].excludedReason)
    && /does not transfer/.test(CALIBRATION_TABLE.standard.excluded[r].excludedReason)),
  CALIBRATION_TABLE.standard.excluded.foreArmL.excludedReason);
check('E: no correction is ever applied for an excluded joint (errorMm null, placement unchanged)',
  calibrationErrorMm('standard', 'foreArmL') === null
  && calibrationErrorMm('standard', 'handR') === null
  && approx(correctPlacement('standard', 'foreArmL', [0.3618, 1.1398, 0], 1.8092), [0.3618, 1.1398, 0], 1e-9)
  && approx(correctPlacement('standard', 'handL', [0.398, 0.8865, 0], 1.8092), [0.398, 0.8865, 0], 1e-9),
  `foreArmL err=${calibrationErrorMm('standard', 'foreArmL')}`);

// ---------- F) excluded rows are internally consistent (generated, not hand-typed) ----------
{
  const ex = CALIBRATION_TABLE.standard.excluded;
  const heightM = CALIBRATION_TABLE.standard.heightM;
  let consistent = true, bad = [];
  for (const [role, row] of Object.entries(ex)) {
    if (Math.abs(distMm(row.measured, row.predicted) - row.errorMm) > 0.15) { consistent = false; bad.push(role + ':errorMm'); }
    if (!row.correctionFrac.every((v, i) => Math.abs(v - row.correction[i] / heightM) < 5e-5)) { consistent = false; bad.push(role + ':correctionFrac'); }
  }
  check('F: excluded errorMm recomputes from measured/predicted and correctionFrac from correction/heightM',
    consistent, bad.length ? 'mismatch: ' + bad.join(', ') : '4/4 rows consistent');
  check('F: CALIBRATION_VERSION is 1.1.0 (POSROT)',
    CALIBRATION_VERSION === '1.1.0', CALIBRATION_VERSION);
  check('F: standard notes record that elbow/wrist remain unmeasured (not yet measured)',
    /remain unmeasured/.test(CALIBRATION_TABLE.standard.notes)
    && /not yet measured/.test(CALIBRATION_TABLE.standard.notes),
    CALIBRATION_TABLE.standard.notes.slice(-120));
}

// ---------- G) i18n AUTOGEN-POSROT keys ----------
{
  const keys = ['posrotShoulderBall', 'posrotClavicleRatio', 'posrotNeckQuad', 'posrotStandardUnmeasured', 'posrotExcludedTrap'];
  const ok = keys.every((k) => typeof t('vi', k) === 'string' && t('vi', k).length > 5
    && typeof t('en', k) === 'string' && t('en', k).length > 5);
  check('G: all 5 AUTOGEN-POSROT i18n keys resolve in vi + en',
    ok, keys.map((k) => `${k}=${t('vi', k).slice(0, 20)}…`).join(' | '));
  check('G: vi posrotStandardUnmeasured says "chưa đo được"',
    t('vi', 'posrotStandardUnmeasured').includes('chưa đo được'),
    t('vi', 'posrotStandardUnmeasured'));
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail > 0) { console.log('failures: ' + failures.join(' | ')); process.exitCode = 1; }
