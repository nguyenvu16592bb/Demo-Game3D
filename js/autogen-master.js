// autogen-master.js — Auto Gen "File → Animation": one click runs the
// whole pipeline (Auto Rig -> Test Rig -> Auto Gen refit -> fix mapping ->
// retarget best clip -> auto-Apply -> export GLB). Pure orchestration:
// every browser action goes through the injected `api` object, so the
// step logic is unit-testable in Node with a fake api.
// A step that fails STOPS the pipeline with its reason; the UI can re-run
// that single step via runStep(stepId) and then resume.
export const MASTER_STEPS = ['rig', 'testrig', 'autogen', 'mapping', 'retarget', 'apply', 'export'];
export const MASTER_STEP_LABELS = {
  rig: 'Auto Rig (bones + skin)',
  testrig: 'Test Rig (scoring)',
  autogen: 'Auto Gen refit (if < 70)',
  mapping: 'Fix mapping',
  retarget: 'Retarget best clip',
  apply: 'Auto-Apply (if 0 errors)',
  export: 'Export GLB',
};

// Item 4 — auto-apply rule (pure): apply only when the validation has
// ZERO errors. Ready results apply; REVIEW results apply only when their
// issue list is empty (e.g. attack-kind review with no errors). FAIL /
// BLOCKED or any result with errors -> never auto-apply, list the errors.
// Issues are objects ({severity, role, text}) from generateRetarget —
// joining them raw prints "[object Object]" and hides the real reason
// (e.g. why the master stops at Apply on a 68/100 Mixamo rig).
const issueText = (i) => (typeof i === 'string' ? i : (i && (i.text || i.message)) || String(i));
export function autoApplyDecision(results) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return { shouldApply: false, reason: 'no retarget results', errors: ['no retarget results'] };
  const errors = [];
  for (const r of list) {
    if (r.status === 'FAIL' || r.status === 'BLOCKED') {
      errors.push(`${r.clipId || r.clipName || 'clip'}: ${r.status} — ${(r.issues || []).map(issueText).join('; ') || (r.notes || []).map(issueText).join('; ') || 'no details'}`);
    } else if (r.status === 'REVIEW' && (r.issues || []).length) {
      errors.push(`${r.clipId || r.clipName || 'clip'}: REVIEW with ${(r.issues || []).length} issue(s) — ${(r.issues || []).map(issueText).join('; ')}`);
    }
  }
  if (errors.length) {
    return { shouldApply: false, reason: `${errors.length} error(s) — stopped, did NOT auto-tick confirmation`, errors };
  }
  return { shouldApply: true, reason: 'validation 0 errors — auto-Apply', errors: [] };
}

