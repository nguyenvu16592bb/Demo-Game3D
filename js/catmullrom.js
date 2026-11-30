// catmullrom.js — pure Catmull-Rom pose curves + SQUAD rotation blending.
// No THREE, no DOM — importable from Node and the browser.
// Reuses quat/euler helpers from js/clip-tracks.js (same XYZ Euler order
// and quaternion conventions as the rest of the studio).
//
// Pose format (shared with js/clip-bake.js and js/secondary-motion.js):
//   { name?, time (seconds), joints: { [boneKey]: [x, y, z] /* Euler deg, XYZ */ },
//     hips?: [x, y, z] /* metres, relative to rest */ }
// Bone keys are the packs.js KIND_TRACKS keys (hips/spine/armL/armR/legL/
// legR/head, ...). Axis sign convention (packs.js): rotation 'x' positive
// = backward, negative = forward.
//
// WHY SQUAD (not per-segment slerp, not Euler interpolation):
//   - SQUAD (Shoemake 1985) is C1 continuous: the angular velocity is
//     continuous across control poses, so the motion has no visible kink
//     at a pose. Chaining plain slerps is only C0 — the direction of
//     rotation changes abruptly at every control pose.
//   - SQUAD passes EXACTLY through every control quaternion, so sampling
//     at a pose time reproduces that pose (deviation ~ 0).
//   - Interpolating Euler angles directly flips joints near gimbal lock
//     and takes the long way around when an angle wraps past +/-180 deg;
//     quaternion SQUAD takes the shortest arc between consecutive control
//     quats (each neighbour is sign-aligned so its dot with the control
//     quat is >= 0), and the two slerps inside SQUAD use segment-fixed
//     endpoint signs (see squadQuat) so the blend arc cannot switch sides
//     mid-segment and jump ~180 deg.
//   - Cost: one extra log/exp per tangent, negligible next to sampling.

import {
  eulerToQuatXYZ,
  quatToEulerXYZ,
  quatMultiply,
  quatNormalize,
  quatInverse,
} from './clip-tracks.js';

const AXES = ['x', 'y', 'z'];
const EPS = 1e-12;

// ---------------------------------------------------------------------------
// Scalar / vector Catmull-Rom
// ---------------------------------------------------------------------------

function _dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function _lerp3(a, b, u) {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

// Uniform Catmull-Rom (standard cubic, t in [0, 1] from p1 to p2).
function _uniformCR(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    out[k] = 0.5 * (
      2 * p1[k]
      + (-p0[k] + p2[k]) * t
      + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2
      + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3
    );
  }
  return out;
}

// Centripetal Catmull-Rom (Barry-Goldman, alpha = 0.5). Knot spacing grows
// with sqrt(distance), so a sharp corner cannot make the curve loop back
// or overshoot the way the uniform variant does.
function _centripetalCR(p0, p1, p2, p3, t) {
  let t0 = 0;
  let t1 = t0 + Math.pow(_dist3(p0, p1), 0.5);
  let t2 = t1 + Math.pow(_dist3(p1, p2), 0.5);
  let t3 = t2 + Math.pow(_dist3(p2, p3), 0.5);
  // Coincident points collapse a knot interval; nudge it so no division
  // by zero can occur (the segment then degenerates to a straight line).
  if (t1 - t0 < 1e-9) t1 = t0 + 1e-9;
  if (t2 - t1 < 1e-9) t2 = t1 + 1e-9;
  if (t3 - t2 < 1e-9) t3 = t2 + 1e-9;
  const tt = t1 + (t2 - t1) * t;
  const lerpT = (a, b, ta, tb) => {
    const u = (tt - ta) / (tb - ta);
    return _lerp3(a, b, u);
  };
  const a1 = lerpT(p0, p1, t0, t1);
  const a2 = lerpT(p1, p2, t1, t2);
  const a3 = lerpT(p2, p3, t2, t3);
  const b1 = lerpT(a1, a2, t0, t2);
  const b2 = lerpT(a2, a3, t1, t3);
  return lerpT(b1, b2, t1, t2);
}

// Catmull-Rom point on the segment p1 -> p2 at t in [0, 1].
// type 'centripetal' (default: no loops / no overshoot at sharp corners)
// or 'uniform' (classic cubic; overshoots at sharp corners).
export function catmullRomPoint(p0, p1, p2, p3, t, type = 'centripetal') {
  if (type === 'uniform') return _uniformCR(p0, p1, p2, p3, t);
  if (type !== 'centripetal') throw new Error(`catmullRomPoint: unknown type "${type}"`);
  return _centripetalCR(p0, p1, p2, p3, t);
}

