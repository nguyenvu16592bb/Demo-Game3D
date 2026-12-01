// ik-skin.js — làm mượt da: Laplacian smoothing trọng số skin + sửa đỉnh
// unweighted, đo biến dạng bằng IMPORT từ js/rigbiendang.js.
// Pure (không THREE, không DOM) — chạy được trong Node + trình duyệt.
//
// PHẠM VI — khác với các module đã có (đọc trước, KHÔNG trùng):
//   - js/weight-repair.js smoothWeights(): chỉ làm mượt các đỉnh ĐÃ BỊ
//     GẮN CỜ discontinuity (onlyDiscontinuous), thay trọng số bằng trung
//     bình kề ĐẦY ĐỦ (không hệ số blend), KHÔNG thêm khớp mới vào đỉnh.
//   - js/weight-repair.js repairUnassigned(): đỉnh unweighted nhận khớp
//     ĐA SỐ của đỉnh kề với trọng số 1 (hoặc khớp gần nhất theo vị trí).
//   - js/basicrig-weights.js smoothWeightsOnce(): làm việc trên dạng
//     [[{bone, w}]] (list), thay trọng số bằng trung bình kề đầy đủ.
//   - Module này làm việc trên dạng GLB PHẲNG (joints Int32Array +
//     weights Float32Array, 4 slot/đỉnh) và làm KHÁC:
//       * laplacianSmoothSkin(): Laplacian TOÀN MESH với hệ số blend
//         lambda (w' = (1-lambda)*w + lambda*trung bình kề), hợp NHẤT
//         (union) khớp của đỉnh + kề rồi CẮT về tối đa 4 influence
//         mạnh nhất + chuẩn hoá tổng = 1. Đây là bước "mô phỏng" dual
//         quaternion (xem ghi chú DQ ở cuối file) — KHÔNG phải DQ thật.
//       * repairUnweighted(): đỉnh unweighted nhận TRỌNG SỐ TRỘN từ
//         đỉnh kề (trung bình bản đồ khớp->trọng số của kề, top-4,
//         chuẩn hoá), không phải 1 khớp duy nhất weight 1.
//       * measureDeformationFromPoses(): đo biến dạng bằng IMPORT
//         detectDeformation từ js/rigbiendang.js (KHÔNG copy code) —
//         truyền current/rest khớp, đọc maxDeg, so với DEFORM_DEG=15.
//   - js/weight-repair.js auditWeights/findJointDiscontinuities KHÔNG
//     được copy vào đây; phép đo độ lệch weight giữa đỉnh kề ở đây
//     (measureWeightRoughness) tính theo BẢN ĐỒ khớp->trọng số trên
//     từng CẠNH kề, khác với findJointDiscontinuities (tìm đỉnh vượt
//     ngưỡng, trả danh sách).
//
// Data model: joints/weights phẳng, 4 số/đỉnh (định dạng glTF/THREE;
// slot joint -1 = không dùng). adjacency: mảng các mảng chỉ số đỉnh kề.
// Mọi hàm trả về mảng MỚI — input không bao giờ bị sửa.
//
// LƯU Ý TRUNG THỰC (dual quaternion): three.js dùng LINEAR BLEND
// SKINNING (LBS) — da co rút ở khớp gập là giới hạn của LBS. Dual
// quaternion skinning (DQS) thật cần shader/pipeline hỗ trợ, three.js
// r128 trong studio KHÔNG có. Những gì module này làm — làm mượt trọng
// số qua đỉnh kề để vùng chuyển tiếp ở khớp rộng và đều hơn — chỉ MÔ
// PHỎNG hiệu ứng của DQS (giảm "candy-wrapper" ở khuỷu/gối), không phải
// DQS thật và không thay được DQS thật. Đừng gọi kết quả là "dual
// quaternion" khi báo cáo với user.

import {
  detectDeformation,
  DEFORM_DEG,
  MESH_DEFORM_MM,
} from './rigbiendang.js';

export { DEFORM_DEG, MESH_DEFORM_MM };
export const IK_SKIN_VERSION = '1.0.0';
export const MAX_INFLUENCES = 4;
export const SKINNING_NOTE = 'three.js uses linear blend skinning (LBS). '
  + 'Dual quaternion skinning is NOT available in three.js r128: '
  + 'laplacianSmoothSkin only SIMULATES its effect by smoothing weights '
  + 'across neighbouring vertices (wider, even transition at joints), '
  + 'it is not real dual quaternion skinning.';

