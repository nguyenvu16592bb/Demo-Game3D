// basicaccurig-max.js — MỞ RỘNG TỐI ĐA cho trang Basic AccuRIG
// (tools/basicaccurig.html). Pure, no DOM, no THREE. 15 mục:
//   1. Batch Rig (hàng đợi nhiều nhân vật) · 2. Rig Presets (JSON)
//   3. Hand poses + Finger IK · 4. Foot IK + foot-roll
//   5. Xương phụ váy/cape/tóc + spring · 6. Weight Paint nâng cao
//   7. Pose Library · 8. Animation Layers (additive)
//   9. Root Motion · 10. Preset tỷ lệ cơ thể
//   11. Facial ước lượng · 12. Retarget so sánh song song
//   13. Rig Report Card · 14. Kiểm tra toàn diện (1 lần bấm)
//   15. Semantic Search mở rộng (lọc bộ phận / thời lượng / phong cách)
// Mọi số đo đều tính thật từ dữ liệu đầu vào. Mục nào không khả thi
// trong trình duyệt thì ghi rõ lý do trong docs thay vì bỏ lặng.

import { generateRig } from './rig.js';
import { autoMap } from './mapping.js';
import { measureTestRig, buildSamples, poseSamples, poseJointsFromRoles, resolveBone, rotVec } from './testrig-measure.js';
import { scoreTestRig } from './testrig.js';
import { weightForFromSegments } from './rig-autogen.js';
import { addSpringChain, estimateSwing } from './rig-spring.js';
import { solveTwoBoneIK } from './rig-ik.js';
import { diagnoseRig } from './rig-health.js';
import { runExtremeSuite } from './basicaccurig-extreme.js';
import { normalizeToPose } from './rig-normalize.js';
import { searchSemanticClips } from './basicaccurig-advanced.js';
import { generateProceduralClip } from './packs.js';

const cloneJoints = (joints) => joints.map((j) => ({ ...j, position: [...j.position] }));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- 1. Batch Rig ----------
// Rig lần lượt nhiều nhân vật với cùng 1 cấu hình. items: [{name, input}]
// với input = {positions, indices, height}. Hủy giữa các file qua
// hooks.isCancelled(). Mỗi file đo: profile, Test Rig, mapping, ms từng
// bước. Async để UI kịp vẽ progress bar + nút Hủy có tác dụng.
export async function runBatchRig(items, config = {}, hooks = {}) {
  const profileId = config.profileId || 'standard64';
  const fingerCount = config.fingerCount ?? 5;
  const results = [];
  for (let i = 0; i < items.length; i++) {
    if (hooks.isCancelled && hooks.isCancelled()) {
      results.push({ name: items[i].name, status: 'cancelled', reason: 'Người dùng hủy giữa các file.' });
      for (let j = i + 1; j < items.length; j++) results.push({ name: items[j].name, status: 'skipped', reason: 'Hủy theo hàng đợi.' });
      break;
    }
    const item = items[i];
    const t0 = Date.now();
    if (hooks.onFileStart) hooks.onFileStart(i, items.length, item.name);
    const stepMs = {};
    let step = 'generate';
    try {
      const tGen = Date.now();
      const rig = generateRig(profileId, item.input.height || 1.0);
      stepMs.generate = Date.now() - tGen;
      const tMap = Date.now();
      const mapping = autoMap(rig.joints.map((j) => j.name)).map;
      const mapped = Object.values(mapping).filter(Boolean).length;
      stepMs.mapping = Date.now() - tMap;
      const tRig = Date.now();
      const posByName = {};
      rig.joints.forEach((j) => { posByName[j.name] = j.position; });
      const segments = rig.joints.map((j) => ({ a: j.parent ? posByName[j.parent] : j.position, b: j.position, joint: j.name }));
      const tr = measureTestRig({ positions: item.input.positions, indices: item.input.indices || null, segments, jointPositions: posByName, mapping, height: item.input.height || 1.0 });
      const scored = scoreTestRig(tr);
      stepMs.testRig = Date.now() - tRig;
      const res = {
        name: item.name, status: 'done', profile: profileId, fingerCount,
        jointCount: rig.joints.length,
        testRigScore: scored.score,
        testRigPoses: tr.poseChecks ? `${tr.poseChecks.passed}/${tr.poseChecks.total}` : null,
        mappingMapped: mapped, mappingTotal: 23,
        stepMs, totalMs: Date.now() - t0,
      };
      results.push(res);
      if (hooks.onFileDone) hooks.onFileDone(i, items.length, res);
    } catch (e) {
      results.push({ name: item.name, status: 'error', step, error: String(e && e.message || e), stepMs, totalMs: Date.now() - t0 });
    }
    // Nhường event loop để nút Hủy kịp chạy giữa các file.
    await new Promise((r) => setTimeout(r, 0));
  }
  const done = results.filter((r) => r.status === 'done');
  return {
    results, total: items.length, done: done.length,
    cancelled: results.some((r) => r.status === 'cancelled'),
    avgScore: done.length ? mean(done.map((r) => r.testRigScore ?? 0)) : null,
    totalMs: results.reduce((a, r) => a + (r.totalMs || 0), 0),
  };
}

