// video-to-bvh-solve.js — CMU 31-joint solve from MediaPipe landmarks.
// Pure module (no THREE, no DOM): works in Node + browser.
//
// JS port of ~/workspace/monster-mocap/solve_clip.py (CHỈ ĐỌC — file Python
// không bị sửa). Same pipeline, same constants:
//   1. reject single-frame detector glitches (>0.25 m from both neighbours
//      while neighbours agree) + interpolate them (repo rule, also in
//      js/mediapipe-map.js rejectOutlierFrames);
//   2. One Euro filter on landmark trajectories (minCutoff 1.0, beta 0.02,
//      dCutoff 1.0 — js/mediapipe-map.js oneEuroFilter, reused, not copied);
//   3. rest pose = T-pose from MEDIAN segment lengths;
//   4. per joint: world rotation from an aim+pole orthonormal basis vs the
//      rest basis; local rotation = parent^-1 * joint (captures twist AND
//      elbow/knee flexion — the 7-key clip in js/mediapipe-map.js has NO
//      elbow/knee keys, which is exactly why this solver exists);
//   5. root motion: hips XZ relative to frame 0; hips height from the
//      lowest ankle (+0.08 m shoes, min 0.45 m);
//   6. audit: elbow/knee/shoulder/hip/wrist/ankle angles per frame with
//      the Python LIMITS; flags are REPORTED, never silently "fixed"
//      (a deep horse stance really bends the knee ~110 deg).
//   7. Savitzky-Golay ONLY on the 4 tiny finger joints (index stubs +
//      thumbs, window 7 poly 2, sign-continuous quats). Main joints are
//      NOT smoothed (their One Euro pass already ran).
//
// Input frames: [{ time, world: [{x,y,z,visibility} x33] }] in CHARACTER
// space (+X = person's left, +Y up, +Z facing — i.e. MediaPipe world
// (x,y,z) -> (x,-y,-z), js/mediapipe-map.js mediapipeToCharacterSpace).
// js/mediapipe-capture.js already converts; callers that feed raw MediaPipe
// world landmarks must convert first.
// Output: { joints, frames, audit, stats } where frames are
// [{ time, rootPos: [x,y,z] (m, ground y=0), rotations: { joint: [x,y,z] } }]
// with local Euler XYZ degrees — the exact shape js/bvh-export.js buildBVH
// consumes (it writes them as Zrotation Xrotation Yrotation channels) and
// THREE.Euler 'XYZ' consumes for the GLB export.
//
// Shared by both new pages: tools/video-to-bvh.html (its own pipeline) and
// tools/live-camera-mocap.html (reuses this solver for its recorded clip
// instead of duplicating the 31-joint math).

import { quatFromUnitVectors, quatToEulerXYZ, quatMultiply, quatInverse, quatNormalize } from './clip-tracks.js';
import { oneEuroFilter } from './mediapipe-map.js';
import { buildBVH } from './bvh-export.js';

// ---------- CMU 31 skeleton (same names/order as solve_clip.py) ----------
export const JOINT_ORDER = ['Hips',
  'LHipJoint', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RHipJoint', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
  'LowerBack', 'Spine', 'Spine1', 'Neck', 'Neck1', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftFingerBase',
  'LeftHandIndex1', 'LThumb',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'RightFingerBase',
  'RightHandIndex1', 'RThumb'];

export const PARENT = {
  Hips: null,
  LHipJoint: 'Hips', LeftUpLeg: 'LHipJoint', LeftLeg: 'LeftUpLeg',
  LeftFoot: 'LeftLeg', LeftToeBase: 'LeftFoot',
  RHipJoint: 'Hips', RightUpLeg: 'RHipJoint', RightLeg: 'RightUpLeg',
  RightFoot: 'RightLeg', RightToeBase: 'RightFoot',
  LowerBack: 'Hips', Spine: 'LowerBack', Spine1: 'Spine',
  Neck: 'Spine1', Neck1: 'Neck', Head: 'Neck1',
  LeftShoulder: 'Spine1', LeftArm: 'LeftShoulder',
  LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  LeftFingerBase: 'LeftHand', LeftHandIndex1: 'LeftFingerBase',
  LThumb: 'LeftFingerBase',
  RightShoulder: 'Spine1', RightArm: 'RightShoulder',
  RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  RightFingerBase: 'RightHand', RightHandIndex1: 'RightFingerBase',
  RThumb: 'RightFingerBase',
};

export const REST_DIR = {
  Hips: [0, 1, 0],
  LHipJoint: [0, -1, 0], RHipJoint: [0, -1, 0],
  LowerBack: [0, 1, 0],
  LeftUpLeg: [0, -1, 0], RightUpLeg: [0, -1, 0],
  LeftLeg: [0, -1, 0], RightLeg: [0, -1, 0],
  LeftFoot: [0, 0, 1], RightFoot: [0, 0, 1],
  LeftToeBase: [0, 0, 1], RightToeBase: [0, 0, 1],
  Spine: [0, 1, 0], Spine1: [0, 1, 0],
  Neck: [0, 1, 0], Neck1: [0, 1, 0], Head: [0, 1, 0],
  LeftShoulder: [1, 0, 0], RightShoulder: [-1, 0, 0],
  LeftArm: [1, 0, 0], RightArm: [-1, 0, 0],
  LeftForeArm: [1, 0, 0], RightForeArm: [-1, 0, 0],
  LeftHand: [1, 0, 0], RightHand: [-1, 0, 0],
  LeftFingerBase: [1, 0, 0], RightFingerBase: [-1, 0, 0],
  LeftHandIndex1: [1, 0, 0], RightHandIndex1: [-1, 0, 0],
  LThumb: [-0.55, 0, 0.83], RThumb: [0.55, 0, 0.83],
};

