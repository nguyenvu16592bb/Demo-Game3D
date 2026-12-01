// ik-two-bone.js — analytic 2-bone IK (3D) with pole target + joint angles.
// PURE module: no THREE, no DOM — every function here is Node-testable.
// This module WRAPS js/ba-real.js (solveTwoBoneIK3D) — it does NOT
// re-implement the analytic solve. What it ADDS on top of ba-real:
//   1. Pole enforcement: ba-real picks the bend side from the REST elbow
//      offset (the elbow stays on the side it already rests on). When the
//      caller passes an explicit pole (e.g. "elbow points backward", from
//      js/rig-ik.js CHAINS: elbows -z, knees +z for a +z-facing rig),
//      the solved middle joint is rotated about the root->end axis until
//      its offset points at the pole. Rotating about that axis keeps the
//      root AND the end exactly fixed and preserves both segment lengths
//      exactly (same trick as alignChainToPole in js/basicrig-ik.js).
//   2. Reach classification: 'ok' | 'too-far' | 'too-close' (ba-real only
//      reports a boolean). Too-far = chain stretched straight toward the
//      target, end stops at L1+L2 (bones are NEVER lengthened). Too-close
//      = target inside |L1-L2|, chain folded to its maximum fold.
//   3. Joint angles in degrees: mid-joint flexion (0 = straight) before
//      and after the solve, plus the root joint's swing from its rest
//      direction — the numbers a limit check (js/ik-limits.js) consumes.
//   4. End-effector error in mm, and an FK segment-length check.
//
// Hinge convention (from js/autorig-armaxis.js, read-only): the flexion
// axis of a hinge joint is normalize(cross(distalDir, facing)); the pole
// for an elbow/knee is the direction the middle joint must point, given
// in the same world frame as the joint positions.
//
// Inputs are plain [x, y, z] arrays in metres; angles are degrees.
// Run: node --check js/ik-two-bone.js (syntax) — tests: test/test-ik-two-bone.js
import { solveTwoBoneIK3D } from './ba-real.js';