// ---------- 2. Rig Presets ----------
// Cấu hình rig lưu/tải dạng JSON: profile + số ngón + preset xuất + độ
// phóng đại cartoon + twist/spring bật hay không. 3 preset có sẵn.
export const RIG_PRESETS = {
  standard: { id: 'standard', label: 'Standard — nhân vật thường', profileId: 'standard64', fingerCount: 5, exportPreset: 'unity', exaggerate: 1, twistBones: true, springBones: false, note: 'Cân bằng: Standard 64, đủ 5 ngón, twist có sẵn.' },
  chibi: { id: 'chibi', label: 'Chibi — đầu to, tay ngắn', profileId: 'basic35', fingerCount: 0, exportPreset: 'blender', exaggerate: 1.25, twistBones: false, springBones: true, note: 'Chibi không có ngón riêng (0 ngón), phóng đại cartoon 1.25×, spring cho tóc/phụ kiện.' },
  'game-low': { id: 'game-low', label: 'Game-Low — nhẹ cho game mobile', profileId: 'basic35', fingerCount: 3, exportPreset: 'unreal', exaggerate: 1, twistBones: false, springBones: false, note: 'Ít xương nhất (Basic 35, 3 ngón), không twist/spring — nhẹ, chạy mượt trên điện thoại.' },
};
export function listRigPresets() { return Object.values(RIG_PRESETS).map((p) => ({ ...p })); }
export function saveRigPreset(config) {
  const out = {
    version: 1, app: 'Demo-Game3D Basic AccuRIG preset',
    savedAt: new Date().toISOString(),
    profileId: config.profileId || 'standard64',
    fingerCount: config.fingerCount ?? 5,
    exportPreset: config.exportPreset || 'unity',
    exaggerate: config.exaggerate ?? 1,
    twistBones: !!config.twistBones,
    springBones: !!config.springBones,
    markerOffsets: config.markerOffsets || {},
  };
  return JSON.stringify(out, null, 2);
}
export function loadRigPreset(jsonText) {
  let obj;
  try { obj = JSON.parse(jsonText); } catch (e) { return { ok: false, error: `JSON lỗi: ${e.message}` }; }
  if (!obj || typeof obj !== 'object') return { ok: false, error: 'Preset không phải object JSON.' };
  const validProfiles = ['basic35', 'standard64', 'advanced133'];
  if (obj.profileId && !validProfiles.includes(obj.profileId)) return { ok: false, error: `profileId không hợp lệ: ${obj.profileId}` };
  if (obj.fingerCount != null && ![0, 3, 4, 5, 6].includes(obj.fingerCount)) return { ok: false, error: `fingerCount không hợp lệ: ${obj.fingerCount}` };
  return {
    ok: true,
    config: {
      profileId: obj.profileId || 'standard64',
      fingerCount: obj.fingerCount ?? 5,
      exportPreset: obj.exportPreset || 'unity',
      exaggerate: typeof obj.exaggerate === 'number' ? obj.exaggerate : 1,
      twistBones: !!obj.twistBones,
      springBones: !!obj.springBones,
      markerOffsets: obj.markerOffsets || {},
    },
  };
}

// ---------- 3. Hand poses + Finger IK ----------
// 6 tư thế tay: góc gập (độ) cho từng ngón. Ngón gập = xoay các đốt sau
// đốt gốc quanh trục Z (mặt phẳng quạt ngón) với góc lũy tiến.
export const HAND_POSES = {
  fist: { label: 'Nắm đấm', curl: { Thumb: 70, Index: 85, Middle: 85, Ring: 85, Pinky: 85, Extra: 85 } },
  point: { label: 'Chỉ tay', curl: { Thumb: 45, Index: 0, Middle: 85, Ring: 85, Pinky: 85, Extra: 85 } },
  peace: { label: 'Peace (✌)', curl: { Thumb: 60, Index: 0, Middle: 0, Ring: 85, Pinky: 85, Extra: 85 } },
  grip: { label: 'Cầm nắm', curl: { Thumb: 55, Index: 60, Middle: 60, Ring: 60, Pinky: 60, Extra: 60 } },
  open: { label: 'Mở bàn tay', curl: { Thumb: 0, Index: 0, Middle: 0, Ring: 0, Pinky: 0, Extra: 0 } },
  relaxed: { label: 'Thả lỏng', curl: { Thumb: 15, Index: 15, Middle: 20, Ring: 20, Pinky: 25, Extra: 20 } },
};
const FINGER_RE = /^(Thumb|Index|Middle|Ring|Pinky|Extra)(\d+)_([LR])$/;
const FINGER_BASIC_RE = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)(\d)$/;
function fingerInfo(name) {
  let m = name.match(FINGER_RE);
  if (m) return { finger: m[1], seg: +m[2], side: m[3] };
  m = name.match(FINGER_BASIC_RE);
  if (m) return { finger: m[2], seg: +m[3], side: m[1] === 'Left' ? 'L' : 'R' };
  return null;
}
export function applyHandPose(joints, side, poseId) {
  const pose = HAND_POSES[poseId];
  if (!pose) return { joints: cloneJoints(joints), ok: false, reason: 'unknown hand pose: ' + poseId };
  const suffix = side === 'R' ? '_R' : '_L';
  const baseName = (finger) => `${finger}01${suffix}`;
  const out = cloneJoints(joints);
  const byName = new Map(out.map((j) => [j.name, j]));
  const moved = [];
  // Gập lũy tiến: đốt 1 xoay θ, đốt 2 xoay thêm θ (tổng 2θ), đốt 3 thêm θ.
  for (const j of out) {
    const info = fingerInfo(j.name);
    if (!info || info.side !== side) continue;
    const curlDeg = pose.curl[info.finger] ?? 0;
    if (!curlDeg) continue;
    const base = byName.get(baseName(info.finger));
    if (!base) continue;
    const ang = ((curlDeg * (info.seg - 1)) * Math.PI) / 180;
    const rel = sub(j.position, base.position);
    const rr = rotVec(rel, [0, 0, 1], ang);
    j.position = add(base.position, rr);
    moved.push(j.name);
  }
  return { joints: out, ok: true, pose: poseId, label: pose.label, moved };
}
// Finger IK: kéo đầu ngón tay tới target bằng two-bone IK — chuỗi 3 điểm
// là bàn tay (gốc) → đốt 1 → đốt 2/3 (đầu). Trả về joints mới + sai số
// còn lại (0 khi tới được). Ngón chỉ có 1 đốt (Basic 35) thì báo rõ là
// không đủ đốt để làm IK thay vì giả vờ tính.
export function fingerIK(joints, side, finger, target) {
  const suffix = side === 'R' ? '_R' : '_L';
  const handName = `Hand${suffix}`;
  const seg1 = `${finger}01${suffix}`;
  const seg2 = `${finger}02${suffix}`;
  const seg3 = `${finger}03${suffix}`;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const root = byName.get(handName);
  const mid = byName.get(seg1);
  const end = byName.get(seg3) || byName.get(seg2);
  if (!root || !mid || !end || end === mid) {
    return { joints: cloneJoints(joints), ok: false, reason: `finger chain too short for IK: ${finger}${suffix} needs 2 segments (Standard 64/Advanced 133); Basic 35 has only 1` };
  }
  const r = solveTwoBoneIK(root.position, mid.position, end.position, target, [0, 0, 1]);
  const out = cloneJoints(joints);
  const outBy = new Map(out.map((j) => [j.name, j]));
  outBy.get(seg1).position = [...r.mid];
  outBy.get(end.name).position = [...r.end];
  return { joints: out, ok: true, reachable: r.reachable, error: len(sub(r.end, target)), bendDeg: r.bendDeg };
}

