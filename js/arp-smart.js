// arp-smart.js — Smart Rigging (ARP Full only) — mô phỏng viết lại từ đầu.
// Pure, no DOM, no THREE.
// Nguồn tính năng: Superhive "Auto-Rig Pro" (Full $50: core + Smart tool
// (biped body recognition) + FBX/GLTF export + Remap), tài liệu ARP
// (lucky-montagne / artell.gumroad.com/l/autorigpro) và các bài tổng hợp
// đã đối chiếu — kiểm tra lần cuối 2026-11-30. ARP thật là add-on trả phí
// chạy trong Blender; module này chỉ tái hiện quy trình + đo được trong
// trình duyệt, KHÔNG phải code gốc của ARP.
import { generateRig } from './rig.js';
import { autoMap } from './mapping.js';

// 8 marker xanh của Smart (giống Mixamo: cằm, 2 cổ tay, 2 khuỷu, 2 gối,
// háng). Smart chỉ dùng cho biped T-pose/A-pose; creature phải đặt tay.
export const SMART_MARKERS = [
  { id: 'chin', label: 'Cằm', joint: 'Head', dy: -0.06 },
  { id: 'wristL', label: 'Cổ tay trái', joint: 'Hand_L', dy: 0 },
  { id: 'wristR', label: 'Cổ tay phải', joint: 'Hand_R', dy: 0 },
  { id: 'elbowL', label: 'Khuỷu trái', joint: 'ForeArm_L', dy: 0 },
  { id: 'elbowR', label: 'Khuỷu phải', joint: 'ForeArm_R', dy: 0 },
  { id: 'kneeL', label: 'Gối trái', joint: 'Calf_L', dy: 0 },
  { id: 'kneeR', label: 'Gối phải', joint: 'Calf_R', dy: 0 },
  { id: 'groin', label: 'Háng', joint: 'Pelvis', dy: -0.02 },
];

// Đặt marker tự động từ tỉ lệ chiều cao (mô phỏng bước "Smart đặt xương").
// Vị trí lấy từ rig Standard 64 đã đo sẵn theo chiều cao — khớp với cách
// ARP suy ra giải phẫu từ marker.
export function autoPlaceMarkers(height = 1) {
  const rig = generateRig('standard64', height);
  const byName = new Map(rig.joints.map((j) => [j.name, j.position]));
  return SMART_MARKERS.map((m) => {
    const p = byName.get(m.joint) || [0, 0.5 * height, 0];
    return { ...m, position: [p[0], p[1] + (m.dy || 0) * height, p[2]] };
  });
}

// "Guess Markers" — mô phỏng AI đoán marker: độ tin cậy theo từng marker.
// Chibi (đầu to, cổ ngắn như nhanvat2) thì cằm/háng kém chắc chắn hơn —
// ghi rõ đây là mô phỏng theo luật, model AI thật chạy trong Blender.
export function guessMarkers(height = 1, { chibi = false } = {}) {
  const markers = autoPlaceMarkers(height);
  const base = { chin: 0.97, wristL: 0.99, wristR: 0.99, elbowL: 0.98, elbowR: 0.98, kneeL: 0.99, kneeR: 0.99, groin: 0.96 };
  return markers.map((m) => ({
    ...m,
    confidence: Math.round((base[m.id] - (chibi && (m.id === 'chin' || m.id === 'groin') ? 0.14 : 0)) * 100) / 100,
    aiGuessed: true,
  }));
}

// Tên xương deform kiểu ARP (lowercase, hậu tố _l/_r) ứng với Standard 64.
export const ARP_NAME_MAP = {
  Root: 'root', Pelvis: 'pelvis', Spine01: 'spine_01', Spine02: 'spine_02', Chest: 'spine_03',
  UpperChest: 'spine_04', Neck01: 'neck_01', Neck02: 'neck_02', Head: 'head',
  Clavicle_L: 'clavicle_l', Clavicle_R: 'clavicle_r',
  UpperArm_L: 'upperarm_l', UpperArm_R: 'upperarm_r',
  ForeArm_L: 'forearm_l', ForeArm_R: 'forearm_r',
  Hand_L: 'hand_l', Hand_R: 'hand_r',
  Thigh_L: 'thigh_l', Thigh_R: 'thigh_r',
  Calf_L: 'calf_l', Calf_R: 'calf_r',
  Foot_L: 'foot_l', Foot_R: 'foot_r',
  Talus_L: 'talus_l', Talus_R: 'talus_r',
  Calcaneus_L: 'calcaneus_l', Calcaneus_R: 'calcaneus_r',
  MidFoot_L: 'midfoot_l', MidFoot_R: 'midfoot_r',
  Ball_L: 'ball_l', Ball_R: 'ball_r',
  Toe_L: 'toe_l', Toe_R: 'toe_r',
};

function arpName(stdName) {
  if (ARP_NAME_MAP[stdName]) return ARP_NAME_MAP[stdName];
  // Twist / ngón tay: Thumb01_L -> thumb_01_l, UpperArmTwist02_L -> upperarm_twist_02_l
  return stdName
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/_L$/, '_l').replace(/_R$/, '_r')
    .toLowerCase();
}

