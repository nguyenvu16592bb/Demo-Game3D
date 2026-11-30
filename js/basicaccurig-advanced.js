// basicaccurig-advanced.js — AccuRIG Nâng cao (Character Creator) cho trang
// Basic AccuRIG (tools/basicaccurig.html). Pure, no DOM, no THREE.
// Tái hiện trong trình duyệt các tính năng chỉ có ở bản AccuRIG tích hợp
// trong Character Creator (theo phân tích của user 2026-11-30):
//   1. Bảng so sánh 2 phiên bản (Miễn phí / CC Nâng cao)
//   2. Selective Rigging (rig chọn lọc hard-surface / soft-mesh)
//      + Optimize/Decimate (edge-collapse xấp xỉ — KHÔNG phải InstaLOD thật)
//   3. Physics & Spring Bones (reuse js/rig-spring.js)
//   4. Force Symmetry (áp đặt xương đối xứng hoàn hảo)
//   5. Hand Rig chuyên sâu: ngón 3/4/5/6, xoay ngón cái, đổi trục xoay,
//      Midpoint Placement (khớp luôn trong khối lưới)
//   6. Pose Offset (sửa lỗi biến dạng + phóng đại kiểu cartoon)
//   7. Twist Bones + Preserve Volume
//   8. Joint Masking (tắt xương chi bị thiếu)
//   9. Semantic Search (rule-based theo từ khóa + từ đồng nghĩa, VI/EN —
//      KHÔNG phải semantic search AI thật)
//  10. Mở rộng checklist chuẩn bị mesh (A-pose 30–45°, Freeze transforms,
//      mặt hướng +Z) — xem js/basicaccurig-prep.js (thêm 3 điểm, 12 → 15).
//
// Mọi số đo đều tính thật từ dữ liệu đầu vào (LBS qua js/testrig-measure.js,
// Bone Heat qua js/auto-weights.js). Không bịa số, không giấu lỗi.

import { decimate } from './lod.js';
import { addSpringChain, estimateSwing } from './rig-spring.js';
import {
  buildSamples, poseSamples, poseJointsFromRoles, resolveBone,
  rotVec, applyPosePoint, jointsInsideList,
} from './testrig-measure.js';
import { measureCollapse, buildCorrectiveKey, applyShapeKeyDeltas } from './basicai-corrective.js';
import { measureExtremePose, EXTREME_POSES } from './basicaccurig-extreme.js';
import { weightForFromSegments } from './rig-autogen.js';
import { applyJointOffset, mirrorName } from './auto-rig-bind.js';

const cloneJoints = (joints) => joints.map((j) => ({ ...j, position: [...j.position] }));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

// ---------- 1. So sánh 2 phiên bản AccuRIG ----------
export const VERSION_FEATURES = [
  { id: 'price', label: 'Chi phí', free: 'Miễn phí (tải từ ActorCore)', cc: 'Trong Character Creator (trả phí)' },
  { id: 'workflow', label: 'Quy trình', free: 'Auto-rig cơ bản 5 bước + xuất FBX', cc: 'Đầy đủ như bản miễn phí + bộ công cụ nâng cao dưới đây' },
  { id: 'selective', label: 'Selective Rigging + Optimize/Decimate', free: 'Không', cc: 'Có — rig riêng hard-surface / soft-mesh, giảm polygon bằng InstaLOD', advancedOnly: true },
  { id: 'spring', label: 'Physics & Spring Bones', free: 'Không', cc: 'Có — lò xo cho tóc, dây áo, phụ kiện lủng lẳng', advancedOnly: true },
  { id: 'symmetry', label: 'Force Symmetry', free: 'Đối xứng thường (mirror marker)', cc: 'Có — áp đặt xương đối xứng hoàn hảo lên model lệch', advancedOnly: true },
  { id: 'hand', label: 'Hand Rig chuyên sâu', free: 'Chọn số ngón 3/4/5, chỉnh marker tay', cc: 'Có — xem riêng bàn tay, xoay ngón cái, đổi trục xoay, Midpoint Placement', advancedOnly: true },
  { id: 'pose-offset', label: 'Pose Offset', free: 'Không', cc: 'Có — sửa lỗi biến dạng ngay (tay xuyên thân, chân không chạm đất…) + phóng đại cartoon', advancedOnly: true },
  { id: 'twist', label: 'Twist Bones + Preserve Volume', free: 'Không (chỉ twist có sẵn của profile)', cc: 'Có — thêm xương xoắn cẳng tay/chân, giữ thể tích khi gập', advancedOnly: true },
  { id: 'masking', label: 'Joint Masking', free: 'Không', cc: 'Có — tắt xương chi bị thiếu (cụt tay/chân, tượng sống, người cây)', advancedOnly: true },
  { id: 'semantic', label: 'Semantic Search (ActorCore Motion)', free: 'Tìm theo từ khóa', cc: 'Có — tìm theo tình huống/cảm xúc, hơn 100 ngôn ngữ (kể cả tiếng Việt)', advancedOnly: true },
  { id: 'facial', label: 'Facial rig / blendshape', free: 'Không', cc: 'Không (làm trong Character Creator / DCC)' },
  { id: 'creature', label: 'Creature / 4 chân', free: 'Không — chỉ humanoid', cc: 'Không — chỉ humanoid' },
];
export function versionCompareRows() { return VERSION_FEATURES.map((r) => ({ ...r })); }

