// autogen-master.js — Auto Gen "File → Animation": one click runs the
// whole pipeline (Auto Rig -> Test Rig -> Auto Gen refit -> fix mapping ->
// retarget best clip -> auto-Apply -> export GLB). Pure orchestration:
// every browser action goes through the injected `api` object, so the
// step logic is unit-testable in Node with a fake api.
// A step that fails STOPS the pipeline with its reason; the UI can re-run
// that single step via runStep(stepId) and then resume.
//
// Deformation-fix step (2026-11-30, Rigbiendang): when the page's
// "Tích vào Auto Gen" switch is on, the pipeline runs one extra step
// FIRST — "deform" — before rig. It is opt-in (opts.includeDeformFix),
// so MASTER_STEPS stays the pinned 7 steps and existing tests/behaviour
// are unchanged when the switch is off.
import { autoFix } from './autogen-ai-fix.js';

export const MASTER_STEPS = ['rig', 'testrig', 'autogen', 'mapping', 'retarget', 'apply', 'export'];
export const DEFORM_STEP = 'deform';
export const MASTER_STEP_LABELS = {
  deform: 'Detect + fix deformation',
  rig: 'Auto Rig (bones + skin)',
  testrig: 'Test Rig (scoring)',
  autogen: 'Auto Gen refit (if < 70)',
  mapping: 'Fix mapping',
  retarget: 'Retarget best clip',
  apply: 'Auto-Apply (if 0 errors)',
  export: 'Export GLB',
};

// Effective step list for a run: the deform step goes FIRST (a deformed
// pose must be fixed before rig/retarget measure it), only when the page
// asked for it. MASTER_STEPS itself is never mutated (a test pins its
// exact 7-step order).
export function masterSteps(includeDeformFix) {
  return includeDeformFix ? [DEFORM_STEP, ...MASTER_STEPS] : [...MASTER_STEPS];
}

// ---------- BOSS1-AUTOGEN-FIX (lỗi 10): cổng "có rig" ----------
// Hai điều kiện "có rig" trong pipeline master LỆCH nhau (xem
// docs/BOSS1-AUTOGEN-RIG-GATE-FIX.md):
//   (1) bước 'rig' (js/auto-rig.js runAutoRigPipeline): tin
//       state.character.skinnedMeshes > 0 && bones.length >= 15 —
//       nhưng "Tạo bộ xương & Skin" (js/app.js onGenerateRig) ÉP
//       skinnedMeshes = 1 cho cả file mesh-only, nên file chưa rig
//       vẫn bị xếp là "rig import": pipeline giữ "rig import" không
//       tồn tại, XÓA state.generatedRig (rig ảo 64 xương vừa tạo) và
//       vẫn báo cáo 64 xương (rơi về state.character.bones).
//   (2) bước 'autogen' (js/app.js autoGenRefit): tin currentRigJoints()
//       — state.generatedRig (vừa bị xóa) rồi tới skeleton THẬT trong
//       scene — cả hai đều trống nên dừng với agsNoRig dù bước 1 vừa ✓.
// Sửa ở ĐẦU bước 'rig' (phía app.js, không chạm auto-rig.js): đối
// chiếu con số state.character tuyên bố với skeleton thật trong scene
// và sửa nó về đúng sự thật TRƯỚC khi pipeline đọc. Hai hàm thuần này
// (không THREE, không DOM) để Node test được.
export function liveRigBoneCount(characterObj) {
  if (!characterObj || typeof characterObj.traverse !== 'function') return 0;
  let skel = null;
  characterObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) skel = o.skeleton; });
  return skel && Array.isArray(skel.bones) ? skel.bones.length : 0;
}

// Số skinnedMeshes ĐÚNG cho state.character trước bước 'rig': giữ nguyên
// con số tuyên bố khi scene thật sự có skeleton (file rig sẵn — nhánh
// import giữ nguyên); sửa về 0 khi tuyên bố > 0 mà scene không có
// skeleton nào (rig ảo / file mesh-only — phải đi nhánh generate).
// Không kiểm chứng được (characterObj null/không traverse được) thì giữ
// nguyên tuyên bố, không bịa số.
export function correctedSkinnedMeshCount(state, characterObj) {
  const claimed = (state && state.character && state.character.skinnedMeshes) || 0;
  if (claimed <= 0) return claimed;
  if (!characterObj || typeof characterObj.traverse !== 'function') return claimed;
  return liveRigBoneCount(characterObj) > 0 ? claimed : 0;
}

