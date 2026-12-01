// playback.js — pure playback-loop helpers (boss1-Walk fix, error 3).
// No THREE, no DOM: Node-testable (test/test-playback-loop.js).
// BUG 3 (measured 2026-12-01, real headless Chromium on animation.html):
//   (1) tick() advanced with `time += min(clock.getDelta(), 0.1) * speed`,
//       so any frame slower than 100 ms LOST wall time — after importing
//       boss1 rAF ran ~6.5 frames/s (median gap 67 ms, p90 118 ms, max 6 s),
//       i.e. the timeline crawled well below real speed (1–8% in the worst
//       runs). The 0.1 s clamp is the code fault; the slow frames are the
//       environment trigger. Fix: advance by the FULL wall-clock dt.
//   (2) tick() sampled tracks by PHASE (idx = floor(u * (n-1))) instead of
//       by TIME — wrong on non-uniform keyframes (at t = 1.0 s on
//       times [0, 0.2, 2.0] the old formula returns values[1] = 30, the
//       correct time-based sample is 56.67). Fix: sampleTrackAt()
//       (js/clip-tracks.js) in the viewer tick.
//   (3) tick() silently skipped every track whose bone was null in the
//       bone map (`if (!bone) continue`). Fix: findSkippedTracks() /
//       diagnosePlayback() — the viewer stores the diagnosis on the
//       playing object and the page shows it (track coverage in the
//       playback diagnostics line).
export function advancePlaybackTime(state, dt) {
  const duration = state?.duration ?? 0;
  const speed = state?.speed ?? 1;
  const loop = state?.loop ?? true;
  let time = state?.time ?? 0;
  // duration <= 0: nothing can play.
  if (!(duration > 0)) return { time: 0, ended: true };
  // No (or negative) elapsed time: hold position. A non-looping clip
  // already at its end stays ended.
  if (!(dt > 0)) return { time, ended: !loop && time >= duration };
  // FULL wall-clock step — deliberately NO 0.1 s clamp (see header):
  // a 500 ms frame advances 0.5 s of clip, not 0.1 s.
  time += dt * speed;
  if (loop) {
    // Wrap with % (handles several loops in one step, and negative time
    // if speed < 0). u = time / duration stays in [0, 1).
    time = ((time % duration) + duration) % duration;
    return { time, ended: false };
  }
  if (time >= duration) return { time: duration, ended: true };
  return { time, ended: false };
}

// Every track tick() would skip because its bone is null/undefined in the
// bone map. Returns [{bone, axis, unit}] — one entry per skipped track.
export function findSkippedTracks(clip, boneMap) {
  const tracks = clip?.tracks || [];
  const skipped = [];
  for (const tr of tracks) {
    if (!boneMap || !boneMap[tr.bone]) skipped.push({ bone: tr.bone, axis: tr.axis, unit: tr.unit });
  }
  return skipped;
}

// {total, played, skipped, skippedTracks, coverage} — coverage is the
// fraction of the clip's tracks that actually reach a bone (1.0 = all).
export function diagnosePlayback(clip, boneMap) {
  const tracks = clip?.tracks || [];
  const total = tracks.length;
  const skippedTracks = findSkippedTracks(clip, boneMap);
  const skipped = skippedTracks.length;
  const played = total - skipped;
  return { total, played, skipped, skippedTracks, coverage: total ? played / total : 1 };
}
