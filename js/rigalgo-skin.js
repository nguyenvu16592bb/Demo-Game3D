// rigalgo-skin.js — Linear Blend Skinning (LBS), Dual Quaternion Skinning
// (DQS) and Spherical Blend Skinning (SBS), all pure (no DOM, no THREE),
// plus honest measurement of the same bend under each mode.
//
// Conventions (same as js/rig.js / js/auto-weights.js):
//   positions: flat [x,y,z,...]; weights: [[{bone, w}...]] per vertex (sum 1);
//   transforms: per bone {q:[x,y,z,w], t:[x,y,z]} — a rigid transform
//   p' = R(q) * p + t. A bend about joint J is q = axis-angle, t = J - R*J.
// LBS blends the transforms linearly (matrix blend) — the glTF/Unity
// standard, but it collapses volume on big twists ("candy-wrapper") and
// big bends ("collapsing elbow").
// DQS blends dual quaternions (rotation + translation in one algebra) and
// normalises — a valid rigid transform comes out, so volume is preserved;
// it can bulge in concave regions.
// SBS blends the rotation quaternions and the translation vectors
// separately, rotating about an optimised centre c = sum(w * jointPos)
// (weighted joint centres) instead of the origin.
// All three modes share ONE weight set, so the comparison is fair.
import {
  sub, add, scale, dot, len, norm, clamp,
  quatFromAxisAngle, quatNormalize, quatApply, quatToMat3, mat3Apply,
  dualQuatFromQT, dualQuatFromBend, dualQuatAdd, dualQuatScale,
  dualQuatNegate, dualQuatNormalize, dualQuatToQT,
} from './rigalgo-math.js';

// A rigid transform that rotates about `center` (a joint position).
export function bendTransform(center, axis, angleDeg) {
  const angleRad = angleDeg * Math.PI / 180;
  const q = quatFromAxisAngle(axis, angleRad);
  const rotated = quatApply(q, center);
  return { q, t: sub(center, rotated), center: [...center] };
}
export const identityTransform = () => ({ q: [0, 0, 0, 1], t: [0, 0, 0], center: [0, 0, 0] });