const EPS = 1e-9;

// ---------- adjacency (tự xây từ triangle indices) ----------
export function buildAdjacencyFromIndices(indices, vertCount) {
  const adj = new Array(vertCount);
  for (let i = 0; i < vertCount; i++) adj[i] = new Set();
  if (!indices) return adj.map(() => []);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    if (a < 0 || b < 0 || c < 0 || a >= vertCount || b >= vertCount || c >= vertCount) continue;
    if (a === b || b === c || a === c) continue;
    adj[a].add(b); adj[a].add(c);
    adj[b].add(a); adj[b].add(c);
    adj[c].add(a); adj[c].add(b);
  }
  return adj.map((s) => [...s].sort((x, y) => x - y));
}

// ---------- helpers (local) ----------
// Bản đồ khớp -> trọng số của một đỉnh (bỏ slot joint -1 / weight ~0).
function _rowMap(joints, weights, v) {
  const m = new Map();
  for (let s = 0; s < 4; s++) {
    const j = joints[v * 4 + s];
    const w = weights[v * 4 + s];
    if (Number.isInteger(j) && j >= 0 && w > EPS) m.set(j, (m.get(j) || 0) + w);
  }
  return m;
}

function _rowSum(weights, v) {
  let sum = 0;
  for (let s = 0; s < 4; s++) sum += weights[v * 4 + s];
  return sum;
}

// Cắt một bản đồ khớp->trọng số về tối đa maxInf khớp mạnh nhất,
// chuẩn hoá tổng = 1. Trả về mảng [[joint, weight], ...] đã sắp xếp giảm dần.
function _pruneTop4(map, maxInf = MAX_INFLUENCES) {
  const entries = [...map.entries()].filter(([, w]) => w > EPS).sort((a, b) => b[1] - a[1]);
  const kept = entries.slice(0, maxInf);
  const sum = kept.reduce((s, [, w]) => s + w, 0);
  if (sum <= EPS) return [];
  return kept.map(([j, w]) => [j, w / sum]);
}

function _writeRow(jointsOut, weightsOut, v, pruned) {
  for (let s = 0; s < 4; s++) {
    jointsOut[v * 4 + s] = -1;
    weightsOut[v * 4 + s] = 0;
  }
  for (let s = 0; s < pruned.length; s++) {
    jointsOut[v * 4 + s] = pruned[s][0];
    weightsOut[v * 4 + s] = pruned[s][1];
  }
}

// ---------- 1) Đo độ lệch weight giữa đỉnh kề ----------
// Trên mỗi cạnh kề (v, nb) tính max theo khớp của |w_v(j) - w_nb(j)|
// (khớp chỉ có ở một đầu tính với 0 ở đầu kia). Trả về:
// { meanGap, maxGap, worst: {vert, neighbour, joint, gap}|null,
//   edgesOver05, edges } — edges là số cạnh kề đã xét.
export function measureWeightRoughness(joints, weights, adjacency) {
  const verts = Math.floor(weights.length / 4);
  // Bản đồ khớp->trọng số tính MỘT lần/đỉnh rồi tái dùng cho mọi cạnh
  // (mesh 38k verts: xây lại Map cho mỗi cạnh sẽ chậm gấp ~6 lần).
  const maps = new Array(verts);
  for (let v = 0; v < verts; v++) maps[v] = _rowMap(joints, weights, v);
  let sumGap = 0;
  let maxGap = 0;
  let worst = null;
  let edgesOver05 = 0;
  let edges = 0;
  for (let v = 0; v < verts; v++) {
    const own = maps[v];
    for (const nb of adjacency[v] || []) {
      if (nb < 0 || nb >= verts || nb <= v) continue; // mỗi cạnh tính 1 lần
      const nbMap = maps[nb];
      const allJ = new Set([...own.keys(), ...nbMap.keys()]);
      let gap = 0;
      let gapJoint = -1;
      for (const j of allJ) {
        const d = Math.abs((own.get(j) || 0) - (nbMap.get(j) || 0));
        if (d > gap) { gap = d; gapJoint = j; }
      }
      edges++;
      sumGap += gap;
      if (gap > 0.5) edgesOver05++;
      if (gap > maxGap) {
        maxGap = gap;
        worst = { vert: v, neighbour: nb, joint: gapJoint, gap };
      }
    }
  }
  return {
    meanGap: edges ? sumGap / edges : 0,
    maxGap,
    worst,
    edgesOver05,
    edges,
  };
}

