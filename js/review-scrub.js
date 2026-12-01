// review-scrub.js — pure REVIEW-preview + timeline-scrub helpers
// (boss1-Walk fix, errors 7 + 9). No THREE, no DOM: Node-testable
// (test/test-review-scrub.js).
//
// CURRENT FLOW (measured 2026-12-01, before this fix — read the code,
// do not re-derive from the live page):
//  (A) REVIEW preview: js/retarget.js generateRetarget() returns STATUS
//      ONLY (Ready / REVIEW / FAIL / BLOCKED) — there is no baked
//      "retargeted clip" object. The retargeted playback IS the source
//      clip's tracks played through the CURRENT target bone map
//      (js/app.js previewClip() -> boneMapForPlayback() -> viewer.play(),
//      which since error 3 uses wall-clock tick + time-based
//      sampleTrackAt). But the REVIEW dialog (tools/animation.html
//      #review-dialog, js/app.js onApplySelected) had NO preview button
//      at all — only "Đã xem — Accept & Apply" and "Hủy" — so the user
//      was asked to "watch the whole clip on the target mesh" with no
//      way to do it from the dialog, and ▶ Phát replayed
//      state.previewClipId (whatever clip was previewed BEFORE Generate,
//      i.e. the old clip, 0.0° deviation from the previous pose).
//      Fix: a "Xem trước clip REVIEW" button in the dialog that closes
//      the dialog (so the viewport is visible) and plays the FIRST
//      REVIEW clip through previewClip() — the retargeted playback —
//      and the clip ▶ button records whether the previewed clip is a
//      REVIEW clip (state.lastPreview.review).
//  (B) Timeline scrub: tools/animation.html #timeline had ONE handler,
//      js/app.js `$('timeline').oninput`: it set viewer.playing.time
//      ONLY when a clip was playing, and updated NOTHING else — no
//      time label, no mesh pose, no pending position. When stopped,
//      viewer.playing is null (viewer.stop() clears it), so dragging
//      the slider changed only the slider's own value; the label stayed
//      ("0.75 / 1.33s"), the pose stayed, and the next Phát called
//      previewClip() -> viewer.play() which resets time to 0 (or, when
//      playing, the 100 ms interval overwrote the slider from p.time).
//      The 100 ms interval that refreshes label + slider ran ONLY while
//      viewer.playing existed, so a stopped/paused page never refreshed
//      either. The clip card ".res" span only ever showed the retarget
//      status (or "Chưa chạy" / notRun) — nothing ever wrote "Đang
//      chạy" while a clip played.
//      Fix: viewer.seekTo(t) (js/viewer.js) poses the mesh at t and
//      remembers it as the resume point whether playing or stopped;
//      the scrub handler updates label + pose immediately, Phát resumes
//      from the scrubbed position (pendingSeek), the label/slider sync
//      runs every rAF tick via viewer.onTick (chained, not replacing
//      the deform guard's handler) with the 100 ms interval kept as a
//      fallback, and the card status syncs to "Đang chạy" while its
//      clip is the one playing.
export function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

// Scrub position (slider fraction 0..1) -> clip time in seconds.
// Duration <= 0 or a non-finite fraction is safe: 0.
export function seekTimeFromFrac(frac, duration) {
  const d = Number(duration);
  if (!(d > 0)) return 0;
  return clamp01(frac) * d;
}

// Clip time -> slider value 0..100 (rounded, as the <input type=range>
// expects). Duration <= 0 is safe: 0.
export function sliderValueFromTime(time, duration) {
  const d = Number(duration);
  if (!(d > 0)) return 0;
  return Math.round(clamp01(Number(time) / d) * 100);
}

// "0.75 / 1.33s" — the exact #time-label format previewClip() writes.
export function formatTimeLabel(time, duration) {
  const t = Number.isFinite(Number(time)) ? Number(time) : 0;
  const d = Number.isFinite(Number(duration)) ? Number(duration) : 0;
  return `${t.toFixed(2)} / ${d.toFixed(2)}s`;
}

// First clip id whose retarget status is REVIEW (the one the dialog's
// preview button plays), or null when there is no REVIEW result.
export function firstReviewClipId(results) {
  const list = Array.isArray(results) ? results : [];
  const r = list.find((x) => x && x.status === 'REVIEW');
  return r ? r.clipId : null;
}

// All REVIEW clip ids, in result order.
export function reviewClipIds(results) {
  const list = Array.isArray(results) ? results : [];
  return list.filter((x) => x && x.status === 'REVIEW').map((x) => x.clipId);
}

// Is this clip currently in REVIEW state?
export function isReviewClip(clipId, results) {
  const list = Array.isArray(results) ? results : [];
  return list.some((x) => x && x.clipId === clipId && x.status === 'REVIEW');
}

// Card status key: 'playing' while this clip is the one playing,
// otherwise its retarget status, otherwise 'notRun' ("Chưa chạy").
// The app maps 'playing' -> i18n clipPlaying ("Đang chạy") and
// 'notRun' -> i18n notRun; any other value is already a status string.
export function clipCardStatus({ clipId, playingClipId, isPlaying, result }) {
  if (isPlaying && clipId != null && playingClipId != null && clipId === playingClipId) return 'playing';
  if (result && typeof result.status === 'string' && result.status) return result.status;
  return 'notRun';
}

// Where Phát (previewClip) must (re)start a clip: the pending scrub
// position when it belongs to THIS clip, else 0 (restart from the
// beginning — the pre-fix behaviour for a fresh play).
// pendingSeek is {clipId, time} | null.
export function resolvePlayStartTime({ clipId, pendingSeek }) {
  if (pendingSeek && pendingSeek.clipId === clipId && Number.isFinite(Number(pendingSeek.time))) {
    return Math.max(0, Number(pendingSeek.time));
  }
  return 0;
}

// Next play-generation value when the USER presses Stop. The deform
// guard's repairPlaybackWithEngine() replays the clip after an engine
// fix only when viewer._rbdPlayGen is unchanged since the repair
// started — but it cannot tell the engine's own viewer.stop() apart
// from the user's Stop, so a user Stop during a repair would resurrect
// the clip (and its card back to "Đang chạy"). Bumping the generation
// on user Stop makes the existing gate refuse the replay. The engine's
// internal stops never go through the Stop button, so they never bump.
export function bumpPlayGeneration(gen) {
  const n = Number(gen);
  return (Number.isFinite(n) ? n : 0) + 1;
}
