// js/meshy-examples.js — Ví dụ TỐT / XẤU khi chuẩn bị model (theo ảnh chụp
// giao diện Meshy thật: nhân vật Orc đội mũ giáp có sừng, bước Áp rig).
// Ví dụ TỐT: không mặc áo, quần ngắn, hai tay dang rộng, ngón tay mở tự
// nhiên và tách hoàn toàn khỏi thân (A/T-pose — AI nhận diện khớp vai /
// khuỷu / gối + tính weight chính xác).
// Ví dụ XẤU: áo choàng dài trùm kín đầu đến chân, hai tay chắp trước bụng
// (áo che hết cấu trúc, AI không phân biệt tay/thân, weight sai hoàn toàn).
import { clusterXZ } from './meshy-smartrig.js';
import { assessHandTopology } from './meshy-cloud.js';

export const GOOD_EXAMPLE = {
  id: 'good',
  title: 'Ví dụ TỐT — A/T-pose, tay chân tách rõ',
  traits: [
    'Không mặc áo, quần ngắn — cấu trúc thân lộ rõ.',
    'Hai tay dang rộng (A/T-pose) — AI nhận diện khớp vai / khuỷu / gối.',
    'Ngón tay mở tự nhiên, tách hoàn toàn khỏi thân.',
    'Chân tách nhau, đứng thẳng, mặt về phía trước.',
  ],
  note: 'AI nhận diện khớp vai/khuỷu/gối + tính weight chính xác.',
};
export const BAD_EXAMPLE = {
  id: 'bad',
  title: 'Ví dụ XẤU — áo choàng trùm kín, tay chắp trước bụng',
  traits: [
    'Áo choàng dài trùm kín đầu đến chân.',
    'Hai tay chắp trước bụng — tay dính thân.',
    'Áo che hết cấu trúc — AI không phân biệt tay / thân.',
    'Chân dính nhau trong áo — không thấy khớp gối / cổ chân.',
  ],
  note: 'Weight sai hoàn toàn — rig xong cử động sẽ rách / dính như 1 khối.',
};