const REST_OFFSET_DIR = {
  'Hips>LowerBack': [0, 1, 0],
  'Hips>LHipJoint': [1, 0, 0], 'Hips>RHipJoint': [-1, 0, 0],
  'LowerBack>Spine': [0, 1, 0], 'Spine>Spine1': [0, 1, 0],
  'Spine1>Neck': [0, 1, 0], 'Neck>Neck1': [0, 1, 0], 'Neck1>Head': [0, 1, 0],
  'Spine1>LeftShoulder': [1, 0, 0], 'Spine1>RightShoulder': [-1, 0, 0],
  'LHipJoint>LeftUpLeg': [0, -1, 0], 'RHipJoint>RightUpLeg': [0, -1, 0],
  'LeftUpLeg>LeftLeg': [0, -1, 0], 'RightUpLeg>RightLeg': [0, -1, 0],
  'LeftLeg>LeftFoot': [0, -1, 0], 'RightLeg>RightFoot': [0, -1, 0],
  'LeftFoot>LeftToeBase': [0, 0, 1], 'RightFoot>RightToeBase': [0, 0, 1],
  'LeftShoulder>LeftArm': [1, 0, 0], 'RightShoulder>RightArm': [-1, 0, 0],
  'LeftArm>LeftForeArm': [1, 0, 0], 'RightArm>RightForeArm': [-1, 0, 0],
  'LeftForeArm>LeftHand': [1, 0, 0], 'RightForeArm>RightHand': [-1, 0, 0],
  'LeftHand>LeftFingerBase': [1, 0, 0], 'RightHand>RightFingerBase': [-1, 0, 0],
  'LeftFingerBase>LeftHandIndex1': [1, 0, 0], 'RightFingerBase>RightHandIndex1': [-1, 0, 0],
  'LeftFingerBase>LThumb': [-0.55, 0, 0.83], 'RightFingerBase>RThumb': [0.55, 0, 0.83],
};

// Anatomical limits for flags (degrees) — same values as solve_clip.py.
// Persistent violations are real motion; only single-frame spikes are
// reported separately (angular_spike_flags).
export const LIMITS = {
  elbow_L: [-5, 155], elbow_R: [-5, 155],
  knee_L: [-5, 150], knee_R: [-5, 150],
  wrist_L: [0, 75], wrist_R: [0, 75],
  ankle_L: [55, 145], ankle_R: [55, 145],
  shoulder_L: [0, 180], shoulder_R: [0, 180],
  hip_L: [40, 180], hip_R: [40, 180],
};

const FINGER_JOINTS = ['LeftHandIndex1', 'LThumb', 'RightHandIndex1', 'RThumb'];
const OUTLIER_THRESHOLD_M = 0.25;
const KEY_IDX = [11, 12, 15, 16, 23, 24, 27, 28]; // shoulders, wrists, hips, ankles

// ---------- vector / matrix / quat math (small, self-contained) ----------
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vcross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) {
  const l = vlen(a);
  return l < 1e-12 ? [0, 0, 0] : vscale(a, 1 / l);
}
function vmid(a, b) { return vscale(vadd(a, b), 0.5); }

// Orthonormal basis as 3 columns [x, y, z] with z = aim (port of
// solve_clip.py basis_from_aim_pole). Returns null when degenerate.
export function basisFromAimPole(aim, pole, fallbackPole = null) {
  const z = vnorm(aim);
  if (vlen(z) < 1e-9) return null;
  const p = vnorm(pole);
  let x = vlen(p) > 1e-9 ? vcross(p, z) : [0, 0, 0];
  let nx = vlen(x);
  if (nx < 0.15) {
    if (fallbackPole) {
      const pf = vnorm(fallbackPole);
      if (vlen(pf) > 1e-9) { x = vcross(pf, z); nx = vlen(x); }
    }
    if (nx < 0.15) return null;
  }
  x = vscale(x, 1 / nx);
  const y = vcross(z, x);
  return [x, y, z];
}

// Rotation matrix (rows) -> quaternion [x,y,z,w] (trace algorithm).
function matRowsToQuat(R) {
  const tr = R[0][0] + R[1][1] + R[2][2];
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(R[2][1] - R[1][2]) / s, (R[0][2] - R[2][0]) / s, (R[1][0] - R[0][1]) / s, 0.25 * s];
  } else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) {
    const s = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2;
    q = [0.25 * s, (R[0][1] + R[1][0]) / s, (R[0][2] + R[2][0]) / s, (R[1][2] - R[2][1]) / s];
  } else if (R[1][1] > R[2][2]) {
    const s = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2;
    q = [(R[0][1] + R[1][0]) / s, 0.25 * s, (R[1][2] + R[2][1]) / s, (R[2][0] - R[0][2]) / s];
  } else {
    const s = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2;
    q = [(R[0][2] + R[2][0]) / s, (R[1][2] + R[2][1]) / s, 0.25 * s, (R[0][1] - R[1][0]) / s];
  }
  return quatNormalize(q);
}

// Quaternion from M_cur @ M_rest^T, where each M is [colX, colY, colZ].
function quatFromBasisPair(mCur, mRest) {
  // Rows of M: row i = [colX[i], colY[i], colZ[i]].
  const row = (M, i) => [M[0][i], M[1][i], M[2][i]];
  const R = [0, 1, 2].map((i) => [0, 1, 2].map((j) => vdot(row(mCur, i), row(mRest, j))));
  return matRowsToQuat(R);
}