// ---------- 2. Selective Rigging ----------
// Vùng rig theo tên xương (cả 2 kiểu đặt tên: Standard 64 dùng _L/_R,
// Basic 35 dùng Left/Right). Khớp nào không thuộc vùng nào được giữ lại
// chỉ khi là anchor của cây xương (Root/Hips/Spine/Chest) — nếu không,
// rig sẽ đứt cây (tay không còn cha để bám).
export const RIG_REGIONS = [
  { id: 'head', label: 'Đầu + cổ', test: /Head|Neck|Eye|Jaw|Brow|Mouth|Tongue|Eyelid/ },
  { id: 'torso', label: 'Thân', test: /^(Root|Hips|Pelvis|Spine|Chest|UpperChest|CenterOfMass)/ },
  { id: 'armL', label: 'Tay trái', test: /Left|_L$/ },
  { id: 'armR', label: 'Tay phải', test: /Right|_R$/ },
  { id: 'legL', label: 'Chân trái', test: /Left|_L$/ },
  { id: 'legR', label: 'Chân phải', test: /Right|_R$/ },
  { id: 'handL', label: 'Bàn tay trái', test: /Left|_L$/ },
  { id: 'handR', label: 'Bàn tay phải', test: /Right|_R$/ },
];
const ANCHOR_NAMES = new Set(['Root', 'Hips', 'Pelvis', 'Spine', 'Spine01', 'Spine02', 'Spine1', 'Spine2', 'Chest', 'UpperChest', 'CenterOfMass']);
const FINGER_RE = /^(Thumb|Index|Middle|Ring|Pinky|Extra)/;
const ARM_RE = /Shoulder|Clavicle|UpperArm|Arm|ForeArm|Twist/;
const LEG_RE = /UpLeg|Thigh|Leg|Calf|Foot|Toe|Talus|Calcaneus|MidFoot|Ball/;
export function regionOf(name) {
  if (/Head|Neck|Eye|Jaw|Brow|Mouth|Tongue|Eyelid/.test(name)) return 'head';
  if (/^(Root|Hips|Pelvis|Spine|Chest|UpperChest|CenterOfMass)/.test(name)) return 'torso';
  const side = /_L$/.test(name) || /^Left/.test(name) ? 'L' : /_R$/.test(name) || /^Right/.test(name) ? 'R' : null;
  if (!side) return null;
  if (FINGER_RE.test(name) || /Hand/.test(name)) return side === 'L' ? 'handL' : 'handR';
  if (ARM_RE.test(name)) return side === 'L' ? 'armL' : 'armR';
  if (LEG_RE.test(name)) return side === 'L' ? 'legL' : 'legR';
  return null;
}
// selectedIds: mảng id vùng muốn rig (vd ['armL','armR']). Vùng không chọn
// KHÔNG có xương — mesh vùng đó giữ nguyên khi phát clip (không biến dạng).
export function selectRigRegions(joints, selectedIds) {
  const sel = new Set(selectedIds || []);
  const perRegion = RIG_REGIONS.map((r) => ({ id: r.id, label: r.label, before: 0, after: 0 }));
  const byId = new Map(perRegion.map((r) => [r.id, r]));
  const kept = [], removed = [];
  let anchorsKept = 0;
  for (const j of joints) {
    const reg = regionOf(j.name);
    if (reg && byId.has(reg)) byId.get(reg).before++;
    if (ANCHOR_NAMES.has(j.name)) { kept.push({ ...j, position: [...j.position] }); anchorsKept++; continue; }
    if (reg && sel.has(reg)) { kept.push({ ...j, position: [...j.position] }); byId.get(reg).after++; continue; }
    removed.push(j.name);
  }
  return { joints: kept, removed, perRegion, anchorsKept, selected: [...sel] };
}

// ---------- 2b. Optimize / Decimate ----------
// Edge-collapse có sẵn trong repo (js/lod.js) — KHÔNG phải InstaLOD thật
// của Character Creator (InstaLOD là công cụ thương mại, không chạy được
// trong trình duyệt). Trả về mesh đã giảm + số đo để so sánh.
export function optimizeDecimate(positions, indices, targetTris) {
  const beforeTris = indices ? Math.floor(indices.length / 3) : 0;
  const beforeVerts = Math.floor(positions.length / 3);
  const r = decimate(positions, indices, targetTris);
  return {
    positions: Array.from(r.positions), indices: Array.from(r.indices),
    beforeTris, afterTris: r.triangles, beforeVerts, afterVerts: r.vertices,
    collapsed: r.collapsed, keptFraction: r.keptFraction,
    note: 'Edge-collapse xấp xỉ trong trình duyệt — KHÔNG phải InstaLOD thật (Character Creator dùng InstaLOD thương mại).',
  };
}
const ELBOW_POSE = EXTREME_POSES.find((p) => p.id === 'elbow-bend-90');
// Đo độ biến dạng (edge p95 khi gập khuỷu 90°) TRƯỚC và SAU khi decimate —
// decimate tốt thì tris giảm mà p95 không tăng quá ngưỡng 0.5.
export function measureDecimateDeformation(input, segments, targetTris) {
  const before = measureExtremePose(input, ELBOW_POSE, { cap: 1500 });
  const dec = optimizeDecimate(input.positions, input.indices, targetTris);
  const afterInput = {
    ...input,
    positions: dec.positions, indices: dec.indices,
    weightFor: weightForFromSegments(dec.positions, segments),
  };
  const after = measureExtremePose(afterInput, ELBOW_POSE, { cap: 1500 });
  return {
    beforeTris: dec.beforeTris, afterTris: dec.afterTris,
    beforeP95: before.p95, afterP95: after.p95,
    delta: after.p95 != null && before.p95 != null ? after.p95 - before.p95 : null,
    ok: before.p95 != null && after.p95 != null ? after.p95 <= before.p95 + 0.5 : false,
  };
}

