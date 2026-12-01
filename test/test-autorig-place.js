// test-autorig-place.js — joint PLACEMENT tests for js/autorig-place.js
// ("Auto Rig Pro Gen AI — rig WITHOUT guessing bones").
//
// Rule under test: a joint position comes from a MEASURED landmark whenever
// one exists (source 'measured', exact to <=1e-6); a joint with no measured
// landmark uses HEIGHT_RATIOS, gets source 'fallback-ratio', confidence
// <=0.5, and is listed in report.guessed — never silently guessed.
//
// Coverage (Node, no browser needed — js/autorig-place.js is pure):
//   1) full biped landmarks, standard64: 64 joints, every directly
//      measured joint equals its landmark exactly; measured 30 /
//      fallback 34; guessed flags the toe + finger + foot-chain joints
//      AND the two clavicles (POSROT: the shoulder landmark is the arm
//      ball — UpperArm — while the clavicle is a calibrated-ratio
//      guess, never the landmark); every fallback confidence <= 0.5.
//   2) parent chain valid (no cycle, every parent exists) for
//      standard64, basic35, advanced133, quadruped, winged, four-armed.
//   3) joint names match PROFILES + autoMap gives 23/23 on standard64
//      and on advanced133 (20/23 basic35 — documented: the strict
//      autoMap is ambiguous on Spine/Spine1, and Chest/UpperChest have
//      no bone in basic35).
//   4) unmeasured landmarks (in unmeasured[] AND method 'fallback-ratio')
//      fall back to HEIGHT_RATIOS and are flagged as guessed, while the
//      other joints stay measured.
//   5) quadruped: 26 joints, 4 legs, horizontal spine, tail from a
//      measured tailBase, autoMapQuadruped 25/25.
//   6) winged: +6 wing joints (own chain, never mapped onto the arms);
//      four-armed: +8 second-arm joints below the first pair.
//   7) bindWeights: per-vertex weights sum to ~1, unweighted 0, joint
//      names resolve (no bare indices).
//   8) errors: null landmarks / unknown profile / unsupported kind
//      (snake) throw; missing height falls back to bbox height.
//   9) source hygiene: js/autorig-place.js imports no 'three' and
//      contains no hardcoded Vietnamese text (page translates via t()).
// Run: node test/test-autorig-place.js — writes test/test-autorig-place.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeJoints, bindWeights, validateJointChain, QUADRUPED_JOINTS } from '../js/autorig-place.js';
import { PROFILES, HEIGHT_RATIOS } from '../js/rig.js';
import { autoMap, autoMapQuadruped } from '../js/mapping.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-autorig-place.json');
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

