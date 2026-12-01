// basicaccurig-prep.js — 15-point mesh preparation checklist (pure).
// AccuRIG step 1 (phần 4 bước 1 + phần 10 best practice của phân tích):
// the mesh must be clean BEFORE auto-rig — T/A-pose, limbs separated,
// sane proportions, applied transforms, real-world scale (1 unit = 1 m),
// origin between the feet, clean normals/manifold, no hair/robe hiding
// joints, no overlaps, sensible mesh split, upright, no tail/wings/extra
// limbs. Each check returns {id, label, status: 'pass'|'warn'|'fail',
// detail, fix} — a WARN never blocks, a FAIL tells exactly how to fix it
// (and which ones the page's "Tự sửa" button can fix automatically).
//
// MỞ RỘNG (AccuRIG Nâng cao, Character Creator — 12 → 15 điểm):
//   13. a-pose-angle — khuyến nghị A-pose tay xuôi 30–45° (weight vai/
//       nách tự nhiên hơn T-pose ngang 90°);
//   14. freeze-scale — Freeze transforms: Scale về (1,1,1);
//   15. facing-z — mặt hướng +Z (AccuRIG/Meshy đều yêu cầu).
//
// Input (world coords as imported — NOT rig-space, so origin/scale are
// measured on the file itself):
//   positions: flat xyz array (length 3n)
//   height: bbox Y size (m)
//   bbox: {min: [x,y,z], max: [x,y,z]}
//   indices: flat triangle indices or null (no triangles -> manifold check
//     is "warn / không đo được", never guessed)
//   meshes: number of meshes in the file (0 = unknown)
//   transform: decomposeTransform() result or null (null = not measured)
//   sampled: true when positions are a sample (counts are approximate)

import { checkTPose, estimateFacing } from './accurig-core.js';

export const PREP_CHECKS = [
  { id: 'pose', label: 'Tư thế T/A rõ ràng' },
  { id: 'a-pose-angle', label: 'A-pose tay xuôi 30–45° (khuyến nghị CC)' },
  { id: 'limbs-separated', label: 'Tay chân tách khỏi thân' },
  { id: 'head-ratio', label: 'Tỉ lệ đầu / chiều cao hợp lý' },
  { id: 'transform', label: 'Đã apply transform / scale' },
  { id: 'freeze-scale', label: 'Freeze transforms (Scale = 1,1,1)' },
  { id: 'scale', label: 'Scale thực tế (1 unit = 1 m)' },
  { id: 'origin', label: 'Origin ở giữa 2 chân / gần hips' },
  { id: 'normals', label: 'Normals / manifold sạch' },
  { id: 'hair-cloak', label: 'Tóc / áo choàng không che khớp' },
  { id: 'overlap', label: 'Mesh không chồng / lún' },
  { id: 'mesh-split', label: 'Gộp / tách mesh hợp lý' },
  { id: 'horizontal', label: 'Nhân vật đứng thẳng (không nằm ngang)' },
  { id: 'facing-z', label: 'Mặt hướng +Z' },
  { id: 'extra-limbs', label: 'Không đuôi / cánh / tay thừa' },
];

const H = (height) => Math.max(height, 1e-6);

// Count verts in a box (fractions of H, rig-space centred x/z is NOT
// assumed — the caller passes world positions and the bbox centre).
function countInBox(positions, height, x0, x1, y0, y1, z0, z1, cx, cz) {
  const h = H(height);
  let n = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i] - cx, y = positions[i + 1], z = positions[i + 2] - cz;
    if (x >= x0 * h && x <= x1 * h && y >= y0 * h && y <= y1 * h && z >= z0 * h && z <= z1 * h) n++;
  }
  return n;
}