// Đếm đoạn đặc theo x trong lát cắt Y (tách khi khe > gap). Dùng cho chân:
// áo choàng thưa điểm vẫn là 1 đoạn (khe trung bình 0.004 m), hai chân
// tách nhau 0.04 m thành 2 đoạn.
export function countXSegments(positions, yLo, yHi, gap = 0.03) {
  const xs = positions.filter((p) => p[1] >= yLo && p[1] <= yHi).map((p) => p[0]).sort((a, b) => a - b);
  if (!xs.length) return 0;
  let n = 1;
  for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > gap) n++;
  return n;
}
export function sliceClusters(positions, yLo, yHi, cell = 0.03) {
  const slice = positions.filter((p) => p[1] >= yLo && p[1] <= yHi);
  return clusterXZ(slice, cell);
}
// Rộng của đoạn đặc lớn nhất trong lát cắt — sắp xếp theo x, tách đoạn khi
// khe > 0.03 m. Áo choàng: 1 đoạn rộng từ hem tới vai; nhân vật tốt: chân
// là đoạn hẹp, thân mới rộng.
// hemRatio = rộng đoạn ở 0.12H / rộng đoạn ở 0.5H: áo choàng ≈ 1.6, tốt ≈ 0.5.
function widestSegmentWidth(pts, gap = 0.03) {
  if (!pts.length) return 0;
  const xs = pts.map((p) => p[0]).sort((a, b) => a - b);
  let best = 0, start = xs[0], prev = xs[0];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] - prev > gap) { best = Math.max(best, prev - start); start = xs[i]; }
    prev = xs[i];
  }
  return Math.max(best, prev - start);
}
export function robeProfile(positions, bbox, height) {
  const widths = [];
  for (const f of [0.12, 0.3, 0.5, 0.7, 0.88]) {
    const slice = positions.filter((p) => p[1] >= (f - 0.05) * height && p[1] <= (f + 0.05) * height);
    widths.push(widestSegmentWidth(slice));
  }
  const max = Math.max(...widths, 1e-6);
  const min = Math.min(...widths.filter((w) => w > 0), 1e-6);
  return { widths, minMaxRatio: min / max, hemRatio: widths[0] / (widths[2] || 1e-6) };
}
// Hai tay chắp trước bụng: khối lượng vượt ra TRƯỚC mặt trước thân
// (z > phân vị 90 của lát cắt bụng + 0.02 m, gần trục giữa).
export function detectClaspedHands(positions, bbox, height) {
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const halfW = (bbox.max[0] - bbox.min[0]) / 2;
  const slice = positions.filter((p) => p[1] >= 0.45 * height && p[1] <= 0.6 * height);
  const total = slice.length;
  if (!total) return { clasped: false, ratio: 0, front: 0, total: 0 };
  const zs = slice.map((p) => p[2]).sort((a, b) => a - b);
  const zFront = zs[Math.floor(zs.length * 0.9)] ?? 0;
  let front = 0;
  for (const p of slice) {
    if (p[2] > zFront + 0.02 && Math.abs(p[0] - cx) < 0.3 * halfW) front++;
  }
  const ratio = front / total;
  return { clasped: ratio > 0.02, ratio, front, total };
}
// Ước lượng vị trí tay/cổ tay: hướng trục tay = từ centroid nửa trên của
// cột tay tới centroid nửa dưới (dọc cánh tay); bàn tay = gốc ngón (lùi
// 0.06 m từ đầu ngón thấp nhất về phía khuỷu), cổ tay = lùi thêm 0.12 m.
export function estimateHandWrist(positions, bbox, height) {
  const elbow = sliceClusters(positions, 0.55 * height, 0.7 * height, 0.03);
  if (elbow.length < 3) return null; // tay dính thân — không ước lượng được
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const sides = elbow.filter((c) => Math.abs(c.cx - cx) > 0.08).sort((a, b) => a.cx - b.cx);
  if (sides.length < 2) return null;
  const avg = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length, pts.reduce((s, p) => s + p[2], 0) / pts.length];
  const out = [];
  for (const side of [sides[0], sides[sides.length - 1]]) {
    const col = positions.filter((p) => Math.abs(p[0] - side.cx) < 0.06 && Math.abs(p[2] - side.cz) < 0.06);
    if (col.length < 10) continue;
    const ys = col.map((p) => p[1]).sort((a, b) => a - b);
    const yMin = ys[0], yMed = ys[Math.floor(ys.length / 2)];
    const upper = col.filter((p) => p[1] > yMed), lower = col.filter((p) => p[1] <= yMed);
    if (!upper.length || !lower.length) continue;
    const U = avg(upper), L = avg(lower);
    const d = [L[0] - U[0], L[1] - U[1], L[2] - U[2]];
    const len = Math.hypot(...d) || 1;
    const dir = d.map((x) => x / len);
    const tipPts = col.filter((p) => p[1] <= yMin + 0.02 * height);
    if (!tipPts.length) continue;
    const T = avg(tipPts);
    const hand = [T[0] - dir[0] * 0.06, T[1] - dir[1] * 0.06, T[2] - dir[2] * 0.06];
    const wrist = [hand[0] - dir[0] * 0.12, hand[1] - dir[1] * 0.12, hand[2] - dir[2] * 0.12];
    out.push({ wrist, hand });
  }
  return out.length ? out : null;
}
// Đánh giá file đã import theo 4 tiêu chí tốt/xấu.
// Trả { score 0–100, verdict: 'good'|'mixed'|'bad', criteria, fixes }.
export function evaluatePoseQuality(positions, bbox, height) {
  const criteria = [];
  // 1. Khoảng trống tay–thân (lát cắt khuỷu: ≥3 cụm = thân + 2 tay tách).
  const elbowClusters = sliceClusters(positions, 0.55 * height, 0.7 * height, 0.03);
  const armGap = elbowClusters.length >= 3;
  criteria.push({
    id: 'arm-gap', label: 'Khoảng trống tay–thân (tay dang rộng, tách khỏi thân)',
    pass: armGap, detail: `Lát cắt khuỷu có ${elbowClusters.length} cụm (cần ≥ 3: thân + 2 tay).`,
  });
  // 2. Ngón tay tách nhau.
  const hands = estimateHandWrist(positions, bbox, height);
  let fingerPass = false, fingerDetail = 'Không ước lượng được tay (tay dính thân).';
  if (hands) {
    const results = hands.map((h) => assessHandTopology(positions, h.hand, h.wrist));
    const full = results.filter((r) => r.quality === 'full').length;
    fingerPass = full >= 1;
    fingerDetail = results.map((r) => r.note).join(' ');
  }
  criteria.push({ id: 'fingers', label: 'Ngón tay mở, tách nhau', pass: fingerPass, detail: fingerDetail });
  // 3. Áo choàng che thân? (chân tách + silhouette không rộng đều).
  const legSegments = countXSegments(positions, 0, 0.08 * height, 0.03);
  const profile = robeProfile(positions, bbox, height);
  const legsSeparated = legSegments >= 2;
  const robeFree = profile.hemRatio < 1.0;
  criteria.push({
    id: 'robe', label: 'Không áo choàng trùm kín (chân tách, thân có eo)',
    pass: legsSeparated && robeFree,
    detail: `Chân ở Y≈0 có ${legSegments} đoạn (cần ≥ 2); tỉ lệ rộng hem/torso ${profile.hemRatio.toFixed(2)} (áo choàng ≈ 1.6).`,
  });
  // 4. Tay không chắp trước bụng.
  const clasp = detectClaspedHands(positions, bbox, height);
  criteria.push({
    id: 'hands-free', label: 'Tay không chắp trước bụng',
    pass: !clasp.clasped,
    detail: clasp.clasped ? `Khối tay trước bụng chiếm ${(clasp.ratio * 100).toFixed(1)}% điểm lát cắt bụng.` : 'Không phát hiện khối tay trước bụng.',
  });
  const passed = criteria.filter((c) => c.pass).length;
  const score = Math.round((passed / criteria.length) * 100);
  const verdict = passed === 4 ? 'good' : passed <= 1 ? 'bad' : 'mixed';
  const fixes = [];
  if (!armGap) fixes.push('Tạo lại model ở A/T-pose (tay dang rộng) hoặc tách tay khỏi thân trong Blender.');
  if (!fingerPass) fixes.push('Mở ngón tay, tách ngón khỏi lòng bàn tay và khỏi thân.');
  if (!(legsSeparated && robeFree)) fixes.push('Bỏ áo choàng dài / quần ngắn lại, tách chân ra khỏi nhau; áo choàng nên tách thành object riêng sau khi rig.');
  if (clasp.clasped) fixes.push('Đặt tay xuôi hai bên thân (A/T-pose), không chắp trước bụng.');
  return { score, verdict, criteria, fixes };
}