// ---------- LBS: p' = sum w_i (R_i p + t_i) ----------
export function deformLBS(positions, weights, transforms) {
  const mats = transforms.map((tr) => quatToMat3(tr.q));
  const out = new Float64Array(positions.length);
  const n = positions.length / 3;
  for (let vi = 0; vi < n; vi++) {
    const p = [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
    let x = 0, y = 0, z = 0;
    for (const { bone, w } of weights[vi] || []) {
      const tr = transforms[bone];
      if (!tr) continue;
      const rp = mat3Apply(mats[bone], p);
      x += w * (rp[0] + tr.t[0]); y += w * (rp[1] + tr.t[1]); z += w * (rp[2] + tr.t[2]);
    }
    out[vi * 3] = x; out[vi * 3 + 1] = y; out[vi * 3 + 2] = z;
  }
  return out;
}

// ---------- DQS: blend dual quaternions, normalise, apply ----------
export function deformDQS(positions, weights, transforms) {
  const dqs = transforms.map((tr) => dualQuatFromQT(tr.q, tr.t));
  const out = new Float64Array(positions.length);
  const n = positions.length / 3;
  for (let vi = 0; vi < n; vi++) {
    const p = [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
    const ws = weights[vi] || [];
    if (!ws.length) { out[vi * 3] = p[0]; out[vi * 3 + 1] = p[1]; out[vi * 3 + 2] = p[2]; continue; }
    // Sign-align to the first (dominant) dual quaternion, else the blend
    // cancels out (antipodal quaternions describe the same rotation).
    let acc = null;
    const ref = dqs[ws[0].bone];
    const refDot = (dq) => dq.r[0] * ref.r[0] + dq.r[1] * ref.r[1] + dq.r[2] * ref.r[2] + dq.r[3] * ref.r[3];
    for (const { bone, w } of ws) {
      let dq = dqs[bone];
      if (refDot(dq) < 0) dq = dualQuatNegate(dq);
      const scaled = dualQuatScale(dq, w);
      acc = acc ? dualQuatAdd(acc, scaled) : scaled;
    }
    const { q, t } = dualQuatToQT(dualQuatNormalize(acc));
    const rp = quatApply(q, p);
    out[vi * 3] = rp[0] + t[0]; out[vi * 3 + 1] = rp[1] + t[1]; out[vi * 3 + 2] = rp[2] + t[2];
  }
  return out;
}

// ---------- SBS: blend rotations and translations separately ----------
// Centre c = weighted mean of the influencing joints' rotation centres
// (the "optimised rotation centre" of the SBS paper, per-vertex).
export function deformSBS(positions, weights, transforms) {
  const out = new Float64Array(positions.length);
  const n = positions.length / 3;
  for (let vi = 0; vi < n; vi++) {
    const p = [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
    const ws = weights[vi] || [];
    if (!ws.length) { out[vi * 3] = p[0]; out[vi * 3 + 1] = p[1]; out[vi * 3 + 2] = p[2]; continue; }
    let q = [0, 0, 0, 0], t = [0, 0, 0], c = [0, 0, 0];
    const ref = transforms[ws[0].bone].q;
    const refDot = (qq) => qq[0] * ref[0] + qq[1] * ref[1] + qq[2] * ref[2] + qq[3] * ref[3];
    for (const { bone, w } of ws) {
      const tr = transforms[bone];
      let qq = tr.q;
      if (refDot(qq) < 0) qq = qq.map((v) => -v);
      q = [q[0] + w * qq[0], q[1] + w * qq[1], q[2] + w * qq[2], q[3] + w * qq[3]];
      t = [t[0] + w * tr.t[0], t[1] + w * tr.t[1], t[2] + w * tr.t[2]];
      const ctr = tr.center || [0, 0, 0];
      c = [c[0] + w * ctr[0], c[1] + w * ctr[1], c[2] + w * ctr[2]];
    }
    const rp = quatApply(quatNormalize(q), sub(p, c));
    out[vi * 3] = rp[0] + c[0] + t[0];
    out[vi * 3 + 1] = rp[1] + c[1] + t[1];
    out[vi * 3 + 2] = rp[2] + c[2] + t[2];
  }
  return out;
}

export const SKIN_MODES = ['LBS', 'DQS', 'SBS'];
export function deformSkin(positions, weights, transforms, mode) {
  if (mode === 'DQS') return deformDQS(positions, weights, transforms);
  if (mode === 'SBS') return deformSBS(positions, weights, transforms);
  return deformLBS(positions, weights, transforms);
}

// ---------- measurement ----------
// Volume-loss proxy (same honest proxy as js/basicai-corrective.js):
// for each sampled vertex near the joint, compare its mean distance to its
// k nearest rest-space neighbours before/after the deform. ratio < 1 is
// compression; collapse = mean(1 - min(1, ratio)). 0 = no loss.
// opts.levelOf(vi) (optional): when given, neighbours are restricted to
// the same level (e.g. the same cross-section ring of a limb) — without
// it, neighbours straddling the joint separate by the RIGID rotation
// itself and drown the collapse signal (a bend moves the two sides of
// the joint apart even with perfect skinning).
// opts.dominantOf(vi) (optional): when given, neighbours are restricted
// to the same dominant bone — same idea, for real meshes where rings
// do not exist. levelOf and dominantOf are alternatives; levelOf wins.
function neighbourCollapse(rest, deformed, jointPos, radius, k = 6, cap = 2000, opts = {}) {
  const levelOf = opts.levelOf || null;
  const dominantOf = opts.dominantOf || null;
  const n = rest.length / 3;
  const near = [];
  for (let vi = 0; vi < n; vi++) {
    const dx = rest[vi * 3] - jointPos[0], dy = rest[vi * 3 + 1] - jointPos[1], dz = rest[vi * 3 + 2] - jointPos[2];
    if (dx * dx + dy * dy + dz * dz <= radius * radius) near.push(vi);
  }
  // Stride down to `cap` samples for the brute-force kNN.
  const stride = Math.max(1, Math.floor(near.length / cap));
  const samples = [];
  for (let i = 0; i < near.length; i += stride) samples.push(near[i]);
  if (samples.length < k + 1) return { collapse: null, meanRatio: null, count: samples.length, pairRatios: [] };
  let collapseSum = 0, ratioSum = 0, count = 0, absDevSum = 0;
  const pairRatios = [];
  for (let si = 0; si < samples.length; si++) {
    const vi = samples[si];
    const scored = [];
    for (let sj = 0; sj < samples.length; sj++) {
      if (sj === si) continue;
      const vj = samples[sj];
      if (levelOf && levelOf(vj) !== levelOf(vi)) continue;
      if (!levelOf && dominantOf && dominantOf(vj) !== dominantOf(vi)) continue;
      const dx = rest[vi * 3] - rest[vj * 3], dy = rest[vi * 3 + 1] - rest[vj * 3 + 1], dz = rest[vi * 3 + 2] - rest[vj * 3 + 2];
      scored.push({ vj, d: dx * dx + dy * dy + dz * dz });
    }
    scored.sort((a, b) => a.d - b.d);
    const nb = scored.slice(0, k);
    let restD = 0, defD = 0;
    for (const { vj } of nb) {
      const rd = Math.hypot(rest[vi * 3] - rest[vj * 3], rest[vi * 3 + 1] - rest[vj * 3 + 1], rest[vi * 3 + 2] - rest[vj * 3 + 2]);
      const dd = Math.hypot(deformed[vi * 3] - deformed[vj * 3], deformed[vi * 3 + 1] - deformed[vj * 3 + 1], deformed[vi * 3 + 2] - deformed[vj * 3 + 2]);
      restD += rd; defD += dd;
      if (rd > 1e-9) pairRatios.push(dd / rd);
    }
    if (restD < 1e-9) continue;
    const ratio = defD / restD;
    ratioSum += ratio;
    collapseSum += 1 - Math.min(1, ratio);
    absDevSum += Math.abs(1 - ratio);
    count++;
  }
  if (!count) return { collapse: null, meanRatio: null, count: 0, pairRatios };
  return { collapse: collapseSum / count, meanRatio: ratioSum / count, meanAbsDev: absDevSum / count, count, pairRatios };
}

// Edge-length stretch over triangle edges (sampled). p95 / max of
// |edge'| / |edge|. 1.0 = no stretch.
export function edgeStretchStats(rest, deformed, indices, maxEdges = 20000) {
  if (!indices || indices.length < 3) return { p95: null, max: null, count: 0 };
  const ratios = [];
  const stride = Math.max(1, Math.floor(indices.length / 3 / maxEdges));
  for (let t = 0; t + 2 < indices.length; t += 3 * stride) {
    const tri = [indices[t], indices[t + 1], indices[t + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3];
      const rl = Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]);
      if (rl < 1e-9) continue;
      const dl = Math.hypot(deformed[a * 3] - deformed[b * 3], deformed[a * 3 + 1] - deformed[b * 3 + 1], deformed[a * 3 + 2] - deformed[b * 3 + 2]);
      ratios.push(dl / rl);
    }
  }
  if (!ratios.length) return { p95: null, max: null, count: 0 };
  ratios.sort((a, b) => a - b);
  const p95 = ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * 0.95))];
  return { p95, max: ratios[ratios.length - 1], count: ratios.length };
}

