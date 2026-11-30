// autogen-weights.js — Auto Gen: fix skin weights by measured deformation.
// After a Test Rig, find the vertices that deform worst, reassign the ones
// whose influence sits outside their allowed anatomical chain, and re-measure.
// Pure (no DOM, no THREE). Reuses the shared measurement module
// (js/testrig-measure.js) and the region classifier (js/rig-autogen.js),
// so the before/after numbers are the SAME numbers Test Rig reports.
//
// A vertex is "cross-region" when its dominant bone belongs to a different
// anatomical region than its nearest bone segment (e.g. an armpit vertex
// weighted to the opposite leg). The fix moves cross-region weight onto the
// nearest bone of the correct region, then Laplacian-smooths the weights
// over the mesh neighbourhood so the repair does not create a hard seam.
// If a region has no cross-region vertices, the fix is a no-op and says so
// honestly — it never invents an improvement.
import { EXTREME_POSE, poseJointsFromRoles, buildSamples, poseSamples, measureTestRig } from './testrig-measure.js';
import { classifyRegions } from './rig-autogen.js';
import { scoreTestRig } from './testrig.js';
import { distPointSegment } from './rig.js';

export const WEIGHT_FIX_MAX_ROUNDS = 3;

// Per-sample neighbor-instability ratio under the extreme pose, grouped by
// the region of the vertex's dominant bone. Returns the worst regions first:
// [{region, p95, max, n, worstBone}] — at most `top` entries (default 3).
// weightFor: (vi) => [{jointKey, w}]; jointPositions: {name: [x,y,z]}.
export function worstRegionsFromMeasure({ positions, weightFor, jointPositions, mapping, joints, top = 3 }) {
  const { poseJoints, missingRole } = poseJointsFromRoles(EXTREME_POSE, jointPositions, mapping);
  if (!poseJoints) return { regions: [], missingRole, unmeasured: true };
  const regions = classifyRegions(joints, mapping);
  const samples = buildSamples(positions, weightFor, 4000);
  const posed = poseSamples(samples, poseJoints);
  // Recompute the per-sample ratio (same formula as neighborRatiosGrid,
  // but kept per sample so regions can be compared).
  const ratios = perSampleRatios(samples, posed);
  const byRegion = new Map();
  for (let i = 0; i < samples.length; i++) {
    const r = ratios[i];
    if (r == null) continue;
    const dom = dominantBone(samples[i].weights);
    const region = (dom && regions[dom]) || 'torso';
    if (!byRegion.has(region)) byRegion.set(region, []);
    byRegion.get(region).push({ r, bone: dom });
  }
  const out = [];
  for (const [region, list] of byRegion) {
    const sorted = list.map((x) => x.r).sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const worst = list.reduce((a, b) => (b.r > a.r ? b : a), list[0]);
    out.push({ region, p95, max: sorted[sorted.length - 1], n: list.length, worstBone: worst.bone });
  }
  out.sort((a, b) => b.p95 - a.p95 || b.max - a.max);
  return { regions: out.slice(0, top), missingRole: null, unmeasured: false };
}

function dominantBone(weights) {
  let best = null, bw = -1;
  for (const w of weights || []) if (w.w > bw) { bw = w.w; best = w.jointKey; }
  return best;
}

// Per-sample neighbor ratio (mirror of neighborRatiosGrid's inner loop).
function perSampleRatios(samples, posed, k = 8, cell = 0.02) {
  const grid = new Map();
  const key = (p, dx, dy, dz) => `${Math.floor(p[0] / cell) + dx},${Math.floor(p[1] / cell) + dy},${Math.floor(p[2] / cell) + dz}`;
  samples.forEach((s, i) => {
    const kk = key(s.pos, 0, 0, 0);
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(i);
  });
  const out = new Array(samples.length).fill(null);
  for (let i = 0; i < samples.length; i++) {
    let cand = [];
    for (let rad = 1; rad <= 2 && cand.length < k; rad++) {
      cand = [];
      for (let dx = -rad; dx <= rad; dx++) for (let dy = -rad; dy <= rad; dy++) for (let dz = -rad; dz <= rad; dz++) {
        const cellIdx = grid.get(key(samples[i].pos, dx, dy, dz));
        if (cellIdx) for (const j of cellIdx) if (j !== i) cand.push(j);
      }
    }
    const scored = cand.map((j) => {
      const dx = samples[i].pos[0] - samples[j].pos[0], dy = samples[i].pos[1] - samples[j].pos[1], dz = samples[i].pos[2] - samples[j].pos[2];
      return { j, d: Math.sqrt(dx * dx + dy * dy + dz * dz) };
    }).sort((a, b) => a.d - b.d).slice(0, k);
    if (!scored.length) continue;
    const md = [0, 0, 0];
    let mdist = 0;
    for (const b of scored) {
      md[0] += posed[b.j][0] - samples[b.j].pos[0];
      md[1] += posed[b.j][1] - samples[b.j].pos[1];
      md[2] += posed[b.j][2] - samples[b.j].pos[2];
      mdist += b.d;
    }
    md[0] /= scored.length; md[1] /= scored.length; md[2] /= scored.length;
    mdist /= scored.length;
    const di = [posed[i][0] - samples[i].pos[0], posed[i][1] - samples[i].pos[1], posed[i][2] - samples[i].pos[2]];
    out[i] = 1 + Math.hypot(di[0] - md[0], di[1] - md[1], di[2] - md[2]) / Math.max(mdist, 1e-4);
  }
  return out;
}

