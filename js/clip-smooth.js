// clip-smooth.js — pure clip smoothing / repair for flat quaternion tracks.
// No THREE, no DOM — works in Node + browser, like js/clip-tracks.js.
//
// Data model: ONE bone, ONE track: times[] (seconds, ascending) + quats
// flat Float32Array [x, y, z, w] per keyframe. This is the per-bone output
// of combineAxisTracksToQuats() in js/clip-tracks.js. Every function takes
// fresh input and returns NEW arrays — inputs are never mutated.
//
// Diagnosis it was built from (boss1_rigged_14clips_11_ttih.glb, measured
// 2026-11-30): 30 spikes (step > 15 deg AND > 4x median) in 5 of 14 clips
// (Attack_Punch 3, Attack_Slash 9, worst 35.87 deg on UpperArm.R, Jump 4,
// Kick 5, Wave 9; the other 9 clips 0 spikes); mean step < 2.2 deg on all
// clips; seam Idle/Walk/Run ~0.03 deg (already seamless), Death 72 deg /
// Sit 86 deg (one-shot clips — do NOT force a seam on those).
//
// Integration note — why js/catmullrom.js is NOT imported here:
// js/catmullrom.js works on POSE curves ({ time, joints: { boneKey:
// [x, y, z] Euler deg } } with the packs.js bone keys) and blends rotations
// with SQUAD. This module works on FLAT per-bone quaternion tracks — a
// different data model. To use both: convert a pose curve to per-bone quat
// tracks first (eulerToQuatXYZ per bone, or combineAxisTracksToQuats for
// per-axis tracks), then call resampleQuatTrack / smoothQuatTrack per bone.
// A future bridge could resample a pose curve by resampling each bone's
// quat track and converting back with quatToEulerXYZ.
//
// Imports are read-only: quat helpers from ./clip-tracks.js and spring
// primitives (createSpring, stepSpring) from ./secondary-motion.js.
// NOTE: clip-tracks.js exports NO slerp, so _slerp is implemented locally
// (shortest-arc, with nlerp fallback near identity).

import {
  quatNormalize,
  quatMultiply,
  quatInverse,
} from './clip-tracks.js';
import { createSpring, stepSpring } from './secondary-motion.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const IDENTITY_QUAT = [0, 0, 0, 1];

// ---------------------------------------------------------------------------
// Local helpers (not exported)
// ---------------------------------------------------------------------------

function _getQuat(quats, i) {
  const o = i * 4;
  return [quats[o], quats[o + 1], quats[o + 2], quats[o + 3]];
}

function _clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Shortest-arc slerp (clip-tracks.js has no slerp export). a, b are
// [x, y, z, w] arrays; returns a new normalized [x, y, z, w] array.
function _slerp(a, b, t) {
  let [bx, by, bz, bw] = b;
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw;
    dot = -dot;
  }
  if (dot > 0.9995) {
    // Nearly identical: normalized lerp is exact enough and stable.
    return quatNormalize([
      a[0] + (bx - a[0]) * t,
      a[1] + (by - a[1]) * t,
      a[2] + (bz - a[2]) * t,
      a[3] + (bw - a[3]) * t,
    ]);
  }
  const theta = Math.acos(_clamp(dot, -1, 1));
  const sinTheta = Math.sin(theta);
  const s0 = Math.sin((1 - t) * theta) / sinTheta;
  const s1 = Math.sin(t * theta) / sinTheta;
  return quatNormalize([
    a[0] * s0 + bx * s1,
    a[1] * s0 + by * s1,
    a[2] * s0 + bz * s1,
    a[3] * s0 + bw * s1,
  ]);
}

