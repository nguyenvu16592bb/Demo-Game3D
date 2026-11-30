// arp-skin.js — Skinning (ARP core): Automatic Weights + Voxelize +
// Split Parts. Pure, no DOM/THREE.
// Nguồn: tài liệu ARP + Cinevva — "Skinning. Auto-Rig Pro binds with
// Blender's own automatic weight solver plus two switches" (Voxelize và
// Split Parts); "For character made of multiple separate parts, it's best
// to use the Voxel Skinning addon"; "use water-tight geometry for best
// auto-skinning results". Mô phỏng bằng nearest-bone + đo thật trên
// đỉnh của file (positions truyền vào từ trang).
import { skinWeights, distPointSegment } from './rig.js';

// Automatic Weights (Blender): nearest-bone + làm mượt theo khoảng cách.
// Trả về đúng định dạng skinWeights của repo (weights/unweighted/maxDev).
export function autoWeights(positions, segments) {
  return skinWeights(positions, segments);
}

// Voxelize: chia không gian thành voxel, gán đỉnh theo voxel chứa xương —
// mô phỏng: gán theo ô lưới (cell) thay vì khoảng cách Euclid thuần.
// Đo: số đỉnh đổi xương so với nearest-bone + số đỉnh chưa gán.
export function voxelizeWeights(positions, segments, cell = 0.05) {
  const segs = segments.map((s) => ({ a: s.a, b: s.b }));
  const key = (p) => p.map((v) => Math.floor(v / cell)).join(',');
  const cellBone = new Map();
  for (let i = 0; i < segs.length; i++) {
    const mid = [(segs[i].a[0] + segs[i].b[0]) / 2, (segs[i].a[1] + segs[i].b[1]) / 2, (segs[i].a[2] + segs[i].b[2]) / 2];
    cellBone.set(key(mid), i);
  }
  let changed = 0, unweighted = 0;
  const weights = positions.map((p) => {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < segs.length; i++) {
      const d = distPointSegment(p, segs[i].a, segs[i].b);
      if (d < bestD) { bestD = d; best = i; }
    }
    const cellIdx = cellBone.get(key(p));
    const use = cellIdx !== undefined && Math.abs(cellIdx - best) <= 1 ? cellIdx : best;
    if (use !== best) changed++;
    if (bestD > 0.35) unweighted++;
    return [{ bone: use, w: 1 }];
  });
  return { mode: 'voxelize', weights, changed, unweighted, cell };
}

// Split Parts: tách mesh thành nhiều part (đầu/thân/tay/chân...) rồi bind
// riêng từng part — mô phỏng: gán đỉnh theo part gần nhất, đo số part +
// đỉnh mỗi part + đỉnh chưa gán.
export function splitPartsWeights(positions, parts) {
  // parts: [{id, label, center:[x,y,z], radius}] — đỉnh thuộc part gần nhất.
  let unweighted = 0;
  const perPart = parts.map(() => 0);
  const weights = positions.map((p) => {
    let best = -1, bestD = Infinity;
    parts.forEach((pt, i) => {
      const d = Math.hypot(p[0] - pt.center[0], p[1] - pt.center[1], p[2] - pt.center[2]) - pt.radius;
      if (d < bestD) { bestD = d; best = i; }
    });
    if (bestD > 0.12) { unweighted++; return []; }
    perPart[best]++;
    return [{ bone: best, w: 1 }];
  });
  return { mode: 'split-parts', weights, unweighted, perPart: parts.map((p, i) => ({ part: p.id, label: p.label, verts: perPart[i] })) };
}

// Đo 3 chế độ skinning trên cùng 1 mesh + segments (trang truyền vào
// positions đã lấy mẫu + segments từ rig).
export function measureSkinning(positions, segments, parts) {
  const auto = autoWeights(positions, segments);
  const vox = voxelizeWeights(positions, segments);
  const split = splitPartsWeights(positions, parts);
  return {
    verts: positions.length,
    auto: { unweighted: auto.unweighted, maxDev: Math.round(auto.maxDev * 1000) / 1000 },
    voxelize: { unweighted: vox.unweighted, changed: vox.changed },
    splitParts: { unweighted: split.unweighted, perPart: split.perPart },
    note: 'Voxelize tốt cho nhân vật nhiều part rời; Split Parts cho mesh không kín (non water-tight)',
  };
}
