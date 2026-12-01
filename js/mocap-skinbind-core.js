// mocap-skinbind-core.js — module lõi skin-bind cho trang
// "Motion Capture + Skin Bind Studio" (repo Demo-Game3D).
//
// PURE: không DOM, không THREE, không API key, không cloud — chạy được
// bằng Node trực tiếp (node test/test-mocap-skinbind-core.js) và import
// thẳng trong trình duyệt. Chỉ toán số trên mảng Float32/Uint16.
//
// Quy ước chung:
//   - positions: Float32Array [x0,y0,z0, x1,y1,z1, ...]
//   - weights:   Float32Array nVerts*4 (tối đa 4 influences/đỉnh, stride 4)
//   - indices:   Uint16Array nVerts*4 (chỉ số xương ứng với từng weight;
//                slot nào weight = 0 thì coi như trống)
//   - bones:     [{ name, pos: [x,y,z] }] — vị trí xương (điểm, không phải đoạn)
//   - adjacency: Array<Array<number>> — danh sách đỉnh kề của từng đỉnh
//                (dựng từ tam giác của mesh); thiếu kề = [] (không làm mượt).
//
// Bone Heat ở đây là XẤP XỈ (xem BONE_HEAT_NOTE), không phải solver thật
// của Blender.

export const MAX_INFLUENCES = 4;
export const BONE_HEAT_NOTE = 'Bone Heat xấp xỉ trong trình duyệt (khuếch tán trên lưới kề) — KHÔNG phải Bone Heat thật của Blender';

// Ngưỡng coi như "đỉnh trùng vị trí xương" (tránh chia cho 0).
const COINCIDENT_EPS = 1e-9;
// Sai số khi tìm đỉnh đối xứng qua mặt phẳng x = 0.
const MIRROR_TOL = 1e-4;

// ---------- tiện ích nội bộ ----------

