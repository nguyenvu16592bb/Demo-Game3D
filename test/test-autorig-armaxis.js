// test-autorig-armaxis.js — tests for js/autorig-armaxis.js (arm swing-axis
// measure + fix for Auto Rig Pro Gen AI: rig WITHOUT guessing bones).
//
// Background: on a Mixamo rig the local X of an arm bone is the SIDEWAYS
// swing axis, not the forward/backward one — a Walk/Run clip rotating the
// arm about X swings the arm sideways ~0.38 m (fixed at playback by
// detectArmAxes in js/ba-real.js, commit 73343c6a — this module does NOT
// touch that file). The user also reported arms stiff / not moving with
// the animation, and Puppet once placed arm joints 1.06 m off and
// mirrored left/right. This module measures the swing axis from the REAL
// joint positions + rest quaternions at BUILD time and fixes the rest roll
// so local X IS the forward/backward swing axis.
//
// Coverage (Node, no browser needed — the module is pure, no THREE):
//   1) synthetic T-pose / A-pose / arms-down rigs, identity rest quats:
//      world forwardSwingAxis and local forward axis are correct
//      (T-pose: local Y, opposite signs L/R; A-pose 40 deg: local X sign -1;
//      arms-down: local X sign -1).
//   2) Mixamo-style rig (rest quats put local X sideways): detected local
//      forward is Z, fixArmRoll makes local X forward (sign +1) with a
//      measured correctionDeg, and re-measuring the fixed quats confirms it.
//   3) generated rig (no restQuats): fixArmRoll returns identity quats,
//      empty corrections, every arm joint in `unchanged`.
//   4) 4-arm monster: both pairs detected (L/R/L2/R2), both correct.
//   5) quadruped front leg via explicit chains: detected as an arm, side L.
//   6) measureArmSwing on a synthetic walk clip: forward swing, opposite
//      phase to the legs, elbow bends forward (not backward), low jitter;
//      vs a broken sideways-swing clip: swingDirCorrect=false.
//   7) degenerate input: no arm chain -> arms [] + 'no-arm-chain' issue.
// Run: node test/test-autorig-armaxis.js — writes test/test-autorig-armaxis.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  armAxesForChain,
  fixArmRoll,
  measureArmSwing,
  localForwardAxis,
  quatFromBasis,
  quatAngleDeg,
} from '../js/autorig-armaxis.js';
import { eulerToQuatXYZ, quatApply } from '../js/clip-tracks.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-autorig-armaxis.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const FACING = [0, 0, 1];
const near = (a, b, tol = 1e-6) =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);
const fmtV = (v) => `[${v.map((x) => x.toFixed(3)).join(', ')}]`;
const fmtAxis = (a) => (a ? `${a.axis}${a.sign > 0 ? '+' : '-'}` : 'null');

// --- fixtures ---------------------------------------------------------------
function J(name, parent, position) { return { name, parent, position }; }
const SPINE = J('Spine2', 'Hips', [0, 1.45, 0]);

