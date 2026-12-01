// ik-footlock.js — Foot Lock wrapper quanh js/ba-real.js (vòng mở rộng IK).
// PURE module: không THREE, không DOM — chỉ toán mảng, import được bằng Node.
// KHÔNG copy code ba-real.js: mọi phép đo/sửa đều gọi detectStance,
// measureFootSlide, buildFootLockCorrection, sampleTrajectoryAt và
// fkTwoBone2D từ './ba-real.js'. Module này chỉ thêm lớp mặt phẳng đất,
// kiểm tra khóa được/không, và ĐO LẠI độc lập bàn chân sau khóa bằng FK
// trên đúng frame stance GỐC (xem ghi chú trong ba-real.js: đo lại trên
// stance mới sẽ nhặt nhầm frame swing thành stance).
//
// Quy ước (kế thừa ba-real.js):
//   - trajectory: [{t, x, y, z}] vị trí thế giới của bàn chân / hông, y up.
//   - mặt phẳng đất: y = groundY (mặc định 0, đặt được theo file thật).
//   - stance: frame bàn chân thấp (trong 15% biên độ cao, theo detectStance).
//   - clip procedural: {tracks: [{bone, axis, unit, times, values}]},
//     track đùi có bone = legKey ('legL' | 'legR'), unit 'deg'.

import {
  detectStance,
  measureFootSlide,
  buildFootLockCorrection,
  sampleTrajectoryAt,
  sampleTrackValue,
  fkTwoBone2D,
} from './ba-real.js';

export const GROUND_Y_DEFAULT = 0;
// Bàn chân được coi là "chạm đất" khi điểm thấp nhất của quỹ đạo cách
// mặt đất không quá 50 mm (dung sai đo / bàn chân dày).
export const GROUND_CONTACT_TOL_MM = 50;

// ---------- mặt phẳng đất ----------
export function createGroundPlane(groundY = GROUND_Y_DEFAULT) {
  if (!Number.isFinite(groundY)) throw new Error('groundY phải là số hữu hạn (m).');
  return { groundY };
}

// Độ cao thấp nhất của bàn chân so với mặt đất (mm, âm = chìm dưới đất).
export function footClearance(trajectory, groundY = GROUND_Y_DEFAULT) {
  if (!trajectory || !trajectory.length) return { ok: false, reason: 'Quỹ đạo rỗng.' };
  const minY = Math.min(...trajectory.map((p) => p.y));
  const maxY = Math.max(...trajectory.map((p) => p.y));
  const clearanceMm = Math.round((minY - groundY) * 1000 * 10) / 10;
  return {
    ok: true, minY, maxY, groundY, clearanceMm,
    reachesGround: clearanceMm <= GROUND_CONTACT_TOL_MM,
  };
}

// ---------- stance + trượt (wrapper) ----------
// Trả về stance của ba-real + thông tin mặt đất. stanceFrames cho trước
// (đo lại clip đã khóa) được tôn trọng nguyên vẹn.
export function detectStanceFrames(trajectory, { groundY = GROUND_Y_DEFAULT } = {}) {
  const st = detectStance(trajectory);
  const clear = footClearance(trajectory, groundY);
  return {
    ...st, groundY,
    clearanceMm: clear.ok ? clear.clearanceMm : null,
    reachesGround: clear.ok ? clear.reachesGround : false,
  };
}

// Đo trượt chân (mm) trên một quỹ đạo. stanceFrames: frame stance của
// quỹ đạo GỐC — bắt buộc truyền khi đo clip đã khóa (xem đầu file).
export function measureSlide(trajectory, { groundY = GROUND_Y_DEFAULT, stanceFrames = null } = {}) {
  const m = measureFootSlide(trajectory, stanceFrames);
  const clear = footClearance(trajectory, groundY);
  return {
    ...m, groundY,
    clearanceMm: clear.ok ? clear.clearanceMm : null,
    reachesGround: clear.ok ? clear.reachesGround : false,
    slideMm: m.ok ? m.slideMm : null,
  };
}