// Quaternion -> log map: axis * angle (radians), |v| <= PI. The angle is
// folded into (-PI, PI] so the log vector is continuous near identity.
// NOTE (boss1 fix 2026-12-01): s MUST use the unfolded half-angle. The
// old code folded theta first, then sin(theta/2) had the opposite sign
// for w < 0 (theta > PI), so the log came back mirrored — a 228 deg
// rotation logged as +131 deg. That mirrored the resampled track and
// produced single-frame 97-137 deg pops wherever a joint passed 180 deg
// (boss1 Crouch/Sit UpperLeg). The fix is one line: compute s first.
function _quatLog(q) {
  const [x, y, z, w] = quatNormalize(q);
  let theta = 2 * Math.acos(_clamp(w, -1, 1)); // [0, 2*PI]
  const s = Math.sin(theta / 2);
  if (Math.abs(s) < 1e-12) return [0, 0, 0];
  if (theta > Math.PI) theta -= 2 * Math.PI; // (-PI, PI]
  const k = theta / s;
  return [x * k, y * k, z * k];
}

// Log map -> quaternion.
function _quatExp(v) {
  const theta = Math.hypot(v[0], v[1], v[2]);
  if (theta < 1e-12) return [0, 0, 0, 1];
  const s = Math.sin(theta / 2) / theta;
  return [v[0] * s, v[1] * s, v[2] * s, Math.cos(theta / 2)];
}

// Unwrap a log track across the +/-PI branch cut. The log of a rotation
// is only defined up to adding 2*PI along the axis: the alternative
// branch of v (magnitude m) is v * (1 - 2*PI/m). When a joint passes
// 180 deg the folded log jumps from +PI to -PI (a ~6.28 rad step for a
// ~0 deg motion); the unwrap keeps whichever branch is closer to the
// previous sample, so the track stays continuous. The unwrapped magnitude
// may exceed PI — _quatExp handles any magnitude. Returns a NEW array.
function _unwrapLogs(logs) {
  const out = logs.map((v) => [v[0], v[1], v[2]]);
  for (let i = 1; i < out.length; i++) {
    const v = out[i], p = out[i - 1];
    const m = Math.hypot(v[0], v[1], v[2]);
    if (m < 1e-12) continue;
    const f = 1 - (2 * Math.PI) / m;
    const alt = [v[0] * f, v[1] * f, v[2] * f];
    const dCur = Math.hypot(v[0] - p[0], v[1] - p[1], v[2] - p[2]);
    const dAlt = Math.hypot(alt[0] - p[0], alt[1] - p[1], alt[2] - p[2]);
    if (dAlt < dCur) out[i] = alt;
  }
  return out;
}

// Axis-angle (axis unit [x,y,z], angleDeg) -> quaternion.
function _axisAngleQuat(axis, angleDeg) {
  const half = (angleDeg * DEG2RAD) / 2;
  const s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}

// Axis-angle of a unit quaternion: { axis, angleDeg }. Angle in [0, 180].
function _quatAxisAngle(q) {
  const [x, y, z, w] = quatNormalize(q);
  const wc = _clamp(w, -1, 1);
  const angleDeg = 2 * Math.acos(wc) * RAD2DEG;
  const s = Math.sin(Math.acos(wc));
  if (Math.abs(s) < 1e-12) return { axis: [1, 0, 0], angleDeg };
  return { axis: [x / s, y / s, z / s], angleDeg };
}

function _dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Centripetal Catmull-Rom (alpha = 0.5) on 3-vectors, u in [0, 1] from p1
// to p2. Passes exactly through p1 at u = 0 and p2 at u = 1. Duplicate
// neighbours (zero-length chord) are handled: the lerp degenerates to the
// later point, which is the correct limit.
function _centripetalCR(p0, p1, p2, p3, u) {
  const t0 = 0;
  const t1 = t0 + Math.pow(_dist3(p0, p1), 0.5);
  const t2 = t1 + Math.pow(_dist3(p1, p2), 0.5);
  const t3 = t2 + Math.pow(_dist3(p2, p3), 0.5);
  if (t2 - t1 < 1e-12) return [p1[0], p1[1], p1[2]];
  const t = t1 + (t2 - t1) * _clamp(u, 0, 1);
  const lerp = (a, b, ta, tb) => {
    if (tb - ta < 1e-12) return [b[0], b[1], b[2]];
    const f = (t - ta) / (tb - ta);
    return [
      a[0] + (b[0] - a[0]) * f,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
    ];
  };
  const A1 = lerp(p0, p1, t0, t1);
  const A2 = lerp(p1, p2, t1, t2);
  const A3 = lerp(p2, p3, t2, t3);
  const B1 = lerp(A1, A2, t0, t2);
  const B2 = lerp(A2, A3, t1, t3);
  return lerp(B1, B2, t1, t2);
}