// ---------- 3. Physics & Spring Bones ----------
// Gán lò xo cho tóc / dây áo / phụ kiện lủng lẳng (reuse js/rig-spring.js
// — mô phỏng verlet đơn giản, KHÔNG phải mô phỏng vải/tóc thật: không có
// va chạm, không tự giao nhau). Đo độ đung đưa tối đa khi dao động thử
// (biên độ 0.1 m, 2 Hz, 2 s — cùng tham số với test-rig-extra).
export function addPhysicsSpring(joints, anchorName, opts = {}) {
  const r = addSpringChain(joints, anchorName, opts);
  if (r.error) return { joints, spring: null, maxSwing: null, maxSwingDeg: null, error: r.error };
  const swing = estimateSwing(r.spring, opts.amplitude ?? 0.1, opts.freqHz ?? 2, opts.duration ?? 2);
  return {
    joints: r.joints, spring: r.spring,
    maxSwing: swing.maxSwing, maxSwingDeg: swing.maxSwingDeg,
    anchor: anchorName, linkCount: r.spring.joints.length,
  };
}

// ---------- 4. Force Symmetry ----------
// Đo độ lệch trái/phải của các cặp khớp đối xứng (mirror qua x = centerX).
export function measureSymmetryDeviation(joints, centerX = 0) {
  const byName = new Map(joints.map((j) => [j.name, j.position]));
  let maxDev = 0, sum = 0, pairs = 0;
  const worst = [];
  for (const j of joints) {
    const m = mirrorName(j.name);
    if (!m || !byName.has(m)) continue;
    if (j.name > m) continue; // mỗi cặp tính 1 lần
    const a = j.position, b = byName.get(m);
    const mirrored = [2 * centerX - b[0], b[1], b[2]];
    const dev = len(sub(a, mirrored));
    pairs++;
    sum += dev;
    if (dev > maxDev) { maxDev = dev; worst.length = 0; worst.push(j.name, m, +dev.toFixed(4)); }
  }
  return { pairs, maxDev, meanDev: pairs ? sum / pairs : 0, worst };
}
// Áp đặt đối xứng hoàn hảo: mỗi cặp lấy trung bình đã mirror; khớp nằm
// trên trục giữa (|x - centerX| < 1 cm) được snap về đúng centerX.
export function forceSymmetry(joints, centerX = 0) {
  const before = measureSymmetryDeviation(joints, centerX);
  const byName = new Map(joints.map((j) => [j.name, j]));
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const outByName = new Map(out.map((j) => [j.name, j]));
  let snapped = 0;
  for (const j of out) {
    const m = mirrorName(j.name);
    if (m && byName.has(m) && j.name < m) {
      const other = byName.get(m);
      const mirroredOther = [2 * centerX - other.position[0], other.position[1], other.position[2]];
      const avg = [(j.position[0] + mirroredOther[0]) / 2, (j.position[1] + mirroredOther[1]) / 2, (j.position[2] + mirroredOther[2]) / 2];
      j.position = [...avg];
      const o = outByName.get(m);
      o.position = [2 * centerX - avg[0], avg[1], avg[2]];
    } else if (!m && Math.abs(j.position[0] - centerX) < 0.01) {
      j.position[0] = centerX;
      snapped++;
    }
  }
  const after = measureSymmetryDeviation(out, centerX);
  return { joints: out, before, after, pairs: before.pairs, snappedCenter: snapped };
}

