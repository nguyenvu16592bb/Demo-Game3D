// rigalgo-jacobian.js — Jacobian IK with Damped Least Squares (DLS), pure.
// The mathematically exact IK family: the Jacobian J maps joint angular
// velocities to end-effector velocity; the damped pseudo-inverse
// Δθ = Jᵀ (J Jᵀ + λ²I)⁻¹ Δx finds the joint step, and λ (damping) keeps
// the solve stable near singularities. Ball joints (3 DOF each), total
// rotation per joint clamped to its limit. Accurate and limit-aware —
// but much slower than CCD/FABRIK, and the cost grows with chain length.
// Same chain format and return shape as js/rigalgo-ccd.js.
import {
  sub, add, scale, dot, len, norm, clamp, angleBetween,
  quatFromAxisAngle, quatNormalize, quatMultiply, quatApply, quatConjugate,
} from './rigalgo-math.js';

function inv3(m) {
  // m is row-major [a b c; d e f; g h i].
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
  const det = a * A + d * B + g * C;
  if (Math.abs(det) < 1e-12) return null;
  const s = 1 / det;
  return [
    A * s, B * s, C * s,
    (f * g - d * i) * s, (a * i - c * g) * s, (c * d - a * f) * s,
    (d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s,
  ];
}
function mat3Vec(m, v) {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}
function quatAngleDeg(q) {
  return 2 * Math.acos(clamp(Math.abs(q[3]), -1, 1)) * 180 / Math.PI;
}
function clampQuatAngle(q, maxDeg) {
  const a = quatAngleDeg(q);
  if (a <= maxDeg) return q;
  const axis = norm([q[0], q[1], q[2]]);
  if (len(axis) < 1e-9) return [0, 0, 0, 1];
  return quatFromAxisAngle(axis, maxDeg * Math.PI / 180);
}

function bendAt(pts, i) {
  if (i <= 0 || i >= pts.length - 1) return 0;
  return angleBetween(sub(pts[i], pts[i - 1]), sub(pts[i + 1], pts[i]));
}

// Forward kinematics: rotations R[i] (quats, joint i, in the frame of
// segment i-1); world rotation of segment i is Q[i] = Q[i-1] * R[i].
function fk(chain, rots) {
  const n = chain.length - 1;
  const rest = chain.map((j) => j.pos);
  const pts = [[...rest[0]]];
  let Q = [0, 0, 0, 1];
  const Qs = [[0, 0, 0, 1]];
  for (let i = 1; i <= n; i++) {
    Q = quatMultiply(Q, rots[i] || [0, 0, 0, 1]);
    Qs.push(Q);
    const off = sub(rest[i], rest[i - 1]);
    pts.push(add(pts[i - 1], quatApply(Q, off)));
  }
  return { pts, Qs };
}

export function solveJacobianDLS(chain, target, opts = {}) {
  const t0 = Date.now();
  const maxIter = opts.iterations ?? 100;
  const tol = opts.tolerance ?? 0.001; // 1 mm
  const lambda = opts.lambda ?? 0.05; // light damping: converges fast in
  // reach; raise it (0.15+) near singularities for stability, at the
  // cost of more iterations (the page exposes this as a control).
  const maxStepRad = opts.maxStepRad ?? 0.25;
  const n = chain.length - 1;
  const dofJoints = []; // joint indices with DOF (all except root and end)
  for (let i = 1; i < n; i++) dofJoints.push(i);
  const limits = chain.map((j) => j.limitDeg ?? 180);
  const rots = chain.map(() => [0, 0, 0, 1]);
  let { pts } = fk(chain, rots);
  let error = len(sub(pts[n], target));
  let iterations = 0;
  let jerkDeg = 0;

  for (let it = 0; it < maxIter && error > tol; it++) {
    iterations = it + 1;
    const { pts: cur, Qs } = fk(chain, rots);
    const end = cur[n];
    const err = sub(target, end);
    // Jacobian: 3 rows x (3 * dofJoints.length) cols.
    const cols = [];
    for (const ji of dofJoints) {
      for (let a = 0; a < 3; a++) {
        const axisLocal = a === 0 ? [1, 0, 0] : a === 1 ? [0, 1, 0] : [0, 0, 1];
        const axisWorld = quatApply(Qs[ji - 1], axisLocal);
        const r = sub(end, cur[ji]);
        cols.push([axisWorld[1] * r[2] - axisWorld[2] * r[1],
          axisWorld[2] * r[0] - axisWorld[0] * r[2],
          axisWorld[0] * r[1] - axisWorld[1] * r[0]]);
      }
    }
    // A = J Jᵀ + λ²I (3x3), solve A x = err, Δθ = Jᵀ x.
    const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const c of cols) {
      for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) A[r * 3 + s] += c[r] * c[s];
    }
    for (let r = 0; r < 3; r++) A[r * 3 + r] += lambda * lambda;
    const inv = inv3(A);
    if (!inv) break;
    const x = mat3Vec(inv, err);
    let maxStep = 0;
    let ci = 0;
    for (const ji of dofJoints) {
      const dth = [0, 0, 0];
      for (let a = 0; a < 3; a++) {
        dth[a] = cols[ci][0] * x[0] + cols[ci][1] * x[1] + cols[ci][2] * x[2];
        ci++;
      }
      const mag = len(dth);
      if (mag > maxStepRad) for (let a = 0; a < 3; a++) dth[a] *= maxStepRad / mag;
      const stepDeg = len(dth) * 180 / Math.PI;
      if (stepDeg > jerkDeg) jerkDeg = stepDeg;
      if (len(dth) < 1e-9) continue;
      const dq = quatFromAxisAngle(dth, len(dth));
      rots[ji] = clampQuatAngle(quatMultiply(dq, rots[ji]), limits[ji]);
    }
    ({ pts } = fk(chain, rots));
    error = len(sub(pts[n], target));
  }
  const perJointBendDeg = chain.map((_, i) => +bendAt(pts, i).toFixed(2));
  const limitsOk = chain.every((j, i) => i === 0 || i === n || bendAt(pts, i) <= (j.limitDeg ?? 180) + 0.5)
    && dofJoints.every((ji) => quatAngleDeg(rots[ji]) <= limits[ji] + 0.5);
  return {
    solver: 'Jacobian-DLS', positions: pts, error, iterations,
    timeMs: Date.now() - t0, reached: error <= tol, limitsOk,
    jerkDeg: +jerkDeg.toFixed(2), perJointBendDeg,
  };
}
