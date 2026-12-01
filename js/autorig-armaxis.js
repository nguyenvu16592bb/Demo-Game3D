// autorig-armaxis.js — ARM SWING-AXIS measure + fix for "Auto Rig Pro Gen AI
// — rig WITHOUT guessing bones" (pure, no THREE, no DOM; runs in Node and in
// the browser on the same plain-data input).
//
// Background (do not re-discover, code to it): on a Mixamo rig the local X
// of an arm bone is the SIDEWAYS swing axis, not the forward/backward one —
// a Walk/Run clip rotating the arm about X swings the arm sideways ~0.38 m
// (fixed at playback time by detectArmAxes in js/ba-real.js — this module
// does NOT touch that file, it only produces compatible output). The user
// also reported arms stiff / not moving with the animation, and Puppet once
// placed arm joints 1.06 m off and mirrored left/right. So this module
// measures the swing axis from the REAL joint positions + rest quaternions
// at BUILD time, and fixes the rest roll so local X IS the forward/backward
// swing axis — the exact assumption the clip generator makes (rotate the
// arm about X = swing forward/backward).
//
// Coordinate frame (same as js/rig.js): +X = character's left, +Y = up,
// +Z = forward (facing). `facing` is the body-forward unit vector.
//
// restQuats: { jointName: [x, y, z, w] } — the bone's WORLD orientation at
// rest (imported rigs: Mixamo / UniRig / AccuRIG). null = generated rig:
// local axes ARE world axes, so the local forward axis follows directly
// from the joint positions. Positions are NEVER changed — fixArmRoll only
// rewrites rest quaternions.
//
// Read-only imports: js/clip-tracks.js (quaternion + track math only).
// This module measures + fixes AXES only; it never edits clips.

import {
  quatMultiply,
  quatInverse,
  quatApply,
  quatToEulerXYZ,
  eulerToQuatXYZ,
  sampleTrackAt,
} from './clip-tracks.js';