export function measureDeform(rest, deformed, indices, jointPos, radius, opts = {}) {
  const c = neighbourCollapse(rest, deformed, jointPos, radius, 6, 2000, opts);
  // Stretch: by default from triangle edges (exact, needs indices that
  // match the positions array). On sampled real meshes almost no
  // triangle survives sampling, so opts.useNeighborStretch measures it
  // from the same k-nearest neighbour pairs as the collapse metric.
  let e;
  if (opts.useNeighborStretch && c.pairRatios.length) {
    const sorted = [...c.pairRatios].sort((a, b) => a - b);
    e = { p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
      max: sorted[sorted.length - 1], count: sorted.length };
  } else {
    e = edgeStretchStats(rest, deformed, indices);
  }
  return {
    volumeLossPct: c.collapse == null ? null : +(c.collapse * 100).toFixed(2),
    // Symmetric deviation |1 - ratio|: `volumeLossPct` (shrink-only)
    // REWARDS shear on a real mesh — LBS stretches neighbour distances
    // (ratio >> 1), which the shrink-only formula never counts. This
    // symmetric number is the honest comparison on real meshes.
    meanAbsDevPct: c.meanAbsDev == null ? null : +(c.meanAbsDev * 100).toFixed(2),
    meanRatio: c.meanRatio == null ? null : +c.meanRatio.toFixed(4),
    nearVerts: c.count,
    p95Stretch: e.p95 == null ? null : +e.p95.toFixed(3),
    maxStretch: e.max == null ? null : +e.max.toFixed(3),
    edges: e.count,
  };
}

