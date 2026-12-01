// autogen-progress.js — shared Auto Gen progress helper for flows that have
// NO progress bar yet (LOD "Tạo LOD", Texture "Áp dụng", Basic AI manual rig
// / rebind, ...). Pages that already own a per-page Prog (basicrig, basicAI
// AI Rig + Video Auto Gen, basicaccurig, advanced-animation, meshy-pipeline,
// rig-algorithms, animation master, blender-addons) KEEP their own bar —
// this module must NOT create a second bar on those pages (user rule:
// buttons must not overlap / duplicate).
//
// Built on js/progress-bar.js (ProgressBar + computeETA + createPipelineBar):
// the bar, %, step label, elapsed time, ETA-when-measurable and the Cancel
// button all come from there. This file only adds what that module lacks:
//   * stepPercent(doneSteps, stepFrac, totalSteps) — pure % math.
//   * runSteps(steps, {bar, signal}) — runs [{label, run}] sequentially,
//     paints the bar with REAL step progress, checks the abort signal BEFORE
//     and AFTER every step, and stops cleanly on cancel (finished steps stay
//     applied; the bar is left in its "cancelled" state).
//   * wireAutoGenBar(container, opts) — createPipelineBar with Vietnamese
//     default texts.
//
// Honesty contract (same as the rest of the repo, user rule 2026-11-29):
// % is ALWAYS (finished steps + current step's measured frac) / total steps.
// ETA is shown ONLY when computeETA returns a number (done > 0 and elapsed
// > 0); otherwise the bar shows elapsed time only. Cancel stops the pipeline
// BETWEEN steps — it never pretends to stop a step that is already running
// synchronously; such a step finishes, then the pipeline stops.

import {
  ProgressBar, createPipelineBar, clampPercent, computeETA, formatDuration,
} from './progress-bar.js';

export { ProgressBar, createPipelineBar, clampPercent, computeETA, formatDuration };

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

// Pure % math: step i (0-based) finished + frac of the running step.
// E.g. step 3/6 at 50% -> (2 + 0.5) / 6 = 41.7%.
export function stepPercent(doneSteps, stepFrac, totalSteps) {
  if (!totalSteps || totalSteps <= 0) return 0;
  const done = Math.max(0, Math.min(totalSteps, doneSteps || 0));
  const frac = clamp01(stepFrac || 0);
  return clampPercent(((done + frac) / totalSteps) * 100);
}

// "Bước 3/6: Bind da" — step label with the step counter, Vietnamese.
export function stepLabel(label, stepIndex, totalSteps) {
  const n = totalSteps > 0 ? `Bước ${stepIndex + 1}/${totalSteps}` : '';
  return label ? (n ? `${n}: ${label}` : label) : n;
}

// Run [{label, run}] sequentially with a REAL progress bar.
//   steps: [{ label: string, run: async ({progress}) => value }]
//     run receives {progress(frac, subLabel)} to report measured sub-progress
//     (0..1) inside the step; a step that cannot measure sub-progress simply
//     never calls it — the bar then shows the step's start % while it runs
//     and the next step's % when it finishes. Nothing is ever invented.
//   opts.bar: a ProgressBar (or any object with setProgress/complete/fail/
//     cancel). May be null — then runSteps is pure sequencing + cancel.
//   opts.signal: AbortSignal (from createPipelineBar / wireAutoGenBar).
//     Checked before AND after every step.
//   opts.onStep(i, label, frac): optional observer (tests, logging).
// Returns { cancelled, completedSteps, results, error? }.
//   cancelled: true when the signal aborted (finished steps stay applied).
//   error: the thrown error when a step failed (later steps never run).
export async function runSteps(steps, { bar = null, signal = null, onStep = null } = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const results = [];
  const isCancelled = () => !!(signal && signal.aborted);
  const paint = (done, label) => {
    if (bar && typeof bar.setProgress === 'function') bar.setProgress(done, list.length, label);
    if (onStep) {
      const i = Math.min(list.length - 1, Math.floor(done));
      onStep(i, label, clamp01(done - Math.floor(done)));
    }
  };
  for (let i = 0; i < list.length; i++) {
    const step = list[i] || {};
    if (isCancelled()) {
      if (bar && typeof bar.cancel === 'function') bar.cancel();
      return { cancelled: true, completedSteps: i, results };
    }
    paint(i, step.label || '');
    let value;
    try {
      value = await step.run({
        progress: (frac, subLabel) => paint(i + clamp01(frac), subLabel || step.label || ''),
      });
    } catch (e) {
      // VIDEOMOCAP-ALLPAGES 2026-12-01 (a): user bấm Hủy giữa bước thì step
      // ném lỗi CANCELLED ("extraction cancelled by user",
      // js/mediapipe-capture.js) — đó KHÔNG phải lỗi: ghi cancel, trả
      // cancelled:true, giữ nguyên frame đã trích được. Chỉ lỗi thật mới
      // gọi bar.fail().
      const msg = String((e && e.message) || e || '');
      const cancelled = (e && e.code === 'CANCELLED') || /cancelled by user/i.test(msg) || isCancelled();
      if (cancelled) {
        if (bar && typeof bar.cancel === 'function') bar.cancel();
        return { cancelled: true, completedSteps: i, results };
      }
      if (bar && typeof bar.fail === 'function') bar.fail(`${step.label || ''} — lỗi: ${e?.message || e}`);
      return { cancelled: false, completedSteps: i, results, error: e };
    }
    results.push(value);
    paint(i + 1, step.label || '');
    if (isCancelled()) {
      if (bar && typeof bar.cancel === 'function') bar.cancel();
      return { cancelled: true, completedSteps: i + 1, results };
    }
  }
  return { cancelled: false, completedSteps: list.length, results };
}

// One import point for pages without their own bar: creates the shared
// ProgressBar (bar + % + step label + elapsed + ETA-when-measurable +
// Cancel button) with Vietnamese texts. Returns {bar, controller, signal}
// exactly like createPipelineBar.
export function wireAutoGenBar(container, opts = {}) {
  return createPipelineBar(container, {
    ...opts,
    texts: {
      cancelBtn: 'Hủy',
      running: (d) => `Đang chạy ${d}`,
      done: (d) => `Xong trong ${d}`,
      stopped: (d) => `Dừng sau ${d}`,
      cancelledLabel: 'Đã hủy',
      cancelledAfter: (d) => `Đã hủy sau ${d}`,
      almostDone: 'Sắp xong',
      remaining: (d) => `còn ~${d} (ước tính)`,
      ...(opts.texts || {}),
    },
  });
}
