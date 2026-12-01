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
import { measureBodyProportions } from './rig.js';

// Bảng vị trí bộ phận THEO TỈ LỆ ĐO ĐƯỢC (thay DETECT_PARTS chuẩn khi
// có proportions): tay theo hướng vai→bàn tay đo thật (armDirFrac) và
// dài tay đo thật (armLenFrac), đầu/cổ theo chinY/headCenterY, hông/
// gối/cổ chân theo hipY/legLen/ankleY. z tính tuyệt đối: đầu và bàn tay
// dùng tọa độ tuyệt đối (headCenterZAbsFrac, armZHandFrac + czFrac),
// trừ đi cz của bbox (detectHumanoid cộng lại cz) — thân lệch về
// trước (monster2: median thân +0.047H, bbox center −0.05H) vẫn đúng.
// Không có proportions đo được thì trả về DETECT_PARTS chuẩn.
export function detectPartsForProportions(p, bbox) {
  if (!p || !p.measured) return DETECT_PARTS;
  const czBox = bbox ? (bbox.min[2] + bbox.max[2]) / 2 : 0;
  const zAbs = (rel) => (p.czFrac != null ? p.czFrac + (rel || 0) : (rel || 0)) - czBox / Math.max(p.height || 1, 1e-6);
  const shY = p.shoulderYFrac ?? 0.78, hipY = p.hipYFrac ?? 0.52;
  const dir = p.armDirFrac || [0.355, -0.935];
  const armLen = p.armLenFrac ?? 0.31;
  const armPt = (t, side) => [
    side * (0.11 + dir[0] * t * armLen),
    shY + dir[1] * t * armLen,
    zAbs((p.armZHandFrac || 0) * t),
  ];
  const legLen = p.legLenFrac ?? 0.46;
  const kneeY = hipY - 0.52 * legLen, ankleY = p.ankleYFrac ?? 0.06;
  // Bàn chân/ngón chân: KHÔNG dùng footLenFrac làm z — nó là độ dài
  // TOÀN BỘ gót→mũi (nv2 0.214H = gót −0.053H tới mũi +0.160H, váy
  // monster2 0.486H = gót −0.312H tới mũi +0.174H), không phải vị trí
  // mũi chân tính từ tâm. Đặt mũi ở footLen đếm được 0 đỉnh trên cả 4
  // file thật (nv2/NeckFix/boss1/monster2), trong khi điểm chuẩn
  // z=0.03 (bàn chân) / z=0.10 (ngón) đếm được trên cả 4 file
  // (nv2 173/47, NeckFix 173/47, boss1 80/10, monster2 68/31) — giữ
  // nguyên điểm chuẩn cho 2 bộ phận này.
  const footZ = 0.03, toeZ = 0.10;
  const headY = p.headCenterYFrac ?? 0.90, chinY = p.chinYFrac ?? 0.80;
  const headZ = zAbs(p.headCenterZAbsFrac ?? p.headCenterZFrac ?? 0);
  const mk = (id, label, pos, r = 0.05) => ({ id, label, pos, r });
  return [
    mk('head', 'Đầu', [0, headY, headZ]),
    mk('neck', 'Cổ', [0, (shY + chinY) / 2, headZ * 0.5]),
    mk('torso', 'Thân', [0, (shY + hipY) / 2, 0]),
    mk('spine', 'Cột sống', [0, shY - 0.08, 0]),
    mk('pelvis', 'Hông', [0, hipY, 0]),
    mk('shoulderL', 'Vai trái', [0.11, shY, 0]),
    mk('shoulderR', 'Vai phải', [-0.11, shY, 0]),
    mk('armL', 'Tay trái', armPt(0.26, 1)),
    mk('armR', 'Tay phải', armPt(0.26, -1)),
    mk('elbowL', 'Khuỷu trái', armPt(0.52, 1)),
    mk('elbowR', 'Khuỷu phải', armPt(0.52, -1)),
    mk('wristL', 'Cổ tay trái', armPt(1, 1)),
    mk('wristR', 'Cổ tay phải', armPt(1, -1)),
    mk('handL', 'Bàn tay trái', armPt(1.05, 1)),
    mk('handR', 'Bàn tay phải', armPt(1.05, -1)),
    mk('legL', 'Chân trái', [0.06, hipY - 0.26 * legLen, 0]),
    mk('legR', 'Chân phải', [-0.06, hipY - 0.26 * legLen, 0]),
    mk('kneeL', 'Gối trái', [0.07, kneeY, 0]),
    mk('kneeR', 'Gối phải', [-0.07, kneeY, 0]),
    mk('ankleL', 'Cổ chân trái', [0.07, ankleY, 0]),
    mk('ankleR', 'Cổ chân phải', [-0.07, ankleY, 0]),
    mk('footL', 'Bàn chân trái', [0.07, 0.03, footZ]),
    mk('footR', 'Bàn chân phải', [-0.07, 0.03, footZ]),
    mk('fingerL', 'Ngón tay trái', armPt(1.12, 1), 0.025),
    mk('fingerR', 'Ngón tay phải', armPt(1.12, -1), 0.025),
    mk('toeL', 'Ngón chân trái', [0.07, 0.015, toeZ], 0.025),
    mk('toeR', 'Ngón chân phải', [-0.07, 0.015, toeZ], 0.025),
  ];
}