// Steps (deg) between consecutive samples of a sign-continuous track.
function _stepsDeg(quats) {
  const n = Math.floor(quats.length / 4);
  const steps = [];
  for (let i = 1; i < n; i++) {
    steps.push(quatAngleDeg(_getQuat(quats, i - 1), _getQuat(quats, i)));
  }
  return steps;
}

function _median(sortedAsc) {
  const n = sortedAsc.length;
  if (!n) return 0;
  const mid = n >> 1;
  return n % 2 ? sortedAsc[mid] : (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
}

// ---------------------------------------------------------------------------
// Exported API
// ---------------------------------------------------------------------------

// Angle in degrees between two quaternions (double-cover aware: q and -q
// are the same rotation, angle 0).
export function quatAngleDeg(a, b) {
  const na = quatNormalize(a);
  const nb = quatNormalize(b);
  const dot = Math.abs(
    na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] + na[3] * nb[3],
  );
  return 2 * Math.acos(_clamp(dot, 0, 1)) * RAD2DEG;
}

// New Float32Array with sign flips removed: consecutive quats are flipped
// so their dot product is >= 0. Input is never mutated.
export function ensureQuatSignContinuity(quats) {
  const n = Math.floor(quats.length / 4);
  const out = new Float32Array(quats.length);
  for (let i = 0; i < n; i++) {
    let [x, y, z, w] = _getQuat(quats, i);
    if (i > 0) {
      const o = (i - 1) * 4;
      const dot = x * out[o] + y * out[o + 1] + z * out[o + 2] + w * out[o + 3];
      if (dot < 0) {
        x = -x; y = -y; z = -z; w = -w;
      }
    }
    const o = i * 4;
    out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = w;
  }
  return out;
}

// Jitter report for one track. A step is a spike when it is > 15 deg AND
// > 4x the median step (median floored at 0.5 deg so a near-static track
// does not flag its ordinary steps). spikes[].index is the LATER sample of
// the step; spikes[].time is times[index]. seamDeg is the angle between the
// first and last quat.
export function measureTrackJitter(times, quats) {
  const n = Math.floor(quats.length / 4);
  const steps = _stepsDeg(ensureQuatSignContinuity(quats));
  const sorted = [...steps].sort((a, b) => a - b);
  const median = Math.max(_median(sorted), 0.5);
  const maxStepDeg = steps.length ? Math.max(...steps) : 0;
  const meanStepDeg = steps.length
    ? steps.reduce((s, v) => s + v, 0) / steps.length
    : 0;
  const spikes = [];
  for (let i = 0; i < steps.length; i++) {
    if (steps[i] > 15 && steps[i] > 4 * median) {
      spikes.push({ index: i + 1, time: times[i + 1], stepDeg: steps[i] });
    }
  }
  return {
    count: spikes.length,
    maxStepDeg,
    meanStepDeg,
    medianStepDeg: _median(sorted),
    spikes,
    seamDeg: measureSeam(quats),
  };
}

