// test-autogen-apply-gate.js — lỗi 14 (BOSS1-AUTOGEN-APPLY-GATE):
// Auto Gen kẹt chết ở bước "Tự Apply (nếu 0 lỗi)" khi Test Rig < 70.
// Hồi quy cho logic cổng/chấp nhận của bước apply (js/autogen-master.js):
//   - Test Rig >= 70 -> auto-apply (0 lỗi) như cũ.
//   - Test Rig < 70 sau bước sửa rig, retarget BLOCKED vì skeleton chưa
//     được chấp nhận -> pipeline DỪNG CÓ ĐƯỜNG TIẾN: kết quả mang
//     needsAccept=true, bước apply ở trạng thái 'awaiting-accept'
//     (không phải failed chết), lỗi ghi đủ tên clip + điểm, KHÔNG tự
//     tick confirmation; retry mà chưa chấp nhận thì dừng lại đúng chỗ
//     đó; chấp nhận rồi retryFrom('apply') -> retarget mới (REVIEW) ->
//     apply -> export.
//   - FAIL thật (không phải BLOCKED) -> dừng cứng, needsAccept=false.
//   - Chưa có rig -> bước autogen chặn với message rõ, không tới apply.
// Run: node test/test-autogen-apply-gate.js
import { createMasterPipeline, autoApplyDecision, MASTER_STEPS } from '../js/autogen-master.js';

let pass = 0, fail = 0;
const failedNames = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failedNames.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// Fake api mô phỏng file thieulam-Mixamo.fbx: Test Rig 58/100, bước sửa
// rig cải thiện lên 65 (vẫn < 70), retarget basic_idle BLOCKED cho tới
// khi user chấp nhận bộ xương, sau đó REVIEW (0 issue) như retarget.js.
function fakeApi58(overrides = {}) {
  const calls = [];
  let accepted = false;
  let measureCount = 0;
  const api = {
    calls,
    log: () => {},
    _setAccepted(v) { accepted = v; },
    runAutoRig: async () => { calls.push('rig'); return { ok: true, joints: 41 }; },
    measureTestRig: async () => {
      calls.push('testrig');
      measureCount++;
      return measureCount === 1
        ? { score: 58, posesPassed: 11, posesTotal: 14 }
        : { score: 65, posesPassed: 11, posesTotal: 14 };
    },
    autoGenRefit: async () => { calls.push('autogen'); return { ok: true, before: { score: 58 }, after: { score: 65 } }; },
    fixMapping: async () => { calls.push('mapping'); return { ok: true, beforeCoverage: 20 / 23, afterCoverage: 1 }; },
    retargetBestClip: async () => {
      calls.push('retarget');
      if (!accepted) {
        return { ok: true, clipId: 'basic_idle', clipName: 'Idle', status: 'BLOCKED',
          result: { clipId: 'basic_idle', status: 'BLOCKED',
            issues: [{ severity: 'High', role: null, text: 'Test Rig 58/100 < 70 — skeleton not accepted yet.' }],
            notes: ['Test Rig 58/100 < 70 — bấm "Vẫn chấp nhận bộ xương" trước khi Generate Retarget.'] } };
      }
      return { ok: true, clipId: 'basic_idle', clipName: 'Idle', status: 'REVIEW',
        result: { clipId: 'basic_idle', status: 'REVIEW', issues: [],
          notes: ['Test Rig 65/100 < 70 — skeleton accepted anyway ("Vẫn chấp nhận").'] } };
    },
    autoApply: async () => { calls.push('apply'); return { ok: true }; },
    exportGLB: async () => { calls.push('export'); return { ok: true, bytes: 123456 }; },
    ...overrides,
  };
  return api;
}