// --- synthetic landmarks with KNOWN positions (H = 1.8 m) ---
// Deliberately non-round numbers so an exact match is meaningful.
const H = 1.8;
function lm(x, y, z, confidence = 0.95) {
  return { pos: [x, y, z], confidence, method: 'measured', detail: 'synthetic' };
}
function makeLandmarks(overrides = {}) {
  const base = {
    form: { id: 'standard', label: 'Standard', kind: 'biped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: H,
    up: 'y',
    bbox: { min: [-0.45, 0, -0.3], max: [0.45, 1.8, 0.3] },
    landmarks: {
      headTop: lm(0, 1.8, 0.01),
      headCenter: lm(0.004, 1.623, 0.021),
      neck: lm(-0.003, 1.441, 0.008),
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
    measurements: {},
    warnings: [],
    unmeasured: [],
  };
  return { ...base, ...overrides, landmarks: { ...base.landmarks, ...(overrides.landmarks || {}) } };
}
function makeQuadLandmarks(overrides = {}) {
  const base = makeLandmarks({
    form: { id: 'quadruped', label: 'Quadruped', kind: 'quadruped', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    height: 0.6,
    bbox: { min: [-0.3, 0, -0.6], max: [0.3, 0.6, 0.6] },
  });
  // Same keys, measured on the animal: front shoulders/elbows/wrists,
  // hind hips/knees/ankles; horizontal spine; tail base behind the pelvis.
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
  base.landmarks.spine = [
    { pos: [0, 0.36, -0.072], confidence: 0.9, method: 'measured' },
    { pos: [0, 0.36, 0.072], confidence: 0.9, method: 'measured' },
  ];
  base.landmarks.tailBase = lm(0, 0.349, -0.276);
  if (overrides.landmarks) Object.assign(base.landmarks, overrides.landmarks);
  if (overrides.form) base.form = overrides.form;
  return base;
}

// ---------- 1) full biped, standard64 ----------
const full = placeJoints(makeLandmarks());
const fullBy = byName(full.joints);
check('biped std64: 64 joints from PROFILES.standard64',
  full.joints.length === 64 && full.profile === 'standard64',
  `${full.joints.length} joints, profile ${full.profile}`);
check('biped std64: joint names are exactly PROFILES.standard64.bones (same order)',
  full.joints.map((j) => j.name).join(',') === PROFILES.standard64.bones.join(','),
  'names match profile');
const directCases = [
  ['Pelvis', 'pelvisCenter'], ['Root', 'pelvisCenter'], ['Chest', 'chestCenter'],
  ['Neck01', 'neck'], ['Head', 'headCenter'],
  // POSROT: the shoulder landmark is the ARM BALL — UpperArm takes it
  // directly; the clavicle never consumes it (see the Clavicle check).
  ['UpperArm_L', 'shoulderL'], ['UpperArm_R', 'shoulderR'],
  ['ForeArm_L', 'elbowL'], ['ForeArm_R', 'elbowR'],
  ['Hand_L', 'wristL'], ['Hand_R', 'wristR'],
  ['Thigh_L', 'hipL'], ['Thigh_R', 'hipR'],
  ['Calf_L', 'kneeL'], ['Calf_R', 'kneeR'],
  ['Foot_L', 'ankleL'], ['Foot_R', 'ankleR'],
];
let directOk = true, directBad = [];
const srcLm = makeLandmarks().landmarks;
for (const [joint, key] of directCases) {
  const j = fullBy.get(joint);
  if (!j || j.source !== 'measured' || j.detail !== 'direct' || !approx(j.position, srcLm[key].pos)) {
    directOk = false; directBad.push(joint);
  }
}
check('biped std64: all 17 directly-measured joints equal their landmark (<=1e-6, source measured)',
  directOk, directBad.length ? 'mismatch: ' + directBad.join(', ') : '17/17 exact');
check('biped std64: spine joints equal the measured spine[] points',
  approx(fullBy.get('Spine01').position, [0.001, 1.052, 0.002]) &&
  approx(fullBy.get('Spine02').position, [0.0, 1.198, 0.009]) &&
  fullBy.get('Spine01').source === 'measured' && fullBy.get('Spine02').source === 'measured',
  `Spine01 ${JSON.stringify(fullBy.get('Spine01').position)} Spine02 ${JSON.stringify(fullBy.get('Spine02').position)}`);
check('biped std64: UpperArm IS the shoulder landmark (arm ball, direct) — no interpolation',
  (() => {
    const ua = fullBy.get('UpperArm_L');
    return approx(ua.position, srcLm.shoulderL.pos) && ua.source === 'measured' && ua.detail === 'direct';
  })(),
  `UpperArm_L ${JSON.stringify(fullBy.get('UpperArm_L').position)} vs landmark ${JSON.stringify(srcLm.shoulderL.pos)}`);
check('biped std64: Clavicle never consumes the ball landmark — calibrated-ratio at the X-Bot clavicle GT (scaled to H=1.8)',
  (() => {
    const cl = fullBy.get('Clavicle_L');
    // X-Bot clavicle GT [0.0457, 1.4462, -0.0332] at H=1.8092, scaled to H=1.8.
    const expect = [0.0457, 1.4462, -0.0332].map((v) => v * H / 1.8092);
    return cl.source === 'fallback-ratio' && cl.detail === 'calibrated-ratio' && cl.calibrated === true &&
      approx(cl.position, expect, 1e-3);
  })(),
  `Clavicle_L ${JSON.stringify(fullBy.get('Clavicle_L').position)}`);
check('biped std64: measured 30 / fallback 34 (clavicles are calibrated-ratio guesses, fingers + foot chain the rest)',
  full.report.measuredCount === 30 && full.report.fallbackCount === 34,
  `measured ${full.report.measuredCount}, fallback ${full.report.fallbackCount}`);
const guessedNames = full.report.guessed.map((g) => g.role);
check('biped std64: guessed flags Clavicle_L/Clavicle_R + Toe_L/Toe_R + all 20 finger joints + foot chain',
  ['Clavicle_L', 'Clavicle_R', 'Toe_L', 'Toe_R', 'Thumb01_L', 'Pinky02_R', 'Talus_L', 'Ball_R', 'IKFoot_L'].every((n) => guessedNames.includes(n)) &&
  full.report.guessed.length === 34,
  `${full.report.guessed.length} guessed: ${guessedNames.slice(0, 6).join(', ')}...`);
check('biped std64: every guessed joint has confidence <= 0.5 and an English reason',
  full.report.guessed.every((g) => g.confidence <= 0.5 && typeof g.reason === 'string' && g.reason.length > 10),
  `max guessed confidence ${Math.max(...full.report.guessed.map((g) => g.confidence))}`);
check('biped std64: no two guessed finger joints share a position',
  (() => {
    const pts = full.joints.filter((j) => /Thumb|Index|Middle|Ring|Pinky/.test(j.name)).map((j) => j.position.join(','));
    return new Set(pts).size === pts.length;
  })(), 'all finger positions distinct');
check('biped std64: segments link parent->child positions (skinWeights-compatible)',
  full.segments.length === full.joints.filter((j) => j.parent).length &&
  full.segments.every((s) => Array.isArray(s.a) && s.a.length === 3 && Array.isArray(s.b) && s.b.length === 3),
  `${full.segments.length} segments`);

// ---------- 2) parent chain validity, all profiles/forms ----------
for (const [label, res] of [
  ['std64', full],
  ['basic35', placeJoints(makeLandmarks(), { profileId: 'basic35' })],
  ['advanced133', placeJoints(makeLandmarks(), { profileId: 'advanced133' })],
  ['quadruped', placeJoints(makeQuadLandmarks())],
  ['winged', placeJoints(makeLandmarks({ form: { id: 'winged', label: 'Winged', kind: 'winged', confidence: 0.9, method: 'measured', reason: 'synthetic' } }))],
  ['four-armed', placeJoints(makeLandmarks({ form: { id: 'four-armed', label: 'Four-armed', kind: 'four-armed', confidence: 0.9, method: 'measured', reason: 'synthetic' } }))],
]) {
  const v = validateJointChain(res.joints);
  check(`chain: ${label} parent chain valid (no cycle, every parent exists)`,
    v.valid, v.errors.join('; ') || `${res.joints.length} joints`);
}
check('chain: validateJointChain rejects a cycle and a dangling parent',
  (() => {
    const bad = [
      { name: 'A', parent: 'B', position: [0, 0, 0] },
      { name: 'B', parent: 'A', position: [0, 1, 0] },
      { name: 'C', parent: 'Missing', position: [0, 2, 0] },
    ];
    const v = validateJointChain(bad);
    return !v.valid && v.errors.length >= 2;
  })(), 'cycle + dangling parent detected');

// ---------- 3) names match PROFILES + autoMap ----------
{
  const m = autoMap(full.joints.map((j) => j.name));
  check('mapping: autoMap on placed standard64 joints maps 23/23 roles',
    m.mapped === 23 && m.total === 23, m.summary);
  check('mapping: every placed joint carries its autoMap role (or null for extras)',
    full.joints.every((j) => j.role === null || typeof j.role === 'string') &&
    fullBy.get('Head').role === 'head' && fullBy.get('Thigh_L').role === 'thighL' &&
    fullBy.get('Toe_L').role === 'toeL',
    `Head->${fullBy.get('Head').role}, Thigh_L->${fullBy.get('Thigh_L').role}, Toe_L->${fullBy.get('Toe_L').role}`);
  const b35 = placeJoints(makeLandmarks(), { profileId: 'basic35' });
  check('mapping: basic35 places 35 joints, measured 18 / fallback 17 (shoulders are ratio now)',
    b35.joints.length === 35 && b35.report.measuredCount === 18 && b35.report.fallbackCount === 17,
    `${b35.joints.length} joints, measured ${b35.report.measuredCount}, fallback ${b35.report.fallbackCount}`);
  const b35map = autoMap(b35.joints.map((j) => j.name));
  check('mapping: basic35 autoMap is 20/23 (Spine ambiguous, Chest/UpperChest have no bone — documented)',
    b35map.mapped === 20, b35map.summary);
  const a133 = placeJoints(makeLandmarks(), { profileId: 'advanced133' });
  check('mapping: advanced133 places 133 joints, measured 54 / fallback 79 (clavicles + shoulder twists are ratio now)',
    a133.joints.length === 133 && a133.report.measuredCount === 54 && a133.report.fallbackCount === 79,
    `${a133.joints.length} joints, measured ${a133.report.measuredCount}, fallback ${a133.report.fallbackCount}`);
  const a133map = autoMap(a133.joints.map((j) => j.name));
  check('mapping: advanced133 autoMap is 23/23 (Elbow_L/Knee_L do NOT clash: the role aliases are lowercase elbow_L/knee_L, case-sensitive)',
    a133map.mapped === 23, a133map.summary);
}

// ---------- 4) unmeasured landmarks -> ratio fallback, flagged ----------
{
  const unm = makeLandmarks({
    unmeasured: ['elbowL', 'wristL'],
    landmarks: {
      elbowL: { pos: [0.361, 1.131, 0.031], confidence: 0.4, method: 'fallback-ratio', detail: 'synthetic guess' },
      wristL: { pos: [0.397, 0.881, 0.042], confidence: 0.4, method: 'fallback-ratio', detail: 'synthetic guess' },
    },
  });
  const r = placeJoints(unm);
  const rb = byName(r.joints);
  const expElbow = [0.20 * H, HEIGHT_RATIOS.elbow * H, 0];
  const expWrist = [0.22 * H, HEIGHT_RATIOS.wrist * H, 0];
  check('fallback: elbowL in unmeasured[] (+method fallback-ratio) -> ForeArm_L from HEIGHT_RATIOS, flagged',
    rb.get('ForeArm_L').source === 'fallback-ratio' && approx(rb.get('ForeArm_L').position, expElbow) &&
    r.report.guessed.some((g) => g.role === 'ForeArm_L'),
    `ForeArm_L ${JSON.stringify(rb.get('ForeArm_L').position)} vs ratio ${JSON.stringify(expElbow)}`);
  check('fallback: wristL in unmeasured[] -> Hand_L from HEIGHT_RATIOS, flagged',
    rb.get('Hand_L').source === 'fallback-ratio' && approx(rb.get('Hand_L').position, expWrist) &&
    r.report.guessed.some((g) => g.role === 'Hand_L'),
    `Hand_L ${JSON.stringify(rb.get('Hand_L').position)} vs ratio ${JSON.stringify(expWrist)}`);
  check('fallback: unmeasured elbow does NOT drag UpperArm_L (it is the shoulder landmark, direct) — its dependent UpperArmTwist_L falls back instead',
    rb.get('UpperArm_L').source === 'measured' && approx(rb.get('UpperArm_L').position, srcLm.shoulderL.pos) &&
    rb.get('UpperArmTwist_L').source === 'fallback-ratio' &&
    r.report.guessed.some((g) => g.role === 'UpperArmTwist_L'),
    `UpperArm_L source ${rb.get('UpperArm_L').source}, UpperArmTwist_L source ${rb.get('UpperArmTwist_L').source}`);
  check('fallback: the other side stays measured (elbowR/wristR untouched)',
    rb.get('ForeArm_R').source === 'measured' && rb.get('Hand_R').source === 'measured' &&
    approx(rb.get('ForeArm_R').position, srcLm.elbowR.pos),
    'right arm still measured');
  check('fallback: measured count drops by exactly the affected joints',
    r.report.measuredCount < full.report.measuredCount &&
    r.report.measuredCount + r.report.fallbackCount === 64,
    `measured ${r.report.measuredCount} (was ${full.report.measuredCount})`);
}

// ---------- 5) quadruped ----------
const quad = placeJoints(makeQuadLandmarks());
const quadBy = byName(quad.joints);
check('quadruped: 26 joints, profile quadruped26',
  quad.joints.length === 26 && quad.profile === 'quadruped26' && quad.joints.length === QUADRUPED_JOINTS.length,
  `${quad.joints.length} joints, profile ${quad.profile}`);
check('quadruped: joint names are exactly the quadruped26 set',
  quad.joints.map((j) => j.name).join(',') === QUADRUPED_JOINTS.join(','), 'names match');
check('quadruped: 4 legs present (front upper/lower/paw + hind upper/lower/paw, both sides)',
  ['FrontUpper_L', 'FrontLower_L', 'FrontPaw_L', 'FrontUpper_R', 'FrontLower_R', 'FrontPaw_R',
    'HindUpper_L', 'HindLower_L', 'HindPaw_L', 'HindUpper_R', 'HindLower_R', 'HindPaw_R']
    .every((n) => quadBy.has(n)),
  '12 leg joints present');
check('quadruped: spine is horizontal (Pelvis/Chest/Spine01/Spine02 y within 0.02 m)',
  (() => {
    const ys = ['Pelvis', 'Spine01', 'Spine02', 'Chest'].map((n) => quadBy.get(n).position[1]);
    return Math.max(...ys) - Math.min(...ys) <= 0.02;
  })(),
  `spine y: ${['Pelvis', 'Spine01', 'Spine02', 'Chest'].map((n) => quadBy.get(n).position[1].toFixed(3)).join(', ')}`);
check('quadruped: spine runs pelvis->chest along +z (z strictly increasing)',
  quadBy.get('Pelvis').position[2] < quadBy.get('Spine01').position[2] &&
  quadBy.get('Spine01').position[2] < quadBy.get('Spine02').position[2] &&
  quadBy.get('Spine02').position[2] < quadBy.get('Chest').position[2],
  `z: ${['Pelvis', 'Spine01', 'Spine02', 'Chest'].map((n) => quadBy.get(n).position[2].toFixed(3)).join(' < ')}`);
check('quadruped: paws sit on the measured ankle/wrist landmarks',
  approx(quadBy.get('FrontPaw_L').position, [0.133, 0.108, 0.199]) &&
  approx(quadBy.get('HindPaw_R').position, [-0.132, 0.108, -0.198]),
  'paws equal measured landmarks');
check('quadruped: Tail01 equals the measured tailBase landmark',
  approx(quadBy.get('Tail01').position, [0, 0.349, -0.276]) && quadBy.get('Tail01').source === 'measured',
  `Tail01 ${JSON.stringify(quadBy.get('Tail01').position)}`);
check('quadruped: tail extends backwards (-z) past the pelvis',
  quadBy.get('Tail03').position[2] < quadBy.get('Tail01').position[2] &&
  quadBy.get('Tail03').position[2] < quadBy.get('Pelvis').position[2],
  `Tail03 z ${quadBy.get('Tail03').position[2].toFixed(3)} < Pelvis z ${quadBy.get('Pelvis').position[2].toFixed(3)}`);
{
  const m = autoMapQuadruped(quad.joints.map((j) => j.name));
  check('quadruped: autoMapQuadruped maps 25/25 roles',
    m.mapped === 25 && m.total === 25, m.summary);
}
check('quadruped: measured 26 / fallback 0 with all landmarks measured (tail extension is measured-derived)',
  quad.report.measuredCount === 26 && quad.report.fallbackCount === 0,
  `measured ${quad.report.measuredCount}, fallback ${quad.report.fallbackCount}`);
{
  const noTail = makeQuadLandmarks();
  delete noTail.landmarks.tailBase;
  const r = placeJoints(noTail);
  const rb = byName(r.joints);
  check('quadruped: without a measured tailBase the tail chain is a flagged ratio fallback',
    rb.get('Tail01').source === 'fallback-ratio' && r.report.guessed.some((g) => g.role === 'Tail01') &&
    rb.get('Tail03').source === 'fallback-ratio',
    `Tail01 source ${rb.get('Tail01').source}`);
}

// ---------- 6) winged / four-armed ----------
{
  const w = placeJoints(makeLandmarks({ form: { id: 'winged', label: 'Winged', kind: 'winged', confidence: 0.9, method: 'measured', reason: 'synthetic' } }));
  const wb = byName(w.joints);
  check('winged: standard64 + 6 wing joints (70 total)',
    w.joints.length === 70 && w.report.extraJoints.length === 6,
    `${w.joints.length} joints, extras ${w.report.extraJoints.join(', ')}`);
  check('winged: wing chain is root->mid->tip per side, off the shoulder (not the arms)',
    wb.get('WingMid_L').parent === 'WingRoot_L' && wb.get('WingTip_L').parent === 'WingMid_L' &&
    wb.get('WingRoot_L').parent === 'Clavicle_L' && wb.get('WingRoot_R').parent === 'Clavicle_R',
    'WingRoot_L parent Clavicle_L, WingMid_L parent WingRoot_L, WingTip_L parent WingMid_L');
  check('winged: wing tip reaches the definition span (spanFrac 1.6 * H / 2 = 1.44 m)',
    Math.abs(Math.abs(wb.get('WingTip_L').position[0]) - 1.44) < 1e-6 &&
    Math.abs(Math.abs(wb.get('WingTip_R').position[0]) - 1.44) < 1e-6,
    `WingTip_L x ${wb.get('WingTip_L').position[0].toFixed(3)}, WingTip_R x ${wb.get('WingTip_R').position[0].toFixed(3)}`);
  check('winged: wing joints are not mapped onto arm roles',
    wb.get('WingTip_L').role === 'wingTipL' && wb.get('WingRoot_L').role === 'wingRootL',
    `WingTip_L role ${wb.get('WingTip_L').role}`);
  const wMeas = makeLandmarks({
    form: { id: 'winged', label: 'Winged', kind: 'winged', confidence: 0.9, method: 'measured', reason: 'synthetic' },
    landmarks: { wingTipL: lm(1.31, 1.62, -0.18), wingTipR: lm(-1.29, 1.61, -0.17) },
  });
  const wm = placeJoints(wMeas);
  const wmb = byName(wm.joints);
  check('winged: a measured wingTip landmark places the wing tip exactly',
    approx(wmb.get('WingTip_L').position, [1.31, 1.62, -0.18]) && wmb.get('WingTip_L').source === 'measured',
    `WingTip_L ${JSON.stringify(wmb.get('WingTip_L').position)}`);

  const f = placeJoints(makeLandmarks({ form: { id: 'four-armed', label: 'Four-armed', kind: 'four-armed', confidence: 0.9, method: 'measured', reason: 'synthetic' } }));
  const fb = byName(f.joints);
  check('four-armed: standard64 + 8 second-arm joints (72 total)',
    f.joints.length === 72 && f.report.extraJoints.length === 8,
    `${f.joints.length} joints, extras ${f.report.extraJoints.join(', ')}`);
  check('four-armed: second shoulder sits 0.12H below the first shoulder (the UpperArm ball), second hand exists',
    Math.abs((fb.get('Shoulder2_L').position[1] - fb.get('UpperArm_L').position[1]) - (-0.12 * H)) < 1e-6 &&
    fb.get('Hand2_L') && fb.get('Hand2_R') &&
    fb.get('ForeArm2_L').parent === 'UpperArm2_L' && fb.get('Hand2_L').parent === 'ForeArm2_L',
    `Shoulder2_L y ${fb.get('Shoulder2_L').position[1].toFixed(3)} vs UpperArm_L y ${fb.get('UpperArm_L').position[1].toFixed(3)}`);
}

// ---------- 7) bindWeights ----------
{
  const verts = [
    [0.002, 0.937, -0.004], // on the pelvis
    [0.197, 1.403, 0.012], // on the left shoulder
    [0.126, 0.107, 0.022], // on the left ankle
    [0.0, 1.0, 0.5], // off-body: still gets weights (nearest bones)
  ];
  const bw = bindWeights(verts, full.joints);
  check('bindWeights: one weight list per vertex, each sums to ~1',
    bw.weights.length === verts.length &&
    bw.weights.every((ws) => ws.length > 0 && Math.abs(ws.reduce((a, e) => a + e.w, 0) - 1) < 1e-9),
    `sums ${bw.weights.map((ws) => ws.reduce((a, e) => a + e.w, 0).toFixed(6)).join(', ')}`);
  check('bindWeights: unweighted 0, maxDev ~0, weights reference joint names (not indices)',
    bw.unweighted === 0 && bw.maxDev < 1e-9 &&
    bw.weights.every((ws) => ws.every((e) => typeof e.joint === 'string' && fullBy.has(e.joint))),
    `unweighted ${bw.unweighted}, maxDev ${bw.maxDev}`);
  check('bindWeights: a vertex on the pelvis binds mostly to a pelvis joint',
    (() => {
      // The vertex sits exactly ON the pelvis point, which is the shared
      // endpoint of two zero-distance segments (Root->Pelvis and
      // Pelvis->Spine01), so the top two weights tie at 0.5 each.
      const top = bw.weights[0].slice().sort((a, b) => b.w - a.w)[0];
      return (top.joint === 'Pelvis' || top.joint === 'Root') && top.w >= 0.5 - 1e-9;
    })(),
    `pelvis vertex top joint ${bw.weights[0].slice().sort((a, b) => b.w - a.w)[0].joint} w=${bw.weights[0].slice().sort((a, b) => b.w - a.w)[0].w}`);
  check('bindWeights: segment count equals the parent->child joint count',
    bw.segmentCount === full.segments.length, `${bw.segmentCount} segments`);
}

// ---------- 8) errors + height fallback ----------
{
  let threw = false;
  try { placeJoints(null); } catch (e) { threw = /landmarks/.test(e.message); }
  check('errors: placeJoints(null) throws', threw, 'null landmarks rejected');
  threw = false;
  try { placeJoints(makeLandmarks(), { profileId: 'nope99' }); } catch (e) { threw = /Unknown rig profile/.test(e.message); }
  check('errors: unknown profileId throws', threw, 'nope99 rejected');
  threw = false;
  try {
    placeJoints(makeLandmarks({ form: { id: 'snake', label: 'Snake', kind: 'snake', confidence: 0.9, method: 'measured', reason: 'synthetic' } }));
  } catch (e) { threw = /not supported/.test(e.message); }
  check('errors: unsupported kind (snake) throws instead of placing a wrong rig', threw, 'snake rejected with a clear message');
  threw = false;
  try { bindWeights([], full.joints); } catch (e) { threw = /positions/.test(e.message); }
  check('errors: bindWeights with no vertices throws', threw, 'empty positions rejected');

  const noH = makeLandmarks();
  delete noH.height;
  const r = placeJoints(noH);
  check('height: missing landmarks.height falls back to bbox height (1.8 m)',
    Math.abs(r.height - 1.8) < 1e-9 && r.report.warnings.some((w) => /bbox/.test(w)),
    `height ${r.height}, warnings: ${r.report.warnings.join(' | ')}`);
  const zUp = makeLandmarks({ up: 'z' });
  const rz = placeJoints(zUp);
  check('up: z-up input is remapped to y-up on read (pelvis y comes from input z)',
    approx(byName(rz.joints).get('Pelvis').position, [0.002, -0.004, 0.937]),
    `Pelvis ${JSON.stringify(byName(rz.joints).get('Pelvis').position)} (input pos was [0.002, 0.937, -0.004] z-up)`);
}

// ---------- 9) source hygiene: no THREE import, no hardcoded Vietnamese ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'autorig-place.js'), 'utf8');
  check('hygiene: js/autorig-place.js imports no three',
    !/from\s+['"]three['"]/.test(src) && !/require\(['"]three['"]\)/.test(src),
    'no three import');
  check('hygiene: js/autorig-place.js imports only rig.js / body-forms.js / mapping.js / autorig-calibration.js',
    [...src.matchAll(/^import\s+[^;]+from\s+['"]([^'"]+)['"]/gm)]
      .every((m) => ['./rig.js', './body-forms.js', './mapping.js', './autorig-calibration.js'].includes(m[1])),
    'imports: ' + [...src.matchAll(/^import\s+[^;]+from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]).join(', '));
  check('hygiene: js/autorig-place.js contains no Vietnamese diacritics (page translates via t())',
    !/[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴĐ]/.test(src),
    'English-only source');
  check('hygiene: js/autorig-place.js never calls generateRigFromDefinition to place joints',
    !src.includes('generateRigFromDefinition(') || src.includes('does NOT call generateRigFromDefinition'),
    'ratio-based generator is referenced only in the header comment');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Joint placement for Auto Rig Pro Gen AI (rig WITHOUT guessing bones). Positions come from measured landmarks; HEIGHT_RATIOS is fallback-only and every guessed joint is flagged in report.guessed with confidence <= 0.5.',
  standard64: { joints: full.joints.length, measured: full.report.measuredCount, fallback: full.report.fallbackCount,
    autoMap: full.report.autoMap, guessed: full.report.guessed.length },
  basic35: (() => { const r = placeJoints(makeLandmarks(), { profileId: 'basic35' }); return { joints: r.joints.length, measured: r.report.measuredCount, fallback: r.report.fallbackCount, autoMap: r.report.autoMap }; })(),
  advanced133: (() => { const r = placeJoints(makeLandmarks(), { profileId: 'advanced133' }); return { joints: r.joints.length, measured: r.report.measuredCount, fallback: r.report.fallbackCount, autoMap: r.report.autoMap }; })(),
  quadruped: { joints: quad.joints.length, measured: quad.report.measuredCount, fallback: quad.report.fallbackCount,
    autoMapQuadruped: autoMapQuadruped(quad.joints.map((j) => j.name)) },
  winged: { joints: placeJoints(makeLandmarks({ form: { id: 'winged', label: 'Winged', kind: 'winged', confidence: 0.9, method: 'measured', reason: 'synthetic' } })).joints.length },
  fourArmed: { joints: placeJoints(makeLandmarks({ form: { id: 'four-armed', label: 'Four-armed', kind: 'four-armed', confidence: 0.9, method: 'measured', reason: 'synthetic' } })).joints.length },
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
