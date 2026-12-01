// autorig-pipeline.js — AUTOMATIC sequential runner for "Auto Rig Pro Gen AI
// — rig WITHOUT guessing bones" (pure, no THREE, no DOM; runs in Node and in
// the browser on the same input).
//
// The runner is deliberately dumb: it runs the steps it is given, in order,
// with no human step in between, and reports exactly what happened. It never
// invents a step result, never skips a failed step, and never runs a later
// step after a failure.
//
// runAutoPipeline({ steps, onProgress, isCancelled })
//   steps:       [{ id, label, run }] — id is a short stable key (used as
//                failedStep), label is the display name. run is
//                async ({ progress, isCancelled }) => value, where
//                progress(frac, subLabel) reports measured sub-progress
//                (0..1) inside the step; a step that cannot measure
//                sub-progress simply never calls it.
//   onProgress:  ({ stepIndex, totalSteps, stepId, label, frac, percent,
//                done }) => void. Called at every step start, on every
//                sub-progress report, and at every step end. Never throws
//                the pipeline (a throwing observer is ignored).
//   isCancelled: () => boolean. Checked before AND after every step, and
//                passed into each step's run so a long step can stop
//                itself between its own sub-phases. A step that notices
//                cancellation itself should return normally (or throw an
//                AbortError); the runner re-checks afterwards either way.
//
// Returns (always resolves, never throws for a step failure):
//   { completed, cancelled, failedStep, failedIndex, results, error }
//     completed:  true only when every step ran and returned.
//     cancelled:  true when isCancelled() was true before/after a step
//                 (finished steps stay in results; nothing is undone).
//     failedStep: the id of the step that threw, or null.
//     failedIndex: the index of the failed step, or -1.
//     results:    [{ id, label, value }] for the steps that finished, in
//                 order. A failed step contributes NO entry — its result
//                 is never fabricated.
//     error:      { step, message } for the failure, or null.
//
// Programmer errors (steps not a non-empty array, a step without a run
// function) throw synchronously — those are bugs in the caller, not a
// measured pipeline outcome.
export function pipelinePercent(doneSteps, stepFrac, totalSteps) {
  if (!totalSteps || totalSteps <= 0) return 0;
  const done = Math.max(0, Math.min(totalSteps, doneSteps || 0));
  const frac = Number.isFinite(stepFrac) ? Math.max(0, Math.min(1, stepFrac)) : 0;
  return Math.min(100, Math.max(0, ((done + frac) / totalSteps) * 100));
}

function isAbortError(e) {
  return !!e && (e.name === 'AbortError' || e.name === 'CanceledError' || e.name === 'CancelledError');
}

export async function runAutoPipeline({ steps, onProgress, isCancelled } = {}) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new TypeError('runAutoPipeline: steps must be a non-empty array of {id, label, run}');
  }
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i] || {};
    if (typeof s.run !== 'function') {
      throw new TypeError(`runAutoPipeline: step ${i} (${s.id || '?'}) has no run function`);
    }
    if (typeof s.id !== 'string' || !s.id) {
      throw new TypeError(`runAutoPipeline: step ${i} has no string id`);
    }
  }
  const cancelled = () => (typeof isCancelled === 'function' ? !!isCancelled() : false);
  const emit = (info) => {
    if (typeof onProgress !== 'function') return;
    try { onProgress(info); } catch (_) { /* observer must never break the pipeline */ }
  };
  const total = steps.length;
  const results = [];
  for (let i = 0; i < total; i++) {
    const step = steps[i];
    if (cancelled()) {
      emit({ stepIndex: i, totalSteps: total, stepId: step.id, label: step.label || step.id, frac: 0, percent: pipelinePercent(i, 0, total), done: false });
      return { completed: false, cancelled: true, failedStep: null, failedIndex: -1, results, error: null };
    }
    emit({ stepIndex: i, totalSteps: total, stepId: step.id, label: step.label || step.id, frac: 0, percent: pipelinePercent(i, 0, total), done: false });
    let value;
    try {
      value = await step.run({
        progress: (frac, subLabel) => {
          const f = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0;
          emit({ stepIndex: i, totalSteps: total, stepId: step.id, label: subLabel || step.label || step.id, frac: f, percent: pipelinePercent(i, f, total), done: false });
        },
        isCancelled: cancelled,
      });
    } catch (e) {
      if (cancelled() || isAbortError(e)) {
        return { completed: false, cancelled: true, failedStep: null, failedIndex: -1, results, error: null };
      }
      const message = e && e.message ? String(e.message) : String(e);
      emit({ stepIndex: i, totalSteps: total, stepId: step.id, label: step.label || step.id, frac: 0, percent: pipelinePercent(i, 0, total), done: false });
      return {
        completed: false, cancelled: false, failedStep: step.id, failedIndex: i,
        results, error: { step: step.id, message },
      };
    }
    results.push({ id: step.id, label: step.label || step.id, value });
    emit({ stepIndex: i, totalSteps: total, stepId: step.id, label: step.label || step.id, frac: 1, percent: pipelinePercent(i + 1, 0, total), done: true });
    if (cancelled()) {
      return { completed: false, cancelled: true, failedStep: null, failedIndex: -1, results, error: null };
    }
  }
  emit({ stepIndex: total - 1, totalSteps: total, stepId: steps[total - 1].id, label: steps[total - 1].label || steps[total - 1].id, frac: 1, percent: 100, done: true });
  return { completed: true, cancelled: false, failedStep: null, failedIndex: -1, results, error: null };
}
