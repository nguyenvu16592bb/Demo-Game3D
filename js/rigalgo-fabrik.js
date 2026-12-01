// rigalgo-fabrik.js — FABRIK (Forward And Backward Reaching Inverse
// Kinematics), pure. Two passes per iteration: backward (pin the end to
// the target, walk joints back to the root) then forward (pin the root,
// walk joints out to the end). Much faster and smoother than CCD; joint
// limits are enforced as cone clamps during the forward pass: the
// direction of segment (i -> i+1) may not deviate from the direction of
// segment (i-1 -> i) by more than limitDeg at joint i.
// Same chain format and return shape as js/rigalgo-ccd.js.
import { sub, add, scale, len, norm, clamp, angleBetween, rotVecAxis } from './rigalgo-math.js';

function clampDir(dirOut, dirIn, maxDeg) {
  const a = angleBetween(dirOut, dirIn);
  if (a <= maxDeg) return dirOut;
  const axis = norm([dirIn[1] * dirOut[2] - dirIn[2] * dirOut[1],
    dirIn[2] * dirOut[0] - dirIn[0] * dirOut[2],
    dirIn[0] * dirOut[1] - dirIn[1] * dirOut[0]]);
  if (len(axis) < 1e-9) return dirOut;
  // Rotate dirOut toward dirIn by (a - maxDeg) around the axis.
  // NOTE (ik-fabrik round, 2026-12-01): the sign was flipped — rotating
  // by +(a - maxDeg) around cross(dirIn, dirOut) moves dirOut AWAY from
  // dirIn (measured: limit 30 deg still yielded bend 150 deg,
  // limitsOk=false). Negating the angle rotates toward dirIn.
  return norm(rotVecAxis(dirOut, axis, -(a - maxDeg) * Math.PI / 180));
}

function bendAt(pts, i) {
  if (i <= 0 || i >= pts.length - 1) return 0;
  return angleBetween(sub(pts[i], pts[i - 1]), sub(pts[i + 1], pts[i]));
}

export function solveFABRIK(chain, target, opts = {}) {
  const t0 = Date.now();
  const maxIter = opts.iterations ?? 20;
  const tol = opts.tolerance ?? 0.001; // 1 mm
  const n = chain.length - 1;
  const pts = chain.map((j) => [...j.pos]);
  const root = [...pts[0]];
  const lengths = [];
  for (let i = 0; i < n; i++) lengths.push(len(sub(pts[i + 1], pts[i])));
  const totalLen = lengths.reduce((a, b) => a + b, 0);
  const limits = chain.map((j) => j.limitDeg ?? 180);
  let error = len(sub(pts[n], target));
  let iterations = 0;
  let jerkDeg = 0;
  let prevDirs = [];
  for (let i = 0; i < n; i++) prevDirs.push(norm(sub(pts[i + 1], pts[i])));

  if (len(sub(target, root)) >= totalLen) {
    // Unreachable: stretch straight toward the target.
    const dir = norm(sub(target, root));
    for (let i = 1; i <= n; i++) pts[i] = add(pts[i - 1], scale(dir, lengths[i - 1]));
    error = len(sub(pts[n], target));
    const perJointBendDeg = chain.map((_, i) => +bendAt(pts, i).toFixed(2));
    return { solver: 'FABRIK', positions: pts, error, iterations: 0,
      timeMs: Date.now() - t0, reached: false, limitsOk: true,
      jerkDeg: 0, perJointBendDeg, unreachable: true };
  }

  for (let it = 0; it < maxIter && error > tol; it++) {
    iterations = it + 1;
    // Backward: end -> root.
    pts[n] = [...target];
    for (let i = n - 1; i >= 0; i--) {
      const d = norm(sub(pts[i], pts[i + 1]));
      pts[i] = add(pts[i + 1], scale(d, lengths[i]));
    }
    // Forward: root -> end, with cone-limit clamps.
    pts[0] = [...root];
    for (let i = 1; i <= n; i++) {
      let d = norm(sub(pts[i], pts[i - 1]));
      if (i > 1) {
        const dirIn = norm(sub(pts[i - 1], pts[i - 2]));
        d = clampDir(d, dirIn, limits[i - 1]);
      }
      pts[i] = add(pts[i - 1], scale(d, lengths[i - 1]));
    }
    for (let i = 0; i < n; i++) {
      const d = norm(sub(pts[i + 1], pts[i]));
      const a = angleBetween(d, prevDirs[i]);
      if (a > jerkDeg) jerkDeg = a;
      prevDirs[i] = d;
    }
    error = len(sub(pts[n], target));
  }
  const perJointBendDeg = chain.map((_, i) => +bendAt(pts, i).toFixed(2));
  const limitsOk = chain.every((j, i) => i === 0 || i === n || bendAt(pts, i) <= (j.limitDeg ?? 180) + 0.5);
  return {
    solver: 'FABRIK', positions: pts, error, iterations,
    timeMs: Date.now() - t0, reached: error <= tol, limitsOk,
    jerkDeg: +jerkDeg.toFixed(2), perJointBendDeg,
  };
}
