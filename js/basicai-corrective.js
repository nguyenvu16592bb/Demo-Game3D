// basicai-corrective.js — Corrective Shape Keys (SuperHive Auto-Rig Pro
// lesson: a bent elbow/knee loses volume on the inner side; a corrective
// shape key driven by the bend angle pushes it back). Pure, no DOM/THREE.
//
// Measurement (honest proxy, measured not invented): bend one joint, LBS
// the sampled verts, and compare each near-joint vert's mean distance to
// its k nearest rest-space neighbours before/after the bend. A ratio < 1
// is compression (volume loss). `collapse` = mean(1 - min(1, ratio)) over
// the near-joint samples: 0 = no loss, higher = more loss.
//
// The key itself is stored as REST-space vertex deltas: for each compressed
// vert, a posed-space outward push (away from the joint centre, in the
// plane perpendicular to the bend axis) is converted back to rest space
// through the inverse of the bent bone's rotation (verts dominated by the
// bent bone) — so when the key is applied in rest space and the mesh is
// skinned, it reproduces the posed-space push. Re-measure after applying
// the key (rest + deltas, re-posed) and report collapseBefore -> collapseAfter.
//
// The key is DRIVEN: it only applies at the bend angle it was built for
// (the page drives the morph influence by the live bend angle / 90).
import { buildSamples, poseSamples, poseJointsFromRoles, resolveBone } from './testrig-measure.js';

export const CORRECTIVE_JOINTS = {
  elbowL: { role: 'foreArmL', label: 'Khuỷu trái', axis: [1, 0, 0], bendDeg: -90 },
  elbowR: { role: 'foreArmR', label: 'Khuỷu phải', axis: [1, 0, 0], bendDeg: -90 },
  kneeL: { role: 'calfL', label: 'Gối trái', axis: [1, 0, 0], bendDeg: 90 },
  kneeR: { role: 'calfR', label: 'Gối phải', axis: [1, 0, 0], bendDeg: 90 },
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Rodrigues rotation of a vector around a unit axis.
export function rotVecAxis(v, axis, angleRad) {
  const k = norm(axis);
  const c = Math.cos(angleRad), s = Math.sin(angleRad);
  const d = dot(k, v);
  const cr = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [
    v[0] * c + cr[0] * s + k[0] * d * (1 - c),
    v[1] * c + cr[1] * s + k[1] * d * (1 - c),
    v[2] * c + cr[2] * s + k[2] * d * (1 - c),
  ];
}

// k nearest rest-space neighbours (by index) of sample i, brute force over
// the capped sample set (cap 4000 -> worst 16M distance evals, ~100 ms).
function nearestNeighbors(samples, i, k) {
  const p = samples[i].pos;
  const scored = [];
  for (let j = 0; j < samples.length; j++) {
    if (j === i) continue;
    const q = samples[j].pos;
    scored.push({ j, d: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) });
  }
  scored.sort((a, b) => a.d - b.d);
  return scored.slice(0, k);
}

// Per-sample neighbour-distance ratio (posed / rest) for the near-joint
// samples only. Returns {ratios: [{i, ratio}], meanRatio, collapse}.
function sampleRatios(samples, posed, jointPos, radius, k = 6) {
  const near = [];
  for (let i = 0; i < samples.length; i++) {
    if (Math.hypot(samples[i].pos[0] - jointPos[0], samples[i].pos[1] - jointPos[1], samples[i].pos[2] - jointPos[2]) <= radius) near.push(i);
  }
  const ratios = [];
  for (const i of near) {
    const nb = nearestNeighbors(samples, i, k);
    if (!nb.length) continue;
    let restD = 0, posedD = 0;
    for (const { j } of nb) {
      const a = samples[i].pos, b = samples[j].pos;
      restD += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const pa = posed[i], pb = posed[j];
      posedD += Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
    }
    const ratio = restD > 1e-9 ? posedD / restD : 1;
    ratios.push({ i, ratio });
  }
  if (!ratios.length) return { ratios, meanRatio: null, collapse: null, count: 0 };
  const meanRatio = ratios.reduce((s, r) => s + r.ratio, 0) / ratios.length;
  const collapse = ratios.reduce((s, r) => s + (1 - Math.min(1, r.ratio)), 0) / ratios.length;
  return { ratios, meanRatio, collapse, count: ratios.length };
}

// Measure the volume collapse at one joint when it bends.
// input: {positions (flat), weightFor(vi)->[{jointKey,w}], jointPositions,
//         mapping, height}. jointKey: 'elbowL'|'elbowR'|'kneeL'|'kneeR'.
// Returns {jointKey, bendDeg, count, meanRatio, collapse} — collapse null
// when the joint/role cannot be resolved or no sample is near the joint.
export function measureCollapse(input, jointKey, opts = {}) {
  const spec = CORRECTIVE_JOINTS[jointKey];
  if (!spec) return { jointKey, bendDeg: null, count: 0, meanRatio: null, collapse: null, reason: 'unknown joint' };
  const bendDeg = opts.bendDeg != null ? opts.bendDeg : spec.bendDeg;
  const height = input.height || 1;
  const radius = opts.radius != null ? opts.radius : 0.15 * height;
  const jointPos = input.jointPositions ? input.jointPositions[spec.role] : null;
  // jointPositions is keyed by BONE name — resolve the role through the
  // mapping first, then the built-in candidate lists (same as Test Rig).
  const boneName = input.jointPositions ? resolveBone(spec.role, input.jointPositions, input.mapping || null) : null;
  const bonePos = boneName ? input.jointPositions[boneName] : jointPos;
  if (!bonePos) return { jointKey, bendDeg, count: 0, meanRatio: null, collapse: null, reason: `no joint position for role ${spec.role}` };
  const { poseJoints, missingRole } = poseJointsFromRoles(
    [{ role: spec.role, axis: spec.axis, angleDeg: bendDeg }], input.jointPositions, input.mapping || null);
  if (!poseJoints) return { jointKey, bendDeg, count: 0, meanRatio: null, collapse: null, reason: `missing role ${missingRole}` };
  const samples = buildSamples(input.positions, input.weightFor, opts.cap || 4000);
  const posed = poseSamples(samples, poseJoints);
  const r = sampleRatios(samples, posed, bonePos, radius);
  return { jointKey, bendDeg, count: r.count, meanRatio: r.meanRatio, collapse: r.collapse, jointPos: bonePos };
}