// Khoảng cách Euclid giữa đỉnh v (trong positions) và điểm p [x,y,z].
function distToPoint(positions, v, p) {
  const dx = positions[v * 3] - p[0];
  const dy = positions[v * 3 + 1] - p[1];
  const dz = positions[v * 3 + 2] - p[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Tổng weight của đỉnh v (stride 4).
function rowSum(weights, v) {
  let s = 0;
  for (let k = 0; k < MAX_INFLUENCES; k++) s += weights[v * MAX_INFLUENCES + k];
  return s;
}

// Đọc 1 hàng thành Map(boneIndex -> weight), chỉ lấy weight > 0.
function rowToMap(weights, indices, v) {
  const m = new Map();
  for (let k = 0; k < MAX_INFLUENCES; k++) {
    const w = weights[v * MAX_INFLUENCES + k];
    if (w > 0) m.set(indices[v * MAX_INFLUENCES + k], (m.get(indices[v * MAX_INFLUENCES + k]) || 0) + w);
  }
  return m;
}

// Ghi Map(bone -> weight) vào 1 hàng: giữ tối đa 4 influence lớn nhất,
// chuẩn hóa tổng = 1 (nếu tổng > 0), slot thừa điền 0.
function mapToRow(m, weights, indices, v) {
  const entries = [...m.entries()].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, MAX_INFLUENCES);
  const sum = top.reduce((s, [, w]) => s + w, 0);
  for (let k = 0; k < MAX_INFLUENCES; k++) {
    if (k < top.length && sum > 0) {
      indices[v * MAX_INFLUENCES + k] = top[k][0];
      weights[v * MAX_INFLUENCES + k] = top[k][1] / sum;
    } else {
      indices[v * MAX_INFLUENCES + k] = 0;
      weights[v * MAX_INFLUENCES + k] = 0;
    }
  }
}

// Thống kê chung cho một cặp weights/indices (dùng lại ở nhiều hàm).
function computeStats(weights, indices, nVerts, nBones) {
  let unweighted = 0;
  let infTotal = 0;
  let maxInf = 0;
  for (let v = 0; v < nVerts; v++) {
    let count = 0;
    for (let k = 0; k < MAX_INFLUENCES; k++) {
      if (weights[v * MAX_INFLUENCES + k] > 0) count++;
    }
    if (count === 0) unweighted++;
    infTotal += count;
    if (count > maxInf) maxInf = count;
  }
  return {
    nVerts,
    nBones,
    unweighted,
    meanInfluences: nVerts > 0 ? infTotal / nVerts : 0,
    maxInfluences: maxInf,
  };
}

function checkBones(bones) {
  if (!bones || !bones.length) throw new Error('cần ít nhất 1 xương (bones rỗng)');
  for (let i = 0; i < bones.length; i++) {
    const p = bones[i] && bones[i].pos;
    if (!p || p.length < 3 || !p.every((c) => Number.isFinite(c))) {
      throw new Error(`bones[${i}] thiếu pos [x,y,z] hợp lệ`);
    }
  }
}

function checkPositions(positions) {
  if (!positions || positions.length % 3 !== 0) {
    throw new Error('positions phải có độ dài chia hết cho 3 ([x,y,z] mỗi đỉnh)');
  }
}

// ---------- 1) bind xương gần nhất ----------
// Weight theo 1/d^falloff, tối đa maxInfluences influence/đỉnh, chuẩn hóa
// tổng = 1. Đỉnh trùng vị trí xương -> weight 1.0 cho xương đó. Xương xa
// hơn radius bị loại; đỉnh không còn xương nào trong radius -> chưa gán
// (weight toàn 0, đếm trong stats.unweighted).
export function bindNearestBones(positions, bones, opts = {}) {
  checkPositions(positions);
  checkBones(bones);
  const nVerts = positions.length / 3;
  const maxInf = Math.max(1, Math.min(opts.maxInfluences ?? MAX_INFLUENCES, MAX_INFLUENCES));
  const falloff = opts.falloff ?? 2;
  const radius = opts.radius ?? Infinity;
  const weights = new Float32Array(nVerts * MAX_INFLUENCES);
  const indices = new Uint16Array(nVerts * MAX_INFLUENCES);

  for (let v = 0; v < nVerts; v++) {
    // Tính điểm cho từng xương trong radius.
    const scored = []; // [{bone, score}]
    let coincident = -1;
    for (let b = 0; b < bones.length; b++) {
      const d = distToPoint(positions, v, bones[b].pos);
      if (d > radius) continue;
      if (d < COINCIDENT_EPS) { coincident = b; break; }
      scored.push({ bone: b, score: 1 / Math.pow(d, falloff) });
    }
    if (coincident >= 0) {
      // Đỉnh trùng xương: gán cứng 1.0, khỏi chia cho 0.
      indices[v * MAX_INFLUENCES] = coincident;
      weights[v * MAX_INFLUENCES] = 1;
      continue;
    }
    if (!scored.length) continue; // chưa gán: toàn 0
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, maxInf);
    const sum = top.reduce((s, e) => s + e.score, 0);
    for (let k = 0; k < top.length; k++) {
      indices[v * MAX_INFLUENCES + k] = top[k].bone;
      weights[v * MAX_INFLUENCES + k] = top[k].score / sum;
    }
  }
  return { weights, indices, stats: computeStats(weights, indices, nVerts, bones.length) };
}

// ---------- 2) chuẩn hóa tại chỗ ----------
// Mỗi đỉnh có tổng weight > 0 -> chia đều về tổng = 1. Đỉnh chưa gán
// (tổng = 0) giữ nguyên 0. Trả về chính mảng weights đã sửa.
export function normalizeWeights(weights, nVerts) {
  for (let v = 0; v < nVerts; v++) {
    const s = rowSum(weights, v);
    if (s > 0) {
      for (let k = 0; k < MAX_INFLUENCES; k++) weights[v * MAX_INFLUENCES + k] /= s;
    }
  }
  return weights;
}

