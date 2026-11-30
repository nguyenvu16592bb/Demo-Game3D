// js/meshy-transform.js — Bước Căn chỉnh (Transform) trước khi đặt marker.
// Rotate X/Y/Z (trục Y quan trọng nhất: 0/90/180/-90 + thanh trượt tinh
// chỉnh, xoay mặt về phía trước), Offset X/Y (chỉ humanoid — đưa về giữa
// tâm + chân lên mặt đất), Height (mặc định 1.7 m humanoid, quadruped giữ
// nguyên kích thước gốc). Kiểm tra 3 điều kiện rồi mới cho "Tiếp theo":
// đứng giữa Origin, mặt hướng +Z, bàn chân đúng Y=0.
// LƯU Ý Orc: mũ giáp có sừng + giáp vai có gai là hình học lồi lõm phức
// tạp, dễ khiến AI nhầm khớp vai/cổ — cảnh báo rõ + gợi ý tách riêng giáp
// vai ra và gắn lại bằng tay trong Blender sau khi rig xong.
import { detectFacing, checkGroundAndOrigin } from './meshy-limits.js';

export const ROTATE_Y_PRESETS = [0, 90, 180, -90];
export const TRANSFORM_DEFAULTS = { rotX: 0, rotY: 0, rotZ: 0, offsetX: 0, offsetY: 0, heightMeters: 1.7 };

// Áp transform lên danh sách điểm [x,y,z]: xoay X/Y/Z (độ) quanh gốc,
// tịnh tiến offset, scale đều về chiều cao mục tiêu.
export function applyTransformParams(positions, params, currentHeight) {
  const { rotX = 0, rotY = 0, rotZ = 0, offsetX = 0, offsetY = 0, heightMeters = null } = params || {};
  const ax = (rotX * Math.PI) / 180, ay = (rotY * Math.PI) / 180, az = (rotZ * Math.PI) / 180;
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  const scale = heightMeters && currentHeight ? heightMeters / currentHeight : 1;
  return positions.map(([x, y, z]) => {
    // Xoay Y rồi X rồi Z.
    let X = cy * x + sy * z;
    let Z = -sy * x + cy * z;
    let Y = y;
    let Y2 = cx * Y - sx * Z;
    let Z2 = sx * Y + cx * Z;
    let X2 = cz * X - sz * Y2;
    let Y3 = sz * X + cz * Y2;
    return [X2 * scale + offsetX, Y3 * scale + offsetY, Z2 * scale];
  });
}
// 3 điều kiện căn chỉnh (từ bbox + facing đã đo).
export function checkAlignmentConditions(positions, bbox) {
  const ground = checkGroundAndOrigin(bbox);
  const facing = detectFacing(positions, bbox);
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const centered = Math.abs(cx) < 0.02 && Math.abs(cz) < 0.02;
  const checks = [
    { id: 'centered', label: 'Đứng giữa Origin', pass: centered, detail: `Tâm X=${cx.toFixed(3)} m, Z=${cz.toFixed(3)} m (cần |X|,|Z| < 0.02 m).` },
    { id: 'facing', label: 'Mặt hướng +Z (về phía trước)', pass: facing.axis === '+z', detail: `Đang hướng ${facing.axis} (độ tin cậy ${(facing.confidence * 100).toFixed(0)}%).` },
    { id: 'feet', label: 'Bàn chân đúng Y=0', pass: Math.abs(ground.feetY ?? 0) < 0.01, detail: `Chân thấp nhất Y=${(ground.feetY ?? 0).toFixed(3)} m.` },
  ];
  return { ok: checks.every((c) => c.pass), checks, facing, ground };
}
export function validateTransform(alignment) {
  const checks = alignment?.checks || [];
  return {
    ok: checks.length === 3 && checks.every((c) => c.pass),
    canProceed: checks.length === 3 && checks.every((c) => c.pass),
    failed: checks.filter((c) => !c.pass).map((c) => c.id),
  };
}
// Phát hiện mũ giáp có sừng + giáp vai có gai (hình học lồi lõm phức tạp):
// đỉnh cao > 0.92H mà lệch trục |x| > 0.25 × rộng → sừng; đỉnh ở vai
// (0.78–0.88H) mà |x| > 0.45 × rộng → gai giáp vai.
export function detectOrcArmor(positions, bbox, height) {
  const width = Math.max(bbox.max[0] - bbox.min[0], 1e-6);
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  let horns = 0, spikes = 0;
  for (const p of positions) {
    const dx = Math.abs(p[0] - cx);
    if (p[1] > 0.92 * height && dx > 0.25 * width) horns++;
    if (p[1] >= 0.78 * height && p[1] <= 0.88 * height && dx > 0.45 * width) spikes++;
  }
  const warn = horns > 20 || spikes > 20;
  return {
    warn, horns, spikes,
    message: warn
      ? `Phát hiện hình học lồi lõm phức tạp: ${horns} đỉnh sừng mũ (cao > 0.92H, lệch trục) + ${spikes} đỉnh gai giáp vai. AI dễ nhầm khớp vai/cổ — khi đặt marker vai, BỎ QUA giáp vai lồi lõm, đặt đúng tiếp giáp tay–thân. Gợi ý: tách riêng giáp vai ra và gắn lại bằng tay trong Blender sau khi rig xong.`
      : 'Không phát hiện sừng mũ / gai giáp vai rõ rệt.',
  };
}