// ---------- 4. Foot IK + foot-roll ----------
// Foot IK: kéo bàn chân tới target bằng two-bone IK (đùi → cẳng → bàn).
export function footIK(joints, side, target) {
  const s = side === 'R' ? '_R' : '_L';
  const names = [`Thigh${s}`, `Calf${s}`, `Foot${s}`];
  const byName = new Map(joints.map((j) => [j.name, j]));
  if (!names.every((n) => byName.has(n))) return { joints: cloneJoints(joints), ok: false, reason: 'leg chain not found' };
  const r = solveTwoBoneIK(byName.get(names[0]).position, byName.get(names[1]).position, byName.get(names[2]).position, target, [0, 0, 1]);
  const out = cloneJoints(joints);
  const outBy = new Map(out.map((j) => [j.name, j]));
  outBy.get(names[1]).position = [...r.mid];
  outBy.get(names[2]).position = [...r.end];
  return { joints: out, ok: true, reachable: r.reachable, error: len(sub(r.end, target)) };
}
// Foot-roll: gót / bàn / ngón theo góc yêu cầu (mặc định như AccuRIG +
// rig-extra: gót 30° / bàn 45° / ngón 30°). Xoay quanh trục X qua khớp.
// Đo lại góc gót thực tế sau khi áp (góc giữa đoạn gót→bàn và mặt đất).
export function applyFootRoll(joints, side, angles = {}) {
  const s = side === 'R' ? '_R' : '_L';
  const heel = angles.heel ?? 30, foot = angles.foot ?? 45, toe = angles.toe ?? 30;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const heelJ = byName.get(`Heel${s}`) || byName.get(`Calcaneus${s}`);
  const footJ = byName.get(`Foot${s}`);
  const ballJ = byName.get(`Ball${s}`);
  const toeJ = byName.get(`Toe${s}`);
  if (!footJ) return { joints: cloneJoints(joints), ok: false, reason: 'no foot joint' };
  const out = cloneJoints(joints);
  const outBy = new Map(out.map((j) => [j.name, j]));
  const rotAround = (jointName, pivotPos, axis, deg) => {
    const j = outBy.get(jointName);
    if (!j) return;
    const rel = sub(j.position, pivotPos);
    j.position = add(pivotPos, rotVec(rel, axis, (deg * Math.PI) / 180));
  };
  const axisX = [1, 0, 0];
  // Gót xoay quanh mắt cá (Calf→Foot), bàn xoay quanh gót, ngón xoay quanh Ball.
  const anklePos = byName.get(`Calf${s}`)?.position || footJ.position;
  if (heelJ) rotAround(heelJ.name, anklePos, axisX, heel);
  if (ballJ) rotAround(ballJ.name, footJ.position, axisX, foot);
  if (toeJ && ballJ) rotAround(toeJ.name, ballJ.position, axisX, toe);
  // Đo góc gót thực tế: góc giữa vector gót→bàn và mặt phẳng ngang.
  const heelPos = heelJ ? outBy.get(heelJ.name).position : footJ.position;
  const footPos = outBy.get(footJ.name).position;
  const v = sub(footPos, heelPos);
  const horiz = Math.hypot(v[0], v[2]);
  const heelAngleDeg = Math.atan2(Math.abs(v[1]), Math.max(horiz, 1e-9)) * 180 / Math.PI;
  return { joints: out, ok: true, requested: { heel, foot, toe }, heelAngleDeg: +heelAngleDeg.toFixed(1) };
}

// ---------- 5. Xương phụ váy/cape/tóc ----------
// Phát hiện vùng vải dài từ mesh: váy/áo choàng = đỉnh ở khoảng y
// [0.08H, 0.5H] nằm giữa 2 chân (|x| < 0.14H, loe rộng ở dưới); tóc dài =
// đỉnh sau gáy (y > 0.85H, z < -0.02H). Trả về vùng tìm được + chain xương
// dọc theo vùng đó + spring physics cho chain (reuse js/rig-spring.js).
export function detectClothRegion(positions, height, opts = {}) {
  const H = height || 1;
  let skirt = 0, skirtMinY = Infinity, skirtMaxY = -Infinity, skirtSpread = 0;
  let hair = 0;
  let minY = Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (y < minY) minY = y;
    const yF = y / H;
    if (yF >= 0.08 && yF <= 0.5 && Math.abs(x) < 0.14 * H) {
      skirt++;
      skirtMinY = Math.min(skirtMinY, y); skirtMaxY = Math.max(skirtMaxY, y);
      skirtSpread = Math.max(skirtSpread, Math.abs(x));
    }
    if (yF > 0.85 && z < -0.02 * H) hair++;
  }
  const total = Math.floor(positions.length / 3);
  const skirtFrac = total ? skirt / total : 0;
  const region = skirtFrac >= 0.02
    ? { kind: 'skirt', label: 'Váy / áo choàng', count: skirt, frac: skirtFrac, minY: skirtMinY, maxY: skirtMaxY, spread: skirtSpread }
    : hair >= 50
      ? { kind: 'hair', label: 'Tóc dài', count: hair, frac: total ? hair / total : 0, minY: 0.85 * H, maxY: H, spread: 0 }
      : { kind: 'none', label: 'Không phát hiện vùng vải dài', count: 0, frac: 0, minY: null, maxY: null, spread: 0 };
  return { region, total, groundY: minY };
}
// Thêm bone chain dọc vùng vải (mặc định 3 đốt) + spring. Anchor: váy →
// Hips, tóc → Head. Chain hướng xuống (váy) hoặc xuống-sau (tóc).
export function addClothChain(joints, positions, height, opts = {}) {
  const det = detectClothRegion(positions, height);
  if (det.region.kind === 'none') return { joints: cloneJoints(joints), ok: false, reason: 'Không phát hiện vùng vải dài (váy/cape/tóc) trên mesh này.', detection: det };
  const count = opts.count ?? 3;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const anchorName = det.region.kind === 'hair' ? 'Head' : (byName.get('Hips') ? 'Hips' : byName.get('Pelvis') ? 'Pelvis' : 'Root');
  const anchor = byName.get(anchorName);
  if (!anchor) return { joints: cloneJoints(joints), ok: false, reason: 'no anchor joint: ' + anchorName, detection: det };
  const span = det.region.maxY - det.region.minY;
  const linkLength = Math.max(0.03, span / count);
  const dir = det.region.kind === 'hair' ? norm([0, -1, -0.35]) : [0, -1, 0];
  const r = addSpringChain(joints, anchorName, { count, linkLength, direction: dir, stiffness: opts.stiffness ?? 0.5, damping: opts.damping ?? 0.25 });
  if (r.error) return { joints: cloneJoints(joints), ok: false, reason: r.error, detection: det };
  const swing = estimateSwing(r.spring, opts.amplitude ?? 0.1, opts.freqHz ?? 2, opts.duration ?? 2);
  return {
    joints: r.joints, ok: true, detection: det, spring: r.spring,
    chain: r.spring.joints, anchor: anchorName, linkLength,
    maxSwing: swing.maxSwing, maxSwingDeg: swing.maxSwingDeg,
  };
}