// ---------- 5. Hand Rig chuyên sâu ----------
// Ngón 3/4/5/6 (mở rộng từ filterFingerJoints 0/3/5 có sẵn): 4 = bỏ Pinky,
// 6 = thêm ngón phụ Extra giữa Ring và Pinky (tên Extra01/Extra02_L/R,
// parent = bàn tay). Trả về joints mới + danh sách bỏ/thêm.
const FINGER_STD_RE = /^(Thumb|Index|Middle|Ring|Pinky|Extra)/;
const FINGER_BASIC_RE = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)/;
function fingerOf(name) {
  let m = name.match(FINGER_STD_RE);
  if (m) return m[1];
  m = name.match(FINGER_BASIC_RE);
  if (m) return m[2];
  return null;
}
export function filterFingersExtended(joints, count = 5) {
  const keep4 = new Set(['Thumb', 'Index', 'Middle', 'Ring']);
  const keep3 = new Set(['Thumb', 'Index', 'Middle']);
  const removed = [];
  let kept = joints.filter((j) => {
    const f = fingerOf(j.name);
    if (!f) return true;
    if (count === 0) { removed.push(j.name); return false; }
    if (count >= 5) return true;
    const keep = count === 4 ? keep4 : keep3;
    if (!keep.has(f)) { removed.push(j.name); return false; }
    return true;
  });
  const added = [];
  if (count === 6) {
    // Ngón phụ Extra: đặt giữa Ring và Pinky, cùng mặt phẳng quạt ngón.
    for (const side of ['L', 'R']) {
      const hand = kept.find((j) => j.name === `Hand_${side}`) || kept.find((j) => j.name === (side === 'L' ? 'LeftHand' : 'RightHand'));
      const ring1 = kept.find((j) => j.name === `Ring01_${side}`);
      const pinky1 = kept.find((j) => j.name === `Pinky01_${side}`);
      const ring2 = kept.find((j) => j.name === `Ring02_${side}`);
      const pinky2 = kept.find((j) => j.name === `Pinky02_${side}`);
      const mid = (a, b) => (a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] : null);
      const p1 = mid(ring1?.position, pinky1?.position);
      const p2 = mid(ring2?.position, pinky2?.position);
      if (p1 && p2 && hand) {
        kept = [...kept,
          { name: `Extra01_${side}`, parent: hand.name, position: [...p1] },
          { name: `Extra02_${side}`, parent: `Extra01_${side}`, position: [...p2] }];
        added.push(`Extra01_${side}`, `Extra02_${side}`);
      }
    }
  }
  return { joints: kept, removed, added, count };
}
// Xoay ngón cái quanh trục cổ tay → gốc ngón cái, tránh rách màng da khi
// ngón cái bẻ quá xa. Xoay toàn bộ chain ngón cái (Thumb01/02/03 + Tip).
export function rotateThumb(joints, side, angleDeg) {
  const suffix = side === 'R' ? '_R' : '_L';
  const base = joints.find((j) => j.name === `Thumb01${suffix}`) || joints.find((j) => j.name === (side === 'R' ? 'RightHandThumb1' : 'LeftHandThumb1'));
  const wrist = joints.find((j) => j.name === `Hand${suffix}`) || joints.find((j) => j.name === (side === 'R' ? 'RightHand' : 'LeftHand'));
  if (!base || !wrist) return { joints: cloneJoints(joints), rotated: [], reason: 'no thumb/wrist joint' };
  const axis = norm(sub(base.position, wrist.position));
  const ang = (angleDeg * Math.PI) / 180;
  const rotated = [];
  const out = joints.map((j) => {
    const isThumbStd = /^Thumb/.test(j.name) && j.name.endsWith(suffix);
    const isThumbBasic = new RegExp(`^${side === 'R' ? 'Right' : 'Left'}HandThumb`).test(j.name);
    if (!isThumbStd && !isThumbBasic) return { ...j, position: [...j.position] };
    const rel = sub(j.position, base.position);
    const rr = rotVec(rel, axis, ang);
    rotated.push(j.name);
    return { ...j, position: add(base.position, rr) };
  });
  return { joints: out, rotated, angleDeg, axis };
}
// Đổi trục xoay của 1 khớp (metadata `axis` để trình chỉnh marker dùng).
export function setJointAxis(joints, name, axis) {
  const out = joints.map((j) => ({ ...j, position: [...j.position] }));
  const t = out.find((j) => j.name === name);
  if (!t) return { joints: out, ok: false, reason: 'joint not found: ' + name };
  t.axis = [...axis];
  return { joints: out, ok: true, name, axis: [...axis] };
}
// Midpoint Placement: khớp lòi ra ngoài mesh được kéo về tâm của 16 đỉnh
// gần nhất (tâm khối — nằm trong lưới), rồi nếu vẫn lòi thì kéo thêm 20%
// về tâm mesh. Đo lại bằng ray-cast (jointsInsideList) sau khi sửa.
export function midpointPlace(joints, positions, indices, opts = {}) {
  const k = opts.neighbors ?? 16;
  const jointPos = {};
  joints.forEach((j) => { jointPos[j.name] = j.position; });
  const beforeList = jointsInsideList(positions, indices, jointPos);
  const outsideBefore = beforeList.filter((r) => r.inside === false).map((r) => r.name);
  if (!outsideBefore.length) return { joints: cloneJoints(joints), moved: [], outsideBefore: 0, outsideAfter: 0 };
  const n = Math.floor(positions.length / 3);
  const stride = Math.max(1, Math.floor(n / 20000));
  const verts = [];
  for (let vi = 0; vi < n; vi += stride) verts.push([positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]]);
  const centroid = [mean(verts.map((v) => v[0])), mean(verts.map((v) => v[1])), mean(verts.map((v) => v[2]))];
  const out = cloneJoints(joints);
  const moved = [];
  const outsideSet = new Set(outsideBefore);
  for (const j of out) {
    if (!outsideSet.has(j.name)) continue;
    const from = [...j.position];
    const scored = verts.map((v) => ({ v, d: len(sub(v, j.position)) }));
    scored.sort((a, b) => a.d - b.d);
    const near = scored.slice(0, k).map((s) => s.v);
    const surface = [mean(near.map((v) => v[0])), mean(near.map((v) => v[1])), mean(near.map((v) => v[2]))];
    // Tâm của 16 đỉnh gần nhất nằm NGAY TRÊN mặt lưới — kéo thêm 15% về
    // tâm mesh để khớp nằm rõ ràng BÊN TRONG (ray-cast từ đúng mặt lưới
    // là mơ hồ: jitter 0.1–0.3 mm có thể lật parity).
    j.position = lerp(surface, centroid, 0.15);
    moved.push({ name: j.name, from, to: [...j.position] });
  }
  const afterPos = {};
  out.forEach((j) => { afterPos[j.name] = j.position; });
  let afterList = jointsInsideList(positions, indices, afterPos);
  let stillOut = afterList.filter((r) => r.inside === false).map((r) => r.name);
  if (stillOut.length) {
    // Lượt 2: kéo 40% về tâm mesh rồi đo lại 1 lần.
    const stillSet = new Set(stillOut);
    for (const j of out) if (stillSet.has(j.name)) j.position = lerp(j.position, centroid, 0.4);
    const pos2 = {};
    out.forEach((j) => { pos2[j.name] = j.position; });
    afterList = jointsInsideList(positions, indices, pos2);
    stillOut = afterList.filter((r) => r.inside === false).map((r) => r.name);
  }
  return { joints: out, moved, outsideBefore: outsideBefore.length, outsideAfter: stillOut.length, stillOutside: stillOut };
}

