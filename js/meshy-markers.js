// js/meshy-markers.js — Bước Đặt Marker (7 nhóm marker, màu đúng Meshy).
import { estimateHandWrist } from './meshy-examples.js';
// AI tự đặt trước rồi cho kéo-thả từng marker vào đúng vị trí GIẢI PHẪU:
// khuỷu tay = nếp gấp nơi tay gập (không phải giữa cẳng tay); vai = tiếp
// giáp tay–thân, BỎ QUA giáp vai lồi lõm; cằm = ngay dưới cằm, trên bề mặt
// da, không bị mũ che. Symmetry bật mặc định (đối xứng sang bên kia).
// "Xem trước đi bộ" ngay sau khi đặt xong (1 chu kỳ đi bộ ngắn lộ lỗi
// vai/hông trong 2 giây). Lỗi "Marker nằm ngoài mô hình" → báo lỗi + yêu
// cầu đặt lại tất cả. Quy tắc "dừng sau 2 lần thất bại": đặt lại lần 2 vẫn
// tệ thì hướng về sửa mesh (Remesh/tách phụ kiện), không cho đặt lại lần 3.
// 7 nhóm = 5 cặp (vai, khuỷu, cổ tay, gối, cổ chân) + 2 điểm giữa
// (háng, cằm) = 12 marker. Màu gối (tím) và cổ chân (cyan) là màu trang
// tự gán (Meshy chỉ công khai màu 5 nhóm đầu trong ảnh chụp giao diện).
export const MARKER_GROUPS = [
  { id: 'shoulders', label: 'Vai (Shoulders)', color: '#FFD400', colorName: 'vàng', paired: true, joints: ['Shoulder'], guide: 'Đặt tại tiếp giáp tay–thân. BỎ QUA giáp vai lồi lõm — giáp không phải khớp.' },
  { id: 'elbows', label: 'Khuỷu tay (Elbows)', color: '#00C853', colorName: 'xanh lá', paired: true, joints: ['Elbow'], guide: 'Đặt tại nếp gấp nơi tay gập — không phải giữa cẳng tay.' },
  { id: 'wrists', label: 'Cổ tay (Wrists)', color: '#FF4081', colorName: 'hồng', paired: true, joints: ['Wrist'], guide: 'Đặt tại nếp cổ tay, ngay trước bàn tay.' },
  { id: 'groin', label: 'Háng (Groin)', color: '#FF6D00', colorName: 'cam', paired: false, joints: ['Pelvis', 'Hips'], guide: 'Điểm giữa, giữa hai chân, ngang háng.' },
  { id: 'chin', label: 'Cằm (Chin)', color: '#2962FF', colorName: 'xanh dương', paired: false, joints: ['Neck', 'Head'], guide: 'Ngay dưới cằm, trên bề mặt da — không bị mũ che.' },
  { id: 'knees', label: 'Đầu gối (Knees)', color: '#AA00FF', colorName: 'tím', paired: true, joints: ['Knee'], guide: 'Đặt tại nếp gấp trước gối.' },
  { id: 'ankles', label: 'Cổ chân (Ankles)', color: '#00B8D4', colorName: 'cyan', paired: true, joints: ['Ankle'], guide: 'Đặt tại nếp cổ chân, ngay trên bàn chân.' },
];
export const MARKER_TOTAL = 12; // 5 cặp × 2 + 2 điểm giữa
export const MARKER_MAX_ATTEMPTS = 2;

