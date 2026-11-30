// weight-repair.js — pure skin-weight audit / smoothing / repair.
// No THREE, no DOM — works in Node + browser, like js/clip-tracks.js.
//
// Data model: joints / weights are FLAT arrays, 4 numbers per vertex
// (the glTF / THREE skin format: up to 4 influencing joints per vertex;
// a slot with joint -1 means "unused"). Positions are flat [x, y, z] per
// vertex; jointPositions flat [x, y, z] per joint. adjacency is an array
// of arrays of neighbouring vertex indices. Every function returns NEW
// arrays — inputs are never mutated.
//
// Diagnosis it was built from (boss1_rigged_14clips_11_ttih.glb, measured
// 2026-11-30): 0 unassigned vertices, every vertex weight sums to exactly
// 1 (max deviation 0), 40 vertices with a weight discontinuity > 0.5
// (worst 0.672 at vertex 29147), 7,124 vertices dominated by a single bone
// (> 0.95 — normal for a Mixamo-style rig), Root carries no weight
// (normal: Root is a placement bone, not a deform bone).
//
// Design decisions (stated plainly, they follow from the signatures):
// - findDiscontinuities(weights, adjacency) receives NO joints array, so
//   it compares weights SLOT by slot; its topJoint is the SLOT index (0-3)
//   with the largest difference. That is only valid when every vertex
//   lists its joints in the same slot order — real GLB data does NOT
//   (boss1: slot 0 is Hips on one vert, UpperLeg.L on the next), so the
//   slot version finds 0 discontinuities on the real file while the true
//   per-joint gap is 0.672. Use findJointDiscontinuities (takes joints)
//   for real meshes; the slot version is kept for slot-aligned fixtures.
// - smoothWeights() returns only { weights, smoothedVerts }, so it cannot
//   change the joints array: it only re-weights joints the vertex ALREADY
//   has (averaging each such joint's weight over the vertex + its
//   neighbours; a neighbour without that joint contributes 0). No joint is
//   ever added to a vertex — the union of vertex + neighbour joints only
//   defines which neighbour weights are read, never which joints are
//   written. Slots with joint -1 keep weight 0.
// - smoothedVerts / repaired are arrays of vertex indices (sorted
//   ascending), not counts.

const EPS = 1e-9;

// ---------------------------------------------------------------------------
// Exported API
// ---------------------------------------------------------------------------

// Audit all skin weights. jointCount is the number of joints in the rig;
// a slot with weight > 0 referencing a joint outside [0, jointCount) (or
// a non-integer / -1 joint) counts as invalid. sumBadGt001 counts ASSIGNED
// vertices only (|sum - 1| > 0.01); unassigned vertices (sum ~ 0) are
// counted separately in `unassigned` so the two categories never overlap.
// singleBoneGt095 counts vertices whose largest single weight is > 0.95.
export function auditWeights(joints, weights, jointCount) {
  const verts = Math.floor(joints.length / 4);
  if (jointCount === undefined || jointCount === null) {
    let maxJ = -1;
    for (let i = 0; i < joints.length; i++) {
      if (joints[i] > maxJ) maxJ = joints[i];
    }
    jointCount = maxJ + 1;
  }
  let unassigned = 0;
  let sumBadGt001 = 0;
  let maxSumDev = 0;
  let invalidJointRefs = 0;
  let singleBoneGt095 = 0;
  const used = new Set();
  for (let v = 0; v < verts; v++) {
    let sum = 0;
    let mx = 0;
    for (let s = 0; s < 4; s++) {
      const o = v * 4 + s;
      const j = joints[o];
      const w = weights[o];
      if (w > EPS) {
        if (!Number.isInteger(j) || j < 0 || j >= jointCount) {
          invalidJointRefs++;
        } else {
          used.add(j);
        }
      }
      sum += w;
      if (w > mx) mx = w;
    }
    if (sum <= EPS) {
      unassigned++;
    } else {
      const dev = Math.abs(sum - 1);
      if (dev > 0.01) sumBadGt001++;
      if (dev > maxSumDev) maxSumDev = dev;
    }
    if (mx > 0.95) singleBoneGt095++;
  }
  const unusedJoints = [];
  for (let j = 0; j < jointCount; j++) {
    if (!used.has(j)) unusedJoints.push(j);
  }
  return {
    verts,
    unassigned,
    sumBadGt001,
    maxSumDev,
    invalidJointRefs,
    singleBoneGt095,
    unusedJoints,
  };
}