function checkPose(positions, height, cx) {
  const r = checkTPose(positions, height, cx);
  if (r.pose === 'T' || r.pose === 'A') {
    return { id: 'pose', status: 'pass', detail: `Tư thế ${r.pose} rõ (góc tay ${r.armAngleDeg}°, ${r.armVerts} đỉnh tay).`, fix: null };
  }
  if (r.pose === 'hanging') {
    return { id: 'pose', status: 'warn', detail: 'Tay buông sát thân — khớp tay có thể lệch; xoay tay ra T/A rồi import lại sẽ chính xác hơn.', fix: 'Xoay tay ra tư thế T/A trong Blender rồi import lại.' };
  }
  return { id: 'pose', status: 'warn', detail: `Tư thế không rõ (${r.pose}, góc tay ${r.armAngleDeg}°).`, fix: 'Đưa nhân vật về T-pose hoặc A-pose rõ ràng.' };
}

function checkAPoseAngle(positions, height, cx) {
  // Góc tay đo từ checkTPose: 0° = ngang (T-pose), −45° = xuôi 45° (A-pose),
  // −90° = buông thẳng. CC khuyến nghị tay xuôi 30–45° để weight vai/nách
  // tự nhiên hơn (T-pose ngang làm vai bẹp khi hạ tay xuống).
  const r = checkTPose(positions, height, cx);
  const deg = r.armAngleDeg == null ? null : Math.abs(r.armAngleDeg);
  if (deg == null) {
    return { id: 'a-pose-angle', status: 'warn', detail: 'Không đo được góc tay (không thấy đỉnh tay).', fix: null };
  }
  if (deg >= 30 && deg <= 45) {
    return { id: 'a-pose-angle', status: 'pass', detail: `A-pose tay xuôi ${deg.toFixed(0)}° — góc lý tưởng, weight vai/nách tự nhiên nhất.`, fix: null };
  }
  if (deg >= 15 && deg <= 60) {
    return { id: 'a-pose-angle', status: 'warn', detail: `Góc tay ${deg.toFixed(0)}° — rig được, nhưng lý tưởng là 30–45° (vai/nách sẽ tự nhiên hơn).`, fix: 'Xoay tay về A-pose 30–45° trong Blender rồi import lại.' };
  }
  return { id: 'a-pose-angle', status: 'warn', detail: `Góc tay ${deg.toFixed(0)}° — tay quá ngang hoặc quá dốc; weight vai có thể bẹp khi hạ tay.`, fix: 'Xoay tay về A-pose 30–45° trong Blender rồi import lại.' };
}

function checkFreezeScale(transform) {
  if (!transform || !Array.isArray(transform.scale)) {
    return { id: 'freeze-scale', status: 'warn', detail: 'Chưa đo được scale của transform (không có thông tin matrix).', fix: null };
  }
  const s = transform.scale;
  const frozen = s.every((v) => Math.abs(v - 1) <= 0.001);
  if (frozen) {
    return { id: 'freeze-scale', status: 'pass', detail: 'Scale đã freeze (1,00 × 1,00 × 1,00).', fix: null };
  }
  return { id: 'freeze-scale', status: 'fail', detail: `Scale chưa freeze (${s.map((v) => v.toFixed(2)).join(' × ')}) — xương sẽ đặt sai tỉ lệ nếu không bake.`, fix: 'Trong Blender: chọn mesh, Ctrl+A → Scale (hoặc All Transforms).' };
}

function checkFacingZ(positions, height) {
  const r = estimateFacing(positions, height);
  if (r.facing === '+Z' && r.confidence >= 0.6) {
    return { id: 'facing-z', status: 'pass', detail: `Mặt hướng +Z (độ tin cậy ${r.confidence}).`, fix: null };
  }
  if (r.facing === '+Z') {
    return { id: 'facing-z', status: 'warn', detail: `Mặt hướng +Z nhưng độ tin cậy thấp (${r.confidence}) — mũi chân không rõ hướng.`, fix: 'Kiểm tra lại hướng mặt của nhân vật trong Blender.' };
  }
  if (r.facing === '-Z') {
    return { id: 'facing-z', status: 'fail', detail: `Nhân vật quay lưng (−Z, độ tin cậy ${r.confidence}) — AccuRIG sẽ đặt khớp ngược.`, fix: 'Xoay nhân vật 180° quanh trục Y trong Blender rồi import lại.' };
  }
  return { id: 'facing-z', status: 'warn', detail: 'Không xác định được hướng mặt (không thấy bàn chân).', fix: null };
}

