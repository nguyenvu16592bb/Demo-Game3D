// arp-remap.js — Remap / Retargeting (ARP Full only) + Quick Rig.
// Pure, no DOM/THREE.
// Nguồn: tài liệu ARP — "The Remap feature allows retargetting of any
// armature action to another one, with different bone names and bone
// orientations, supporting imported .bvh/.fbx armatures... universal:
// works with Auto-Rig Pro, Rigify, custom rigs... It support IK feet,
// hands for accurate motion tracking, and an interactive offset tool to
// remap to different characters proportions." Preset: Mixamo, Rokoko,
// XSens. Quick Rig (extension trả phí, cần ARP): "Turn a skeleton into
// Auto-Rig Pro control rig" — Mixamo, Character Creator, DAZ, VRoid.
import { mapJointsByTopology, retargetClipByChains } from './advanim-retarget2.js';
import { generateProceduralClip, getClip } from './packs.js';
import { buildArpRig, autoPlaceMarkers } from './arp-smart.js';

// Bộ xương nguồn cho Remap — vị trí theo tỉ lệ chiều cao (mô phỏng).
// Mỗi mục: danh sách [tên, cha, yFrac, xFrac] (y/x theo chiều cao).
function layout(spec, height = 1) {
  return spec.map(([name, parent, y, x]) => ({ name, parent, position: [x * height, y * height, 0] }));
}
export const REMAP_SOURCES = {
  mixamo21: {
    id: 'mixamo21', label: 'Mixamo (21 xương)', preset: 'Mixamo', format: 'FBX',
    note: 'Skeleton Mixamo thật trên nhanvat2_Rigged.glb (21 khớp, không có Spine2)',
    spec: [
      ['Hips', null, 0.52, 0], ['Spine', 'Hips', 0.60, 0], ['Spine1', 'Spine', 0.68, 0],
      ['Neck', 'Spine1', 0.76, 0], ['Head', 'Neck', 0.86, 0],
      ['LeftShoulder', 'Spine1', 0.70, 0.06], ['LeftArm', 'LeftShoulder', 0.70, 0.17],
      ['LeftForeArm', 'LeftArm', 0.55, 0.19], ['LeftHand', 'LeftForeArm', 0.41, 0.24],
      ['RightShoulder', 'Spine1', 0.70, -0.06], ['RightArm', 'RightShoulder', 0.70, -0.17],
      ['RightForeArm', 'RightArm', 0.55, -0.19], ['RightHand', 'RightForeArm', 0.41, -0.24],
      ['LeftUpLeg', 'Hips', 0.48, 0.10], ['LeftLeg', 'LeftUpLeg', 0.27, 0.11],
      ['LeftFoot', 'LeftLeg', 0.08, 0.10], ['LeftToeBase', 'LeftFoot', 0.03, 0.10],
      ['RightUpLeg', 'Hips', 0.48, -0.10], ['RightLeg', 'RightUpLeg', 0.27, -0.11],
      ['RightFoot', 'RightLeg', 0.08, -0.10], ['RightToeBase', 'RightFoot', 0.03, -0.10],
    ],
  },
  rigify: {
    id: 'rigify', label: 'Rigify Human (metarig)', preset: 'Rigify', format: 'Blender',
    note: 'Metarig Human của Rigify (tên kiểu spine, thigh.L, hand.L...)',
    spec: [
      ['spine', null, 0.52, 0], ['spine.001', 'spine', 0.60, 0], ['spine.002', 'spine.001', 0.68, 0],
      ['spine.003', 'spine.002', 0.74, 0], ['neck', 'spine.003', 0.78, 0], ['head', 'neck', 0.88, 0],
      ['shoulder.L', 'spine.002', 0.70, 0.06], ['upper_arm.L', 'shoulder.L', 0.70, 0.17],
      ['forearm.L', 'upper_arm.L', 0.55, 0.19], ['hand.L', 'forearm.L', 0.41, 0.24],
      ['shoulder.R', 'spine.002', 0.70, -0.06], ['upper_arm.R', 'shoulder.R', 0.70, -0.17],
      ['forearm.R', 'upper_arm.R', 0.55, -0.19], ['hand.R', 'forearm.R', 0.41, -0.24],
      ['thigh.L', 'spine', 0.48, 0.10], ['shin.L', 'thigh.L', 0.27, 0.11],
      ['foot.L', 'shin.L', 0.08, 0.10], ['toe.L', 'foot.L', 0.03, 0.10],
      ['thigh.R', 'spine', 0.48, -0.10], ['shin.R', 'thigh.R', 0.27, -0.11],
      ['foot.R', 'shin.R', 0.08, -0.10], ['toe.R', 'foot.R', 0.03, -0.10],
    ],
  },
  unreal: {
    id: 'unreal', label: 'Unreal Mannequin (UE5, 53 xương)', preset: 'Unreal', format: 'FBX',
    note: 'Mannequin UE5: root/pelvis/spine_01-03/neck_01/head + ngón tay 3 đốt',
    spec: [
      ['root', null, 0.0, 0], ['pelvis', 'root', 0.52, 0],
      ['spine_01', 'pelvis', 0.60, 0], ['spine_02', 'spine_01', 0.68, 0], ['spine_03', 'spine_02', 0.74, 0],
      ['neck_01', 'spine_03', 0.78, 0], ['head', 'neck_01', 0.88, 0],
      ['clavicle_l', 'spine_03', 0.70, 0.06], ['upperarm_l', 'clavicle_l', 0.70, 0.17],
      ['lowerarm_l', 'upperarm_l', 0.55, 0.19], ['hand_l', 'lowerarm_l', 0.41, 0.24],
      ['clavicle_r', 'spine_03', 0.70, -0.06], ['upperarm_r', 'clavicle_r', 0.70, -0.17],
      ['lowerarm_r', 'upperarm_r', 0.55, -0.19], ['hand_r', 'lowerarm_r', 0.41, -0.24],
      ['thigh_l', 'pelvis', 0.48, 0.10], ['calf_l', 'thigh_l', 0.27, 0.11],
      ['foot_l', 'calf_l', 0.08, 0.10], ['ball_l', 'foot_l', 0.03, 0.10],
      ['thigh_r', 'pelvis', 0.48, -0.10], ['calf_r', 'thigh_r', 0.27, -0.11],
      ['foot_r', 'calf_r', 0.08, -0.10], ['ball_r', 'foot_r', 0.03, -0.10],
    ],
  },
  rokoko: {
    id: 'rokoko', label: 'Rokoko (mocap)', preset: 'Rokoko', format: 'FBX/BVH',
    note: 'Skeleton Rokoko Studio: Hips/Spine/Chest + tay chân, dùng cho mocap suit',
    spec: [
      ['Hips', null, 0.52, 0], ['Spine', 'Hips', 0.60, 0], ['Chest', 'Spine', 0.70, 0],
      ['Neck', 'Chest', 0.78, 0], ['Head', 'Neck', 0.88, 0],
      ['LeftShoulder', 'Chest', 0.70, 0.06], ['LeftUpperArm', 'LeftShoulder', 0.70, 0.17],
      ['LeftForearm', 'LeftUpperArm', 0.55, 0.19], ['LeftHand', 'LeftForearm', 0.41, 0.24],
      ['RightShoulder', 'Chest', 0.70, -0.06], ['RightUpperArm', 'RightShoulder', 0.70, -0.17],
      ['RightForearm', 'RightUpperArm', 0.55, -0.19], ['RightHand', 'RightForearm', 0.41, -0.24],
      ['LeftThigh', 'Hips', 0.48, 0.10], ['LeftCalf', 'LeftThigh', 0.27, 0.11],
      ['LeftFoot', 'LeftCalf', 0.08, 0.10], ['LeftToe', 'LeftFoot', 0.03, 0.10],
      ['RightThigh', 'Hips', 0.48, -0.10], ['RightCalf', 'RightThigh', 0.27, -0.11],
      ['RightFoot', 'RightCalf', 0.08, -0.10], ['RightToe', 'RightFoot', 0.03, -0.10],
    ],
  },
  xsens: {
    id: 'xsens', label: 'XSens MVN (mocap)', preset: 'XSens', format: 'FBX/BVH',
    note: 'Skeleton XSens MVN: Pelvis/L5/L3/T12/T8 + chi, chuẩn mocap công nghiệp',
    spec: [
      ['Pelvis', null, 0.52, 0], ['L5', 'Pelvis', 0.58, 0], ['L3', 'L5', 0.64, 0],
      ['T12', 'L3', 0.70, 0], ['T8', 'T12', 0.76, 0], ['Neck', 'T8', 0.80, 0], ['Head', 'Neck', 0.88, 0],
      ['ShoulderL', 'T8', 0.72, 0.06], ['UpperArmL', 'ShoulderL', 0.70, 0.17],
      ['ForeArmL', 'UpperArmL', 0.55, 0.19], ['HandL', 'ForeArmL', 0.41, 0.24],
      ['ShoulderR', 'T8', 0.72, -0.06], ['UpperArmR', 'ShoulderR', 0.70, -0.17],
      ['ForeArmR', 'UpperArmR', 0.55, -0.19], ['HandR', 'ForeArmR', 0.41, -0.24],
      ['UpperLegL', 'Pelvis', 0.48, 0.10], ['LowerLegL', 'UpperLegL', 0.27, 0.11],
      ['FootL', 'LowerLegL', 0.08, 0.10], ['ToeL', 'FootL', 0.03, 0.10],
      ['UpperLegR', 'Pelvis', 0.48, -0.10], ['LowerLegR', 'UpperLegR', 0.27, -0.11],
      ['FootR', 'LowerLegR', 0.08, -0.10], ['ToeR', 'FootR', 0.03, -0.10],
    ],
  },
};