// Weight discontinuities: for each vertex, the largest |weight difference|
// against any neighbour, compared SLOT by slot (no joints array is passed,
// so slots are the only comparable axis). Returns [{ vert, maxDiff,
// topJoint }] with topJoint = the slot index (0-3) causing maxDiff,
// sorted by maxDiff descending. Only vertices with maxDiff > threshold
// are returned.
export function findDiscontinuities(weights, adjacency, threshold = 0.5) {
  const verts = Math.floor(weights.length / 4);
  const out = [];
  for (let v = 0; v < verts; v++) {
    const nbrs = adjacency[v] || [];
    let maxDiff = 0;
    let topJoint = 0;
    for (const nb of nbrs) {
      if (nb < 0 || nb >= verts || nb === v) continue;
      for (let s = 0; s < 4; s++) {
        const d = Math.abs(weights[v * 4 + s] - weights[nb * 4 + s]);
        if (d > maxDiff) {
          maxDiff = d;
          topJoint = s;
        }
      }
    }
    if (maxDiff > threshold) out.push({ vert: v, maxDiff, topJoint });
  }
  out.sort((a, b) => b.maxDiff - a.maxDiff);
  return out;
}

// Per-JOINT discontinuities: the same measure as findDiscontinuities,
// but weights are compared by JOINT (a vertex's joint -> weight map
// against each neighbour's map), not by slot. On real GLB data the slot
// order differs per vertex, so the slot version is blind there (it
// reports 0 on boss1 while the true per-joint gap is 0.672 at vert
// 29147). Returns [{ vert, maxDiff, topJoint }] with topJoint = the
// JOINT index causing maxDiff, sorted by maxDiff descending. Only
// vertices with maxDiff > threshold are returned.
export function findJointDiscontinuities(joints, weights, adjacency, threshold = 0.5) {
  const verts = Math.floor(weights.length / 4);
  const out = [];
  for (let v = 0; v < verts; v++) {
    const nbrs = adjacency[v] || [];
    // Own joint -> weight map (ignore zero-weight / unused slots).
    const own = new Map();
    for (let s = 0; s < 4; s++) {
      const j = joints[v * 4 + s];
      const w = weights[v * 4 + s];
      if (Number.isInteger(j) && j >= 0 && w > EPS) own.set(j, w);
    }
    let maxDiff = 0;
    let topJoint = -1;
    for (const nb of nbrs) {
      if (nb < 0 || nb >= verts || nb === v) continue;
      const nbJoints = new Set();
      for (let s = 0; s < 4; s++) {
        const j = joints[nb * 4 + s];
        const w = weights[nb * 4 + s];
        if (Number.isInteger(j) && j >= 0 && w > EPS) nbJoints.add(j);
      }
      const allJ = new Set([...own.keys(), ...nbJoints]);
      for (const j of allJ) {
        const wOwn = own.get(j) || 0;
        let wNb = 0;
        for (let s = 0; s < 4; s++) {
          if (joints[nb * 4 + s] === j) { wNb = weights[nb * 4 + s]; break; }
        }
        const d = Math.abs(wOwn - wNb);
        if (d > maxDiff) {
          maxDiff = d;
          topJoint = j;
        }
      }
    }
    if (maxDiff > threshold) out.push({ vert: v, maxDiff, topJoint });
  }
  out.sort((a, b) => b.maxDiff - a.maxDiff);
  return out;
}

// Smooth flagged vertices by averaging each of their joints' weights over
// the vertex + its neighbours (Jacobi: one pass reads the previous pass's
// weights), then re-normalizing the row to sum 1. Only joints the vertex
// already has are re-weighted — no new joint is ever introduced, and slots
// with joint -1 stay 0. With onlyDiscontinuous: true (default) only
// vertices flagged by findJointDiscontinuities(threshold) are smoothed
// (per-joint: the slot version is blind on real GLB data, see above);
// with false, every vertex with at least one neighbour is smoothed. Flags
// are re-computed from the current weights at each pass. Returns
// { weights, smoothedVerts } with smoothedVerts = sorted vertex indices
// smoothed in any pass. Input arrays are never mutated.
export function smoothWeights(joints, weights, adjacency, opts = {}) {
  const passes = opts.passes !== undefined ? opts.passes : 1;
  const threshold = opts.threshold !== undefined ? opts.threshold : 0.5;
  const onlyDiscontinuous = opts.onlyDiscontinuous !== undefined
    ? opts.onlyDiscontinuous
    : true;
  const verts = Math.floor(weights.length / 4);
  let cur = Float32Array.from(weights);
  const smoothed = new Set();
  for (let p = 0; p < passes; p++) {
    let flagged;
    if (onlyDiscontinuous) {
      flagged = new Set(
        findJointDiscontinuities(joints, cur, adjacency, threshold).map((d) => d.vert),
      );
    } else {
      flagged = new Set();
      for (let v = 0; v < verts; v++) {
        if ((adjacency[v] || []).some((nb) => nb >= 0 && nb < verts && nb !== v)) {
          flagged.add(v);
        }
      }
    }
    if (!flagged.size) break;
    const next = Float32Array.from(cur);
    for (const v of flagged) {
      const nbrs = (adjacency[v] || []).filter(
        (nb) => nb >= 0 && nb < verts && nb !== v,
      );
      if (!nbrs.length) continue;
      const denom = 1 + nbrs.length;
      for (let s = 0; s < 4; s++) {
        const j = joints[v * 4 + s];
        if (j < 0 || !Number.isInteger(j)) continue; // unused slot: stays 0
        let sum = cur[v * 4 + s];
        for (const nb of nbrs) {
          for (let t = 0; t < 4; t++) {
            if (joints[nb * 4 + t] === j) {
              sum += cur[nb * 4 + t];
              break;
            }
          }
          // A neighbour without joint j contributes 0 but still counts
          // in the denominator (it pulls the weight down, as it should:
          // the joint does not influence that side of the edge).
        }
        next[v * 4 + s] = sum / denom;
      }
      let tot = 0;
      for (let s = 0; s < 4; s++) tot += next[v * 4 + s];
      if (tot > EPS) {
        for (let s = 0; s < 4; s++) next[v * 4 + s] /= tot;
      } else {
        for (let s = 0; s < 4; s++) next[v * 4 + s] = cur[v * 4 + s];
      }
      smoothed.add(v);
    }
    cur = next;
  }
  return { weights: cur, smoothedVerts: [...smoothed].sort((a, b) => a - b) };
}

