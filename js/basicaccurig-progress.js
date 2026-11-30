// basicaccurig-progress.js — progress-bar math for the Basic AccuRIG page (pure).
// Own implementation for this page only (same contract as the other pages'
// trackers, user rule 2026-11-29): every long operation shows a bar with a
// real % + the current step + elapsed time, and an ETA ONLY when a real
// speed can be measured — never a fabricated ETA. When the speed is
// unknown the bar shows elapsed time instead.

export function clampPercent(p) {
  if (!Number.isFinite(p)) return 0;
  return Math.max(0, Math.min(100, p));
}

// Overall % from completed/total work units. 0 units -> 0% (not 100%).
export function overallPercent(done, total) {
  if (!total || total <= 0) return 0;
  return clampPercent((done / total) * 100);
}

// "45s" / "1m23s" — display rounding only, never of the measurement.
export function formatElapsed(totalSec) {
  const s = Math.max(0, Math.floor(totalSec || 0));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

// "còn ~1m05s" / "còn ~12s"; null when no ETA can be measured.
export function formatETA(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return null;
  return `còn ~${formatElapsed(sec)}`;
}

// ETA in seconds from measured speed, or null when it cannot be measured:
// nothing done yet, nothing left, or no elapsed time to divide by.
export function estimateETA(done, total, elapsedMs) {
  if (!done || done <= 0 || !total || total <= done || !elapsedMs || elapsedMs <= 0) return null;
  const rate = done / elapsedMs; // units per ms
  const remaining = total - done;
  return remaining / rate / 1000;
}

// A small tracker for one long operation: steps advance the bar by real
// fractions, sub-steps inside a step report measured fracs (0..1).
// nowFn is injectable so Node tests can drive the clock.
export function createProgressTracker(totalSteps, nowFn = () => Date.now()) {
  let startedAt = null;
  let stepIndex = 0;
  let stepFrac = 0;
  let stepLabel = '';
  let cancelled = false;
  return {
    start(label) {
      startedAt = nowFn();
      stepIndex = 0;
      stepFrac = 0;
      stepLabel = label || '';
      cancelled = false;
    },
    setStep(i, label, frac = 0) {
      stepIndex = Math.max(0, Math.min(i, totalSteps - 1));
      stepLabel = label || '';
      stepFrac = Math.max(0, Math.min(1, frac || 0));
      return this.snapshot();
    },
    setStepFrac(frac) {
      stepFrac = Math.max(0, Math.min(1, frac || 0));
      return this.snapshot();
    },
    cancel() { cancelled = true; return { cancelled: true }; },
    snapshot() {
      const elapsedMs = startedAt == null ? 0 : nowFn() - startedAt;
      const done = stepIndex + stepFrac;
      const pct = totalSteps > 0 ? overallPercent(done, totalSteps) : 0;
      const etaSec = estimateETA(done, totalSteps, elapsedMs);
      return {
        pct, stepIndex, stepLabel, cancelled,
        elapsedSec: elapsedMs / 1000,
        elapsedText: formatElapsed(elapsedMs / 1000),
        etaSec, etaText: formatETA(etaSec),
      };
    },
  };
}