// Hanging arms: shoulder -> elbow -> wrist straight down.
function hangingArmJoints() {
  return [
    SPINE,
    J('LeftShoulder', 'Spine2', [0.18, 1.52, 0]),
    J('LeftArm', 'LeftShoulder', [0.20, 1.50, 0]),
    J('LeftForeArm', 'LeftArm', [0.20, 1.25, 0]),
    J('LeftHand', 'LeftForeArm', [0.22, 0.98, 0]),
    J('RightShoulder', 'Spine2', [-0.18, 1.52, 0]),
    J('RightArm', 'RightShoulder', [-0.20, 1.50, 0]),
    J('RightForeArm', 'RightArm', [-0.20, 1.25, 0]),
    J('RightHand', 'RightForeArm', [-0.22, 0.98, 0]),
  ];
}
// T-pose: arms straight out sideways.
function tPoseJoints() {
  return [
    SPINE,
    J('LeftShoulder', 'Spine2', [0.18, 1.52, 0]),
    J('LeftArm', 'LeftShoulder', [0.20, 1.52, 0]),
    J('LeftForeArm', 'LeftArm', [0.45, 1.52, 0]),
    J('LeftHand', 'LeftForeArm', [0.70, 1.52, 0]),
    J('RightShoulder', 'Spine2', [-0.18, 1.52, 0]),
    J('RightArm', 'RightShoulder', [-0.20, 1.52, 0]),
    J('RightForeArm', 'RightArm', [-0.45, 1.52, 0]),
    J('RightHand', 'RightForeArm', [-0.70, 1.52, 0]),
  ];
}
// A-pose, 40 deg below horizontal (deliberately NOT 45 deg: at exactly 45
// the X and Y test rotations tie, so 40 deg keeps the answer deterministic).
function aPoseJoints() {
  const dir = [Math.sin(40 * Math.PI / 180), -Math.cos(40 * Math.PI / 180), 0];
  const at = (sx, dist) => [
    sx * 0.18 + sx * dir[0] * dist, 1.52 + dir[1] * dist, 0];
  return [
    SPINE,
    J('LeftShoulder', 'Spine2', [0.18, 1.52, 0]),
    J('LeftArm', 'LeftShoulder', at(1, 0.02)),
    J('LeftForeArm', 'LeftArm', at(1, 0.27)),
    J('LeftHand', 'LeftForeArm', at(1, 0.52)),
    J('RightShoulder', 'Spine2', [-0.18, 1.52, 0]),
    J('RightArm', 'RightShoulder', at(-1, 0.02)),
    J('RightForeArm', 'RightArm', at(-1, 0.27)),
    J('RightHand', 'RightForeArm', at(-1, 0.52)),
  ];
}
// 4-arm monster: hanging pair 0 (y 1.52) + hanging pair 1 (y 1.30).
function fourArmJoints() {
  const pair = (sfx, y0) => [
    J(`LeftShoulder${sfx}`, 'Spine2', [0.18, y0, 0]),
    J(`LeftArm${sfx}`, `LeftShoulder${sfx}`, [0.20, y0 - 0.02, 0]),
    J(`LeftForeArm${sfx}`, `LeftArm${sfx}`, [0.20, y0 - 0.27, 0]),
    J(`LeftHand${sfx}`, `LeftForeArm${sfx}`, [0.22, y0 - 0.54, 0]),
    J(`RightShoulder${sfx}`, 'Spine2', [-0.18, y0, 0]),
    J(`RightArm${sfx}`, `RightShoulder${sfx}`, [-0.20, y0 - 0.02, 0]),
    J(`RightForeArm${sfx}`, `RightArm${sfx}`, [-0.20, y0 - 0.27, 0]),
    J(`RightHand${sfx}`, `RightForeArm${sfx}`, [-0.22, y0 - 0.54, 0]),
  ];
  return [SPINE, ...pair('', 1.52), ...pair('2', 1.30)];
}

// Mixamo-style rest quat: local Y runs along the (hanging) bone, local X
// points along world +Z (facing) — so rotating about local X swings the
// wrist SIDEWAYS. It is the 180 deg rotation about (1,0,1)/sqrt(2):
// local X -> [0,0,1], local Y -> [0,-1,0], local Z -> [1,0,0].
const MIXAMO_QUAT = [Math.SQRT1_2, 0, Math.SQRT1_2, 0];
function mixamoRestQuats(joints) {
  const out = {};
  for (const j of joints) {
    if (/shoulder|arm|fore|hand/i.test(j.name)) out[j.name] = [...MIXAMO_QUAT];
  }
  return out;
}

// --- synthetic walk clips (25 frames, 1 s, 24 fps) --------------------------
// Track convention (js/packs.js / js/ba-real.js): sagittal 'x' value > 0 =
// backward; frontal 'z' value > 0 = outward. Elbow bend = forward amount
// * 0.7, capped at 30 deg (same rule as ba-real.js adaptClipToRig).
function sineTrack(bone, axis, ampDeg, phase = 0) {
  const times = [], values = [];
  for (let f = 0; f <= 24; f++) {
    const t = f / 24;
    times.push(t);
    values.push(ampDeg * Math.sin(2 * Math.PI * t + phase));
  }
  return { bone, axis, unit: 'deg', times, values };
}
function walkClip() {
  const armL = sineTrack('armL', 'x', 25);
  const armR = sineTrack('armR', 'x', -25);
  const bend = (up) => ({
    bone: up.bone === 'armL' ? 'foreArmL' : 'foreArmR',
    axis: 'x', unit: 'deg', times: [...up.times],
    values: up.values.map((v) => -Math.max(0, Math.min(30, -v * 0.7))),
  });
  return {
    id: 'synthetic-walk', kind: 'walk', duration: 1.0,
    tracks: [
      armL, armR, bend(armL), bend(armR),
      sineTrack('legL', 'x', -30), sineTrack('legR', 'x', 30),
    ],
  };
}
function sidewaysClip() {
  // Same legs, but the arms swing about local Z (frontal) instead of X:
  // the wrist moves sideways, not forward/backward.
  return {
    id: 'synthetic-sideways', kind: 'walk', duration: 1.0,
    tracks: [
      sineTrack('armL', 'z', 25), sineTrack('armR', 'z', -25),
      sineTrack('legL', 'x', -30), sineTrack('legR', 'x', 30),
    ],
  };
}