function checkLimbsSeparated(positions, height, cx, cz) {
  const h = H(height);
  const armVerts = countInBox(positions, height, 0.15, 10, 0.55, 0.85, -10, 10, cx, cz);
  const gapVerts = countInBox(positions, height, 0.09, 0.13, 0.60, 0.80, -10, 10, cx, cz)
    + countInBox(positions, height, -0.13, -0.09, 0.60, 0.80, -10, 10, cx, cz);
  if (armVerts < 20) {
    return { id: 'limbs-separated', status: 'fail', detail: `Chỉ ${armVerts} đỉnh ở vùng tay (cần ≥ 20) — tay chân dính liền vào thân.`, fix: 'Tách tay/chân khỏi thân trong Blender (di chuyển mesh tay ra ngoài) rồi import lại.' };
  }
  if (gapVerts > 0.5 * armVerts) {
    return { id: 'limbs-separated', status: 'warn', detail: `${gapVerts} đỉnh ở khe nách (vùng tay ${armVerts}) — tay có thể dính một phần vào thân.`, fix: 'Kiểm tra vùng nách: tách mesh tay khỏi thân nếu dính.' };
  }
  return { id: 'limbs-separated', status: 'pass', detail: `Tay tách rõ khỏi thân (${armVerts} đỉnh tay, khe nách chỉ ${gapVerts} đỉnh).`, fix: null };
}

function checkHeadRatio(positions, height, bbox) {
  const h = H(height);
  let headTop = -Infinity, headCount = 0, headMaxX = -Infinity, headMinX = Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const y = positions[i + 1];
    if (y / h >= 0.85) {
      headCount++;
      if (y > headTop) headTop = y;
      if (positions[i] < headMinX) headMinX = positions[i];
      if (positions[i] > headMaxX) headMaxX = positions[i];
    }
  }
  if (!headCount || headTop === -Infinity) {
    return { id: 'head-ratio', status: 'fail', detail: 'Không thấy đỉnh nào ở vùng đầu (y ≥ 0.85H) — mesh có thể thiếu đầu hoặc bị cắt.', fix: 'Kiểm tra mesh đầu: nhân vật phải có đầu rõ ràng.' };
  }
  const headH = (headTop - bbox.min[1]) - 0.85 * h; // head above the chin line
  const frac = headH / h;
  if (frac > 0.25) {
    return { id: 'head-ratio', status: 'warn', detail: `Đầu cao ~${(frac * 100).toFixed(0)}% chiều cao (> 25%) — nhân vật chibi/tỉ lệ lạ, auto-detect sẽ cần chỉnh tay nhiều hơn.`, fix: 'Chấp nhận được với chibi — kiểm tra kỹ khớp cổ/vai ở Bước 3.' };
  }
  if (frac < 0.08) {
    return { id: 'head-ratio', status: 'warn', detail: `Đầu chỉ cao ~${(frac * 100).toFixed(0)}% chiều cao (< 8%) — đầu quá nhỏ so với người.`, fix: 'Kiểm tra lại tỉ lệ đầu trong Blender.' };
  }
  return { id: 'head-ratio', status: 'pass', detail: `Đầu cao ~${(frac * 100).toFixed(0)}% chiều cao (${headCount} đỉnh vùng đầu).`, fix: null };
}

function checkTransform(transform) {
  if (!transform) {
    return { id: 'transform', status: 'warn', detail: 'Chưa đo được transform của mesh (không có thông tin matrix).', fix: null };
  }
  if (!transform.needsBake) {
    return { id: 'transform', status: 'pass', detail: 'Transform đã apply (scale 1, không xoay) — bind pose sạch.', fix: null };
  }
  const parts = [];
  if (transform.hasScale) parts.push(`scale ${transform.scale.map((s) => s.toFixed(2)).join('×')}`);
  if (transform.hasRotation) parts.push('có xoay');
  return { id: 'transform', status: 'fail', detail: `Mesh còn ${parts.join(' + ')} trong matrix — xương sẽ đặt sai nếu không bake.`, fix: 'Trong Blender: chọn mesh, Ctrl+A → All Transforms (hoặc bấm "Tự sửa" ở trang này để bake).' };
}

