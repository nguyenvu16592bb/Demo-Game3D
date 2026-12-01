// test-autorig-rig-generator.js — tests for js/autorig-rig-generator.js
// (Auto Gen Rig AI Pro — Sinh Rig page logic).
// Coverage:
//   1) step list: 6 steps in order (import, measure, calibrate, build,
//      verify, export), unique ids, round bounds 1..5, default 3.
//   2) state machine: idle->running->done, running->failed/cancelled,
//      reset from any terminal state, unknown events change nothing.
//   3) progress math: 0 / 50 / 100 and clamping via rigGenPercent.
//   4) runRigGenSteps: all steps run in order with real values; timings
//      recorded with an injected clock; cancel before start runs nothing;
//      cancel mid-run stops later steps; a throwing step reports exactly
//      that failedStep, never runs later steps, never fabricates a result.
//   5) formatting: formatMm / formatVec3, non-finite -> '—'.
//   6) KNOWN_CALIBRATION_NV2: 19 real rows; summary mean measured 99.2 /
//      max 225.2, mean ratio 66.6 / max 102.0, measuredBetter === false
//      (the negative finding: measurement LOSES to height-ratio on nv2).
//   7) renderCalibrationTableHtml contains the real numbers and the
//      negative-finding line; empty rows render no summary.
//   8) normalizeCalibrationTable: array shape, object-map shape,
//      unexpected shape -> {ok:false}, no module -> {ok:false}.
//   9) computeJointErrors: exact mm on a 3-4-5 triangle (50.0 mm),
//      missing GT bone -> errorMm null (never 0), summary mean/max.
//  10) fix-round log: per-round snapshots from verify progress, fixes
//      grouped by action, unfixed carried through.
//  11) loadCalibrationModule: well-formed result either way — if the
//      builder-1 module is absent it reports {ok:false, reason}; if it
//      is present it must carry all six contract exports. (The test must
//      stay green before AND after builder 1 lands the module.)
//  12) exportFileName + BLENDER_SCRIPT_PATH; checkScriptAvailable with a
//      stub fetch (200 / 404 / throwing fetch).
//  13) module hygiene: no static 'three' import (Node must be able to
//      import this page module directly), no stub calibration module
//      written by this file (source must not contain a CALIBRATION_TABLE
//      definition other than the known-table constant).
// Run: node test/test-autorig-rig-generator.js — writes
// test/test-autorig-rig-generator.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RIG_GEN_VERSION, RIG_GEN_STEPS, RIG_GEN_DEFAULT_ROUNDS, RIG_GEN_MAX_ROUNDS,
  RIG_GEN_MIN_ROUNDS, createRigGenState, rigGenTransition, rigGenPercent,
  runRigGenSteps, formatMm, formatVec3, KNOWN_CALIBRATION_NV2,
  calibrationSummary, renderCalibrationTableHtml, normalizeCalibrationTable,
  renderLiveCalibrationHtml,
  loadCalibrationModule, computeJointErrors, groupFixesByAction,
  resolveCalibrationFormByHeight, pickCalibrationForm,
  buildFixRoundLog, exportFileName, BLENDER_SCRIPT_PATH, checkScriptAvailable,
} from '../js/autorig-rig-generator.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-autorig-rig-generator.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1) steps ----------
check('version is 1.0.0', RIG_GEN_VERSION === '1.0.0', RIG_GEN_VERSION);
check('steps: 6 in order import/measure/calibrate/build/verify/export',
  RIG_GEN_STEPS.map((s) => s.id).join(',') === 'import,measure,calibrate,build,verify,export',
  RIG_GEN_STEPS.map((s) => s.id).join(','));
check('steps: ids unique', new Set(RIG_GEN_STEPS.map((s) => s.id)).size === 6);
check('steps: every step has a labelKey', RIG_GEN_STEPS.every((s) => typeof s.labelKey === 'string' && s.labelKey.length > 0));
check('rounds: default 3, min 1, max 5', RIG_GEN_DEFAULT_ROUNDS === 3 && RIG_GEN_MIN_ROUNDS === 1 && RIG_GEN_MAX_ROUNDS === 5);