// Replace spike samples by slerp between the nearest GOOD samples on each
// side, so a run of consecutive spike samples is repaired as one span.
// Which sample is "bad": the later sample of each spike step (index in
// measureTrackJitter spikes). A run touching the start/end of the track has
// only one good neighbour and is filled with that neighbour's quat.
// Returns { quats, repaired: [{ index, time, beforeStepDeg, afterStepDeg }] }
// where before/afterStepDeg are the steps INTO the repaired sample before
// and after the repair. Input is never mutated.
export function repairSpikes(times, quats, opts = {}) {
  const cont = ensureQuatSignContinuity(quats);
  const n = Math.floor(cont.length / 4);
  const out = new Float32Array(cont);
  const before = _stepsDeg(cont); // before[i] = step into sample i + 1
  const m = measureTrackJitter(times, cont);
  const bad = new Set(m.spikes.map((s) => s.index));
  const repaired = [];
  if (!bad.size || n < 3) return { quats: out, repaired };

  // Group bad indices into maximal consecutive runs.
  const sortedBad = [...bad].sort((a, b) => a - b);
  const runs = [];
  let runStart = sortedBad[0];
  let prev = sortedBad[0];
  for (let k = 1; k < sortedBad.length; k++) {
    if (sortedBad[k] === prev + 1) {
      prev = sortedBad[k];
    } else {
      runs.push([runStart, prev]);
      runStart = sortedBad[k];
      prev = sortedBad[k];
    }
  }
  runs.push([runStart, prev]);

  for (const [a, b] of runs) {
    const prevGood = a - 1;
    const nextGood = b + 1;
    for (let j = a; j <= b; j++) {
      let replacement;
      if (prevGood >= 0 && nextGood < n) {
        const span = (times[nextGood] - times[prevGood]) || 1;
        const u = (times[j] - times[prevGood]) / span;
        replacement = _slerp(_getQuat(cont, prevGood), _getQuat(cont, nextGood), u);
      } else if (prevGood >= 0) {
        replacement = _getQuat(cont, prevGood);
      } else {
        replacement = _getQuat(cont, nextGood);
      }
      const o = j * 4;
      out[o] = replacement[0];
      out[o + 1] = replacement[1];
      out[o + 2] = replacement[2];
      out[o + 3] = replacement[3];
    }
  }

  const after = _stepsDeg(out);
  for (const j of sortedBad) {
    repaired.push({
      index: j,
      time: times[j],
      beforeStepDeg: j > 0 ? before[j - 1] : 0,
      afterStepDeg: j > 0 ? after[j - 1] : 0,
    });
  }
  return { quats: out, repaired };
}

// Savitzky-Golay smoothing (window 5, poly 2, coefficients
// [-3, 12, 17, 12, -3] / 35) applied per quat component after sign
// continuity, then each sample is re-normalized. loop = true wraps the
// window indices around the track AND forces the last sample to equal the
// first (a loop clip duplicates its start pose at the end), so the seam
// stays exactly 0. Non-loop: the window shrinks at the edges — SG window 3
// poly 2 is the identity ([0, 1, 0]), so the two samples at each end are
// left unchanged. window must be 5 (default) or 3 (identity everywhere).
export function smoothQuatTrack(times, quats, opts = {}) {
  const window = opts.window !== undefined ? opts.window : 5;
  const loop = !!opts.loop;
  if (window !== 5 && window !== 3) {
    throw new RangeError(`smoothQuatTrack: window must be 5 or 3, got ${window}`);
  }
  const cont = ensureQuatSignContinuity(quats);
  const n = Math.floor(cont.length / 4);
  const out = new Float32Array(cont);
  if (n < 3 || window === 3) return out;
  const SG = [-3, 12, 17, 12, -3];
  for (let i = 0; i < n; i++) {
    if (!loop && (i < 2 || i > n - 3)) continue; // shrunk window = identity
    const acc = [0, 0, 0, 0];
    for (let k = -2; k <= 2; k++) {
      const src = loop
        ? (((i + k) % n) + n) % n
        : i + k;
      const o = src * 4;
      const c = SG[k + 2] / 35;
      acc[0] += cont[o] * c;
      acc[1] += cont[o + 1] * c;
      acc[2] += cont[o + 2] * c;
      acc[3] += cont[o + 3] * c;
    }
    const norm = quatNormalize(acc);
    const o = i * 4;
    out[o] = norm[0];
    out[o + 1] = norm[1];
    out[o + 2] = norm[2];
    out[o + 3] = norm[3];
  }
  if (loop && n > 1) {
    // A loop clip's last keyframe IS its first pose: force exact equality
    // so the seam is 0, not just small.
    out[(n - 1) * 4] = out[0];
    out[(n - 1) * 4 + 1] = out[1];
    out[(n - 1) * 4 + 2] = out[2];
    out[(n - 1) * 4 + 3] = out[3];
  }
  return out;
}