// ---------- 6. Weight Paint nâng cao ----------
// weights: [[{bone, w}...]] theo từng đỉnh (index = vi). adjacency: Map
// vi -> [vi...] xây từ indices (mỗi cạnh tam giác 1 lần).
export function buildAdjacency(indices, vertCount) {
  const adj = new Map();
  const addEdge = (a, b) => {
    if (a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b); adj.get(b).add(a);
  };
  for (let t = 0; t + 2 < indices.length; t += 3) {
    addEdge(indices[t], indices[t + 1]); addEdge(indices[t + 1], indices[t + 2]); addEdge(indices[t + 2], indices[t]);
  }
  return adj;
}
// Độ lệch trọng số kề: trung bình + LỚN NHẤT của |w_i - w_j| trên các
// cặp kề (cùng bone trội). Blur KHÔNG làm trung bình giảm nhiều (nó chỉ
// trải đường chuyển tiếp ra 2 cạnh thay vì 1) — cái giảm thật là max
// (độ nhảy vọt tại biên). Trả về {mean, max, n}.
export function neighborWeightDeviation(weights, adjacency, sampleStep = 1) {
  let sum = 0, max = 0, n = 0;
  for (let vi = 0; vi < weights.length; vi += sampleStep) {
    const nb = adjacency.get(vi);
    if (!nb || !weights[vi].length) continue;
    const top = weights[vi].reduce((a, b) => (b.w > a.w ? b : a), weights[vi][0]);
    for (const j of nb) {
      if (j <= vi) continue;
      const wj = weights[j] || [];
      const same = wj.find((w) => w.bone === top.bone);
      const d = same ? Math.abs(top.w - same.w) : top.w;
      sum += d; if (d > max) max = d; n++;
    }
  }
  return n ? { mean: sum / n, max, n } : null;
}
// 1 lượt blur toàn vùng: mỗi đỉnh lấy trung bình weight của chính nó +
// các đỉnh kề (giữ tổng = 1). Trả về weights mới.
export function blurWeights(weights, adjacency, passes = 1) {
  let cur = weights.map((ws) => ws.map((w) => ({ ...w })));
  for (let p = 0; p < passes; p++) {
    const next = cur.map((ws) => ws.map((w) => ({ ...w })));
    for (let vi = 0; vi < cur.length; vi++) {
      const nb = adjacency.get(vi);
      if (!nb || !nb.size) continue;
      const acc = new Map();
      const addWs = (ws, f) => { for (const w of ws) acc.set(w.bone, (acc.get(w.bone) || 0) + w.w * f); };
      addWs(cur[vi], 1);
      for (const j of nb) addWs(cur[j], 1);
      const total = [...acc.values()].reduce((a, b) => a + b, 0);
      if (total <= 1e-9) continue;
      next[vi] = [...acc.entries()].map(([bone, w]) => ({ bone, w: w / total })).sort((a, b) => b.w - a.w).slice(0, 4);
    }
    cur = next;
  }
  return cur;
}
// Cọ vẽ weight: verts = [{vi, dist}] trong bán kính cọ; mode add/subtract/
// smooth; strength 0..1. Trả về weights mới (chuẩn hoá về 1 mỗi đỉnh).
export function weightPaintStroke(weights, verts, bone, mode, strength = 0.5) {
  const out = weights.map((ws) => ws.map((w) => ({ ...w })));
  for (const { vi, dist } of verts) {
    if (vi < 0 || vi >= out.length) continue;
    const falloff = clamp(1 - dist, 0, 1) * clamp(strength, 0, 1);
    if (falloff <= 0) continue;
    const ws = out[vi];
    const slot = ws.find((w) => w.bone === bone);
    if (mode === 'add') {
      if (slot) slot.w = clamp(slot.w + falloff * 0.5, 0, 1);
      else ws.push({ bone, w: falloff * 0.5 });
    } else if (mode === 'subtract') {
      if (slot) slot.w = clamp(slot.w - falloff * 0.5, 0, 1);
    } else if (mode === 'smooth') {
      // Smooth 1 đỉnh = kéo mọi weight về trung bình của nó.
      const avg = ws.reduce((a, w) => a + w.w, 0) / Math.max(ws.length, 1);
      for (const w of ws) w.w += (avg - w.w) * falloff;
    }
    const sum = ws.reduce((a, w) => a + w.w, 0);
    if (sum > 1e-9) for (const w of ws) w.w /= sum;
    out[vi] = ws.filter((w) => w.w > 0.001).sort((a, b) => b.w - a.w).slice(0, 4);
  }
  return out;
}
// Gradient weight theo trục: weight của bone tăng dần từ 0 → 1 dọc trục
// (vd dọc cẳng tay từ khuỷu tới cổ tay). axis: 'x'|'y'|'z'.
export function gradientWeights(weights, positions, bone, axis = 'y', from = 0, to = 1) {
  const ai = { x: 0, y: 1, z: 2 }[axis] ?? 1;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) { const v = positions[i + ai]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = Math.max(hi - lo, 1e-9);
  return weights.map((ws, vi) => {
    const t = clamp((positions[vi * 3 + ai] - lo) / span, 0, 1);
    const target = from + (to - from) * t;
    const out = ws.map((w) => ({ ...w }));
    const slot = out.find((w) => w.bone === bone);
    if (slot) slot.w = target;
    else out.push({ bone, w: target });
    const sum = out.reduce((a, w) => a + w.w, 0);
    if (sum > 1e-9) for (const w of out) w.w /= sum;
    return out.filter((w) => w.w > 0.001).sort((a, b) => b.w - a.w).slice(0, 4);
  });
}

