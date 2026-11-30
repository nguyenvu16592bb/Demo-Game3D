// realMotion-viewport.js — Direct 3D Viewport: tweak / blend / reverse /
// smooth trực tiếp trên clip, KHÔNG cần Graph Editor hay NLA Editor
// (theo RealMotion Pro thật). Pure, no DOM/THREE — thao tác trên dữ liệu
// track của clip procedural {tracks:[{bone,axis,unit,times,values}]}.
// Mọi thao tác đều đo được hiệu ứng bằng số (không bịa số).
// Nguồn: trang bán RealMotion Pro — "Direct Workflow from 3D Viewport:
// Tweak, blend, reverse, and smooth animations effortlessly".

function cloneClip(clip) {
  return { ...clip, tracks: clip.tracks.map((t) => ({ ...t, times: [...t.times], values: [...t.values] })) };
}

function trackRange(values) {
  return { min: Math.min(...values), max: Math.max(...values) };
}

// Jerk ước lượng: trung bình |v[i+1] - 2v[i] + v[i-1]| (độ lệch bậc 2 —
// proxy cho độ giật của chuyển động). Dùng cùng một định nghĩa trước/sau
// smooth nên tỉ lệ giảm là đo thật, không phải số bịa.
export function rmJerkOfTrack(values) {
  if (values.length < 3) return 0;
  let s = 0;
  for (let i = 1; i < values.length - 1; i++) s += Math.abs(values[i + 1] - 2 * values[i] + values[i - 1]);
  return Math.round((s / (values.length - 2)) * 10000) / 10000;
}

export function rmClipJerk(clip) {
  if (!clip.tracks.length) return 0;
  const per = clip.tracks.map((t) => rmJerkOfTrack(t.values));
  return Math.round((per.reduce((a, b) => a + b, 0) / per.length) * 10000) / 10000;
}

// Tweak: cộng một offset (độ) vào 1 track (bone+axis) — tinh chỉnh trực
// tiếp trong viewport, không mở Graph Editor.
export function rmTweakClip(clip, bone, axis, offsetDeg) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const out = cloneClip(clip);
  const tr = out.tracks.find((t) => t.bone === bone && t.axis === axis);
  if (!tr) return { ok: false, reason: `Clip không có track ${bone}/${axis}` };
  if (tr.unit === 'm') return { ok: false, reason: `Track ${bone}/${axis} là track vị trí (m), tweak chỉ áp cho track góc (deg)` };
  const before = trackRange(tr.values);
  tr.values = tr.values.map((v) => Math.round((v + offsetDeg) * 10000) / 10000);
  const after = trackRange(tr.values);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, clip: out, bone, axis, offsetDeg,
    maxChangeDeg: Math.abs(offsetDeg),
    rangeBefore: [before.min, before.max], rangeAfter: [after.min, after.max],
    tweakMs: Math.round((t1 - t0) * 100) / 100,
    note: 'Tweak trực tiếp trong viewport (RealMotion): cộng offset vào track, không cần Graph Editor.',
  };
}

function resampleTrack(tr, times) {
  // Nội suy tuyến tính track gốc về đúng các mốc thời gian mới.
  const vals = times.map((t) => {
    if (t <= tr.times[0]) return tr.values[0];
    if (t >= tr.times[tr.times.length - 1]) return tr.values[tr.times.length - 1];
    let i = 0;
    while (i < tr.times.length - 2 && tr.times[i + 1] < t) i++;
    const t0 = tr.times[i], t1 = tr.times[i + 1];
    const u = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
    return tr.values[i] + (tr.values[i + 1] - tr.values[i]) * u;
  });
  return vals;
}

