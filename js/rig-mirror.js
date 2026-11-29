// rig-mirror.js — mirror joints + skin weights across the mid plane.
// Pure, no DOM, no THREE. Humanoid rigs are (nearly) left/right
// symmetric; when one side was placed by hand or fitted badly, mirroring
// the good side over fixes the asymmetry. The mid plane is x = x0, found
// from the joint bbox; mirroring is refused (with a reason) when no
// reliable mid plane can be determined.

// Swap the side marker in a bone name: _L <-> _R, Left <-> Right,
// .L <-> .R (Rigify style). Center bones (no side marker) are unchanged.
export function swapSide(name) {
  if (/_L$/.test(name)) return name.replace(/_L$/, '_R');
  if (/_R$/.test(name)) return name.replace(/_R$/, '_L');
  if (/\.L$/.test(name)) return name.replace(/\.L$/, '.R');
  if (/\.R$/.test(name)) return name.replace(/\.R$/, '.L');
  if (name.startsWith('Left')) return 'Right' + name.slice(4);
  if (name.startsWith('Right')) return 'Left' + name.slice(5);
  return name;
}

export function isLeft(name) {
  return /_L$/.test(name) || /\.L$/.test(name) || name.startsWith('Left');
}
export function isRight(name) {
  return /_R$/.test(name) || /\.R$/.test(name) || name.startsWith('Right');
}

// Find the mid plane from the joint positions: x0 = bbox center on x.
// confidence is high when the bbox is symmetric about x = 0 (the usual
// case: the character faces +z with x = 0 down the middle). When the
// whole character is offset in x, x0 is still usable but confidence is
// lower; when there are no sided joints at all, there is nothing to
// mirror and the plane is refused.
export function findMidPlane(joints) {
  if (!joints.length) return { ok: false, reason: 'no joints' };
  const xs = joints.map((j) => j.position[0]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const width = maxX - minX;
  const x0 = (minX + maxX) / 2;
  const sided = joints.filter((j) => isLeft(j.name) || isRight(j.name)).length;
  if (sided === 0) return { ok: false, reason: 'no left/right joints found — nothing to mirror' };
  if (width < 1e-6) return { ok: false, reason: 'zero width on x — mid plane undefined' };
  const centeredness = 1 - Math.min(1, Math.abs(x0) / (width / 2));
  return { ok: true, x0, width, confidence: centeredness };
}

function mirrorPoint(p, x0) { return [2 * x0 - p[0], p[1], p[2]]; }
function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }

// Mirror joints L -> R (right side becomes the exact mirror of the left).
// Center joints are snapped onto the plane. Returns {joints, pairs,
// maxDeltaBefore, maxDeltaAfter, fixed} — maxDelta is the worst
// |R - mirror(L)| in metres, before and after.
export function mirrorJoints(joints, x0) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const outByName = new Map(out.map((j) => [j.name, j]));
  let maxBefore = 0, maxAfter = 0;
  const pairs = [];
  for (const j of joints) {
    if (!isLeft(j.name)) continue;
    const rName = swapSide(j.name);
    const r = byName.get(rName);
    if (!r) continue;
    const mirrored = mirrorPoint(j.position, x0);
    maxBefore = Math.max(maxBefore, dist(r.position, mirrored));
    outByName.get(rName).position = [...mirrored];
    pairs.push({ left: j.name, right: rName, deltaBefore: dist(r.position, mirrored) });
  }
  // Center joints: snap x onto the plane.
  for (const j of out) {
    if (isLeft(j.name) || isRight(j.name)) continue;
    const before = Math.abs(j.position[0] - x0);
    if (before > 0) maxBefore = Math.max(maxBefore, before);
    j.position[0] = x0;
  }
  for (const p of pairs) {
    const r = outByName.get(p.right);
    const l = outByName.get(p.left);
    maxAfter = Math.max(maxAfter, dist(r.position, mirrorPoint(l.position, x0)));
  }
  return { joints: out, pairs, maxDeltaBefore: maxBefore, maxDeltaAfter: maxAfter, fixed: pairs.length };
}