const DEG = Math.PI / 180;
const EPS = 1e-9;

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function len(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm(a) { const l = len(a); return l < 1e-12 ? [0, 0, 0] : scale(a, 1 / l); }
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

// Interior angle at joint B of triangle A-B-C, in degrees (180 = straight).
export function interiorAngleDeg(a, b, c) {
  const v1 = norm(sub(a, b)), v2 = norm(sub(c, b));
  if (len(v1) < 1e-12 || len(v2) < 1e-12) return 180;
  return Math.acos(clamp(dot(v1, v2), -1, 1)) / DEG;
}

// Flexion of a hinge joint from three joint positions: 0 = straight,
// positive = folded. (Unsigned; see js/ik-limits.js signedFlexionDeg for
// the signed version about the hinge axis.)
export function flexionDeg(root, mid, end) {
  return 180 - interiorAngleDeg(root, mid, end);
}

// ---------- reach ----------
// dist: |target - root| before clamping. Returns the reach status plus the
// clamped distance the solver actually uses.
export function classifyReach(dist, l1, l2) {
  const maxD = l1 + l2;
  const minD = Math.abs(l1 - l2);
  if (dist > maxD) return { status: 'too-far', reachable: false, clampedDist: maxD, shortfallM: dist - maxD };
  if (dist < minD) return { status: 'too-close', reachable: false, clampedDist: minD, shortfallM: minD - dist };
  return { status: 'ok', reachable: true, clampedDist: dist, shortfallM: 0 };
}

// ---------- pole ----------
// Angle (deg) between the middle joint's offset direction (its component
// perpendicular to the root->end axis) and the pole's component
// perpendicular to the same axis. 0 = the joint bends exactly toward the
// pole. Returns 0 when either direction is degenerate (straight chain or
// pole parallel to the axis) — in those cases "toward the pole" is
// undefined, not wrong.
export function poleDeviationDeg(root, midPos, endPos, pole) {
  if (!pole) return 0;
  const axis = norm(sub(endPos, root));
  if (len(axis) < 1e-12) return 0;
  const rel = sub(midPos, root);
  const bend = sub(rel, scale(axis, dot(rel, axis)));
  if (len(bend) < 1e-9) return 0;
  const polePerp = sub(pole, scale(axis, dot(pole, axis)));
  if (len(polePerp) < 1e-9) return 0;
  return Math.acos(clamp(dot(norm(bend), norm(polePerp)), -1, 1)) / DEG;
}

// Rotate the middle joint about the root->end axis so its offset points
// at the pole. Root and end are untouched; both segment lengths are
// preserved exactly (the middle joint moves on the circle of valid
// positions). Returns { midPos, deviationBeforeDeg, deviationAfterDeg,
// rotatedDeg }. When the chain is straight or the pole is parallel to the
// axis, the position is returned unchanged with rotatedDeg 0.
export function alignMidToPole(root, midPos, endPos, pole) {
  const before = poleDeviationDeg(root, midPos, endPos, pole);
  if (!pole) return { midPos: [...midPos], deviationBeforeDeg: before, deviationAfterDeg: before, rotatedDeg: 0 };
  const axis = norm(sub(endPos, root));
  if (len(axis) < 1e-12) return { midPos: [...midPos], deviationBeforeDeg: before, deviationAfterDeg: before, rotatedDeg: 0 };
  const rel = sub(midPos, root);
  const along = scale(axis, dot(rel, axis));
  const perp = sub(rel, along);
  if (len(perp) < 1e-9) return { midPos: [...midPos], deviationBeforeDeg: before, deviationAfterDeg: before, rotatedDeg: 0 };
  const polePerp = sub(pole, scale(axis, dot(pole, axis)));
  if (len(polePerp) < 1e-9) return { midPos: [...midPos], deviationBeforeDeg: before, deviationAfterDeg: before, rotatedDeg: 0 };
  const bend = norm(perp);
  const target = norm(polePerp);
  const angle = Math.atan2(dot(cross(bend, target), axis), clamp(dot(bend, target), -1, 1));
  if (Math.abs(angle) < 1e-12) return { midPos: [...midPos], deviationBeforeDeg: before, deviationAfterDeg: before, rotatedDeg: 0 };
  const c = Math.cos(angle), s = Math.sin(angle);
  const rot = add(add(scale(perp, c), scale(cross(axis, perp), s)), scale(axis, dot(axis, perp) * (1 - c)));
  const out = add(add(root, along), rot);
  return { midPos: out, deviationBeforeDeg: before, deviationAfterDeg: poleDeviationDeg(root, out, endPos, pole), rotatedDeg: angle / DEG };
}

// ---------- end-effector error ----------
// Distance (mm) between a solved end position and the requested target.
// 0 when reachable; the shortfall when out of reach (never negative).
export function endEffectorErrorMm(solvedEndPos, target) {
  return len(sub(solvedEndPos, target)) * 1000;
}

// ---------- FK segment check ----------
// Re-measure the two segment lengths of a solved chain and compare them
// with the rest lengths. A correct analytic solve preserves both exactly
// (to float precision); any drift here means the solver moved a joint
// off the valid circle.
export function fkSegmentCheck(root, midPos, endPos, l1, l2) {
  const m1 = len(sub(midPos, root));
  const m2 = len(sub(endPos, midPos));
  return { l1Measured: m1, l2Measured: m2, l1ErrorMm: Math.abs(m1 - l1) * 1000, l2ErrorMm: Math.abs(m2 - l2) * 1000 };
}

// ---------- full solve ----------
// root/mid/end: rest joint positions [x, y, z] (m). target: [x, y, z] (m).
// pole: optional bend-direction hint, e.g. [0, 0, -1] (elbow backward) or
// [0, 0, 1] (knee forward) for a +z-facing rig; null = keep ba-real's
// rest-side bend. Returns null-fields + { ok: false, reason } when the
// input is degenerate (zero-length bone or target on the root).
// Otherwise returns:
//   { ok, reachable, reach: 'ok'|'too-far'|'too-close',
//     root, midPos, endPos, clampedTarget,
//     l1, l2, targetDistM, clampedDistM, shortfallMm,
//     shoulderDeg, elbowDeg (ba-real axis rotations, deg),
//     midFlexBeforeDeg, midFlexAfterDeg, rootSwingDeg,
//     poleDeviationBeforeDeg, poleDeviationAfterDeg, poleRotatedDeg,
//     endErrorMm, segmentCheck }
export function solveTwoBoneIK(root, mid, end, target, pole = null) {
  const l1 = len(sub(mid, root));
  const l2 = len(sub(end, mid));
  if (l1 < EPS || l2 < EPS) {
    return { ok: false, reason: 'zero-length bone', l1, l2 };
  }
  const targetDist = len(sub(target, root));
  if (targetDist < EPS) {
    return { ok: false, reason: 'target-at-root', l1, l2, targetDistM: targetDist };
  }
  const reach = classifyReach(targetDist, l1, l2);
  // ba-real does the analytic solve (bend side = rest elbow side).
  const base = solveTwoBoneIK3D(root, mid, end, target);
  const endPos = [...base.clampedTarget];
  const aligned = alignMidToPole(root, base.elbowPos, endPos, pole);
  const midPos = aligned.midPos;
  const midFlexBeforeDeg = flexionDeg(root, mid, end);
  const midFlexAfterDeg = flexionDeg(root, midPos, endPos);
  const restUpper = norm(sub(mid, root));
  const solvedUpper = norm(sub(midPos, root));
  const rootSwingDeg = Math.acos(clamp(dot(restUpper, solvedUpper), -1, 1)) / DEG;
  return {
    ok: true,
    reachable: reach.reachable,
    reach: reach.status,
    root: [...root],
    midPos,
    endPos,
    clampedTarget: [...base.clampedTarget],
    l1: base.l1,
    l2: base.l2,
    targetDistM: targetDist,
    clampedDistM: reach.clampedDist,
    shortfallMm: reach.shortfallM * 1000,
    shoulderDeg: base.shoulderDeg,
    elbowDeg: base.elbowDeg,
    midFlexBeforeDeg,
    midFlexAfterDeg,
    rootSwingDeg,
    poleDeviationBeforeDeg: aligned.deviationBeforeDeg,
    poleDeviationAfterDeg: aligned.deviationAfterDeg,
    poleRotatedDeg: aligned.rotatedDeg,
    endErrorMm: endEffectorErrorMm(endPos, target),
    segmentCheck: fkSegmentCheck(root, midPos, endPos, base.l1, base.l2),
  };
}

// Convenience: solve one named limb chain.
// chain: { name, root, mid, end } with [x, y, z] rest positions.
// Returns the solveTwoBoneIK result plus { chain: name }.
export function solveLimbIK(chain, target, pole = null) {
  const r = solveTwoBoneIK(chain.root, chain.mid, chain.end, target, pole);
  return { chain: chain.name || 'limb', ...r };
}