// ---- Đo đối xứng trái/phải + tư thế A/T-pose ----
// Đối xứng: so độ rộng trái/phải qua trục giữa ở 5 lát cắt chiều cao.
export function measureSymmetry(positions, bbox) {
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  let worst = 0;
  for (const f of [0.15, 0.35, 0.55, 0.75, 0.9]) {
    const pts = positions.filter((p) => Math.abs(p[1] - f * (bbox.max[1] - bbox.min[1])) < 0.05 * (bbox.max[1] - bbox.min[1]));
    if (pts.length < 10) continue;
    let l = 0, r = 0;
    for (const p of pts) { if (p[0] < cx) l = Math.max(l, cx - p[0]); else r = Math.max(r, p[0] - cx); }
    const a = Math.abs(l - r) / (l + r + 1e-6);
    if (a > worst) worst = a;
  }
  return { asymmetry: worst, asymmetric: worst > 0.15 };
}
// Tư thế chuẩn A/T-pose: ở lát cắt khuỷu (0.6–0.7H) có ≥3 cụm (thân +
// 2 tay) và tay không buông thấp (điểm thấp nhất của cụm tay > 0.5H).
// Lát cắt vai không dùng được — tay gắn vào thân ở vai nên dính 1 cụm.
export function detectPoseStandard(positions, bbox, height) {
  const elbow = sliceClusters(positions, 0.6 * height, 0.7 * height, 0.03);
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  if (elbow.length < 3) {
    return { standard: false, detail: `Lát cắt khuỷu chỉ có ${elbow.length} cụm — tay dính thân, không phải A/T-pose.` };
  }
  const sides = elbow.filter((c) => Math.abs(c.cx - cx) > 0.08);
  let lowest = 1;
  for (const s of sides) {
    for (const p of positions) {
      if (Math.abs(p[0] - s.cx) < 0.06 && Math.abs(p[2] - s.cz) < 0.06 && p[1] / height < lowest) lowest = p[1] / height;
    }
  }
  const standard = lowest > 0.5;
  return {
    standard,
    detail: standard
      ? `Tay dang ngang ở vai (điểm thấp nhất của tay ${(lowest * 100).toFixed(0)}% chiều cao) — tư thế A/T-pose chuẩn.`
      : `Tay buông thấp tới ${(lowest * 100).toFixed(0)}% chiều cao — không phải A/T-pose, vai/hông dễ sụp khi cử động.`,
  };
}

