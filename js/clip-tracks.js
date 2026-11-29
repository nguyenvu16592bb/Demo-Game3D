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

// Index of the time closest to t (times must be sorted ascending).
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