// ---------- autoApplyDecision: cổng / chấp nhận ----------
{
  const ready = autoApplyDecision([{ clipId: 'basic_idle', status: 'Ready', issues: [] }]);
  check('gate: Ready -> auto-apply, không cần chấp nhận', ready.shouldApply === true && ready.needsAccept === false);

  const reviewOk = autoApplyDecision([{ clipId: 'basic_idle', status: 'REVIEW', issues: [] }]);
  check('gate: REVIEW 0 issue -> auto-apply', reviewOk.shouldApply === true && reviewOk.needsAccept === false);

  const blocked = autoApplyDecision([{ clipId: 'basic_idle', status: 'BLOCKED',
    issues: [{ severity: 'High', role: null, text: 'Test Rig 58/100 < 70 — skeleton not accepted yet.' }],
    notes: ['Test Rig 58/100 < 70 — bấm "Vẫn chấp nhận bộ xương" trước khi Generate Retarget.'] }]);
  check('gate: BLOCKED 58 -> KHÔNG auto-apply, needsAccept=true, score=58',
    blocked.shouldApply === false && blocked.needsAccept === true && blocked.testRigScore === 58,
    `needsAccept=${blocked.needsAccept} score=${blocked.testRigScore}`);
  check('gate: lỗi BLOCKED ghi đủ tên clip + điểm, không [object Object]',
    blocked.errors.length === 1 && /basic_idle: BLOCKED — Test Rig 58\/100 < 70/.test(blocked.errors[0])
    && !/\[object Object\]/.test(blocked.errors[0]), blocked.errors[0]);

  const failed = autoApplyDecision([{ clipId: 'basic_wave', status: 'FAIL', issues: ['Spine ambiguous'] }]);
  check('gate: FAIL -> KHÔNG apply, KHÔNG needsAccept (không có đường chấp nhận cho FAIL)',
    failed.shouldApply === false && failed.needsAccept === false);

  const reviewIssues = autoApplyDecision([{ clipId: 'a', status: 'REVIEW', issues: ['mapping 21/23'] }]);
  check('gate: REVIEW có issue -> KHÔNG apply, KHÔNG needsAccept',
    reviewIssues.shouldApply === false && reviewIssues.needsAccept === false);

  check('gate: rỗng -> KHÔNG apply, KHÔNG needsAccept',
    autoApplyDecision([]).shouldApply === false && autoApplyDecision([]).needsAccept === false);
}

// ---------- pipeline: thứ tự bước + dừng có đường tiến ----------
{
  check('gate: MASTER_STEPS giữ thứ tự, autogen chạy TRƯỚC apply',
    MASTER_STEPS.join(',') === 'rig,testrig,autogen,mapping,retarget,apply,export'
    && MASTER_STEPS.indexOf('autogen') < MASTER_STEPS.indexOf('apply'));

  const api = fakeApi58();
  const pipe = createMasterPipeline(api);
  const res = await pipe.runAll();
  check('gate: 58->65 vẫn <70: pipeline dừng ở apply, needsAccept=true, KHÔNG export, KHÔNG auto-apply',
    res.ok === false && res.failedStep === 'apply' && res.needsAccept === true
    && !api.calls.includes('export') && !api.calls.includes('apply'),
    `failedStep=${res.failedStep} needsAccept=${res.needsAccept} calls=${api.calls.join(',')}`);
  check('gate: bước apply ở trạng thái awaiting-accept (không phải failed chết)',
    pipe.state.stepStatus.apply === 'awaiting-accept', `status=${pipe.state.stepStatus.apply}`);
  check('gate: bước sửa rig ĐÃ chạy trước apply (không phải "Chưa có rig" giả)',
    api.calls.includes('autogen') && api.calls.indexOf('autogen') < api.calls.indexOf('retarget'),
    api.calls.join(','));
  check('gate: lỗi dừng ghi đủ chi tiết (không cắt cụt)',
    /basic_idle: BLOCKED — Test Rig 58\/100 < 70 — skeleton not accepted yet\./.test(res.error || ''), res.error);

  // Retry mà CHƯA chấp nhận: dừng lại đúng chỗ, không tiến, không tick lén.
  const resRetry = await pipe.retryFrom('apply');
  check('gate: retry khi chưa chấp nhận -> dừng lại ở apply, needsAccept=true, vẫn không apply/export',
    resRetry.ok === false && resRetry.failedStep === 'apply' && resRetry.needsAccept === true
    && !api.calls.includes('apply') && !api.calls.includes('export'),
    `calls=${api.calls.join(',')}`);
  check('gate: retryFrom(apply) chạy lại retarget để lấy verdict mới (không dùng BLOCKED cũ)',
    api.calls.filter((c) => c === 'retarget').length === 2, `retarget x${api.calls.filter((c) => c === 'retarget').length}`);

  // User chấp nhận rồi retry: retarget mới REVIEW -> apply -> export.
  api._setAccepted(true);
  const resAccepted = await pipe.retryFrom('apply');
  check('gate: sau khi chấp nhận, retryFrom(apply) chạy hết tới export',
    resAccepted.ok === true && api.calls.includes('apply') && api.calls.includes('export'),
    `calls=${api.calls.join(',')}`);
  check('gate: sau chấp nhận, retarget REVIEW + apply done (verdict mới, không BLOCKED cũ)',
    pipe.state.stepStatus.retarget === 'done' && pipe.state.stepStatus.apply === 'done'
    && pipe.state.stepDetail.retarget.status === 'REVIEW',
    `retarget=${pipe.state.stepDetail.retarget.status}`);
}