// ---------------------------------------------------------------------------
// Small vector helpers (plain arrays, no allocation games needed here).
// ---------------------------------------------------------------------------
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const vnorm = (a) => {
  const l = vlen(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};
const IDENTITY_QUAT = [0, 0, 0, 1];
const AXES = ['x', 'y', 'z'];
const AXIS_VEC = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

// Rotation matrix (columns = local axes expressed in world) -> quaternion.
// Standard trace method; the basis is orthonormal by construction.
export function quatFromBasis(xAxis, yAxis, zAxis) {
  const m00 = xAxis[0], m10 = xAxis[1], m20 = xAxis[2];
  const m01 = yAxis[0], m11 = yAxis[1], m21 = yAxis[2];
  const m02 = zAxis[0], m12 = zAxis[1], m22 = zAxis[2];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

// Angle (deg) between two unit quaternions (double-cover aware).
export function quatAngleDeg(a, b) {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI;
}

function normaliseFacing(facing) {
  const f = facing && facing.length === 3 ? vnorm(facing) : null;
  return f || [0, 0, 1];
}

// ---------------------------------------------------------------------------
// Arm-chain discovery.
// ---------------------------------------------------------------------------
// Name patterns (case-insensitive): Shoulder*/Clavicle*, UpperArm*,
// ForeArm*/LowerArm*, Hand*/Wrist*. Second pair (4-arm monsters):
// Shoulder2*/UpperArm2* (a '2' in the name). Mixamo names
// (LeftShoulder/LeftArm/LeftForeArm/LeftHand), Standard 64
// (Clavicle_L/UpperArm_L/ForeArm_L/Hand_L) and generated names all match.
// Side: Left/_L prefix/suffix (or +X position) = 'L', Right/_R = 'R';
// the second pair is reported as 'L2'/'R2' with pair: 1.
// Quadruped front legs take an explicit chains list from the caller
// (shoulder = front shoulder, elbow = front elbow, wrist = front ankle).
function classifyJointName(name) {
  const lower = String(name).toLowerCase();
  let role = null;
  if (/shoulder|clavicle/.test(lower)) role = 'shoulder';
  else if (/forearm|lowerarm|lower_arm|fore_arm/.test(lower)) role = 'forearm';
  else if (/hand|wrist|palm/.test(lower)) role = 'hand';
  // Any remaining 'arm' is the upper arm (LeftArm, UpperArm_L, armL,
  // LeftArm2 ...). ForeArm was already claimed above, so this cannot
  // steal it. 'Elbow' is deliberately NOT a role: in Standard/Advanced
  // rigs Elbow_L is a pole target, not the forearm joint.
  else if (/arm/.test(lower)) role = 'upper';
  if (!role) return null;
  let side = null;
  if (/^left|left_|_l$|_left$|leftarm|leftshoulder|leftfore|lefthand/.test(lower)
    || /(^|_)l$/.test(lower)) side = 'L';
  else if (/^right|right_|_r$|_right$|rightarm|rightshoulder|rightfore|righthand/.test(lower)
    || /(^|_)r$/.test(lower)) side = 'R';
  // '2' marks the second arm pair (Shoulder2, UpperArm2, LeftArm2 ...).
  // Guard: never match a '2' that is part of a longer number run is
  // unnecessary — arm names carry no other digits in practice.
  const pair = /2/.test(lower) ? 1 : 0;
  return { role, side, pair };
}

function sideFromPosition(joint) {
  if (!joint || !joint.position) return null;
  if (joint.position[0] > 1e-6) return 'L'; // +X = character's left (rig.js)
  if (joint.position[0] < -1e-6) return 'R';
  return null;
}

// Find arm chains in a joints list. Explicit chains (opts.chains =
// [{shoulder, elbow, wrist}] of joint NAMES) win over name discovery.
// Returns [{ joints: {shoulder, elbow, wrist}, side, pair }].
export function findArmChains(joints, opts = {}) {
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  if (opts.chains && opts.chains.length) {
    const out = [];
    opts.chains.forEach((c, i) => {
      const s = byName.get(c.shoulder), e = byName.get(c.elbow), w = byName.get(c.wrist);
      if (!s || !e || !w) return; // incomplete explicit chain: skip, never guess
      const side = sideFromPosition(s) || (s.position && s.position[0] >= 0 ? 'L' : 'R');
      out.push({ joints: { shoulder: s.name, elbow: e.name, wrist: w.name }, side, pair: i });
    });
    return out;
  }
  // Group classified joints by (side, pair); side falls back to position.
  const groups = new Map();
  for (const j of joints || []) {
    const c = classifyJointName(j.name);
    if (!c) continue;
    const side = c.side || sideFromPosition(j) || '?';
    const key = `${side}:${c.pair}`;
    if (!groups.has(key)) groups.set(key, { side, pair: c.pair, byRole: {} });
    const g = groups.get(key);
    // First joint wins per role (a chain has exactly one of each).
    if (!g.byRole[c.role]) g.byRole[c.role] = j;
  }
  const out = [];
  for (const g of groups.values()) {
    const { byRole } = g;
    if (!byRole.shoulder || !byRole.upper || !byRole.forearm || !byRole.hand) continue;
    // Prefer the parent-linked child when the group holds a stray extra
    // joint of the same role (e.g. a twist bone classified as 'upper'):
    // walk shoulder -> child upper -> child forearm -> child hand.
    const childOf = (parentName, role) => {
      const kids = (joints || []).filter((j) => j.parent === parentName
        && classifyJointName(j.name)?.role === role);
      return kids[0] || null;
    };
    const upper = childOf(byRole.shoulder.name, 'upper') || byRole.upper;
    const forearm = childOf(upper.name, 'forearm') || byRole.forearm;
    const hand = childOf(forearm.name, 'hand') || byRole.hand;
    const sideLabel = g.pair === 1 ? `${g.side}2` : g.side;
    out.push({
      joints: { shoulder: byRole.shoulder.name, elbow: forearm.name, wrist: hand.name },
      // NOTE: the upper-arm joint is `upper.name`; the elbow JOINT is the
      // forearm joint (its position is the elbow). Kept as `elbow` in the
      // returned joints map because the API names the chain
      // shoulder -> elbow -> wrist by POSITION.
      upper: upper.name,
      side: sideLabel,
      pair: g.pair,
    });
  }
  // Deterministic order: pair 0 left, pair 0 right, pair 1 left, pair 1 right.
  const sideRank = (s) => ({ L: 0, R: 1, L2: 2, R2: 3 }[s] ?? 9);
  out.sort((a, b) => a.pair - b.pair || sideRank(a.side) - sideRank(b.side));
  return out;
}

// ---------------------------------------------------------------------------
// Test-rotation measurement: which LOCAL axis swings the wrist forward?
// ---------------------------------------------------------------------------
// Rotate the bone by +15 deg about each local axis (pure test rotation,
// exactly like detectArmAxes in js/ba-real.js: W' = W * q(+15 deg)) and
// measure how far the wrist offset moves along `facing`. Best axis =
// largest |delta . facing|; sign = direction of that movement.
// restQuat: bone WORLD quat at rest (identity when restQuats is null).
// offsetWorld: wrist position minus bone position, at rest.
export function localForwardAxis(restQuat, offsetWorld, facing) {
  const W = restQuat || IDENTITY_QUAT;
  const offLen = vlen(offsetWorld);
  if (offLen < 1e-9) return null;
  const localOff = quatApply(quatInverse(W), offsetWorld);
  let best = null;
  for (const axis of AXES) {
    const e = [0, 0, 0];
    e[AXIS_VEC[axis].findIndex((v) => v === 1)] = 15;
    const q15 = eulerToQuatXYZ(e);
    const off2 = quatApply(quatMultiply(W, q15), localOff);
    const delta = vsub(off2, offsetWorld);
    const fwd = vdot(delta, facing);
    const mag = vlen(delta);
    const ratio = mag > 1e-12 ? Math.abs(fwd) / mag : 0;
    const cand = { axis, sign: fwd >= 0 ? 1 : -1, fwdMove: fwd, ratio };
    if (!best || Math.abs(fwd) > Math.abs(best.fwdMove) + 1e-12
      || (Math.abs(Math.abs(fwd) - Math.abs(best.fwdMove)) <= 1e-12 && ratio > best.ratio)) {
      best = cand;
    }
  }
  if (!best || Math.abs(best.fwdMove) < 1e-6) return null;
  return { axis: best.axis, sign: best.sign };
}

// ---------------------------------------------------------------------------
// 1) armAxesForChain
// ---------------------------------------------------------------------------
// joints: [{name, parent, position:[x,y,z]}]
// facing: [x,y,z] body-forward unit vector.
// opts: { restQuats: {name:[x,y,z,w]} | null, chains: [{shoulder,elbow,wrist}] }
// Returns { arms: [per-arm], issues: [{code, detail}] } where each arm is:
//   { side, pair, joints: {shoulder, elbow, wrist}, upper,
//     armDir, bendDir, forwardSwingAxis, sidewaysSwingAxis,
//     localForward: {axis, sign} | null (shoulder bone),
//     perBone: { shoulder: {axis,sign}|null, elbow, wrist },
//     issues: [{code, detail}] }
export function armAxesForChain(joints, facing, opts = {}) {
  const fwd = normaliseFacing(facing);
  const issues = [];
  if (!facing || !vnorm(facing)) {
    issues.push({ code: 'facing-invalid', detail: 'facing is not a non-zero vector; defaulted to +Z' });
  }
  const restQuats = opts.restQuats || null;
  const chains = findArmChains(joints || [], opts);
  if (!chains.length) {
    issues.push({ code: 'no-arm-chain', detail: 'no shoulder->elbow->wrist chain found by name or explicit chains' });
    return { arms: [], issues };
  }
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  const arms = chains.map((chain) => {
    const armIssues = [];
    const s = byName.get(chain.joints.shoulder);
    const e = byName.get(chain.joints.elbow);
    const w = byName.get(chain.joints.wrist);
    const up = byName.get(chain.upper) || s;
    const shoulderPos = s.position, elbowPos = e.position, wristPos = w.position;
    // armDir: shoulder -> elbow (upper-arm direction). Fall back to
    // shoulder -> wrist when the elbow is coincident with the shoulder.
    let armDir = vnorm(vsub(elbowPos, shoulderPos)) || vnorm(vsub(wristPos, shoulderPos));
    if (!armDir) {
      armIssues.push({ code: 'zero-length-arm', detail: `${s.name}: shoulder, elbow and wrist coincide` });
      armDir = [0, -1, 0];
    }
    const foreDir = vnorm(vsub(wristPos, elbowPos)) || armDir;
    // bendDir: where the elbow actually points when the arm is bent at
    // rest (elbow offset from the shoulder->wrist line); for a straight
    // arm the forward direction in the plane perpendicular to the arm
    // (the direction the wrist travels when the elbow flexes).
    let bendDir = null;
    {
      const sw = vsub(wristPos, shoulderPos);
      const swLen2 = vdot(sw, sw);
      if (swLen2 > 1e-12) {
        const t = Math.max(0, Math.min(1, vdot(vsub(elbowPos, shoulderPos), sw) / swLen2));
        const closest = vadd(shoulderPos, vscale(sw, t));
        const dev = vsub(elbowPos, closest);
        const armLen = Math.sqrt(swLen2);
        if (vlen(dev) > 0.05 * armLen) bendDir = vnorm(dev);
      }
      if (!bendDir) {
        // Forward component perpendicular to the arm (unit, or null when
        // the arm points straight along facing).
        const perp = vsub(fwd, vscale(armDir, vdot(fwd, armDir)));
        bendDir = vnorm(perp);
        if (!bendDir) {
          bendDir = null;
          armIssues.push({ code: 'swing-axis-degenerate', detail: `${s.name}: arm points along facing; no forward swing axis` });
        }
      } else if (vdot(bendDir, fwd) < -0.3) {
        armIssues.push({ code: 'elbow-points-backward', detail: `${s.name}: elbow points backward (dot with facing ${vdot(bendDir, fwd).toFixed(2)})` });
      }
    }
    // forwardSwingAxis = cross(armDir, facing), normalised: rotating the
    // arm about this world axis moves the wrist along facing (verified by
    // the test-rotation below: +15 deg about it moves the wrist forward).
    let forwardSwingAxis = vnorm(vcross(armDir, fwd));
    if (!forwardSwingAxis) {
      forwardSwingAxis = [1, 0, 0];
      armIssues.push({ code: 'swing-axis-degenerate', detail: `${s.name}: cross(armDir, facing) ~ 0` });
    }
    const sidewaysSwingAxis = [...fwd];
    // Per-bone local forward axes by test rotation. Offsets are measured
    // from the REAL joint positions (chibi short arms and monster long
    // arms use the same logic — nothing is hard-coded to one length).
    const restQ = (name) => (restQuats && restQuats[name]) || IDENTITY_QUAT;
    const perBone = {};
    const boneOffsets = {
      shoulder: vsub(wristPos, shoulderPos),
      elbow: vsub(wristPos, elbowPos),
      // The wrist has no child: use the forearm direction as a proxy
      // offset (a short hand segment along the forearm).
      wrist: vscale(foreDir, 0.1),
    };
    const boneNames = { shoulder: s.name, elbow: e.name, wrist: w.name };
    for (const bone of ['shoulder', 'elbow', 'wrist']) {
      perBone[bone] = localForwardAxis(restQ(boneNames[bone]), boneOffsets[bone], fwd);
      if (!perBone[bone]) {
        armIssues.push({ code: 'local-forward-unknown', detail: `${boneNames[bone]}: no local axis moves the wrist forward (degenerate offset)` });
      }
    }
    // The shoulder bone carries the arm swing; its axis is the arm-level one.
    const localForward = perBone.shoulder;
    if (localForward && localForward.axis !== 'x') {
      armIssues.push({
        code: 'local-x-not-forward',
        detail: `${s.name}: local ${localForward.axis} (sign ${localForward.sign > 0 ? '+' : '-'}) swings forward, not local X — a clip rotating about X swings sideways`,
      });
    }
    return {
      side: chain.side,
      pair: chain.pair,
      joints: { shoulder: s.name, elbow: e.name, wrist: w.name },
      upper: up.name,
      armDir,
      bendDir,
      forwardSwingAxis,
      sidewaysSwingAxis,
      localForward,
      perBone,
      issues: armIssues,
    };
  });
  return { arms, issues };
}

// ---------------------------------------------------------------------------
// 2) fixArmRoll
// ---------------------------------------------------------------------------
// Returns { restQuats, corrections, unchanged, note }.
// New rest quats make local X of every arm bone the forward/backward
// swing axis (world forwardSwingAxis) and local Y run along the bone —
// exactly what the clip generator assumes (rotate about X = swing
// forward/backward). Joint positions are NOT changed.
// Generated rigs (no restQuats passed): local axes already ARE world axes
// and the playback layer (ba-real.js detectArmAxes) adapts clips per rig,
// so there is nothing to fix at build time — identity quats are returned
// with empty corrections and every arm joint listed in `unchanged`.
// (A sign-only flip, e.g. hanging arms where +X swings backward, is a
// clip-sign matter, not a rest-roll matter; the clip adapter handles it.)
export function fixArmRoll(joints, facing, opts = {}) {
  const fwd = normaliseFacing(facing);
  const measured = armAxesForChain(joints, facing, opts);
  const armJointNames = [];
  for (const a of measured.arms) {
    armJointNames.push(a.joints.shoulder, a.joints.elbow, a.joints.wrist);
  }
  if (!opts.restQuats) {
    const restQuats = {};
    for (const n of armJointNames) restQuats[n] = [...IDENTITY_QUAT];
    return {
      restQuats,
      corrections: [],
      unchanged: [...armJointNames],
      note: 'generated rig (no restQuats): local axes are world axes; the clip adapter (ba-real.js detectArmAxes) handles axis+sign per rig, so no rest-roll fix is applied at build time.',
    };
  }
  const restQuats = { ...opts.restQuats };
  const corrections = [];
  const unchanged = [];
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  for (const arm of measured.arms) {
    // Per-bone target frame: Y = bone direction, X = forward swing axis
    // (cross(boneDir, facing)), Z = X x Y (right-handed).
    const boneDirs = {
      shoulder: vnorm(vsub(byName.get(arm.joints.elbow).position, byName.get(arm.joints.shoulder).position)),
      elbow: vnorm(vsub(byName.get(arm.joints.wrist).position, byName.get(arm.joints.elbow).position)),
      wrist: vnorm(vsub(byName.get(arm.joints.wrist).position, byName.get(arm.joints.elbow).position)),
    };
    for (const bone of ['shoulder', 'elbow', 'wrist']) {
      const jointName = arm.joints[bone];
      const boneDir = boneDirs[bone];
      const before = arm.perBone[bone];
      if (!boneDir) {
        unchanged.push(jointName);
        continue;
      }
      const xAxis = vnorm(vcross(boneDir, fwd));
      if (!xAxis) {
        // Bone points along facing: no well-defined swing axis; keep it.
        unchanged.push(jointName);
        continue;
      }
      const yAxis = boneDir;
      const zAxis = vnorm(vcross(xAxis, yAxis));
      const target = quatFromBasis(xAxis, yAxis, zAxis);
      const oldQ = opts.restQuats[jointName] || IDENTITY_QUAT;
      // Measure `after` with the same test rotation, never assume it.
      const offsets = {
        shoulder: vsub(byName.get(arm.joints.wrist).position, byName.get(arm.joints.shoulder).position),
        elbow: vsub(byName.get(arm.joints.wrist).position, byName.get(arm.joints.elbow).position),
        wrist: vscale(boneDir, 0.1),
      };
      const after = localForwardAxis(target, offsets[bone], fwd);
      const correctionDeg = quatAngleDeg(oldQ, target);
      if (correctionDeg < 0.5) {
        unchanged.push(jointName);
        restQuats[jointName] = target;
        continue;
      }
      restQuats[jointName] = target;
      corrections.push({
        joint: jointName,
        before: before ? { axis: before.axis, sign: before.sign } : null,
        after: after ? { axis: after.axis, sign: after.sign } : null,
        correctionDeg: +correctionDeg.toFixed(2),
      });
    }
  }
  return { restQuats, corrections, unchanged };
}

// ---------------------------------------------------------------------------
// 3) measureArmSwing
// ---------------------------------------------------------------------------
// Measures a procedural clip on the real arm chains with a small FK
// (sampleTrackAt + rest quats), in metres / degrees — no hard-coded arm
// length, so chibi short arms and monster long arms measure the same way.
// Track bone keys: the joint NAME itself, or the role keys the clip
// generator uses (armL/armR = UPPER-ARM bone, foreArmL/foreArmR = elbow,
// legL/legR = thigh, for phase). opts: { restQuats, legTracks, chains }.
// legTracks: explicit [{bone, axis, unit, times, values}] used for the
// phase check when the clip itself carries no leg tracks.
// FK ROOT (AUTOGEN-POSROT 2026-12-01): the rotating bone for the armL/R
// track is the UPPER-ARM joint (arm.upper — LeftArm / UpperArm_L), NOT
// the shoulder/clavicle joint (LeftShoulder / Clavicle_L). On identity
// rigs the two share a rest quat so the old code (shoulder as root) was
// invisible; on Mixamo/Blender rigs their rest quats differ by a large
// roll and the old FK swung the wrist sideways (~0.22 m lateral on nv2)
// and reported a phantom elbow bend. The shoulder joint position is only
// used to FIND the chain, never as the FK root.
// ELBOW BEND (same fix): maxElbowBendDeg / minSignedBendDeg are the
// CLIP-INDUCED flexion — forearm direction vs the direction it would
// have with zero elbow rotation (shoulder rotation only), signed about
// the elbow's local-X axis in world. The old code measured the TOTAL
// angle between upper-arm and forearm directions, which already includes
// the rest pose's carrying angle (22.9 deg on the generated standard64
// rig, ~44 deg on Mixamo/Blender rigs), so a straight elbow at rest
// reported minSignedBend = -restAngle and tripped 'elbow-backward' on
// every non-straight rig.
// Returns:
//   { swingLenM, lateralRangeM, swingDirCorrect, forwardFrac,
//     phaseOppositeLegs (bool|null), phaseCorrelation,
//     maxElbowBendDeg, elbowBackward, jitterDeg, issues,
//     arms: [per-arm detail] }
export function measureArmSwing(procClip, joints, facing, opts = {}) {
  const fwd = normaliseFacing(facing);
  const up = Math.abs(fwd[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const lateral = vnorm(vcross(fwd, up)) || [1, 0, 0];
  const issues = [];
  const empty = {
    swingLenM: 0, lateralRangeM: 0, swingDirCorrect: false, forwardFrac: 0,
    phaseOppositeLegs: null, phaseCorrelation: null,
    maxElbowBendDeg: 0, elbowBackward: false, jitterDeg: 0,
    issues, arms: [],
  };
  if (!procClip || !Array.isArray(procClip.tracks) || !procClip.tracks.length) {
    issues.push({ code: 'no-clip', detail: 'procClip has no tracks to measure' });
    return empty;
  }
  const measured = armAxesForChain(joints, facing, opts);
  if (!measured.arms.length) {
    issues.push({ code: 'no-arm-chain', detail: 'no arm chain found; cannot measure swing' });
    return empty;
  }
  const restQuats = opts.restQuats || null;
  const restQ = (name) => (restQuats && restQuats[name]) || IDENTITY_QUAT;
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  const tracks = procClip.tracks;
  const duration = procClip.duration || 1;

  // Track lookup: exact joint name first, then the generator role key.
  const roleKey = (arm, bone) => {
    const s = arm.side === 'L' || arm.side === 'L2' ? 'L' : 'R';
    return bone === 'shoulder' ? `arm${s}` : bone === 'elbow' ? `foreArm${s}` : null;
  };
  const boneTracks = (arm, bone) => {
    // The 'shoulder' track (role key armL/armR) drives the UPPER-ARM
    // joint, not the shoulder/clavicle joint — see the FK-root note above.
    const jointName = bone === 'shoulder' ? (arm.upper || arm.joints.shoulder) : arm.joints[bone];
    const key = roleKey(arm, bone);
    return tracks.filter((t) => t.unit !== 'm'
      && (t.bone === jointName || (key && t.bone === key)));
  };
  // Sample times: union of the arm tracks' times (falls back to 25 even
  // samples over the duration when tracks carry no times).
  const timeSet = new Set();
  for (const t of tracks) for (const tt of t.times || []) timeSet.add(tt);
  let sampleTimes = [...timeSet].sort((a, b) => a - b);
  if (sampleTimes.length < 2) {
    sampleTimes = [];
    for (let i = 0; i <= 24; i++) sampleTimes.push((i / 24) * duration);
  }
  const sampleEuler = (boneTrs, t) => {
    let ex = 0, ey = 0, ez = 0;
    for (const tr of boneTrs) {
      const v = sampleTrackAt(tr, t);
      if (tr.axis === 'x') ex = v;
      else if (tr.axis === 'y') ey = v;
      else if (tr.axis === 'z') ez = v;
    }
    return [ex, ey, ez];
  };

  const armResults = [];
  for (const arm of measured.arms) {
    // FK root = the UPPER-ARM joint (see the note above): the armL/R
    // track rotates that bone. Falls back to the shoulder joint when the
    // chain carries no separate upper joint.
    const upperName = arm.upper || arm.joints.shoulder;
    const upperJoint = byName.get(upperName);
    const sPos = upperJoint.position;
    const ePos = byName.get(arm.joints.elbow).position;
    const wPos = byName.get(arm.joints.wrist).position;
    // Viewer-faithful FK (AUTOGEN-POSROT 2026-12-01): the viewer sets
    // bone.rotation[axis] — a LOCAL Euler delta added to the bone's
    // LOCAL rest Euler — and THREE composes world = parentWorld * local.
    // So the world quat at time t is parentWorld * euler(restEulerLocal
    // + delta), NOT worldRest * euler(delta). The naive composition is
    // identical only when the local rest rotation is identity (generated
    // rigs); on Mixamo/Blender rigs the local rest Euler is large (nv2
    // LeftArm: -108.7, -81.5, -26.6 deg) and the naive FK swung the wrist
    // sideways instead of forward. Local rest quats are derived from the
    // world rest quats: localRest = parentWorld^-1 * worldRest.
    const parentName = upperJoint.parent;
    const Wp = parentName ? restQ(parentName) : IDENTITY_QUAT;
    const Wu = restQ(upperName);
    const We = restQ(arm.joints.elbow);
    const e0U = quatToEulerXYZ(quatMultiply(quatInverse(Wp), Wu));
    const e0E = quatToEulerXYZ(quatMultiply(quatInverse(Wu), We));
    // Constant local offsets (world offset expressed in the bone frame).
    const offSE = quatApply(quatInverse(Wu), vsub(ePos, sPos));
    const offEW = quatApply(quatInverse(We), vsub(wPos, ePos));
    const sTrs = boneTracks(arm, 'shoulder');
    const eTrs = boneTracks(arm, 'elbow');
    if (!sTrs.length && !eTrs.length) {
      armResults.push({ side: arm.side, pair: arm.pair, hasTrack: false, swingLenM: 0, forwardFrac: 0, maxElbowBendDeg: 0, jitterDeg: 0 });
      continue;
    }
    const swingAxis = arm.forwardSwingAxis;
    let fwdMin = Infinity, fwdMax = -Infinity, latMin = Infinity, latMax = -Infinity;
    let fwdPath = 0, latPath = 0, vertPath = 0;
    let maxBend = 0, minSignedBend = Infinity;
    let prev = null;
    const fwdSeries = [];
    let jitter = 0;
    let prevEulerS = null, prevEulerE = null;
    for (const t of sampleTimes) {
      const eS = sampleEuler(sTrs, t);
      const eE = sampleEuler(eTrs, t);
      // Per-frame angular step (deg) across the arm tracks = jitter.
      if (prevEulerS) {
        let step = 0;
        for (let i = 0; i < 3; i++) step += Math.abs(eS[i] - prevEulerS[i]) + Math.abs(eE[i] - prevEulerE[i]);
        jitter = Math.max(jitter, step);
      }
      prevEulerS = eS; prevEulerE = eE;
      const WsT = quatMultiply(Wp, eulerToQuatXYZ([e0U[0] + eS[0], e0U[1] + eS[1], e0U[2] + eS[2]]));
      const WeT = quatMultiply(WsT, eulerToQuatXYZ([e0E[0] + eE[0], e0E[1] + eE[1], e0E[2] + eE[2]]));
      const elbowT = vadd(sPos, quatApply(WsT, offSE));
      const wristT = vadd(elbowT, quatApply(WeT, offEW));
      const f = vdot(wristT, fwd), l = vdot(wristT, lateral), v = vdot(wristT, up);
      fwdMin = Math.min(fwdMin, f); fwdMax = Math.max(fwdMax, f);
      latMin = Math.min(latMin, l); latMax = Math.max(latMax, l);
      if (prev) {
        fwdPath += Math.abs(f - prev.f);
        latPath += Math.abs(l - prev.l);
        vertPath += Math.abs(v - prev.v);
      }
      prev = { f, l, v };
      fwdSeries.push(f);
      // Elbow FLEXION caused by the clip (relative to rest — see the
      // header note): forearm direction vs the direction it would have
      // with zero elbow rotation (shoulder rotation only, We0). Signed
      // about the forward swing axis (positive = flexing forward, the
      // wrist coming forward/up). At rest the flexion is exactly 0 by
      // construction, so the rest carrying angle can no longer fake a
      // hyperextension.
      const We0 = quatMultiply(WsT, eulerToQuatXYZ(e0E));
      const foreDir0 = vnorm(quatApply(We0, offEW));
      const foreDir = vnorm(quatApply(WeT, offEW));
      if (foreDir0 && foreDir) {
        const cosA = Math.max(-1, Math.min(1, vdot(foreDir0, foreDir)));
        const bend = (Math.acos(cosA) * 180) / Math.PI;
        const cr = vcross(foreDir0, foreDir);
        const sign = vlen(cr) < 1e-9 ? 1 : (vdot(cr, swingAxis) >= 0 ? 1 : -1);
        const signed = bend * sign;
        maxBend = Math.max(maxBend, signed);
        minSignedBend = Math.min(minSignedBend, signed);
      }
    }
    const totalPath = fwdPath + latPath + vertPath;
    armResults.push({
      side: arm.side, pair: arm.pair, hasTrack: true,
      swingLenM: fwdMax - fwdMin,
      lateralRangeM: latMax - latMin,
      forwardFrac: totalPath > 1e-12 ? fwdPath / totalPath : 0,
      maxElbowBendDeg: maxBend,
      minSignedBendDeg: minSignedBend === Infinity ? 0 : minSignedBend,
      jitterDeg: jitter,
      fwdSeries,
    });
  }
  // Primary arm = pair 0 with a track and the largest swing (the arm the
  // clip actually drives); fall back to the first arm with a track.
  const withTrack = armResults.filter((a) => a.hasTrack);
  const primary = withTrack.sort((a, b) => b.swingLenM - a.swingLenM)[0] || armResults[0];
  if (!primary || !primary.hasTrack) {
    issues.push({ code: 'no-arm-track', detail: 'clip has no track on any arm bone (shoulder/elbow, by joint name or armL/armR role key)' });
    return { ...empty, issues, arms: armResults };
  }
  const swingLenM = primary.swingLenM;
  const lateralRangeM = primary.lateralRangeM;
  const forwardFrac = primary.forwardFrac;
  const swingDirCorrect = forwardFrac >= 0.5 && swingLenM >= lateralRangeM;
  const maxElbowBendDeg = Math.max(...armResults.filter((a) => a.hasTrack).map((a) => a.maxElbowBendDeg));
  const elbowBackward = armResults.some((a) => a.hasTrack && a.minSignedBendDeg < -5);
  const jitterDeg = Math.max(...armResults.filter((a) => a.hasTrack).map((a) => a.jitterDeg));

  // Phase vs legs: left arm must be OPPOSITE the left leg (contralateral
  // walk: left arm forward <=> right leg forward <=> left leg backward).
  // Leg track convention (ba-real.js): x value > 0 = leg backward, so the
  // leg-forward signal is -value. Pearson correlation of the demeaned
  // arm-forward series with the leg-forward series; < -0.3 = opposite.
  let phaseOppositeLegs = null, phaseCorrelation = null;
  {
    const legTrs = (opts.legTracks && opts.legTracks.length ? opts.legTracks : tracks)
      .filter((t) => (t.bone === 'legL' || t.bone === 'legR') && t.axis === 'x' && t.unit !== 'm');
    const legL = legTrs.find((t) => t.bone === 'legL');
    if (legL && primary.fwdSeries) {
      const n = sampleTimes.length;
      const armSig = primary.fwdSeries;
      const legSig = sampleTimes.map((t) => -sampleTrackAt(legL, t));
      const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
      const ma = mean(armSig), ml = mean(legSig);
      let num = 0, da = 0, dl = 0;
      for (let i = 0; i < n; i++) {
        num += (armSig[i] - ma) * (legSig[i] - ml);
        da += (armSig[i] - ma) ** 2;
        dl += (legSig[i] - ml) ** 2;
      }
      if (da > 1e-12 && dl > 1e-12) {
        phaseCorrelation = num / Math.sqrt(da * dl);
        phaseOppositeLegs = phaseCorrelation < -0.3;
      }
    }
  }

  if (!swingDirCorrect) {
    issues.push({ code: 'swing-sideways', detail: `primary arm ${primary.side}: forward fraction ${forwardFrac.toFixed(2)} < 0.5 or forward range ${swingLenM.toFixed(3)} m < lateral range ${lateralRangeM.toFixed(3)} m — the wrist swings sideways, not forward/backward` });
  }
  if (swingLenM < 0.02) {
    issues.push({ code: 'swing-too-small', detail: `primary arm ${primary.side}: wrist forward range only ${(swingLenM * 1000).toFixed(1)} mm — arm looks stiff` });
  }
  if (elbowBackward) {
    issues.push({ code: 'elbow-backward', detail: 'elbow folds backward past straight (signed bend < -5 deg on some frame)' });
  }
  if (phaseOppositeLegs === false) {
    issues.push({ code: 'phase-same-side', detail: `arm ${primary.side} swings in phase with legL (correlation ${phaseCorrelation?.toFixed(2)}); walk needs opposite phase` });
  }
  if (jitterDeg > 15) {
    issues.push({ code: 'jitter-high', detail: `largest single-frame arm angle step ${jitterDeg.toFixed(1)} deg — clip is jittery` });
  }
  const kind = procClip.kind;
  if ((kind === 'walk' || kind === 'run' || kind === 'locomotion') && maxElbowBendDeg < 1) {
    issues.push({ code: 'elbow-stiff', detail: `walk/run clip with max elbow bend ${maxElbowBendDeg.toFixed(1)} deg — elbow never bends` });
  }
  return {
    swingLenM, lateralRangeM, swingDirCorrect, forwardFrac,
    phaseOppositeLegs, phaseCorrelation,
    maxElbowBendDeg, elbowBackward, jitterDeg,
    issues, arms: armResults,
  };
}

// ---------------------------------------------------------------------------
// 4) hingeAxisCheck — AUTOGEN-POSROT (2026-12-01)
// ---------------------------------------------------------------------------
// Hinge-axis check for every hinge joint (elbow / knee / wrist / ankle,
// both sides). Lesson from the armfix round: a hinge-axis |dot| of 0.9915
// still drifted the wrist sideways by 19.42 mm, because the lateral drift
// of a flexed segment is ~ L * sin(angle between the axes) — so the gate
// is tight on purpose:
//
//   HINGE_AXIS_MIN_DOT = 0.9995  (angle <= 1.81 deg, drift at 90 deg flex
//                                  <= 3.2% of the distal segment length)
//
// Definitions (world frame, facing = body-forward):
//   flexAxis   = normalize(cross(distalDir, facing)) — the axis a pure
//     sagittal flexion must rotate about: rotating the distal segment
//     about this axis moves its end straight forward/backward, with zero
//     first-order lateral drift. distalDir = joint -> child direction
//     (forearm for the elbow, calf for the knee, hand for the wrist,
//     foot for the ankle).
//   clipAxis   = the axis the clip actually rotates about, in world:
//     parentWorldQuat * localAxis, where localAxis is the bone's local
//     axis the track drives (the forward axis from perBone for arm bones,
//     local X for leg bones — addKneeBendTracks / adaptClipToRig both
//     drive 'x' on the calf). The PARENT world quat matters, not the
//     bone's own rest quat: the viewer sets bone.rotation[axis] in the
//     bone's local frame, whose world direction is parentWorld * axis.
//   dot        = |dot(flexAxis, clipAxis)|; pass = dot >= 0.9995.
//   drift90Mm  = distalLen * sqrt(1 - dot^2) * 1000 — worst-case lateral
//     drift of the distal end at 90 deg of flexion. At the small flexion
//     angles of a Walk (~14 deg) the real drift is ~drift90 * sin(14 deg).
//
// HONEST LIMIT (measured 2026-12-01, do not "fix" by loosening the
// threshold): on every measured production rig the rest limb hangs with
// a frontal carrying angle, so flexAxis sits ~8-31 deg off the clip axis
// and the dots land at 0.85-0.99 — BELOW 0.9995. That does NOT mean the
// clip axis is wrong: the swing measurement (measureArmSwing) shows the
// wrist still travels forward with ~0-13 mm of lateral drift during a
// Walk, because the flexion angles are small. The 0.9995 gate is a RIG
// BUILD target (fixArmRoll re-rolls rest quats so local X IS the flexion
// axis); it must NOT gate playback, or every real rig would fail. What
// this check DOES catch: a rest roll so wrong that the clip axis is far
// from the sagittal plane (dot < ~0.9) — that rig needs fixArmRoll, not
// a clip fix.
export const HINGE_AXIS_MIN_DOT = 0.9995;

function sideOfName(name, pos) {
  const lower = String(name).toLowerCase();
  if (/(^|[^a-z])(left|l|_l|\.l)([^a-z]|$)/.test(lower) || /left/.test(lower) || /_l$|\.l$/.test(lower)) return 'L';
  if (/(^|[^a-z])(right|r|_r|\.r)([^a-z]|$)/.test(lower) || /right/.test(lower) || /_r$|\.r$/.test(lower)) return 'R';
  if (pos && pos[0] > 1e-6) return 'L';
  if (pos && pos[0] < -1e-6) return 'R';
  return '?';
}

// Leg chains by name: thigh -> child calf -> child foot -> child toe.
// Thigh patterns cover Mixamo (LeftUpLeg), Standard64 (Thigh_L) and
// Blender/Rigify (UpperLeg.L); calf covers LeftLeg (Mixamo), Calf_L,
// LowerLeg.L. The chain is walked through PARENT links, never guessed
// from names alone past the thigh.
function findLegChains(joints) {
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  const childrenOf = new Map();
  for (const j of joints || []) {
    if (j.parent && byName.has(j.parent)) {
      if (!childrenOf.has(j.parent)) childrenOf.set(j.parent, []);
      childrenOf.get(j.parent).push(j);
    }
  }
  const isThigh = (n) => /thigh|upleg|upperleg|upper_leg/i.test(n);
  const out = [];
  for (const j of joints || []) {
    if (!isThigh(j.name)) continue;
    const kids = childrenOf.get(j.name) || [];
    const calf = kids[0] || null;
    const foot = calf ? (childrenOf.get(calf.name) || [])[0] || null : null;
    const toe = foot ? (childrenOf.get(foot.name) || [])[0] || null : null;
    if (!calf || !foot) continue;
    out.push({
      side: sideOfName(j.name, j.position),
      joints: { thigh: j.name, calf: calf.name, foot: foot.name, toe: toe ? toe.name : null },
    });
  }
  out.sort((a, b) => (a.side === 'L' ? 0 : 1) - (b.side === 'L' ? 0 : 1));
  return out;
}

// joints: [{name, parent, position:[x,y,z]}]; opts: { restQuats, chains }.
// Returns { joints: [{joint, kind, side, flexAxis, clipAxis, dot, pass,
//   drift90Mm, distalLenM}], passed, issues }.
export function hingeAxisCheck(joints, facing, opts = {}) {
  const fwd = normaliseFacing(facing);
  const restQuats = opts.restQuats || null;
  const restQ = (name) => (restQuats && restQuats[name]) || IDENTITY_QUAT;
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  const parentWorldQ = (jointName) => {
    const j = byName.get(jointName);
    if (!j || !j.parent || !byName.has(j.parent)) return IDENTITY_QUAT;
    return restQ(j.parent);
  };
  const issues = [];
  const rows = [];
  const checkOne = ({ joint, kind, side, distalPos, localAxis }) => {
    const J = byName.get(joint);
    if (!J || !distalPos) return;
    const distDir = vnorm(vsub(distalPos, J.position));
    if (!distDir) {
      issues.push({ code: 'hinge-degenerate', detail: `${joint}: zero-length distal segment` });
      return;
    }
    const flexAxis = vnorm(vcross(distDir, fwd));
    if (!flexAxis) {
      issues.push({ code: 'hinge-degenerate', detail: `${joint}: distal segment points along facing; no sagittal flexion axis` });
      return;
    }
    // The clip rotates the bone about its LOCAL axis; in world that axis
    // is parentWorld * localAxis (see the header note — NOT restQ * axis).
    const clipAxis = vnorm(quatApply(parentWorldQ(joint), localAxis));
    if (!clipAxis) return;
    const dot = Math.abs(vdot(flexAxis, clipAxis));
    const distalLenM = vlen(vsub(distalPos, J.position));
    const drift90Mm = distalLenM * Math.sqrt(Math.max(0, 1 - dot * dot)) * 1000;
    const pass = dot >= HINGE_AXIS_MIN_DOT;
    rows.push({
      joint, kind, side, flexAxis: flexAxis.map((v) => +v.toFixed(4)),
      clipAxis: clipAxis.map((v) => +v.toFixed(4)),
      dot: +dot.toFixed(4), pass, drift90Mm: +drift90Mm.toFixed(1), distalLenM: +distalLenM.toFixed(3),
    });
    if (!pass) {
      issues.push({
        code: 'hinge-dot-low',
        detail: `${joint} (${kind} ${side}): |dot| ${dot.toFixed(4)} < ${HINGE_AXIS_MIN_DOT} — worst-case lateral drift ${drift90Mm.toFixed(1)} mm at 90 deg flexion (Walk flexion ~14 deg, so real drift is ~${(drift90Mm * Math.sin((14 * Math.PI) / 180)).toFixed(1)} mm)`,
      });
    }
  };
  // Arms: elbow (distal = forearm -> wrist) + wrist (distal = hand: the
  // finger child MOST ALIGNED WITH THE FOREARM — the middle finger — else
  // a 0.1 m segment along the forearm, the same proxy as perBone).
  // FIX-D 2026-12-01: the old code took the FIRST child, which is the
  // THUMB on Standard/Advanced rigs (Thumb01 sorts first). The thumb
  // points ~50 deg off the forearm, so the wrist |dot| read 0.5145 even
  // though the wrist axis itself was fine — measured: Thumb01
  // flexAxisDotWithX 0.5145 vs Middle01 1.0000 (same rig, same check).
  // The 0.5145 was a distal-definition error, not a wrist-axis error.
  // A child only counts when it clearly continues the forearm
  // (dot > 0.5); otherwise the forearm-direction proxy is used, so a
  // splayed finger can never hijack the hand direction again.
  const measured = armAxesForChain(joints, facing, opts);
  const childrenOf = new Map();
  for (const j of joints || []) {
    if (j.parent && byName.has(j.parent)) {
      if (!childrenOf.has(j.parent)) childrenOf.set(j.parent, []);
      childrenOf.get(j.parent).push(j);
    }
  }
  for (const arm of measured.arms) {
    const elbowAxis = arm.perBone?.elbow?.axis
      ? AXIS_VEC[arm.perBone.elbow.axis] : AXIS_VEC.x;
    const wristAxis = arm.perBone?.wrist?.axis
      ? AXIS_VEC[arm.perBone.wrist.axis] : AXIS_VEC.x;
    const wristPos = byName.get(arm.joints.wrist)?.position;
    const elbowPos = byName.get(arm.joints.elbow)?.position;
    checkOne({ joint: arm.joints.elbow, kind: 'elbow', side: arm.side, distalPos: wristPos, localAxis: elbowAxis });
    const kids = childrenOf.get(arm.joints.wrist) || [];
    let handDistal = null;
    if (kids.length && wristPos && elbowPos) {
      const foreDir = vnorm(vsub(wristPos, elbowPos));
      let best = null, bestDot = 0.5;
      for (const k of kids) {
        const d = vnorm(vsub(k.position, wristPos));
        if (!d || !foreDir) continue;
        const dd = vdot(d, foreDir);
        if (dd > bestDot) { bestDot = dd; best = k; }
      }
      if (best) handDistal = best.position;
    }
    if (!handDistal && wristPos && elbowPos) {
      const foreDir = vnorm(vsub(wristPos, elbowPos));
      if (foreDir) handDistal = [wristPos[0] + foreDir[0] * 0.1, wristPos[1] + foreDir[1] * 0.1, wristPos[2] + foreDir[2] * 0.1];
    }
    checkOne({ joint: arm.joints.wrist, kind: 'wrist', side: arm.side, distalPos: handDistal, localAxis: wristAxis });
  }
  // Legs: knee (distal = calf -> foot) + ankle (distal = foot -> toe).
  for (const leg of findLegChains(joints)) {
    checkOne({ joint: leg.joints.calf, kind: 'knee', side: leg.side, distalPos: byName.get(leg.joints.foot)?.position, localAxis: AXIS_VEC.x });
    checkOne({ joint: leg.joints.foot, kind: 'ankle', side: leg.side, distalPos: leg.joints.toe ? byName.get(leg.joints.toe)?.position : null, localAxis: AXIS_VEC.x });
  }
  return { joints: rows, passed: issues.filter((i) => i.code === 'hinge-dot-low').length === 0, issues };
}

// ---------------------------------------------------------------------------
// 5) fixHingeRoll — FIX-D (2026-12-01)
// ---------------------------------------------------------------------------
// Re-rolls the rest quaternions so EVERY hinge check's clip axis lands on
// its flexion axis (|dot| >= 0.9995), WITHOUT moving any joint position.
//
// Why fixArmRoll alone cannot do this: hingeAxisCheck measures the clip
// axis as parentWorldQuat * localAxis — the PARENT bone's rest quat
// decides where the child's flexion axis points in the world. fixArmRoll
// rolls each bone by ITS OWN segment direction (upper arm by the upper-arm
// direction), so the elbow dot stays at cos(carrying-angle difference):
// measured 2026-12-01, fixArmRoll on native nv2 leaves the elbow at
// 0.9712 (unchanged) while only the wrist reaches 1.0. fixHingeRoll rolls
// each bone by its CHILD hinge's flexion axis instead:
//   clavicle/shoulder: X = arm swing axis  cross(upperArmDir, facing)
//   upper arm:         X = elbow flexion   cross(foreDir, facing)
//   forearm:           X = wrist flexion   cross(handDir, facing)
//   hand:              X = wrist flexion   cross(handDir, facing)
//   thigh:             X = knee flexion    cross(calfDir, facing)
//   calf:              X = ankle flexion   cross(footDir, facing)
//   foot:              X = ankle flexion   cross(footDir, facing)
// and Y = the bone's own segment direction, orthonormalised against X
// (Z = X x Y, right-handed). Positions are NEVER changed.
//
// Sign: the canonical frame has X = cross(distalDir, facing), which
// points at -X (toward the character's right) on a straight arm — a
// ~180 deg "correction" against an identity rest quat that is only the
// sign flip of the flexion axis (|dot| is sign-insensitive). To keep the
// correction small and least disruptive, the frame flipped 180 deg about
// its local Y (X -> -X, Z -> -Z, same Y) is tried too, and whichever
// frame is closer to the bone's existing rest quat wins. Both frames give
// the same |dot|; the closer one is reported with its correction angle.
//
// Verified by re-measuring with hingeAxisCheck inside this function:
// `before`/`after` carry the full hinge tables, so callers never have to
// trust the construction — a row still below 0.9995 after the roll is
// reported in `issues` (code 'hinge-still-low'), not hidden.
// The roll is runtime data (rest quats), not a file edit: a native rig's
// source file is never modified. Diagnosis for boss1 (2026-12-01): its
// file rest quats put the elbow at 0.7712 while identity rest would give
// 0.9816 — the file's roll adds ~30 deg on top of a genuinely bent rest
// arm (upper-vs-forearm angle 36.8 deg). The re-roll proves the positions
// themselves can support a perfect hinge axis; the defect is the source
// rig's rest orientation, not the geometry.
// joints: [{name, parent, position:[x,y,z]}]; opts: { restQuats, chains }.
// Returns { restQuats, corrections: [{joint, correctionDeg}],
//   unchanged: [joint], before, after, issues }.
export function fixHingeRoll(joints, facing, opts = {}) {
  const fwd = normaliseFacing(facing);
  const byName = new Map((joints || []).map((j) => [j.name, j]));
  const restQuats = { ...(opts.restQuats || {}) };
  const oldQ = (name) => restQuats[name] || IDENTITY_QUAT;
  const issues = [];
  const corrections = [];
  const unchanged = [];
  const childrenOf = new Map();
  for (const j of joints || []) {
    if (j.parent && byName.has(j.parent)) {
      if (!childrenOf.has(j.parent)) childrenOf.set(j.parent, []);
      childrenOf.get(j.parent).push(j);
    }
  }
  // Frame from a flexion axis X and a bone direction Y0: X exact, Y
  // orthonormalised against X, Z = X x Y. Returns null when degenerate.
  const frameQuat = (xAxis, yDir) => {
    const X = vnorm(xAxis);
    if (!X) return null;
    let Y = null;
    if (yDir) {
      const along = vdot(yDir, X);
      Y = vnorm(vsub(yDir, vscale(X, along)));
    }
    if (!Y) {
      const a = Math.abs(X[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      Y = vnorm(vsub(a, vscale(X, vdot(a, X))));
    }
    if (!Y) return null;
    const Z = vnorm(vcross(X, Y));
    if (!Z) return null;
    return quatFromBasis(X, Y, Z);
  };
  const setQ = (name, xAxis, yDir) => {
    if (!name || !byName.has(name)) return;
    const frame = frameQuat(xAxis, yDir);
    if (!frame) {
      issues.push({ code: 'hinge-roll-degenerate', detail: `${name}: flexion axis or bone direction is degenerate; rest quat kept` });
      unchanged.push(name);
      return;
    }
    // Sign variant: 180 deg about local Y flips X and Z, keeps Y.
    const flipped = quatMultiply(frame, [0, 1, 0, 0]);
    const before = oldQ(name);
    const dFrame = quatAngleDeg(before, frame);
    const dFlipped = quatAngleDeg(before, flipped);
    const chosen = dFlipped < dFrame ? flipped : frame;
    const correctionDeg = Math.min(dFrame, dFlipped);
    restQuats[name] = chosen;
    if (correctionDeg < 0.5) unchanged.push(name);
    else corrections.push({ joint: name, correctionDeg: +correctionDeg.toFixed(2) });
  };
  const flexOf = (dir) => (dir ? vnorm(vcross(dir, fwd)) : null);
  // --- arms ---
  const chains = findArmChains(joints || [], opts);
  for (const chain of chains) {
    const s = byName.get(chain.joints.shoulder);
    const e = byName.get(chain.joints.elbow);
    const w = byName.get(chain.joints.wrist);
    const up = byName.get(chain.upper) || s;
    if (!s || !e || !w || !up) continue;
    const upperDir = vnorm(vsub(e.position, s.position));
    const foreDir = vnorm(vsub(w.position, e.position));
    // Hand direction: the wrist child most aligned with the forearm
    // (same rule as the wrist distal in hingeAxisCheck); fallback =
    // the forearm direction, so a rig without fingers still rolls.
    let handDir = foreDir;
    const kids = childrenOf.get(w.name) || [];
    if (kids.length && foreDir) {
      let best = null, bestDot = 0.5;
      for (const k of kids) {
        const d = vnorm(vsub(k.position, w.position));
        if (!d) continue;
        const dd = vdot(d, foreDir);
        if (dd > bestDot) { bestDot = dd; best = d; }
      }
      if (best) handDir = best;
    }
    setQ(s.name, flexOf(upperDir), upperDir);
    setQ(up.name, flexOf(foreDir), upperDir);
    setQ(e.name, flexOf(handDir), foreDir);
    setQ(w.name, flexOf(handDir), handDir);
  }
  // --- legs (same chain walk as hingeAxisCheck's findLegChains) ---
  for (const leg of findLegChains(joints || [])) {
    const thigh = byName.get(leg.joints.thigh);
    const calf = byName.get(leg.joints.calf);
    const foot = byName.get(leg.joints.foot);
    const toe = leg.joints.toe ? byName.get(leg.joints.toe) : null;
    if (!thigh || !calf || !foot) continue;
    const thighDir = vnorm(vsub(calf.position, thigh.position));
    const calfDir = vnorm(vsub(foot.position, calf.position));
    const footDir = toe ? vnorm(vsub(toe.position, foot.position)) : calfDir;
    setQ(thigh.name, flexOf(calfDir), thighDir);
    setQ(calf.name, flexOf(footDir), calfDir);
    setQ(foot.name, flexOf(footDir), footDir);
  }
  const before = hingeAxisCheck(joints, facing, opts);
  const after = hingeAxisCheck(joints, facing, { ...opts, restQuats });
  for (const r of after.joints) {
    if (!r.pass) {
      issues.push({ code: 'hinge-still-low', detail: `${r.joint} (${r.kind} ${r.side}): |dot| ${r.dot} < ${HINGE_AXIS_MIN_DOT} even after the re-roll — check the joint positions` });
    }
  }
  return {
    restQuats, corrections, unchanged, before, after, issues,
    note: 'Rest-roll only: joint positions are unchanged. The roll is runtime data; a native rig source file is never modified.',
  };
}