function restBasis(joint) {
  const aim = REST_DIR[joint] || [0, 1, 0];
  let pole = [0, 0, 1];
  if (joint === 'LeftToeBase' || joint === 'RightToeBase' || joint === 'LeftFoot' || joint === 'RightFoot') {
    pole = [0, 1, 0];
  }
  if (['Hips', 'LowerBack', 'Spine', 'Spine1', 'Neck', 'Neck1',
    'LHipJoint', 'RHipJoint', 'LeftUpLeg', 'RightUpLeg'].includes(joint)) {
    pole = [-1, 0, 0];
  }
  return basisFromAimPole(aim, pole, [0, 1, 0]);
}

// ---------- landmark indices (MediaPipe Pose, same as solve_clip.py) ----------
const L = {
  NOSE: 0, L_LEYE_IN: 1, L_LEYE: 2, L_LEYE_OUT: 3, L_REYE_IN: 4, L_REYE: 5,
  L_REYE_OUT: 6, L_LEAR: 7, L_REAR: 8, L_MOUTH_L: 9, L_MOUTH_R: 10,
  L_LSH: 11, L_RSH: 12, L_LELB: 13, L_RELB: 14, L_LWRI: 15, L_RWRI: 16,
  L_LPINKY: 17, L_RPINKY: 18, L_LIDX: 19, L_RIDX: 20, L_LTHUMB: 21,
  L_RTHUMB: 22, L_LHIP: 23, L_RHIP: 24, L_LKNEE: 25, L_RKNEE: 26,
  L_LANK: 27, L_RANK: 28, L_LHEEL: 29, L_RHEEL: 30, L_LTOE: 31, L_RTOE: 32,
};
const IDX = { NOSE: 0, L_LSH: 11, L_RSH: 12, L_LELB: 13, L_RELB: 14, L_LWRI: 15, L_RWRI: 16, L_LHIP: 23, L_RHIP: 24, L_LKNEE: 25, L_RKNEE: 26, L_LANK: 27, L_RANK: 28, L_LTOE: 31, L_RTOE: 32 };

function jointPositions(Lm) {
  const P = (i) => [Lm[i][0], Lm[i][1], Lm[i][2]];
  const hips = vmid(P(L.L_LHIP), P(L.L_RHIP));
  const sh = vmid(P(L.L_LSH), P(L.L_RSH));
  const ears = vmid(P(L.L_LEAR), P(L.L_REAR));
  const fbL = vmid(P(L.L_LIDX), P(L.L_LPINKY));
  const fbR = vmid(P(L.L_RIDX), P(L.L_RPINKY));
  const handAxis = (fb, wrist, sgn) => {
    const d = vsub(fb, wrist);
    return vlen(d) > 1e-9 ? vnorm(d) : [sgn, 0, 0];
  };
  const axL = handAxis(fbL, P(L.L_LWRI), 1);
  const axR = handAxis(fbR, P(L.L_RWRI), -1);
  return {
    Hips: hips,
    LHipJoint: P(L.L_LHIP), RHipJoint: P(L.L_RHIP),
    LeftUpLeg: P(L.L_LHIP), RightUpLeg: P(L.L_RHIP),
    LeftLeg: P(L.L_LKNEE), RightLeg: P(L.L_RKNEE),
    LeftFoot: P(L.L_LANK), RightFoot: P(L.L_RANK),
    LeftToeBase: P(L.L_LTOE), RightToeBase: P(L.L_RTOE),
    LowerBack: hips,
    Spine: vmid(hips, sh),
    Spine1: sh,
    Neck: vadd(sh, vscale(vsub(ears, sh), 0.5)),
    Neck1: vadd(sh, vscale(vsub(ears, sh), 0.8)),
    Head: ears,
    LeftShoulder: P(L.L_LSH), RightShoulder: P(L.L_RSH),
    LeftArm: P(L.L_LSH), RightArm: P(L.L_RSH),
    LeftForeArm: P(L.L_LELB), RightForeArm: P(L.L_RELB),
    LeftHand: P(L.L_LWRI), RightHand: P(L.L_RWRI),
    LeftFingerBase: fbL, RightFingerBase: fbR,
    LeftHandIndex1: vadd(fbL, vscale(axL, 0.05)),
    RightHandIndex1: vadd(fbR, vscale(axR, 0.05)),
    LThumb: P(L.L_LTHUMB), RThumb: P(L.L_RTHUMB),
  };
}

function twistAboutAxis(Rbase, restRef, curRef, axis) {
  const ax = vnorm(axis);
  const pred = quatApply(Rbase, vnorm(restRef));
  const cur = vnorm(curRef);
  const proj = (v) => vsub(v, vscale(ax, vdot(v, ax)));
  const predP = proj(pred), curP = proj(cur);
  if (vlen(predP) < 1e-9 || vlen(curP) < 1e-9) return [0, 0, 0, 1];
  const pp = vnorm(predP), cp = vnorm(curP);
  const ang = Math.atan2(vdot(vcross(pp, cp), ax), vdot(pp, cp));
  const s = Math.sin(ang / 2), c = Math.cos(ang / 2);
  return [ax[0] * s, ax[1] * s, ax[2] * s, c];
}