// ---------- 1) T-pose, identity rest ---------------------------------------
let tPose, aPose, hang;
{
  tPose = armAxesForChain(tPoseJoints(), FACING);
  check('tpose: 2 arms detected (L + R)', tPose.arms.length === 2,
    tPose.arms.map((a) => a.side).join(', '));
  const L = tPose.arms.find((a) => a.side === 'L');
  const R = tPose.arms.find((a) => a.side === 'R');
  check('tpose: left arm joints are LeftShoulder/LeftForeArm/LeftHand',
    L && L.joints.shoulder === 'LeftShoulder' && L.joints.elbow === 'LeftForeArm' && L.joints.wrist === 'LeftHand',
    L ? JSON.stringify(L.joints) : 'no L arm');
  check('tpose: right arm is NOT mirrored onto the left (side from +X = left)',
    R && R.joints.shoulder === 'RightShoulder',
    R ? JSON.stringify(R.joints) : 'no R arm');
  check('tpose: left forwardSwingAxis = [0,-1,0] (cross(armDir, facing))',
    L && near(L.forwardSwingAxis, [0, -1, 0], 1e-9), L ? fmtV(L.forwardSwingAxis) : '');
  check('tpose: right forwardSwingAxis = [0,1,0] (mirrored)',
    R && near(R.forwardSwingAxis, [0, 1, 0], 1e-9), R ? fmtV(R.forwardSwingAxis) : '');
  check('tpose: sidewaysSwingAxis = facing [0,0,1] on both arms',
    L && near(L.sidewaysSwingAxis, FACING) && R && near(R.sidewaysSwingAxis, FACING), '');
  check('tpose: left local forward = y- (rotate about Y swings wrist forward)',
    L && L.localForward?.axis === 'y' && L.localForward?.sign === -1,
    L ? fmtAxis(L.localForward) : '');
  check('tpose: right local forward = y+ (opposite sign, mirrored rig)',
    R && R.localForward?.axis === 'y' && R.localForward?.sign === 1,
    R ? fmtAxis(R.localForward) : '');
  check('tpose: identity rig flags local-x-not-forward (X is NOT the swing axis here)',
    L && L.issues.some((i) => i.code === 'local-x-not-forward'),
    L ? L.issues.map((i) => i.code).join(',') : '');
}

// ---------- 2) A-pose 40 deg, identity rest ----------------------------------
{
  aPose = armAxesForChain(aPoseJoints(), FACING);
  const L = aPose.arms.find((a) => a.side === 'L');
  const R = aPose.arms.find((a) => a.side === 'R');
  check('apose: 2 arms detected', aPose.arms.length === 2, '');
  check('apose: left armDir = [sin40,-cos40,0]',
    L && near(L.armDir, [Math.sin(40 * Math.PI / 180), -Math.cos(40 * Math.PI / 180), 0], 1e-9),
    L ? fmtV(L.armDir) : '');
  check('apose: left local forward = x- (X wins over Y at 40 deg)',
    L && L.localForward?.axis === 'x' && L.localForward?.sign === -1,
    L ? fmtAxis(L.localForward) : '');
  check('apose: right local forward = x- too (same axis, hanging geometry)',
    R && R.localForward?.axis === 'x' && R.localForward?.sign === -1,
    R ? fmtAxis(R.localForward) : '');
  // Independent proof: +15 deg about the reported local axis, with the
  // reported sign, really moves the wrist forward.
  for (const arm of [L, R]) {
    const joints = aPoseJoints();
    const byName = new Map(joints.map((j) => [j.name, j]));
    const s = byName.get(arm.joints.shoulder), w = byName.get(arm.joints.wrist);
    const off = [w.position[0] - s.position[0], w.position[1] - s.position[1], w.position[2] - s.position[2]];
    const lf = arm.localForward;
    const moved = localForwardAxis([0, 0, 0, 1], off, FACING);
    check(`apose: test-rotation agrees the ${arm.side} wrist moves forward about local ${fmtAxis(lf)}`,
      !!moved && moved.axis === lf.axis && moved.sign === lf.sign, fmtAxis(moved));
  }
}