// Cổng "có rig" của bước 'autogen' (dùng chung cho app.js autoGenRefit
// và Node test — cùng 1 hàm thật, không bản sao trong test). Thứ tự y
// hệt currentRigJoints (js/app.js): rig đã tạo (generatedRig) trước,
// skeleton thật trong scene sau; cả hai trống -> null, bước sửa rig
// dừng với agsNoRig. Vị trí xương đọc từ matrixWorld như bản gốc;
// skeleton có 0 xương cũng là null (không có rig để sửa).
export function rigGateJoints(generatedRig, characterObj) {
  if (generatedRig && Array.isArray(generatedRig.joints) && generatedRig.joints.length) {
    return generatedRig.joints.map((j) => ({ name: j.name, parent: j.parent || null, position: [...j.position] }));
  }
  if (characterObj && typeof characterObj.traverse === 'function') {
    if (typeof characterObj.updateMatrixWorld === 'function') characterObj.updateMatrixWorld(true);
    let skel = null;
    characterObj.traverse((o) => { if (!skel && o.isSkinnedMesh && o.skeleton) skel = o.skeleton; });
    if (skel && Array.isArray(skel.bones) && skel.bones.length) {
      return skel.bones.map((b) => {
        const me = b.matrixWorld && b.matrixWorld.elements;
        return { name: b.name, parent: (b.parent && b.parent.isBone) ? b.parent.name : null, position: me ? [me[12], me[13], me[14]] : [0, 0, 0] };
      });
    }
  }
  return null;
}

// AUTO-AI ĐÃ NỐI (2026-11-30, builder tích hợp cuối): bước sửa biến dạng
// của Auto Gen đi qua engine Auto AI (js/autogen-ai-fix.js) — fix mặc định
// là autoFix, KHÔNG còn fixDeformation. `fix` vẫn inject được để Node test
// stub nó mà không cần viewer. autoFix trả {fixed, rounds, steps, gates,
// unfixable, cancelled} — fixed KHÔNG BAO GIỜ true khi gates còn FAIL —
// và case 'deform' trong pipeline chịu được cả hai dạng kết quả
// (fixDeformation: deformedAfter/jointsBefore; autoFix: unfixable với
// reason 'Còn lệch…' khi tư thế vẫn biến dạng).
// ctx is the page's Rigbiendang adapter set: getPose/getRestPose/
// resetPose/setJointPose/runNeckCheck/runMapping/runTestRig (+ rebind,
// runNeckAutofix, fixPose, form, positions, height, boneNames when the
// page can provide them — the engine logs + marks unfixable any step whose
// callback is missing, instead of inventing it).
// onStep của autoFix (step, i, total, pct 0-100) được chuyển thành
// onProgress(frac 0-1, label) để thanh Auto Gen hiện % thật từng bước AI.
// fixDeformation (dạng cũ) bỏ qua tham số thứ 2 nên vẫn gọi được.
export async function runRigbiendangStep(ctx, { signal = null, onProgress = null, fix = autoFix } = {}) {
  if (signal && signal.aborted) throw new Error('cancelled');
  if (onProgress) onProgress(0, 'Phát hiện biến dạng…');
  const res = await fix(ctx, {
    signal,
    onStep: (step, _i, _total, pct) => {
      if (onProgress) onProgress(Math.max(0, Math.min(1, (pct || 0) / 100)), step && step.label ? step.label : 'Đang tự sửa…');
    },
  });
  if (onProgress) {
    onProgress(1, res && res.fixed ? 'Đã sửa biến dạng' : 'Kiểm tra biến dạng xong');
  }
  return res;
}