// Apply a unit quaternion to a vector: q * v * q^-1.
function quatApply(q, v) {
  const [x, y, z, w] = quatNormalize(q);
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

function solveFrame(pos, faceDir, earLine, palmL, palmR) {
  const hips = pos.Hips;
  const sh = pos.Spine1;
  const torso = vsub(sh, hips);
  const hipLine = vsub(pos.RHipJoint, pos.LHipJoint);
  const shoulderLine = vsub(pos.RightShoulder, pos.LeftShoulder);
  let facing = vnorm(vcross(torso, hipLine));
  if (vlen(facing) < 1e-9) facing = [0, 0, 1];
  const face = vlen(faceDir) > 1e-9 ? vnorm(faceDir) : [0, 0, 1];
  const ear = vlen(earLine) > 1e-9 ? vnorm(earLine) : [-1, 0, 0];

  const basis = (joint, aim, pole, fallback) => {
    const mCur = basisFromAimPole(aim, pole, fallback);
    if (!mCur) return null;
    const mRest = restBasis(joint);
    if (!mRest) return null;
    return quatFromBasisPair(mCur, mRest);
  };

  const worldR = {};
  worldR.Hips = basis('Hips', torso, hipLine, facing);
  worldR.LowerBack = basis('LowerBack', vsub(pos.Spine, pos.LowerBack), hipLine, facing);
  const midPole = vnorm(vadd(hipLine, shoulderLine));
  worldR.Spine = basis('Spine', vsub(pos.Spine1, pos.Spine), midPole, facing);
  worldR.Spine1 = basis('Spine1', vsub(pos.Neck, pos.Spine1), shoulderLine, facing);
  worldR.Neck = basis('Neck', vsub(pos.Neck1, pos.Neck), shoulderLine, facing);
  worldR.Neck1 = basis('Neck1', vsub(pos.Head, pos.Neck1), shoulderLine, facing);
  const headUp = vnorm(vcross(ear, face));
  worldR.Head = basis('Head', headUp, face, facing);
  for (const [hipJ, upJ, legJ, footJ, toeJ] of [
    ['LHipJoint', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase'],
    ['RHipJoint', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'],
  ]) {
    const thighDir = vsub(pos[legJ], pos[upJ]);
    const thighR = basis(hipJ, thighDir, hipLine, facing);
    worldR[hipJ] = thighR;
    worldR[upJ] = thighR;
    worldR[legJ] = quatFromUnitVectors(vnorm(REST_DIR[legJ]), vnorm(vsub(pos[footJ], pos[legJ])));
    const footDir = vsub(pos[toeJ], pos[footJ]);
    worldR[footJ] = quatFromUnitVectors(vnorm(REST_DIR[footJ]), vnorm(footDir));
    worldR[toeJ] = quatFromUnitVectors(vnorm(REST_DIR[toeJ]), vnorm(footDir));
  }
  for (const [shJ, armJ, foreJ, handJ, fbJ, idxJ, thJ, palm] of [
    ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftFingerBase', 'LeftHandIndex1', 'LThumb', palmL],
    ['RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'RightFingerBase', 'RightHandIndex1', 'RThumb', palmR],
  ]) {
    const upperDir = vsub(pos[foreJ], pos[armJ]);
    const upperR = basis(shJ, upperDir, facing, torso);
    worldR[shJ] = upperR;
    worldR[armJ] = upperR;
    const foreDir = vsub(pos[handJ], pos[foreJ]);
    const rMin = quatFromUnitVectors(vnorm(REST_DIR[foreJ]), vnorm(foreDir));
    const twist = twistAboutAxis(rMin, [0, 0, 1], palm, vnorm(foreDir));
    worldR[foreJ] = quatMultiply(twist, rMin);
    const handDir = vsub(pos[fbJ], pos[handJ]);
    worldR[handJ] = basis(handJ, handDir, palm, facing);
    worldR[fbJ] = basis(fbJ, vsub(pos[idxJ], pos[fbJ]), palm, facing);
    worldR[idxJ] = quatFromUnitVectors(vnorm(REST_DIR[idxJ]), vnorm(vsub(pos[idxJ], pos[fbJ])));
    worldR[thJ] = quatFromUnitVectors(vnorm(REST_DIR[thJ]), vnorm(vsub(pos[thJ], pos[fbJ])));
  }
  for (const j of JOINT_ORDER) if (!worldR[j]) worldR[j] = [0, 0, 0, 1];
  const localR = {};
  for (const j of JOINT_ORDER) {
    const parent = PARENT[j];
    localR[j] = parent === null
      ? worldR[j]
      : quatMultiply(quatInverse(worldR[parent]), worldR[j]);
  }
  return localR;
}

// ---------- joint-angle audit (from landmarks, independent of solve) ----------
function angleBetween(a, b) {
  const na = vlen(a), nb = vlen(b);
  if (na < 1e-9 || nb < 1e-9) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, vdot(a, b) / (na * nb)))) * 180 / Math.PI;
}

export function auditAngles(Lm) {
  const P = (i) => [Lm[i][0], Lm[i][1], Lm[i][2]];
  const flex = (a, b, c) => 180 - angleBetween(vsub(P(a), P(b)), vsub(P(c), P(b)));
  const hipsMid = vmid(P(L.L_LHIP), P(L.L_RHIP));
  const shMid = vmid(P(L.L_LSH), P(L.L_RSH));
  const torsoUp = vsub(shMid, hipsMid);
  const fbL = vmid(P(L.L_LIDX), P(L.L_LPINKY));
  const fbR = vmid(P(L.L_RIDX), P(L.L_RPINKY));
  return {
    elbow_L: flex(L.L_LSH, L.L_LELB, L.L_LWRI),
    elbow_R: flex(L.L_RSH, L.L_RELB, L.L_RWRI),
    knee_L: flex(L.L_LHIP, L.L_LKNEE, L.L_LANK),
    knee_R: flex(L.L_RHIP, L.L_RKNEE, L.L_RANK),
    wrist_L: 180 - angleBetween(vsub(P(L.L_LELB), P(L.L_LWRI)), vsub(fbL, P(L.L_LWRI))),
    wrist_R: 180 - angleBetween(vsub(P(L.L_RELB), P(L.L_RWRI)), vsub(fbR, P(L.L_RWRI))),
    ankle_L: angleBetween(vsub(P(L.L_LKNEE), P(L.L_LANK)), vsub(P(L.L_LTOE), P(L.L_LANK))),
    ankle_R: angleBetween(vsub(P(L.L_RKNEE), P(L.L_RANK)), vsub(P(L.L_RTOE), P(L.L_RANK))),
    shoulder_L: angleBetween(vsub(P(L.L_LELB), P(L.L_LSH)), torsoUp),
    shoulder_R: angleBetween(vsub(P(L.L_RELB), P(L.L_RSH)), torsoUp),
    hip_L: angleBetween(vsub(P(L.L_LKNEE), P(L.L_LHIP)), torsoUp),
    hip_R: angleBetween(vsub(P(L.L_RKNEE), P(L.L_RHIP)), torsoUp),
  };
}

// ---------- Savitzky-Golay smoothing (interior frames only, edges kept) ----------
// Coefficients for poly 2 smoothing: window 7 [-2,3,6,7,6,3,-2]/21,
// window 9 [-21,14,39,54,59,54,39,14,-21]/231.
const SG7 = [-2, 3, 6, 7, 6, 3, -2];
const SG9 = [-21, 14, 39, 54, 59, 54, 39, 14, -21];
export function savgolSmooth(values, window = 7) {
  const n = values.length;
  const coef = window === 9 ? SG9 : SG7;
  const w = coef.length;
  const half = Math.floor(w / 2);
  const sum = coef.reduce((a, b) => a + b, 0);
  if (n < w) return [...values];
  const out = [...values];
  for (let i = half; i < n - half; i++) {
    let s = 0;
    for (let k = 0; k < w; k++) s += coef[k] * values[i - half + k];
    out[i] = s / sum;
  }
  return out;
}

// ---------- main pipeline ----------
export function solveClip(frames, { name = 'clip', fps = 24 } = {}) {
  if (!Array.isArray(frames) || frames.length < 2) {
    throw new Error(`solveClip: cần ít nhất 2 frame landmarks, got ${frames ? frames.length : 0}`);
  }
  const n = frames.length;
  const times = frames.map((f) => f.time);
  const t0 = times[0];
  const relTimes = times.map((t) => t - t0);
  const duration = relTimes[relTimes.length - 1];
  // char: (n,33,3) + vis (n,33)
  let char = frames.map((f) => f.world.map((lm) => [lm.x, lm.y, lm.z]));
  const vis = frames.map((f) => f.world.map((lm) => (lm.visibility == null ? 1 : lm.visibility)));
  const meanPresence = vis.flat().reduce((a, b) => a + b, 0) / (n * 33);
  const lowPresenceFrames = vis.filter((row) => row.reduce((a, b) => a + b, 0) / 33 < 0.5).length;

  // 1. outlier rejection + interpolation (repo rule 0.25 m).
  const disp = (a, b) => {
    let s = 0;
    for (const k of KEY_IDX) s += Math.hypot(char[a][k][0] - char[b][k][0], char[a][k][1] - char[b][k][1], char[a][k][2] - char[b][k][2]);
    return s / KEY_IDX.length;
  };
  const dropped = [];
  for (let i = 1; i < n - 1; i++) {
    let dev = 0;
    for (const k of KEY_IDX) {
      const mx = (char[i - 1][k][0] + char[i + 1][k][0]) / 2;
      const my = (char[i - 1][k][1] + char[i + 1][k][1]) / 2;
      const mz = (char[i - 1][k][2] + char[i + 1][k][2]) / 2;
      dev += Math.hypot(char[i][k][0] - mx, char[i][k][1] - my, char[i][k][2] - mz);
    }
    dev /= KEY_IDX.length;
    if (dev > OUTLIER_THRESHOLD_M && disp(i - 1, i + 1) < OUTLIER_THRESHOLD_M / 2) dropped.push(i);
  }
  if (dropped.length) {
    const keep = char.map((_, i) => !dropped.includes(i));
    const keepIdx = char.map((_, i) => i).filter((i) => keep[i]);
    const out = char.map((row) => row.map((v) => [...v]));
    for (let f = 0; f < n; f++) {
      if (keep[f]) continue;
      const prev = [...keepIdx].reverse().find((k) => k < f);
      const next = keepIdx.find((k) => k > f);
      if (prev == null || next == null) continue;
      const u = (f - prev) / (next - prev);
      for (let jj = 0; jj < 33; jj++) {
        for (let aa = 0; aa < 3; aa++) {
          out[f][jj][aa] = char[prev][jj][aa] + (char[next][jj][aa] - char[prev][jj][aa]) * u;
        }
      }
    }
    char = out;
  }

  // 2. One Euro filter per landmark axis (reuse js/mediapipe-map.js).
  const charS = char.map((row) => row.map((v) => [...v]));
  for (let j = 0; j < 33; j++) {
    for (let a = 0; a < 3; a++) {
      const seq = char.map((row) => row[j][a]);
      const sm = oneEuroFilter(seq, relTimes);
      for (let f = 0; f < n; f++) charS[f][j][a] = sm[f];
    }
  }

  // 3. joint positions + face/ear/palm vectors; median lengths; rest offsets.
  const positions = charS.map((Lm) => jointPositions(Lm));
  const faceDirs = [], earLines = [], palmL = [], palmR = [];
  for (let f = 0; f < n; f++) {
    const Lm = charS[f];
    const P = (i) => [Lm[i][0], Lm[i][1], Lm[i][2]];
    const ears = vmid(P(L.L_LEAR), P(L.L_REAR));
    faceDirs.push(vsub(P(L.NOSE), ears));
    earLines.push(vsub(P(L.L_REAR), P(L.L_LEAR)));
    palmL.push(vsub(P(L.L_LIDX), P(L.L_LPINKY)));
    palmR.push(vsub(P(L.L_RIDX), P(L.L_RPINKY)));
  }
  const median = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const lens = {};
  for (const child of Object.keys(PARENT)) {
    const parent = PARENT[child];
    if (!parent) continue;
    lens[`${parent}>${child}`] = median(positions.map((pos) => vlen(vsub(pos[child], pos[parent]))));
  }
  const restOffs = {};
  for (const key of Object.keys(lens)) {
    const d = vnorm(REST_OFFSET_DIR[key] || [0, 1, 0]);
    restOffs[key] = vscale(d, lens[key]);
  }
  // Absolute T-pose rest positions: Hips at the median hips height.
  const hipsY0 = median(positions.map((pos) => pos.Hips[1]));
  const restPos = { Hips: [0, hipsY0, 0] };
  for (const joint of JOINT_ORDER) {
    if (joint === 'Hips') continue;
    const parent = PARENT[joint];
    restPos[joint] = vadd(restPos[parent], restOffs[`${parent}>${joint}`] || [0, 0, 0]);
  }
  const joints = JOINT_ORDER.map((name) => ({ name, parent: PARENT[name], position: restPos[name] }));
  const height = lens['LHipJoint>LeftUpLeg'] + lens['LeftUpLeg>LeftLeg'] + lens['LeftLeg>LeftFoot']
    + lens['LowerBack>Spine'] + lens['Spine>Spine1'] + lens['Spine1>Neck']
    + lens['Neck>Neck1'] + lens['Neck1>Head'] + 0.10;

  // 4. solve rotations per frame.
  const localQuats = {};
  for (const j of JOINT_ORDER) localQuats[j] = new Array(n);
  for (let f = 0; f < n; f++) {
    const lr = solveFrame(positions[f], faceDirs[f], earLines[f], palmL[f], palmR[f]);
    for (const j of JOINT_ORDER) localQuats[j][f] = lr[j];
  }
  // 5. Savitzky-Golay on finger joints only (sign-continuous quats).
  let fingerFramesChanged = 0;
  for (const joint of FINGER_JOINTS) {
    const q = localQuats[joint].map((v) => [...v]);
    for (let f = 1; f < n; f++) {
      if (vdot(q[f], q[f - 1]) < 0) q[f] = q[f].map((v) => -v);
    }
    const before = q.map((v) => quatToEulerXYZ(v));
    const sm = [0, 1, 2, 3].map((c) => savgolSmooth(q.map((v) => v[c]), 7));
    for (let f = 0; f < n; f++) {
      const v = quatNormalize([sm[0][f], sm[1][f], sm[2][f], sm[3][f]]);
      localQuats[joint][f] = v;
      const after = quatToEulerXYZ(v);
      if (Math.max(...after.map((x, i) => Math.abs(x - before[f][i]))) > 1) fingerFramesChanged++;
    }
  }
  const localEuler = {};
  for (const j of JOINT_ORDER) localEuler[j] = localQuats[j].map((q) => quatToEulerXYZ(q));

  // 6. root motion (SG window 9 on the root only).
  const hipsXZ = positions.map((pos) => [pos.Hips[0] - positions[0].Hips[0], pos.Hips[2] - positions[0].Hips[2]]);
  const ankleY = charS.map((Lm) => Math.min(Lm[L.L_LANK][1], Lm[L.L_RANK][1]));
  let hipsH = ankleY.map((y) => Math.max(-y + 0.08, 0.45));
  const rootX = savgolSmooth(hipsXZ.map((v) => v[0]), 9);
  const rootZ = savgolSmooth(hipsXZ.map((v) => v[1]), 9);
  hipsH = savgolSmooth(hipsH, 9);
  const rootPos = rootX.map((x, f) => [x, hipsH[f], rootZ[f]]);

  const outFrames = [];
  for (let f = 0; f < n; f++) {
    const rotations = {};
    for (const j of JOINT_ORDER) rotations[j] = localEuler[j][f];
    outFrames.push({ time: relTimes[f], rootPos: rootPos[f], rotations });
  }

  // 7. audit (from smoothed landmarks, independent of the solve).
  const audits = charS.map((Lm) => auditAngles(Lm));
  const auditSummary = {};
  const flags = [];
  for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
    const vals = audits.map((a) => a[key]).filter((v) => Number.isFinite(v));
    auditSummary[key] = {
      min: vals.length ? Math.round(Math.min(...vals) * 10) / 10 : null,
      max: vals.length ? Math.round(Math.max(...vals) * 10) / 10 : null,
      mean: vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null,
    };
    audits.forEach((a, i) => {
      const v = a[key];
      if (Number.isFinite(v) && (v < lo || v > hi)) {
        flags.push({ frame: i, time_s: Math.round(relTimes[i] * 1000) / 1000, joint: key, value_deg: Math.round(v * 10) / 10, limit: [lo, hi] });
      }
    });
  }
  // Angular spikes in the solved quats (>600 deg/s isolated, neighbours <200).
  const spikes = [];
  for (const joint of JOINT_ORDER) {
    const q = localQuats[joint];
    const ang = [];
    for (let f = 1; f < n; f++) {
      const d = Math.abs(vdot(q[f], q[f - 1]));
      ang.push(2 * Math.acos(Math.min(1, d)) * 180 / Math.PI * fps);
    }
    for (let i = 1; i < ang.length - 1; i++) {
      if (ang[i] > 600 && ang[i - 1] < 200 && ang[i + 1] < 200) {
        spikes.push({ frame: i + 1, joint, deg_per_sec: Math.round(ang[i]) });
      }
    }
  }
  // Smoothness: mean |angular step| per joint (deg/frame).
  const jerk = {};
  for (const joint of JOINT_ORDER) {
    const q = localQuats[joint];
    let s = 0;
    for (let f = 1; f < n; f++) {
      s += 2 * Math.acos(Math.min(1, Math.abs(vdot(q[f], q[f - 1])))) * 180 / Math.PI;
    }
    jerk[joint] = Math.round((s / Math.max(1, n - 1)) * 100) / 100;
  }
  const meanStep = Math.round((Object.values(jerk).reduce((a, b) => a + b, 0) / JOINT_ORDER.length) * 100) / 100;

  return {
    name,
    fps,
    duration,
    frames: outFrames,
    joints,
    audit: { summary: auditSummary, flags, flagCount: flags.length, spikes, spikeCount: spikes.length },
    stats: {
      frames_total: n,
      outlier_frames_dropped: dropped.length,
      outlier_frames: dropped,
      estimated_height_m: Math.round(height * 1000) / 1000,
      mean_presence: Math.round(meanPresence * 1000) / 1000,
      frames_low_presence: lowPresenceFrames,
      finger_frames_changed_gt_1deg: fingerFramesChanged,
      mean_abs_angular_step_all_deg: meanStep,
      mean_abs_angular_step_deg_per_frame: jerk,
    },
  };
}

