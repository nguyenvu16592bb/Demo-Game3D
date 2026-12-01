// basicai-splineik.js — Spline IK + 3-bone IK (SuperHive Auto-Rig Pro
// lesson: Spline IK for spines/tails, 3-bone IK for limbs). Pure.
// 3-bone IK is FABRIK with an exact pole alignment (see
// js/basicrig-ik.js: plain FABRIK first, then the middle joints are
// rotated about the root->end axis so the bend plane points at the pole.
// That rotation keeps the root AND the end fixed, so the end error does
// not change — the old "bias the middles toward the pole for the first
// 2 iterations" trick moved the end off the target and fought
// convergence, leaving a large pole deviation). Spline IK fits a
// Catmull-Rom curve through control points and places bones along it at
// equal ARC length (not equal parameter — a tight bend would bunch bones).

import { solveNBoneIK, poleDeviationDeg } from './basicrig-ik.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const dist = (a, b) => len(sub(a, b));
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ---------- 3-bone IK (FABRIK + exact pole alignment) ----------
// joints: [root, mid1, mid2, end] positions (arrays). target: [x,y,z].
// pole: a point the middle joints bend toward (elbow/knee direction).
// Returns {positions, error, iterations, reached, poleDeviationDeg,
// poleDeviationBeforeDeg} — error in metres. Unreachable targets clamp:
// the chain stretches straight toward the target and `reached` is false
// with the honest remaining error. poleDeviationBeforeDeg is the bend
// direction error of plain FABRIK (no pole handling) on the same input,
// so the harness can measure what the alignment pass actually fixed.
export function solveThreeBoneIK(joints, target, pole = null, opts = {}) {
  const solved = solveNBoneIK(joints, target, pole, opts);
  let before = solved.poleDeviationDeg;
  if (pole) {
    // Plain FABRIK without any pole handling, for the before/after number.
    const plain = solveNBoneIK(joints, target, null, opts);
    before = poleDeviationDeg(plain.positions, pole);
  }
  return { positions: solved.positions, error: solved.error,
    iterations: solved.iterations, reached: solved.reached,
    poleDeviationDeg: solved.poleDeviationDeg, poleDeviationBeforeDeg: before };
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