// Count cross-region vertices: dominant bone region != nearest-segment
// bone region. Returns {count, total, frac, byRegion: {region: count}}.
export function countCrossRegion(positions, skinJoints, skinWeights, jointNames, joints, segments) {
  const n = Math.floor(positions.length / 3);
  // No segments (e.g. an imported rig whose Test Rig input carries no
  // segment list): there is nothing to measure against — report 0 instead
  // of throwing "Cannot read properties of null (reading 'map')". Callers
  // that need a real count derive the segments from the joints first.
  if (!segments || !segments.length) return { count: 0, total: n, frac: 0, byRegion: {} };
  const regions = classifyRegions(joints, null);
  const segRegion = segments.map((s) => regions[s.joint] || 'torso');
  let count = 0;
  const byRegion = {};
  for (let vi = 0; vi < n; vi++) {
    let domBone = -1, domW = -1;
    for (let k = 0; k < 4; k++) {
      const w = skinWeights[vi * 4 + k] || 0;
      if (w > domW) { domW = w; domBone = skinJoints[vi * 4 + k]; }
    }
    if (domBone < 0 || domW <= 0) continue;
    // Nearest segment by distance.
    let nearSeg = -1, nearD = Infinity;
    const p = [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
    for (let s = 0; s < segments.length; s++) {
      const d = distPointSegment(p, segments[s].a, segments[s].b);
      if (d < nearD) { nearD = d; nearSeg = s; }
    }
    const domRegion = regions[jointNames[domBone]] || 'torso';
    const nearRegion = segRegion[nearSeg] || 'torso';
    if (domRegion !== nearRegion) {
      count++;
      byRegion[domRegion] = (byRegion[domRegion] || 0) + 1;
    }
  }
  return { count, total: n, frac: n ? count / n : 0, byRegion };
}

// Reassign cross-region weights: any weight slot pointing at a bone whose
// region differs from the nearest-segment bone's region is moved onto the
// nearest segment bone of the CORRECT region. Returns new flat arrays
// {skinJoints, skinWeights} + {reassigned, crossBefore, crossAfter}.
// `regions` = classifyRegions(joints, mapping); `segments` carry .joint.
export function reassignRegionWeights(positions, skinJoints, skinWeights, jointNames, joints, segments, regions) {
  const n = Math.floor(positions.length / 3);
  // No segments: nothing can be reassigned — return the input unchanged
  // instead of throwing on segments.map (see countCrossRegion).
  if (!segments || !segments.length) {
    return { skinJoints: Array.from(skinJoints), skinWeights: Array.from(skinWeights), reassigned: 0 };
  }
  const sj = Array.from(skinJoints);
  const sw = Array.from(skinWeights);
  const segRegion = segments.map((s) => regions[s.joint] || 'torso');
  let reassigned = 0;
  for (let vi = 0; vi < n; vi++) {
    const p = [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
    // Nearest segment + its region.
    let nearSeg = -1, nearD = Infinity;
    for (let s = 0; s < segments.length; s++) {
      const d = distPointSegment(p, segments[s].a, segments[s].b);
      if (d < nearD) { nearD = d; nearSeg = s; }
    }
    if (nearSeg < 0) continue;
    const wantRegion = segRegion[nearSeg];
    const nearJointIdx = jointNames.indexOf(segments[nearSeg].joint);
    if (nearJointIdx < 0) continue;
    for (let k = 0; k < 4; k++) {
      const w = sw[vi * 4 + k];
      if (!w || w <= 0) continue;
      const boneName = jointNames[sj[vi * 4 + k]];
      const boneRegion = regions[boneName] || 'torso';
      if (boneRegion !== wantRegion) {
        // Move this slot's weight onto the nearest correct-region bone.
        sw[vi * 4 + k] = 0;
        // Add to an existing slot for that bone, else steal the smallest slot.
        let slot = -1;
        for (let k2 = 0; k2 < 4; k2++) if (sj[vi * 4 + k2] === nearJointIdx) { slot = k2; break; }
        if (slot < 0) {
          slot = 0;
          for (let k2 = 1; k2 < 4; k2++) if (sw[vi * 4 + k2] < sw[vi * 4 + slot]) slot = k2;
          sj[vi * 4 + slot] = nearJointIdx;
          sw[vi * 4 + slot] = w;
        } else {
          sw[vi * 4 + slot] += w;
        }
        reassigned++;
      }
    }
    // Renormalize to 1.
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += sw[vi * 4 + k];
    if (sum > 0) for (let k = 0; k < 4; k++) sw[vi * 4 + k] /= sum;
  }
  return { skinJoints: sj, skinWeights: sw, reassigned };
}

// One Laplacian smoothing pass over the weights, using mesh adjacency.
// Keeps the repair from creating hard seams between fixed and untouched verts.
export function smoothSkinWeights(positions, indices, skinJoints, skinWeights, jointNames, passes = 2) {
  const n = Math.floor(positions.length / 3);
  const adj = Array.from({ length: n }, () => new Set());
  if (indices) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
      adj[a].add(b); adj[a].add(c); adj[b].add(a); adj[b].add(c); adj[c].add(a); adj[c].add(b);
    }
  }
  let sw = Array.from(skinWeights);
  const sj = Array.from(skinJoints);
  for (let pass = 0; pass < passes; pass++) {
    const next = [...sw];
    for (let vi = 0; vi < n; vi++) {
      const nb = [...adj[vi]];
      if (!nb.length) continue;
      // Average each bone's weight over the neighbourhood, then renormalize.
      const acc = new Map();
      for (const j of [vi, ...nb]) {
        for (let k = 0; k < 4; k++) {
          const w = sw[j * 4 + k];
          if (!w) continue;
          const b = sj[j * 4 + k];
          acc.set(b, (acc.get(b) || 0) + w);
        }
      }
      const entries = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      let sum = 0;
      for (const [, w] of entries) sum += w;
      if (!sum) continue;
      for (let k = 0; k < 4; k++) {
        if (k < entries.length) { sj[vi * 4 + k] = entries[k][0]; next[vi * 4 + k] = entries[k][1] / sum; }
        else { sj[vi * 4 + k] = 0; next[vi * 4 + k] = 0; }
      }
    }
    sw = next;
  }
  return { skinJoints: sj, skinWeights: sw };
}