// ---------- 3) làm mượt Laplacian ----------
// Mỗi pass: weight mới = 0.5 * weight mình + 0.5 * trung bình weight các
// đỉnh kề (hợp nhất theo chỉ số xương, giữ tối đa 4, chuẩn hóa lại).
// Đỉnh không có đỉnh kề giữ nguyên. Sửa tại chỗ, trả {weights, indices}.
export function smoothWeights(weights, indices, adjacency, passes = 1) {
  const nVerts = weights.length / MAX_INFLUENCES;
  const ALPHA = 0.5; // tỉ trọng lấy từ đỉnh kề mỗi pass
  for (let p = 0; p < passes; p++) {
    const oldW = Float32Array.from(weights);
    const oldI = Uint16Array.from(indices);
    for (let v = 0; v < nVerts; v++) {
      const neighbours = (adjacency && adjacency[v]) || [];
      if (!neighbours.length) continue;
      const m = new Map();
      // Phần của chính mình.
      for (const [bone, w] of rowToMap(oldW, oldI, v)) {
        m.set(bone, (m.get(bone) || 0) + (1 - ALPHA) * w);
      }
      // Phần trung bình các đỉnh kề.
      for (const u of neighbours) {
        if (u < 0 || u >= nVerts) continue;
        for (const [bone, w] of rowToMap(oldW, oldI, u)) {
          m.set(bone, (m.get(bone) || 0) + (ALPHA * w) / neighbours.length);
        }
      }
      mapToRow(m, weights, indices, v);
    }
  }
  return { weights, indices };
}

// ---------- 4) Bone Heat xấp xỉ ----------
// Khởi tạo bằng bind xương gần nhất rồi khuếch tán nhiều pass trên lưới
// kề (smoothWeights), cuối cùng gán nốt đỉnh còn trơ (không có kề) vào
// xương gần nhất. Kết quả kèm note cảnh báo đây KHÔNG phải Bone Heat
// thật của Blender (Blender giải phương trình nhiệt trên lưới voxel).
export function boneHeatApprox(positions, bones, adjacency, opts = {}) {
  checkPositions(positions);
  checkBones(bones);
  const passes = opts.passes ?? 8;
  const r = bindNearestBones(positions, bones, opts);
  const nVerts = positions.length / 3;
  if (passes > 0) smoothWeights(r.weights, r.indices, adjacency || [], passes);
  // Đỉnh còn trơ (cô lập, không kề ai) -> gán xương gần nhất.
  fixUnweighted(r.weights, r.indices, positions, bones);
  return {
    weights: r.weights,
    indices: r.indices,
    stats: computeStats(r.weights, r.indices, nVerts, bones.length),
    note: BONE_HEAT_NOTE,
  };
}

// ---------- 5) tìm đỉnh chưa gán ----------
// Trả mảng chỉ số đỉnh có tổng weight <= eps (mặc định 1e-6).
export function findUnweighted(weights, nVerts, eps = 1e-6) {
  const out = [];
  for (let v = 0; v < nVerts; v++) {
    if (rowSum(weights, v) <= eps) out.push(v);
  }
  return out;
}

// ---------- 6) sửa đỉnh chưa gán ----------
// Gán mỗi đỉnh chưa gán vào xương gần nhất với weight 1.0 (bất kể
// radius — đã là "sửa" thì phải gán cho bằng được). Trả mảng chỉ số
// đỉnh đã sửa. Sửa tại chỗ.
export function fixUnweighted(weights, indices, positions, bones) {
  checkPositions(positions);
  checkBones(bones);
  const nVerts = positions.length / 3;
  const fixed = [];
  for (const v of findUnweighted(weights, nVerts)) {
    let best = 0;
    let bestD = Infinity;
    for (let b = 0; b < bones.length; b++) {
      const d = distToPoint(positions, v, bones[b].pos);
      if (d < bestD) { bestD = d; best = b; }
    }
    for (let k = 0; k < MAX_INFLUENCES; k++) {
      indices[v * MAX_INFLUENCES + k] = 0;
      weights[v * MAX_INFLUENCES + k] = 0;
    }
    indices[v * MAX_INFLUENCES] = best;
    weights[v * MAX_INFLUENCES] = 1;
    fixed.push(v);
  }
  return fixed;
}

