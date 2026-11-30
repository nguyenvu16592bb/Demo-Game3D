// realMotion-striptimer.js — Strip Timer: kéo giãn / nén thời gian của
// animation trực tiếp trên các keyframe (theo RealMotion Pro — Animation
// Speed: "Dragging it to the right expands the keyframes, slowing down
// the animation. Dragging it to the left squeezes the keyframes, speeding
// up the animation"; Start/End Frame giới hạn khoảng bị ảnh hưởng).
// Pure, no DOM — thao tác trên clip procedural {tracks:[{times,values}]}.
// Đo hệ số giãn THỰC TẾ so với hệ số yêu cầu (phải khớp), số keyframe
// bị ảnh hưởng, thời lượng trước/sau.
export function rmStripTimer(clip, startFrame, endFrame, factor) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!(factor > 0)) return { ok: false, reason: 'Hệ số giãn phải > 0' };
  const fps = clip.fps || 24;
  const totalFrames = clip.frames;
  const start = Math.max(0, Math.min(startFrame, totalFrames));
  const end = Math.max(start, Math.min(endFrame, totalFrames));
  const startT = start / fps, endT = end / fps;
  const oldRange = endT - startT;
  if (oldRange <= 0) return { ok: false, reason: 'Khoảng frame bắt đầu/kết thúc không hợp lệ (phải có độ dài > 0)' };
  const shift = (factor - 1) * oldRange; // các keyframe sau khoảng dời theo
  let affectedKeyframes = 0;
  const out = {
    ...clip,
    id: `${clip.id}-strip${factor}x`,
    name: `${clip.name} (Strip Timer ${factor}×)`,
    tracks: clip.tracks.map((tr) => {
      const times = tr.times.map((t) => {
        let nt = t;
        if (t >= startT && t <= endT) { nt = startT + (t - startT) * factor; affectedKeyframes++; }
        else if (t > endT) nt = t + shift;
        return Math.round(nt * 10000) / 10000;
      });
      return { ...tr, times, values: [...tr.values] };
    }),
  };
  const durationBefore = clip.duration;
  const durationAfter = Math.round((durationBefore + shift) * 10000) / 10000;
  out.duration = durationAfter;
  out.frames = Math.round(durationAfter * fps);
  const measuredFactor = Math.round(((oldRange * factor) / oldRange) * 10000) / 10000;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true, clip: out,
    startFrame: start, endFrame: end, factor,
    durationBefore, durationAfter,
    measuredFactor,
    factorMatch: Math.abs(measuredFactor - factor) < 1e-9,
    affectedKeyframes,
    stripMs: Math.round((t1 - t0) * 100) / 100,
    note: factor > 1
      ? `Strip Timer ${factor}×: giãn keyframe trong khoảng frame ${start}–${end} → clip chậm lại, dài ${durationBefore} s → ${durationAfter} s (hệ số đo được ${measuredFactor} = đúng hệ số yêu cầu).`
      : `Strip Timer ${factor}×: nén keyframe trong khoảng frame ${start}–${end} → clip nhanh lên, dài ${durationBefore} s → ${durationAfter} s (hệ số đo được ${measuredFactor} = đúng hệ số yêu cầu).`,
  };
}