// Vị trí mặc định theo tỉ lệ chiều cao (AI tự đặt trước).
const DEFAULT_POS = {
  shoulders: { y: 0.82, dx: 0.16 },
  elbows: { y: 0.62, dx: 0.26 },
  wrists: { y: 0.45, dx: 0.30 },
  groin: { y: 0.5, dx: 0 },
  chin: { y: 0.88, dx: 0 },
  knees: { y: 0.28, dx: 0.09 },
  ankles: { y: 0.05, dx: 0.09 },
};
export function autoPlaceMarkers(bbox, height, positions = null) {
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const halfW = (bbox.max[0] - bbox.min[0]) / 2;
  const markers = {};
  for (const g of MARKER_GROUPS) {
    const d = DEFAULT_POS[g.id];
    if (g.paired) {
      markers[g.id] = {
        L: [cx - d.dx * halfW * 2, d.y * height, cz],
        R: [cx + d.dx * halfW * 2, d.y * height, cz],
      };
    } else {
      markers[g.id] = { C: [cx, d.y * height, cz] };
    }
  }
  // Đặt cổ tay/khuỷu theo hình học thật (không dùng vị trí mặc định —
  // tay A-pose và tay buông có khuỷu/cổ tay ở chỗ khác nhau): cổ tay =
  // gốc ngón đo được, khuỷu = điểm giữa vai–cổ tay (nằm trên cánh tay).
  if (positions?.length) {
    const hands = estimateHandWrist(positions, bbox, height);
    if (hands?.length === 2) {
      markers.wrists.L = [...hands[0].hand];
      markers.wrists.R = [...hands[1].hand];
      const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      markers.elbows.L = mid(markers.shoulders.L, markers.wrists.L);
      markers.elbows.R = mid(markers.shoulders.R, markers.wrists.R);
    }
  }
  // Snap từng marker về đỉnh gần nhất (≤ 0.15 m) để marker nằm trên bề
  // mặt model thay vì lơ lửng ngoài không khí.
  if (positions?.length) {
    for (const g of MARKER_GROUPS) {
      for (const side of Object.keys(markers[g.id])) {
        const m = markers[g.id][side];
        let best = null, bestD = 0.15;
        for (const p of positions) {
          const d = Math.hypot(p[0] - m[0], p[1] - m[1], p[2] - m[2]);
          if (d < bestD) { bestD = d; best = p; }
        }
        if (best) markers[g.id][side] = [...best];
      }
    }
  }
  return markers;
}
// Symmetry: gương marker sang bên kia (x → 2*cx − x).
export function mirrorMarker(pos, centerX = 0) {
  return [2 * centerX - pos[0], pos[1], pos[2]];
}
export function mirrorMarkers(markers, centerX = 0) {
  const out = {};
  for (const g of MARKER_GROUPS) {
    if (!markers[g.id]) continue;
    if (g.paired) out[g.id] = { L: markers[g.id].L, R: mirrorMarker(markers[g.id].L, centerX) };
    else out[g.id] = markers[g.id];
  }
  return out;
}
// Kiểm tra marker nằm ngoài mô hình: khoảng cách tới đỉnh gần nhất > 0.05 m.
export function validateMarkers(markers, positions) {
  const errors = [];
  const flat = [];
  for (const g of MARKER_GROUPS) {
    const m = markers[g.id];
    if (!m) { errors.push({ group: g.id, code: 'marker_missing', message: `Thiếu marker ${g.label}.` }); continue; }
    for (const side of Object.keys(m)) flat.push({ group: g.id, side, pos: m[side] });
  }
  for (const { group, side, pos } of flat) {
    let best = Infinity;
    for (const p of positions) {
      const d = Math.hypot(p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]);
      if (d < best) best = d;
      if (best <= 0.05) break;
    }
    if (best > 0.05) {
      const g = MARKER_GROUPS.find((x) => x.id === group);
      errors.push({ group, side, code: 'marker_outside_model', message: `Marker ${g.label} (${side}) nằm ngoài mô hình (cách bề mặt gần nhất ${best.toFixed(3)} m) — đặt lại tất cả marker.` });
    }
  }
  // Háng + cằm phải gần trục giữa.
  for (const id of ['groin', 'chin']) {
    const m = markers[id]?.C;
    if (m && Math.abs(m[0]) > 0.05) {
      errors.push({ group: id, side: 'C', code: 'marker_off_center', message: `Marker ${MARKER_GROUPS.find((g) => g.id === id).label} lệch trục giữa (${m[0].toFixed(3)} m) — kéo về giữa.` });
    }
  }
  return { ok: errors.length === 0, errors, count: flat.length };
}
// Quy tắc "dừng sau 2 lần thất bại": attempt 1 fail → được đặt lại;
// attempt 2 fail → hướng về sửa mesh, không cho đặt lại lần 3.
export function recordMarkerAttempt(attempts, ok) {
  const n = attempts + 1;
  if (ok) return { attempts: n, allowed: true, action: 'done', message: 'Marker đặt tốt — tiếp tục.' };
  if (n < MARKER_MAX_ATTEMPTS) {
    return { attempts: n, allowed: true, action: 'retry', message: `Đặt marker lần ${n} chưa đạt — được đặt lại lần ${n + 1} (tối đa ${MARKER_MAX_ATTEMPTS} lần).` };
  }
  return {
    attempts: n, allowed: false, action: 'fix-mesh',
    message: `Đặt lại lần ${n} vẫn tệ — DỪNG đặt marker. Sửa mesh trước: Remesh về ≤ 300.000 tris, tách phụ kiện/giáp vai, tạo lại A/T-pose; đừng đặt lại point trên mesh hỏng.`,
  };
}