// ---------- 2) state machine ----------
{
  let s = createRigGenState();
  check('state: starts idle', s.status === 'idle' && s.stepIndex === 0);
  s = rigGenTransition(s, 'start');
  check('state: start -> running at step import', s.status === 'running' && s.stepId === 'import');
  s = rigGenTransition(s, 'step-done');
  check('state: step-done -> measure', s.stepId === 'measure' && s.stepIndex === 1);
  s = rigGenTransition(s, 'complete');
  check('state: complete -> done', s.status === 'done' && s.stepId === null);
  s = rigGenTransition(s, 'reset');
  check('state: reset -> idle', s.status === 'idle' && s.stepIndex === 0 && s.failedStep === null);
  let f = rigGenTransition(createRigGenState(), 'complete');
  check('state: complete from idle changes nothing', f.status === 'idle');
  f = rigGenTransition(rigGenTransition(createRigGenState(), 'start'), 'fail');
  check('state: fail -> failed, failedStep recorded', f.status === 'failed' && f.failedStep === 'import');
  f = rigGenTransition(rigGenTransition(createRigGenState(), 'start'), 'cancel');
  check('state: cancel -> cancelled', f.status === 'cancelled');
  f = rigGenTransition(createRigGenState(), 'bogus-event');
  check('state: unknown event changes nothing', f.status === 'idle');
}

// ---------- 3) progress ----------
check('percent: 0/6 at 0 = 0', rigGenPercent(0, 0, 6) === 0);
check('percent: 3/6 at 0 = 50', rigGenPercent(3, 0, 6) === 50);
check('percent: 5/6 at 0.5 = 91.666..', Math.abs(rigGenPercent(5, 0.5, 6) - 91.66666666666667) < 1e-9, String(rigGenPercent(5, 0.5, 6)));
check('percent: full = 100', rigGenPercent(6, 0, 6) === 100);
check('percent: frac clamped above 1', Math.abs(rigGenPercent(0, 2, 6) - 100 / 6) < 1e-9, String(rigGenPercent(0, 2, 6)));
check('percent: total 0 = 0', rigGenPercent(0, 0, 0) === 0);

// ---------- 4) runRigGenSteps ----------
const mkSteps = (n) => Array.from({ length: n }, (_, i) => ({
  id: RIG_GEN_STEPS[i].id, label: RIG_GEN_STEPS[i].id,
  run: async () => { await sleep(1); return `v${i + 1}`; },
}));
{
  const seen = [];
  const steps = mkSteps(6).map((s) => ({ ...s, run: async () => { seen.push(s.id); return s.id; } }));
  let now = 1000;
  const r = await runRigGenSteps(steps, { now: () => now += 10 });
  check('run: completed=true, cancelled=false, failedStep=null', r.completed && !r.cancelled && r.failedStep === null);
  check('run: steps ran in order', seen.join(',') === 'import,measure,calibrate,build,verify,export', seen.join(','));
  check('run: results carry each real value', r.results.map((x) => x.value).join(',') === seen.join(','));
  check('run: timings recorded for all 6 steps', r.timings.length === 6 && r.timings.every((t) => t.durationMs === 10), JSON.stringify(r.timings));
  check('run: timings in step order', r.timings.map((t) => t.id).join(',') === seen.join(','));
}
{
  const ran = [];
  const steps = mkSteps(3).map((s) => ({ ...s, run: async () => { ran.push(s.id); return s.id; } }));
  const r = await runRigGenSteps(steps, { isCancelled: () => true });
  check('run-cancel-before: nothing runs', ran.length === 0, `ran=${ran.length}`);
  check('run-cancel-before: cancelled=true, completed=false', r.cancelled && !r.completed);
  check('run-cancel-before: no failedStep', r.failedStep === null);
}
{
  let cancel = false;
  const ran = [];
  const steps = mkSteps(6).map((s, i) => ({
    ...s, run: async () => { ran.push(s.id); if (i === 1) cancel = true; return s.id; },
  }));
  const r = await runRigGenSteps(steps, { isCancelled: () => cancel });
  check('run-cancel-mid: later steps never run', ran.join(',') === 'import,measure', ran.join(','));
  check('run-cancel-mid: cancelled=true', r.cancelled && !r.completed);
  check('run-cancel-mid: results keep only finished steps', r.results.length === 2);
}
{
  const ran = [];
  const steps = mkSteps(4).map((s, i) => ({
    ...s, run: async () => { ran.push(s.id); if (i === 2) throw new Error('calibrate boom'); return s.id; },
  }));
  const r = await runRigGenSteps(steps);
  check('run-fail: failedStep is exactly the throwing step', r.failedStep === 'calibrate', String(r.failedStep));
  check('run-fail: later step never runs', ran.join(',') === 'import,measure,calibrate', ran.join(','));
  check('run-fail: failed step has NO fabricated result', r.results.length === 2 && r.results.every((x) => x.id !== 'calibrate'));
  check('run-fail: error message carried', r.error && r.error.message === 'calibrate boom', r.error ? r.error.message : '');
}