// Item 4 — auto-apply rule (pure): apply only when the validation has
// ZERO errors. Ready results apply; REVIEW results apply only when their
// issue list is empty (e.g. attack-kind review with no errors). FAIL /
// BLOCKED or any result with errors -> never auto-apply, list the errors.
// Issues are objects ({severity, role, text}) from generateRetarget —
// joining them raw prints "[object Object]" and hides the real reason
// (e.g. why the master stops at Apply on a 68/100 Mixamo rig).
// BOSS1-AUTOGEN-APPLY (lỗi 14): the decision also carries the accept
// gate — `needsAccept` is true ONLY when every error is a BLOCKED verdict
// (Test Rig < 70, skeleton not accepted yet). That is the one stop the
// user can clear explicitly ("Vẫn chấp nhận bộ xương" in-flow); a FAIL
// or a REVIEW-with-issues can never be accepted through. `testRigScore`
// is parsed from the BLOCKED issue text so the UI can name the score.
const issueText = (i) => (typeof i === 'string' ? i : (i && (i.text || i.message)) || String(i));
export function autoApplyDecision(results) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return { shouldApply: false, needsAccept: false, testRigScore: null, reason: 'no retarget results', errors: ['no retarget results'] };
  const errors = [];
  let blockedOnly = true;
  let testRigScore = null;
  for (const r of list) {
    if (r.status === 'FAIL' || r.status === 'BLOCKED') {
      if (r.status !== 'BLOCKED') blockedOnly = false;
      if (r.status === 'BLOCKED') {
        const m = /Test Rig (\d+)\/100/.exec(`${(r.issues || []).map(issueText).join(' ')} ${(r.notes || []).map(issueText).join(' ')}`);
        if (m) testRigScore = Number(m[1]);
      }
      errors.push(`${r.clipId || r.clipName || 'clip'}: ${r.status} — ${(r.issues || []).map(issueText).join('; ') || (r.notes || []).map(issueText).join('; ') || 'no details'}`);
    } else if (r.status === 'REVIEW' && (r.issues || []).length) {
      blockedOnly = false;
      errors.push(`${r.clipId || r.clipName || 'clip'}: REVIEW with ${(r.issues || []).length} issue(s) — ${(r.issues || []).map(issueText).join('; ')}`);
    }
  }
  if (errors.length) {
    return { shouldApply: false, needsAccept: blockedOnly, testRigScore, reason: `${errors.length} error(s) — stopped, did NOT auto-tick confirmation`, errors };
  }
  return { shouldApply: true, needsAccept: false, testRigScore: null, reason: 'validation 0 errors — auto-Apply', errors: [] };
}