// ---- Bảng chẩn đoán 5 lỗi rig ----
export const RIG_DIAGNOSIS_5 = [
  {
    id: 'collapse', symptom: 'Vai/hông sụp khi cử động',
    cause: 'Tư thế tạo model không chuẩn (không A/T-pose).',
    fix: 'Tạo lại model ở A/T-pose. Nếu pose đã khóa trong file thì không sửa được — tạo lại model.',
    check: 'Kiểm tra tư thế A/T-pose (Bước 1 — ví dụ tốt/xấu)',
  },
  {
    id: 'asymmetric', symptom: 'Một bên biến dạng tốt, một bên rách',
    cause: 'Model mất cân đối trái/phải.',
    fix: 'Thêm từ khóa "symmetrical" khi tạo model; hoặc mirror một nửa model trong Blender.',
    check: 'Kiểm tra đối xứng trái/phải (Bước 1)',
  },
  {
    id: 'tearing', symptom: 'Mesh rách/kéo giãn ở khớp',
    cause: 'Topology lỗi ở khớp.',
    fix: 'Remesh trước khi rig (≤ 300.000 tris, ≤ 150.000 nếu quad topology); vẫn lỗi thì retopology ngoài Blender.',
    check: 'Kiểm tra topology / tris (Bước 1 + Bước 3)',
  },
  {
    id: 'stuck', symptom: 'Áo choàng/vũ khí di chuyển như 1 khối',
    cause: 'Bộ phận dính thân.',
    fix: 'Tạo lại với prompt tách biệt, hoặc tách geometry trong Blender rồi bind lại.',
    check: 'Kiểm tra phụ kiện dính thân (Bước 3 — vùng đỏ)',
  },
  {
    id: 'floor', symptom: 'Nhân vật chạy trên/dưới sàn',
    cause: 'Root bone sai do căn chỉnh sai.',
    fix: 'Chỉnh lại Center / Face forward / Feet on Ground ở bước Transform (Bước 2A).',
    check: 'Kiểm tra căn chỉnh 3 điều kiện (Bước 2A)',
  },
];
// facts: { poseStandard, asymmetric, tris, unweighted, maxDev,
//   extraMeshes, flareRatio, groundNeedsFix }
export function diagnoseRig5(f = {}) {
  const get = (id) => RIG_DIAGNOSIS_5.find((c) => c.id === id);
  const out = [];
  if (f.poseStandard === false) out.push({ ...get('collapse'), severity: 'fail', detail: 'Tư thế không phải A/T-pose.' });
  if (f.asymmetric) out.push({ ...get('asymmetric'), severity: 'warn', detail: 'Model mất cân đối trái/phải.' });
  if ((f.tris || 0) > 300000 || (f.unweighted || 0) > 0 || (f.maxDev || 0) > 0.05) {
    out.push({ ...get('tearing'), severity: 'warn', detail: `tris=${f.tris || 0}, unweighted=${f.unweighted || 0}, maxDev=${(f.maxDev || 0).toFixed(3)}` });
  }
  if ((f.extraMeshes || 0) > 0 || (f.flareRatio || 0) > 1.5) {
    out.push({ ...get('stuck'), severity: 'warn', detail: `extraMeshes=${f.extraMeshes || 0}, flareRatio=${(f.flareRatio || 0).toFixed(2)}` });
  }
  if (f.groundNeedsFix) out.push({ ...get('floor'), severity: 'fail', detail: 'Chưa căn giữa / chân chưa chạm Y=0 / mặt chưa về +Z.' });
  return out;
}