// Build a corrective shape key for one joint. Returns the key plus the
// measured before/after collapse. deltas are REST-space sparse vertex
// offsets [{vi, d:[dx,dy,dz]}] — apply them to the rest positions and the
// bent pose measures less collapse. `passes` relaxes the key twice at
// most; a pass that does not improve stops the loop.
export function buildCorrectiveKey(input, jointKey, opts = {}) {
  const spec = CORRECTIVE_JOINTS[jointKey];
  if (!spec) return { ok: false, reason: 'unknown joint', jointKey };
  const bendDeg = opts.bendDeg != null ? opts.bendDeg : spec.bendDeg;
  const strength = opts.strength != null ? opts.strength : 1;
  const passes = Math.max(1, Math.min(3, opts.passes || 2));
  const height = input.height || 1;
  const radius = opts.radius != null ? opts.radius : 0.15 * height;
  const before = measureCollapse(input, jointKey, { bendDeg, radius });
  if (before.collapse == null) return { ok: false, reason: before.reason || 'cannot measure', jointKey, before };
  // Current rest positions (flat) — deltas accumulate here across passes.
  let rest = Float64Array.from(input.positions);
  const allDeltas = new Map(); // vi -> [dx,dy,dz] (rest space)
  let cur = before;
  let improved = false;
  for (let pass = 0; pass < passes; pass++) {
    const { poseJoints } = poseJointsFromRoles(
      [{ role: spec.role, axis: spec.axis, angleDeg: bendDeg }], input.jointPositions, input.mapping || null);
    if (!poseJoints) break;
    const samples = buildSamples(Array.from(rest), input.weightFor, opts.cap || 4000);
    const posed = poseSamples(samples, poseJoints);
    const jointPos = cur.jointPos;
    const r = sampleRatios(samples, posed, jointPos, radius);
    if (!r.ratios.length) break;
    // Posed-space push per compressed sample, then back to rest space
    // through the inverse bend rotation (verts dominated by the bent bone).
    const axis = spec.axis;
    const angleRad = bendDeg * Math.PI / 180;
    let made = 0;
    for (const { i, ratio } of r.ratios) {
      if (ratio >= 1) continue;
      const p = posed[i];
      const radial = sub(p, jointPos);
      // Remove the component along the bend axis (push in the bend plane).
      const along = dot(radial, axis);
      const inPlane = [radial[0] - along * axis[0], radial[1] - along * axis[1], radial[2] - along * axis[2]];
      const d = len(inPlane);
      if (d < 1e-6) continue;
      const mag = (1 - ratio) * strength * d * 0.5;
      const pushPosed = [inPlane[0] / d * mag, inPlane[1] / d * mag, inPlane[2] / d * mag];
      // Back to rest space: inverse-rotate by the bend (bent-bone verts).
      const pushRest = rotVecAxis(pushPosed, axis, -angleRad);
      // Samples are strided evenly over the vertex array (buildSamples
      // uses stride = max(1, floor(n / cap))); recover the real vertex
      // index from the sample order.
      const stride = Math.max(1, Math.floor(Math.floor(input.positions.length / 3) / (opts.cap || 4000)));
      const realVi = i * stride;
      const prev = allDeltas.get(realVi) || [0, 0, 0];
      allDeltas.set(realVi, [prev[0] + pushRest[0], prev[1] + pushRest[1], prev[2] + pushRest[2]]);
      rest[realVi * 3] += pushRest[0];
      rest[realVi * 3 + 1] += pushRest[1];
      rest[realVi * 3 + 2] += pushRest[2];
      made++;
    }
    if (!made) break;
    const after = measureCollapse({ ...input, positions: Array.from(rest) }, jointKey, { bendDeg, radius });
    if (after.collapse == null) break;
    if (after.collapse < cur.collapse - 1e-6) { cur = after; improved = true; }
    else break;
  }
  const deltas = [...allDeltas.entries()].map(([vi, d]) => ({ vi, d: [+d[0].toFixed(6), +d[1].toFixed(6), +d[2].toFixed(6)] }));
  return {
    ok: true,
    name: `Corrective_${jointKey}_${Math.abs(bendDeg)}deg`,
    jointKey, bendDeg, radius,
    deltas, verts: deltas.length,
    collapseBefore: before.collapse, collapseAfter: cur.collapse,
    improved, meanRatioBefore: before.meanRatio, meanRatioAfter: cur.meanRatio,
  };
}

// Apply rest-space deltas to a flat position array (returns a new array).
export function applyShapeKeyDeltas(positions, deltas) {
  const out = Float64Array.from(positions);
  for (const { vi, d } of deltas || []) {
    if (vi * 3 + 2 >= out.length) continue;
    out[vi * 3] += d[0]; out[vi * 3 + 1] += d[1]; out[vi * 3 + 2] += d[2];
  }
  return Array.from(out);
}
