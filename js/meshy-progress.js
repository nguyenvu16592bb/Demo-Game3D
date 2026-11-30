// meshy-progress.js — progress tracker for the Meshy Pipeline page (pure).
// Same contract as the other pages' trackers, written fresh for this page:
// percent is only ever computed from measured steps, ETA is only shown
// when a real speed exists — never fabricated.

export function clampPercent(p) {
  if (!isFinite(p)) return 0;
  return Math.max(0, Math.min(100, p));
}

export function overallPercent(done, total) {
  if (!total || total <= 0) return 0;
  return clampPercent((done / total) * 100);
}

export function formatElapsed(totalSec) {
  const s = Math.max(0, totalSec);
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m} ph ${Math.round(s - m * 60)} s`;
}

export function formatETA(sec) {
  if (sec == null || !isFinite(sec) || sec < 0) return '';
  if (sec < 1) return 'sắp xong';
  if (sec < 60) return `còn ~${Math.ceil(sec)} s`;
  const m = Math.floor(sec / 60);
  return `còn ~${m} ph ${Math.round(sec - m * 60)} s`;
}

// ETA from measured speed only: done units in elapsedMs. Returns seconds
// or null when no speed can be measured yet.
export function estimateETA(done, total, elapsedMs) {
  if (!done || done <= 0 || !elapsedMs || elapsedMs <= 0 || total <= done) return null;
  const rate = done / (elapsedMs / 1000); // units per second
  if (!rate || !isFinite(rate)) return null;
  return (total - done) / rate;
}

export function createProgressTracker(totalSteps, nowFn = () => Date.now()) {
  let startedAt = null;
  let stepIndex = 0;
  let stepFrac = 0;
  let label = '';
  return {
    start(stepLabel = '') {
      startedAt = nowFn();
      stepIndex = 0;
      stepFrac = 0;
      label = stepLabel;
    },
    setStep(i, stepLabel, frac = 0) {
      stepIndex = Math.max(0, Math.min(totalSteps, i));
      stepFrac = clampPercent(frac * 100) / 100;
      if (stepLabel != null) label = stepLabel;
    },
    setStepFrac(frac) {
      stepFrac = clampPercent(frac * 100) / 100;
    },
    get percent() {
      if (startedAt == null) return 0;
      return overallPercent(stepIndex + stepFrac, totalSteps);
    },
    get elapsedMs() { return startedAt == null ? 0 : nowFn() - startedAt; },
    get elapsedSec() { return this.elapsedMs / 1000; },
    get etaSec() {
      if (startedAt == null) return null;
      return estimateETA(stepIndex + stepFrac, totalSteps, this.elapsedMs);
    },
    get currentLabel() { return label; },
    get step() { return stepIndex; },
    // One-shot view for the page's progress bar (Prog.paint/finish).
    // etaText is the BARE duration ("12 s", "sắp xong") — the bar adds
    // its own "còn ~" prefix; '' when no speed is measurable yet.
    snapshot() {
      const eta = this.etaSec;
      return {
        pct: this.percent,
        stepIndex: this.step,
        stepLabel: this.currentLabel,
        elapsedSec: this.elapsedSec,
        elapsedText: formatElapsed(this.elapsedSec),
        etaText: eta == null ? '' : eta < 1 ? 'sắp xong' : formatElapsed(eta),
      };
    },
  };
}
