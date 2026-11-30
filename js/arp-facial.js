// arp-facial.js — Facial Rig (ARP core). Pure, no DOM/THREE.
// Nguồn: tài liệu ARP — "A facial rig. Eyebrows, eyelids, lips, cheeks,
// jaw and eye targets, placed by the Smart tool's facial pass and editable
// afterwards." + "Support full facial rig, and advanced bones such as
// tweak bones" + "Animated shape keys (blend shapes) support".
// Mô phỏng: xương mặt theo luật + 5 biểu cảm đo được (góc + đối xứng).

// Xương mặt ARP: lông mày, mí mắt, môi, má, hàm, mắt.
export const FACIAL_BONES = [
  { id: 'brow_l', label: 'Lông mày trái', parent: 'head' },
  { id: 'brow_r', label: 'Lông mày phải', parent: 'head' },
  { id: 'eyelid_upper_l', label: 'Mí trên trái', parent: 'head' },
  { id: 'eyelid_upper_r', label: 'Mí trên phải', parent: 'head' },
  { id: 'eyelid_lower_l', label: 'Mí dưới trái', parent: 'head' },
  { id: 'eyelid_lower_r', label: 'Mí dưới phải', parent: 'head' },
  { id: 'eye_l', label: 'Mắt trái (target)', parent: 'head' },
  { id: 'eye_r', label: 'Mắt phải (target)', parent: 'head' },
  { id: 'cheek_l', label: 'Má trái', parent: 'head' },
  { id: 'cheek_r', label: 'Má phải', parent: 'head' },
  { id: 'lip_upper', label: 'Môi trên', parent: 'head' },
  { id: 'lip_lower', label: 'Môi dưới', parent: 'head' },
  { id: 'lip_corner_l', label: 'Khóe môi trái', parent: 'head' },
  { id: 'lip_corner_r', label: 'Khóe môi phải', parent: 'head' },
  { id: 'jaw', label: 'Hàm', parent: 'head' },
  { id: 'tongue', label: 'Lưỡi', parent: 'jaw' },
];

// 5 biểu cảm: giá trị mỗi xương mặt (độ; mắt = hướng nhìn độ).
// Quy ước: brow + = nhướng lên; eyelid + = mở to; lip_corner + = kéo lên
// (cười); jaw + = há miệng; cheek + = phồng má.
export const FACIAL_EXPRESSIONS = {
  neutral: { label: 'Trung tính', values: {} },
  smile: { label: 'Cười', values: { lip_corner_l: 18, lip_corner_r: 18, cheek_l: 12, cheek_r: 12, eyelid_upper_l: -6, eyelid_upper_r: -6, jaw: 8 } },
  frown: { label: 'Cau mày', values: { brow_l: -14, brow_r: -14, lip_corner_l: -10, lip_corner_r: -10, jaw: 2 } },
  blink: { label: 'Nháy mắt', values: { eyelid_upper_l: -42, eyelid_upper_r: -42, eyelid_lower_l: 10, eyelid_lower_r: 10 } },
  surprised: { label: 'Ngạc nhiên', values: { brow_l: 20, brow_r: 20, eyelid_upper_l: 14, eyelid_upper_r: 14, jaw: 22, lip_upper: 6, lip_lower: -6 } },
  angry: { label: 'Giận', values: { brow_l: -18, brow_r: -18, eyelid_upper_l: -10, eyelid_upper_r: -10, lip_corner_l: -8, lip_corner_r: -8, jaw: 6 } },
};

// Áp 1 biểu cảm với cường độ 0..1; trả về map xương → góc + độ lệch
// đối xứng trái/phải (mô phỏng kiểm tra mặt lệch).
export function applyExpression(exprId, intensity = 1) {
  const expr = FACIAL_EXPRESSIONS[exprId];
  if (!expr) throw new Error('Unknown expression: ' + exprId);
  const k = Math.max(0, Math.min(1, intensity));
  const values = {};
  for (const b of FACIAL_BONES) values[b.id] = Math.round(((expr.values[b.id] || 0) * k) * 10) / 10;
  // Độ lệch đối xứng: |trái - phải| lớn nhất trong các cặp.
  const pairs = [['brow_l', 'brow_r'], ['eyelid_upper_l', 'eyelid_upper_r'], ['cheek_l', 'cheek_r'], ['lip_corner_l', 'lip_corner_r'], ['eye_l', 'eye_r']];
  const asym = Math.max(...pairs.map(([a, b]) => Math.abs(values[a] - values[b])));
  const activeCount = Object.values(values).filter((v) => v !== 0).length;
  return { expression: exprId, label: expr.label, intensity: k, values, activeBones: activeCount, asymmetryDeg: Math.round(asym * 10) / 10 };
}

// Hướng nhìn (eye target): yaw/pitch độ → góc mắt trái/phải.
export function lookAt(yawDeg, pitchDeg) {
  const yaw = Math.max(-60, Math.min(60, yawDeg));
  const pitch = Math.max(-40, Math.min(40, pitchDeg));
  return { eye_l: { yaw, pitch }, eye_r: { yaw, pitch }, note: '2 mắt cùng hướng (target chung)' };
}

// Đo facial rig trên 1 file: số xương mặt + biểu cảm khả thi.
export function measureFacialRig() {
  return {
    boneCount: FACIAL_BONES.length,
    expressions: Object.keys(FACIAL_EXPRESSIONS).length,
    pairs: 5,
    shapeKeysNote: 'Shape keys (blend shapes) của ARP được chuyển khi export FBX — trang này mô phỏng bằng xương, không có blendshape thật',
  };
}
