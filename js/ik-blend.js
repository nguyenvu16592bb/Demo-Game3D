// ik-blend.js — IK/FK blend mượt (vòng mở rộng IK).
// PURE module: không THREE, không DOM — chỉ toán mảng, import được bằng Node.
// Khác với arp-ikfk.js (ikFkBlend: trộn 1 trọng số tức thời cho chuỗi 3
// xương) và realMotion-ikfk.js (snap/bake IK↔FK theo keyframe), module này
// làm CHUYỂN TRỌNG SỐ THEO THỜI GIAN + ĐO ĐỘ GIẬT khi chuyển: góc khớp
// nhảy tối đa bao nhiêu độ trong 1 khung hình ở 30 fps, và chuyển phải
// dài bao nhiêu khung mới giữ được dưới ngưỡng 2°/khung.
//
// Quy ước: góc tính bằng độ; trộn góc dùng hiệu ngắn nhất (wrap về
// [-180, 180]) để không quay vòng dài khi IK/FK lệch nhau qua ±180°.

const DEG2RAD = Math.PI / 180;

export const BLEND_MAX_JUMP_DEG_PER_FRAME = 2; // ngưỡng giật: 2°/khung @30fps
export const BLEND_DEFAULT_FPS = 30;

// ---------- hàm ease (u trong [0, 1]) ----------
// Mỗi ease có độ dốc lớn nhất (maxSlope) — chính nó quyết định độ nhảy
// lớn nhất mỗi khung: maxJump = |Δgóc| * maxSlope / số_khung.
export const EASES = {
  linear: { fn: (u) => u, maxSlope: 1.0 },
  smoothstep: { fn: (u) => u * u * (3 - 2 * u), maxSlope: 1.5 },
  easeInOutCubic: {
    fn: (u) => (u < 0.5 ? 4 * u * u * u : 1 - ((-2 * u + 2) ** 3) / 2),
    maxSlope: 1.5,
  },
};