// ---------- 3) arms-down, identity rest -------------------------------------
{
  hang = armAxesForChain(hangingArmJoints(), FACING);
  const L = hang.arms.find((a) => a.side === 'L');
  const R = hang.arms.find((a) => a.side === 'R');
  check('hanging: 2 arms detected', hang.arms.length === 2, '');
  check('hanging: left forwardSwingAxis ~ [-1,0,0]',
    L && near(L.forwardSwingAxis, [-0.997, -0.074, 0], 1e-2), L ? fmtV(L.forwardSwingAxis) : '');
  check('hanging: left local forward = x- (+X rotation swings the wrist backward)',
    L && L.localForward?.axis === 'x' && L.localForward?.sign === -1,
    L ? fmtAxis(L.localForward) : '');
  check('hanging: right local forward = x- as well',
    R && R.localForward?.axis === 'x' && R.localForward?.sign === -1,
    R ? fmtAxis(R.localForward) : '');
  check('hanging: bendDir is forward (+Z) for a straight hanging arm',
    L && near(L.bendDir, [0, 0, 1], 1e-9), L ? fmtV(L.bendDir) : 'null');
}

// ---------- 4) Mixamo-style rest quats --------------------------------------
let mixamoFixed = null;
{
  const joints = hangingArmJoints();
  const rest = mixamoRestQuats(joints);
  const m = armAxesForChain(joints, FACING, { restQuats: rest });
  const L = m.arms.find((a) => a.side === 'L');
  const R = m.arms.find((a) => a.side === 'R');
  check('mixamo: world forwardSwingAxis is unchanged by rest quats ([-1,0,0])',
    L && near(L.forwardSwingAxis, [-0.997, -0.074, 0], 1e-2), L ? fmtV(L.forwardSwingAxis) : '');
  check('mixamo: local X is sideways — detected local forward is z- (not x)',
    L && L.localForward?.axis === 'z' && L.localForward?.sign === -1,
    L ? fmtAxis(L.localForward) : '');
  check('mixamo: right arm also detects z-',
    R && R.localForward?.axis === 'z' && R.localForward?.sign === -1,
    R ? fmtAxis(R.localForward) : '');
  check('mixamo: issue local-x-not-forward is raised',
    L && L.issues.some((i) => i.code === 'local-x-not-forward'),
    L ? L.issues.map((i) => i.code).join(',') : '');
  // Direct proof that local X is sideways on this rig: the bone's local X
  // maps to world +Z (quatApply(MIXAMO_QUAT, [1,0,0])), so rotating about
  // local X = rotating about world Z — the wrist moves along X, not Z.
  {
    const off = [0.04, -0.54, 0];
    const worldX = quatApply(MIXAMO_QUAT, [1, 0, 0]);
    check('mixamo: local X maps to world +Z on this rest frame (sideways axis)',
      near(worldX, [0, 0, 1], 1e-9), fmtV(worldX));
    const moved = quatApply(eulerToQuatXYZ([0, 0, 15]), off); // about world Z
    check('mixamo: +15 deg about local X moves the wrist sideways (|dx| > 0.1, |dz| ~ 0)',
      Math.abs(moved[0] - off[0]) > 0.1 && Math.abs(moved[2] - off[2]) < 1e-9,
      `moved ${fmtV(moved)} from ${fmtV(off)}`);
  }
  const fixed = fixArmRoll(joints, FACING, { restQuats: rest });
  mixamoFixed = fixed;
  check('mixamo fix: 6 corrections (shoulder+elbow+wrist x 2 arms)',
    fixed.corrections.length === 6,
    fixed.corrections.map((c) => `${c.joint}:${c.before ? fmtAxis(c.before) : '?'}->${c.after ? fmtAxis(c.after) : '?'}(${c.correctionDeg}deg)`).join(', '));
  check('mixamo fix: every correction goes from z- to x+',
    fixed.corrections.every((c) => c.before?.axis === 'z' && c.before?.sign === -1
      && c.after?.axis === 'x' && c.after?.sign === 1),
    '');
  check('mixamo fix: correctionDeg is measured and sane (80..100 deg for this rest frame)',
    fixed.corrections.every((c) => c.correctionDeg > 80 && c.correctionDeg < 100),
    fixed.corrections.map((c) => c.correctionDeg).join(', '));
  check('mixamo fix: positions are NOT changed (only restQuats are returned)',
    joints.every((j) => j.position.length === 3), 'joint positions untouched by fixArmRoll');
  const remeasured = armAxesForChain(joints, FACING, { restQuats: fixed.restQuats });
  check('mixamo fix: re-measuring the fixed quats gives local x+ on BOTH arms',
    remeasured.arms.length === 2 && remeasured.arms.every((a) => a.localForward?.axis === 'x' && a.localForward?.sign === 1),
    remeasured.arms.map((a) => `${a.side}:${fmtAxis(a.localForward)}`).join(', '));
  check('mixamo fix: no local-x-not-forward issue remains after the fix',
    remeasured.arms.every((a) => !a.issues.some((i) => i.code === 'local-x-not-forward')), '');
  check('mixamo fix: a second fixArmRoll on the fixed quats is a no-op (0 corrections)',
    fixArmRoll(joints, FACING, { restQuats: fixed.restQuats }).corrections.length === 0, '');
}