export function createMasterPipeline(api, opts = {}) {
  const signal = opts.signal || null;
  // Effective steps for THIS run (7, or 8 with the leading 'deform' step
  // when opts.includeDeformFix is set — see masterSteps()).
  const steps = masterSteps(opts.includeDeformFix);
  const state = {
    steps,
    stepStatus: Object.fromEntries(steps.map((s) => [s, 'pending'])),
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
        case 'deform': {
          // Via runRigbiendangStep ONLY (AUTO-AI hook — see its comment):
          // api.fixDeformation() is the page's wrapper around it (progress
          // + ctx). The page returns {ok:false} when the module is missing
          // and {skipped:true} when the step cannot run — both are handled
          // here, never by re-checking the module in this file.
          // SUCCESS RULE: the POSE is clean afterwards. Gates may still
          // FAIL here — they measure the PRE-rig state (a mesh-only file
          // scores low before Auto Rig runs), and the later rig/testrig
          // steps measure properly. Only a pose that is STILL deformed
          // after the fix stops the pipeline.
          // TWO RESULT SHAPES (the 1-line AUTO-AI swap changes the shape):
          //   fixDeformation: {fixed, deformedAfter, jointsBefore,
          //     fixedJoints, joints, gates, reason, notes}
          //   autoFix (js/autogen-ai-fix.js): {fixed, rounds, steps,
          //     gates, unfixable, cancelled} — fixed is NEVER true while
          //     gates still FAIL, and a still-deformed pose is reported as
          //     an unfixable entry whose reason starts with "Còn lệch".
          const r = await api.fixDeformation();
          if (!r) throw new Error('fixDeformation returned nothing');
          if (r.ok === false) throw new Error(r.reason || 'fixDeformation failed');
          if (r.cancelled) throw new Error('cancelled');
          if (r.skipped) {
            setStep(step, 'skipped', r);
            log(step, `Skipped: ${r.reason || 'deformation fix unavailable'}`);
            return r;
          }
          if (!r.gates && r.fixed !== true) {
            // No measurement at all (no model) — cannot verify anything.
            const noModelReason = r.reason
              || (Array.isArray(r.unfixable) && r.unfixable[0] && r.unfixable[0].reason)
              || 'Không đo được biến dạng (chưa có model)';
            throw new Error(noModelReason);
          }
          const stillDeformed = r.deformedAfter === true
            || (Array.isArray(r.unfixable) && r.unfixable.some((u) => /Còn lệch/.test(String(u.reason || ''))));
          if (stillDeformed) {
            const detail = r.reason
              || (Array.isArray(r.unfixable) ? r.unfixable.map((u) => u.reason).filter(Boolean).join('; ') : '')
              || `Còn biến dạng sau sửa: ${(r.joints || []).map((j) => `${j.name} ${j.deg}°`).join(', ')}`;
            throw new Error(detail);
          }
          setStep(step, 'done', r);
          let logMsg;
          if (Array.isArray(r.steps)) { // autoFix shape
            const doneSteps = r.steps.filter((s) => s.ok).length;
            logMsg = r.fixed
              ? `Auto AI: sửa xong sau ${r.rounds} vòng (${doneSteps}/${r.steps.length} bước)`
              : `Auto AI: ${r.rounds} vòng, tư thế đã sạch nhưng gates còn FAIL (đo lại ở bước Test Rig)`;
          } else if (r.fixed) {
            const beforeList = (r.jointsBefore || []).map((j) => `${j.name} ${j.deg}°`).join(', ');
            const fixedList = (r.fixedJoints || []).join(', ');
            logMsg = `Deformation fixed: ${beforeList}${fixedList ? ` — căn lại: ${fixedList}` : ''}`;
          } else {
            logMsg = `No deformation to fix${r.gates && !r.gates.pass ? ' (gates còn FAIL trước khi rig — đo lại ở bước Test Rig)' : ''}`;
          }
          log(step, logMsg, r);
          return r;
        }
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
            setStep(step, decision.needsAccept ? 'awaiting-accept' : 'failed', decision);
            // Name the real reason in the thrown error (the report and the
            // bar show it): the bare "1 error(s) — stopped…" alone does not
            // say WHY the pipeline stopped (e.g. which clip was BLOCKED).
            // BOSS1-AUTOGEN-APPLY (lỗi 14): a BLOCKED-only stop is NOT a
            // dead end — the error carries needsAccept so the UI can offer
            // the explicit in-flow "Vẫn chấp nhận bộ xương" path instead
            // of leaving the user stuck. Nothing is auto-ticked here.
            const detail = decision.errors.length ? `${decision.reason} — ${decision.errors.join('; ')}` : decision.reason;
            log(step, `STOP: ${detail}`);
            const err = new Error(detail);
            if (decision.needsAccept) { err.needsAccept = true; err.decision = decision; }
            throw err;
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
      // BOSS1-AUTOGEN-APPLY (lỗi 14): a BLOCKED-only apply stop keeps its
      // 'awaiting-accept' status + decision detail (score, errors) — the
      // generic 'failed' overwrite here used to erase both, so the UI
      // could never tell a pausable stop from a dead end.
      if (err && err.needsAccept) setStep(step, 'awaiting-accept', err.decision || { error: String(err && err.message ? err.message : err) });
      else setStep(step, 'failed', { error: String(err && err.message ? err.message : err) });
      log(step, `ERROR: ${err && err.message ? err.message : err}`);
      throw err;
    }
  }

  async function runAll() {
    state.startedAt = Date.now();
    for (const step of steps) {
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
        // BOSS1-AUTOGEN-APPLY (lỗi 14): carry the accept gate through so
        // the UI can offer the in-flow accept path on a BLOCKED-only stop.
        state.result = { ok: false, cancelled, failedStep: step, error: String(err && err.message ? err.message : err), ...(err && err.needsAccept ? { needsAccept: true } : {}) };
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
    const idx = steps.indexOf(step);
    if (idx < 0) throw new Error(`unknown step ${step}`);
    const start = step === 'apply' ? steps.indexOf('retarget') : idx;
    for (let i = start; i < steps.length; i++) {
      if (signal && signal.aborted) {
        state.finishedAt = Date.now();
        state.result = { ok: false, cancelled: true, failedStep: steps[i], error: 'cancelled' };
        return state.result;
      }
      try {
        await runStep(steps[i]);
      } catch (err) {
        state.finishedAt = Date.now();
        const cancelled = (signal && signal.aborted) || String(err && err.message ? err.message : err) === 'cancelled';
        state.result = { ok: false, cancelled, failedStep: steps[i], error: String(err && err.message ? err.message : err), ...(err && err.needsAccept ? { needsAccept: true } : {}) };
        return state.result;
      }
    }
    state.finishedAt = Date.now();
    state.result = { ok: true };
    return state.result;
  }

  return { state, runAll, runStep, retryFrom, autoApplyDecision };
}