// ---------------------------------------------------------------------------
// Quaternion helpers: slerp + SQUAD
// ---------------------------------------------------------------------------

export function slerpQuat(qa, qb, t) {
  let [x1, y1, z1, w1] = quatNormalize(qa);
  let [x2, y2, z2, w2] = quatNormalize(qb);
  // Shortest arc: flip qb when the dot product is negative.
  let dot = x1 * x2 + y1 * y2 + z1 * z2 + w1 * w2;
  if (dot < 0) {
    x2 = -x2; y2 = -y2; z2 = -z2; w2 = -w2;
    dot = -dot;
  }
  if (dot > 0.9995) {
    // Nearly identical: linear blend + normalize is stable and exact here.
    return quatNormalize([
      x1 + (x2 - x1) * t,
      y1 + (y2 - y1) * t,
      z1 + (z2 - z1) * t,
      w1 + (w2 - w1) * t,
    ]);
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinTheta = Math.sin(theta);
  const a = Math.sin((1 - t) * theta) / sinTheta;
  const b = Math.sin(t * theta) / sinTheta;
  return [
    x1 * a + x2 * b,
    y1 * a + y2 * b,
    z1 * a + z2 * b,
    w1 * a + w2 * b,
  ];
}

// log of a unit quaternion -> pure-imaginary vector (rotation vector / 2
// in axis * half-angle form). Near identity the log is ~0.
function _quatLog(q) {
  const [x, y, z, w] = quatNormalize(q);
  const len = Math.hypot(x, y, z);
  if (len < 1e-12) return [0, 0, 0];
  const angle = Math.atan2(len, w); // half-angle in [0, PI]
  const s = angle / len;
  return [x * s, y * s, z * s];
}

// exp of a pure-imaginary vector -> unit quaternion.
function _quatExp(v) {
  const theta = Math.hypot(v[0], v[1], v[2]);
  if (theta < 1e-12) return [0, 0, 0, 1];
  const s = Math.sin(theta) / theta;
  return [v[0] * s, v[1] * s, v[2] * s, Math.cos(theta)];
}

// The sign of q that lies on the same hemisphere as ref: q and -q are
// the same rotation, so pick the sign with dot >= 0. Used to keep a
// whole chain of control quats (and the SQUAD tangents) on one side of
// the double cover, so every log/slerp below follows the short arc.
function _alignQuat(ref, q) {
  const d = ref[0] * q[0] + ref[1] * q[1] + ref[2] * q[2] + ref[3] * q[3];
  return d < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q;
}

// Raw slerp: NO shortest-arc sign flip. Callers must pre-align the
// endpoints (see squadQuat). slerpQuat flips its second argument whenever
// dot < 0, which is fine for a single call with fixed inputs — but inside
// SQUAD the dot of the blended pair moves with t, and if it crosses zero
// mid-segment the flip switches the blend to the complementary arc, whose
// midpoint is ~180 deg away, so the output jumps. A raw slerp with
// segment-fixed endpoint signs follows one arc for the whole segment.
function _slerpQuatRaw(qa, qb, t) {
  const [x1, y1, z1, w1] = quatNormalize(qa);
  const [x2, y2, z2, w2] = quatNormalize(qb);
  const dot = x1 * x2 + y1 * y2 + z1 * z2 + w1 * w2;
  if (dot > 0.9995) {
    // Nearly identical: linear blend + normalize is stable and exact here.
    return quatNormalize([
      x1 + (x2 - x1) * t,
      y1 + (y2 - y1) * t,
      z1 + (z2 - z1) * t,
      w1 + (w2 - w1) * t,
    ]);
  }
  if (dot < -0.9995) {
    // Exactly antipodal: the arc is undefined (any great circle through
    // the endpoints works). Hold the start point rather than dividing
    // by sin(theta) ~ 0. Unreachable in squadQuat unless the inner and
    // outer curves are exactly opposite at some sample.
    return [x1, y1, z1, w1];
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinTheta = Math.sin(theta);
  const a = Math.sin((1 - t) * theta) / sinTheta;
  const b = Math.sin(t * theta) / sinTheta;
  return [
    x1 * a + x2 * b,
    y1 * a + y2 * b,
    z1 * a + z2 * b,
    w1 * a + w2 * b,
  ];
}

// SQUAD inner tangent at qi given its neighbours (Shoemake):
//   s_i = q_i * exp(-(log(q_i^-1 q_{i+1}) + log(q_i^-1 q_{i-1})) / 4)
// Callers must pass qPrev/qNext sign-aligned to q: log takes the angle
// in [0, PI], so an unaligned neighbour (dot < 0) logs the long way
// around (~180 deg) and the tangent flips to the wrong side.
function _squadTangent(qPrev, q, qNext) {
  const a = _quatLog(quatMultiply(quatInverse(q), qNext));
  const b = _quatLog(quatMultiply(quatInverse(q), qPrev));
  const avg = [-(a[0] + b[0]) / 4, -(a[1] + b[1]) / 4, -(a[2] + b[2]) / 4];
  return quatMultiply(q, _quatExp(avg));
}

// SQUAD interpolation on the segment q1 -> q2 at t in [0, 1], with q0/q3
// as the neighbouring control quaternions. Passes exactly through q1 (t=0)
// and q2 (t=1) with C1 continuity. Degenerate segment (q1 ~= q2, or a
// non-finite tangent) falls back to slerp for that segment.
//
// Double-cover safety (fixes a measured 179 deg flip on a wave->attack
// segment with 123 deg / 131.6 deg inter-pose angles): the naive SQUAD
// calls slerpQuat for the final blend slerp(inner, outer, 2t(1-t)), and
// slerpQuat flips its second argument when dot < 0. The tangents there
// sit ~60 deg / ~42 deg from their control quats, so dot(inner, outer)
// crosses zero mid-segment (measured +0.032 at u=0.45, -0.082 at u=0.50):
// the flip switches the blend to the complementary arc and the output
// jumps 179.12 deg in one step. The fix keeps every sign segment-fixed:
// the chain q0..q3 is aligned onto one hemisphere (so the tangent logs
// take the short arc), each tangent is aligned to its control quat, and
// both inner slerps use the raw (no-flip) variant, so each follows one
// arc for the whole segment. Measured after the fix on that segment:
// max step 8.99 deg over 20 samples (plain slerp: 6.58 deg).
export function squadQuat(q0, q1, q2, q3, t) {
  const a = quatNormalize(q1);
  const b = quatNormalize(q2);
  if (t <= 0) return a;
  if (t >= 1) return b;
  // Align the segment endpoints onto one hemisphere first.
  const bA = _alignQuat(a, b);
  const dot = Math.abs(a[0] * bA[0] + a[1] * bA[1] + a[2] * bA[2] + a[3] * bA[3]);
  if (dot > 1 - 1e-12 || !Number.isFinite(dot)) return slerpQuat(a, b, t);
  let s1;
  let s2;
  try {
    s1 = _squadTangent(_alignQuat(a, q0), a, bA);
    s2 = _squadTangent(a, bA, _alignQuat(bA, q3));
  } catch (_e) {
    return slerpQuat(a, b, t);
  }
  if (![...s1, ...s2].every(Number.isFinite)) return slerpQuat(a, b, t);
  // Tangents on the same hemisphere as their control quats, so the blend
  // starts and ends on the short arc at both segment ends.
  s1 = _alignQuat(a, s1);
  s2 = _alignQuat(bA, s2);
  const inner = slerpQuat(a, bA, t);
  const outer = _slerpQuatRaw(s1, s2, t);
  return _slerpQuatRaw(inner, outer, 2 * t * (1 - t));
}

// ---------------------------------------------------------------------------
// Pose curve
// ---------------------------------------------------------------------------

function _copyPose(pose) {
  const joints = {};
  for (const [k, v] of Object.entries(pose.joints || {})) {
    joints[k] = [v[0] || 0, v[1] || 0, v[2] || 0];
  }
  const out = { time: pose.time, joints };
  if (pose.name !== undefined) out.name = pose.name;
  if (pose.hips) out.hips = [pose.hips[0] || 0, pose.hips[1] || 0, pose.hips[2] || 0];
  return out;
}

// Build a pose curve from control poses. The curve keeps its own sorted
// copies, so later edits to the caller's poses cannot change it.
// Throws on < 1 pose, on a non-finite time, or on duplicate times.
// 1 pose = constant curve; 2 poses = slerp/lerp (no SQUAD tangents).
export function buildPoseCurve(poses, opts = {}) {
  if (!Array.isArray(poses) || poses.length < 1) {
    throw new Error('buildPoseCurve: at least one pose is required');
  }
  const type = opts.type || 'centripetal';
  if (type !== 'centripetal' && type !== 'uniform') {
    throw new Error(`buildPoseCurve: unknown type "${type}"`);
  }
  const sorted = poses.map(_copyPose).sort((a, b) => a.time - b.time);
  for (const p of sorted) {
    if (!Number.isFinite(p.time)) throw new Error('buildPoseCurve: pose time must be a finite number');
  }
  for (let i = 1; i < sorted.length; i++) {
    if (Math.abs(sorted[i].time - sorted[i - 1].time) < 1e-12) {
      throw new Error(`buildPoseCurve: duplicate pose time ${sorted[i].time}`);
    }
  }
  const t0 = sorted[0].time;
  const duration = sorted[sorted.length - 1].time - t0;
  return { poses: sorted, duration, type, _t0: t0 };
}

function _clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// Sample the curve at time t (seconds, 0..duration; clamped outside).
// Rotation: Euler deg -> quat -> SQUAD -> Euler deg. Hips position:
// Catmull-Rom on the position vector (lerp for 2 poses).
export function samplePoseCurve(curve, t) {
  const poses = curve.poses;
  const n = poses.length;
  const tAbs = curve._t0 + Math.max(0, Math.min(curve.duration, t));
  if (n === 1) {
    const p = poses[0];
    return { joints: _cloneJoints(p.joints), hips: p.hips ? [...p.hips] : [0, 0, 0] };
  }
  // Find segment i with poses[i].time <= tAbs <= poses[i+1].time.
  let i = 0;
  while (i < n - 2 && poses[i + 1].time < tAbs) i++;
  if (tAbs >= poses[n - 1].time) i = n - 2;
  const pA = poses[i];
  const pB = poses[i + 1];
  const u = _clamp01((tAbs - pA.time) / (pB.time - pA.time || 1));

  const keys = new Set();
  for (const p of poses) for (const k of Object.keys(p.joints)) keys.add(k);
  const joints = {};
  const quatAt = (pose, key) => eulerToQuatXYZ(pose.joints[key] || [0, 0, 0]);
  for (const key of keys) {
    let q;
    if (n === 2) {
      q = slerpQuat(quatAt(pA, key), quatAt(pB, key), u);
    } else {
      const q0 = quatAt(poses[Math.max(0, i - 1)], key);
      const q1 = quatAt(pA, key);
      const q2 = quatAt(pB, key);
      const q3 = quatAt(poses[Math.min(n - 1, i + 2)], key);
      q = squadQuat(q0, q1, q2, q3, u);
    }
    joints[key] = quatToEulerXYZ(q);
  }

  const hipsAt = (pose) => (pose.hips ? pose.hips : [0, 0, 0]);
  let hips;
  if (n === 2) {
    hips = _lerp3(hipsAt(pA), hipsAt(pB), u);
  } else {
    hips = catmullRomPoint(
      hipsAt(poses[Math.max(0, i - 1)]),
      hipsAt(pA),
      hipsAt(pB),
      hipsAt(poses[Math.min(n - 1, i + 2)]),
      u,
      curve.type,
    );
  }
  return { joints, hips };
}

function _cloneJoints(joints) {
  const out = {};
  for (const [k, v] of Object.entries(joints)) out[k] = [...v];
  return out;
}

// Smallest absolute difference between two angles in degrees (wrap-aware).
function _angDiffDeg(a, b) {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return Math.abs(d);
}

// Max deviation between sampling the curve exactly at each control pose
// time and the pose itself. Must be ~0: SQUAD and Catmull-Rom both pass
// through their control points. Returns { maxRotDeg, maxPosMm }.
export function poseCurveMaxDeviation(curve) {
  let maxRotDeg = 0;
  let maxPosMm = 0;
  for (const pose of curve.poses) {
    const s = samplePoseCurve(curve, pose.time - curve._t0);
    for (const [key, euler] of Object.entries(pose.joints)) {
      const got = s.joints[key] || [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        maxRotDeg = Math.max(maxRotDeg, _angDiffDeg(got[k], euler[k]));
      }
    }
    if (pose.hips) {
      const d = Math.hypot(
        s.hips[0] - pose.hips[0],
        s.hips[1] - pose.hips[1],
        s.hips[2] - pose.hips[2],
      );
      maxPosMm = Math.max(maxPosMm, d * 1000);
    }
  }
  return { maxRotDeg, maxPosMm };
}

export { AXES };