// ---------- 7. Pose Library ----------
// Lưu/tải pose tùy chỉnh: snapshot = vị trí mọi khớp (JSON-able).
// Preset có sẵn: T / A / Rest (qua normalizeToPose) + 14 tư thế Test Rig
// (qua role rotations, xem js/testrig-measure.js POSES).
export function snapshotPose(joints) {
  return { version: 1, savedAt: new Date().toISOString(), joints: joints.map((j) => ({ name: j.name, position: [...j.position] })) };
}
export function applySnapshotPose(joints, snapshot) {
  const snap = new Map((snapshot.joints || []).map((j) => [j.name, j.position]));
  const out = cloneJoints(joints);
  let applied = 0, missing = [];
  for (const j of out) {
    if (snap.has(j.name)) { j.position = [...snap.get(j.name)]; applied++; }
    else missing.push(j.name);
  }
  return { joints: out, applied, missing };
}
export function savePoseFile(name, joints) {
  return JSON.stringify({ ...snapshotPose(joints), name }, null, 2);
}
export function loadPoseFile(jsonText) {
  let obj;
  try { obj = JSON.parse(jsonText); } catch (e) { return { ok: false, error: `JSON lỗi: ${e.message}` }; }
  if (!obj || !Array.isArray(obj.joints) || !obj.joints.length) return { ok: false, error: 'File pose không có mảng joints.' };
  for (const j of obj.joints) {
    if (typeof j.name !== 'string' || !Array.isArray(j.position) || j.position.length !== 3 || j.position.some((v) => !Number.isFinite(v))) {
      return { ok: false, error: `Khớp pose không hợp lệ: ${j.name || '?'}.` };
    }
  }
  return { ok: true, name: obj.name || 'pose', snapshot: obj };
}
// Áp 1 tư thế Test Rig (role rotations) lên vị trí các khớp: xoay mỗi
// khớp quanh pivot của bone trong poseJoints.
export function applyRolePoseToJoints(joints, roleRots, jointPositions, mapping) {
  const { poseJoints, missingRole } = poseJointsFromRoles(roleRots, jointPositions, mapping || null);
  if (!poseJoints) return { joints: cloneJoints(joints), ok: false, reason: `missing bone for role ${missingRole}` };
  const out = joints.map((j) => {
    const pj = poseJoints[j.name];
    if (!pj) return { ...j, position: [...j.position] };
    // Xoay vị trí khớp quanh pivot (pj.pos) — dùng applyPosePoint qua
    // poseSamples với weight 1 cho chính khớp đó.
    const posed = poseSamples([{ pos: [...j.position], weights: [{ jointKey: j.name, w: 1 }] }], poseJoints)[0];
    return { ...j, position: posed };
  });
  return { joints: out, ok: true, rotated: Object.keys(poseJoints) };
}
// Mirror pose trái ↔ phải: lật x qua centerX + đổi tên _L ↔ _R.
export function mirrorPoseJoints(joints, centerX = 0) {
  const swapName = (name) => {
    const m = name.match(/^(.*)_(L|R)$/);
    if (m) return `${m[1]}_${m[2] === 'L' ? 'R' : 'L'}`;
    if (name.startsWith('Left')) return 'Right' + name.slice(4);
    if (name.startsWith('Right')) return 'Left' + name.slice(5);
    return name;
  };
  const out = joints.map((j) => ({
    ...j, name: swapName(j.name),
    position: [2 * centerX - j.position[0], j.position[1], j.position[2]],
  }));
  return { joints: out, mirrored: joints.length };
}
// Preset T/A/Rest qua normalizeToPose (đo góc tay trước/sau).
export function posePresetTPose(joints, targetDeg = 90) {
  const r = normalizeToPose(joints, targetDeg);
  if (r.error) return { joints: cloneJoints(joints), ok: false, reason: r.error };
  return { joints: r.joints, ok: true, before: r.before, after: r.after, targetDeg };
}

// ---------- 8. Animation Layers ----------
// Lớp additive: cộng giá trị xoay của layer lên clip gốc (cùng bone +
// axis + unit deg), trọng số weight 0..1. Layer được time-stretch về
// đúng độ dài clip gốc (sample theo u = t / base.duration) để vòng lặp
// giữ seam chính xác: layered(duration) = layered(0).
// Sample 1 track tại thời gian t (nội suy tuyến tính giữa 2 keyframe).
function sampleTrackAt(track, t) {
  const times = track.times, values = track.values;
  if (!times.length) return 0;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  for (let i = 0; i + 1 < times.length; i++) {
    if (t >= times[i] && t <= times[i + 1]) {
      const f = (t - times[i]) / Math.max(times[i + 1] - times[i], 1e-9);
      return values[i] + (values[i + 1] - values[i]) * f;
    }
  }
  return values[values.length - 1];
}
export function applyAdditiveLayer(baseClip, layerClip, weight = 1) {
  const w = clamp(weight, 0, 1);
  const baseDur = baseClip.duration || 1;
  const layerByBone = new Map(layerClip.tracks.map((t) => [`${t.bone}|${t.axis}|${t.unit || 'deg'}`, t]));
  // Giá trị layer tại thời gian gốc t: stretch layer về độ dài clip gốc
  // (t_layer = t / baseDur * layerDur) rồi nội suy — seam giữ chính xác.
  const layerValueAt = (lt, t) => {
    const layerDur = (lt.times.length ? lt.times[lt.times.length - 1] : 0) || layerClip.duration || baseDur;
    return sampleTrackAt(lt, (t / baseDur) * layerDur);
  };
  const tracks = baseClip.tracks.map((t) => {
    const lt = layerByBone.get(`${t.bone}|${t.axis}|${t.unit || 'deg'}`);
    if (!lt || (t.unit || 'deg') !== 'deg') return { ...t, values: [...t.values] };
    const values = t.values.map((v, i) => v + layerValueAt(lt, t.times[i]) * w);
    return { ...t, values };
  });
  // Bone chỉ có ở layer (không có ở base): resample về đúng timeline gốc.
  for (const lt of layerClip.tracks) {
    const key = `${lt.bone}|${lt.axis}|${lt.unit || 'deg'}`;
    if (!baseClip.tracks.some((t) => `${t.bone}|${t.axis}|${t.unit || 'deg'}` === key)) {
      if ((lt.unit || 'deg') === 'deg') {
        const baseTimes = baseClip.tracks[0] ? baseClip.tracks[0].times : lt.times;
        tracks.push({ ...lt, times: [...baseTimes], values: baseTimes.map((t) => layerValueAt(lt, t) * w) });
      }
    }
  }
  return { ...baseClip, id: `${baseClip.id}+${layerClip.id}`, name: `${baseClip.name} + ${layerClip.name} (additive ${Math.round(w * 100)}%)`, tracks, layered: true };
}
export function measureLayerDeviation(baseClip, layeredClip) {
  const baseByBone = new Map(baseClip.tracks.map((t) => [`${t.bone}|${t.axis}`, t]));
  let maxDev = 0, meanSum = 0, count = 0;
  for (const t of layeredClip.tracks) {
    const b = baseByBone.get(`${t.bone}|${t.axis}`);
    if (!b || (t.unit || 'deg') !== 'deg') continue;
    const n = Math.min(t.values.length, b.values.length);
    for (let i = 0; i < n; i++) {
      const d = Math.abs(t.values[i] - b.values[i]);
      if (d > maxDev) maxDev = d;
      meanSum += d; count++;
    }
  }
  return { maxDevDeg: maxDev, meanDevDeg: count ? meanSum / count : 0, frames: count };
}
// Đo 1 clip procedural thật (từ data/packs.json + KIND_TRACKS).
export function measureProceduralLayer(baseClipDef, layerClipDef, weight = 1) {
  const base = generateProceduralClip(baseClipDef);
  const layer = generateProceduralClip(layerClipDef);
  const layered = applyAdditiveLayer(base, layer, weight);
  return { base, layer, layered, deviation: measureLayerDeviation(base, layered) };
}

