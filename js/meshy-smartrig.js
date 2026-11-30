// meshy-smartrig.js — Smart Rig (Beta) for creatures that are neither
// biped humanoid nor quadruped: multi-limb / odd-shaped fantasy creatures.
// Pure, no DOM/THREE. Meshy marks Smart Rig as Beta: lower stability,
// needs careful checking after rigging. This module is honest about that:
// it builds a best-effort skeleton from measured limb clusters (ground
// clusters + upper-body protrusions) and labels every result Beta with
// explicit warnings. It never pretends to be a production rig.
//
// Coordinate frame: +y up, +z forward (head end), same as the rest of the
// clone. The body axis is the longest horizontal axis.

function bboxOf(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) {
    for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

// Grid-cluster positions on the XZ plane (cell size in metres). Returns
// clusters sorted by vertex count desc: [{cx, cz, count, minY, maxY, cells}].
// 8-neighbour connectivity so diagonal cells join (a leg is rarely axis-aligned).
export function clusterXZ(positions, cell) {
  const grid = new Map();
  const key = (ix, iz) => ix + ',' + iz;
  for (const p of positions) {
    const ix = Math.floor(p[0] / cell), iz = Math.floor(p[2] / cell);
    const k = key(ix, iz);
    if (!grid.has(k)) grid.set(k, { ix, iz, pts: [] });
    grid.get(k).pts.push(p);
  }
  const seen = new Set();
  const clusters = [];
  for (const [k, cellObj] of grid) {
    if (seen.has(k)) continue;
    const stack = [k];
    seen.add(k);
    const cells = [];
    while (stack.length) {
      const cur = stack.pop();
      cells.push(cur);
      const [ix, iz] = cur.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        if (!dx && !dz) continue;
        const nk = key(ix + dx, iz + dz);
        if (grid.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); }
      }
    }
    let sx = 0, sz = 0, n = 0, minY = Infinity, maxY = -Infinity;
    for (const ck of cells) {
      for (const p of grid.get(ck).pts) {
        sx += p[0]; sz += p[2]; n++;
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    }
    clusters.push({ cx: sx / n, cz: sz / n, count: n, minY, maxY, cells: cells.length });
  }
  clusters.sort((a, b) => b.count - a.count);
  return clusters;
}

// Count limbs from verts very close to the ground (y < minY + 8% H —
// paws/feet only, so a robe hem or a belly does not merge the legs into
// one cluster). A limb is a cluster with >= minVerts vertices (noise
// filter). Returns {clusters, limbCount, groundClusters}.
export function countLimbs(positions, bbox, height, opts = {}) {
  const H = height || (bbox.max[1] - bbox.min[1]) || 1;
  const cell = opts.cell != null ? opts.cell : Math.max(0.02, 0.05 * H);
  const minVerts = opts.minVerts != null ? opts.minVerts : 3;
  const yGround = bbox.min[1] + 0.08 * H;
  const ground = positions.filter((p) => p[1] <= yGround);
  const clusters = clusterXZ(ground, cell).filter((c) => c.count >= minVerts);
  return { clusters, limbCount: clusters.length, groundClusters: clusters, groundVerts: ground.length };
}

// Upper-body protrusions (wings / extra arms): verts in the upper half
// (y > 0.6H) whose |x| is far from the body centre line (> 35% of the
// body half-width). Clustered the same way. Returns clusters.
export function countUpperProtrusions(positions, bbox, height, opts = {}) {
  const H = height || (bbox.max[1] - bbox.min[1]) || 1;
  const cell = opts.cell != null ? opts.cell : Math.max(0.02, 0.05 * H);
  const minVerts = opts.minVerts != null ? opts.minVerts : 3;
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const yUpper = bbox.min[1] + 0.6 * H;
  // A real wing/arm sticks OUTSIDE the body silhouette: |x - cx| must
  // exceed 55% of the body width (half-width is 50% by definition, so
  // body-surface verts never pass this). The cluster is still found from
  // its tip cells even though its base is inside the body.
  const width = bbox.max[0] - bbox.min[0] || 0.1;
  const upper2 = positions.filter((p) => p[1] >= yUpper && Math.abs(p[0] - cx) > 0.55 * width);
  const clusters = clusterXZ(upper2, cell).filter((c) => c.count >= minVerts);
  return { clusters, count: clusters.length };
}

