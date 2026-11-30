// realMotion-retarget.js — Retarget đa rig của RealMotion Pro:
// Auto-Rig Pro, Rigify, Mixamo, Daz (Genesis 1-9), Cascadeur.
// Pure, no DOM — dùng chung máy map theo topology của arp-remap.js
// (mapJointsByTopology + retargetClipByChains) nên mapping theo VỊ TRÍ
// xương, không theo tên — tên chỉ để hiển thị + phát hiện loại rig.
// Nguồn: trang bán RealMotion Pro — "Supports Popular Rigs: AutoRig Pro,
// Rigify, Mixamo, Daz (Genesis 1-9)"; "Cascadeur Rig Support (v1.55)";
// "Dynamic Source Rig Detection (v2.0.2)".
// Spec Cascadeur/Daz: tỉ lệ humanoid chuẩn (cùng y-frac với các spec
// Remap khác); tên xương theo phong cách từng hệ thống. Mapping không
// phụ thuộc tên nên spec vẫn đo được đúng dù tên có lệch.
import { REMAP_SOURCES, sourceJoints, arpTargetJoints, buildRemapTable, remapClip } from './arp-remap.js';
import { mapJointsByTopology, retargetClipByChains } from './advanim-retarget2.js';
import { getClip, generateProceduralClip } from './packs.js';

function layout(spec, height = 1) {
  return spec.map(([name, parent, y, x]) => ({ name, parent, position: [x * height, y * height, 0] }));
}

export const RM_RIG_SOURCES = {
  ...REMAP_SOURCES,
  cascadeur: {
    id: 'cascadeur', label: 'Cascadeur (rig vật lý)', preset: 'Cascadeur', format: 'Blender/FBX',
    note: 'Rig Cascadeur (công cụ animation vật lý): retarget sang nhân vật chỉ vài bước đơn giản (theo RealMotion v1.55). Spec theo tỉ lệ humanoid chuẩn; mapping theo topology.',
    spec: [
      ['pelvis', null, 0.52, 0], ['spine', 'pelvis', 0.60, 0], ['chest', 'spine', 0.70, 0],
      ['neck', 'chest', 0.78, 0], ['head', 'neck', 0.88, 0],
      ['clavicle_l', 'chest', 0.70, 0.06], ['upper_arm_l', 'clavicle_l', 0.70, 0.17],
      ['forearm_l', 'upper_arm_l', 0.55, 0.19], ['hand_l', 'forearm_l', 0.41, 0.24],
      ['clavicle_r', 'chest', 0.70, -0.06], ['upper_arm_r', 'clavicle_r', 0.70, -0.17],
      ['forearm_r', 'upper_arm_r', 0.55, -0.19], ['hand_r', 'forearm_r', 0.41, -0.24],
      ['thigh_l', 'pelvis', 0.48, 0.10], ['shin_l', 'thigh_l', 0.27, 0.11],
      ['foot_l', 'shin_l', 0.08, 0.10], ['toe_l', 'foot_l', 0.03, 0.10],
      ['thigh_r', 'pelvis', 0.48, -0.10], ['shin_r', 'thigh_r', 0.27, -0.11],
      ['foot_r', 'shin_r', 0.08, -0.10], ['toe_r', 'foot_r', 0.03, -0.10],
    ],
  },
  daz: {
    id: 'daz', label: 'Daz Genesis 1-9', preset: 'Daz', format: 'FBX/duf',
    note: 'Daz Genesis 1–9 (theo RealMotion v1.54): retarget sang rig Daz trong tab Retarget. Spec theo tỉ lệ humanoid chuẩn; mapping theo topology.',
    spec: [
      ['hip', null, 0.52, 0], ['abdomenLower', 'hip', 0.58, 0], ['abdomenUpper', 'abdomenLower', 0.64, 0],
      ['chestLower', 'abdomenUpper', 0.70, 0], ['chestUpper', 'chestLower', 0.76, 0],
      ['neckLower', 'chestUpper', 0.78, 0], ['neckUpper', 'neckLower', 0.82, 0], ['head', 'neckUpper', 0.88, 0],
      ['shoulder_L', 'chestUpper', 0.70, 0.06], ['upperArm_L', 'shoulder_L', 0.70, 0.17],
      ['forearm_L', 'upperArm_L', 0.55, 0.19], ['hand_L', 'forearm_L', 0.41, 0.24],
      ['shoulder_R', 'chestUpper', 0.70, -0.06], ['upperArm_R', 'shoulder_R', 0.70, -0.17],
      ['forearm_R', 'upperArm_R', 0.55, -0.19], ['hand_R', 'forearm_R', 0.41, -0.24],
      ['thigh_L', 'hip', 0.48, 0.10], ['shin_L', 'thigh_L', 0.27, 0.11],
      ['foot_L', 'shin_L', 0.08, 0.10], ['toe_L', 'foot_L', 0.03, 0.10],
      ['thigh_R', 'hip', 0.48, -0.10], ['shin_R', 'thigh_R', 0.27, -0.11],
      ['foot_R', 'shin_R', 0.08, -0.10], ['toe_R', 'foot_R', 0.03, -0.10],
    ],
  },
};

export function rmSourceJoints(sourceId, height = 1) {
  const src = RM_RIG_SOURCES[sourceId];
  if (!src) throw new Error('Unknown RealMotion rig source: ' + sourceId);
  return src.spec ? layout(src.spec, height) : sourceJoints(sourceId, height);
}