// ---------- kiểm tra khóa được không (trước khi sửa) ----------
export function lockableCheck(clip, legKey, hipTraj, footTraj, l1, l2, { groundY = GROUND_Y_DEFAULT } = {}) {
  const reasons = [];
  const thighTr = (clip.tracks || []).find((t) => t.bone === legKey && t.unit !== 'm');
  if (!thighTr) reasons.push(`Clip không có track đùi ${legKey}.`);
  if (!hipTraj || hipTraj.length < 2) reasons.push('Thiếu quỹ đạo hông (cần >= 2 mẫu).');
  if (!footTraj || footTraj.length < 2) reasons.push('Thiếu quỹ đạo bàn chân (cần >= 2 mẫu).');
  if (!(l1 > 0) || !(l2 > 0)) reasons.push('Độ dài đùi/cẳng phải > 0.');
  let stance = null, slide = null;
  const warnings = [];
  if (footTraj && footTraj.length >= 2) {
    stance = detectStanceFrames(footTraj, { groundY });
    slide = measureSlide(footTraj, { groundY });
    if (!stance.frames.length) reasons.push('Không tìm thấy frame stance nào.');
    else if (stance.frames.length < 2) reasons.push('Không đủ frame stance để khóa.');
    if (!stance.reachesGround) reasons.push(`Bàn chân không chạm đất (điểm thấp nhất cách mặt đất ${stance.clearanceMm} mm).`);
    // Tầm với tại heel strike: hông -> điểm khóa có trong tầm đùi + cẳng?
    // Đây là CẢNH BÁO, không phải lỗi chặn: buildFootLockCorrection vẫn
    // chạy và kẹp về tầm xa nhất, nhưng sẽ báo unreachableFrames và bàn
    // chân không khóa trúng điểm plant ở những frame đó (khóa bất khả thi
    // về mặt vật lý: chân ngắn hơn khoảng cách hông -> điểm plant).
    if (stance.heelStrike >= 0 && hipTraj && hipTraj[stance.heelStrike]) {
      const plant = footTraj[stance.heelStrike];
      const hip = hipTraj[stance.heelStrike];
      const d = Math.hypot(plant.x - hip.x, plant.y - hip.y, plant.z - hip.z);
      if (d > l1 + l2 + 1e-9) warnings.push(`Điểm khóa ngoài tầm với tại heel strike (${Math.round(d * 1000)} mm > ${Math.round((l1 + l2) * 1000)} mm) — khóa sẽ kẹp về tầm xa nhất.`);
    }
  }
  return {
    ok: reasons.length === 0, reasons, warnings,
    stanceFrames: stance ? stance.frames.length : 0,
    slideBeforeMm: slide && slide.ok ? slide.slideMm : null,
    clearanceMm: stance ? stance.clearanceMm : null,
  };
}

// ---------- áp foot lock + đo lại độc lập ----------
// Gọi buildFootLockCorrection rồi TÁI DỰNG quỹ đạo bàn chân đã sửa bằng
// FK 2 đốt (fkTwoBone2D) trên đúng frame stance gốc và đo trượt lại.
// slideAfterMeasuredMm là số đo độc lập (không phải con số dự đoán nội
// bộ của ba-real); hai số này phải khớp nhau trong vài mm — nếu lệch
// lớn thì mô hình 2D không còn mô tả được clip thật (VD: chân văng ngang).
export function applyFootLock(clip, legKey, calfKey, hipTraj, footTraj, l1, l2, { groundY = GROUND_Y_DEFAULT } = {}) {
  const pre = lockableCheck(clip, legKey, hipTraj, footTraj, l1, l2, { groundY });
  if (!pre.ok) return { ok: false, reason: pre.reasons.join(' '), precheck: pre };
  const res = buildFootLockCorrection(clip, legKey, calfKey, hipTraj, footTraj, l1, l2);
  if (!res.ok) return { ...res, precheck: pre };
  // Tái dựng bàn chân đã sửa bằng FK trên frame stance gốc.
  const stanceFrames = res.heelStrikeFrame >= 0
    ? detectStance(footTraj).frames : [];
  const corrected = res.clip;
  const thighTr = corrected.tracks.find((t) => t.bone === legKey && t.unit !== 'm');
  const calfTr = corrected.tracks.find((t) => t.bone === calfKey && t.unit !== 'm');
  const plant = footTraj[res.heelStrikeFrame];
  const lateral = plant.x - hipTraj[res.heelStrikeFrame].x;
  const rebuilt = footTraj.map((p) => ({ ...p }));
  for (const f of stanceFrames) {
    const ft = footTraj[f];
    const hip = hipTraj[f];
    const th = sampleTrackValue(thighTr, ft.t);
    const ca = calfTr ? sampleTrackValue(calfTr, ft.t) : 0;
    const fk = fkTwoBone2D(l1, l2, th, ca);
    rebuilt[f] = { t: ft.t, x: hip.x + lateral, y: hip.y + fk.up, z: hip.z + fk.fwd };
  }
  const after = measureFootSlide(rebuilt, stanceFrames);
  const slideAfterMeasuredMm = after.ok ? after.slideMm : null;
  const slideBeforeMm = res.slideBeforeMm;
  return {
    ...res,
    ok: true,
    groundY,
    slideBeforeMm,
    slideAfterMeasuredMm,
    slideAfterPredictedMm: res.slideAfterPredictedMm,
    predictionGapMm: slideAfterMeasuredMm === null ? null
      : Math.abs(slideAfterMeasuredMm - res.slideAfterPredictedMm),
    reductionPct: slideBeforeMm > 0 && slideAfterMeasuredMm !== null
      ? Math.round((1 - slideAfterMeasuredMm / slideBeforeMm) * 1000) / 10 : 0,
    precheck: pre,
  };
}

// Báo cáo gọn một lần khóa (dùng cho log đo): trước/sau + % giảm.
export function footLockSummary(locked) {
  if (!locked || !locked.ok) return { ok: false, reason: locked ? locked.reason : 'Không có kết quả khóa.' };
  return {
    ok: true,
    slideBeforeMm: locked.slideBeforeMm,
    slideAfterPredictedMm: locked.slideAfterPredictedMm,
    slideAfterMeasuredMm: locked.slideAfterMeasuredMm,
    predictionGapMm: locked.predictionGapMm,
    reductionPct: locked.reductionPct,
    lockedFrames: locked.lockedFrames,
    totalFrames: locked.totalFrames,
    maxKneeFlexDeg: locked.maxKneeFlexDeg,
    unreachableFrames: locked.unreachableFrames,
    lockPoint: locked.lockPoint,
  };
}

export { sampleTrajectoryAt };
