// meshy-thickness.js — MeshyRig-style local-thickness skinning demo (pure).
// Research idea (MeshyRig, 27/10/2026): skinning should use LOCAL THICKNESS
// + geometric obstacles, not just straight-line distance to a bone. A thick
// belly must not be assigned to a thin nearby leg bone just because the leg
// bone happens to be closer in straight-line distance.
// Demo geometry: a thick belly cylinder (radius 0.15, axis along Z) next to a
// thin leg cylinder (radius 0.03, axis along Y). Belly-surface vertices near
// the leg are closer to the leg axis than to the belly axis in straight-line
// distance, so naive nearest-bone mis-assigns them. Thickness-aware scoring
// divides distance by local thickness, so belly vertices (thick) stay with
// the belly bone and leg vertices (thin) stay with the leg bone.

// Sample points on the two cylinders. Returns { positions, truth: 'belly'|'leg'[] }
export function sampleBellyLegGeometry(nPer = 200, seed = 7) {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const positions = [], truth = [];
  const bellyR = 0.15, legR = 0.03;
  const legX = 0.16; // leg axis x offset (just outside the belly surface)
  for (let i = 0; i < nPer; i++) {
    const a = rnd() * Math.PI * 2, z = (rnd() - 0.5) * 0.8;
    positions.push(bellyR * Math.cos(a), bellyR * Math.sin(a), z);
    truth.push('belly');
  }
  for (let i = 0; i < nPer; i++) {
    const a = rnd() * Math.PI * 2, y = rnd() * 0.6;
    positions.push(legX + legR * Math.cos(a), y, legR * Math.sin(a));
    truth.push('leg');
  }
  return { positions, truth, bellyR, legR, legX };
}

// Distance from a point to the belly axis (Z axis through origin) and to the
// leg axis (vertical line x=legX, z=0).
function distToBellyAxis(p) { return Math.hypot(p[0], p[1]); }
function distToLegAxis(p, legX) { return Math.hypot(p[0] - legX, p[2]); }

export function thicknessSkinDemo(nPer = 200) {
  const { positions, truth, bellyR, legR, legX } = sampleBellyLegGeometry(nPer);
  const n = positions.length / 3; // positions is FLAT [x,y,z,...]
  let naiveCorrect = 0, thickCorrect = 0;
  let naiveBellyWrong = 0, thickBellyWrong = 0;
  for (let i = 0; i < n; i++) {
    const p = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
    const dBelly = distToBellyAxis(p), dLeg = distToLegAxis(p, legX);
    // naive: nearest axis wins
    const naive = dBelly <= dLeg ? 'belly' : 'leg';
    if (naive === truth[i]) naiveCorrect++;
    else if (truth[i] === 'belly') naiveBellyWrong++;
    // thickness-aware: score = distance / local thickness.
    // belly vertices have local thickness ~2*bellyR; leg vertices ~2*legR.
    const sBelly = dBelly / (2 * bellyR), sLeg = dLeg / (2 * legR);
    const thick = sBelly <= sLeg ? 'belly' : 'leg';
    if (thick === truth[i]) thickCorrect++;
    else if (truth[i] === 'belly') thickBellyWrong++;
  }
  const total = n;
  return {
    total,
    naiveCorrect, naivePct: 100 * naiveCorrect / total,
    thickCorrect, thickPct: 100 * thickCorrect / total,
    naiveBellyWrong, thickBellyWrong,
    improvementPct: 100 * (thickCorrect - naiveCorrect) / total,
    bellyR, legR, legX,
  };
}

// Local thickness estimate for an arbitrary sampled point cloud: for each
// vertex, thickness ≈ 2 × distance to the nearest point on the opposite side
// of the same body part (approximated here by the distance to the nearest
// point whose normal direction is opposite — simplified to: the distance to
// the closest point with a dot product of the radial direction < 0).
// Kept simple and measurable: for a vertex, thickness = 2 * min distance to
// any point on the far side of the segment axis it belongs to.
export function estimateLocalThickness(positions, axisPoint, axisDir) {
  // axisDir: unit vector of the body-part axis. Thickness of a vertex =
  // 2 * perpendicular distance to the axis (radius at that vertex).
  const out = [];
  for (const p of positions) {
    const rel = [p[0] - axisPoint[0], p[1] - axisPoint[1], p[2] - axisPoint[2]];
    const along = rel[0] * axisDir[0] + rel[1] * axisDir[1] + rel[2] * axisDir[2];
    const perp = [
      rel[0] - along * axisDir[0],
      rel[1] - along * axisDir[1],
      rel[2] - along * axisDir[2],
    ];
    const r = Math.hypot(perp[0], perp[1], perp[2]);
    out.push(2 * r);
  }
  return out;
}