// ---------- 9. Root Motion ----------
// Trích quãng đường / tốc độ / hướng từ track hips (x/z) của clip.
// Clip procedural của clone đi tại chỗ (hips chỉ có Y-bob) → distance 0
// là ĐO THẬT, không phải lỗi. Clip có root track thật mới đo được ≠ 0.
export function extractRootMotion(procClip) {
  const tx = (procClip.tracks || []).find((t) => t.bone === 'hips' && t.axis === 'x' && t.unit === 'm');
  const tz = (procClip.tracks || []).find((t) => t.bone === 'hips' && t.axis === 'z' && t.unit === 'm');
  if (!tx && !tz) {
    return { distance: 0, meanSpeed: 0, headingDeg: null, hasRootTrack: false, note: 'Clip đi tại chỗ (hips chỉ có Y-bob) — không có root motion để trích. Clip mocap/BVH có hips x/z mới đo được.' };
  }
  const xs = tx ? tx.values : tx;
  const zs = tz ? tz.values : tz;
  const n = Math.max(xs ? xs.length : 0, zs ? zs.length : 0);
  if (!n) return { distance: 0, meanSpeed: 0, headingDeg: null, hasRootTrack: false, note: 'Track hips rỗng.' };
  let dist = 0;
  for (let i = 1; i < n; i++) {
    const dx = (xs ? xs[i] - xs[i - 1] : 0) || 0;
    const dz = (zs ? zs[i] - zs[i - 1] : 0) || 0;
    dist += Math.hypot(dx, dz);
  }
  const netX = xs ? xs[n - 1] - xs[0] : 0;
  const netZ = zs ? zs[n - 1] - zs[0] : 0;
  const duration = procClip.duration || 1;
  return {
    distance: +dist.toFixed(4), meanSpeed: +(dist / duration).toFixed(4),
    headingDeg: (netX || netZ) ? +(Math.atan2(netX, netZ) * 180 / Math.PI).toFixed(1) : null,
    hasRootTrack: true, netX: +netX.toFixed(4), netZ: +netZ.toFixed(4),
    note: null,
  };
}

// ---------- 10. Preset tỷ lệ cơ thể ----------
// Đo tỷ lệ đầu/thân từ mesh: đầu được xấp xỉ bằng khối cầu — tâm khối
// đầu = trung bình y của các đỉnh trên 0.87H, chiều cao đầu ≈ 2 ×
// (đỉnh đầu − tâm khối). Trên mesh áo choàng, dải ngang cổ không thắt
// lại được (tay áo + vai rộng che mất cổ) nên không đo cằm trực tiếp;
// đây là heuristic, ghi rõ trong UI để user tự chọn preset nếu cần.
export function measureBodyRatio(positions, height) {
  const H = height || 1;
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const y = positions[i + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  let sum = 0, count = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const y = positions[i + 1];
    if ((y - minY) / H > 0.87) { sum += y; count++; }
  }
  if (!count) return { headRatio: null, headHeight: null, reason: 'no vertices above 0.87H' };
  const headCenterY = sum / count;
  const headHeight = 2 * (maxY - headCenterY);
  return { headRatio: headHeight / H, headHeight, headCenterY, headCount: count, totalHeight: maxY - minY };
}
export const BODY_PRESETS = {
  chibi: { id: 'chibi', label: 'Chibi đầu to', headRatio: 0.19, profileId: 'basic35', fingerCount: 0, headScale: 1.3, note: 'Đầu ~19% chiều cao — khớp đầu/cổ đặt rộng, không ngón riêng.' },
  child: { id: 'child', label: 'Trẻ em', headRatio: 0.16, profileId: 'basic35', fingerCount: 3, headScale: 1.15, note: 'Đầu ~16% — tay chân ngắn, 3 ngón.' },
  standard: { id: 'standard', label: 'Người thường', headRatio: 0.13, profileId: 'standard64', fingerCount: 5, headScale: 1, note: 'Đầu ~13% — Standard 64 đầy đủ.' },
  tall: { id: 'tall', label: 'Cao gầy', headRatio: 0.11, profileId: 'advanced133', fingerCount: 5, headScale: 0.9, note: 'Đầu ~11%, chân tay dài — Advanced 133, nhiều đốt sống.' },
};
export function suggestBodyPreset(headRatio) {
  if (headRatio == null) return { preset: null, reason: 'không đo được tỷ lệ đầu' };
  if (headRatio >= 0.175) return { preset: 'chibi', distance: Math.abs(headRatio - 0.19) };
  if (headRatio >= 0.145) return { preset: 'child', distance: Math.abs(headRatio - 0.16) };
  if (headRatio >= 0.12) return { preset: 'standard', distance: Math.abs(headRatio - 0.13) };
  return { preset: 'tall', distance: Math.abs(headRatio - 0.11) };
}
// Áp preset lên rig: giãn/thu các khớp đầu quanh cổ theo headScale.
// Đo lại tỷ lệ đầu trên rig: (Head.y − Neck.y) × 2 / height.
export function applyBodyPreset(joints, presetId, height = 1) {
  const preset = BODY_PRESETS[presetId];
  if (!preset) return { joints: cloneJoints(joints), ok: false, reason: 'unknown body preset: ' + presetId };
  const neck = joints.find((j) => /Neck/.test(j.name));
  const head = joints.find((j) => j.name === 'Head');
  const before = head && neck ? ((head.position[1] - neck.position[1]) * 2) / height : null;
  const out = cloneJoints(joints);
  if (neck) {
    for (const j of out) {
      if (/Head|Jaw|Eye|Brow|Cheek|Mouth|Tongue|Eyelid/.test(j.name)) {
        j.position = add(neck.position, scale(sub(j.position, neck.position), preset.headScale));
      }
    }
  }
  const headAfter = out.find((j) => j.name === 'Head');
  const after = headAfter && neck ? ((headAfter.position[1] - neck.position[1]) * 2) / height : null;
  return { joints: out, ok: true, preset: presetId, label: preset.label, headRatioBefore: before, headRatioAfter: after, headScale: preset.headScale, profileId: preset.profileId, fingerCount: preset.fingerCount };
}