// ---------- synthetic test arm (cylinder, elbow at elbowY) ----------
// A straight arm along +Y: shoulder y=top, elbow y=elbowY, wrist y=bottom.
// Radius r, rings every `step`, `around` verts per ring. Returns
// {positions (flat), indices, radius, elbowY, topY, bottomY}.
export function makeArmMesh(opts = {}) {
  const topY = opts.topY ?? 0.9, elbowY = opts.elbowY ?? 0.6, bottomY = opts.bottomY ?? 0.3;
  const r = opts.radius ?? 0.05, step = opts.step ?? 0.02, around = opts.around ?? 12;
  const positions = [], indices = [];
  const rings = [];
  for (let y = bottomY; y <= topY + 1e-9; y += step) rings.push(+y.toFixed(6));
  for (const y of rings) {
    for (let k = 0; k < around; k++) {
      const a = (k / around) * Math.PI * 2;
      positions.push(r * Math.cos(a), y, r * Math.sin(a));
    }
  }
  for (let ri = 0; ri + 1 < rings.length; ri++) {
    for (let k = 0; k < around; k++) {
      const a = ri * around + k, b = ri * around + (k + 1) % around;
      const c = (ri + 1) * around + k, d = (ri + 1) * around + (k + 1) % around;
      indices.push(a, c, b, b, c, d);
    }
  }
  return { positions: Float64Array.from(positions), indices, radius: r, elbowY, topY, bottomY };
}

// Two-bone weights for the synthetic arm: bone 0 = upper (above elbow),
// bone 1 = forearm (below elbow), smooth blend zone +/- blend around the
// elbow. Returns [[{bone, w}...]] per vertex.
export function armWeights(positions, elbowY, blend = 0.05) {
  const n = positions.length / 3;
  const out = [];
  for (let vi = 0; vi < n; vi++) {
    const y = positions[vi * 3 + 1];
    const t = clamp((y - (elbowY - blend)) / (2 * blend), 0, 1);
    // Smoothstep for a C1 blend across the joint.
    const s = t * t * (3 - 2 * t);
    out.push([{ bone: 0, w: s }, { bone: 1, w: 1 - s }]);
  }
  return out;
}

// Transforms for the two test poses on the synthetic arm (elbow at
// [0, elbowY, 0]): bend = rotate forearm about X by angleDeg;
// twist = rotate forearm about the arm axis (Y) by angleDeg.
export function armPoseTransforms(pose, elbowY, angleDeg = 90) {
  const center = [0, elbowY, 0];
  const axis = pose === 'twist' ? [0, 1, 0] : [1, 0, 0];
  return [identityTransform(), bendTransform(center, axis, angleDeg)];
}