// ---------- 2) Laplacian smoothing trọng số (toàn mesh, lambda-blend) ----------
// Một pass Jacobi: với mỗi đỉnh có kề, với mỗi khớp trong UNION (đỉnh +
// kề), w' = (1-lambda)*w_v + lambda*mean_kề(w_nb) — kề không có khớp đó
// đóng góp 0 (kéo trọng số xuống, đúng như biên ảnh hưởng phải mờ dần).
// Sau đó cắt về tối đa 4 influence + chuẩn hoá tổng = 1.
// opts: { passes (mặc định 1), lambda (mặc định 0.5, (0,1]) }.
// Trả về { joints, weights, smoothedVerts, maxRowDev } — maxRowDev là
// độ lệch tổng hàng lớn nhất khỏi 1 sau khi làm mượt (phải ~0).
export function laplacianSmoothSkin(joints, weights, adjacency, opts = {}) {
  const passes = opts.passes !== undefined ? opts.passes : 1;
  const lambda = opts.lambda !== undefined ? opts.lambda : 0.5;
  if (!Number.isInteger(passes) || passes < 0) throw new RangeError(`ik-skin: passes phải là số nguyên >= 0, got ${passes}`);
  if (!(lambda > 0) || !(lambda <= 1)) throw new RangeError(`ik-skin: lambda phải trong (0, 1], got ${lambda}`);
  const verts = Math.floor(weights.length / 4);
  let curJ = Int32Array.from(joints);
  let curW = Float32Array.from(weights);
  const smoothed = new Set();
  for (let p = 0; p < passes; p++) {
    // Bản đồ khớp->trọng số của pass hiện tại, tính một lần/đỉnh.
    const maps = new Array(verts);
    for (let v = 0; v < verts; v++) maps[v] = _rowMap(curJ, curW, v);
    const nextJ = Int32Array.from(curJ);
    const nextW = Float32Array.from(curW);
    for (let v = 0; v < verts; v++) {
      const nbrs = (adjacency[v] || []).filter((nb) => nb >= 0 && nb < verts && nb !== v);
      if (!nbrs.length) continue;
      // Union khớp của đỉnh + kề (đọc từ pass hiện tại — Jacobi).
      const union = new Set(maps[v].keys());
      for (const nb of nbrs) {
        for (const j of maps[nb].keys()) union.add(j);
      }
      if (!union.size) continue;
      const own = maps[v];
      const blended = new Map();
      for (const j of union) {
        let sum = 0;
        for (const nb of nbrs) sum += maps[nb].get(j) || 0;
        const meanNb = sum / nbrs.length;
        blended.set(j, (1 - lambda) * (own.get(j) || 0) + lambda * meanNb);
      }
      const pruned = _pruneTop4(blended);
      if (!pruned.length) continue;
      _writeRow(nextJ, nextW, v, pruned);
      smoothed.add(v);
    }
    curJ = nextJ;
    curW = nextW;
  }
  let maxRowDev = 0;
  for (let v = 0; v < verts; v++) {
    const sum = _rowSum(curW, v);
    if (sum > EPS) maxRowDev = Math.max(maxRowDev, Math.abs(sum - 1));
  }
  return {
    joints: curJ,
    weights: curW,
    smoothedVerts: [...smoothed].sort((a, b) => a - b),
    maxRowDev,
  };
}

// ---------- 3) Đỉnh unweighted: phát hiện + sửa ----------
// Unweighted = tổng weight ~ 0 (<= 1e-6). Trả về { count, verts }.
export function findUnweighted(joints, weights) {
  const verts = Math.floor(weights.length / 4);
  const list = [];
  for (let v = 0; v < verts; v++) {
    if (_rowSum(weights, v) <= 1e-6) list.push(v);
  }
  return { count: list.length, verts: list };
}

