// weight-paint.js — Blender-style Weight Paint math (pure, no THREE/DOM).
// Paint a bone's influence onto mesh vertices around a 3D centre point:
//   add    -> raise the bone's weight toward 1 (shown red)
//   subtract -> lower it toward 0 (shown blue)
// Other bones are rescaled proportionally so every vertex still sums to 1.
// The browser glue (js/auto-rig.js) raycasts the pointer onto the mesh and
// calls paintWeights per pointer move; the colour attribute comes from
// weightsToColors (Blender gradient: blue 0 -> green -> yellow -> red 1).

// Smooth falloff: 1 at the centre, 0 at the brush edge.
function falloff(dist, radius) {
  if (dist >= radius) return 0;
  const u = 1 - dist / radius;
  return u * u * (3 - 2 * u); // smoothstep
}

// positions: flat [x,y,z,...]; skinIndex/skinWeight: flat arrays, 4/vertex.
// center: [x,y,z] hit point (mesh-local frame, same as positions).
// mode: 'add' | 'subtract'. strength: 0..1 per stroke dab.
// Returns {changed, affected, maxDelta} — skinIndex/skinWeight are MUTATED
// in place (the browser writes them straight back to the attributes).
export function paintWeights(positions, skinIndex, skinWeight, boneIndex, center, radius, strength, mode = 'add') {
  const n = Math.floor(positions.length / 3);
  let changed = 0, affected = 0, maxDelta = 0;
  const dir = mode === 'subtract' ? -1 : 1;
  for (let vi = 0; vi < n; vi++) {
    const dx = positions[vi * 3] - center[0];
    const dy = positions[vi * 3 + 1] - center[1];
    const dz = positions[vi * 3 + 2] - center[2];
    const d = Math.hypot(dx, dy, dz);
    if (d >= radius) continue;
    const f = falloff(d, radius);
    if (f <= 0) continue;
    const delta = dir * strength * f;
    // Current weight of the painted bone (0 if not in the 4 slots).
    let slot = -1, cur = 0;
    for (let k = 0; k < 4; k++) {
      if (skinIndex[vi * 4 + k] === boneIndex && skinWeight[vi * 4 + k] > 0) { slot = k; cur = skinWeight[vi * 4 + k]; break; }
    }
    const target = Math.max(0, Math.min(1, cur + delta));
    const actual = target - cur;
    if (Math.abs(actual) < 1e-6) continue;
    // Rescale the OTHER weights so the vertex still sums to 1.
    const others = 1 - cur;
    const newOthers = 1 - target;
    const scale = others > 1e-9 ? newOthers / others : 0;
    for (let k = 0; k < 4; k++) {
      if (k === slot) continue;
      skinWeight[vi * 4 + k] *= scale;
    }
    if (slot >= 0) {
      skinWeight[vi * 4 + slot] = target;
      if (target <= 1e-6) skinWeight[vi * 4 + slot] = 0;
    } else if (target > 1e-6) {
      // Bone not in the slots yet: take the smallest-weight slot.
      let minK = 0;
      for (let k = 1; k < 4; k++) if (skinWeight[vi * 4 + k] < skinWeight[vi * 4 + minK]) minK = k;
      if (skinWeight[vi * 4 + minK] < target) {
        // Steal the smallest slot, rescale the rest again to keep sum 1.
        const stolen = skinWeight[vi * 4 + minK];
        skinIndex[vi * 4 + minK] = boneIndex;
        skinWeight[vi * 4 + minK] = target;
        const rest = 1 - target;
        const restSum = 1 - cur - stolen;
        const s2 = restSum > 1e-9 ? rest / restSum : 0;
        for (let k = 0; k < 4; k++) {
          if (k === minK) continue;
          if (skinIndex[vi * 4 + k] === boneIndex) { skinWeight[vi * 4 + k] = 0; continue; }
          skinWeight[vi * 4 + k] *= s2;
        }
      }
    }
    // Final renormalise (float safety).
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += skinWeight[vi * 4 + k];
    if (sum > 1e-9) for (let k = 0; k < 4; k++) skinWeight[vi * 4 + k] /= sum;
    changed++;
    affected++;
    if (Math.abs(actual) > maxDelta) maxDelta = Math.abs(actual);
  }
  return { changed, affected, maxDelta };
}

// Blender weight gradient: 0 -> blue, 0.5 -> green, 0.75 -> yellow, 1 -> red.
export function weightColor(w) {
  const x = Math.max(0, Math.min(1, w));
  if (x < 0.5) return [0, x * 2, 1 - x * 2]; // blue -> green
  if (x < 0.75) return [(x - 0.5) * 4, 1, 0]; // green -> yellow
  return [1, 1 - (x - 0.75) * 4, 0]; // yellow -> red
}

// Per-vertex RGB for the selected bone's weight (flat Float32Array).
export function weightsToColors(skinIndex, skinWeight, boneIndex) {
  const n = Math.floor(skinIndex.length / 4);
  const colors = new Array(n * 3);
  for (let vi = 0; vi < n; vi++) {
    let w = 0;
    for (let k = 0; k < 4; k++) {
      if (skinIndex[vi * 4 + k] === boneIndex) { w = Math.max(w, skinWeight[vi * 4 + k]); }
    }
    const [r, g, b] = weightColor(w);
    colors[vi * 3] = r; colors[vi * 3 + 1] = g; colors[vi * 3 + 2] = b;
  }
  return colors;
}