// Catmull-Rom resample in log space (quat -> axis-angle vector, CR per
// component, exp back to quat). Centripetal parameterization (alpha 0.5).
// Passes EXACTLY through every control quat: an outTime equal to a control
// time (within 1e-9 s) copies that control quat verbatim. Out-of-range
// outTimes clamp to the first / last quat. Input is never mutated.
export function resampleQuatTrack(times, quats, outTimes) {
  const n = Math.floor(quats.length / 4);
  const out = new Float32Array(outTimes.length * 4);
  if (!n) return out;
  const cont = ensureQuatSignContinuity(quats);
  // Global sign: keep w of the first quat >= 0 so the log map stays in
  // (-PI, PI] on the short side for ordinary joint rotations.
  if (n > 0 && cont[3] < 0) {
    for (let i = 0; i < cont.length; i++) cont[i] = -cont[i];
  }
  const logs = [];
  for (let i = 0; i < n; i++) logs.push(_quatLog(_getQuat(cont, i)));
  const unwrapped = _unwrapLogs(logs);
  for (let k = 0; k < outTimes.length; k++) {
    const t = outTimes[k];
    let q;
    if (t <= times[0]) {
      q = _getQuat(cont, 0);
    } else if (t >= times[n - 1]) {
      q = _getQuat(cont, n - 1);
    } else {
      // Exact control time: copy verbatim (guarantees < 1e-6 deg error).
      let exact = -1;
      for (let i = 0; i < n; i++) {
        if (Math.abs(t - times[i]) < 1e-9) { exact = i; break; }
      }
      if (exact >= 0) {
        q = _getQuat(cont, exact);
      } else {
        let i = 0;
        while (i < n - 2 && times[i + 1] < t) i++;
        const span = (times[i + 1] - times[i]) || 1;
        const u = (t - times[i]) / span;
        const p0 = unwrapped[Math.max(0, i - 1)];
        const p1 = unwrapped[i];
        const p2 = unwrapped[i + 1];
        const p3 = unwrapped[Math.min(n - 1, i + 2)];
        q = _quatExp(_centripetalCR(p0, p1, p2, p3, u));
      }
    }
    const norm = quatNormalize(q);
    const o = k * 4;
    out[o] = norm[0];
    out[o + 1] = norm[1];
    out[o + 2] = norm[2];
    out[o + 3] = norm[3];
  }
  return out;
}

// Catmull-Rom resample of a vec3 track (e.g. joint translation), per
// component, same centripetal parameterization and exact-control-time rule
// as resampleQuatTrack. values is flat [x, y, z] per keyframe.
export function resampleVec3Track(times, values, outTimes) {
  const n = Math.floor(values.length / 3);
  const out = new Float32Array(outTimes.length * 3);
  if (!n) return out;
  const pts = [];
  for (let i = 0; i < n; i++) {
    pts.push([values[i * 3], values[i * 3 + 1], values[i * 3 + 2]]);
  }
  for (let k = 0; k < outTimes.length; k++) {
    const t = outTimes[k];
    let p;
    if (t <= times[0]) {
      p = pts[0];
    } else if (t >= times[n - 1]) {
      p = pts[n - 1];
    } else {
      let exact = -1;
      for (let i = 0; i < n; i++) {
        if (Math.abs(t - times[i]) < 1e-9) { exact = i; break; }
      }
      if (exact >= 0) {
        p = pts[exact];
      } else {
        let i = 0;
        while (i < n - 2 && times[i + 1] < t) i++;
        const span = (times[i + 1] - times[i]) || 1;
        const u = (t - times[i]) / span;
        p = _centripetalCR(
          pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(n - 1, i + 2)], u,
        );
      }
    }
    const o = k * 3;
    out[o] = p[0];
    out[o + 1] = p[1];
    out[o + 2] = p[2];
  }
  return out;
}