function checkScale(height) {
  const h = H(height);
  if (h >= 0.5 && h <= 2.5) {
    return { id: 'scale', status: 'pass', detail: `Cao ${h.toFixed(2)} m — scale thực tế, 1 unit ≈ 1 m.`, fix: null };
  }
  return { id: 'scale', status: 'fail', detail: `Cao ${h.toFixed(2)} m — quá ${h < 0.5 ? 'nhỏ' : 'lớn'} so với người thật (0.5–2.5 m).`, fix: 'Bấm "Tự sửa" để scale về 1,0 m, hoặc scale lại trong Blender.' };
}

function checkOrigin(bbox, height) {
  const h = H(height);
  const { min, max } = bbox;
  const xOk = min[0] < 0 && max[0] > 0;
  const zOk = min[2] < 0 && max[2] > 0;
  const yOk = Math.abs(min[1]) <= 0.01 * h;
  if (xOk && zOk && yOk) {
    return { id: 'origin', status: 'pass', detail: 'Origin ở giữa 2 chân, chân chạm đất (minY ≈ 0).', fix: null };
  }
  const bad = [];
  if (!xOk) bad.push('origin lệch trái/phải');
  if (!zOk) bad.push('origin lệch trước/sau');
  if (!yOk) bad.push(`chân không chạm đất (minY ${min[1].toFixed(3)} m)`);
  return { id: 'origin', status: 'fail', detail: bad.join('; ') + '.', fix: 'Bấm "Tự sửa" để dời origin về giữa 2 chân + chân chạm đất.' };
}

function checkNormals(positions, indices) {
  let bad = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (!Number.isFinite(positions[i]) || !Number.isFinite(positions[i + 1]) || !Number.isFinite(positions[i + 2])) bad++;
  }
  if (bad) {
    return { id: 'normals', status: 'fail', detail: `${bad} đỉnh có tọa độ NaN/Infinity — mesh lỗi.`, fix: 'Xóa đỉnh lỗi / làm lại mesh trong Blender (Mesh → Clean Up).' };
  }
  if (!indices || !indices.length) {
    return { id: 'normals', status: 'warn', detail: 'Không có index tam giác nên không đo được manifold (mặt suy biến).', fix: null };
  }
  let degen = 0;
  const total = Math.floor(indices.length / 3);
  for (let t = 0; t < total; t++) {
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3;
    const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (nx * nx + ny * ny + nz * nz < 1e-18) degen++;
  }
  if (total && degen / total > 0.05) {
    return { id: 'normals', status: 'warn', detail: `${degen}/${total} tam giác suy biến (${(degen / total * 100).toFixed(1)}%) — mesh có mặt lỗi.`, fix: 'Trong Blender: Mesh → Clean Up → Delete Loose / Degenerate Dissolve.' };
  }
  return { id: 'normals', status: 'pass', detail: `Không có đỉnh lỗi; ${degen}/${total} tam giác suy biến (≤ 5%).`, fix: null };
}

function checkHairCloak(positions, height, cx, cz) {
  const h = H(height);
  let wide = 0, total = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const y = positions[i + 1];
    if (y / h < 0.45 || y / h > 0.85) continue;
    total++;
    const r = Math.hypot(positions[i] - cx, positions[i + 2] - cz);
    if (r > 0.28 * h) wide++;
  }
  if (total && wide / total > 0.10) {
    return { id: 'hair-cloak', status: 'warn', detail: `${(wide / total * 100).toFixed(0)}% đỉnh vùng thân/tay nằm xa trục (> 0.28H) — áo choàng/tóc rộng có thể che khớp vai/khuỷu.`, fix: 'Tách mesh áo choàng/tóc ra mesh riêng, hoặc rig xong rồi kiểm tra khớp ở Bước 3.' };
  }
  return { id: 'hair-cloak', status: 'pass', detail: 'Không thấy áo choàng/tóc rộng che khớp.', fix: null };
}