// ---------- 5) formatting ----------
check('fmt: formatMm(99.24) = "99.2 mm"', formatMm(99.24) === '99.2 mm', formatMm(99.24));
check('fmt: formatMm(NaN) = "—"', formatMm(NaN) === '—');
check('fmt: formatVec3', formatVec3([0.1, 0.2, 0.3]) === '[0.100, 0.200, 0.300]', formatVec3([0.1, 0.2, 0.3]));
check('fmt: formatVec3(null) = "—"', formatVec3(null) === '—');

// ---------- 6) known calibration table: REAL nv2 numbers ----------
check('known-table: 19 rows', KNOWN_CALIBRATION_NV2.rows.length === 19, String(KNOWN_CALIBRATION_NV2.rows.length));
check('known-table: source cites the doc section', KNOWN_CALIBRATION_NV2.source.includes('AUTORIG-PRO-GENAI.md'));
{
  const sum = calibrationSummary(KNOWN_CALIBRATION_NV2.rows);
  check('known-table: n=19', sum.n === 19);
  check('known-table: mean measured 99.2 mm', sum.meanMeasuredMm === 99.2, String(sum.meanMeasuredMm));
  check('known-table: max measured 225.2 mm', sum.maxMeasuredMm === 225.2, String(sum.maxMeasuredMm));
  check('known-table: mean ratio 66.6 mm', sum.meanRatioMm === 66.6, String(sum.meanRatioMm));
  check('known-table: max ratio 102.0 mm', sum.maxRatioMm === 102.0, String(sum.maxRatioMm));
  check('known-table: measuredBetter === false (negative finding kept)', sum.measuredBetter === false);
  const thighL = KNOWN_CALIBRATION_NV2.rows.find((r) => r.joint === 'thighL');
  check('known-table: worst joint thighL 225.2 measured / 64.0 ratio', thighL.measuredMm === 225.2 && thighL.ratioMm === 64.0);
}
check('known-table: empty rows -> n=0, nulls', (() => { const s = calibrationSummary([]); return s.n === 0 && s.meanMeasuredMm === null && s.measuredBetter === null; })());

// ---------- 7) calibration table HTML ----------
{
  const html = renderCalibrationTableHtml(KNOWN_CALIBRATION_NV2.rows, { sourceLabel: KNOWN_CALIBRATION_NV2.source });
  check('calib-html: contains 99.2', html.includes('99.2'));
  check('calib-html: contains 225.2', html.includes('225.2'));
  check('calib-html: contains 66.6', html.includes('66.6'));
  check('calib-html: contains 102.0', html.includes('102.0'));
  check('calib-html: contains thighL row', html.includes('thighL'));
  check('calib-html: negative-finding line present', html.includes('LOSES'));
  check('calib-html: source label present', html.includes('AUTORIG-PRO-GENAI.md'));
  const empty = renderCalibrationTableHtml([]);
  check('calib-html: empty rows render a table with no summary', empty.includes('<table') && !empty.includes('calib-summary'));
}