// Clamp joint flexion: the rotation of q relative to restQuat
// (q * rest^-1) is limited to maxFlexDeg, keeping its rotation axis.
// Samples already within the limit are returned bit-identical.
// Returns { quats, clamped: [{ index, time, beforeDeg, afterDeg }] }.
export function clampJointFlexion(times, quats, restQuat, maxFlexDeg) {
  const n = Math.floor(quats.length / 4);
  const out = new Float32Array(quats);
  const restInv = quatInverse(restQuat);
  const clamped = [];
  for (let i = 0; i < n; i++) {
    const q = _getQuat(quats, i);
    const rel = quatMultiply(q, restInv);
    const { axis, angleDeg } = _quatAxisAngle(rel);
    // 1e-4 deg epsilon: a quat stored as float32 measures its own angle
    // with ~1e-5 deg of noise, so a sample exactly at the limit must not
    // be "clamped" to itself.
    if (angleDeg > maxFlexDeg + 1e-4) {
      const limited = _axisAngleQuat(axis, maxFlexDeg);
      const fixed = quatMultiply(limited, restQuat);
      const norm = quatNormalize(fixed);
      const o = i * 4;
      out[o] = norm[0];
      out[o + 1] = norm[1];
      out[o + 2] = norm[2];
      out[o + 3] = norm[3];
      clamped.push({
        index: i,
        time: times[i],
        beforeDeg: angleDeg,
        afterDeg: quatAngleDeg(_getQuat(out, i), restQuat),
      });
    }
  }
  return { quats: out, clamped };
}

// Secondary motion on a quat track, in log space, using the damped springs
// from js/secondary-motion.js (createSpring / stepSpring). Model (same as
// that module): the spring follows a DELAYED copy of the log-space signal
// (delayed by lagFrames samples); offset = spring - current; the offset is
// added back and clamped to maxOffsetDeg. Springs start at rest at the
// first sample, so a track that starts at rest gets zero initial offset.
// settled is true when the offset stays below 5% of its peak through the
// last 10% of the clip. Defaults: stiffness 80, damping 10 (hand-like,
// soft), lagFrames 2, maxOffsetDeg 8, fps 30 (dt comes from `times` when
// available, fps is only the fallback).
export function addSecondaryMotionToQuatTrack(times, quats, opts = {}) {
  const lagFrames = opts.lagFrames !== undefined ? opts.lagFrames : 2;
  const stiffness = opts.stiffness !== undefined ? opts.stiffness : 80;
  const damping = opts.damping !== undefined ? opts.damping : 10;
  const maxOffsetDeg = opts.maxOffsetDeg !== undefined ? opts.maxOffsetDeg : 8;
  const fps = opts.fps !== undefined ? opts.fps : 30;
  const n = Math.floor(quats.length / 4);
  const cont = ensureQuatSignContinuity(quats);
  const out = new Float32Array(cont);
  if (n < 2) return { quats: out, maxOffsetDeg: 0, settled: true };
  const logs = [];
  for (let i = 0; i < n; i++) logs.push(_quatLog(_getQuat(cont, i)));
  const unwrapped = _unwrapLogs(logs);
  const springs = [0, 1, 2].map(() => {
    const s = createSpring({ stiffness, damping });
    return s;
  });
  // Start at rest at the first pose (no spurious offset at sample 0).
  for (let k = 0; k < 3; k++) springs[k].x = unwrapped[0][k];
  const maxOffsetRad = maxOffsetDeg * DEG2RAD;
  const offsetMags = [];
  let peakOffsetDeg = 0;
  for (let i = 0; i < n; i++) {
    const dt = i === 0
      ? (times.length > 1 ? times[1] - times[0] : 1 / fps)
      : (times[i] - times[i - 1] || 1 / fps);
    const delayed = unwrapped[Math.max(0, i - lagFrames)];
    const offset = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      stepSpring(springs[k], delayed[k], dt, { stiffness, damping });
      offset[k] = springs[k].x - unwrapped[i][k];
    }
    // Clamp the offset vector magnitude to maxOffsetDeg.
    const mag = Math.hypot(offset[0], offset[1], offset[2]);
    if (mag > maxOffsetRad) {
      const f = maxOffsetRad / mag;
      offset[0] *= f; offset[1] *= f; offset[2] *= f;
    }
    const appliedMag = Math.hypot(offset[0], offset[1], offset[2]);
    offsetMags.push(appliedMag);
    peakOffsetDeg = Math.max(peakOffsetDeg, appliedMag * RAD2DEG);
    const combined = [
      unwrapped[i][0] + offset[0],
      unwrapped[i][1] + offset[1],
      unwrapped[i][2] + offset[2],
    ];
    const q = quatNormalize(_quatExp(combined));
    const o = i * 4;
    out[o] = q[0]; out[o + 1] = q[1]; out[o + 2] = q[2]; out[o + 3] = q[3];
  }
  const tailCount = Math.max(1, Math.floor(n * 0.1));
  const tail = offsetMags.slice(n - tailCount);
  const tailMax = Math.max(...tail);
  // The applied offset is clamped by construction; the min() only removes
  // float64 rounding noise that could report e.g. 8.000000000000002.
  peakOffsetDeg = Math.min(peakOffsetDeg, maxOffsetDeg);
  const settled = peakOffsetDeg <= 0 || tailMax < 0.05 * (peakOffsetDeg * DEG2RAD);
  return { quats: out, maxOffsetDeg: peakOffsetDeg, settled };
}

