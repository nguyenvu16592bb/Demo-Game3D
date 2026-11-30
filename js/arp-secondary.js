// arp-secondary.js — Secondary Controllers (ARP core) + Stretchy +
// Squash & Stretch + Automatic A-Pose. Pure, no DOM/THREE.
// Nguồn: tài liệu ARP — "The Secondary Controllers offer a unique control
// over the pose. Located all along the limbs, they're dedicated to fine
// pose sculpting, cartoon effects, bending, stretching, etc. Three
// deformations mode in option: Twist (exportable to Fbx and bendy-bones
// based for best compatibility), Additive (exportable to FBX), Bendy-Bones
// (Blender only)." + "Automatic A-Pose" + stretchy limbs / squash-stretch.

// 3 chế độ biến dạng của Secondary Controllers.
export const SECONDARY_MODES = {
  twist: { id: 'twist', label: 'Twist', exportable: 'FBX + bendy bones', note: 'Xoắn theo trục xương — xuất được FBX, tương thích tốt nhất' },
  additive: { id: 'additive', label: 'Additive', exportable: 'FBX', note: 'Biến dạng cộng thêm trên lớp 2 — xuất được FBX' },
  bendy: { id: 'bendy', label: 'Bendy-Bones', exportable: 'Blender only', note: 'Xương cong Bendy Bones — chỉ trong Blender, không xuất FBX' },
};

// Áp secondary controller lên 1 chuỗi xương: bend (uốn, độ), stretch
// (kéo dài, hệ số), cartoon (phóng đại, hệ số). Đo góc lệch + độ dài mới.
export function applySecondary(chainLens, { bendDeg = 0, stretch = 1, cartoon = 1, mode = 'twist' } = {}) {
  if (!SECONDARY_MODES[mode]) throw new Error('Unknown secondary mode: ' + mode);
  const m = SECONDARY_MODES[mode];
  const totalBefore = chainLens.reduce((a, b) => a + b, 0);
  const totalAfter = Math.round(totalBefore * stretch * cartoon * 1000) / 1000;
  const perBone = chainLens.map((l) => Math.round(l * stretch * cartoon * 1000) / 1000);
  // Bend phân phối đều theo chuỗi; cartoon phóng đại góc bend.
  const bendPerBone = Math.round(((bendDeg * cartoon) / Math.max(1, chainLens.length)) * 10) / 10;
  return {
    mode, exportable: m.exportable, bendDeg, stretch, cartoon,
    totalBefore: Math.round(totalBefore * 1000) / 1000, totalAfter, perBone,
    bendPerBone, volumeNote: mode === 'bendy' ? 'Bendy-Bones giữ thể tích tốt nhất trong Blender' : 'Twist/Additive giữ thể tích khi export',
  };
}

// Automatic A-Pose: xoay tay từ T-pose (90°) về A-pose (~40°) — ARP tự
// làm khi generate. Đo góc vai trước/sau.
export function autoAPose(tposeShoulderDeg = 90) {
  const aPoseDeg = 40;
  const delta = tposeShoulderDeg - aPoseDeg;
  return { fromDeg: tposeShoulderDeg, toDeg: aPoseDeg, deltaDeg: delta, note: 'ARP tự xoay tay về A-pose khi generate (tùy chọn)' };
}

// Stretchy limb + squash & stretch (đo nhanh, dùng chung cho panel).
export function stretchyMeasure(segLens, stretch) {
  const s = Math.max(0.5, Math.min(2, stretch));
  const totalBefore = segLens.reduce((a, b) => a + b, 0);
  return {
    stretch: s, totalBefore: Math.round(totalBefore * 1000) / 1000,
    totalAfter: Math.round(totalBefore * s * 1000) / 1000,
    radiusScale: Math.round((1 / Math.sqrt(s)) * 1000) / 1000,
  };
}
export function squashStretchMeasure(scaleY) {
  const sy = Math.max(0.5, Math.min(1.5, scaleY));
  const sxz = Math.round((1 / Math.sqrt(sy)) * 1000) / 1000;
  return { scaleY: sy, scaleXZ: sxz, volumeKept: Math.round(sy * sxz * sxz * 1000) / 1000 };
}