function checkOverlap(positions) {
  const seen = new Set();
  let dup = 0;
  const n = Math.floor(positions.length / 3);
  for (let i = 0; i < n; i++) {
    const key = `${positions[i * 3].toFixed(4)},${positions[i * 3 + 1].toFixed(4)},${positions[i * 3 + 2].toFixed(4)}`;
    if (seen.has(key)) dup++;
    else seen.add(key);
  }
  if (n && dup / n > 0.02) {
    return { id: 'overlap', status: 'warn', detail: `${dup}/${n} đỉnh trùng tọa độ (${(dup / n * 100).toFixed(1)}%) — mesh có thể chồng/lún 2 lớp.`, fix: 'Trong Blender: chọn toàn bộ đỉnh → M → Merge by Distance.' };
  }
  return { id: 'overlap', status: 'pass', detail: `Không thấy đỉnh trùng đáng kể (${dup}/${n}).`, fix: null };
}

function checkMeshSplit(meshes) {
  if (!meshes) {
    return { id: 'mesh-split', status: 'warn', detail: 'Không đếm được số mesh.', fix: null };
  }
  if (meshes === 1) {
    return { id: 'mesh-split', status: 'pass', detail: '1 mesh duy nhất — gộp, detect chính xác nhất.', fix: null };
  }
  return { id: 'mesh-split', status: 'warn', detail: `${meshes} mesh — tách body/quần áo/tóc là bình thường, nhưng gộp lại thì auto-detect chính xác hơn.`, fix: 'Không bắt buộc — để nguyên cũng rig được.' };
}

function checkHorizontal(bbox) {
  // Upright when height (Y) is the longest bbox side — a lying-down
  // character usually means a wrong FBX up-axis (Z-up) or a quadruped.
  const height = bbox.max[1] - bbox.min[1];
  const len = bbox.max[0] - bbox.min[0];
  const dep = bbox.max[2] - bbox.min[2];
  const longest = Math.max(len, dep);
  if (height >= longest * 1.2) {
    return { id: 'horizontal', status: 'pass', detail: `Đứng thẳng: cao ${height.toFixed(2)} m, dài ${len.toFixed(2)} m, sâu ${dep.toFixed(2)} m.`, fix: null };
  }
  return { id: 'horizontal', status: 'fail', detail: `Cao ${height.toFixed(2)} m nhưng dài ${len.toFixed(2)} m / sâu ${dep.toFixed(2)} m — có thể nằm ngang (sai trục up) hoặc là 4 chân.`, fix: 'Kiểm tra trục up khi xuất file (FBX: Y-up); nếu là 4 chân thì dùng trang Animation (quadruped).' };
}

function checkExtraLimbs(positions, height, cx, cz) {
  const h = H(height);
  let tail = 0, wing = 0;
  const n = Math.floor(positions.length / 3);
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3] - cx, y = positions[i * 3 + 1], z = positions[i * 3 + 2] - cz;
    if (z < -0.15 * h && y / h >= 0.35 && y / h <= 0.75) tail++;
    if (y / h > 0.95 && Math.abs(x) > 0.25 * h) wing++;
  }
  if (n && tail / n > 0.005) {
    return { id: 'extra-limbs', status: 'warn', detail: `${tail} đỉnh sau lưng (z < -0.15H) — có thể có đuôi; AccuRIG humanoid không rig đuôi.`, fix: 'Bỏ đuôi khỏi rig humanoid, hoặc rig đuôi riêng bằng xương từ đường cong (trang Basic AI).' };
  }
  if (n && wing / n > 0.005) {
    return { id: 'extra-limbs', status: 'warn', detail: `${wing} đỉnh cao 2 bên đầu — có thể có cánh/sừng; AccuRIG humanoid không rig cánh.`, fix: 'Rig cánh riêng sau, hoặc dùng rig creature.' };
  }
  return { id: 'extra-limbs', status: 'pass', detail: 'Không thấy đuôi/cánh/tay thừa.', fix: null };
}