// ---------- 11. Facial ước lượng ----------
// AccuRIG THẬT KHÔNG CÓ facial rig / blendshape — mục này chỉ thêm xương
// hàm + mắt ƯỚC LƯỢNG từ hình học (ghi rõ "estimated" trong UI + docs).
// Biểu cảm thật (cười, chớp mắt, nói) phải làm trong DCC / Character
// Creator. Xương ước lượng chỉ giúp neo blendshape sau này, không tự
// tạo được biểu cảm.
export function estimateFacialBones(joints, positions, height) {
  const H = height || 1;
  const byName = new Map(joints.map((j) => [j.name, j]));
  const head = byName.get('Head');
  if (!head) return { joints: cloneJoints(joints), ok: false, reason: 'no Head joint', bones: [] };
  // Mắt: đỉnh ở vùng đầu (y 0.88–0.95H), tách trái/phải theo x.
  let eyeL = null, eyeR = null, jawY = null;
  const eyeBand = [];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    const yF = y / H;
    if (yF >= 0.88 && yF <= 0.95 && z > 0) eyeBand.push([x, y, z]);
    if (yF >= 0.82 && yF <= 0.88) jawY = jawY == null ? y : Math.min(jawY, y);
  }
  const leftEyes = eyeBand.filter((v) => v[0] > 0);
  const rightEyes = eyeBand.filter((v) => v[0] < 0);
  const avg = (vs) => (vs.length ? [mean(vs.map((v) => v[0])), mean(vs.map((v) => v[1])), mean(vs.map((v) => v[2]))] : null);
  eyeL = avg(leftEyes); eyeR = avg(rightEyes);
  const out = cloneJoints(joints);
  const bones = [];
  const addBone = (name, pos) => {
    if (!pos || out.some((j) => j.name === name)) return;
    out.push({ name, parent: 'Head', position: [...pos], estimated: true });
    bones.push({ name, position: [...pos], confidence: 'estimated' });
  };
  // Fallback theo tỷ lệ nếu không tách được mắt từ mesh.
  const eyeY = head.position[1] + 0.02 * H;
  const eyeZ = head.position[2] + 0.03 * H;
  addBone('Eye_L', eyeL || [0.03 * H, eyeY, eyeZ]);
  addBone('Eye_R', eyeR || [-0.03 * H, eyeY, eyeZ]);
  addBone('Jaw', [head.position[0], jawY != null ? jawY : head.position[1] - 0.06 * H, head.position[2] + 0.01 * H]);
  return {
    joints: out, ok: true, bones,
    note: 'Xương facial ƯỚC LƯỢNG từ hình học — AccuRIG thật không có facial rig/blendshape. Biểu cảm thật phải làm trong DCC.',
  };
}

// ---------- 12. Retarget so sánh song song ----------
// Áp cùng 1 clip (role rotations) lên rig AccuRIG (64 xương) và rig
// Mixamo (21 xương), đo độ lệch góc khớp từng vai trò chung: góc quay
// của đoạn xương (cha → con) sau khi pose, so 2 rig.
export function compareRetarget(roleRots, rigA, rigB) {
  const posA = {}, posB = {};
  rigA.joints.forEach((j) => { posA[j.name] = j.position; });
  rigB.joints.forEach((j) => { posB[j.name] = j.position; });
  const mapA = autoMap(rigA.joints.map((j) => j.name)).map;
  const mapB = autoMap(rigB.joints.map((j) => j.name)).map;
  const childOf = (joints, name) => joints.find((j) => j.parent === name);
  const perRole = [];
  for (const rr of roleRots) {
    const boneA = resolveBone(rr.role, posA, mapA);
    const boneB = resolveBone(rr.role, posB, mapB);
    if (!boneA || !boneB) { perRole.push({ role: rr.role, devDeg: null, reason: 'role missing on one rig' }); continue; }
    const childA = childOf(rigA.joints, boneA), childB = childOf(rigB.joints, boneB);
    if (!childA || !childB) { perRole.push({ role: rr.role, devDeg: null, reason: 'no child bone' }); continue; }
    const angleOf = (pos, bone, child) => {
      const rest = sub(pos[child.name], pos[bone]);
      // Xoay đoạn xương quanh pivot (vị trí bone) theo góc của clip.
      const ang = (rr.angleDeg * Math.PI) / 180;
      const rotated = rotVec(rest, rr.axis, ang);
      const restAng = Math.atan2(rest[1], Math.hypot(rest[0], rest[2])) * 180 / Math.PI;
      const rotAng = Math.atan2(rotated[1], Math.hypot(rotated[0], rotated[2])) * 180 / Math.PI;
      return rotAng - restAng;
    };
    const aA = angleOf(posA, boneA, childA);
    const aB = angleOf(posB, boneB, childB);
    perRole.push({ role: rr.role, boneA, boneB, devDeg: +Math.abs(aA - aB).toFixed(2), angleA: +aA.toFixed(2), angleB: +aB.toFixed(2) });
  }
  const devs = perRole.map((r) => r.devDeg).filter((v) => v != null);
  return {
    perRole,
    compared: devs.length,
    maxDevDeg: devs.length ? Math.max(...devs) : null,
    meanDevDeg: devs.length ? +(mean(devs)).toFixed(2) : null,
  };
}

// ---------- 13. Rig Report Card ----------
// 1 trang báo cáo tổng hợp (object + JSON để tải). Không tự bịa số:
// field nào không đo được thì null + ghi rõ.
export function buildReportCard(data = {}) {
  const card = {
    version: 1, app: 'Demo-Game3D Basic AccuRIG — Rig Report Card',
    generatedAt: new Date().toISOString(),
    file: data.fileName || null,
    bones: data.jointCount ?? null,
    vertices: data.vertCount ?? null,
    triangles: data.triCount ?? null,
    profile: data.profileId || null,
    fingerCount: data.fingerCount ?? null,
    testRig: data.testRig ? { score: data.testRig.score ?? null, poses: data.testRig.poses || null, passed: (data.testRig.score ?? 0) >= 70 } : null,
    extreme: data.extreme ? { passed: data.extreme.passed ?? null, total: data.extreme.total ?? null, score: data.extreme.score ?? null } : null,
    mapping: data.mapping ? { mapped: data.mapping.mapped ?? null, total: data.mapping.total ?? 23 } : null,
    health: data.health ? { issues: data.health.issues ?? null, score: data.health.score ?? null } : null,
    exportSize: data.exportSizeBytes ?? null,
    stepTimesMs: data.stepTimesMs || {},
    notes: data.notes || [],
  };
  return { card, json: JSON.stringify(card, null, 2) };
}