// Sửa đỉnh unweighted bằng TRỌNG SỐ TRỘN từ đỉnh kề: trung bình bản đồ
// khớp->trọng số của các kề đã có trọng số, cắt top-4, chuẩn hoá tổng 1.
// Khác với weight-repair.js repairUnassigned (khớp đa số, weight 1).
// Đỉnh không có kề nào có trọng số -> để nguyên, ghi vào unrepaired.
// Trả về { joints, weights, repaired, unrepaired } (Int32/Float32 mới).
export function repairUnweighted(joints, weights, adjacency) {
  const verts = Math.floor(weights.length / 4);
  const newJ = Int32Array.from(joints);
  const newW = Float32Array.from(weights);
  const repaired = [];
  const unrepaired = [];
  const unweighted = findUnweighted(joints, weights).verts;
  for (const v of unweighted) {
    const nbrs = (adjacency[v] || []).filter((nb) => nb >= 0 && nb < verts && nb !== v);
    const acc = new Map();
    let contributors = 0;
    for (const nb of nbrs) {
      const m = _rowMap(joints, weights, nb);
      if (!m.size) continue;
      contributors++;
      for (const [j, w] of m) acc.set(j, (acc.get(j) || 0) + w);
    }
    if (!contributors || !acc.size) { unrepaired.push(v); continue; }
    for (const [j, w] of acc) acc.set(j, w / contributors);
    const pruned = _pruneTop4(acc);
    if (!pruned.length) { unrepaired.push(v); continue; }
    _writeRow(newJ, newW, v, pruned);
    repaired.push(v);
  }
  return { joints: newJ, weights: newW, repaired, unrepaired };
}

// ---------- 4) Đo biến dạng bằng IMPORT detectDeformation ----------
// Thin wrapper: KHÔNG copy code rigbiendang — gọi đúng hàm import.
// current/rest: pose khớp (Euler độ [x,y,z], quat [x,y,z,w], object
// {x,y,z,w} hoặc Map) — đúng contract detectDeformation. meshMm: độ
// lệch mesh (mm) nếu có, không có thì null.
// Trả về { deformed, maxDeg, joints, meshMm, overThreshold } với
// overThreshold = maxDeg > DEFORM_DEG (15°) hoặc meshMm > MESH_DEFORM_MM.
export function measureDeformationFromPoses({ current, rest, meshMm = null, eulerUnit = 'deg' } = {}) {
  const r = detectDeformation({ current, rest, meshMm, eulerUnit });
  return {
    deformed: r.deformed,
    maxDeg: r.maxDeg,
    joints: r.joints,
    meshMm: r.meshMm,
    compared: r.compared,
    skipped: r.skipped,
    overThreshold: r.maxDeg > DEFORM_DEG || (r.meshMm != null && r.meshMm > MESH_DEFORM_MM),
  };
}

// ---------- 5) Pipeline gộp: sửa unweighted rồi Laplacian ----------
// Trả về số đo trước/sau để báo cáo: roughness (meanGap/maxGap),
// unweighted (trước/sau), maxRowDev sau cùng.
export function repairAndSmoothSkin(joints, weights, adjacency, opts = {}) {
  const roughnessBefore = measureWeightRoughness(joints, weights, adjacency);
  const unweightedBefore = findUnweighted(joints, weights);
  const repaired = repairUnweighted(joints, weights, adjacency);
  const smoothed = laplacianSmoothSkin(
    repaired.joints, repaired.weights, adjacency,
    { passes: opts.passes !== undefined ? opts.passes : 1, lambda: opts.lambda !== undefined ? opts.lambda : 0.5 },
  );
  const roughnessAfter = measureWeightRoughness(smoothed.joints, smoothed.weights, adjacency);
  const unweightedAfter = findUnweighted(smoothed.joints, smoothed.weights);
  return {
    joints: smoothed.joints,
    weights: smoothed.weights,
    roughnessBefore,
    roughnessAfter,
    unweightedBefore: unweightedBefore.count,
    unweightedAfter: unweightedAfter.count,
    repairedVerts: repaired.repaired,
    unrepairedVerts: repaired.unrepaired,
    smoothedVerts: smoothed.smoothedVerts,
    maxRowDev: smoothed.maxRowDev,
  };
}