export function easeValue(ease, u) {
  const e = EASES[ease] || EASES.smoothstep;
  const c = Math.max(0, Math.min(1, u));
  return e.fn(c);
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function wrap180(d) {
  let v = d % 360;
  if (v > 180) v -= 360;
  if (v < -180) v += 360;
  return v;
}

// ---------- trọng số theo thời gian ----------
// blendWeightAt(t): trọng số IK tại thời điểm t (giây) trong một lần
// chuyển bắt đầu ở start, dài duration (giây), từ from -> to.
export function blendWeightAt(t, { start = 0, duration = 0.5, from = 0, to = 1, ease = 'smoothstep' } = {}) {
  if (!(duration > 0)) return clamp01(to);
  const u = clamp01((t - start) / duration);
  return from + (to - from) * easeValue(ease, u);
}

// blendWeights: toàn bộ dãy trọng số của một lần chuyển, lấy mẫu theo
// khung hình ở fps. Trả về [{frame, t, weight}] — frame 0 là lúc bắt đầu
// (weight = from), frame cuối là lúc kết thúc (weight = to).
export function blendWeights({ from = 0, to = 1, duration = 0.5, fps = BLEND_DEFAULT_FPS, ease = 'smoothstep' } = {}) {
  if (!(duration > 0)) throw new Error('duration phải > 0 (giây).');
  if (!(fps > 0)) throw new Error('fps phải > 0.');
  const frames = Math.max(1, Math.round(duration * fps));
  const out = [];
  for (let f = 0; f <= frames; f++) {
    out.push({
      frame: f,
      t: Math.round((f / fps) * 10000) / 10000,
      weight: Math.round(blendWeightAt(f / fps, { start: 0, duration, from, to, ease }) * 10000) / 10000,
    });
  }
  return out;
}

// ---------- trộn góc ----------
// blendAngles(fkAngles, ikAngles, w): góc sau trộn ở trọng số w.
// Dùng hiệu ngắn nhất từng khớp nên IK=-170° / FK=+170° trộn ra ~180°,
// không quay vòng 340°.
export function blendAngles(fkAngles, ikAngles, w) {
  if (!Array.isArray(fkAngles) || !Array.isArray(ikAngles) || fkAngles.length !== ikAngles.length) {
    throw new Error('fkAngles và ikAngles phải là 2 mảng cùng độ dài.');
  }
  const weight = clamp01(w);
  return fkAngles.map((fk, i) => {
    const v = fk + wrap180(ikAngles[i] - fk) * weight;
    return Math.round(v * 10000) / 10000;
  });
}

// Dãy góc đã trộn theo từng khung của một lần chuyển.
export function blendAnglesSequence(fkAngles, ikAngles, weights) {
  return weights.map(({ frame, t, weight }) => ({
    frame, t, weight,
    angles: blendAngles(fkAngles, ikAngles, weight),
  }));
}

// ---------- đo độ giật ----------
// measureBlendJump: nhảy góc lớn nhất (độ) giữa 2 khung liên tiếp trong
// một dãy góc đã trộn — đo trên MỌI khớp, trả về khung + khớp tệ nhất.
export function measureBlendJump(sequence) {
  if (!sequence || sequence.length < 2) return { ok: false, reason: 'Cần >= 2 khung để đo độ giật.' };
  let maxJumpDeg = 0, worstFrame = -1, worstJoint = -1;
  const perFrameMax = [];
  for (let f = 1; f < sequence.length; f++) {
    const a = sequence[f - 1].angles, b = sequence[f].angles;
    let m = 0, mj = -1;
    for (let j = 0; j < b.length; j++) {
      const d = Math.abs(wrap180(b[j] - a[j]));
      if (d > m) { m = d; mj = j; }
    }
    perFrameMax.push(Math.round(m * 100) / 100);
    if (m > maxJumpDeg) { maxJumpDeg = m; worstFrame = sequence[f].frame; worstJoint = mj; }
  }
  return {
    ok: true,
    maxJumpDeg: Math.round(maxJumpDeg * 100) / 100,
    worstFrame, worstJoint,
    perFrameMax,
  };
}

// Số khung TỐI THIỂU để chuyển một chênh lệch góc cho trước mà không
// vượt ngưỡng giật (công thức giải tích từ độ dốc lớn nhất của ease:
// maxJump = |Δ| * maxSlope / N <= ngưỡng  ->  N >= |Δ| * maxSlope / ngưỡng).
export function requiredBlendFrames(angleDiffDeg, maxJumpDeg = BLEND_MAX_JUMP_DEG_PER_FRAME, ease = 'smoothstep') {
  const e = EASES[ease] || EASES.smoothstep;
  const diff = Math.abs(angleDiffDeg);
  if (diff <= 0) return 1;
  return Math.max(1, Math.ceil((diff * e.maxSlope) / maxJumpDeg));
}

export function requiredBlendDuration(angleDiffDeg, maxJumpDeg = BLEND_MAX_JUMP_DEG_PER_FRAME, ease = 'smoothstep', fps = BLEND_DEFAULT_FPS) {
  return Math.round((requiredBlendFrames(angleDiffDeg, maxJumpDeg, ease) / fps) * 1000) / 1000;
}

// ---------- kiểm tra một lần chuyển ----------
// checkBlend: trộn FK->IK (hoặc IK->FK khi from/to đảo) trong duration
// cho trước rồi đo độ giật thật trên dãy khung. ok = maxJump <= ngưỡng.
// Trả về cả số khung yêu cầu để người gọi kéo dài chuyển nếu chưa đạt.
export function checkBlend(fkAngles, ikAngles, { duration = 0.5, fps = BLEND_DEFAULT_FPS, ease = 'smoothstep', from = 0, to = 1, maxJumpDeg = BLEND_MAX_JUMP_DEG_PER_FRAME } = {}) {
  const weights = blendWeights({ from, to, duration, fps, ease });
  const sequence = blendAnglesSequence(fkAngles, ikAngles, weights);
  const jump = measureBlendJump(sequence);
  const diffs = fkAngles.map((fk, i) => Math.abs(wrap180(ikAngles[i] - fk)));
  const maxDiff = Math.max(...diffs);
  const reqFrames = requiredBlendFrames(maxDiff, maxJumpDeg, ease);
  return {
    ok: jump.ok && jump.maxJumpDeg <= maxJumpDeg,
    maxJumpDeg: jump.maxJumpDeg,
    worstFrame: jump.worstFrame,
    worstJoint: jump.worstJoint,
    maxAngleDiffDeg: Math.round(maxDiff * 100) / 100,
    frames: weights.length - 1,
    duration,
    fps, ease, from, to,
    requiredFrames: reqFrames,
    requiredDurationS: Math.round((reqFrames / fps) * 1000) / 1000,
    maxJumpAllowedDeg: maxJumpDeg,
  };
}

// blendTransition: một lần chuyển hoàn chỉnh — dãy trọng số + dãy góc +
// đo giật + kết luận đạt/không đạt ngưỡng 2°/khung.
export function blendTransition(fkAngles, ikAngles, opts = {}) {
  const check = checkBlend(fkAngles, ikAngles, opts);
  const weights = blendWeights({
    from: opts.from ?? 0, to: opts.to ?? 1,
    duration: opts.duration ?? 0.5, fps: opts.fps ?? BLEND_DEFAULT_FPS,
    ease: opts.ease ?? 'smoothstep',
  });
  return {
    ...check,
    weights,
    sequence: blendAnglesSequence(fkAngles, ikAngles, weights),
  };
}