// [partId, label, xFrac, yFrac, zFrac, radiusFrac] — expected joint
// positions as fractions of H (x: + = character's left).
// Đây là BẢNG CHUẨN (người đứng thẳng tay xuôi) — dùng khi không đo
// được tỉ lệ thật. Khi có proportions đo được (detectHumanoid tự đo
// bên trong), dùng detectPartsForProportions() dưới đây: cổ tay boss1
// ở 0.31H (không phải 0.49H), vai chibi ở 0.80H, cổ tay chibi ở
// 0.35H — điểm chuẩn chấm ~0 cho tay thật.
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
// proportions (optional): kết quả measureBodyProportions — không truyền
// thì TỰ ĐO từ positions (1 chỗ sửa thay cho việc sửa caller
// js/basicaccurig.js:574); không đo được thì dùng DETECT_PARTS chuẩn.
export function detectHumanoid(positions, positionsArr, height, bbox, proportions = null) {
  const h = Math.max(height, 1e-6);
  // Y-NORMALIZATION (sửa 2026-12-01 — gốc biến dạng #1): các điểm khớp
  // kỳ vọng là phân số tính từ CHÂN (y=0 tại bbox.min[1]); dời toàn bộ
  // positions về chân làm gốc trước khi đếm, nếu không file origin ở tâm
  // thân (chân ở y=-0.9H) đếm được ~0 đỉnh ở mọi bộ phận rồi bị REFUSE oan.
  // detectQuadruped đã tự tính theo bbox nên vẫn nhận bbox + triples GỐC.
  const y0 = bbox.min[1];
  const norm = positions ? Array.from(positions, (v, i) => (i % 3 === 1 ? v - y0 : v)) : positions;
  const normArr = positionsArr ? positionsArr.map((p) => [p[0], p[1] - y0, p[2]]) : positionsArr;
  const quad = detectQuadruped(bbox, positionsArr || null);
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  let props = proportions;
  if (!props && norm && norm.length >= 180) {
    try {
      const triples = [];
      for (let i = 0; i + 2 < norm.length; i += 3) triples.push([norm[i], norm[i + 1], norm[i + 2]]);
      // Ép đo theo Y-up khi Y là cạnh dài nhất của bbox (sửa 2026-12-01):
      // trang này đo theo Y-up ở mọi chỗ (prep/rig/testrig đều lấy Y làm
      // cao). detectUpAxis từng đoán sai Z trên file Y-up rõ ràng (đầu ở
      // đỉnh Y, cao 1,80 m) khiến mọi tỉ lệ đo được sai khung rồi head/neck
      // đếm 0 → refuse oan (file user: overall 48). Khi Y không phải cạnh
      // dài nhất thì giữ tự đo như cũ (không đổi hành vi file nằm ngang/4 chân).
      const yLongest = (bbox.max[1] - bbox.min[1]) >= 1.2 * Math.max(bbox.max[0] - bbox.min[0], bbox.max[2] - bbox.min[2]);
      const m = measureBodyProportions(triples, null, yLongest ? { upAxis: 'y' } : {});
      if (m && m.measured) props = m;
    } catch (e) { /* fall back to DETECT_PARTS */ }
  }
  const parts = detectPartsForProportions(props, bbox);
  const confidence = {};
  for (const part of parts) {
    const pt = [cx + part.pos[0] * h, part.pos[1] * h, cz + part.pos[2] * h];
    const count = countNearPoint(norm, pt, part.r * h);
    confidence[part.id] = { label: part.label, count, confidence: partConfidence(count) };
  }
  const values = Object.values(confidence).map((c) => c.confidence);
  const overall = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  const facing = estimateFacing(norm, height, cz);
  const pose = checkTPose(norm, height, cx);
  const symmetry = checkSymmetry(norm, cx);

  if (quad.isQuadruped) {
    return {
      kind: 'quadruped', refuse: true,
      reason: `Không phải humanoid: thân dài gấp ${quad.ratio.toFixed(2)} lần chiều cao (${quad.reason}) — AccuRIG chỉ rig nhân vật 2 chân.`,
      suggestion: 'Dùng trang Hoạt ảnh (rig 4 chân, 26 xương) hoặc trang Basic AI (tự nhận diện 4 chân) để rig nhân vật này.',
      confidence, overall, facing, pose, symmetry, quadruped: quad, feetOffset: y0,
    };
  }
  if (overall < 50) {
    return {
      kind: 'unknown', refuse: true,
      reason: `Không nhận diện được humanoid (độ tin cậy trung bình ${overall}% < 50%) — mesh có thể không phải dạng người, hoặc tư thế quá lạ.`,
      suggestion: 'Kiểm tra lại 12 điểm ở Bước 1 (đặc biệt tư thế T/A + tay chân tách khỏi thân) rồi import lại.',
      confidence, overall, facing, pose, symmetry, quadruped: quad, feetOffset: y0,
    };
  }
  return {
    kind: 'humanoid', refuse: false, reason: null,
    suggestion: null, confidence, overall, facing, pose, symmetry, quadruped: quad, feetOffset: y0,
  };
}