// ---------- 6. Pose Offset ----------
// Áp độ lệch tư thế (delta xyz từng khớp) để sửa lỗi biến dạng ngay mà
// không cần rig lại. `exaggerate` là hệ số phóng đại kiểu cartoon (>1 =
// phóng đại, <1 = thu nhỏ). Trả về joints mới + danh sách đã lệch.
export function applyPoseOffset(joints, offsets, exaggerate = 1) {
  const out = cloneJoints(joints);
  const applied = [];
  for (const j of out) {
    const d = offsets[j.name];
    if (!d) continue;
    j.position = [j.position[0] + d[0] * exaggerate, j.position[1] + d[1] * exaggerate, j.position[2] + d[2] * exaggerate];
    applied.push({ name: j.name, delta: [d[0] * exaggerate, d[1] * exaggerate, d[2] * exaggerate] });
  }
  return { joints: out, applied, exaggerate };
}
// Phóng đại toàn bộ tư thế kiểu cartoon: giãn mọi khớp ra khỏi Hips theo
// hệ số factor (factor 1 = không đổi). Dùng cho nhân vật chibi đầu to /
// vai rộng quá khổ.
export function exaggeratePose(joints, factor = 1.2, centerName = 'Hips') {
  const c = joints.find((j) => j.name === centerName) || joints.find((j) => j.name === 'Root') || joints[0];
  if (!c) return { joints: cloneJoints(joints), factor, center: null };
  const out = joints.map((j) => {
    if (j.name === c.name) return { ...j, position: [...j.position] };
    return { ...j, position: add(c.position, scale(sub(j.position, c.position), factor)) };
  });
  return { joints: out, factor, center: c.name };
}
// Đo chân lơ lửng: bàn chân thấp nhất cách mặt đất (meshMinY) bao xa.
export function measureFootGap(joints, meshMinY = 0) {
  const feet = joints.filter((j) => /Foot|Toe|Ball|Heel/.test(j.name));
  if (!feet.length) return { gap: null, foot: null, reason: 'no foot joints' };
  let lowest = feet[0];
  for (const f of feet) if (f.position[1] < lowest.position[1]) lowest = f;
  return { gap: lowest.position[1] - meshMinY, foot: lowest.name, footY: lowest.position[1], groundY: meshMinY };
}
// Sửa chân không chạm đất: hạ toàn bộ rig xuống đúng bằng khoảng hở.
export function fixFootGround(joints, meshMinY = 0) {
  const m = measureFootGap(joints, meshMinY);
  if (m.gap == null) return { joints: cloneJoints(joints), gapBefore: null, gapAfter: null, reason: m.reason };
  if (m.gap <= 0.001) return { joints: cloneJoints(joints), gapBefore: m.gap, gapAfter: m.gap, shifted: 0 };
  const out = joints.map((j) => ({ ...j, position: [j.position[0], j.position[1] - m.gap, j.position[2]] }));
  const after = measureFootGap(out, meshMinY);
  return { joints: out, gapBefore: m.gap, gapAfter: after.gap, shifted: -m.gap };
}