// ---------- 14. Kiểm tra toàn diện (1 lần bấm) ----------
// Sau Auto-Rig: chạy Test Rig + extreme + mapping + health trong 1 lần,
// trả về 1 bảng kết quả duy nhất. input: {positions, indices, height,
// jointPositions, mapping, weightFor, joints}.
export function runComprehensiveCheck(input) {
  const rows = [];
  const out = { rows };
  const t0 = Date.now();
  // 1. Test Rig (5-category score + 14 poses). Cần input.segments (hoặc
  // skinJoints/skinWeights) — measureTestRig không nhận weightFor function.
  try {
    if (!input.segments && !(input.skinJoints && input.skinWeights)) {
      rows.push({ id: 'testrig', label: 'Test Rig (điểm / tư thế)', value: 'Không đo được (thiếu segments/skin)', passed: false });
    } else {
      const tr = measureTestRig(input);
      const scored = scoreTestRig(tr);
      rows.push({ id: 'testrig', label: 'Test Rig (điểm / tư thế)', value: `${scored.score}/100 · ${tr.poseChecks ? `${tr.poseChecks.passed}/${tr.poseChecks.total}` : '—'} tư thế`, passed: scored.score >= 70, ms: Date.now() - t0 });
      out.testRig = { score: scored.score, poses: tr.poseChecks ? `${tr.poseChecks.passed}/${tr.poseChecks.total}` : null };
    }
  } catch (e) {
    rows.push({ id: 'testrig', label: 'Test Rig', value: 'Lỗi: ' + (e.message || e), passed: false });
  }
  // 2. Extreme poses.
  try {
    const ex = runExtremeSuite(input, { cap: 1500 });
    rows.push({ id: 'extreme', label: 'Tư thế cực đoan', value: `${ex.passed}/${ex.total} đạt (điểm ${ex.score})`, passed: ex.passed >= 4, ms: Date.now() - t0 });
    out.extreme = { passed: ex.passed, total: ex.total, score: ex.score };
  } catch (e) {
    rows.push({ id: 'extreme', label: 'Tư thế cực đoan', value: 'Lỗi: ' + (e.message || e), passed: false });
  }
  // 3. Mapping.
  try {
    const m = input.mapping || {};
    const mapped = Object.values(m).filter(Boolean).length;
    rows.push({ id: 'mapping', label: 'Mapping vai trò', value: `${mapped}/23 vai trò`, passed: mapped >= 19 });
  } catch (e) {
    rows.push({ id: 'mapping', label: 'Mapping vai trò', value: 'Lỗi: ' + (e.message || e), passed: false });
  }
  // 4. Health.
  try {
    // diagnoseRig returns {issues, counts, score} — NOT an array (found
    // live: `issues.filter` threw "not a function" and the health row
    // always reported an error instead of the real issue count).
    const diag = diagnoseRig(input.joints || [], input.height || 1);
    const issues = diag.issues || [];
    const high = issues.filter((i) => i.severity === 'High').length;
    rows.push({ id: 'health', label: 'Rig health', value: `${issues.length} vấn đề (${high} High, điểm ${diag.score})`, passed: high === 0, detail: issues.slice(0, 5).map((i) => i.id).join(', ') });
    out.health = { issues: issues.length, high, score: diag.score };
  } catch (e) {
    rows.push({ id: 'health', label: 'Rig health', value: 'Lỗi: ' + (e.message || e), passed: false });
  }
  const passed = rows.filter((r) => r.passed).length;
  return { ...out, passed, total: rows.length, allPass: passed === rows.length, totalMs: Date.now() - t0 };
}

// ---------- 15. Semantic Search mở rộng ----------
// Lọc theo bộ phận cơ thể (arms/legs/whole), thời lượng, phong cách
// (pack: basic/combat/wuxia/daily/attack). Dùng chung searchSemanticClips.
export const CLIP_PARTS = {
  idle: 'whole', walk: 'legs', run: 'legs', jump: 'legs', wave: 'arms', bow: 'whole',
  attack: 'arms', slash: 'arms', thrust: 'arms', jab: 'arms', cross: 'arms', combo: 'whole',
  block: 'arms', parry: 'arms', dodge_roll: 'whole', kick: 'legs', uppercut: 'arms',
  hook: 'arms', spin_attack: 'whole', power_slam: 'arms', lunge_thrust: 'arms',
  double_slash: 'arms', counter: 'whole', finisher: 'whole',
  staff_spin: 'arms', staff_sweep: 'whole', sword_draw: 'arms', flying_kick: 'legs',
  palm_strike: 'arms', qigong_stance: 'whole', drunken_step: 'legs', crane_stance: 'whole',
  tiger_claw: 'arms', whip_kick: 'legs', meditation: 'whole', salute: 'arms',
};
export function clipPart(clip) {
  if (!clip || !clip.kind) return 'whole';
  return CLIP_PARTS[clip.kind] || 'whole';
}
export function searchSemanticClipsFiltered(clips, query, filters = {}) {
  const base = searchSemanticClips(clips, query);
  const part = filters.part || null;
  const style = filters.style || null; // packId
  const minDur = filters.minDuration ?? null;
  const maxDur = filters.maxDuration ?? null;
  const groups = base.groups.map((g) => {
    const clips2 = g.clips.filter((c) => {
      if (part && clipPart(c) !== part) return false;
      if (style && c.packId !== style) return false;
      if (minDur != null && (c.duration == null || c.duration < minDur)) return false;
      if (maxDur != null && (c.duration == null || c.duration > maxDur)) return false;
      return true;
    });
    return { ...g, clips: clips2, filteredOut: g.clips.length - clips2.length };
  }).filter((g) => g.clips.length > 0);
  return { ...base, groups, top: groups[0] || null, filters: { part, style, minDuration: minDur, maxDuration: maxDur } };
}
// 10 câu mẫu mở rộng (5 EN + 5 VI) — dùng cho test.
export const SEMANTIC_SAMPLES_10 = [
  { query: 'running fast', expect: 'run', lang: 'EN' },
  { query: 'sit down and rest', expect: 'sit', lang: 'EN' },
  { query: 'sword fight', expect: 'sword', lang: 'EN' },
  { query: 'dance happily', expect: 'dance', lang: 'EN' },
  { query: 'meditate quietly', expect: 'meditate', lang: 'EN' },
  { query: 'chạy thật nhanh', expect: 'run', lang: 'VI' },
  { query: 'ngồi xuống nghỉ', expect: 'sit', lang: 'VI' },
  { query: 'đánh kiếm', expect: 'sword', lang: 'VI' },
  { query: 'múa vui vẻ', expect: 'dance', lang: 'VI' },
  { query: 'thiền tĩnh tâm', expect: 'meditate', lang: 'VI' },
];
