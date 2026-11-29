// basicrig-progress.js — pure progress math for the Basic Rig page (no DOM).
// The page shows ONE progress panel for every long operation (Auto Gen,
// Bind, GLB export, Weight Paint strokes). Rules, enforced here so the
// Node harness can test them:
//   * Overall % = (finished steps + current step fraction) / total steps.
//     A step with measurable sub-progress (Bind: vertices processed)
//     reports its real fraction; a fast step reports 0 while running and
//     counts as finished when the next step starts.
//   * ETA is only estimated when a real rate exists (done > 0 over elapsed
//     time). Otherwise it is null — the UI shows elapsed time only and
//     NEVER invents an ETA.
//   * Percent is always clamped to 0..100.

export function clampPercent(p) {
  if (!Number.isFinite(p)) return 0;
  return Math.max(0, Math.min(100, p));
}

// doneSteps: fully finished steps (0-based count), currentFrac: 0..1 of the
// running step, totalSteps: total. E.g. step 3/6 at 50% -> (2 + 0.5)/6.
export function overallPercent(doneSteps, currentFrac, totalSteps) {
  if (!totalSteps || totalSteps <= 0) return 0;
  const done = Math.max(0, Math.min(totalSteps, doneSteps));
  const frac = Math.max(0, Math.min(1, currentFrac || 0));
  return clampPercent(((done + frac) / totalSteps) * 100);
}

// Remaining seconds from a measured rate, or null when no rate exists.
// done/total are work units (e.g. vertices), elapsedMs the time so far.
export function estimateETA(done, total, elapsedMs) {
  if (!total || total <= 0) return null;
  if (!done || done <= 0) return null;
  if (!elapsedMs || elapsedMs <= 0) return null;
  if (done >= total) return 0;
  const rate = done / (elapsedMs / 1000); // units per second
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const remaining = (total - done) / rate;
  if (!Number.isFinite(remaining) || remaining < 0) return null;
  return remaining;
}

// "12.3 s" under a minute, "1:05" at/over a minute. Always real elapsed.
export function formatElapsed(ms) {
  const s = Math.max(0, ms / 1000);
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

// "còn ~12 s" / "còn ~1:05". Returns '' when etaSec is null (no ETA shown).
export function formatETA(etaSec) {
  if (etaSec == null || !Number.isFinite(etaSec) || etaSec < 0) return '';
  if (etaSec < 1) return 'còn < 1 s';
  if (etaSec < 60) return `còn ~${Math.round(etaSec)} s`;
  const m = Math.floor(etaSec / 60);
  const sec = Math.round(etaSec % 60);
  return `còn ~${m}:${String(sec).padStart(2, '0')}`;
}