// ---------- 7. Twist Bones + Preserve Volume ----------
// Thêm xương xoắn cẳng tay/cẳng chân ở giữa thân xương (chỉ thêm chỗ nào
// thiếu — Standard 64 đã có sẵn 8 twist, Basic 35 không có cái nào).
const TWIST_SPECS = [
  { name: 'UpperArmTwist', parent: 'UpperArm', child: 'ForeArm' },
  { name: 'ForeArmTwist', parent: 'ForeArm', child: 'Hand' },
  { name: 'ThighTwist', parent: 'Thigh', child: 'Calf' },
  { name: 'CalfTwist', parent: 'Calf', child: 'Foot' },
];
const TWIST_NAME = {
  UpperArmTwist: (s) => `UpperArmTwist_${s}`, ForeArmTwist: (s) => `ForeArmTwist_${s}`,
  ThighTwist: (s) => `ThighTwist_${s}`, CalfTwist: (s) => `CalfTwist_${s}`,
};
const BASIC_PARENT = {
  UpperArmTwist: (s) => (s === 'L' ? 'LeftArm' : 'RightArm'),
  ForeArmTwist: (s) => (s === 'L' ? 'LeftForeArm' : 'RightForeArm'),
  ThighTwist: (s) => (s === 'L' ? 'LeftUpLeg' : 'RightUpLeg'),
  CalfTwist: (s) => (s === 'L' ? 'LeftLeg' : 'RightLeg'),
};
const BASIC_CHILD = {
  UpperArmTwist: (s) => (s === 'L' ? 'LeftForeArm' : 'RightForeArm'),
  ForeArmTwist: (s) => (s === 'L' ? 'LeftHand' : 'RightHand'),
  ThighTwist: (s) => (s === 'L' ? 'LeftLeg' : 'RightLeg'),
  CalfTwist: (s) => (s === 'L' ? 'LeftFoot' : 'RightFoot'),
};
export function addTwistBones(joints) {
  const names = new Set(joints.map((j) => j.name));
  const byName = new Map(joints.map((j) => [j.name, j]));
  const out = cloneJoints(joints);
  const added = [];
  const std = names.has('UpperArm_L'); // tên kiểu Standard 64 (_L/_R)
  for (const side of ['L', 'R']) {
    for (const spec of TWIST_SPECS) {
      const tName = std ? TWIST_NAME[spec.name](side) : `${spec.name}_${side}`;
      if (names.has(tName)) continue;
      const pName = std ? `${spec.parent}_${side}` : BASIC_PARENT[spec.name](side);
      const cName = std ? `${spec.child}_${side}` : BASIC_CHILD[spec.name](side);
      const p = byName.get(pName), c = byName.get(cName);
      if (!p || !c) continue;
      out.push({ name: tName, parent: pName, position: lerp(p.position, c.position, 0.5) });
      names.add(tName);
      added.push(tName);
    }
  }
  return { joints: out, added, alreadyHad: joints.length ? (out.length - joints.length === 0) : false };
}
// Đo độ xẹp vùng cổ tay khi xoay cổ tay 90° quanh trục cẳng tay.
// p95 = độ bất ổn định của đỉnh kề trong vùng cổ tay (bán kính 0.12H).
// Cơ chế twist: khi có xương xoắn, nó xoay 45° (nửa góc cổ tay) nên lực
// xoắn được chia đôi qua 2 lần chuyển tiếp thay vì dồn 1 chỗ.
function zoneInstability(samples, posed, center, radius, k = 8) {
  const zone = [];
  for (let i = 0; i < samples.length; i++) {
    if (len(sub(samples[i].pos, center)) <= radius) zone.push(i);
  }
  if (!zone.length) return { count: 0, p95: null, max: null };
  const ratios = [];
  for (const i of zone) {
    const scored = [];
    for (let j = 0; j < samples.length; j++) {
      if (j === i) continue;
      const a = samples[i].pos, b = samples[j].pos;
      scored.push({ j, d: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) });
    }
    scored.sort((a, b) => a.d - b.d);
    const nb = scored.slice(0, k);
    if (!nb.length) continue;
    let md = [0, 0, 0], mdist = 0;
    for (const { j, d } of nb) {
      md[0] += posed[j][0] - samples[j].pos[0];
      md[1] += posed[j][1] - samples[j].pos[1];
      md[2] += posed[j][2] - samples[j].pos[2];
      mdist += d;
    }
    md[0] /= nb.length; md[1] /= nb.length; md[2] /= nb.length; mdist /= nb.length;
    const di = [posed[i][0] - samples[i].pos[0], posed[i][1] - samples[i].pos[1], posed[i][2] - samples[i].pos[2]];
    ratios.push(1 + Math.hypot(di[0] - md[0], di[1] - md[1], di[2] - md[2]) / Math.max(mdist, 1e-4));
  }
  if (!ratios.length) return { count: zone.length, p95: null, max: null };
  ratios.sort((a, b) => a - b);
  return { count: zone.length, p95: ratios[Math.floor(ratios.length * 0.95)], max: ratios[ratios.length - 1] };
}
export function measureWristTwist(input, side = 'L', opts = {}) {
  const height = input.height || 1;
  const jp = input.jointPositions || {};
  const handName = jp[`Hand_${side}`] ? `Hand_${side}` : jp[side === 'L' ? 'LeftHand' : 'RightHand'] ? (side === 'L' ? 'LeftHand' : 'RightHand') : null;
  const foreName = jp[`ForeArm_${side}`] ? `ForeArm_${side}` : jp[side === 'L' ? 'LeftForeArm' : 'RightForeArm'] ? (side === 'L' ? 'LeftForeArm' : 'RightForeArm') : null;
  if (!handName || !foreName) return { side, p95: null, max: null, count: 0, reason: 'no hand/forearm joint' };
  const wristPos = jp[handName], elbowPos = jp[foreName];
  const axis = norm(sub(wristPos, elbowPos));
  const angleDeg = opts.angleDeg ?? 90;
  const poseJoints = {};
  poseJoints[handName] = { pos: wristPos, rots: [{ axis, angle: (angleDeg * Math.PI) / 180 }] };
  let twistDeg = 0;
  if (opts.twistBone && jp[opts.twistBone]) {
    twistDeg = angleDeg / 2;
    poseJoints[opts.twistBone] = { pos: jp[opts.twistBone], rots: [{ axis, angle: (twistDeg * Math.PI) / 180 }] };
  }
  const samples = buildSamples(input.positions, input.weightFor, opts.cap || 4000);
  const posed = poseSamples(samples, poseJoints);
  const r = zoneInstability(samples, posed, wristPos, 0.12 * height);
  return { side, angleDeg, twistDeg, twistBone: opts.twistBone || null, ...r };
}
// Preserve Volume: bật/tắt giữ thể tích khi gập khuỷu/gối 90° — đo bằng
// corrective shape key (js/basicai-corrective.js): độ xẹp trước/sau khi
// áp key. Tắt = đo thô; bật = đo sau khi áp corrective.
export function measurePreserveVolume(input, jointKey = 'elbowL', opts = {}) {
  const before = measureCollapse(input, jointKey, { cap: opts.cap || 4000 });
  if (before.collapse == null) return { jointKey, ok: false, reason: before.reason || 'cannot measure', before: null, after: null };
  const key = buildCorrectiveKey(input, jointKey, { cap: opts.cap || 4000 });
  if (!key.ok) return { jointKey, ok: false, reason: key.reason || 'no corrective key', before: before.collapse, after: null };
  const correctedPositions = applyShapeKeyDeltas(input.positions, key.deltas);
  const afterInput = { ...input, positions: correctedPositions };
  const after = measureCollapse(afterInput, jointKey, { cap: opts.cap || 4000 });
  const improvement = before.collapse > 0 ? ((before.collapse - (after.collapse ?? before.collapse)) / before.collapse) * 100 : 0;
  return {
    jointKey, ok: true,
    before: before.collapse, after: after.collapse,
    lossBeforePct: before.collapse * 100, lossAfterPct: (after.collapse ?? 0) * 100,
    improvementPct: improvement, verts: key.verts,
  };
}

