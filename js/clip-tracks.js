// clip-tracks.js — pure rotation + track math shared by mocap import and
// GLB export. No THREE, no DOM — works in Node + browser, like
// js/testrig-measure.js.
// Conventions match THREE r160 Euler default order 'XYZ' and Quaternion:
// quatToEulerXYZ / eulerToQuatXYZ are exact inverses away from gimbal lock,
// using the same formulas as THREE. The viewer sets bone.rotation[axis]
// per axis track with that order, and the exporter combines per-axis
// tracks back into one quaternion track per bone with the same order.

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function quatNormalize(q) {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

// Hamilton product a * b: rotate by b first, then by a (THREE convention).
export function quatMultiply(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

// Inverse of a unit quaternion (conjugate). Normalised first for safety.
export function quatInverse(q) {
  const [x, y, z, w] = quatNormalize(q);
  return [-x, -y, -z, w];
}

// Apply a unit quaternion to a vector: q * v * q^-1.
export function quatApply(q, v) {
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

// Shortest-arc quaternion rotating unit vector a onto unit vector b.
// Handles the opposite-vector case (180 deg) with an arbitrary
// perpendicular axis. (Same math as THREE.Quaternion.setFromUnitVectors.)
export function quatFromUnitVectors(a, b) {
  let r = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + 1;
  let x, y, z;
  if (r < 1e-6) {
    // a and b are (nearly) opposite: pick any perpendicular axis.
    r = 0;
    if (Math.abs(a[0]) > Math.abs(a[2])) {
      x = -a[1]; y = a[0]; z = 0;
    } else {
      x = 0; y = -a[2]; z = a[1];
    }
  } else {
    x = a[1] * b[2] - a[2] * b[1];
    y = a[2] * b[0] - a[0] * b[2];
    z = a[0] * b[1] - a[1] * b[0];
  }
  return quatNormalize([x, y, z, r]);
}

// Quaternion -> Euler XYZ in degrees (THREE.Euler order 'XYZ', same as
// Euler.setFromQuaternion). Gimbal lock (|m13| ~ 1): x from m32/m22, z = 0.
export function quatToEulerXYZ(q) {
  const [x, y, z, w] = quatNormalize(q);
  const m13 = 2 * (x * z + y * w);
  const m23 = 2 * (y * z - x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  const m12 = 2 * (x * y - z * w);
  const m11 = 1 - 2 * (y * y + z * z);
  const m32 = 2 * (y * z + x * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const yAng = Math.asin(Math.max(-1, Math.min(1, m13)));
  let xAng, zAng;
  if (Math.abs(m13) < 0.9999999) {
    xAng = Math.atan2(-m23, m33);
    zAng = Math.atan2(-m12, m11);
  } else {
    xAng = Math.atan2(m32, m22);
    zAng = 0;
  }
  return [xAng * RAD2DEG, yAng * RAD2DEG, zAng * RAD2DEG];
}

// Euler XYZ in degrees -> quaternion (THREE.Quaternion.setFromEuler 'XYZ').
export function eulerToQuatXYZ(deg) {
  const hx = (deg[0] * DEG2RAD) / 2;
  const hy = (deg[1] * DEG2RAD) / 2;
  const hz = (deg[2] * DEG2RAD) / 2;
  const c1 = Math.cos(hx), c2 = Math.cos(hy), c3 = Math.cos(hz);
  const s1 = Math.sin(hx), s2 = Math.sin(hy), s3 = Math.sin(hz);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

// Quaternion -> Euler angles (degrees) for a LISTED axis order — the exact
// inverse of eulerToQuatOrdered(angles, order).
// VIDEOMOCAP-ALLPAGES 2026-12-01: buildBVH (js/bvh-export.js) wrote Euler
// XYZ values into Zrotation/Xrotation/Yrotation (ZXY) slots, so every BVH
// it exported recomposed to a DIFFERENT rotation on re-import — measured
// joint-angle error up to 81,6° (MonkForm knee_L), mean 4,6–9,1° on all 5
// video-mocap clips. The fix converts XYZ -> ZXY here before writing.
// Supported orders (the ones BVH files + this repo actually use):
//   ['x','y','z'] R = Rx*Ry*Rz (THREE 'XYZ', same as quatToEulerXYZ),
//   ['z','x','y'] R = Rz*Rx*Ry (repo BVH channels Zrotation Xrotation Yrotation),
//   ['z','y','x'] R = Rz*Ry*Rx (Python pipeline + CMU files: Zrotation Yrotation Xrotation).
// Any other order throws — a caller must not silently misread a file whose
// order it cannot convert. Returns {x, y, z} (degrees, axis-named).
export function quatToEulerOrdered(q, order) {
  const [x, y, z, w] = quatNormalize(q);
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  const key = (order || []).join('');
  const clamp1 = (v) => Math.max(-1, Math.min(1, v));
  if (key === 'xyz') {
    const e = quatToEulerXYZ(q);
    return { x: e[0], y: e[1], z: e[2] };
  }
  if (key === 'zxy') {
    // R = Rz*Rx*Ry: R[2][1] = sin x.
    const ex = Math.asin(clamp1(R[2][1]));
    if (Math.abs(Math.cos(ex)) > 1e-6) {
      return {
        x: ex * RAD2DEG,
        y: Math.atan2(-R[2][0], R[2][2]) * RAD2DEG,
        z: Math.atan2(-R[0][1], R[1][1]) * RAD2DEG,
      };
    }
    return { x: ex * RAD2DEG, y: Math.atan2(R[0][2], R[0][0]) * RAD2DEG, z: 0 };
  }
  if (key === 'zyx') {
    // R = Rz*Ry*Rx: R[2][0] = -sin y.
    const ey = Math.asin(clamp1(-R[2][0]));
    if (Math.abs(Math.cos(ey)) > 1e-6) {
      return {
        x: Math.atan2(R[2][1], R[2][2]) * RAD2DEG,
        y: ey * RAD2DEG,
        z: Math.atan2(R[1][0], R[0][0]) * RAD2DEG,
      };
    }
    return { x: Math.atan2(-R[1][2], R[1][1]) * RAD2DEG, y: ey * RAD2DEG, z: 0 };
  }
  throw new Error(`quatToEulerOrdered: unsupported order "${(order || []).join(',')}" (supported: xyz, zxy, zyx)`);
}

// Quaternion -> Euler ZXY degrees as [x, y, z] (array shape matches the
// local quatToEulerZXY helpers in js/videomocap-mixer.js,
// js/fbx-to-bvh-app.js and js/mocap-ai-fixer.js). R = Rz*Rx*Ry.
export function quatToEulerZXY(q) {
  const e = quatToEulerOrdered(q, ['z', 'x', 'y']);
  return [e.x, e.y, e.z];
}

const IDENTITY_QUAT = [0, 0, 0, 1];

// Euler angles in degrees, composed in the LISTED axis order:
// eulerToQuatOrdered({x, y, z}, ['z','x','y']) = qz * qx * qy — the BVH
// ZXY convention (channels listed Zrotation Xrotation Yrotation), which is
// also what THREE.Euler(x, y, z, 'ZXY') produces. Order ['x','y','z'] is
// identical to eulerToQuatXYZ. Any permutation of x/y/z works.
export function eulerToQuatOrdered(angles, order) {
  const single = {
    x: eulerToQuatXYZ([angles.x || 0, 0, 0]),
    y: eulerToQuatXYZ([0, angles.y || 0, 0]),
    z: eulerToQuatXYZ([0, 0, angles.z || 0]),
  };
  let q = IDENTITY_QUAT;
  for (const axis of order) {
    if (!single[axis]) throw new Error(`bad euler order axis: ${axis}`);
    q = quatMultiply(q, single[axis]);
  }
  return q;
}

// ---------- quadruped + multi-form helpers (2026-11-30) ----------
// Pure, no THREE/DOM. Used by the play guard (via the pages) and by
// test/test-quadruped-clips.js. All angles in degrees unless noted.

// Linear sample of one axis track at time t (seconds). Tracks are dense
// (24 fps) so linear interpolation is exact enough for measurement.
export function sampleTrackAt(track, t) {
  const { times, values } = track;
  if (!times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[times.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const u = (t - times[i]) / (times[i + 1] - times[i] || 1);
  return values[i] + (values[i + 1] - values[i]) * u;
}

// Diagonal-gait phase check for a quad KIND_TRACKS entry (walk/run).
// Ideal trot: frontLegL and hindLegR share a phase, frontLegR and
// hindLegL share a phase, and the two pairs are half a cycle apart.
// Returns { pairAErr, pairBErr, separationErr, ok } in cycles (0 = perfect).
export function quadDiagonalPhaseError(kindTracks) {
  const phaseOf = (bone) => {
    const tr = (kindTracks || []).find((t) => t.bone === bone && t.axis === 'x');
    return tr ? ((tr.phase % 1) + 1) % 1 : null;
  };
  const fl = phaseOf('frontLegL'), hr = phaseOf('hindLegR');
  const fr = phaseOf('frontLegR'), hl = phaseOf('hindLegL');
  if (fl === null || hr === null || fr === null || hl === null) {
    return { pairAErr: 1, pairBErr: 1, separationErr: 1, ok: false, reason: 'missing leg track' };
  }
  const circ = (a, b) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));
  const pairAErr = circ(fl, hr);
  const pairBErr = circ(fr, hl);
  const separationErr = Math.abs(circ(fl, fr) - 0.5);
  return { pairAErr, pairBErr, separationErr,
    ok: pairAErr < 0.01 && pairBErr < 0.01 && separationErr < 0.01 };
}

// ---------- exotic-form gait checks (2026-11-30, other-forms pack) ----------
// All take a KIND_TRACKS entry (array of {bone, axis, amp, cycles, phase})
// and return { ok, ...errors } in cycles (0 = perfect). Phases are read
// from the authored spec, not from sampled values.

// Spider alternating tetrapod: legs 1+3 on one side step with legs 2+4 on
// the other (phase 0); the other four legs step at phase 0.5.
export function spiderGaitPhaseError(kindTracks) {
  const phaseOf = (bone) => {
    const tr = (kindTracks || []).find((t) => t.bone === bone && t.axis === 'x');
    return tr ? ((tr.phase % 1) + 1) % 1 : null;
  };
  const groupA = ['leg1L', 'leg3L', 'leg2R', 'leg4R'].map(phaseOf);
  const groupB = ['leg2L', 'leg4L', 'leg1R', 'leg3R'].map(phaseOf);
  if (groupA.includes(null) || groupB.includes(null)) {
    return { ok: false, reason: 'missing spider leg track' };
  }
  const circ = (a, b) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));
  const withinA = Math.max(...groupA.map((p) => circ(p, groupA[0])));
  const withinB = Math.max(...groupB.map((p) => circ(p, groupB[0])));
  const separationErr = Math.abs(circ(groupA[0], groupB[0]) - 0.5);
  return { withinAErr: withinA, withinBErr: withinB, separationErr,
    ok: withinA < 0.01 && withinB < 0.01 && separationErr < 0.01 };
}

// Snake slither: spine1..4 phases must progress 0 / 0.25 / 0.5 / 0.75
// (one full lateral wave along the body).
export function snakeWavePhaseError(kindTracks) {
  const phaseOf = (bone) => {
    const tr = (kindTracks || []).find((t) => t.bone === bone && t.axis === 'y');
    return tr ? ((tr.phase % 1) + 1) % 1 : null;
  };
  const want = [0, 0.25, 0.5, 0.75];
  const got = ['spine1', 'spine2', 'spine3', 'spine4'].map(phaseOf);
  if (got.includes(null)) return { ok: false, reason: 'missing snake spine track' };
  const errs = got.map((p, i) => Math.min(Math.abs(p - want[i]), 1 - Math.abs(p - want[i])));
  return { maxErr: Math.max(...errs), ok: Math.max(...errs) < 0.01 };
}

// Winged flap: left/right wings symmetric (same amp + phase on the flap
// axis) and the tip trails the base (tip phase > base phase).
export function wingFlapCheck(kindTracks) {
  const find = (bone, axis) => (kindTracks || []).find((t) => t.bone === bone && t.axis === axis);
  const baseL = find('wingL', 'z'), baseR = find('wingR', 'z');
  const tipL = find('wingTipL', 'z'), tipR = find('wingTipR', 'z');
  if (!baseL || !baseR) return { ok: false, reason: 'missing wing base track' };
  const symmetric = baseL.amp === baseR.amp && baseL.phase === baseR.phase;
  const tipTrails = tipL && tipR
    ? (((tipL.phase - baseL.phase) % 1) + 1) % 1 > 0 && (((tipR.phase - baseR.phase) % 1) + 1) % 1 > 0
    : false;
  return { symmetric, tipTrails, ok: symmetric && tipTrails };
}

// Centaur: diagonal 4-leg gait (same rule as the quadruped) AND human arms
// counter-swinging against the front legs (armL opposite frontLegL, armR
// opposite frontLegR, both half a cycle apart).
export function centaurGaitCheck(kindTracks) {
  const diag = quadDiagonalPhaseError(kindTracks);
  const phaseOf = (bone) => {
    const tr = (kindTracks || []).find((t) => t.bone === bone && t.axis === 'x');
    return tr ? ((tr.phase % 1) + 1) % 1 : null;
  };
  const circ = (a, b) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));
  const fl = phaseOf('frontLegL'), fr = phaseOf('frontLegR');
  const al = phaseOf('armL'), ar = phaseOf('armR');
  if (fl === null || fr === null || al === null || ar === null) {
    return { ...diag, ok: false, reason: 'missing centaur leg/arm track' };
  }
  const armCounterErr = Math.max(Math.abs(circ(al, fl) - 0.5), Math.abs(circ(ar, fr) - 0.5));
  return { ...diag, armCounterErr, ok: diag.ok && armCounterErr < 0.01 };
}

// 2-link limb travel in the sagittal plane, from per-sample joint angles.
// upperAnglesDeg / foreAnglesDeg: rotation deltas (deg) of the upper and
// lower segment at the same sample times, measured from the straight-down
// rest pose, about the lateral axis (the 'x' convention of the quad/human
// kinds). L1/L2: segment lengths (m). Sign convention (measured on
// soidown): a POSITIVE angle moves the end toward -Z (backward); forward
// is +Z, so fwd displacement = -(L1*sin(a1) + L2*sin(a1+a2)).
// Returns { fwdRange, vertRange, peakFwd } in metres over the samples.
export function sampleLimbTravel(upperAnglesDeg, foreAnglesDeg, L1, L2) {
  const n = Math.min(upperAnglesDeg.length, foreAnglesDeg.length);
  let fwdMin = Infinity, fwdMax = -Infinity, vertMin = Infinity, vertMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const a1 = upperAnglesDeg[i] * Math.PI / 180;
    const a2 = foreAnglesDeg[i] * Math.PI / 180;
    const fwd = -(L1 * Math.sin(a1) + L2 * Math.sin(a1 + a2));
    const vert = -(L1 * Math.cos(a1) + L2 * Math.cos(a1 + a2));
    if (fwd < fwdMin) fwdMin = fwd;
    if (fwd > fwdMax) fwdMax = fwd;
    if (vert < vertMin) vertMin = vert;
    if (vert > vertMax) vertMax = vert;
  }
  if (!n) return { fwdRange: 0, vertRange: 0, peakFwd: 0, peakBack: 0 };
  return { fwdRange: fwdMax - fwdMin, vertRange: vertMax - vertMin, peakFwd: fwdMax, peakBack: fwdMin };
}

// Max |spine twist| (spine 'y' track value) in a generated clip.
// Quadruped clips must have none (0); human clips keep their authored twist.
export function quadSpineTwistMax(procClip) {
  let m = 0;
  for (const tr of procClip.tracks || []) {
    if (tr.bone === 'spine' && tr.axis === 'y') {
      for (const v of tr.values) m = Math.max(m, Math.abs(v));
    }
  }
  return m;
}

// Knee-bend injection for walk/run/locomotion kinds (human + monster
// bipeds, incl. digitigrade legs): the authored kinds drive only the thigh,
// so knees stayed straight. Same rule as the elbow injection in
// js/ba-real.js adaptClipToRig (bend most when the limb is most forward,
// bend = forwardAmount * 0.7, capped at 30 deg, never negative) applied to
// calfL/calfR from the legL/legR tracks. Returns a NEW clip; the input is
// never mutated. Idempotent via the _kneeBend flag (like _armAdapted).
// The calf axis is left as 'x': on every measured rig the thigh/calf local
// x is the sagittal axis (lateral dot >= 0.9 — Mixamo, Standard64,
// UniRig 34/46, soidown hind legs), and the play guard re-runs the arm
// adaptation for the upper limbs; calf tracks ride the same axis.
// Effective gait kind of a procedural clip: the authored `kind` when
// present, else the locomotion params' kind. Locomotion clips USED to
// carry NO `kind` — only `locomotion: true` + `params.kind` ('walk'/
// 'run') — so addKneeBendTracks (below) and the elbow-bend injection in
// js/ba-real.js adaptClipToRig both skipped them. generateLocomotionClip
// (js/autogen-locomotion.js) now returns kind at the top level too
// (AUTOGEN-POSROT 2026-12-01); the params.kind fallback below is kept so
// older saved/serialised locomotion clips without .kind still bend.
// Mocap clips from files have neither field and return null (their baked
// motion is used as-is — no gait can be inferred from them here).
export function effectiveClipKind(procClip) {
  if (!procClip) return null;
  if (typeof procClip.kind === 'string' && procClip.kind) return procClip.kind;
  if (procClip.locomotion && procClip.params && typeof procClip.params.kind === 'string') {
    return procClip.params.kind;
  }
  return null;
}

export function addKneeBendTracks(procClip) {
  if (!procClip || procClip._kneeBend) return procClip;
  const kind = effectiveClipKind(procClip);
  if (kind !== 'walk' && kind !== 'run' && kind !== 'locomotion'
      && kind !== 'quad-walk' && kind !== 'quad-run') return procClip;
  const legToCalf = [['legL', 'calfL'], ['legR', 'calfR'],
    ['frontLegL', 'frontForeL'], ['frontLegR', 'frontForeR'],
    ['hindLegL', 'hindCalfL'], ['hindLegR', 'hindCalfR']];
  const tracks = procClip.tracks.map((tr) => ({ ...tr, times: [...tr.times], values: [...tr.values] }));
  let added = 0;
  for (const [legKey, calfKey] of legToCalf) {
    const upTrack = tracks.find((t) => t.bone === legKey && t.axis === 'x' && t.unit !== 'm');
    if (!upTrack || tracks.some((t) => t.bone === calfKey)) continue;
    // Thigh x > 0 = backward (authored convention); forward amount is -v.
    // Quad kinds use the same convention (attack reaches forward at -55).
    const values = upTrack.values.map((v) => Math.max(0, Math.min(30, -v * 0.7)));
    tracks.push({ bone: calfKey, axis: 'x', unit: 'deg', times: [...upTrack.times], values });
    added++;
  }
  if (!added) return procClip;
  return { ...procClip, tracks, _kneeBend: true };
}
export function nearestIndex(times, t) {
  if (!times.length) return -1;
  let lo = 0, hi = times.length - 1;
  if (t <= times[0]) return 0;
  if (t >= times[hi]) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  return (t - times[lo] <= times[hi] - t) ? lo : hi;
}

// Nearest-neighbour resample of a multi-component track onto targetTimes.
// values is flat, `components` values per keyframe (4 for quats, 3 for vec3).
export function resampleTrackValues(times, values, targetTimes, components) {
  const out = new Array(targetTimes.length * components);
  for (let i = 0; i < targetTimes.length; i++) {
    const src = nearestIndex(times, targetTimes[i]);
    for (let k = 0; k < components; k++) out[i * components + k] = values[src * components + k];
  }
  return out;
}

// Combine per-axis rotation tracks into one quaternion track per bone.
// Input: [{bone, axis, unit, times, values}] (unit 'deg'; unit 'm' tracks
// are skipped — they are hips-bob, preview-only, never exported).
// Output: [{bone, times, quats}] with times = sorted union of the bone's
// axis-track times and quats flat [x,y,z,w] per keyframe.
// This fixes the old exporter behaviour of writing one QuaternionKeyframeTrack
// per (bone, axis): with 2-3 axis tracks on the same bone (wave clip, and
// every mocap bone) the tracks conflicted and only the last one survived.
export function combineAxisTracksToQuats(tracks) {
  const byBone = new Map();
  for (const tr of tracks || []) {
    if (!tr || tr.unit === 'm' || (tr.unit && tr.unit !== 'deg')) continue;
    if (!tr.bone || !tr.axis || !Array.isArray(tr.times) || !Array.isArray(tr.values)) continue;
    if (!byBone.has(tr.bone)) byBone.set(tr.bone, []);
    byBone.get(tr.bone).push(tr);
  }
  const out = [];
  for (const [bone, axisTracks] of byBone) {
    const all = [];
    for (const tr of axisTracks) for (const t of tr.times) all.push(t);
    all.sort((a, b) => a - b);
    const times = [];
    for (const t of all) {
      if (!times.length || Math.abs(t - times[times.length - 1]) > 1e-9) times.push(t);
    }
    const quats = [];
    for (const t of times) {
      let ex = 0, ey = 0, ez = 0;
      for (const tr of axisTracks) {
        const v = tr.values[nearestIndex(tr.times, t)];
        if (tr.axis === 'x') ex = v;
        else if (tr.axis === 'y') ey = v;
        else if (tr.axis === 'z') ez = v;
      }
      const q = eulerToQuatXYZ([ex, ey, ez]);
      quats.push(q[0], q[1], q[2], q[3]);
    }
    out.push({ bone, times, quats });
  }
  return out;
}
