// basicaccurig-extreme.js — extreme-pose test suite (pure).
// AccuRIG step 5 (phần 3.5 + best practice 7 của phân tích): gán thử
// animation mẫu + BỘ TƯ THẾ KIỂM TRA CỰC ĐOAN — giơ tay cao, gập khuỷu
// 90°, ngồi, xoay hông, gập gối — đo độ bẹp/xoắn vai, nách kéo, khuỷu
// bẹp, hông/gối lỗi weight, ngón tay có đi theo không, quần áo xuyên
// không. Mọi số đều đo bằng LBS thật trên mesh + skin (các helper của
// js/testrig-measure.js), không bịa. Mỗi lỗi có gợi ý sửa (về Bước 3
// chỉnh khớp hoặc Bước 4 sửa weight / corrective).
//
// Input (plain data, same shape as js/testrig-measure.js):
//   positions: flat xyz; indices: flat triangle indices or null
//   jointPositions: {boneName: [x,y,z]}; mapping: {role: boneName}|null
//   weightFor(vi) -> [{jointKey, w}]; height

import {
  POSE_P95_MAX, POSE_MAX_MAX,
  buildSamples, poseSamples, poseJointsFromRoles, neighborRatiosGrid, edgeStretch,
} from './testrig-measure.js';
import { measureCollapse } from './basicai-corrective.js';

// 5 extreme poses. Axes are world axes of the rest pose (character faces
// +Z, +X is its left, +Y is up): raise = about Z (mirrored on the right),
// bend = about X (elbow forward -°, knee back +°), twist = about Y.
export const EXTREME_POSES = [
  { id: 'raise-arms-high', label: 'Giơ tay cao (150°)', rots: [
    { role: 'upperArmL', axis: [0, 0, 1], angleDeg: 150 },
    { role: 'upperArmR', axis: [0, 0, 1], angleDeg: -150 }] },
  { id: 'elbow-bend-90', label: 'Gập khuỷu 90°', rots: [
    { role: 'foreArmL', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'foreArmR', axis: [1, 0, 0], angleDeg: -90 }] },
  { id: 'sit', label: 'Ngồi (hông 90° + gối 90°)', rots: [
    { role: 'thighL', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'thighR', axis: [1, 0, 0], angleDeg: -90 },
    { role: 'calfL', axis: [1, 0, 0], angleDeg: 90 },
    { role: 'calfR', axis: [1, 0, 0], angleDeg: 90 }] },
  { id: 'hip-twist', label: 'Xoay hông (45°)', rots: [
    { role: 'spine', axis: [0, 1, 0], angleDeg: 45 },
    { role: 'chest', axis: [0, 1, 0], angleDeg: 30 }] },
  { id: 'knee-bend-90', label: 'Gập gối 90°', rots: [
    { role: 'calfL', axis: [1, 0, 0], angleDeg: 90 },
    { role: 'calfR', axis: [1, 0, 0], angleDeg: 90 }] },
];

// Measure one extreme pose: neighbour-instability p95/max (same
// thresholds as the 14 Test Rig poses) + edge stretch.
export function measureExtremePose(input, pose, opts = {}) {
  const cap = opts.cap || 4000;
  const samples = buildSamples(input.positions, input.weightFor, cap);
  const { poseJoints, missingRole } = poseJointsFromRoles(pose.rots, input.jointPositions, input.mapping || null);
  if (!poseJoints) {
    return { id: pose.id, label: pose.label, passed: false, p95: null, max: null, edgeP95: null, edgeMax: null, reason: `missing bone for role ${missingRole}` };
  }
  const posed = poseSamples(samples, poseJoints);
  const r = neighborRatiosGrid(samples, posed);
  const e = edgeStretch(input.positions, input.indices, input.weightFor, poseJoints);
  const passed = r.p95 != null && r.p95 <= POSE_P95_MAX && r.max != null && r.max <= POSE_MAX_MAX;
  return { id: pose.id, label: pose.label, passed, p95: r.p95, max: r.max, edgeP95: e.p95, edgeMax: e.max, reason: null };
}

export function runExtremeSuite(input, opts = {}) {
  const results = EXTREME_POSES.map((p) => measureExtremePose(input, p, opts));
  const passed = results.filter((r) => r.passed).length;
  return { results, passed, total: EXTREME_POSES.length, score: Math.round((passed / EXTREME_POSES.length) * 100) };
}

// ---------- zone diagnostics ----------
// Per-sample neighbour-instability inside a zone (brute-force kNN over
// the capped sample set — same idea as js/basicai-corrective.js).
function zoneRatios(samples, posed, isZone, k = 8) {
  const zoneIdx = [];
  for (let i = 0; i < samples.length; i++) if (isZone(samples[i].pos, i)) zoneIdx.push(i);
  if (!zoneIdx.length) return { count: 0, p95: null, max: null };
  const ratios = [];
  for (const i of zoneIdx) {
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
    md[0] /= nb.length; md[1] /= nb.length; md[2] /= nb.length;
    mdist /= nb.length;
    const di = [posed[i][0] - samples[i].pos[0], posed[i][1] - samples[i].pos[1], posed[i][2] - samples[i].pos[2]];
    ratios.push(1 + Math.hypot(di[0] - md[0], di[1] - md[1], di[2] - md[2]) / Math.max(mdist, 1e-4));
  }
  if (!ratios.length) return { count: zoneIdx.length, p95: null, max: null };
  ratios.sort((a, b) => a - b);
  return { count: zoneIdx.length, p95: ratios[Math.floor(ratios.length * 0.95)], max: ratios[ratios.length - 1] };
}

