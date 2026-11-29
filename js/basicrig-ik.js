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