// ---------- pipeline: >= 70 vẫn auto-apply như cũ ----------
{
  const api = fakeApi58();
  api.measureTestRig = async () => { api.calls.push('testrig'); return { score: 83, posesPassed: 14, posesTotal: 14 }; };
  api.retargetBestClip = async () => {
    api.calls.push('retarget');
    return { ok: true, clipId: 'basic_idle', clipName: 'Idle', status: 'Ready',
      result: { clipId: 'basic_idle', status: 'Ready', issues: [] } };
  };
  const pipe = createMasterPipeline(api);
  const res = await pipe.runAll();
  check('gate: Test Rig >= 70 -> autogen bỏ qua, auto-apply + export, không cần chấp nhận',
    res.ok === true && pipe.state.stepStatus.autogen === 'skipped'
    && api.calls.includes('apply') && api.calls.includes('export') && res.needsAccept !== true,
    `calls=${api.calls.join(',')}`);
}

// ---------- pipeline: chưa có rig -> chặn ở autogen với message rõ ----------
{
  const api = fakeApi58({
    autoGenRefit: async () => {
      api.calls.push('autogen');
      return { ok: false, reason: 'Chưa có rig — chạy “Tạo bộ xương & Skin” hoặc Auto Rig trước.' };
    },
  });
  const pipe = createMasterPipeline(api);
  const res = await pipe.runAll();
  check('gate: chưa có rig -> dừng ở bước autogen (không tới apply), message rõ, không needsAccept',
    res.ok === false && res.failedStep === 'autogen' && !res.needsAccept
    && /Chưa có rig/.test(res.error || '') && !api.calls.includes('retarget'),
    `failedStep=${res.failedStep} error=${res.error}`);
}

// ---------- pipeline: FAIL thật -> dừng cứng ở apply, không có đường chấp nhận ----------
{
  const api = fakeApi58();
  api.retargetBestClip = async () => {
    api.calls.push('retarget');
    return { ok: true, clipId: 'basic_wave', clipName: 'Wave', status: 'FAIL',
      result: { clipId: 'basic_wave', status: 'FAIL',
        issues: [{ severity: 'High', role: null, text: 'Spine ambiguous' },
          { severity: 'High', role: null, text: 'Retarget validation failed — required roles are unresolved.' }] } };
  };
  const pipe = createMasterPipeline(api);
  const res = await pipe.runAll();
  check('gate: retarget FAIL -> dừng ở apply, needsAccept=false (FAIL không được chấp nhận cho qua)',
    res.ok === false && res.failedStep === 'apply' && res.needsAccept !== true
    && /Spine ambiguous/.test(res.error || '') && !api.calls.includes('export'),
    `needsAccept=${res.needsAccept} error=${res.error}`);
}

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (failedNames.length) console.log('FAILED: ' + failedNames.join(' | '));
process.exit(fail ? 1 : 0);