// Full fix round: measure -> reassign cross-region weights in the worst
// regions -> smooth -> re-measure. `input` is a measureTestRig input
// ({positions, indices, skinJoints, skinWeights, jointNames,
// jointPositions, segments, height, feetMinY, neckVertsNear, headVertsNear,
// mapping}) plus `joints` (the [{name, parent, position}] list).
// Returns {before, after, worstRegions, reassigned, crossBefore, crossAfter,
// improved, skinJoints, skinWeights} where before/after are
// {score, poses, stretchP95, stretchMax}.
export function measureWeightsFix(input, joints) {
  const measure = (sj, sw) => {
    const m = measureTestRig({ ...input, skinJoints: sj, skinWeights: sw });
    const tr = scoreTestRig(m);
    return { score: tr.score, poses: m.poseChecks.passed, stretchP95: m.stretchP95, stretchMax: m.stretchMax };
  };
  const before = measure(input.skinJoints, input.skinWeights);
  const regions = classifyRegions(joints, input.mapping || null);
  const weightFor = (vi) => {
    const out = [];
    for (let k = 0; k < 4; k++) {
      const w = input.skinWeights[vi * 4 + k] || 0;
      if (w <= 0) continue;
      const name = input.jointNames[input.skinJoints[vi * 4 + k]];
      if (name) out.push({ jointKey: name, w });
    }
    return out;
  };
  const worst = worstRegionsFromMeasure({
    positions: input.positions, weightFor,
    jointPositions: input.jointPositions, mapping: input.mapping, joints,
  });
  const crossBefore = countCrossRegion(input.positions, input.skinJoints, input.skinWeights,
    input.jointNames, joints, input.segments);
  const re = reassignRegionWeights(input.positions, input.skinJoints, input.skinWeights,
    input.jointNames, joints, input.segments, regions);
  const sm = smoothSkinWeights(input.positions, input.indices, re.skinJoints, re.skinWeights, input.jointNames, 2);
  const crossAfter = countCrossRegion(input.positions, sm.skinJoints, sm.skinWeights,
    input.jointNames, joints, input.segments);
  const after = measure(sm.skinJoints, sm.skinWeights);
  const improved = (after.poses > before.poses)
    || (after.poses === before.poses && after.score > before.score)
    || (after.poses === before.poses && after.score === before.score
      && (after.stretchP95 ?? 1e9) < (before.stretchP95 ?? 1e9));
  return {
    before, after, worstRegions: worst.regions,
    reassigned: re.reassigned, crossBefore, crossAfter,
    improved, skinJoints: sm.skinJoints, skinWeights: sm.skinWeights,
  };
}