export function sourceJoints(sourceId, height = 1) {
  const src = REMAP_SOURCES[sourceId];
  if (!src) throw new Error('Unknown remap source: ' + sourceId);
  return layout(src.spec, height);
}

// Đích: rig ARP-style (deform + control) xây từ Smart.
export function arpTargetJoints(height = 1) {
  const rig = buildArpRig(autoPlaceMarkers(height), height);
  return rig.joints.filter((j) => j.kind === 'deform');
}

// Bảng Remap: ánh xạ nguồn → đích theo topology + tên.
export function buildRemapTable(sourceId, height = 1) {
  const t0 = performance.now();
  const src = sourceJoints(sourceId, height);
  const tgt = arpTargetJoints(height);
  const res = mapJointsByTopology(src, tgt);
  return {
    source: sourceId, sourceLabel: REMAP_SOURCES[sourceId].label,
    sourceCount: src.length, targetCount: tgt.length,
    mapped: res.mapped, coverage: Math.round(res.coverage * 1000) / 10,
    unmapped: res.unmapped, map: res.map,
    timeMs: Math.round((performance.now() - t0) * 100) / 100,
  };
}

// Remap 1 clip procedural (đại diện cho clip Mixamo/mocap) lên rig ARP.
export function remapClip(packId, clipId, sourceId, height = 1) {
  const t0 = performance.now();
  const clipDef = getClip(packId, clipId);
  if (!clipDef) throw new Error('Unknown clip: ' + packId + '/' + clipId);
  const proc = generateProceduralClip(clipDef);
  const src = sourceJoints(sourceId, height);
  const tgt = arpTargetJoints(height);
  const mapRes = mapJointsByTopology(src, tgt);
  const out = retargetClipByChains(proc, src, tgt, mapRes);
  return {
    clipId, source: sourceId, sourceLabel: REMAP_SOURCES[sourceId].label,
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

// Offset tool (ARP Remap): tỉ lệ lại clip khi nhân vật đích cao/thấp hơn
// nguồn — đo hệ số scale + độ lệch chân sau khi scale.
export function remapOffset(sourceHeight, targetHeight, clipLengthM = 1) {
  const scale = Math.round((targetHeight / sourceHeight) * 1000) / 1000;
  const footLiftM = Math.round(Math.abs(targetHeight - sourceHeight) * 0.05 * 1000) / 1000;
  return { sourceHeight, targetHeight, scale, footLiftM, note: 'ARP Remap có công cụ offset tương tác để khớp tỉ lệ 2 nhân vật' };
}

// Quick Rig (extension trả phí, cần ARP): biến skeleton có sẵn (Mixamo,
// Character Creator, DAZ, VRoid) thành control rig ARP.
export function quickRigConvert(sourceId, height = 1) {
  const t0 = performance.now();
  const src = sourceJoints(sourceId, height);
  const rig = buildArpRig(autoPlaceMarkers(height), height);
  const mapRes = mapJointsByTopology(src, rig.joints.filter((j) => j.kind === 'deform'));
  return {
    source: sourceId, sourceBones: src.length,
    arpDeform: rig.deformCount, arpControls: rig.controlCount,
    mapped: mapRes.mapped, coverage: Math.round(mapRes.coverage * 1000) / 10,
    unmapped: mapRes.unmapped, timeMs: Math.round((performance.now() - t0) * 100) / 100,
    note: 'Quick Rig là extension trả phí riêng (Cinevva: $12.50), cần có ARP Full — không kèm trong $50',
  };
}