// ---------- 8) normalizeCalibrationTable ----------
{
  const arr = normalizeCalibrationTable({ CALIBRATION_TABLE: [{ joint: 'neck', measuredMm: 63.2, ratioMm: 63.2, source: 'measured' }] });
  check('normalize: array shape ok', arr.ok && arr.rows.length === 1 && arr.rows[0].joint === 'neck' && arr.rows[0].measuredMm === 63.2);
  const map = normalizeCalibrationTable({ CALIBRATION_TABLE: { head: { measuredMm: 117.3, ratioMm: 41.2 } } });
  check('normalize: object-map shape ok', map.ok && map.rows.length === 1 && map.rows[0].joint === 'head' && map.rows[0].ratioMm === 41.2);
  const bad = normalizeCalibrationTable({ CALIBRATION_TABLE: 'not-a-table' });
  check('normalize: unexpected shape -> ok:false', bad.ok === false && bad.reason === 'unexpected-shape');
  const none = normalizeCalibrationTable(null);
  check('normalize: no module -> ok:false', none.ok === false && none.reason === 'no-module');
  const emptyRows = normalizeCalibrationTable({ CALIBRATION_TABLE: [] });
  check('normalize: empty table -> ok:false', emptyRows.ok === false);
  // Shape A: live form-map (real module shape, js/autorig-calibration.js).
  const live = normalizeCalibrationTable({ CALIBRATION_TABLE: { chibi: { label: 'Chibi 1,0 m', heightM: 1, source: 'nv2', ratioMeanMm: 65.3, ratioMaxMm: 102, notes: 'n', joints: { hips: { measured: [0, 0.48, 0.03], predicted: [0, 0.52, 0], errorMm: 50, correction: [0, -0.04, 0.03] } } } } });
  check('normalize: form-map shape ok, kind=form-map', live.ok && live.kind === 'form-map' && live.forms.length === 1 && live.forms[0].formId === 'chibi');
  check('normalize: form-map row carries positions + ratio error', live.forms[0].rows[0].ratioMm === 50 && live.forms[0].rows[0].measuredPos[1] === 0.48 && live.forms[0].rows[0].predictedPos[1] === 0.52);
  check('normalize: form-map summary kept (65.3 / 102)', live.forms[0].ratioMeanMm === 65.3 && live.forms[0].ratioMaxMm === 102);
  const liveHtml = renderLiveCalibrationHtml(live.forms[0]);
  check('live-html: contains ratio error 50.0', liveHtml.includes('50.0'));
  check('live-html: contains form label', liveHtml.includes('Chibi 1,0 m'));
  check('live-html: contains correction vector', liveHtml.includes('[0.000, -0.040, 0.030]'));
  check('live-html: contains ratio mean 65.3', liveHtml.includes('65.3'));
  check('live-html: contains measured GT position', liveHtml.includes('[0.000, 0.480, 0.030]'));
  const noJoints = normalizeCalibrationTable({ CALIBRATION_TABLE: { chibi: { label: 'x' } } });
  check('normalize: form without joints -> ok:false', noJoints.ok === false);
  // Height fallback: the measure module reports compound variant ids
  // ('chibi-thin-short-arms-big-head-no-neck') that the calibration
  // module's alias table does not list — the page resolves by height.
  const forms2 = [
    { formId: 'chibi', label: 'Chibi 1,0 m', heightM: 1, rows: [{ joint: 'hips', ratioMm: 50 }] },
    { formId: 'standard', label: 'Standard', heightM: 1.8, rows: [{ joint: 'hips', ratioMm: 60 }] },
  ];
  check('height-fallback: H=1.0 -> chibi', resolveCalibrationFormByHeight(forms2, 1.0) === 'chibi');
  check('height-fallback: H=1.8 -> standard', resolveCalibrationFormByHeight(forms2, 1.8) === 'standard');
  check('height-fallback: H=1.4 -> null (no band)', resolveCalibrationFormByHeight(forms2, 1.4) === null);
  check('height-fallback: NaN -> null', resolveCalibrationFormByHeight(forms2, NaN) === null);
  {
    const norm = { ok: true, kind: 'form-map', forms: forms2 };
    const byAlias = pickCalibrationForm(norm, { label: 'Standard' }, 1.0);
    check('pick-form: alias match wins over height', byAlias.form.formId === 'standard' && byAlias.method === 'alias');
    const byHeight = pickCalibrationForm(norm, null, 1.0);
    check('pick-form: no alias entry -> height fallback chibi', byHeight.form.formId === 'chibi' && byHeight.method === 'height');
    const none3 = pickCalibrationForm(norm, null, 1.4);
    check('pick-form: neither alias nor height -> null', none3.form === null && none3.method === null);
    const badNorm = pickCalibrationForm({ ok: false }, null, 1.0);
    check('pick-form: bad normalize -> null', badNorm.form === null);
  }
}