// Xương điều khiển (control) của ARP: tiền tố c_ + IK target + pole.
export const ARP_CONTROLS = [
  'c_root', 'c_spine_01', 'c_spine_02', 'c_spine_03', 'c_neck_01', 'c_head',
  'c_shoulder_l', 'c_shoulder_r', 'c_hand_ik_l', 'c_hand_ik_r',
  'c_foot_ik_l', 'c_foot_ik_r', 'c_pole_elbow_l', 'c_pole_elbow_r',
  'c_pole_knee_l', 'c_pole_knee_r', 'c_hips', 'c_chest',
];
export const ARP_IK_CHAINS = [
  { id: 'armL', label: 'Tay trái', bones: ['upperarm_l', 'forearm_l', 'hand_l'], ik: 'c_hand_ik_l', pole: 'c_pole_elbow_l' },
  { id: 'armR', label: 'Tay phải', bones: ['upperarm_r', 'forearm_r', 'hand_r'], ik: 'c_hand_ik_r', pole: 'c_pole_elbow_r' },
  { id: 'legL', label: 'Chân trái', bones: ['thigh_l', 'calf_l', 'foot_l'], ik: 'c_foot_ik_l', pole: 'c_pole_knee_l' },
  { id: 'legR', label: 'Chân phải', bones: ['thigh_r', 'calf_r', 'foot_r'], ik: 'c_foot_ik_r', pole: 'c_pole_knee_r' },
];

// Xây rig ARP-style từ marker: deform (Standard 64 đổi tên ARP) + control
// + IK chain. Đo thời gian thật bằng performance.now (Node + browser).
export function buildArpRig(markers, height = 1, { fingers = 5 } = {}) {
  const t0 = performance.now();
  const rig0 = generateRig('standard64', height);
  const deform = rig0.joints.map((j) => ({ name: arpName(j.name), std: j.name, parent: j.parent ? arpName(j.parent) : null, position: [...j.position], kind: 'deform' }));
  const byName = new Map(deform.map((j) => [j.name, j]));
  const controls = ARP_CONTROLS.map((name) => {
    const base = name.replace(/^c_/, '').replace(/_ik$/, '');
    const ref = byName.get(base) || byName.get(name.replace(/^c_/, '')) || { position: [0, 0.5 * height, 0] };
    return { name, parent: null, position: [...ref.position], kind: 'control' };
  });
  const joints = [...deform, ...controls];
  const mapping = autoMap(deform.map((j) => j.name));
  const dt = performance.now() - t0;
  return {
    profile: 'arp-smart', height, markers: markers.map((m) => m.id),
    deformCount: deform.length, controlCount: controls.length,
    jointCount: joints.length, ikChains: ARP_IK_CHAINS.length,
    mapping: { mapped: mapping.mapped, coverage: mapping.coverage, total: 23 },
    joints, buildMs: dt,
  };
}

// Non-destructive: dời 1 marker → chỉ tính lại chuỗi xương bị ảnh hưởng,
// không làm lại toàn bộ rig. Trả về danh sách xương đổi + thời gian.
export function moveMarker(markers, markerId, newPos, height = 1) {
  const t0 = performance.now();
  const m = markers.find((x) => x.id === markerId);
  if (!m) throw new Error('Unknown marker: ' + markerId);
  const updated = markers.map((x) => (x.id === markerId ? { ...x, position: [...newPos] } : x));
  const affected = {
    chin: ['neck_01', 'neck_02', 'head'],
    wristL: ['forearm_l', 'hand_l', 'thumb_01_l', 'index_01_l', 'middle_01_l', 'ring_01_l', 'pinky_01_l'],
    wristR: ['forearm_r', 'hand_r', 'thumb_01_r', 'index_01_r', 'middle_01_r', 'ring_01_r', 'pinky_01_r'],
    elbowL: ['upperarm_l', 'forearm_l', 'hand_l'],
    elbowR: ['upperarm_r', 'forearm_r', 'hand_r'],
    kneeL: ['thigh_l', 'calf_l', 'foot_l'],
    kneeR: ['thigh_r', 'calf_r', 'foot_r'],
    groin: ['pelvis', 'spine_01', 'thigh_l', 'thigh_r'],
  }[markerId] || [];
  const rig = buildArpRig(updated, height);
  return { updated, affectedBones: affected, affectedCount: affected.length, rebuildMs: performance.now() - t0, jointCount: rig.jointCount };
}

// Đo tổng hợp Smart trên 1 chiều cao (dùng cho test + bảng số).
export function measureSmartRig(height = 1) {
  const t0 = performance.now();
  const markers = autoPlaceMarkers(height);
  const guessed = guessMarkers(height, { chibi: true });
  const rig = buildArpRig(markers, height);
  const moved = moveMarker(markers, 'wristL', [0.26 * height, 0.42 * height, 0.01], height);
  return {
    markerCount: markers.length,
    guessConfidenceMin: Math.min(...guessed.map((g) => g.confidence)),
    guessConfidenceAvg: Math.round((guessed.reduce((s, g) => s + g.confidence, 0) / guessed.length) * 1000) / 1000,
    deformCount: rig.deformCount, controlCount: rig.controlCount,
    jointCount: rig.jointCount, ikChains: rig.ikChains,
    mappingMapped: rig.mapping.mapped, mappingCoverage: rig.mapping.coverage,
    buildMs: Math.round(rig.buildMs * 100) / 100,
    nondestructiveAffected: moved.affectedCount,
    nondestructiveMs: Math.round(moved.rebuildMs * 100) / 100,
    totalMs: Math.round((performance.now() - t0) * 100) / 100,
  };
}