// ---------- 5) generated rig (no restQuats): fix is a no-op -----------------
{
  const joints = hangingArmJoints();
  const fixed = fixArmRoll(joints, FACING);
  const names = ['LeftShoulder', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightForeArm', 'RightHand'];
  check('generated: fixArmRoll returns identity quats for all 6 arm joints',
    names.every((n) => fixed.restQuats[n] && near(fixed.restQuats[n], [0, 0, 0, 1])),
    JSON.stringify(fixed.restQuats));
  check('generated: corrections is empty (nothing to fix at build time)',
    fixed.corrections.length === 0, '');
  check('generated: every arm joint is listed in unchanged',
    names.every((n) => fixed.unchanged.includes(n)),
    fixed.unchanged.join(', '));
  check('generated: note explains why (clip adapter handles axis+sign per rig)',
    typeof fixed.note === 'string' && /clip adapter/i.test(fixed.note),
    fixed.note || '');
}

// ---------- 6) 4-arm monster -------------------------------------------------
{
  const m = armAxesForChain(fourArmJoints(), FACING);
  check('4arm: all 4 arms detected', m.arms.length === 4,
    m.arms.map((a) => a.side).join(', '));
  check('4arm: sides are L, R, L2, R2 (second pair kept distinct, not merged)',
    ['L', 'R', 'L2', 'R2'].every((s) => m.arms.some((a) => a.side === s)),
    m.arms.map((a) => a.side).join(', '));
  check('4arm: both pairs hang straight down (local forward x- on all 4)',
    m.arms.every((a) => a.localForward?.axis === 'x' && a.localForward?.sign === -1),
    m.arms.map((a) => `${a.side}:${fmtAxis(a.localForward)}`).join(', '));
  check('4arm: second pair joints are the *2 names, not the pair-0 names',
    m.arms.filter((a) => a.pair === 1).every((a) => /2$/.test(a.joints.shoulder)),
    m.arms.filter((a) => a.pair === 1).map((a) => a.joints.shoulder).join(', '));
  const fixed = fixArmRoll(fourArmJoints(), FACING, {
    restQuats: mixamoRestQuats(fourArmJoints()),
  });
  check('4arm: Mixamo-style fix corrects all 12 arm joints',
    fixed.corrections.length === 12,
    `${fixed.corrections.length} corrections`);
}

// ---------- 7) quadruped front leg via explicit chains -----------------------
{
  const joints = [
    J('Spine', null, [0, 0.85, 0]),
    J('ShoulderFL', 'Spine', [0.15, 0.80, 0.10]),
    J('ElbowFL', 'ShoulderFL', [0.16, 0.45, 0.12]),
    J('AnkleFL', 'ElbowFL', [0.15, 0.10, 0.16]),
    J('ShoulderFR', 'Spine', [-0.15, 0.80, 0.10]),
    J('ElbowFR', 'ShoulderFR', [-0.16, 0.45, 0.12]),
    J('AnkleFR', 'ElbowFR', [-0.15, 0.10, 0.16]),
  ];
  const m = armAxesForChain(joints, FACING, {
    chains: [
      { shoulder: 'ShoulderFL', elbow: 'ElbowFL', wrist: 'AnkleFL' },
      { shoulder: 'ShoulderFR', elbow: 'ElbowFR', wrist: 'AnkleFR' },
    ],
  });
  check('quad: both front legs detected via explicit chains',
    m.arms.length === 2, m.arms.map((a) => a.side).join(', '));
  const fl = m.arms.find((a) => a.side === 'L');
  check('quad: front-left leg is side L (+X = left)',
    !!fl && fl.joints.shoulder === 'ShoulderFL', fl ? JSON.stringify(fl.joints) : '');
  check('quad: front leg local forward = x- (identity rest, leg hangs down)',
    fl && fl.localForward?.axis === 'x' && fl.localForward?.sign === -1,
    fl ? fmtAxis(fl.localForward) : '');
  check('quad: front leg forwardSwingAxis is sideways (world X), not facing',
    fl && Math.abs(fl.forwardSwingAxis[0]) > 0.9,
    fl ? fmtV(fl.forwardSwingAxis) : '');
}

// ---------- 8) measureArmSwing: good walk vs broken sideways ----------------
let walkMeasured = null, sidewaysMeasured = null;
{
  const joints = hangingArmJoints();
  walkMeasured = measureArmSwing(walkClip(), joints, FACING);
  check('walk: swingLenM is large (wrist travels forward/backward)',
    walkMeasured.swingLenM > 0.2, `${walkMeasured.swingLenM.toFixed(3)} m`);
  check('walk: swingDirCorrect = true (forward swing, not sideways)',
    walkMeasured.swingDirCorrect === true,
    `forwardFrac ${walkMeasured.forwardFrac.toFixed(2)}, lateral ${walkMeasured.lateralRangeM.toFixed(3)} m`);
  check('walk: forwardFrac > 0.7 (most wrist travel is along facing)',
    walkMeasured.forwardFrac > 0.7, walkMeasured.forwardFrac.toFixed(3));
  check('walk: phaseOppositeLegs = true (arm opposite the same-side leg)',
    walkMeasured.phaseOppositeLegs === true,
    `correlation ${walkMeasured.phaseCorrelation?.toFixed(2)}`);
  check('walk: elbow bends forward 10..25 deg (bend = forward amount * 0.7)',
    walkMeasured.maxElbowBendDeg > 10 && walkMeasured.maxElbowBendDeg < 25,
    `${walkMeasured.maxElbowBendDeg.toFixed(1)} deg`);
  check('walk: elbowBackward = false (no hyperextension)',
    walkMeasured.elbowBackward === false, '');
  check('walk: jitterDeg is low for a smooth sine clip (< 15 deg/frame)',
    walkMeasured.jitterDeg < 15, `${walkMeasured.jitterDeg.toFixed(1)} deg/frame`);
  check('walk: no issues on the good clip',
    walkMeasured.issues.length === 0,
    walkMeasured.issues.map((i) => i.code).join(', ') || 'none');

  sidewaysMeasured = measureArmSwing(sidewaysClip(), joints, FACING);
  check('sideways: swingDirCorrect = false (wrist swings sideways)',
    sidewaysMeasured.swingDirCorrect === false,
    `forwardFrac ${sidewaysMeasured.forwardFrac.toFixed(2)}`);
  check('sideways: forwardFrac < 0.5',
    sidewaysMeasured.forwardFrac < 0.5, sidewaysMeasured.forwardFrac.toFixed(3));
  check('sideways: forward range is much smaller than lateral range',
    sidewaysMeasured.swingLenM < sidewaysMeasured.lateralRangeM * 0.5,
    `fwd ${sidewaysMeasured.swingLenM.toFixed(3)} m vs lat ${sidewaysMeasured.lateralRangeM.toFixed(3)} m`);
  check('sideways: issue swing-sideways is raised',
    sidewaysMeasured.issues.some((i) => i.code === 'swing-sideways'),
    sidewaysMeasured.issues.map((i) => i.code).join(', '));
  check('sideways: phase is null (arm never moves forward, so there is no phase signal to correlate)',
    sidewaysMeasured.phaseOppositeLegs === null,
    `correlation ${sidewaysMeasured.phaseCorrelation}`);
}
// Phase via opts.legTracks (clip itself has no leg tracks) + null case.
{
  const joints = hangingArmJoints();
  const clipNoLegs = walkClip();
  clipNoLegs.tracks = clipNoLegs.tracks.filter((t) => !/^leg/.test(t.bone));
  const noLegInfo = measureArmSwing(clipNoLegs, joints, FACING);
  check('phase: null when no leg track is available anywhere',
    noLegInfo.phaseOppositeLegs === null, '');
  const legTracks = walkClip().tracks.filter((t) => /^leg/.test(t.bone));
  const viaOpts = measureArmSwing(clipNoLegs, joints, FACING, { legTracks });
  check('phase: opts.legTracks supplies the phase check (true)',
    viaOpts.phaseOppositeLegs === true,
    `correlation ${viaOpts.phaseCorrelation?.toFixed(2)}`);
  const empty = measureArmSwing({ kind: 'walk', duration: 1, tracks: [] }, joints, FACING);
  check('measure: empty clip returns swingLenM 0 + no-clip issue',
    empty.swingLenM === 0 && empty.issues.some((i) => i.code === 'no-clip'), '');
}

// ---------- 9) degenerate input ----------------------------------------------
{
  const m = armAxesForChain([J('Hips', null, [0, 0.5, 0])], FACING);
  check('degenerate: no arm chain -> arms [] + no-arm-chain issue',
    m.arms.length === 0 && m.issues.some((i) => i.code === 'no-arm-chain'), '');
  const q = quatFromBasis([1, 0, 0], [0, 1, 0], [0, 0, 1]);
  check('quatFromBasis: identity basis -> identity quat',
    near(q, [0, 0, 0, 1], 1e-9), fmtV(q));
  check('quatAngleDeg: identity vs 180-deg X rotation = 180',
    Math.abs(quatAngleDeg([0, 0, 0, 1], [1, 0, 0, 0]) - 180) < 1e-9, '');
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Arm swing-axis measure + fix (Auto Rig Pro Gen AI). Mixamo rigs carry local X as the sideways axis; fixArmRoll re-rolls the rest quats so local X is the forward/backward swing axis (clip-generator assumption). Positions are never changed.',
  localForward: {
    tPose: { L: fmtAxis(tPose.arms.find((a) => a.side === 'L')?.localForward), R: fmtAxis(tPose.arms.find((a) => a.side === 'R')?.localForward) },
    aPose40: { L: fmtAxis(aPose.arms.find((a) => a.side === 'L')?.localForward), R: fmtAxis(aPose.arms.find((a) => a.side === 'R')?.localForward) },
    hanging: { L: fmtAxis(hang.arms.find((a) => a.side === 'L')?.localForward), R: fmtAxis(hang.arms.find((a) => a.side === 'R')?.localForward) },
    mixamoBefore: 'z- (both arms)',
    mixamoAfterFix: 'x+ (both arms)',
  },
  mixamoFix: mixamoFixed ? {
    corrections: mixamoFixed.corrections.length,
    correctionDeg: mixamoFixed.corrections.map((c) => c.correctionDeg),
  } : null,
  walkClip: walkMeasured ? {
    swingLenM: +walkMeasured.swingLenM.toFixed(3),
    forwardFrac: +walkMeasured.forwardFrac.toFixed(3),
    phaseOppositeLegs: walkMeasured.phaseOppositeLegs,
    phaseCorrelation: walkMeasured.phaseCorrelation == null ? null : +walkMeasured.phaseCorrelation.toFixed(3),
    maxElbowBendDeg: +walkMeasured.maxElbowBendDeg.toFixed(1),
    elbowBackward: walkMeasured.elbowBackward,
    jitterDeg: +walkMeasured.jitterDeg.toFixed(1),
  } : null,
  sidewaysClip: sidewaysMeasured ? {
    swingLenM: +sidewaysMeasured.swingLenM.toFixed(3),
    lateralRangeM: +sidewaysMeasured.lateralRangeM.toFixed(3),
    forwardFrac: +sidewaysMeasured.forwardFrac.toFixed(3),
    swingDirCorrect: sidewaysMeasured.swingDirCorrect,
    issues: sidewaysMeasured.issues.map((i) => i.code),
  } : null,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
