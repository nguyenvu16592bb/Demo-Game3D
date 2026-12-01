// basicrig-ik.js — two-bone IK solver (pure: no THREE, no DOM).
// Used by the Basic Rig page (tools/basicrig.html) for arm/leg IK chains,
// Blender-style: given shoulder/hip (root), elbow/knee (mid) and
// wrist/ankle (end) rest positions plus a target, compute where the middle
// joint and the end joint must go. The page then rotates the real THREE.Bone
// objects so the chain follows these positions.
//
// MATH (analytic two-bone IK):
//   L1 = |mid - root|, L2 = |end - mid|, d = |target - root| (clamped).
//   - Unreachable (d >= L1 + L2): the chain stretches straight toward the
//     target; end stops at L1 + L2 from the root. reachable = false.
//   - Reachable: the elbow lies on the circle where the two limb segments
//     meet. cos(angle at root) = (L1^2 + d^2 - L2^2) / (2 * L1 * d).
//     The bend plane is spanned by (target - root) and the pole direction
//     (elbow/knee hint, e.g. "elbow points back"); the elbow offset from the
//     root->target axis is L1 * sin(angle) along the pole component
//     perpendicular to that axis.
// HONEST LIMITS: two-bone only (no full-body IK, no multi-chain solve);
// the pole direction is a hint, not a hard constraint — if the pole is
// parallel to the root->target axis the solver falls back to a stable
// perpendicular instead of failing.

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm(a) {
  const l = len(a);
  return l < 1e-12 ? [0, 0, 0] : scale(a, 1 / l);
}

// Any unit vector perpendicular to `dir` (stable fallback when the pole
// is parallel to the chain axis).
export function anyPerpendicular(dir) {
  const d = norm(dir);
  const ref = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return norm(sub(ref, scale(d, dot(ref, d))));
}

// Solve the two-bone chain. All inputs are [x, y, z] arrays (same units).
// pole: hint for which way the middle joint bends (e.g. elbow backward).
// Returns { reachable, distance, midPos, endPos, bendAngle, rootAngle }:
//   reachable — false when the target is beyond L1 + L2 (chain straight).
//   distance  — |target - root| before clamping.
//   midPos    — solved middle-joint position (elbow / knee).
//   endPos    — solved end position (== target when reachable).
//   bendAngle — interior angle at the middle joint, radians (PI = straight).
//   rootAngle — angle at the root between the root->mid and root->target
//               directions, radians.
export function solveTwoBoneIK(root, mid, end, target, pole) {
  const L1 = len(sub(mid, root));
  const L2 = len(sub(end, mid));
  const toTarget = sub(target, root);
  const dRaw = len(toTarget);
  const EPS = 1e-9;
  if (L1 < EPS || L2 < EPS) {
    return { reachable: false, distance: dRaw, midPos: [...mid], endPos: [...end],
      bendAngle: Math.PI, rootAngle: 0, reason: 'zero-length bone' };
  }
  const dir = dRaw < EPS ? norm(pole || [0, 0, 1]) : norm(toTarget);
  const d = Math.min(Math.max(dRaw, EPS), L1 + L2 - 1e-9);
  const reachable = dRaw <= L1 + L2;
  // Angle at the root between root->target and root->mid.
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const rootAngle = Math.acos(cosA);
  const along = L1 * cosA;                 // distance root->mid along `dir`
  const perpLen = L1 * Math.sin(rootAngle); // elbow offset from the axis
  // Bend direction: pole component perpendicular to the chain axis.
  let bend = pole ? sub(pole, scale(dir, dot(pole, dir))) : [0, 0, 0];
  if (len(bend) < 1e-6) bend = anyPerpendicular(dir);
  bend = norm(bend);
  const midPos = add(add(root, scale(dir, along)), scale(bend, perpLen));
  const endPos = reachable ? [...target] : add(root, scale(dir, L1 + L2));
  // Interior angle at the middle joint (law of cosines on the solved triangle).
  const a = len(sub(midPos, root));
  const b = len(sub(endPos, midPos));
  const c = len(sub(endPos, root));
  const cosB = Math.max(-1, Math.min(1, (a * a + b * b - c * c) / (2 * a * b)));
  return { reachable, distance: dRaw, midPos, endPos,
    bendAngle: Math.acos(cosB), rootAngle };
}

// Convenience: solve an arm/leg chain given by joint names and a positions
// map, e.g. { shoulder: [...], elbow: [...], wrist: [...] }.
// Returns the same object as solveTwoBoneIK plus { chain } echo.
export function solveLimbIK(joints, target, pole) {
  const { root, mid, end } = joints;
  return { chain: 'two-bone', ...solveTwoBoneIK(root, mid, end, target, pole) };
}

// Distance from the solved end position to the target (0 when reachable).
export function ikEndError(result, target) {
  return len(sub(result.endPos, target));
}