// Phát hiện loại rig nguồn từ tên xương (Dynamic Source Rig Detection,
// RealMotion v2.0.2). Trả về loại + độ tin cậy (số pattern khớp / tổng).
export function rmDetectSourceRig(jointNames) {
  const names = jointNames.map((n) => String(n));
  const has = (re) => names.some((n) => re.test(n));
  const checks = [
    { id: 'mixamo21', label: 'Mixamo (21 xương)', score: (has(/^Hips$/) ? 1 : 0) + (has(/^LeftArm$/) ? 1 : 0) + (has(/^LeftUpLeg$/) ? 1 : 0), total: 3 },
    { id: 'rigify', label: 'Rigify Human', score: (has(/\.L$/) ? 1 : 0) + (has(/^spine$/) ? 1 : 0) + (has(/^thigh\.L$/) ? 1 : 0), total: 3 },
    { id: 'daz', label: 'Daz Genesis 1-9', score: (has(/^abdomenLower$/) ? 1 : 0) + (has(/^chestUpper$/) ? 1 : 0) + (has(/_L$/) ? 1 : 0), total: 3 },
    { id: 'cascadeur', label: 'Cascadeur', score: (has(/^pelvis$/) ? 1 : 0) + (has(/^chest$/) ? 1 : 0) + (has(/_l$/) ? 1 : 0), total: 3 },
    { id: 'arp', label: 'Auto-Rig Pro', score: (has(/^c_/) ? 1 : 0) + (has(/_ik\./) ? 1 : 0) + (has(/^c_root/) ? 1 : 0), total: 3 },
  ];
  checks.sort((a, b) => b.score - a.score);
  const best = checks[0];
  return {
    detected: best.score > 0 ? best.id : null,
    label: best.score > 0 ? best.label : 'Không nhận ra',
    confidence: Math.round((best.score / best.total) * 1000) / 10,
    matched: best.score, total: best.total,
    runnersUp: checks.slice(1, 3).map((c) => `${c.label} ${c.score}/${c.total}`),
    note: 'Phát hiện theo pattern tên xương (v2.0.2) — chỉ để chọn đúng spec nguồn; mapping thật theo topology (vị trí xương) nên vẫn đúng dù tên lệch.',
  };
}

// Retarget 1 clip từ rig nguồn bất kỳ (ARP/Rigify/Mixamo/Daz/Cascadeur)
// sang rig đích ARP-style. Đo: khớp map được, coverage, lệch góc tối đa.
export function rmRetargetFrom(sourceId, packId, clipId, height = 1) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const clipDef = getClip(packId, clipId);
  if (!clipDef) throw new Error('Unknown clip: ' + packId + '/' + clipId);
  const proc = generateProceduralClip(clipDef);
  const src = rmSourceJoints(sourceId, height);
  const tgt = arpTargetJoints(height);
  const mapRes = mapJointsByTopology(src, tgt);
  const out = retargetClipByChains(proc, src, tgt, mapRes);
  return {
    clipId, source: sourceId, sourceLabel: RM_RIG_SOURCES[sourceId].label,
    mapped: mapRes.mapped, targetCount: tgt.length,
    coverage: Math.round(mapRes.coverage * 1000) / 10,
    unmappedJoints: mapRes.unmapped,
    mappedRoles: out.mappedRoles, unmappedRoles: out.unmappedRoles,
    maxAngleErrorDeg: out.maxAngleErrorDeg,
    retargetMs: Math.round(out.timeMs * 100) / 100,
    totalMs: Math.round((performance.now() - t0) * 100) / 100,
    clip: out.clip,
  };
}

// Retarget từ Cascadeur theo đúng "vài bước đơn giản" của RealMotion v1.55:
// 1 phát hiện rig nguồn → 2 build bảng map → 3 retarget + bake.
export function rmRetargetCascadeur(packId, clipId, height = 1) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const srcJoints = rmSourceJoints('cascadeur', height);
  const step1 = rmDetectSourceRig(srcJoints.map((j) => j.name));
  const table = buildRemapTable('mixamo21', height); // bảng tham chiếu Mixamo
  const step2 = {
    source: 'cascadeur', sourceLabel: 'Cascadeur (rig vật lý)',
    sourceCount: srcJoints.length, targetCount: table.targetCount,
    mapped: null, coverage: null,
  };
  const tgt = arpTargetJoints(height);
  const mapRes = mapJointsByTopology(srcJoints, tgt);
  step2.mapped = mapRes.mapped;
  step2.coverage = Math.round(mapRes.coverage * 1000) / 10;
  step2.unmapped = mapRes.unmapped;
  const step3 = rmRetargetFrom('cascadeur', packId, clipId, height);
  return {
    steps: [step1, step2, step3],
    detected: step1.detected, detectConfidence: step1.confidence,
    mapped: step2.mapped, targetCount: step2.targetCount, coverage: step2.coverage,
    maxAngleErrorDeg: step3.maxAngleErrorDeg,
    totalMs: Math.round((performance.now() - t0) * 100) / 100,
    clip: step3.clip,
    note: 'Retarget từ Cascadeur (RealMotion v1.55): 3 bước — phát hiện rig nguồn → build bảng map → retarget + bake lên rig đích. Đo lệch góc tối đa sau retarget.',
  };
}

// Giữ lại hàm remapClip gốc cho tương thích (Mixamo→ARP đã có ở trụ cột 1).
export { remapClip };