// Mean absolute weight asymmetry over mirrored vertex pairs.
// weights: per-vertex [{bone, w}...]; positions: [[x,y,z]...];
// boneNames: string[] in skin-joint order; x0: mid plane.
// For each sampled vertex, its mirror partner is the nearest vertex to
// the mirrored position; asymmetry = mean over pairs of
// |w_L(bone) - w_R(mirrored bone)|, sampled to `cap` verts (brute-force
// nearest search is O(n^2) — capped for speed, and the cap is reported).
export function measureWeightAsymmetry(weights, positions, boneNames, x0, cap = 2000) {
  const n = positions.length;
  if (!n || !weights.length) return { asymmetry: null, pairs: 0, sampled: 0, reason: 'no weights/positions' };
  const step = Math.max(1, Math.floor(n / cap));
  let sum = 0, pairs = 0, sampled = 0;
  for (let v = 0; v < n; v += step) {
    sampled++;
    const p = positions[v];
    const mp = mirrorPoint(p, x0);
    // Nearest vertex to the mirrored point (skip the vertex itself).
    let best = -1, bestD = Infinity;
    for (let u = 0; u < n; u++) {
      if (u === v) continue;
      const d = dist(positions[u], mp);
      if (d < bestD) { bestD = d; best = u; }
    }
    if (best < 0 || bestD > 0.05) continue; // no close mirror partner
    const wL = weights[v] || [], wR = weights[best] || [];
    const mapR = new Map(wR.map((e) => [boneNames[e.bone], e.w]));
    for (const e of wL) {
      const bName = boneNames[e.bone];
      if (!bName) continue;
      const mirrorName = swapSide(bName);
      if (mirrorName === bName) continue; // center bone: no mirror pair
      const wMirror = mapR.get(mirrorName);
      if (wMirror === undefined) { sum += e.w; pairs++; continue; }
      sum += Math.abs(e.w - wMirror);
      pairs++;
    }
  }
  return { asymmetry: pairs ? sum / pairs : null, pairs, sampled, cap: step > 1 ? 'sampled 1/' + step : 'all' };
}

// Mirror weights L -> R: for each sampled vertex pair (v, mirror partner
// u), set u's weights to the mirror of v's weights (bone names swapped
// L<->R). Returns {weights, asymmetryBefore, asymmetryAfter, mirrored}.
// Unsampled vertices are left untouched (reported in `note`).
export function mirrorWeights(weights, positions, boneNames, x0, cap = 2000) {
  const before = measureWeightAsymmetry(weights, positions, boneNames, x0, cap);
  const n = positions.length;
  const step = Math.max(1, Math.floor(n / cap));
  const out = weights.map((ws) => ws.map((e) => ({ ...e })));
  let mirrored = 0;
  // LEFT -> RIGHT only: the left side is the source, the right side is
  // overwritten. (Copying both ways would just swap the asymmetry.)
  for (let v = 0; v < n; v += step) {
    const p = positions[v];
    if (p[0] <= x0) continue; // right side / center: not a source
    const mp = mirrorPoint(p, x0);
    let best = -1, bestD = Infinity;
    for (let u = 0; u < n; u++) {
      if (u === v) continue;
      const d = dist(positions[u], mp);
      if (d < bestD) { bestD = d; best = u; }
    }
    if (best < 0 || bestD > 0.05) continue;
    const mirroredWeights = [];
    for (const e of weights[v] || []) {
      const bName = boneNames[e.bone];
      if (!bName) continue;
      const mName = swapSide(bName);
      const mIdx = boneNames.indexOf(mName);
      mirroredWeights.push({ bone: mIdx >= 0 ? mIdx : e.bone, w: e.w });
    }
    out[best] = mirroredWeights;
    mirrored++;
  }
  const after = measureWeightAsymmetry(out, positions, boneNames, x0, cap);
  return {
    weights: out,
    asymmetryBefore: before.asymmetry,
    asymmetryAfter: after.asymmetry,
    mirrored,
    note: step > 1 ? 'sampled 1/' + step + ' verts (cap ' + cap + ') — unsampled verts unchanged' : 'all verts mirrored',
  };
}