export function createMasterPipeline(api, opts = {}) {
  const signal = opts.signal || null;
  const state = {
    stepStatus: Object.fromEntries(MASTER_STEPS.map((s) => [s, 'pending'])),
    stepDetail: {},
    log: [],
    startedAt: null,
    finishedAt: null,
    result: null,
  };
  const log = (step, msg, data) => {
    const entry = { step, msg, at: Date.now(), ...(data ? { data } : {}) };
    state.log.push(entry);
    if (api.log) api.log(entry);
  };
  const setStep = (step, status, detail) => {
    state.stepStatus[step] = status;
    if (detail !== undefined) state.stepDetail[step] = detail;
  };

  async function runStep(step) {
    if (signal && signal.aborted) throw new Error('cancelled');
    setStep(step, 'running');
    log(step, `Start: ${MASTER_STEP_LABELS[step]}`);
    try {
      switch (step) {
        case 'rig': {
          const r = await api.runAutoRig();
          if (!r || r.ok === false) throw new Error(r?.reason || 'Auto Rig failed');
          setStep(step, 'done', r);
          log(step, `Auto Rig done: ${r.joints ?? '?'} bones`, r);
          return r;
        }
        case 'testrig': {
          const r = await api.measureTestRig();
          if (!r) throw new Error('no Test Rig measurement');
          setStep(step, 'done', r);
          log(step, `Test Rig: ${r.score}/100, poses ${r.posesPassed}/${r.posesTotal}`, r);
          return r;
        }
        case 'autogen': {
          const tr = state.stepDetail.testrig;
          if (tr && tr.score >= 70) {
            setStep(step, 'skipped', { reason: 'score already ≥ 70' });
            log(step, 'Skipped: Test Rig score already ≥ 70');
            return { skipped: true };
          }
          const r = await api.autoGenRefit();
          if (!r || r.ok === false) throw new Error(r?.reason || 'Auto Gen refit failed');
          const after = await api.measureTestRig();
          setStep(step, 'done', { ...r, after });
          log(step, `Auto Gen: ${tr?.score ?? '?'} → ${after?.score ?? '?'} (${after?.posesPassed ?? '?'}/${after?.posesTotal ?? '?'} poses)`, { ...r, after });
          return { ...r, after };
        }
        case 'mapping': {
          const r = await api.fixMapping();
          if (!r || r.ok === false) throw new Error(r?.reason || 'fix mapping failed');
          setStep(step, 'done', r);
          log(step, `Mapping: ${(r.beforeCoverage * 100).toFixed(0)}% → ${(r.afterCoverage * 100).toFixed(0)}%`, r);
          return r;
        }
        case 'retarget': {
          const r = await api.retargetBestClip();
          if (!r || r.ok === false) throw new Error(r?.reason || 'retarget failed');
          setStep(step, 'done', r);
          log(step, `Retarget: clip "${r.clipName || r.clipId}" — ${r.status}`, r);
          return r;
        }
        case 'apply': {
          const ret = state.stepDetail.retarget || {};
          const results = Array.isArray(ret.results) ? ret.results : (ret.result ? [ret.result] : []);
          const decision = autoApplyDecision(results);
          if (!decision.shouldApply) {
            setStep(step, 'failed', decision);
            // Name the real reason in the thrown error (the report and the
            // bar show it): the bare "1 error(s) — stopped…" alone does not
            // say WHY the pipeline stopped (e.g. which clip was BLOCKED).
            const detail = decision.errors.length ? `${decision.reason} — ${decision.errors.join('; ')}` : decision.reason;
            log(step, `STOP: ${detail}`);
            throw new Error(detail);
          }
          const r = await api.autoApply(decision);
          if (!r || r.ok === false) throw new Error(r?.reason || 'Apply failed');
          setStep(step, 'done', { ...r, decision });
          log(step, 'Auto-applied: 0 errors', r);
          return r;
        }
        case 'export': {
          const r = await api.exportGLB();
          if (!r || r.ok === false) throw new Error(r?.reason || 'export failed');
          setStep(step, 'done', r);
          log(step, `Export GLB: ${r.bytes ?? '?'} bytes`, r);
          return r;
        }
        default:
          throw new Error(`unknown step ${step}`);
      }
    } catch (err) {
      setStep(step, 'failed', { error: String(err && err.message ? err.message : err) });
      log(step, `ERROR: ${err && err.message ? err.message : err}`);
      throw err;
    }
  }

  async function runAll() {
    state.startedAt = Date.now();
    for (const step of MASTER_STEPS) {
      if (signal && signal.aborted) {
        state.finishedAt = Date.now();
        state.result = { ok: false, cancelled: true, failedStep: step, error: 'cancelled' };
        log(step, 'Pipeline cancelled — finished steps kept.');
        return state.result;
      }
      try {
        await runStep(step);
      } catch (err) {
        state.finishedAt = Date.now();
        const cancelled = (signal && signal.aborted) || String(err && err.message ? err.message : err) === 'cancelled';
        state.result = { ok: false, cancelled, failedStep: step, error: String(err && err.message ? err.message : err) };
        log(step, cancelled ? 'Pipeline cancelled — finished steps kept.' : `Pipeline stopped at step "${MASTER_STEP_LABELS[step]}" — press "Retry step" to try again.`);
        return state.result;
      }
    }
    state.finishedAt = Date.now();
    state.result = { ok: true };
    log('export', 'Pipeline complete: file → animation → GLB.');
    return state.result;
  }

  // Resume from a failed step: re-run that step, then continue with the
  // remaining steps. Returns the final result.
  // 'apply' is special: it decides on the retarget result stored in
  // stepDetail, and that result goes stale the moment the user accepts the
  // skeleton ("Vẫn chấp nhận bộ xương") or fixes the mapping — a BLOCKED
  // verdict from before the accept stays BLOCKED forever if apply is
  // re-run alone. So retrying from 'apply' re-runs 'retarget' first to get
  // a fresh verdict under the current state, then apply + export.
  async function retryFrom(step) {
    const idx = MASTER_STEPS.indexOf(step);
    if (idx < 0) throw new Error(`unknown step ${step}`);
    const start = step === 'apply' ? MASTER_STEPS.indexOf('retarget') : idx;
    for (let i = start; i < MASTER_STEPS.length; i++) {
      if (signal && signal.aborted) {
        state.finishedAt = Date.now();
        state.result = { ok: false, cancelled: true, failedStep: MASTER_STEPS[i], error: 'cancelled' };
        return state.result;
      }
      try {
        await runStep(MASTER_STEPS[i]);
      } catch (err) {
        state.finishedAt = Date.now();
        const cancelled = (signal && signal.aborted) || String(err && err.message ? err.message : err) === 'cancelled';
        state.result = { ok: false, cancelled, failedStep: MASTER_STEPS[i], error: String(err && err.message ? err.message : err) };
        return state.result;
      }
    }
    state.finishedAt = Date.now();
    state.result = { ok: true };
    return state.result;
  }

  return { state, runAll, runStep, retryFrom, autoApplyDecision };
}