// ---------- 9) computeJointErrors ----------
{
  const placed = [
    { name: 'Head', role: 'head', position: [0, 1.7, 0], source: 'measured' },
    { name: 'Hand_L', role: 'handL', position: [0.24, 0.41, 0.04], source: 'measured' },
    { name: 'Foot_L', role: 'footL', position: [0.1, 0.05, 0], source: 'fallback-ratio' },
  ];
  const gt = { Head: [0, 1.7, 0], Hand_L: [0.27, 0.45, 0.04] };
  const map = { head: 'Head', handL: 'Hand_L', footL: 'Foot_L' };
  const e = computeJointErrors(placed, gt, map);
  check('joint-err: exact 0 mm for identical position', e.rows[0].errorMm === 0, String(e.rows[0].errorMm));
  check('joint-err: 3-4-5 triangle = 50.0 mm', e.rows[1].errorMm === 50.0, String(e.rows[1].errorMm));
  check('joint-err: missing GT bone -> null, never 0', e.rows[2].errorMm === null);
  check('joint-err: summary compared=2/3', e.summary.compared === 2 && e.summary.total === 3);
  check('joint-err: summary mean 25.0', e.summary.meanMm === 25.0, String(e.summary.meanMm));
  check('joint-err: summary max 50.0 on Hand_L', e.summary.maxMm === 50.0 && e.summary.maxJoint === 'Hand_L');
  const none2 = computeJointErrors(placed, {}, map);
  check('joint-err: no GT at all -> mean/max null', none2.summary.meanMm === null && none2.summary.maxMm === null && none2.summary.compared === 0);
}

