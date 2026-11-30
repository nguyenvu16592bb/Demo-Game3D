// rigalgo-math.js — vec / quaternion / dual-quaternion helpers (pure).
// Shared by the rig-algorithms page (LBS / DQS / SBS / IK solvers).
// Quaternions are [x, y, z, w]. Dual quaternions are {r:[x,y,z,w], d:[x,y,z,w]}.

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a, b) => len(sub(a, b));
export const norm = (a) => { const l = len(a); return l < 1e-12 ? [0, 0, 0] : scale(a, 1 / l); };
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export const angleBetween = (a, b) => Math.acos(clamp(dot(norm(a), norm(b)), -1, 1)) * 180 / Math.PI;

// Rodrigues rotation of a vector around a unit axis.
export function rotVecAxis(v, axis, angleRad) {
  const k = norm(axis);
  const c = Math.cos(angleRad), s = Math.sin(angleRad);
  const d = dot(k, v);
  const cr = cross(k, v);
  return [
    v[0] * c + cr[0] * s + k[0] * d * (1 - c),
    v[1] * c + cr[1] * s + k[1] * d * (1 - c),
    v[2] * c + cr[2] * s + k[2] * d * (1 - c),
  ];
}

export function quatFromAxisAngle(axis, angleRad) {
  const k = norm(axis);
  const s = Math.sin(angleRad / 2);
  return [k[0] * s, k[1] * s, k[2] * s, Math.cos(angleRad / 2)];
}
export function quatNormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
export function quatConjugate(q) { return [-q[0], -q[1], -q[2], q[3]]; }
export function quatMultiply(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatApply(q, v) {
  // v' = q * v * q^-1 (v as pure quaternion).
  const qv = quatMultiply(quatMultiply(q, [v[0], v[1], v[2], 0]), quatConjugate(q));
  return [qv[0], qv[1], qv[2]];
}
export function quatToMat3(q) {
  const [x, y, z, w] = quatNormalize(q);
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    1 - (yy + zz), xy + wz, xz - wy,
    xy - wz, 1 - (xx + zz), yz + wx,
    xz + wy, yz - wx, 1 - (xx + yy),
  ];
}
export function mat3Apply(m, v) {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

// ---------- dual quaternions ----------
// Rigid transform as dual quaternion: real = rotation quat q,
// dual = 0.5 * t_quat * q, where t_quat = [tx, ty, tz, 0].
export function dualQuatFromQT(q, t) {
  const tq = [t[0], t[1], t[2], 0];
  const d = quatMultiply(tq, q).map((v) => v * 0.5);
  return { r: quatNormalize(q), d };
}
// Rotation about `axis` through point `center`, by angleRad.
export function dualQuatFromBend(center, axis, angleRad) {
  const q = quatFromAxisAngle(axis, angleRad);
  const rotated = quatApply(q, center);
  const t = sub(center, rotated); // translation that makes the rotation happen about `center`
  return dualQuatFromQT(q, t);
}
export function dualQuatAdd(a, b) {
  return { r: [a.r[0] + b.r[0], a.r[1] + b.r[1], a.r[2] + b.r[2], a.r[3] + b.r[3]],
    d: [a.d[0] + b.d[0], a.d[1] + b.d[1], a.d[2] + b.d[2], a.d[3] + b.d[3]] };
}
export function dualQuatScale(dq, s) {
  return { r: dq.r.map((v) => v * s), d: dq.d.map((v) => v * s) };
}
export function dualQuatNegate(dq) {
  return { r: dq.r.map((v) => -v), d: dq.d.map((v) => -v) };
}
// Normalise: divide by |real|; dual part gets the orthogonal correction
// (dq -> dq / |r| with d -= r * dot(r,d)/|r|^2).
export function dualQuatNormalize(dq) {
  const l = Math.hypot(dq.r[0], dq.r[1], dq.r[2], dq.r[3]) || 1;
  const r = dq.r.map((v) => v / l);
  const dr = (r[0] * dq.d[0] + r[1] * dq.d[1] + r[2] * dq.d[2] + r[3] * dq.d[3]) / l;
  const d = dq.d.map((v, i) => v / l - r[i] * dr);
  return { r, d };
}
export function dualQuatToQT(dq) {
  // t = 2 * (d * conj(r)).xyz
  const t = quatMultiply(dq.d, quatConjugate(dq.r));
  return { q: dq.r, t: [2 * t[0], 2 * t[1], 2 * t[2]] };
}