// Blend 2 clip: trộn theo trọng số w (0 = chỉ clip A, 1 = chỉ clip B)
// trên các track chung (bone+axis). Đo lệch góc tối đa so với từng clip gốc.
export function rmBlendClips(clipA, clipB, weight) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const w = Math.max(0, Math.min(1, weight));
  const out = cloneClip(clipA);
  out.id = `${clipA.id}+${clipB.id}`;
  out.name = `Blend ${clipA.name} + ${clipB.name}`;
  let blendedTracks = 0, maxDevFromA = 0, maxDevFromB = 0;
  for (const tr of out.tracks) {
    const tb = clipB.tracks.find((x) => x.bone === tr.bone && x.axis === tr.axis && x.unit === tr.unit);
    if (!tb) continue;
    const bVals = resampleTrack(tb, tr.times);
    tr.values = tr.values.map((v, i) => {
      const bv = (1 - w) * v + w * bVals[i];
      const dA = Math.abs(bv - v), dB = Math.abs(bv - bVals[i]);
      if (dA > maxDevFromA) maxDevFromA = dA;
      if (dB > maxDevFromB) maxDevFromB = dB;
      return Math.round(bv * 10000) / 10000;
    });
    blendedTracks++;
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, clip: out, weight: w, blendedTracks,
    totalTracksA: clipA.tracks.length, totalTracksB: clipB.tracks.length,
    maxDevFromADeg: Math.round(maxDevFromA * 100) / 100,
    maxDevFromBDeg: Math.round(maxDevFromB * 100) / 100,
    duration: clipA.duration, blendMs: Math.round((t1 - t0) * 100) / 100,
    note: `Blend trực tiếp trong viewport (RealMotion): w=${w} — 0 = giữ nguyên clip A, 1 = chuyển hẳn sang clip B. Chỉ trộn các track chung (bone+axis); track riêng giữ nguyên.`,
  };
}

// Reverse: đảo ngược thời gian clip — nhân vật đi/chạy ngược lại.
export function rmReverseClip(clip) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const out = cloneClip(clip);
  out.id = `${clip.id}-reversed`;
  out.name = `${clip.name} (đảo ngược)`;
  let maxChangeDeg = 0;
  for (const tr of out.tracks) {
    const before = [...tr.values];
    const n = tr.times.length;
    const newTimes = tr.times.map((t) => Math.round((clip.duration - t) * 10000) / 10000).reverse();
    const newVals = [...tr.values].reverse();
    for (let i = 0; i < n; i++) {
      const d = Math.abs(newVals[i] - before[i]);
      if (d > maxChangeDeg) maxChangeDeg = d;
    }
    tr.times = newTimes;
    tr.values = newVals;
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, clip: out, duration: clip.duration,
    firstValueBefore: clip.tracks[0] ? clip.tracks[0].values[0] : 0,
    firstValueAfter: out.tracks[0] ? out.tracks[0].values[0] : 0,
    maxChangeDeg: Math.round(maxChangeDeg * 100) / 100,
    reverseMs: Math.round((t1 - t0) * 100) / 100,
    note: 'Reverse (RealMotion v1.5): đảo ngược clip 1 click — frame đầu thành frame cuối, chuyển động chạy ngược.',
  };
}

// Smooth: làm mịn track bằng trung bình trượt (cửa sổ window, lẻ).
// Clip procedural là vòng lặp kín (seam: frame cuối = frame đầu) nên
// làm mịn theo kiểu vòng tròn (wrap-around theo chu kỳ N = số frame),
// KHÔNG co cửa sổ ở biên — co cửa sổ ở biên tạo kink làm jerk TĂNG.
// Đo jerk ước lượng trước/sau + tỉ lệ giảm %.
export function rmSmoothClip(clip, window = 3) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const win = Math.max(3, window % 2 === 0 ? window + 1 : window);
  const half = Math.floor(win / 2);
  const jerkBefore = rmClipJerk(clip);
  const out = cloneClip(clip);
  out.id = `${clip.id}-smooth`;
  out.name = `${clip.name} (làm mịn)`;
  for (const tr of out.tracks) {
    const v = tr.values;
    const n = v.length - 1; // chu kỳ: frame cuối trùng frame đầu (seam)
    tr.values = v.map((_, i) => {
      let s = 0;
      for (let k = -half; k <= half; k++) {
        const j = ((i + k) % n + n) % n; // wrap-around vòng tròn
        s += v[j];
      }
      return Math.round((s / win) * 10000) / 10000;
    });
    // Giữ seam tuyệt đối: frame cuối = frame đầu.
    tr.values[tr.values.length - 1] = tr.values[0];
  }
  const jerkAfter = rmClipJerk(out);
  const reductionPct = jerkBefore > 0 ? Math.round((1 - jerkAfter / jerkBefore) * 1000) / 10 : 0;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, clip: out, window: win,
    jerkBefore, jerkAfter, reductionPct,
    smoothMs: Math.round((t1 - t0) * 100) / 100,
    note: `Smooth trực tiếp trong viewport (RealMotion): trung bình trượt cửa sổ ${win} frame — jerk ước lượng ${jerkBefore} → ${jerkAfter} (giảm ${reductionPct}%).`,
  };
}