// ---------- N-bone FABRIK + pole alignment (P5) ----------
// Angle (degrees) between the chain's bend direction and the pole
// direction, both projected perpendicular to the root->end axis. 0 = the
// middle joints bend exactly toward the pole. For a 2-joint chain the
// bend direction is undefined and the deviation is 0.
export function poleDeviationDeg(positions, pole) {
  if (!positions || positions.length < 3 || !pole) return 0;
  const root = positions[0];
  const end = positions[positions.length - 1];
  const axis = norm(sub(end, root));
  if (len(axis) < 1e-12) return 0;
  // Bend direction: average of the middle joints' offset from the axis.
  let bend = [0, 0, 0];
  let count = 0;
  for (let i = 1; i < positions.length - 1; i++) {
    const rel = sub(positions[i], root);
    const perp = sub(rel, scale(axis, dot(rel, axis)));
    if (len(perp) > 1e-9) { bend = add(bend, norm(perp)); count++; }
  }
  if (!count || len(bend) < 1e-9) return 0;
  bend = norm(bend);
  const polePerp = sub(pole, scale(axis, dot(pole, axis)));
  if (len(polePerp) < 1e-9) return 0;
  const c = Math.max(-1, Math.min(1, dot(bend, norm(polePerp))));
  return Math.acos(c) * 180 / Math.PI;
}

// Rotate the middle joints of a solved chain about the root->end axis so
// the bend plane aligns with the pole. Rotating about this axis keeps the
// root AND the end exactly fixed and preserves every segment length, so
// the FABRIK end error does not change at all — unlike the old "bias the
// middles toward the pole for the first 2 iterations" trick, which moved
// the end off the target and fought convergence.
// Returns a NEW positions array (input untouched).
export function alignChainToPole(positions, pole) {
  if (!positions || positions.length < 3 || !pole) return positions ? positions.map((p) => [...p]) : positions;
  const out = positions.map((p) => [...p]);
  const root = positions[0];
  const end = positions[positions.length - 1];
  const axis = sub(end, root);
  const axisLen = len(axis);
  if (axisLen < 1e-12) return out;
  const u = scale(axis, 1 / axisLen);
  // Current bend direction (average middle-joint offset from the axis).
  let bend = [0, 0, 0];
  let count = 0;
  for (let i = 1; i < positions.length - 1; i++) {
    const rel = sub(positions[i], root);
    const perp = sub(rel, scale(u, dot(rel, u)));
    if (len(perp) > 1e-9) { bend = add(bend, norm(perp)); count++; }
  }
  if (!count || len(bend) < 1e-9) return out;
  bend = norm(bend);
  const polePerp = sub(pole, scale(u, dot(pole, u)));
  if (len(polePerp) < 1e-9) return out;
  const target = norm(polePerp);
  // Signed angle from bend to target about the axis (Rodrigues).
  const c = Math.max(-1, Math.min(1, dot(bend, target)));
  const s = dot(cross(bend, target), u);
  const angle = Math.atan2(s, c);
  if (Math.abs(angle) < 1e-9) return out;
  const cosA = Math.cos(angle), sinA = Math.sin(angle);
  for (let i = 1; i < positions.length - 1; i++) {
    const rel = sub(positions[i], root);
    const along = scale(u, dot(rel, u));
    const perp = sub(rel, along);
    // Rodrigues rotation of perp about u by angle.
    const rot = add(add(scale(perp, cosA), scale(cross(u, perp), sinA)), scale(u, dot(u, perp) * (1 - cosA)));
    out[i] = add(add(root, along), rot);
  }
  return out;
}

// General N-bone FABRIK (joints: [root, ..., end], >= 2 points).
// Same contract as solveThreeBoneIK in basicai-splineik.js, but for any
// chain length and with an exact pole alignment pass at the end:
//   1. Plain FABRIK until the end error is <= tolerance (or maxIter).
//   2. alignChainToPole() — rotates middles about root->end, so the end
//      error is unchanged while the bend plane points at the pole.
// Unreachable targets stretch straight (reached: false, error = shortfall).
// Returns { positions, error, iterations, reached, poleDeviationDeg }.
export function solveNBoneIK(joints, target, pole = null, opts = {}) {
  const maxIter = opts.iterations != null ? opts.iterations : 20;
  const tol = opts.tolerance != null ? opts.tolerance : 0.001; // 1 mm
  const pts = joints.map((p) => [...p]);
  const n = pts.length - 1;
  if (n < 1) return { positions: pts, error: 0, iterations: 0, reached: true, poleDeviationDeg: 0 };
  const lengths = [];
  for (let i = 0; i < n; i++) lengths.push(len(sub(pts[i], pts[i + 1])));
  const totalLen = lengths.reduce((a, b) => a + b, 0);
  const root = [...pts[0]];
  const targetDist = len(sub(target, root));
  if (targetDist >= totalLen) {
    const dir = norm(sub(target, root));
    for (let i = 1; i <= n; i++) pts[i] = add(pts[i - 1], scale(dir, lengths[i - 1]));
    return { positions: pts, error: targetDist - totalLen, iterations: 0,
      reached: false, poleDeviationDeg: poleDeviationDeg(pts, pole) };
  }
  let iterations = 0;
  let error = len(sub(pts[n], target));
  for (let it = 0; it < maxIter && error > tol; it++) {
    iterations = it + 1;
    pts[n] = [...target];
    for (let i = n - 1; i >= 0; i--) {
      const d = norm(sub(pts[i], pts[i + 1]));
      pts[i] = add(pts[i + 1], scale(d, lengths[i]));
    }
    pts[0] = [...root];
    for (let i = 1; i <= n; i++) {
      const d = norm(sub(pts[i], pts[i - 1]));
      pts[i] = add(pts[i - 1], scale(d, lengths[i - 1]));
    }
    error = len(sub(pts[n], target));
  }
  const aligned = pole ? alignChainToPole(pts, pole) : pts;
  const endError = len(sub(aligned[n], target));
  return { positions: aligned, error: endError, iterations,
    reached: endError <= tol, poleDeviationDeg: poleDeviationDeg(aligned, pole) };
}