// Classify the creature from measured facts.
// {type: 'humanoid'|'quadruped'|'multi-limb'|'unknown', limbs, reason}
export function classifyCreature(positions, bbox, height, opts = {}) {
  const H = height || (bbox.max[1] - bbox.min[1]) || 1;
  const sx = bbox.max[0] - bbox.min[0];
  const sy = bbox.max[1] - bbox.min[1];
  const sz = bbox.max[2] - bbox.min[2];
  const longest = Math.max(sx, sz);
  const limbs = countLimbs(positions, bbox, H, opts);
  const upper = countUpperProtrusions(positions, bbox, H, opts);
  const totalLimbs = limbs.limbCount + upper.count;
  // Order matters: an upright body is humanoid no matter how the robe
  // merges the feet; exactly 4 paws is a quadruped even if the legs
  // merge into one cluster at a coarser cell size; more than 4 ground
  // limbs (or any upper protrusion) is multi-limb; a long body whose
  // paws merged is still a quadruped (soidown: ratio 1.23, 1 cluster).
  if (sy >= longest) {
    return { type: 'humanoid', limbs: totalLimbs, groundLimbs: limbs.limbCount, upperLimbs: upper.count, reason: `Đứng thẳng (cao ${sy.toFixed(2)}m >= dài ${longest.toFixed(2)}m) — dạng người.` };
  }
  if (limbs.limbCount === 4 && upper.count === 0) {
    return { type: 'quadruped', limbs: totalLimbs, groundLimbs: limbs.limbCount, upperLimbs: upper.count, reason: `Đúng 4 chi dưới đất — dạng 4 chân.` };
  }
  if (limbs.limbCount > 4 || upper.count > 0) {
    return { type: 'multi-limb', limbs: totalLimbs, groundLimbs: limbs.limbCount, upperLimbs: upper.count, reason: `${totalLimbs} chi (${limbs.limbCount} dưới đất + ${upper.count} phần trên) — sinh vật nhiều chi, Smart Rig (Beta) là chế độ duy nhất phù hợp.` };
  }
  if (longest / Math.max(sy, 1e-6) > 1.2) {
    return { type: 'quadruped', limbs: totalLimbs, groundLimbs: limbs.limbCount, upperLimbs: upper.count, reason: `Thân dài gấp ${(longest / sy).toFixed(2)}x chiều cao — dạng 4 chân (bàn chân dính nhau thành ${limbs.limbCount} cụm).` };
  }
  if (totalLimbs >= 3) {
    return { type: 'multi-limb', limbs: totalLimbs, groundLimbs: limbs.limbCount, upperLimbs: upper.count, reason: `${totalLimbs} chi — sinh vật nhiều chi, Smart Rig (Beta) là chế độ duy nhất phù hợp.` };
  }
  return { type: 'unknown', limbs: totalLimbs, groundLimbs: limbs.limbCount, upperLimbs: upper.count, reason: `Không phân loại được chắc chắn (${totalLimbs} chi, tỉ lệ dài/cao ${(longest / Math.max(sy, 1e-6)).toFixed(2)}) — thử Smart Rig (Beta) rồi kiểm tra kỹ.` };
}