// ---------- BVH / GLB export of a solved clip ----------
export function solvedToBVH(solved, { name = null } = {}) {
  const out = buildBVH(solved.joints, solved.frames);
  return { ...out, name: name || solved.name || 'clip' };
}

// Skeleton-only GLB (bones + animation, no mesh — MediaPipe sees no mesh).
// THREE + GLTFExporter are injected by the page (CDN importmap), so this
// pure module never imports THREE itself. Rotations are local Euler XYZ
// (THREE.Euler order 'XYZ', the same order quatToEulerXYZ produces), so
// the round-trip is exact away from gimbal lock.
export async function exportSolvedGLB(solved, name, THREE, GLTFExporter) {
  if (!THREE || !GLTFExporter) throw new Error('exportSolvedGLB: cần THREE + GLTFExporter (CDN importmap của trang)');
  const byName = new Map();
  const root = new THREE.Group();
  root.name = name || solved.name || 'clip';
  for (const j of solved.joints) {
    const node = new THREE.Bone();
    node.name = j.name;
    const parent = j.parent ? byName.get(j.parent) : null;
    if (parent) {
      node.position.set(
        j.position[0] - parent.userData.absPos[0],
        j.position[1] - parent.userData.absPos[1],
        j.position[2] - parent.userData.absPos[2],
      );
      parent.add(node);
    } else {
      node.position.set(j.position[0], j.position[1], j.position[2]);
      root.add(node);
    }
    node.userData.absPos = j.position;
    byName.set(j.name, node);
  }
  const times = solved.frames.map((f) => f.time);
  const tracks = [];
  for (const j of solved.joints) {
    const quats = [];
    for (const f of solved.frames) {
      const e = f.rotations[j.name] || [0, 0, 0];
      const q = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(e[0] * Math.PI / 180, e[1] * Math.PI / 180, e[2] * Math.PI / 180, 'XYZ'));
      quats.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${j.name}.quaternion`, times, quats));
  }
  const hipsNode = byName.get('Hips');
  if (hipsNode) {
    const pos = [];
    for (const f of solved.frames) pos.push(f.rootPos[0], f.rootPos[1], f.rootPos[2]);
    tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, pos));
  }
  const clip = new THREE.AnimationClip(name || solved.name || 'clip', solved.duration, tracks);
  const scene = new THREE.Scene();
  scene.add(root);
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, animations: [clip] });
  return new Blob([result], { type: 'model/gltf-binary' });
}

// ---------- skeleton overlay (MediaPipe Pose connections) ----------
export const POSE_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [0, 4], [4, 5], [5, 6], [0, 7], [7, 8], [9, 10],
  [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
  [11, 23], [12, 24], [23, 24], [23, 25], [24, 26], [25, 27], [26, 28],
  [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32],
];

// Draw the pose skeleton on a canvas over the video frame.
// imageLandmarks are NORMALIZED MediaPipe image landmarks (x,y in 0..1,
// y down). No-op when landmarks are missing.
export function drawPoseSkeleton(ctx, imageLandmarks, width, height) {
  if (!ctx || !Array.isArray(imageLandmarks) || imageLandmarks.length < 33) return false;
  const px = (lm) => [lm.x * width, lm.y * height];
  ctx.save();
  ctx.lineWidth = Math.max(2, width / 320);
  ctx.strokeStyle = '#3ecf6e';
  ctx.fillStyle = '#4da3ff';
  ctx.beginPath();
  for (const [a, b] of POSE_CONNECTIONS) {
    const [x1, y1] = px(imageLandmarks[a]);
    const [x2, y2] = px(imageLandmarks[b]);
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
  for (const lm of imageLandmarks) {
    const [x, y] = px(lm);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, width / 320), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  return true;
}

// ---------- camera permission errors (clear message, never silent) ----------
export function describeCameraError(err) {
  const name = (err && err.name) || '';
  const msg = (err && err.message) || String(err || '');
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return { code: 'CAMERA_DENIED', message: 'Bạn đã từ chối quyền camera. Bấm biểu tượng ổ khóa/camera trên thanh địa chỉ → cho phép Camera → tải lại trang. Hoặc dùng chế độ "Video giả làm camera" bên dưới để kiểm chứng không cần webcam.' };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
    return { code: 'CAMERA_NOT_FOUND', message: 'Không tìm thấy camera trên máy này (máy không có webcam, hoặc camera đang bị ứng dụng khác giữ). Dùng chế độ "Video giả làm camera" bên dưới để kiểm chứng không cần webcam.' };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return { code: 'CAMERA_BUSY', message: 'Camera đang bị ứng dụng khác dùng (Zoom/Meet/OBS…). Đóng ứng dụng đó rồi bấm "Bật camera" lại.' };
  }
  if (name === 'SecurityError') {
    return { code: 'CAMERA_INSECURE', message: 'Trình duyệt chặn camera vì trang không chạy qua HTTPS/localhost. Mở trang qua GitHub Pages hoặc http://localhost.' };
  }
  return { code: 'CAMERA_ERROR', message: `Không mở được camera (${name || 'lỗi không rõ'}): ${msg}` };
}

// ---------- transfer to Video Mocap Studio (sessionStorage only) ----------
// The Studio page (tools/video-mocap-studio.html) does NOT read this key
// yet — the handoff is defined here so the Studio can adopt it without
// changing this page. Key + shape are documented in both pages' DOCS.md.
export const VIDEOMOCAP_CLIP_KEY = 'videomocap.clip.v1';
export function buildStudioTransfer({ name, fps, landmarkFrames, solved = null }) {
  return {
    version: 1,
    kind: 'videomocap-clip',
    name: name || 'clip',
    fps: fps || 24,
    createdAt: new Date().toISOString(),
    frames: (landmarkFrames || []).map((f) => ({
      time: f.time,
      world: f.world.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]),
      image: f.image ? f.image.map((lm) => [lm.x, lm.y, lm.z, lm.visibility == null ? 1 : lm.visibility]) : null,
    })),
    solved: solved ? { name: solved.name, fps: solved.fps, duration: solved.duration, stats: solved.stats } : null,
  };
}

// ---------- synthetic landmarks for tests (T-pose, character space) ----------
export function syntheticTPoseLandmarks({ elbowFlexDegL = 0 } = {}) {
  const P = (x, y, z) => ({ x, y, z, visibility: 1 });
  const lm = new Array(33);
  lm[0] = P(0, 1.62, 0.08); // nose
  lm[1] = P(0.02, 1.63, 0.07); lm[2] = P(0.04, 1.63, 0.06); lm[3] = P(0.06, 1.63, 0.05);
  lm[4] = P(-0.02, 1.63, 0.07); lm[5] = P(-0.04, 1.63, 0.06); lm[6] = P(-0.06, 1.63, 0.05);
  lm[7] = P(0.08, 1.62, 0); lm[8] = P(-0.08, 1.62, 0);
  lm[9] = P(0.03, 1.58, 0.06); lm[10] = P(-0.03, 1.58, 0.06);
  lm[11] = P(0.21, 1.45, 0); lm[12] = P(-0.21, 1.45, 0);
  lm[13] = P(0.50, 1.45, 0); lm[14] = P(-0.50, 1.45, 0);
  // Left wrist: straight T-pose, or bent forward-down by elbowFlexDegL.
  if (elbowFlexDegL) {
    const a = elbowFlexDegL * Math.PI / 180;
    // Upper arm dir (shoulder->elbow) is +X; forearm rotates toward -Y.
    lm[15] = P(0.50 + 0.25 * Math.cos(a), 1.45 - 0.25 * Math.sin(a), 0);
  } else {
    lm[15] = P(0.75, 1.45, 0);
  }
  lm[16] = P(-0.75, 1.45, 0);
  const lw = lm[15];
  lm[17] = P(lw.x + 0.04, lw.y, -0.03); lm[18] = P(-0.79, 1.45, -0.03);
  lm[19] = P(lw.x + 0.04, lw.y, 0.01); lm[20] = P(-0.79, 1.45, 0.01);
  lm[21] = P(lw.x + 0.02, lw.y, 0.04); lm[22] = P(-0.77, 1.45, 0.04);
  lm[23] = P(0.09, 0.95, 0); lm[24] = P(-0.09, 0.95, 0);
  lm[25] = P(0.09, 0.50, 0); lm[26] = P(-0.09, 0.50, 0);
  lm[27] = P(0.09, 0.08, 0); lm[28] = P(-0.09, 0.08, 0);
  lm[29] = P(0.09, 0.08, -0.05); lm[30] = P(-0.09, 0.08, -0.05);
  lm[31] = P(0.09, 0.08, 0.12); lm[32] = P(-0.09, 0.08, 0.12);
  return lm;
}
