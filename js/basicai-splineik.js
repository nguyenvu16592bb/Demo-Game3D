// basicai-splineik.js — Spline IK + 3-bone IK (SuperHive Auto-Rig Pro
// lesson: Spline IK for spines/tails, 3-bone IK for limbs). Pure.
// 3-bone IK is FABRIK with a pole bias (the 2-bone analytic solver in
// js/rig-ik.js cannot bend a 3-segment chain). Spline IK fits a
// Catmull-Rom curve through control points and places bones along it at
// equal ARC length (not equal parameter — a tight bend would bunch bones).

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const dist = (a, b) => len(sub(a, b));
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ---------- 3-bone IK (FABRIK) ----------
// joints: [root, mid1, mid2, end] positions (arrays). target: [x,y,z].
// pole: a point the middle joints are biased toward (elbow/knee direction).
// Returns {positions, error, iterations, reached} — error in metres.
// Unreachable targets clamp: the chain stretches straight toward the
// target and `reached` is false with the honest remaining error.
export function solveThreeBoneIK(joints, target, pole = null, opts = {}) {
  const maxIter = opts.iterations != null ? opts.iterations : 20;
  const tol = opts.tolerance != null ? opts.tolerance : 0.001; // 1 mm
  const pts = joints.map((p) => [...p]);
  const n = pts.length - 1; // segments
  const lengths = [];
  for (let i = 0; i < n; i++) lengths.push(dist(pts[i], pts[i + 1]));
  const totalLen = lengths.reduce((a, b) => a + b, 0);
  const root = [...pts[0]];
  const targetDist = dist(root, target);
  if (targetDist >= totalLen) {
    // Unreachable: stretch straight at the target.
    const dir = norm(sub(target, root));
    for (let i = 1; i <= n; i++) pts[i] = add(pts[i - 1], scale(dir, lengths[i - 1]));
    return { positions: pts, error: targetDist - totalLen, iterations: 0, reached: false };
  }
  let iterations = 0;
  let error = dist(pts[n], target);
  for (let it = 0; it < maxIter && error > tol; it++) {
    iterations = it + 1;
    // Backward: end -> root (end pinned to the target).
    pts[n] = [...target];
    for (let i = n - 1; i >= 0; i--) {
      const d = norm(sub(pts[i], pts[i + 1]));
      pts[i] = add(pts[i + 1], scale(d, lengths[i]));
    }
    // Forward: root -> end (root pinned), with pole bias on the middles.
    pts[0] = [...root];
    for (let i = 1; i <= n; i++) {
      const d = norm(sub(pts[i], pts[i - 1]));
      pts[i] = add(pts[i - 1], scale(d, lengths[i - 1]));
    }
    if (pole && it < 2) {
      // Pole bias ONLY in the first two iterations: it sets the bend
      // direction (elbow back, knee forward). Applying it every iteration
      // fights FABRIK — each bias step moves the end off the target and
      // the solver never converges below tolerance.
      for (let i = 1; i < n; i++) {
        const toPole = sub(pole, pts[i]);
        const along = sub(pts[i + 1], pts[i - 1]);
        const alongN = norm(along);
        const perp = sub(toPole, scale(alongN, dot(toPole, alongN)));
        const pl = len(perp);
        if (pl > 1e-6) {
          // Move at most 25% of the remaining distance toward the pole
          // direction per iteration (keeps FABRIK converging).
          const step = Math.min(pl * 0.25, 0.02);
          pts[i] = add(pts[i], scale(norm(perp), step));
          // Re-enforce the segment lengths around the moved joint.
          for (let j = i; j < n; j++) {
            const d = norm(sub(pts[j + 1], pts[j]));
            pts[j + 1] = add(pts[j], scale(d, lengths[j]));
          }
          for (let j = i; j >= 1; j--) {
            const d = norm(sub(pts[j - 1], pts[j]));
            pts[j - 1] = add(pts[j], scale(d, lengths[j - 1]));
          }
          pts[0] = [...root];
        }
      }
    }
    error = dist(pts[n], target);
  }
  return { positions: pts, error, iterations, reached: error <= tol };
}

// ---------- Catmull-Rom spline ----------
// Uniform Catmull-Rom through control points (endpoints duplicated so the
// curve passes through the first/last control point).
export function sampleCatmullRom(points, samplesPerSpan = 16) {
  if (!points || points.length < 2) return (points || []).map((p) => [...p]);
  const pts = [points[0], ...points, points[points.length - 1]];
  const out = [];
  for (let s = 0; s < pts.length - 3; s++) {
    const p0 = pts[s], p1 = pts[s + 1], p2 = pts[s + 2], p3 = pts[s + 3];
    for (let i = 0; i < samplesPerSpan; i++) {
      const t = i / samplesPerSpan;
      const t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
        0.5 * ((2 * p1[2]) + (-p0[2] + p2[2]) * t + (2 * p0[2] - 5 * p1[2] + 4 * p2[2] - p3[2]) * t2 + (-p0[2] + 3 * p1[2] - 3 * p2[2] + p3[2]) * t3),
      ]);
    }
  }
  out.push([...points[points.length - 1]]);
  return out;
}

// Resample a dense polyline at `count` points equally spaced by ARC length
// (first = curve start, last = curve end).
export function arcLengthResample(dense, count) {
  if (!dense || !dense.length || count <= 0) return [];
  if (count === 1) return [[...dense[0]]];
  const cum = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + dist(dense[i], dense[i - 1]));
  const total = cum[cum.length - 1];
  if (total <= 0) return Array.from({ length: count }, () => [...dense[0]]);
  const out = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const target = (k / (count - 1)) * total;
    while (seg < cum.length - 2 && cum[seg + 1] < target) seg++;
    const span = cum[seg + 1] - cum[seg] || 1;
    const u = Math.max(0, Math.min(1, (target - cum[seg]) / span));
    const a = dense[seg], b = dense[seg + 1];
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]);
  }
  return out;
}

// Spline IK: place `boneCount` bones along the curve (boneCount+1 joints).
// Returns {joints: [{name, parent, position}], length} — joints form a
// parent chain (joint i+1's parent is joint i).
export function splineIKJoints(controlPoints, boneCount, namePrefix = 'SplineBone') {
  const dense = sampleCatmullRom(controlPoints, 16);
  const pts = arcLengthResample(dense, boneCount + 1);
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += dist(pts[i], pts[i - 1]);
  const joints = pts.map((p, i) => ({
    name: `${namePrefix}${String(i + 1).padStart(2, '0')}`,
    parent: i === 0 ? null : `${namePrefix}${String(i).padStart(2, '0')}`,
    position: [...p],
  }));
  return { joints, length, points: pts };
}