// Generate a best-effort Smart Rig skeleton.
// - Spine runs along the longest horizontal axis (z if sz >= sx, else x),
//   pelvis at -0.35L .. chest at +0.35L, y = 0.58H (top of the back).
// - Head at the +axis end, raised; tail at the -axis end if a rear
//   above-ground protrusion exists (verts beyond -0.4L, y > 0.3H).
// - Each ground cluster gets a 3-joint limb chain (Base/Mid/Tip) from the
//   body surface down to the cluster's ground centroid; each upper
//   protrusion gets a 2-joint chain (Base/Tip).
// Returns {profile:'smart-rig-beta', label, jointCount, joints, warnings,
// stability:'beta', limbClusters, classification}.
export function generateSmartRig(positions, bbox, height, opts = {}) {
  const H = height || (bbox.max[1] - bbox.min[1]) || 1;
  const sx = bbox.max[0] - bbox.min[0];
  const sz = bbox.max[2] - bbox.min[2];
  const alongZ = sz >= sx;
  const L = Math.max(sx, sz) || 1;
  const W = Math.min(sx, sz) || 0.3;
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const minY = bbox.min[1];
  const backY = minY + 0.58 * H;
  // Axis helpers: u = along-body coordinate (z or x), v = across.
  const uOf = (p) => (alongZ ? p[2] - cz : p[0] - cx);
  const toPos = (u, y, v) => (alongZ ? [cx + v, y, cz + u] : [cx + u, y, cz + v]);
  const joints = [];
  const add = (name, parent, pos) => joints.push({ name, parent, position: [...pos] });
  add('Root', null, toPos(0, minY + 0.55 * H, 0));
  add('Pelvis', 'Root', toPos(-0.35 * L, backY, 0));
  add('Spine01', 'Pelvis', toPos(-0.12 * L, minY + 0.60 * H, 0));
  add('Spine02', 'Spine01', toPos(0.12 * L, minY + 0.60 * H, 0));
  add('Chest', 'Spine02', toPos(0.35 * L, backY, 0));
  add('Neck', 'Chest', toPos(0.46 * L, minY + 0.64 * H, 0));
  add('Head', 'Neck', toPos(0.56 * L, minY + 0.68 * H, 0));
  // Tail: rear above-ground protrusion (verts beyond -0.4L, y > 0.3H).
  const tailVerts = positions.filter((p) => uOf(p) < -0.40 * L && p[1] > minY + 0.30 * H);
  let hasTail = false;
  if (tailVerts.length >= 3) {
    hasTail = true;
    const uMin = Math.min(...tailVerts.map(uOf));
    add('Tail01', 'Pelvis', toPos(-0.46 * L, backY, 0));
    add('Tail02', 'Tail01', toPos(-0.56 * L, minY + 0.62 * H, 0));
    add('Tail03', 'Tail02', toPos(Math.max(uMin, -0.75 * L), minY + 0.64 * H, 0));
  }
  const limbs = countLimbs(positions, bbox, H, opts);
  const upper = countUpperProtrusions(positions, bbox, H, opts);
  const warnings = [];
  warnings.push('Smart Rig là BETA (Meshy): độ ổn định thấp hơn Humanoid/Quadruped — kiểm tra kỹ từng khớp sau khi rig, đừng dùng thẳng cho production.');
  if (limbs.limbCount === 0) warnings.push('Không tìm thấy cụm chi nào dưới đất — skeleton chỉ có thân + đầu; sinh vật có thể không có chân rõ ràng hoặc mesh quá thưa.');
  if (limbs.limbCount > 6) warnings.push(`${limbs.limbCount} cụm chi dưới đất — Smart Rig đặt khớp theo cụm đo được, khớp thừa/thiếu có thể xảy ra; kiểm tra và xoá khớp thừa bằng tay.`);
  if (!hasTail) warnings.push('Không phát hiện đuôi rõ — nếu sinh vật có đuôi, thêm khớp đuôi thủ công.');
  // Ground limbs: 3 joints each. Side sign from the across-axis coordinate.
  limbs.clusters.forEach((c, i) => {
    const v = alongZ ? c.cx - cx : c.cz - cz;
    const u = alongZ ? c.cz - cz : c.cx - cx;
    const side = v >= 0 ? 'L' : 'R';
    const tag = `Limb${i + 1}_${side}`;
    const baseY = backY;
    const midY = minY + 0.36 * H;
    const tipY = minY + 0.02 * H;
    // Parent: front limbs (u > 0) hang from Chest, rear from Pelvis.
    const parent = u >= 0 ? 'Chest' : 'Pelvis';
    add(`${tag}_Base`, parent, toPos(u, baseY, v * 0.8));
    add(`${tag}_Mid`, `${tag}_Base`, toPos(u, midY, v));
    add(`${tag}_Tip`, `${tag}_Mid`, toPos(u + 0.02 * L, tipY, v));
  });
  // Upper protrusions (wings / extra arms): 2 joints each.
  upper.clusters.forEach((c, i) => {
    const v = alongZ ? c.cx - cx : c.cz - cz;
    const u = alongZ ? c.cz - cz : c.cx - cx;
    const side = v >= 0 ? 'L' : 'R';
    const tag = `Wing${i + 1}_${side}`;
    add(`${tag}_Base`, 'Chest', toPos(u, minY + 0.62 * H, v * 0.7));
    add(`${tag}_Tip`, `${tag}_Base`, toPos(u, Math.max(c.maxY, minY + 0.7 * H), v * 1.2));
  });
  const classification = classifyCreature(positions, bbox, H, opts);
  return {
    profile: 'smart-rig-beta',
    label: 'Smart Rig (Beta)',
    jointCount: joints.length,
    height: H, length: L, width: W,
    joints, warnings, stability: 'beta',
    limbClusters: { ground: limbs.clusters.length, upper: upper.clusters.length },
    classification,
  };
}

export { bboxOf };
