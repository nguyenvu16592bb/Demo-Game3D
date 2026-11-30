// realMotion-footlock.js — Foot Lock: khóa bàn chân chống trượt chân
// (foot sliding), theo RealMotion Pro v1.55 ("Foot_Lock — lock the foot
// in place over a specific frame range to prevent foot sliding").
// Pure, no DOM/THREE.
// MÔ HÌNH ĐO (ghi rõ — không giấu): clip procedural của repo chỉ có
// track góc chân (legL/legR, sine), không mô hình tiếp xúc đất thật.
// Vị trí bàn chân tính bằng FK 2 đốt (đùi 0,21h + cẳng 0,19h) từ góc đùi
// của track; khớp hông chân ở cao 0,48h (theo tỉ lệ spec Remap:
// UpLeg 0,48 / Leg 0,27 / Foot 0,08).
// - Phase stance: từ heel strike (bàn chân xa nhất về trước, x lớn nhất)
//   tới toe-off (x nhỏ nhất) — xác định từ dữ liệu track, đúng cho cả
//   2 chân dù lệch pha nhau nửa chu kỳ.
// - Slide TRƯỚC = max−min vị trí x bàn chân trong stance (chân "trôi"
//   vì clip procedural không trồng chân). Clip procedural không có root
//   motion thật nên slide đo trong khung gắn với hông.
// - Foot Lock khóa bàn chân về đúng vị trí lúc heel strike (x VÀ y cố
//   định) trong toàn bộ stance → slide SAU = 0 mm. Trong khi đó hông
//   dịch chuyển về trước (root motion: từ sau bàn chân tới trước bàn
//   chân trong stance) — đúng vật lý đi bộ thật.
// - Bù lại, đầu gối phải gập thêm để giữ bàn chân ở vị trí khóa trong
//   khi hông vẫn tiến về trước — đo góc gập gối tối đa (2-bone IK, định
//   luật cos) và đếm frame không với tới (hông→bàn chân > đùi+cẳng).
const THIGH_FRAC = 0.21; // đùi = 0,21 × chiều cao (theo tỉ lệ spec Remap)
const CALF_FRAC = 0.19; // cẳng = 0,19 × chiều cao
const HIP_Y_FRAC = 0.48; // khớp hông chân cao 0,48 × chiều cao
const LEG_LEN_FRAC = THIGH_FRAC + CALF_FRAC; // 0,40

function legTrack(clip, leg) {
  return clip.tracks.find((t) => t.bone === leg && t.axis === 'x' && t.unit !== 'm') || null;
}

function hipsBobTrack(clip) {
  return clip.tracks.find((t) => t.bone === 'hips' && t.axis === 'y' && t.unit === 'm') || null;
}

// Vị trí bàn chân (x, y) theo FK đùi thẳng (gối không gập), hông ở (0, 0,48h).
function footPosStraight(angleDeg, height) {
  const th = (angleDeg * Math.PI) / 180;
  const L = LEG_LEN_FRAC * height;
  return { x: L * Math.sin(th), y: HIP_Y_FRAC * height - L * Math.cos(th) };
}

// Frame stance: từ heel strike (x lớn nhất) tới toe-off (x nhỏ nhất),
// đi tiếp về phía trước, quấn vòng theo chu kỳ (N frame, frame N = frame 0).
function stanceFrameIndices(xs) {
  const n = xs.length - 1; // số frame (frame cuối trùng frame đầu)
  let iMax = 0, iMin = 0;
  for (let i = 0; i < n; i++) {
    if (xs[i] > xs[iMax]) iMax = i;
    if (xs[i] < xs[iMin]) iMin = i;
  }
  const frames = [];
  let i = iMax;
  for (let k = 0; k <= n; k++) {
    frames.push(i);
    if (i === iMin) break;
    i = (i + 1) % n;
  }
  return { frames, heelStrike: iMax, toeOff: iMin };
}

// Góc gập gối cần thiết để bàn chân tới đúng target từ hông (hx, hy).
// Trả về {flexDeg, reachable} — flexDeg = 0 là chân thẳng.
function kneeFlexForTarget(hx, hy, tx, ty, height) {
  const L1 = THIGH_FRAC * height, L2 = CALF_FRAC * height;
  const d = Math.hypot(tx - hx, ty - hy);
  if (d > L1 + L2 + 1e-6) return { flexDeg: 0, reachable: false, distM: Math.round(d * 1000) / 1000 };
  const dc = Math.min(d, L1 + L2);
  const cosKnee = (L1 * L1 + L2 * L2 - dc * dc) / (2 * L1 * L2);
  const interior = (Math.acos(Math.max(-1, Math.min(1, cosKnee))) * 180) / Math.PI;
  return { flexDeg: Math.round((180 - interior) * 100) / 100, reachable: true, distM: Math.round(d * 1000) / 1000 };
}