// ---- Hình minh hoạ giản lược (silhouette) vẽ trên canvas 2D ----
// Dùng ctx stub trong test (chỉ cần các phương thức vẽ cơ bản).
export function drawGoodSilhouette(ctx, w, h) {
  const s = Math.min(w, h) / 100;
  ctx.strokeStyle = '#22c55e'; ctx.fillStyle = '#22c55e'; ctx.lineWidth = 3 * s;
  ctx.beginPath(); ctx.arc(50 * s, 12 * s, 7 * s, 0, Math.PI * 2); ctx.fill(); // đầu
  ctx.beginPath(); ctx.moveTo(50 * s, 19 * s); ctx.lineTo(50 * s, 30 * s); ctx.stroke(); // cổ
  ctx.beginPath(); ctx.moveTo(42 * s, 32 * s); ctx.lineTo(58 * s, 32 * s); ctx.lineTo(56 * s, 52 * s); ctx.lineTo(44 * s, 52 * s); ctx.closePath(); ctx.stroke(); // thân (không áo)
  ctx.beginPath(); ctx.moveTo(42 * s, 34 * s); ctx.lineTo(18 * s, 34 * s); ctx.stroke(); // tay trái dang ngang
  ctx.beginPath(); ctx.moveTo(58 * s, 34 * s); ctx.lineTo(82 * s, 34 * s); ctx.stroke(); // tay phải dang ngang
  for (let i = 0; i < 5; i++) { // ngón tay mở, tách nhau
    ctx.beginPath(); ctx.moveTo(18 * s, (32 + i) * s); ctx.lineTo(12 * s, (32 + i) * s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(82 * s, (32 + i) * s); ctx.lineTo(88 * s, (32 + i) * s); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(44 * s, 52 * s); ctx.lineTo(44 * s, 60 * s); ctx.lineTo(56 * s, 60 * s); ctx.lineTo(56 * s, 52 * s); ctx.stroke(); // quần ngắn
  ctx.beginPath(); ctx.moveTo(46 * s, 60 * s); ctx.lineTo(46 * s, 92 * s); ctx.stroke(); // chân trái
  ctx.beginPath(); ctx.moveTo(54 * s, 60 * s); ctx.lineTo(54 * s, 92 * s); ctx.stroke(); // chân phải
  return { kind: 'good', strokes: 14 };
}
export function drawBadSilhouette(ctx, w, h) {
  const s = Math.min(w, h) / 100;
  ctx.strokeStyle = '#ef4444'; ctx.fillStyle = '#ef4444'; ctx.lineWidth = 3 * s;
  ctx.beginPath(); ctx.arc(50 * s, 12 * s, 7 * s, 0, Math.PI * 2); ctx.fill(); // đầu (bị mũ/trùm)
  ctx.beginPath(); ctx.moveTo(38 * s, 22 * s); ctx.lineTo(62 * s, 22 * s); ctx.lineTo(72 * s, 92 * s); ctx.lineTo(28 * s, 92 * s); ctx.closePath(); ctx.stroke(); // áo choàng trùm kín đầu đến chân
  ctx.beginPath(); ctx.arc(50 * s, 48 * s, 6 * s, 0, Math.PI * 2); ctx.stroke(); // tay chắp trước bụng
  ctx.beginPath(); ctx.moveTo(50 * s, 48 * s); ctx.lineTo(50 * s, 44 * s); ctx.stroke();
  return { kind: 'bad', strokes: 4 };
}