// New Float32Array with every vertex row normalized to sum 1. Zero-sum
// rows are left untouched. Input is never mutated.
export function normalizeWeights(weights) {
  const out = Float32Array.from(weights);
  const verts = Math.floor(out.length / 4);
  for (let v = 0; v < verts; v++) {
    let sum = 0;
    for (let s = 0; s < 4; s++) sum += out[v * 4 + s];
    if (sum > EPS) {
      for (let s = 0; s < 4; s++) out[v * 4 + s] /= sum;
    }
  }
  return out;
}

// Give every unassigned vertex (weight sum ~ 0) the majority joint of its
// neighbours (most frequent joint with weight > 0; ties broken by total
// weight, then lowest joint index), with weight 1. Fallback when no
// neighbour carries a weight: the nearest joint by Euclidean distance
// from the vertex position to the joint positions. Repaired vertices get
// slot 0 = assigned joint at weight 1, slots 1-3 = joint -1 at weight 0.
// Returns { joints, weights, repaired } with repaired = sorted vertex
// indices. joints is returned as a new Int32Array, weights as a new
// Float32Array. Vertices that cannot be assigned (no neighbours, no
// positions) are left untouched and not listed in `repaired`.
export function repairUnassigned(joints, weights, adjacency, positions, jointPositions) {
  const verts = Math.floor(weights.length / 4);
  const jointCount = jointPositions ? Math.floor(jointPositions.length / 3) : 0;
  const newJoints = Int32Array.from(joints);
  const newWeights = Float32Array.from(weights);
  const repaired = [];
  for (let v = 0; v < verts; v++) {
    let sum = 0;
    for (let s = 0; s < 4; s++) sum += weights[v * 4 + s];
    if (sum > EPS) continue;
    // Majority joint among neighbours.
    const votes = new Map(); // joint -> { count, weight }
    for (const nb of adjacency[v] || []) {
      if (nb < 0 || nb >= verts || nb === v) continue;
      for (let s = 0; s < 4; s++) {
        const j = joints[nb * 4 + s];
        const w = weights[nb * 4 + s];
        if (w > EPS && j >= 0 && Number.isInteger(j)) {
          const entry = votes.get(j) || { count: 0, weight: 0 };
          entry.count++;
          entry.weight += w;
          votes.set(j, entry);
        }
      }
    }
    let best = -1;
    let bestCount = 0;
    let bestWeight = 0;
    for (const [j, entry] of votes) {
      if (
        entry.count > bestCount
        || (entry.count === bestCount && entry.weight > bestWeight)
        || (entry.count === bestCount && entry.weight === bestWeight && (best < 0 || j < best))
      ) {
        best = j;
        bestCount = entry.count;
        bestWeight = entry.weight;
      }
    }
    // Fallback: nearest joint by position.
    if (best < 0 && positions && jointPositions && jointCount > 0) {
      const px = positions[v * 3];
      const py = positions[v * 3 + 1];
      const pz = positions[v * 3 + 2];
      let bestDist = Infinity;
      for (let j = 0; j < jointCount; j++) {
        const dx = px - jointPositions[j * 3];
        const dy = py - jointPositions[j * 3 + 1];
        const dz = pz - jointPositions[j * 3 + 2];
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          best = j;
        }
      }
    }
    if (best < 0) continue;
    newJoints[v * 4] = best;
    newWeights[v * 4] = 1;
    for (let s = 1; s < 4; s++) {
      newJoints[v * 4 + s] = -1;
      newWeights[v * 4 + s] = 0;
    }
    repaired.push(v);
  }
  return { joints: newJoints, weights: newWeights, repaired };
}