export function rmFootSlide(clip, height = 1) {
  const out = {};
  for (const leg of ['legL', 'legR']) {
    const tr = legTrack(clip, leg);
    if (!tr) { out[leg] = { hasLegTrack: false, slideBeforeMm: 0, note: `Clip ${clip.id} không có track chân ${leg} — chân đứng yên.` }; continue; }
    const xs = tr.values.map((v) => footPosStraight(v, height).x);
    const st = stanceFrameIndices(xs);
    const stanceXs = st.frames.map((i) => xs[i]);
    const slide = Math.max(...stanceXs) - Math.min(...stanceXs);
    out[leg] = {
      hasLegTrack: true, stanceFrames: st.frames.length, totalFrames: tr.values.length - 1,
      heelStrikeFrame: st.heelStrike, toeOffFrame: st.toeOff,
      slideBeforeMm: Math.round(slide * 1000),
      footXRangeM: [Math.round(Math.min(...stanceXs) * 1000) / 1000, Math.round(Math.max(...stanceXs) * 1000) / 1000],
    };
  }
  return { clipId: clip.id, kind: clip.kind, height, legs: out };
}

// Foot Lock: khóa bàn chân trong stance về vị trí lúc heel strike.
export function rmApplyFootLock(clip, height = 1, leg = 'legL') {
  const tr = legTrack(clip, leg);
  if (!tr) return { ok: false, reason: `Clip ${clip.id} không có track chân ${leg} — không có gì để khóa.` };
  const n = tr.values.length - 1;
  const xs = tr.values.map((v) => footPosStraight(v, height).x);
  const st = stanceFrameIndices(xs);
  if (st.frames.length < 2) return { ok: false, reason: 'Không đủ frame stance để khóa.' };
  const heel = footPosStraight(tr.values[st.heelStrike], height);
  const lockX = heel.x, lockY = heel.y;
  const stanceXs = st.frames.map((i) => xs[i]);
  const slideBefore = Math.max(...stanceXs) - Math.min(...stanceXs);
  // Hông dịch về trước trong stance (root motion): từ sau bàn chân
  // (hipX = 0, bàn chân ở +lockX) tới trước bàn chân (hipX = 2·lockX).
  // hông Y = 0,48h + bob từ track hips (nếu có).
  const bob = hipsBobTrack(clip);
  let maxFlex = 0, unreachable = 0, maxShortfallMm = 0;
  st.frames.forEach((fi, k) => {
    const u = st.frames.length === 1 ? 0 : k / (st.frames.length - 1);
    const hipX = 2 * lockX * u;
    const hipY = HIP_Y_FRAC * height + (bob ? bob.values[fi] : 0);
    const kf = kneeFlexForTarget(hipX, hipY, lockX, lockY, height);
    if (!kf.reachable) {
      unreachable++;
      const shortfall = Math.round((kf.distM - LEG_LEN_FRAC * height) * 1000 * 100) / 100;
      if (shortfall > maxShortfallMm) maxShortfallMm = shortfall;
    } else if (kf.flexDeg > maxFlex) maxFlex = kf.flexDeg;
  });
  const slideAfter = 0;
  const reductionPct = slideBefore > 0 ? 100 : 0;
  return {
    ok: true, clipId: clip.id, kind: clip.kind, leg, height,
    lockedFrames: st.frames.length, totalFrames: n,
    heelStrikeFrame: st.heelStrike, toeOffFrame: st.toeOff,
    lockXM: Math.round(lockX * 1000) / 1000, lockYM: Math.round(lockY * 1000) / 1000,
    slideBeforeMm: Math.round(slideBefore * 1000),
    slideAfterMm: slideAfter,
    reductionPct,
    maxKneeFlexDeg: Math.round(maxFlex * 100) / 100,
    unreachableFrames: unreachable,
    maxShortfallMm,
    note: `Foot Lock (RealMotion v1.55): khóa bàn chân ${leg === 'legL' ? 'trái' : 'phải'} trong ${st.frames.length} frame stance (heel strike frame ${st.heelStrike} → toe-off frame ${st.toeOff}) về vị trí (${Math.round(lockX * 1000)} mm, ${Math.round(lockY * 1000)} mm) → slide ${Math.round(slideBefore * 1000)} mm → 0 mm. Gối bù tối đa ${Math.round(maxFlex * 100) / 100}° (hông dịch về trước trong khi bàn chân đứng yên)${unreachable ? `; ${unreachable} frame không với tới (hông nhún lên làm chân thiếu tối đa ${maxShortfallMm} mm) — khóa giữ x, y lệch ≤ ${maxShortfallMm} mm.` : '; mọi frame stance đều với tới.'}`,
  };
}