// Anticipation: find the frame of peak angular velocity (largest step
// between consecutive samples), add a wind-up rotation OPPOSITE to the
// peak motion direction over windupFrames before it (ramping up to
// windupDeg at the frame just before the peak), and an overshoot along the
// motion direction after the peak (windupDeg * 0.5, decaying linearly to 0
// over windupFrames). The peak sample itself and both clip ends (samples
// 0 and n-1) are never changed. Returns { quats, peakIndex, peakTime }.
// fps is accepted for signature compatibility; timing comes from `times`.
export function addAnticipation(times, quats, opts = {}) {
  const windupDeg = opts.windupDeg !== undefined ? opts.windupDeg : 10;
  const windupFrames = opts.windupFrames !== undefined ? opts.windupFrames : 3;
  const n = Math.floor(quats.length / 4);
  const out = new Float32Array(quats);
  if (n < 3) {
    return { quats: out, peakIndex: 0, peakTime: times[0] !== undefined ? times[0] : 0 };
  }
  const cont = ensureQuatSignContinuity(quats);
  const steps = _stepsDeg(cont);
  let peakIndex = 1;
  let peakStep = steps[0];
  for (let i = 1; i < steps.length; i++) {
    if (steps[i] > peakStep) {
      peakStep = steps[i];
      peakIndex = i + 1;
    }
  }
  const peakTime = times[peakIndex];
  if (peakStep < 1e-6) return { quats: out, peakIndex, peakTime };
  const delta = quatMultiply(_getQuat(cont, peakIndex), quatInverse(_getQuat(cont, peakIndex - 1)));
  const { axis } = _quatAxisAngle(delta);

  // Wind-up before the peak: opposite direction, ramping to -windupDeg.
  const windStart = Math.max(1, peakIndex - windupFrames);
  const windSpan = peakIndex - windStart;
  for (let j = windStart; j < peakIndex; j++) {
    const ramp = windSpan > 0 ? (j - windStart + 1) / windSpan : 1;
    const wq = _axisAngleQuat(axis, -windupDeg * ramp);
    const fixed = quatNormalize(quatMultiply(wq, _getQuat(cont, j)));
    const o = j * 4;
    out[o] = fixed[0]; out[o + 1] = fixed[1]; out[o + 2] = fixed[2]; out[o + 3] = fixed[3];
  }
  // Overshoot after the peak: same direction, windupDeg * 0.5 decaying.
  const overEnd = Math.min(n - 2, peakIndex + windupFrames);
  for (let j = peakIndex + 1; j <= overEnd; j++) {
    const ramp = 1 - (j - peakIndex) / windupFrames;
    const oq = _axisAngleQuat(axis, windupDeg * 0.5 * ramp);
    const fixed = quatNormalize(quatMultiply(oq, _getQuat(cont, j)));
    const o = j * 4;
    out[o] = fixed[0]; out[o + 1] = fixed[1]; out[o + 2] = fixed[2]; out[o + 3] = fixed[3];
  }
  return { quats: out, peakIndex, peakTime };
}

// Seam angle (deg) between the first and last quat of a track.
export function measureSeam(quats) {
  const n = Math.floor(quats.length / 4);
  if (n < 2) return 0;
  return quatAngleDeg(_getQuat(quats, 0), _getQuat(quats, n - 1));
}