// ---------- 7) xóa influence weight 0 ----------
// Nén mỗi hàng: bỏ slot weight 0 nằm xen giữa các influence thật, chuẩn
// hóa lại tổng = 1. Đỉnh chưa gán giữ nguyên. Trả {removed}: số slot
// weight 0 đã xóa khỏi giữa hàng (không tính padding cuối hàng).
// Sửa tại chỗ.
export function pruneZeroWeights(weights, indices, nVerts) {
  let removed = 0;
  for (let v = 0; v < nVerts; v++) {
    const entries = []; // [{bone, w}] weight > 0, giữ nguyên thứ tự
    let lastNonZero = -1;
    for (let k = 0; k < MAX_INFLUENCES; k++) {
      const w = weights[v * MAX_INFLUENCES + k];
      if (w > 0) { entries.push({ bone: indices[v * MAX_INFLUENCES + k], w }); lastNonZero = k; }
    }
    // Slot 0 nằm trước influence thật cuối cùng = "lỗ" cần xóa.
    for (let k = 0; k < lastNonZero; k++) {
      if (weights[v * MAX_INFLUENCES + k] === 0) removed++;
    }
    const sum = entries.reduce((s, e) => s + e.w, 0);
    for (let k = 0; k < MAX_INFLUENCES; k++) {
      if (k < entries.length && sum > 0) {
        indices[v * MAX_INFLUENCES + k] = entries[k].bone;
        weights[v * MAX_INFLUENCES + k] = entries[k].w / sum;
      } else {
        indices[v * MAX_INFLUENCES + k] = 0;
        weights[v * MAX_INFLUENCES + k] = 0;
      }
    }
  }
  return { removed };
}

// ---------- 8) mirror trái/phải ----------
// bonePairs: mảng [trái, phải] — mỗi phần tử là tên xương (cần kèm
// boneNames ở tham số thứ 5 để tra chỉ số) hoặc trực tiếp chỉ số xương.
// Mỗi cặp đỉnh đối xứng qua mặt phẳng x = 0 nhận trung bình của weight
// gốc và weight đối xứng đã hoán xương, nên kết quả LUÔN đối xứng và
// không làm mất bên đã vẽ tốt (khác với copy một chiều). Đỉnh trên mặt
// phẳng (x = 0) hoặc không có đỉnh đối xứng thì giữ nguyên.
// Sửa tại chỗ, trả {mirrored, pairs}: số đỉnh có đối tác + số cặp xương.
export function mirrorWeights(weights, indices, positions, bonePairs, boneNames) {
  checkPositions(positions);
  const nVerts = positions.length / 3;
  // Tra cặp tên/chỉ số xương -> cặp chỉ số.
  const pairs = (bonePairs || []).map(([a, b]) => {
    const toIndex = (x) => {
      if (typeof x === 'number') return x;
      if (!boneNames) throw new Error('mirrorWeights: bonePairs dùng tên xương thì phải truyền boneNames (tham số thứ 5)');
      const i = boneNames.indexOf(x);
      if (i < 0) throw new Error(`mirrorWeights: không tìm thấy xương tên "${x}" trong boneNames`);
      return i;
    };
    return [toIndex(a), toIndex(b)];
  });
  const swap = new Map();
  for (const [l, r] of pairs) { swap.set(l, r); swap.set(r, l); }
  const swapped = (bone) => (swap.has(bone) ? swap.get(bone) : bone);

  // Tìm đỉnh đối xứng gần nhất của v (lật dấu x), tính từ snapshot cũ.
  const oldW = Float32Array.from(weights);
  const oldI = Uint16Array.from(indices);
  const mirrorOf = (v) => {
    const x = positions[v * 3];
    if (Math.abs(x) < 1e-9) return -1; // trên mặt phẳng đối xứng
    const mx = -x, my = positions[v * 3 + 1], mz = positions[v * 3 + 2];
    let best = -1;
    let bestD2 = Infinity;
    for (let u = 0; u < nVerts; u++) {
      if (u === v) continue;
      const dx = positions[u * 3] - mx;
      const dy = positions[u * 3 + 1] - my;
      const dz = positions[u * 3 + 2] - mz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = u; }
    }
    return bestD2 <= MIRROR_TOL * MIRROR_TOL ? best : -1;
  };

  let mirrored = 0;
  for (let v = 0; v < nVerts; v++) {
    const u = mirrorOf(v);
    if (u < 0) continue;
    mirrored++;
    // Trung bình: weight mình + weight đối xứng đã hoán xương.
    const m = new Map();
    for (const [bone, w] of rowToMap(oldW, oldI, v)) m.set(bone, (m.get(bone) || 0) + w / 2);
    for (const [bone, w] of rowToMap(oldW, oldI, u)) {
      const sb = swapped(bone);
      m.set(sb, (m.get(sb) || 0) + w / 2);
    }
    mapToRow(m, weights, indices, v);
  }
  return { mirrored, pairs: pairs.length };
}