// ---------- main entry ----------
// input: {positions (flat), height, bbox, indices|null, meshes, transform|null}
// Returns {checks: [{id,label,status,detail,fix}], passed, warned, failed, allPass}
// Y-NORMALIZATION (sửa 2026-12-01 — gốc biến dạng #1): mọi dải đo theo y
// đều tính từ CHÂN (y=0 tại bbox.min[1]), không bao giờ giả định chân ở
// y tuyệt đối = 0. File có origin ở tâm thân (chân ở y=-0.9H) từng rớt
// oan 3 lỗi limbs-separated / head-ratio / origin rồi chặn cả luồng.
// checkOrigin vẫn nhận bbox GỐC nên lỗi origin thật vẫn bị báo.
export function prepChecklist(input) {
  const { positions, height, bbox } = input;
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const y0 = bbox.min[1];
  const norm = new Float64Array(positions.length);
  for (let i = 0; i + 2 < positions.length; i += 3) {
    norm[i] = positions[i];
    norm[i + 1] = positions[i + 1] - y0;
    norm[i + 2] = positions[i + 2];
  }
  const nbbox = { min: [bbox.min[0], 0, bbox.min[2]], max: [bbox.max[0], bbox.max[1] - y0, bbox.max[2]] };
  const raw = [
    checkPose(norm, height, cx),
    checkAPoseAngle(norm, height, cx),
    checkLimbsSeparated(norm, height, cx, cz),
    checkHeadRatio(norm, height, nbbox),
    checkTransform(input.transform || null),
    checkFreezeScale(input.transform || null),
    checkScale(height),
    checkOrigin(bbox, height),
    checkNormals(norm, input.indices || null),
    checkHairCloak(norm, height, cx, cz),
    checkOverlap(norm),
    checkMeshSplit(input.meshes || 0),
    checkHorizontal(bbox),
    checkFacingZ(norm, height),
    checkExtraLimbs(norm, height, cx, cz),
  ];
  const checks = raw.map((c) => {
    const label = PREP_CHECKS.find((p) => p.id === c.id)?.label || c.id;
    return { ...c, label };
  });
  const passed = checks.filter((c) => c.status === 'pass').length;
  const warned = checks.filter((c) => c.status === 'warn').length;
  const failed = checks.filter((c) => c.status === 'fail').length;
  return { checks, passed, warned, failed, allPass: failed === 0, feetOffset: y0 };
}

// ---------- auto-fix ----------
// Fixes what can be fixed purely from positions: scale to 1.0 m when the
// height is unrealistic, centre x/z on the bbox, feet on y=0. Returns
// {positions (flat, transformed), scale, shift: [dx, dy, dz], heightAfter,
//  applied: [labels]}. Never fakes: if nothing needs fixing, applied is [].
export function autoFixPrep(input) {
  const { positions, height, bbox } = input;
  const h = H(height);
  const applied = [];
  let scale = 1;
  if (h < 0.5 || h > 2.5) {
    scale = 1.0 / h;
    applied.push(`Scale về 1,0 m (từ ${h.toFixed(2)} m, ×${scale.toFixed(3)})`);
  }
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const dx = -cx * scale;
  const dy = -bbox.min[1] * scale;
  const dz = -cz * scale;
  if (Math.abs(cx) > 1e-6 || Math.abs(cz) > 1e-6 || Math.abs(bbox.min[1]) > 1e-6) {
    applied.push(`Dời origin về giữa 2 chân + chân chạm đất (Δ ${dx.toFixed(3)}, ${dy.toFixed(3)}, ${dz.toFixed(3)} m)`);
  }
  const out = new Float64Array(positions.length);
  for (let i = 0; i + 2 < positions.length; i += 3) {
    out[i] = positions[i] * scale + dx;
    out[i + 1] = positions[i + 1] * scale + dy;
    out[i + 2] = positions[i + 2] * scale + dz;
  }
  return {
    positions: Array.from(out),
    scale, shift: [dx, dy, dz],
    heightAfter: h * scale,
    applied,
  };
}