// ---------- 8. Joint Masking ----------
// Tắt (mask) xương của chi bị thiếu: xương bị mask không ảnh hưởng skinning
// — weight của nó bị loại và chuẩn hoá lại; con của nó được gắn lại vào
// cha của xương bị mask để cây xương không đứt.
export function maskJoints(joints, maskedNames) {
  const masked = new Set(maskedNames || []);
  const byName = new Map(joints.map((j) => [j.name, j]));
  const kept = [];
  const reparented = [];
  for (const j of joints) {
    if (masked.has(j.name)) continue;
    let parent = j.parent;
    if (parent && masked.has(parent)) {
      // Leo lên cho tới khi gặp cha không bị mask (hoặc hết cây).
      let p = byName.get(parent);
      while (p && masked.has(p.name) && p.parent) p = byName.get(p.parent);
      const newParent = p && !masked.has(p.name) ? p.name : null;
      reparented.push({ joint: j.name, from: parent, to: newParent });
      parent = newParent;
    }
    kept.push({ ...j, position: [...j.position], parent });
  }
  return { joints: kept, masked: [...masked].filter((n) => byName.has(n)), reparented };
}
// weightFor sau khi mask: bỏ weight của xương bị mask, chuẩn hoá lại về 1.
export function maskedWeightFor(weightFor, maskedJointKeys) {
  const masked = new Set(maskedJointKeys || []);
  return (vi) => {
    const ws = (weightFor(vi) || []).filter((w) => !masked.has(w.jointKey));
    const sum = ws.reduce((a, w) => a + w.w, 0);
    if (sum <= 1e-9) return [];
    return ws.map((w) => ({ jointKey: w.jointKey, w: w.w / sum }));
  };
}
// Đo biến dạng vùng bị mask khi xoay khớp bị mask 90°: phải = 0 (da vùng
// đó không còn đi theo xương bị mask nữa). input: {positions, weightFor,
// jointPositions, mapping, height}; poseRots: [{role, axis, angleDeg}].
export function measureMaskedDeformation(input, maskedJointKeys, poseRots) {
  const { poseJoints, missingRole } = poseJointsFromRoles(poseRots, input.jointPositions, input.mapping || null);
  if (!poseJoints) return { maxDisp: null, count: 0, ok: false, reason: `missing bone for role ${missingRole}` };
  const masked = new Set(maskedJointKeys || []);
  const n = Math.floor(input.positions.length / 3);
  const stride = Math.max(1, Math.floor(n / 4000));
  const wf = maskedWeightFor(input.weightFor, maskedJointKeys);
  let maxDisp = 0, count = 0;
  for (let vi = 0; vi < n; vi += stride) {
    const orig = input.weightFor(vi) || [];
    if (!orig.length) continue;
    const top = orig.reduce((a, b) => (b.w > a.w ? b : a), orig[0]);
    if (!masked.has(top.jointKey)) continue;
    count++;
    const pos = [input.positions[vi * 3], input.positions[vi * 3 + 1], input.positions[vi * 3 + 2]];
    const posed = poseSamples([{ pos, weights: wf(vi) }], poseJoints)[0];
    const d = len(sub(posed, pos));
    if (d > maxDisp) maxDisp = d;
  }
  if (!count) return { maxDisp: null, count: 0, ok: false, reason: 'no vertices dominated by masked bones' };
  return { maxDisp, count, ok: maxDisp < 1e-9, maskedBones: [...masked] };
}