// ---------- 10) fix-round log ----------
{
  const groups = groupFixesByAction([
    { joint: 'Elbow_L', role: 'foreArmL', action: 'snap-to-landmark', before: [0, 1, 0], after: [0, 1.01, 0] },
    { joint: 'Elbow_R', role: 'foreArmR', action: 'snap-to-landmark', before: [0, 1, 0], after: [0, 1.01, 0] },
    { joint: null, role: 'skin-weights', action: 'rebind-weights' },
  ]);
  check('fix-log: grouped by action (2 groups)', groups.length === 2 && groups.find((g) => g.action === 'snap-to-landmark').count === 2);
  const v = {
    rounds: 3,
    fixed: [
      { joint: 'Elbow_L', action: 'snap-to-landmark' },
      { joint: null, action: 'rebind-weights' },
    ],
    unfixed: [{ joint: null, role: 'neck', reason: 'neck-geometry-missing' }],
  };
  const snaps = [
    { round: 1, phase: 'check', score: 55, gates: { testRig: false, mapping: true, neck: false, poses: true } },
    { round: 1, phase: 'done', score: 67, gates: { testRig: false, mapping: true, neck: false, poses: true } },
    { round: 2, phase: 'done', score: 67, gates: { testRig: false, mapping: true, neck: false, poses: true } },
  ];
  const log = buildFixRoundLog(v, snaps);
  check('fix-log: rounds=3', log.rounds === 3);
  check('fix-log: last snapshot per round wins (round 1 score 67)', log.roundSnapshots.find((s) => s.round === 1).score === 67);
  check('fix-log: 2 rounds of snapshots', log.roundSnapshots.length === 2);
  check('fix-log: fixedTotal=2', log.fixedTotal === 2);
  check('fix-log: unfixed carried through', log.unfixed.length === 1 && log.unfixed[0].reason === 'neck-geometry-missing');
  const empty = buildFixRoundLog({ rounds: 1, fixed: [], unfixed: [] }, []);
  check('fix-log: no fixes -> empty groups', empty.fixed.length === 0 && empty.fixedTotal === 0);
}

// ---------- 11) calibration module loader contract ----------
{
  const res = await loadCalibrationModule();
  check('calib-loader: result is well-formed {ok:boolean}', typeof res.ok === 'boolean', JSON.stringify(res).slice(0, 120));
  if (res.ok) {
    const need = ['CALIBRATION_TABLE', 'FORMS', 'getCalibration', 'correctPlacement', 'calibrationErrorMm', 'measureErrorMm'];
    check('calib-loader: live module carries all six contract exports', need.every((k) => k in res.module), need.filter((k) => !(k in res.module)).join(','));
  } else {
    check('calib-loader: absent module reports a reason string', typeof res.reason === 'string' && res.reason.length > 0, String(res.reason));
  }
}

// ---------- 12) export naming + Blender script ----------
check('export-name: strips .glb, adds -autorig-riggen', exportFileName('nhanvat2_Rigged.glb') === 'nhanvat2_Rigged-autorig-riggen.glb', exportFileName('nhanvat2_Rigged.glb'));
check('export-name: strips .fbx', exportFileName('mixamo.fbx') === 'mixamo-autorig-riggen.glb');
check('export-name: no extension still works', exportFileName('boss1') === 'boss1-autorig-riggen.glb');
check('blender-script: path is scripts/autorig_generate_rig_blender51.py', BLENDER_SCRIPT_PATH === '../scripts/autorig_generate_rig_blender51.py', BLENDER_SCRIPT_PATH);
{
  const ok200 = await checkScriptAvailable(async () => ({ ok: true, status: 200 }), BLENDER_SCRIPT_PATH);
  check('script-check: 200 -> ok', ok200.ok === true && ok200.status === 200);
  const notFound = await checkScriptAvailable(async () => ({ ok: false, status: 404 }), BLENDER_SCRIPT_PATH);
  check('script-check: 404 -> not ok', notFound.ok === false && notFound.status === 404);
  const threw = await checkScriptAvailable(async () => { throw new Error('net down'); }, BLENDER_SCRIPT_PATH);
  check('script-check: throwing fetch -> not ok, reason kept', threw.ok === false && threw.reason === 'fetch-error');
}

// ---------- 13) module hygiene ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'autorig-rig-generator.js'), 'utf8');
  check('hygiene: no static three import (Node-safe)', !/from\s+['"]three['"]/.test(src) && !/from\s+['"]three\/addons/.test(src));
  check('hygiene: no stub calibration table defined here', !src.includes('export const CALIBRATION_TABLE'));
  check('hygiene: dynamic calibration import present (contract name)', src.includes("import('./autorig-calibration.js')"));
  check('hygiene: known-table constant cites its source', src.includes('AUTORIG-PRO-GENAI.md'));
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failures, at: new Date().toISOString() }, null, 2));
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exitCode = 1;
