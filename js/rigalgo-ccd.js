// rigalgo-ccd.js — Cyclic Coordinate Descent IK (pure).
// Classic heuristic IK: sweep joints from the end-effector back to the
// root; at each joint, rotate the whole downstream chain so the
// joint->end direction moves toward joint->target. Very fast, easy to
// implement, real-time friendly — but it can stall in a local minimum
// and its motion is less smooth than FABRIK/Jacobian.
//
// Chain: [{name, pos:[x,y,z], limitDeg}] — limitDeg is the max bend angle
// (degrees) between the two segments meeting at that joint; the root and
// the end joint carry no limit. Limits are ENFORCED: a rotation that
// would push a joint past its limit is bisected (halved, up to 4 times)
// until the bend is back inside the limit.
// Returns {positions, error (m), iterations, timeMs, reached, limitsOk,
//          jerkDeg (max joint-angle change between two iterations, deg),
//          perJointBendDeg}.
import { sub, add, scale, dot, len, norm, clamp, angleBetween, rotVecAxis } from './rigalgo-math.js';

function bendAt(pts, i) {
  // Angle between segment (i-1 -> i) and segment (i -> i+1); 0 = straight.
  if (i <= 0 || i >= pts.length - 1) return 0;
  return angleBetween(sub(pts[i], pts[i - 1]), sub(pts[i + 1], pts[i]));
}

export function solveCCD(chain, target, opts = {}) {
  const t0 = Date.now();
  const maxIter = opts.iterations ?? 100;
  const tol = opts.tolerance ?? 0.001; // 1 mm
  const n = chain.length - 1; // end index
  const pts = chain.map((j) => [...j.pos]);
  const limits = chain.map((j) => j.limitDeg ?? 180);
  let error = len(sub(pts[n], target));
  let iterations = 0;
  let jerkDeg = 0;
  // Previous segment directions, for jerk measurement.
  let prevDirs = [];
  for (let i = 0; i < n; i++) prevDirs.push(norm(sub(pts[i + 1], pts[i])));
  for (let it = 0; it < maxIter && error > tol; it++) {
    iterations = it + 1;
    for (let i = n - 1; i >= 1; i--) {
      const toEnd = sub(pts[n], pts[i]);
      const toTarget = sub(target, pts[i]);
      const lE = len(toEnd), lT = len(toTarget);
      if (lE < 1e-9 || lT < 1e-9) continue;
      let axis = norm(sub(toEnd, scale(toTarget, lE / lT)));
      // Rotation axis = perpendicular to both directions.
      const cr = [toEnd[1] * toTarget[2] - toEnd[2] * toTarget[1],
        toEnd[2] * toTarget[0] - toEnd[0] * toTarget[2],
        toEnd[0] * toTarget[1] - toEnd[1] * toTarget[0]];
      const cl = len(cr);
      if (cl < 1e-12) continue; // already aligned (or exactly opposite)
      axis = scale(cr, 1 / cl);
      const cosA = clamp(dot(norm(toEnd), norm(toTarget)), -1, 1);
      let angle = Math.acos(cosA);
      // Enforce the joint limit by bisection: try the full rotation,
      // halve it until the bend at joint i is inside the limit.
      const saved = pts.map((p) => [...p]);
      let applied = 0;
      for (let attempt = 0; attempt < 5; attempt++) {
        for (let k = 0; k < pts.length; k++) pts[k] = [...saved[k]];
        for (let k = i; k <= n; k++) {
          pts[k] = add(pts[i], rotVecAxis(sub(saved[k], saved[i]), axis, angle));
        }
        if (bendAt(pts, i) <= limits[i] + 1e-6 || angle < 1e-6) { applied = angle; break; }
        angle *= 0.5;
      }
      if (applied === 0) for (let k = 0; k < pts.length; k++) pts[k] = [...saved[k]];
    }
    // Jerk: max segment-direction change this iteration (deg).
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
    solver: 'CCD', positions: pts, error, iterations,
    timeMs: Date.now() - t0, reached: error <= tol, limitsOk,
    jerkDeg: +jerkDeg.toFixed(2), perJointBendDeg,
  };
}
