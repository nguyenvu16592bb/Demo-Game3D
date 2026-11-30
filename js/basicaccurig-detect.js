// basicaccurig-detect.js — humanoid auto-detect (pure).
// AccuRIG step 2 (phần 3.1 của phân tích): tự nhận diện đầu/cổ/thân/
// hông/tay/khuỷu/cổ tay/chân/gối/cổ chân/bàn tay/ngón tay + hướng
// trước-sau/trái-phải, báo độ tin cậy từng bộ phận như trang thật
// (Torso 95%, Shoulders 85%, Fingers 15%...). Đo bằng số đỉnh gần điểm
// khớp kỳ vọng (tỉ lệ theo chiều cao H) — đo thật, không bịa.
// Nhân vật KHÔNG phải humanoid (quadruped, tỉ lệ dài > cao) thì TỪ CHỐI
// thẳng thắn với lý do + gợi ý dùng trang Hoạt ảnh (quadruped rig) thay
// vì cố rig sai — AccuRIG thật cũng không rig được creature.
//
// Input: flat positions (world coords), height, bbox {min, max}.
// Positions are arrays [[x,y,z]] for detectQuadruped; flat for the rest.

import { detectQuadruped } from './rig-quadruped.js';
import { checkTPose, estimateFacing, checkSymmetry } from './accurig-core.js';

// [partId, label, xFrac, yFrac, zFrac, radiusFrac] — expected joint
// positions as fractions of H (x: + = character's left).
export const DETECT_PARTS = [
  { id: 'head', label: 'Đầu', pos: [0, 0.90, 0], r: 0.05 },
  { id: 'neck', label: 'Cổ', pos: [0, 0.80, 0], r: 0.05 },
  { id: 'torso', label: 'Thân', pos: [0, 0.65, 0], r: 0.05 },
  { id: 'spine', label: 'Cột sống', pos: [0, 0.70, 0], r: 0.05 },
  { id: 'pelvis', label: 'Hông', pos: [0, 0.52, 0], r: 0.05 },
  { id: 'shoulderL', label: 'Vai trái', pos: [0.11, 0.78, 0], r: 0.05 },
  { id: 'shoulderR', label: 'Vai phải', pos: [-0.11, 0.78, 0], r: 0.05 },
  { id: 'armL', label: 'Tay trái', pos: [0.16, 0.76, 0], r: 0.05 },
  { id: 'armR', label: 'Tay phải', pos: [-0.16, 0.76, 0], r: 0.05 },
  { id: 'elbowL', label: 'Khuỷu trái', pos: [0.20, 0.63, 0], r: 0.05 },
  { id: 'elbowR', label: 'Khuỷu phải', pos: [-0.20, 0.63, 0], r: 0.05 },
  { id: 'wristL', label: 'Cổ tay trái', pos: [0.22, 0.49, 0], r: 0.05 },
  { id: 'wristR', label: 'Cổ tay phải', pos: [-0.22, 0.49, 0], r: 0.05 },
  { id: 'handL', label: 'Bàn tay trái', pos: [0.22, 0.48, 0.01], r: 0.05 },
  { id: 'handR', label: 'Bàn tay phải', pos: [-0.22, 0.48, 0.01], r: 0.05 },
  { id: 'legL', label: 'Chân trái', pos: [0.06, 0.39, 0], r: 0.05 },
  { id: 'legR', label: 'Chân phải', pos: [-0.06, 0.39, 0], r: 0.05 },
  { id: 'kneeL', label: 'Gối trái', pos: [0.07, 0.28, 0], r: 0.05 },
  { id: 'kneeR', label: 'Gối phải', pos: [-0.07, 0.28, 0], r: 0.05 },
  { id: 'ankleL', label: 'Cổ chân trái', pos: [0.07, 0.06, 0], r: 0.05 },
  { id: 'ankleR', label: 'Cổ chân phải', pos: [-0.07, 0.06, 0], r: 0.05 },
  { id: 'footL', label: 'Bàn chân trái', pos: [0.07, 0.03, 0.03], r: 0.05 },
  { id: 'footR', label: 'Bàn chân phải', pos: [-0.07, 0.03, 0.03], r: 0.05 },
  { id: 'fingerL', label: 'Ngón tay trái', pos: [0.22, 0.46, 0.005], r: 0.025 },
  { id: 'fingerR', label: 'Ngón tay phải', pos: [-0.22, 0.46, 0.005], r: 0.025 },
  { id: 'toeL', label: 'Ngón chân trái', pos: [0.07, 0.015, 0.10], r: 0.025 },
  { id: 'toeR', label: 'Ngón chân phải', pos: [-0.07, 0.015, 0.10], r: 0.025 },
];

// Confidence from the vertex count near a part point: 80+ verts -> 100%,
// 0 verts -> 0%. The count is measured, the scale is self-defined and
// stated here (same idea as the real tool's anatomical confidence).
export function partConfidence(count) {
  return Math.max(0, Math.min(100, Math.round((count / 80) * 100)));
}

export function countNearPoint(positions, point, radius) {
  const r2 = radius * radius;
  let n = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const dx = positions[i] - point[0], dy = positions[i + 1] - point[1], dz = positions[i + 2] - point[2];
    if (dx * dx + dy * dy + dz * dz <= r2) n++;
  }
  return n;
}

// positions: flat xyz (world). positionsArr: [[x,y,z]] for detectQuadruped.
// Returns {kind, refuse, reason, suggestion, confidence: {partId: {label,
// count, confidence}}, overall, facing, pose, symmetry, quadruped}
export function detectHumanoid(positions, positionsArr, height, bbox) {
  const h = Math.max(height, 1e-6);
  const quad = detectQuadruped(bbox, positionsArr || null);
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const confidence = {};
  for (const part of DETECT_PARTS) {
    const pt = [cx + part.pos[0] * h, part.pos[1] * h, cz + part.pos[2] * h];
    const count = countNearPoint(positions, pt, part.r * h);
    confidence[part.id] = { label: part.label, count, confidence: partConfidence(count) };
  }
  const values = Object.values(confidence).map((c) => c.confidence);
  const overall = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  const facing = estimateFacing(positions, height, cz);
  const pose = checkTPose(positions, height, cx);
  const symmetry = checkSymmetry(positions, cx);

  if (quad.isQuadruped) {
    return {
      kind: 'quadruped', refuse: true,
      reason: `Không phải humanoid: thân dài gấp ${quad.ratio.toFixed(2)} lần chiều cao (${quad.reason}) — AccuRIG chỉ rig nhân vật 2 chân.`,
      suggestion: 'Dùng trang Hoạt ảnh (rig 4 chân, 26 xương) hoặc trang Basic AI (tự nhận diện 4 chân) để rig nhân vật này.',
      confidence, overall, facing, pose, symmetry, quadruped: quad,
    };
  }
  if (overall < 50) {
    return {
      kind: 'unknown', refuse: true,
      reason: `Không nhận diện được humanoid (độ tin cậy trung bình ${overall}% < 50%) — mesh có thể không phải dạng người, hoặc tư thế quá lạ.`,
      suggestion: 'Kiểm tra lại 12 điểm ở Bước 1 (đặc biệt tư thế T/A + tay chân tách khỏi thân) rồi import lại.',
      confidence, overall, facing, pose, symmetry, quadruped: quad,
    };
  }
  return {
    kind: 'humanoid', refuse: false, reason: null,
    suggestion: null, confidence, overall, facing, pose, symmetry, quadruped: quad,
  };
}