// ---------- 9) snapshot / khôi phục bind pose ----------
// Plain object { tênXương: { pos: [x,y,z], quat: [x,y,z,w] } }.
// Deep copy hoàn toàn: sửa object gốc hay object khôi phục đều không
// làm hỏng snapshot đã lưu.
export function captureBindPose(boneTransforms) {
  if (!boneTransforms || typeof boneTransforms !== 'object') {
    throw new Error('captureBindPose: cần object { tênXương: {pos, quat} }');
  }
  const snap = {};
  for (const [name, t] of Object.entries(boneTransforms)) {
    snap[name] = {
      pos: Array.from((t && t.pos) || [0, 0, 0]),
      quat: Array.from((t && t.quat) || [0, 0, 0, 1]),
    };
  }
  return snap;
}

// Khôi phục bind pose: trả bản deep copy mới từ snapshot (không giữ
// tham chiếu tới snapshot, nên sửa kết quả không hỏng snapshot gốc).
export function restoreBindPose(snapshot) {
  return captureBindPose(snapshot);
}

// ---------- 10) thống kê weight theo xương ----------
// Trả [{ bone, verts, mean, max }] cho từng xương: verts = số đỉnh chịu
// ảnh hưởng (weight > 0), mean = weight trung bình trên các đỉnh đó
// (0 nếu không có đỉnh nào), max = weight lớn nhất. boneNames thiếu thì
// tên mặc định "bone_<chỉ số>".
export function boneWeightStats(weights, indices, nVerts, boneNames = []) {
  let maxIdx = boneNames.length - 1;
  for (let v = 0; v < nVerts; v++) {
    for (let k = 0; k < MAX_INFLUENCES; k++) {
      if (weights[v * MAX_INFLUENCES + k] > 0 && indices[v * MAX_INFLUENCES + k] > maxIdx) {
        maxIdx = indices[v * MAX_INFLUENCES + k];
      }
    }
  }
  const out = [];
  for (let b = 0; b <= maxIdx; b++) {
    let verts = 0;
    let sum = 0;
    let max = 0;
    for (let v = 0; v < nVerts; v++) {
      for (let k = 0; k < MAX_INFLUENCES; k++) {
        if (indices[v * MAX_INFLUENCES + k] === b) {
          const w = weights[v * MAX_INFLUENCES + k];
          if (w > 0) { verts++; sum += w; if (w > max) max = w; }
        }
      }
    }
    out.push({ bone: boneNames[b] ?? `bone_${b}`, verts, mean: verts > 0 ? sum / verts : 0, max });
  }
  return out;
}

// ---------- 11) influence của 1 đỉnh ----------
// Trả [{ bone, weight }] (bone = chỉ số xương) sắp xếp giảm dần theo
// weight, bỏ weight 0. Đỉnh chưa gán -> [].
export function vertexInfluences(weights, indices, v) {
  const nVerts = weights.length / MAX_INFLUENCES;
  if (!Number.isInteger(v) || v < 0 || v >= nVerts) {
    throw new RangeError(`vertexInfluences: đỉnh ${v} ngoài khoảng 0..${nVerts - 1}`);
  }
  const out = [];
  for (let k = 0; k < MAX_INFLUENCES; k++) {
    const w = weights[v * MAX_INFLUENCES + k];
    if (w > 0) out.push({ bone: indices[v * MAX_INFLUENCES + k], weight: w });
  }
  out.sort((a, b) => b.weight - a.weight);
  return out;
}