function poseJointsOrNull(roleRots, input) {
  const { poseJoints, missingRole } = poseJointsFromRoles(roleRots, input.jointPositions, input.mapping || null);
  return { poseJoints, missingRole };
}

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

// Detailed diagnostics, one per failure class in the analysis (phần 11).
// Each returns {id, label, value, threshold, passed, detail, fixStep,
// measured: bool} — measured:false means "không đo được" (never faked).
export function diagnoseExtremeDetails(input, opts = {}) {
  const cap = opts.cap || 4000;
  const height = input.height || 1;
  const samples = buildSamples(input.positions, input.weightFor, cap);
  const out = [];

  // 1. Elbow collapse (corrective): volume loss at the elbow bend.
  for (const key of ['elbowL', 'elbowR']) {
    const m = measureCollapse(input, key, { cap });
    const label = key === 'elbowL' ? 'Khuỷu trái bẹp khi gập' : 'Khuỷu phải bẹp khi gập';
    if (m.collapse == null) {
      out.push({ id: `collapse-${key}`, label, value: null, threshold: 0.03, passed: null, measured: false, detail: m.reason || 'không đo được', fixStep: 'step4' });
    } else {
      out.push({ id: `collapse-${key}`, label, value: m.collapse, threshold: 0.03, passed: m.collapse <= 0.03, measured: true,
        detail: `độ xẹp thể tích ${m.collapse.toFixed(4)} (gập ${m.bendDeg}°, ${m.count} đỉnh gần khớp) — ${m.collapse <= 0.03 ? 'ổn' : 'bẹp rõ, cần Corrective Shape Key'}`, fixStep: 'step4' });
    }
  }

  // 2. Shoulder twist: rotate the upper arm 90° about its own long axis.
  {
    const jp = input.jointPositions;
    const boneL = input.mapping?.upperArmL || 'UpperArm_L';
    const boneR = input.mapping?.upperArmR || 'UpperArm_R';
    const elbowL = input.mapping?.foreArmL || 'ForeArm_L';
    const elbowR = input.mapping?.foreArmR || 'ForeArm_R';
    let ok = true, detail = '', maxRatio = null;
    const axes = [];
    for (const [sh, el] of [[boneL, elbowL], [boneR, elbowR]]) {
      if (!jp[sh] || !jp[el]) { ok = false; continue; }
      axes.push({ bone: sh, axis: norm(sub(jp[el], jp[sh])) });
    }
    if (!axes.length || !ok) {
      out.push({ id: 'shoulder-twist', label: 'Vai xoắn khi xoay tay', value: null, threshold: POSE_MAX_MAX, passed: null, measured: false, detail: 'không đủ khớp vai/khuỷu để đo', fixStep: 'step3' });
    } else {
      const poseJoints = {};
      for (const { bone, axis } of axes) poseJoints[bone] = { pos: jp[bone], rots: [{ axis, angle: Math.PI / 2 }] };
      const posed = poseSamples(samples, poseJoints);
      const shoulderPos = [jp[boneL], jp[boneR]].filter(Boolean);
      const z = zoneRatios(samples, posed, (p) => shoulderPos.some((s) => Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]) <= 0.12 * height));
      maxRatio = z.max;
      detail = z.count ? `vùng vai ${z.count} đỉnh, độ lệch tối đa ${z.max != null ? z.max.toFixed(2) + '×' : '?'}` : 'không có đỉnh nào ở vùng vai';
      out.push({ id: 'shoulder-twist', label: 'Vai xoắn khi xoay tay', value: maxRatio, threshold: POSE_MAX_MAX, passed: maxRatio != null ? maxRatio <= POSE_MAX_MAX : null, measured: maxRatio != null, detail, fixStep: 'step4' });
    }
  }

  // 3. Armpit pull: arm raise 120°, instability in the armpit box.
  {
    const { poseJoints, missingRole } = poseJointsOrNull([
      { role: 'upperArmL', axis: [0, 0, 1], angleDeg: 120 },
      { role: 'upperArmR', axis: [0, 0, 1], angleDeg: -120 },
    ], input);
    if (!poseJoints) {
      out.push({ id: 'armpit-pull', label: 'Nách kéo khi giơ tay', value: null, threshold: POSE_P95_MAX, passed: null, measured: false, detail: `thiếu xương vai (${missingRole})`, fixStep: 'step3' });
    } else {
      const posed = poseSamples(samples, poseJoints);
      const z = zoneRatios(samples, posed, (p) => p[1] / height >= 0.70 && p[1] / height <= 0.80 && Math.abs(p[0]) >= 0.08 * height && Math.abs(p[0]) <= 0.16 * height);
      out.push({ id: 'armpit-pull', label: 'Nách kéo khi giơ tay', value: z.p95, threshold: POSE_P95_MAX, passed: z.p95 != null ? z.p95 <= POSE_P95_MAX : null, measured: z.p95 != null,
        detail: z.count ? `vùng nách ${z.count} đỉnh, p95 ${z.p95 != null ? z.p95.toFixed(2) + '×' : '?'} (tối đa ${z.max != null ? z.max.toFixed(2) + '×' : '?'})` : 'không có đỉnh nào ở vùng nách', fixStep: 'step4' });
    }
  }

  // 4. Finger follow: curl the index/middle fingers, measure finger-zone movement.
  {
    // Finger joints are named, not roles: resolve Index01/Middle01 directly.
    const jp = input.jointPositions;
    const fingerBones = ['Index01_L', 'Index01_R', 'Middle01_L', 'Middle01_R', 'LeftHandIndex1', 'RightHandIndex1', 'LeftHandMiddle1', 'RightHandMiddle1']
      .filter((n) => jp[n]);
    if (!fingerBones.length) {
      out.push({ id: 'finger-follow', label: 'Ngón tay đi theo khi nắm', value: null, threshold: 0.005, passed: null, measured: false, detail: 'rig không có khớp ngón tay (chọn 3/5 ngón ở Bước 3 để đo)', fixStep: 'step3' });
    } else {
      const pj = {};
      for (const b of fingerBones) pj[b] = { pos: jp[b], rots: [{ axis: [1, 0, 0], angle: -Math.PI / 3 }] };
      const posed = poseSamples(samples, pj);
      let sum = 0, n = 0;
      for (let i = 0; i < samples.length; i++) {
        const p = samples[i].pos;
        if (p[1] / height >= 0.44 && p[1] / height <= 0.48 && Math.abs(p[0]) >= 0.19 * height && Math.abs(p[0]) <= 0.25 * height) {
          sum += Math.hypot(posed[i][0] - p[0], posed[i][1] - p[1], posed[i][2] - p[2]);
          n++;
        }
      }
      const mean = n ? sum / n : 0;
      out.push({ id: 'finger-follow', label: 'Ngón tay đi theo khi nắm', value: mean, threshold: 0.005, passed: n ? mean > 0.005 : null, measured: n > 0,
        detail: n ? `vùng ngón ${n} đỉnh, dịch chuyển trung bình ${(mean * 1000).toFixed(1)} mm khi nắm` : 'không có đỉnh nào ở vùng ngón', fixStep: 'step3' });
    }
  }

  // 5. Cloth penetration (heuristic, labelled as such): in the sit pose,
  // count robe-band verts that end up within 0.03 m of a posed thigh joint.
  {
    const { poseJoints, missingRole } = poseJointsOrNull([
      { role: 'thighL', axis: [1, 0, 0], angleDeg: -90 },
      { role: 'thighR', axis: [1, 0, 0], angleDeg: -90 },
      { role: 'calfL', axis: [1, 0, 0], angleDeg: 90 },
      { role: 'calfR', axis: [1, 0, 0], angleDeg: 90 },
    ], input);
    if (!poseJoints) {
      out.push({ id: 'cloth-penetration', label: 'Quần áo xuyên khi ngồi', value: null, threshold: 0, passed: null, measured: false, detail: `thiếu xương chân (${missingRole})`, fixStep: 'step3' });
    } else {
      const posed = poseSamples(samples, poseJoints);
      // Rest-space thigh/calf joint positions as the penetration anchors
      // (heuristic: a robe vert that ends up hugging a thigh joint in the
      // sit pose is flagged; verify by eye in the viewport).
      const thighPos = [];
      for (const role of ['thighL', 'thighR', 'calfL', 'calfR']) {
        const bone = input.mapping?.[role];
        if (bone && input.jointPositions[bone]) thighPos.push(input.jointPositions[bone]);
      }
      let inside = 0, total = 0;
      for (let i = 0; i < samples.length; i++) {
        const p = samples[i].pos;
        const r = Math.hypot(p[0], p[2]);
        if (p[1] / height >= 0.30 && p[1] / height <= 0.55 && r > 0.12 * height) {
          total++;
          const q = posed[i];
          for (const t of thighPos) {
            if (Math.hypot(q[0] - t[0], q[1] - t[1], q[2] - t[2]) < 0.03) { inside++; break; }
          }
        }
      }
      out.push({ id: 'cloth-penetration', label: 'Quần áo xuyên khi ngồi (ước tính)', value: inside, threshold: 0, passed: total ? inside === 0 : null, measured: total > 0,
        detail: total ? `${inside}/${total} đỉnh áo choàng nằm sát xương đùi khi ngồi (heuristic — kiểm tra bằng mắt trong viewport)` : 'không có đỉnh áo choàng để đo', fixStep: 'step4' });
    }
  }

  return out;
}