// ---------- 9. Semantic Search (rule-based) ----------
// Tìm clip bằng mô tả tình huống/cảm xúc (VI/EN) — rule-based theo từ
// khóa + từ đồng nghĩa trên 81 clip procedural của clone. KHÔNG phải
// semantic search AI thật (AccuRIG/CC dùng mô hình embedding + ActorCore
// Motion library; trong trình duyệt không có model đó). Một số ý định
// không có clip chuyên biệt (đau, lén lút) — trả về nhóm GẦN NHẤT và ghi
// rõ `nearest: true` trong kết quả, không giả vờ là clip đúng ý.
export const SEMANTIC_GROUPS = [
  { id: 'greeting', label: 'Chào hỏi', keywords: ['wave', 'hello', 'chao', 'vay', 'bow', 'cui chao', 'handshake', 'bat tay', 'hug', 'om', 'salute', 'chao hoi', 'nod', 'gat dau', 'greet'], clips: ['wave_hello', 'basic_wave', 'bow_greeting', 'shake_hands', 'hug_greeting', 'wuxia_salute', 'nod_yes', 'present_to_audience'] },
  { id: 'walk', label: 'Đi bộ', keywords: ['walk', 'di bo', 'stroll', 'climb stairs', 'leo cau thang', 'step', 'buoc', 'di dao'], clips: ['basic_walk', 'climb_stairs_up', 'climb_stairs_down', 'push_shopping_cart', 'carry_grocery_bags', 'carry_box_two_hands'] },
  { id: 'run', label: 'Chạy', keywords: ['run', 'chay', 'sprint', 'chay nhanh'], clips: ['basic_run'] },
  { id: 'jump', label: 'Nhảy', keywords: ['jump', 'nhay', 'leap', 'bat len'], clips: ['basic_jump', 'wuxia_flying_kick'] },
  { id: 'attack', label: 'Tấn công / chiến đấu', keywords: ['attack', 'danh', 'punch', 'dam', 'kick', 'da', 'slash', 'chem', 'sword', 'kiem', 'staff', 'con', 'combat', 'chien dau', 'thrust', 'combo', 'uppercut', 'hook', 'moc', 'parry', 'do', 'block', 'chan', 'dodge', 'ne', 'finisher', 'ket lieu', 'fight', 'danh nhau', 'tan cong'], clips: ['basic_attack', 'basic_slash', 'basic_thrust', 'basic_jab', 'basic_cross', 'basic_combo', 'combat_block', 'combat_parry', 'combat_dodge_roll', 'combat_kick', 'combat_uppercut', 'combat_hook', 'combat_spin_attack', 'combat_power_slam', 'combat_lunge_thrust', 'combat_double_slash', 'combat_counter', 'combat_finisher', 'wuxia_staff_spin', 'wuxia_staff_sweep', 'wuxia_sword_draw', 'wuxia_palm_strike', 'wuxia_tiger_claw', 'wuxia_whip_kick'] },
  { id: 'hurt', label: 'Đau đớn / bị thương', nearest: true, keywords: ['ouch', 'dau', 'hurt', 'pain', 'injured', 'bi thuong', 'ache', 'nhuc', 'dau don', 'dau qua', 'au'], clips: ['get_up_from_floor', 'lie_down_on_bed', 'sit_idle_slouched', 'stretch_morning', 'yawn_and_stretch'] },
  { id: 'sneak', label: 'Lén lút / rình rập', nearest: true, keywords: ['sneak', 'len lut', 'rinh rap', 'crouch', 'cui', 'peek', 'ngo', 'stealth', 'len', 'hide', 'tron', 'rom', 'mo', 'nup'], clips: ['pick_up_object_floor', 'push_open_door', 'pull_open_drawer', 'check_phone_standing', 'climb_stairs_down'] },
  { id: 'dance', label: 'Nhảy múa', keywords: ['dance', 'nhay mua', 'mua', 'drunken', 'say', 'crane', 'hac'], clips: ['wuxia_drunken_step', 'wuxia_crane_stance', 'stretch_morning', 'wuxia_qigong_stance'] },
  { id: 'idle', label: 'Đứng yên / nghỉ', keywords: ['idle', 'dung yen', 'nghi', 'rest', 'cho', 'wait', 'dung', 'thu gian'], clips: ['basic_idle', 'sit_idle_upright', 'sit_idle_slouched', 'stand_up_from_chair', 'sit_down_chair', 'wuxia_meditation'] },
  { id: 'sit', label: 'Ngồi', keywords: ['sit', 'ngoi', 'chair', 'ghe', 'stand up', 'dung day', 'sit down', 'ngoi xuong'], clips: ['sit_down_chair', 'sit_idle_upright', 'sit_idle_slouched', 'stand_up_from_chair'] },
  { id: 'staff', label: 'Múa côn', keywords: ['staff', 'con', 'gay', 'mua con'], clips: ['wuxia_staff_spin', 'wuxia_staff_sweep'] },
  { id: 'sword', label: 'Kiếm', keywords: ['sword', 'kiem', 'rut kiem', 'sword fight', 'danh kiem'], clips: ['wuxia_sword_draw', 'basic_slash', 'basic_thrust', 'combat_double_slash', 'combat_lunge_thrust'] },
  { id: 'work', label: 'Sinh hoạt / làm việc', keywords: ['brush', 'danh rang', 'teeth', 'comb', 'chai', 'drink', 'uong', 'eat', 'an', 'type', 'go', 'write', 'viet', 'wash', 'rua', 'sweep', 'quet', 'tie', 'buoc', 'shoelace', 'day giay', 'phone', 'dien thoai'], clips: ['brush_teeth', 'comb_hair', 'drink_from_cup', 'eat_with_fork', 'type_on_keyboard', 'write_on_whiteboard', 'wash_hands', 'sweep_floor', 'tie_shoelaces', 'open_refrigerator', 'put_on_jacket', 'take_photo_with_phone', 'check_phone_standing'] },
  { id: 'meditate', label: 'Thiền / khí công', keywords: ['meditate', 'thien', 'qigong', 'khi cong', 'yoga', 'tinh tam'], clips: ['wuxia_meditation', 'wuxia_qigong_stance', 'yawn_and_stretch', 'stretch_morning'] },
];
export function normalizeSearchText(q) {
  return String(q || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
// clips: [{id, kind, duration, packId}] (từ data/packs.json). Trả về các
// nhóm có điểm > 0, xếp theo điểm giảm dần; mỗi nhóm chỉ chứa clip có
// thật trong `clips` (clip không có trong thư viện thì bị loại).
export function searchSemanticClips(clips, query) {
  const norm = normalizeSearchText(query);
  if (!norm) return { query, normalized: norm, groups: [], top: null };
  const tokens = new Set(norm.split(' '));
  const byId = new Map((clips || []).map((c) => [c.id, c]));
  const scored = [];
  for (const g of SEMANTIC_GROUPS) {
    let score = 0;
    const matched = [];
    for (const kw of g.keywords) {
      if (kw.includes(' ')) {
        if (norm.includes(kw)) { score += 2; matched.push(kw); }
      } else if (tokens.has(kw)) {
        score += 1; matched.push(kw);
      } else if (kw.length >= 3) {
        // Tiền tố: "running" khớp "run", "jumping" khớp "jump".
        for (const tok of tokens) {
          if (tok.length >= 3 && tok.startsWith(kw)) { score += 1; matched.push(kw + ' (prefix)'); break; }
        }
      }
    }
    if (!score) continue;
    const found = g.clips.map((id) => byId.get(id)).filter(Boolean);
    if (!found.length) continue;
    scored.push({ id: g.id, label: g.label, score, matched, nearest: !!g.nearest, clips: found.map((c) => ({ id: c.id, kind: c.kind, duration: c.duration, packId: c.packId || null })) });
  }
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return { query, normalized: norm, groups: scored, top: scored[0] || null };
}
// 6 câu mẫu bắt buộc (3 EN + 3 VI) + nhóm kỳ vọng — dùng cho test.
export const SEMANTIC_SAMPLES = [
  { query: 'ouch', expect: 'hurt', lang: 'EN' },
  { query: 'crouch walk and peek around', expect: 'sneak', lang: 'EN' },
  { query: 'wave hello to a friend', expect: 'greeting', lang: 'EN' },
  { query: 'đau quá', expect: 'hurt', lang: 'VI' },
  { query: 'lén lút rình rập', expect: 'sneak', lang: 'VI' },
  { query: 'chào bạn', expect: 'greeting', lang: 'VI' },
];
