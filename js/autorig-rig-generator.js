// autorig-rig-generator.js — "Auto Gen Rig AI Pro — Sinh Rig" page logic.
//
// The page generates a rig from a mesh ENTIRELY in the browser, following
// the AutoClaw way: measure -> place (with calibration correction) ->
// build -> verify -> fix rounds -> measure again -> export. No API key,
// no cloud model, no AutoClaw account (user decision 2026-11-23).
//
// This file is TWO layers in one module so the Node test suite can import
// it directly (node test/test-autorig-rig-generator.js):
//   * PURE layer (top): state machine, step list, progress math, joint
//     error math, calibration-table rendering, fix-round log building,
//     calibration-module loader contract. No THREE, no DOM at import time.
//   * BROWSER layer (bottom, guarded by `typeof document`): viewport,
//     file import, worker calls, pipeline wiring, rendering. THREE and the
//     three-dependent repo modules are imported DYNAMICALLY inside functions
//     so Node never resolves them.
//
// Reused (read-only, never modified here):
//   js/autorig-pipeline.js  (runAutoPipeline + pipelinePercent)
//   js/autorig-genai-worker.js (measure / place / verify in a Worker)
//   js/import.js (loadCharacterFile), js/export.js (exportCharacterGLB),
//   js/blend-import.js (analyzeBlend), js/autogen-progress.js (bar),
//   js/autorig-armaxis.js (fixArmRoll), js/i18n.js (t / applyI18n).
// Calibration module contract (builder 1, parallel work):
//   js/autorig-calibration.js exports CALIBRATION_TABLE, FORMS,
//   getCalibration(formId), correctPlacement(formId, jointName, ratioPos,
//   heightM), calibrationErrorMm(formId, jointName),
//   measureErrorMm(measuredPos, predictedPos).
// That file may NOT exist yet when this page runs: loadCalibrationModule()
// reports { ok:false } and the page falls back to the KNOWN measured table
// below (real nv2 ground-truth numbers, labelled with their source) and
// applies NO correction. The page NEVER writes its own calibration module
// or a stub of it.

import { runAutoPipeline, pipelinePercent } from './autorig-pipeline.js';

export const RIG_GEN_VERSION = '1.0.0';

// ---------- steps ----------
export const RIG_GEN_STEPS = [
  { id: 'import', labelKey: 'rgStepImport' },
  { id: 'measure', labelKey: 'rgStepMeasure' },
  { id: 'calibrate', labelKey: 'rgStepCalibrate' },
  { id: 'build', labelKey: 'rgStepBuild' },
  { id: 'verify', labelKey: 'rgStepVerify' },
  { id: 'export', labelKey: 'rgStepExport' },
];
export const RIG_GEN_DEFAULT_ROUNDS = 3;
export const RIG_GEN_MAX_ROUNDS = 5;
export const RIG_GEN_MIN_ROUNDS = 1;

export const RIG_GEN_STATES = ['idle', 'running', 'done', 'failed', 'cancelled'];

// Pure state machine: idle --start--> running --complete--> done,
// running --fail--> failed, running --cancel--> cancelled, any --reset--> idle.
// Unknown events leave the state unchanged (never invent a transition).
export function createRigGenState() {
  return { status: 'idle', stepIndex: 0, stepId: null, failedStep: null };
}
export function rigGenTransition(state, event) {
  const s = { ...state };
  if (event === 'reset') { s.status = 'idle'; s.stepIndex = 0; s.stepId = null; s.failedStep = null; return s; }
  if (s.status === 'idle' && event === 'start') { s.status = 'running'; s.stepIndex = 0; s.stepId = RIG_GEN_STEPS[0].id; return s; }
  if (s.status === 'running' && event === 'step-done') {
    s.stepIndex = Math.min(s.stepIndex + 1, RIG_GEN_STEPS.length);
    s.stepId = s.stepIndex < RIG_GEN_STEPS.length ? RIG_GEN_STEPS[s.stepIndex].id : null;
    return s;
  }
  if (s.status === 'running' && event === 'complete') { s.status = 'done'; s.stepId = null; return s; }
  if (s.status === 'running' && event === 'fail') { s.status = 'failed'; s.failedStep = s.stepId; return s; }
  if (s.status === 'running' && event === 'cancel') { s.status = 'cancelled'; s.stepId = null; return s; }
  return s;
}

// ---------- progress ----------
export function rigGenPercent(doneSteps, stepFrac, totalSteps) {
  return pipelinePercent(doneSteps, stepFrac, totalSteps);
}

// Run the rig-gen steps through the shared pipeline runner, recording the
// measured wall time of every step (now() is injectable for tests).
// Returns the pipeline result plus timings: [{ id, durationMs }].
export async function runRigGenSteps(steps, { isCancelled = null, onProgress = null, now = null } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  const timings = [];
  const timed = (steps || []).map((s) => ({
    ...s,
    run: async (ctx) => {
      const t0 = clock();
      try {
        return await s.run(ctx);
      } finally {
        timings.push({ id: s.id, durationMs: Math.max(0, clock() - t0) });
      }
    },
  }));
  const res = await runAutoPipeline({ steps: timed, isCancelled, onProgress });
  return { ...res, timings };
}

// ---------- formatting (pure, dot decimals in tables) ----------
export function formatMm(v, digits = 1) {
  if (!Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)} mm`;
}
export function formatVec3(p, digits = 3) {
  if (!Array.isArray(p) || p.length < 3 || !p.every(Number.isFinite)) return '—';
  return `[${p[0].toFixed(digits)}, ${p[1].toFixed(digits)}, ${p[2].toFixed(digits)}]`;
}

// ---------- known calibration table (REAL measured numbers) ----------
// Source: docs/AUTORIG-PRO-GENAI.md §8.2 — ground-truth comparison of the
// measured placement vs the old height-ratio placement on nhanvat2_Rigged.glb
// (21-bone rig, 19 joints compared). This is the NEGATIVE result the page
// must show, not hide: on this chibi file the old height-ratio placement
// was BETTER (mean 66.6 mm / max 102 mm) than landmark measurement
// (mean 99.2 mm / max 225.2 mm). Shown only while the live calibration
// module (builder 1) is not on the server yet; the table is labelled with
// its source wherever it is rendered.
export const KNOWN_CALIBRATION_NV2 = {
  source: 'docs/AUTORIG-PRO-GENAI.md §8.2 — nhanvat2_Rigged.glb (21-bone rig, 19 joints)',
  formId: 'standard',
  heightM: 1.8,
  rows: [
    { joint: 'hips', measuredMm: 50.0, ratioMm: 50.0, source: 'fallback-ratio' },
    { joint: 'neck', measuredMm: 63.2, ratioMm: 63.2, source: 'fallback-ratio' },
    { joint: 'head', measuredMm: 117.3, ratioMm: 41.2, source: 'measured' },
    { joint: 'shoulderL', measuredMm: 175.4, ratioMm: 102.0, source: 'measured' },
    { joint: 'shoulderR', measuredMm: 175.4, ratioMm: 102.0, source: 'measured' },
    { joint: 'upperArmL', measuredMm: 87.9, ratioMm: 64.0, source: 'measured' },
    { joint: 'upperArmR', measuredMm: 83.9, ratioMm: 64.0, source: 'fallback-ratio' },
    { joint: 'foreArmL', measuredMm: 128.5, ratioMm: 86.0, source: 'measured' },
    { joint: 'foreArmR', measuredMm: 86.0, ratioMm: 86.0, source: 'fallback-ratio' },
    { joint: 'handL', measuredMm: 180.8, ratioMm: 91.7, source: 'measured' },
    { joint: 'handR', measuredMm: 91.7, ratioMm: 91.7, source: 'fallback-ratio' },
    { joint: 'thighL', measuredMm: 225.2, ratioMm: 64.0, source: 'measured' },
    { joint: 'thighR', measuredMm: 64.0, ratioMm: 64.0, source: 'fallback-ratio' },
    { joint: 'calfL', measuredMm: 114.8, ratioMm: 57.4, source: 'measured' },
    { joint: 'calfR', measuredMm: 57.4, ratioMm: 57.4, source: 'fallback-ratio' },
    { joint: 'footL', measuredMm: 48.3, ratioMm: 46.9, source: 'measured' },
    { joint: 'footR', measuredMm: 46.9, ratioMm: 46.9, source: 'fallback-ratio' },
    { joint: 'toeL', measuredMm: 43.6, ratioMm: 43.6, source: 'fallback-ratio' },
    { joint: 'toeR', measuredMm: 43.6, ratioMm: 43.6, source: 'fallback-ratio' },
  ],
};

export function calibrationSummary(rows) {
  const list = (rows || []).filter((r) => Number.isFinite(r.measuredMm) && Number.isFinite(r.ratioMm));
  if (!list.length) return { n: 0, meanMeasuredMm: null, maxMeasuredMm: null, meanRatioMm: null, maxRatioMm: null, measuredBetter: null };
  const mean = (key) => list.reduce((s, r) => s + r[key], 0) / list.length;
  const max = (key) => Math.max(...list.map((r) => r[key]));
  const mm = mean('measuredMm');
  const mr = mean('ratioMm');
  return {
    n: list.length,
    meanMeasuredMm: Math.round(mm * 10) / 10,
    maxMeasuredMm: Math.round(max('measuredMm') * 10) / 10,
    meanRatioMm: Math.round(mr * 10) / 10,
    maxRatioMm: Math.round(max('ratioMm') * 10) / 10,
    measuredBetter: mm < mr,
  };
}

// Render the calibration table as an HTML string (pure — the test asserts
// the REAL numbers appear). Columns: joint | measured error (mm) |
// height-ratio error (mm) | source. The summary line states the negative
// finding in plain words when measurement loses.
export function renderCalibrationTableHtml(rows, { sourceLabel = '', negativeNote = true } = {}) {
  const sum = calibrationSummary(rows);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let h = '<table class="measure"><thead><tr><th>Joint</th><th>Measured (mm)</th><th>Height-ratio (mm)</th><th>Source</th></tr></thead><tbody>';
  for (const r of rows || []) {
    const better = r.measuredMm < r.ratioMm ? 'ok' : (r.measuredMm > r.ratioMm ? 'bad' : '');
    h += `<tr><td>${esc(r.joint)}</td><td class="${better}">${Number.isFinite(r.measuredMm) ? r.measuredMm.toFixed(1) : '—'}</td><td>${Number.isFinite(r.ratioMm) ? r.ratioMm.toFixed(1) : '—'}</td><td>${esc(r.source || '')}</td></tr>`;
  }
  h += '</tbody></table>';
  if (sum.n) {
    h += `<p class="calib-summary">n=${sum.n} — measured mean ${sum.meanMeasuredMm.toFixed(1)} mm / max ${sum.maxMeasuredMm.toFixed(1)} mm; height-ratio mean ${sum.meanRatioMm.toFixed(1)} mm / max ${sum.maxRatioMm.toFixed(1)} mm.</p>`;
    if (negativeNote && sum.measuredBetter === false) {
      h += '<p class="calib-negative">Measured placement LOSES to the old height-ratio placement on this file — the table shows it, it is not hidden.</p>';
    }
  }
  if (sourceLabel) h += `<p class="muted">Source: ${esc(sourceLabel)}</p>`;
  return h;
}

// Normalize whatever CALIBRATION_TABLE shape the calibration module ships
// into rows. Two shapes are understood:
//   A) form-map (the live module): CALIBRATION_TABLE = { formId: {
//      label, heightM, source, ratioMeanMm, ratioMaxMm, notes,
//      joints: { jointName: { measured:[x,y,z], predicted:[x,y,z],
//      errorMm, correction:[x,y,z], correctionFrac:[x,y,z] } } } }
//      -> { ok:true, kind:'form-map', forms:[{ formId, label, heightM,
//         source, ratioMeanMm, ratioMaxMm, notes, rows:[{ joint,
//         measuredPos, predictedPos, ratioMm, correction }] }] }
//      Here errorMm is the HEIGHT-RATIO error (|measured - predicted|);
//      the module carries no measured-placement error, so measuredMm stays
//      null and the live table renders positions + ratio error instead.
//   B) ratio table: an array (or object map) of { measuredMm, ratioMm }
//      -> { ok:true, kind:'ratio-table', rows:[{ joint, measuredMm,
//         ratioMm, source }] } (the known nv2 table shape).
// Returns { ok:false, reason } when the shape cannot be read — the page
// then shows the known table instead of guessing.
export function normalizeCalibrationTable(calModule) {
  if (!calModule || typeof calModule !== 'object') return { ok: false, reason: 'no-module' };
  const raw = calModule.CALIBRATION_TABLE;
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'unexpected-shape' };
  // Shape A: form-map (values have a .joints object).
  const formIds = Object.keys(raw);
  if (formIds.length && formIds.every((id) => raw[id] && typeof raw[id] === 'object' && raw[id].joints && typeof raw[id].joints === 'object')) {
    const forms = [];
    for (const formId of formIds) {
      const entry = raw[formId];
      const rows = [];
      for (const [joint, e] of Object.entries(entry.joints)) {
        if (!e || typeof e !== 'object') continue;
        rows.push({
          joint: String(joint),
          measuredPos: Array.isArray(e.measured) ? [...e.measured] : null,
          predictedPos: Array.isArray(e.predicted) ? [...e.predicted] : null,
          ratioMm: Number.isFinite(Number(e.errorMm)) ? Number(e.errorMm) : null,
          correction: Array.isArray(e.correction) ? [...e.correction] : null,
          source: entry.source || '',
        });
      }
      forms.push({
        formId, label: entry.label || formId, heightM: entry.heightM ?? null,
        source: entry.source || '', ratioMeanMm: entry.ratioMeanMm ?? null,
        ratioMaxMm: entry.ratioMaxMm ?? null, notes: entry.notes || '', rows,
      });
    }
    const usable = forms.filter((f) => f.rows.some((r) => r.ratioMm !== null));
    if (!usable.length) return { ok: false, reason: 'unexpected-shape' };
    return { ok: true, kind: 'form-map', forms: usable };
  }
  // Shape B: ratio table.
  const rows = [];
  const pushRow = (joint, entry) => {
    if (!entry || typeof entry !== 'object') return;
    const measuredMm = Number(entry.measuredMm ?? entry.measuredErrorMm ?? entry.errorMeasuredMm);
    const ratioMm = Number(entry.ratioMm ?? entry.ratioErrorMm ?? entry.errorRatioMm ?? entry.heightRatioMm);
    const calErr = Number(entry.calibrationMm ?? entry.calibrationErrorMm);
    rows.push({
      joint: String(joint),
      measuredMm: Number.isFinite(measuredMm) ? measuredMm : null,
      ratioMm: Number.isFinite(ratioMm) ? ratioMm : null,
      calibrationMm: Number.isFinite(calErr) ? calErr : null,
      source: entry.source || entry.method || '',
    });
  };
  if (Array.isArray(raw)) {
    for (const e of raw) pushRow(e.joint ?? e.role ?? e.name, e);
  } else if (raw && typeof raw === 'object') {
    for (const [k, e] of Object.entries(raw)) pushRow(k, e);
  }
  const usable = rows.filter((r) => r.measuredMm !== null || r.ratioMm !== null);
  if (!usable.length) return { ok: false, reason: 'unexpected-shape' };
  return { ok: true, kind: 'ratio-table', rows: usable };
}

// Height fallback for calibration-form resolution, using the module's
// own documented bands (resolveCalibrationForm: chibi 0.85–1.15 m,
// standard 1.62–1.92 m). Needed because measureLandmarks reports compound
// variant ids (e.g. 'chibi-thin-short-arms-big-head-no-neck') that the
// calibration module's FORM_ALIASES does not list — getCalibration() then
// returns null and correctPlacement() refuses the height fallback for a
// non-null unknown id. The page therefore resolves by height explicitly
// and says so in the UI, instead of silently skipping calibration.
export function resolveCalibrationFormByHeight(forms, heightM) {
  const H = Number(heightM);
  if (!Number.isFinite(H) || H <= 0) return null;
  const bands = [['chibi', 0.85, 1.15], ['standard', 1.62, 1.92]];
  for (const [id, lo, hi] of bands) {
    if (H >= lo && H <= hi) {
      const f = (forms || []).find((x) => x.formId === id);
      if (f) return f.formId;
    }
  }
  return null;
}

// Pick the calibration form to display/apply: direct alias match first
// (getCalibration entry), height fallback second. Returns
// { form, method } with method 'alias' | 'height' | null.
export function pickCalibrationForm(norm, entry, heightM) {
  if (!norm || !norm.ok || norm.kind !== 'form-map') return { form: null, method: null };
  if (entry) {
    const f = norm.forms.find((x) => x.label === entry.label);
    if (f) return { form: f, method: 'alias' };
  }
  const byHeight = resolveCalibrationFormByHeight(norm.forms, heightM);
  if (byHeight) {
    const f = norm.forms.find((x) => x.formId === byHeight);
    if (f) return { form: f, method: 'height' };
  }
  return { form: null, method: null };
}

// Render one LIVE calibration form (shape A) as an HTML string: per joint
// the ratio-predicted position, the measured ground-truth position, the
// height-ratio error in mm and the correction vector. Pure — the test
// asserts the real numbers appear.
export function renderLiveCalibrationHtml(form) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let h = `<p class="calib-summary">Form: ${esc(form.label || form.formId)}${form.heightM ? ` — H=${form.heightM} m` : ''}${form.ratioMeanMm !== null && form.ratioMeanMm !== undefined ? ` — ratio error mean ${Number(form.ratioMeanMm).toFixed(1)} mm / max ${Number(form.ratioMaxMm).toFixed(1)} mm` : ''}</p>`;
  h += '<table class="measure"><thead><tr><th>Joint</th><th>Ratio predicted (m)</th><th>Measured GT (m)</th><th>Ratio error (mm)</th><th>Correction (m)</th></tr></thead><tbody>';
  for (const r of form.rows || []) {
    h += `<tr><td>${esc(r.joint)}</td><td>${formatVec3(r.predictedPos)}</td><td>${formatVec3(r.measuredPos)}</td><td class="${r.ratioMm !== null && r.ratioMm > 100 ? 'bad' : ''}">${r.ratioMm === null ? '—' : r.ratioMm.toFixed(1)}</td><td>${formatVec3(r.correction)}</td></tr>`;
  }
  h += '</tbody></table>';
  if (form.notes) h += `<p class="muted">${esc(form.notes)}</p>`;
  if (form.source) h += `<p class="muted">Source: ${esc(form.source)}</p>`;
  return h;
}

// Load the calibration module (builder 1) exactly by its contract name.
// Never writes a stub: a missing module is reported, not fabricated.
export async function loadCalibrationModule() {
  try {
    const mod = await import('./autorig-calibration.js');
    const need = ['CALIBRATION_TABLE', 'FORMS', 'getCalibration', 'correctPlacement', 'calibrationErrorMm', 'measureErrorMm'];
    const missing = need.filter((k) => !(k in mod));
    if (missing.length) return { ok: false, reason: 'missing-exports', missing };
    return { ok: true, module: mod };
  } catch (e) {
    return { ok: false, reason: 'not-found', message: e && e.message ? String(e.message) : String(e) };
  }
}

// ---------- per-joint placement error vs a ground-truth rig ----------
// placedJoints: [{ name, role, position:[x,y,z] }] (after place/verify).
// gtBones: { boneName: [x,y,z] } world positions of the input file's own
// rig (only exists when the input file was already rigged).
// roleToBone: { role: boneName } from verifyRig's mapping.map.
// Returns rows + summary; joints with no GT bone are listed with
// errorMm:null (honest "no ground truth", never 0).
export function computeJointErrors(placedJoints, gtBones, roleToBone) {
  const rows = [];
  for (const j of placedJoints || []) {
    const boneName = j.role && roleToBone ? roleToBone[j.role] : null;
    const gt = boneName && gtBones ? gtBones[boneName] : null;
    let errorMm = null;
    if (j.position && gt) {
      const dx = j.position[0] - gt[0];
      const dy = j.position[1] - gt[1];
      const dz = j.position[2] - gt[2];
      errorMm = Math.round(Math.sqrt(dx * dx + dy * dy + dz * dz) * 1000 * 10) / 10;
    }
    rows.push({ joint: j.name, role: j.role || null, bone: boneName || null, errorMm, source: j.source || null });
  }
  const compared = rows.filter((r) => r.errorMm !== null);
  const mean = compared.length ? Math.round((compared.reduce((s, r) => s + r.errorMm, 0) / compared.length) * 10) / 10 : null;
  const maxRow = compared.length ? compared.reduce((a, b) => (b.errorMm > a.errorMm ? b : a)) : null;
  return {
    rows,
    summary: {
      compared: compared.length,
      total: rows.length,
      meanMm: mean,
      maxMm: maxRow ? maxRow.errorMm : null,
      maxJoint: maxRow ? maxRow.joint : null,
    },
  };
}

// ---------- fix-round log ----------
// verifyRig reports fixes WITHOUT round attribution, but its onProgress
// reports { round, phase, score, gates } per round. The log therefore has
// two honest parts: per-round re-measurement (score + gates from the
// progress snapshots) and the full fix list grouped by action.
export function groupFixesByAction(fixed) {
  const groups = new Map();
  for (const f of fixed || []) {
    const key = f.action || 'unknown';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  return [...groups.entries()].map(([action, items]) => ({ action, count: items.length, items }));
}
export function buildFixRoundLog(verifyResult, roundSnapshots) {
  const snaps = [];
  const byRound = new Map();
  for (const p of roundSnapshots || []) {
    if (!p || !Number.isFinite(p.round)) continue;
    byRound.set(p.round, p); // last snapshot per round wins
  }
  for (const [round, p] of [...byRound.entries()].sort((a, b) => a[0] - b[0])) {
    snaps.push({
      round,
      phase: p.phase || null,
      score: p.score ?? null,
      gates: p.gates || null,
    });
  }
  return {
    rounds: (verifyResult && verifyResult.rounds) || snaps.length,
    roundSnapshots: snaps,
    fixed: groupFixesByAction(verifyResult ? verifyResult.fixed : []),
    fixedTotal: (verifyResult && verifyResult.fixed ? verifyResult.fixed.length : 0),
    unfixed: (verifyResult && verifyResult.unfixed) || [],
  };
}

// ---------- export naming + Blender script ----------
export const BLENDER_SCRIPT_PATH = '../scripts/autorig_generate_rig_blender51.py';
export function exportFileName(sourceName) {
  const base = String(sourceName || 'character').replace(/\.(glb|gltf|fbx)$/i, '');
  return `${base}-autorig-riggen.glb`;
}
export async function checkScriptAvailable(fetchImpl, url) {
  try {
    const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) return { ok: false, reason: 'no-fetch' };
    const res = await f(url, { method: 'HEAD' });
    return { ok: !!res && res.ok, status: res ? res.status : null };
  } catch (e) {
    return { ok: false, reason: 'fetch-error', message: e && e.message ? String(e.message) : String(e) };
  }
}

// ===========================================================================
// BROWSER LAYER — runs only when a DOM exists (skipped under Node).
// ===========================================================================
const IS_BROWSER = typeof document !== 'undefined' && typeof window !== 'undefined';

if (IS_BROWSER) {
  const $ = (id) => document.getElementById(id);
  let THREE = null;
  let GLTFLoaderCtor = null;
  let OrbitControlsCtor = null;
  let loadCharacterFileFn = null;
  let exportCharacterGLBFN = null;
  let downloadBlobFn = null;
  let downloadJsonFn = null;
  let analyzeBlendFn = null;
  let wireAutoGenBarFn = null;
  let fixArmRollFn = null;
  let i18nT = (lang, key, vars) => key;
  let applyI18nFn = () => {};
  let lang = 'vi';

  const S = {
    file: null, loaded: null, geo: null, landmarks: null, facing: [0, 0, 1],
    placed: null, skin: null, joints: null, restQuats: null,
    calibration: null, calibrationStatus: null, corrections: [], calForm: null, calPerJoint: null,
    verify: null, roundSnapshots: [], gtBones: null, jointErrors: null,
    exportBlob: null, exportName: null, jointsJson: null,
    timings: [], running: false, scene: null, camera: null, renderer: null,
    controls: null, viewObj: null, reloaded: null,
  };

  function T(key, vars) {
    try { return i18nT(lang, key, vars); } catch (_) { return key; }
  }
  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function fmt(v, d = 2) { return Number.isFinite(v) ? v.toFixed(d) : '—'; }

  function showFail(stepId, message) {
    $('rg-fail-box').style.display = '';
    $('rg-fail-step').textContent = `${T('rgFailStep')}: ${stepId}`;
    $('rg-fail-msg').textContent = message || '';
  }
  function hideFail() { $('rg-fail-box').style.display = 'none'; $('rg-fail-msg').textContent = ''; }

  // ---------- viewport ----------
  function initViewport() {
    const holder = $('rg-viewport');
    S.scene = new THREE.Scene();
    S.scene.background = new THREE.Color(0x11151c);
    S.camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100);
    S.camera.position.set(0.6, 1.4, 2.2);
    S.renderer = new THREE.WebGLRenderer({ antialias: true });
    S.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    holder.appendChild(S.renderer.domElement);
    S.controls = new OrbitControlsCtor(S.camera, S.renderer.domElement);
    S.controls.target.set(0, 0.9, 0);
    S.scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.4));
    const dir = new THREE.DirectionalLight(0xffffff, 1.2);
    dir.position.set(2, 3, 2);
    S.scene.add(dir);
    const grid = new THREE.GridHelper(4, 20, 0x445566, 0x223344);
    S.scene.add(grid);
    const fit = () => {
      const w = holder.clientWidth || 300, h = holder.clientHeight || 300;
      S.renderer.setSize(w, h);
      S.camera.aspect = w / h;
      S.camera.updateProjectionMatrix();
    };
    fit();
    window.addEventListener('resize', fit);
    const loop = () => {
      requestAnimationFrame(loop);
      S.controls.update();
      S.renderer.render(S.scene, S.camera);
    };
    loop();
  }
  function showInViewport(obj) {
    if (S.viewObj) { S.scene.remove(S.viewObj); S.viewObj = null; }
    if (!obj) { $('rg-empty-state').style.display = ''; return; }
    $('rg-empty-state').style.display = 'none';
    S.viewObj = obj;
    S.scene.add(obj);
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    if (size.y > 0) {
      S.controls.target.copy(center);
      S.camera.position.set(center.x + size.y * 0.7, center.y + size.y * 0.4, center.z + size.y * 1.6);
      S.camera.lookAt(center);
    }
  }

  // ---------- worker (reused autorig-genai-worker.js protocol) ----------
  let workerSeq = 0;
  function runWorker(type, payload, onWorkerProgress, isCancelled) {
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = new Worker(new URL('./autorig-genai-worker.js', import.meta.url), { type: 'module' });
      } catch (e) {
        reject(new Error('worker unavailable'));
        return;
      }
      const id = ++workerSeq;
      let done = false;
      const finish = (fn, arg) => { if (done) return; done = true; clearInterval(poll); worker.terminate(); fn(arg); };
      const poll = setInterval(() => {
        if (isCancelled && isCancelled()) {
          const err = new Error('cancelled');
          err.name = 'AbortError';
          finish(reject, err);
        }
      }, 200);
      worker.onmessage = (ev) => {
        const m = ev.data || {};
        if (m.id !== id) return;
        if (m.type === 'progress') { if (onWorkerProgress) onWorkerProgress(m.progress); }
        else if (m.type === 'result') finish(resolve, m.result);
        else if (m.type === 'error') finish(reject, new Error(m.message || type));
      };
      worker.onerror = (ev) => finish(reject, new Error(ev && ev.message ? String(ev.message) : 'worker error'));
      worker.postMessage({ id, type, payload });
    });
  }

  function extractGeometry(obj) {
    obj.updateMatrixWorld(true);
    const positions = [];
    const indices = [];
    const parts = [];
    const v = new THREE.Vector3();
    obj.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const g = o.geometry;
      if (!g || !g.attributes || !g.attributes.position) return;
      const pos = g.attributes.position;
      const offset = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        positions.push(v.x, v.y, v.z);
      }
      if (g.index) {
        const ix = g.index;
        for (let i = 0; i < ix.count; i++) indices.push(offset + ix.getX(i));
      } else {
        for (let i = 0; i < pos.count; i += 3) indices.push(offset + i, offset + i + 1, offset + i + 2);
      }
      parts.push({ mesh: o, geometry: g, vertexOffset: offset, vertexCount: pos.count, matrixWorld: o.matrixWorld.clone() });
    });
    return { positions, indices, parts };
  }

  function extractGroundTruthBones(obj) {
    obj.updateMatrixWorld(true);
    const out = {};
    const v = new THREE.Vector3();
    obj.traverse((o) => {
      if (!o.isBone) return;
      o.getWorldPosition(v);
      out[o.name] = [v.x, v.y, v.z];
    });
    return out;
  }

  function buildExportScene() {
    const joints = S.joints;
    const byName = new Map(joints.map((j) => [j.name, j]));
    const bones = new Map();
    for (const j of joints) {
      const b = new THREE.Bone();
      b.name = j.name;
      bones.set(j.name, b);
    }
    let root = null;
    for (const j of joints) {
      const b = bones.get(j.name);
      if (j.parent && byName.has(j.parent)) {
        const p = byName.get(j.parent);
        b.position.set(j.position[0] - p.position[0], j.position[1] - p.position[1], j.position[2] - p.position[2]);
        bones.get(j.parent).add(b);
      } else {
        b.position.set(j.position[0], j.position[1], j.position[2]);
        root = b;
      }
    }
    const skeleton = new THREE.Skeleton([...bones.values()]);
    const group = new THREE.Group();
    group.add(root);
    const skinIdx = S.skin.index;
    const skinWgt = S.skin.weight;
    for (const part of S.geo.parts) {
      const geo = part.geometry.clone();
      geo.applyMatrix4(part.matrixWorld);
      geo.deleteAttribute('skinIndex');
      geo.deleteAttribute('skinWeight');
      const n = part.vertexCount;
      const idxArr = new Uint16Array(n * 4);
      const wgtArr = new Float32Array(n * 4);
      for (let vtx = 0; vtx < n; vtx++) {
        for (let k = 0; k < 4; k++) {
          idxArr[vtx * 4 + k] = skinIdx[(part.vertexOffset + vtx) * 4 + k];
          wgtArr[vtx * 4 + k] = skinWgt[(part.vertexOffset + vtx) * 4 + k];
        }
      }
      geo.setAttribute('skinIndex', new THREE.BufferAttribute(idxArr, 4));
      geo.setAttribute('skinWeight', new THREE.BufferAttribute(wgtArr, 4));
      const sk = new THREE.SkinnedMesh(geo, part.mesh.material);
      sk.normalizeSkinWeights();
      group.add(sk);
      sk.add(root);
      sk.bind(skeleton);
    }
    group.updateMatrixWorld(true);
    return { group, skeleton };
  }

  // ---------- renderers ----------
  function renderLandmarks(lm) {
    const body = $('rg-lm-body');
    body.innerHTML = '';
    const order = ['headTop', 'headCenter', 'neck', 'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR', 'chestCenter', 'pelvisCenter', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'];
    const keys = [...order.filter((k) => lm.landmarks[k]), ...Object.keys(lm.landmarks).filter((k) => !order.includes(k) && k !== 'spine')];
    for (const k of keys) {
      const m = lm.landmarks[k];
      if (!m || !m.pos) continue;
      const tr = document.createElement('tr');
      tr.appendChild(el('td', k));
      tr.appendChild(el('td', formatVec3(m.pos)));
      tr.appendChild(el('td', fmt(m.confidence, 2)));
      const method = m.method === 'measured' ? T('rgMeasured') : `${T('rgGuessed')} (${m.method || ''})`;
      tr.appendChild(el('td', method, m.method === 'measured' ? 'ok' : 'warn'));
      body.appendChild(tr);
    }
    if (Array.isArray(lm.landmarks.spine)) {
      lm.landmarks.spine.forEach((m, i) => {
        if (!m || !m.pos) return;
        const tr = document.createElement('tr');
        tr.appendChild(el('td', `spine[${i}]`));
        tr.appendChild(el('td', formatVec3(m.pos)));
        tr.appendChild(el('td', fmt(m.confidence, 2)));
        tr.appendChild(el('td', m.method === 'measured' ? T('rgMeasured') : T('rgGuessed'), m.method === 'measured' ? 'ok' : 'warn'));
        body.appendChild(tr);
      });
    }
    $('rg-lm-meta').textContent = `${T('rgForm')}: ${(lm.form && (lm.form.label || lm.form.id)) || '—'} · H=${fmt(lm.height)} m · facing=${formatVec3(lm.facing && lm.facing.vec)} (${lm.facing ? fmt(lm.facing.confidence, 2) : '—'}) · ${T('rgGuessed')}: ${(lm.unmeasured || []).join(', ') || T('rgNone')}`;
  }

  function renderCalibration(status, rows, sourceLabel) {
    const box = $('rg-calib-box');
    box.innerHTML = renderCalibrationTableHtml(rows || [], { sourceLabel });
    $('rg-calib-status').textContent = status || '';
  }

  function renderJoints() {
    const body = $('rg-joint-body');
    body.innerHTML = '';
    for (const j of S.joints || []) {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', j.name));
      tr.appendChild(el('td', j.role || '—'));
      tr.appendChild(el('td', formatVec3(j.position)));
      tr.appendChild(el('td', j.source === 'measured' ? T('rgMeasured') : T('rgGuessed'), j.source === 'measured' ? 'ok' : 'warn'));
      body.appendChild(tr);
    }
    $('rg-joint-meta').textContent = `${T('rgJoints')}: ${(S.joints || []).length} · profile: ${(S.placed && S.placed.profile) || '—'} · ${T('rgMeasured')}: ${(S.placed && S.placed.report ? S.placed.report.measuredCount : '—')} · ${T('rgGuessed')}: ${(S.placed && S.placed.report ? S.placed.report.fallbackCount : '—')}`;
  }

  function renderGates(v) {
    const body = $('rg-gate-body');
    body.innerHTML = '';
    const rows = [
      [T('rgTestRig'), `${v.testRig.score} / 100`, v.gates.testRig],
      [T('rgMapping'), `${v.mapping.mapped}/${v.mapping.total} (${fmt(v.mapping.percent, 0)}%)`, v.gates.mapping],
      [T('rgNeck'), v.neck.pass ? T('rgPass') : ((v.neck.detail && v.neck.detail.error) || T('rgFail')), v.gates.neck],
      [T('rgPoses'), `${v.testRig.poses.passed}/${v.testRig.poses.total}`, v.gates.poses],
      [T('rgRounds'), String(v.rounds), true],
    ];
    for (const [name, val, ok] of rows) {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', name));
      tr.appendChild(el('td', val));
      tr.appendChild(el('td', ok ? T('rgPass') : T('rgFail'), ok ? 'ok' : 'bad'));
      body.appendChild(tr);
    }
    if (!v.gates.neck) $('rg-neck-note').textContent = T('rgNeckFailNote');
    if (v.unfixed && v.unfixed.length) {
      $('rg-verify-note').textContent = `${T('rgFail')}: ${v.unfixed.length} — ${v.unfixed.slice(0, 6).map((u) => `${u.joint || u.role || '?'} (${u.reason})`).join(', ')}${v.unfixed.length > 6 ? ' …' : ''}`;
    }
  }

  function renderFixLog() {
    const log = buildFixRoundLog(S.verify, S.roundSnapshots);
    const box = $('rg-fix-box');
    box.innerHTML = '';
    const p0 = document.createElement('p');
    p0.appendChild(el('b', `${T('rgFixRounds')}: `));
    p0.appendChild(document.createTextNode(String(log.rounds)));
    box.appendChild(p0);
    for (const s of log.roundSnapshots) {
      const p = document.createElement('p');
      const gates = s.gates ? Object.entries(s.gates).filter(([, ok]) => ok).map(([k]) => k).join(', ') : '—';
      p.appendChild(el('b', `${T('rgRound')} ${s.round}: `));
      p.appendChild(document.createTextNode(`score ${s.score === null ? '—' : s.score} · gates pass: ${gates || '—'} (${s.phase || ''})`));
      box.appendChild(p);
    }
    if (!log.roundSnapshots.length) {
      box.appendChild(el('p', T('rgNoRoundSnapshots'), 'muted'));
    }
    for (const g of log.fixed) {
      const p = document.createElement('p');
      p.appendChild(el('b', `${g.action} (${g.count}): `));
      p.appendChild(document.createTextNode(g.items.slice(0, 8).map((f) => `${f.joint || f.role || '?'}${f.before && f.after ? ` ${formatVec3(f.before, 2)} → ${formatVec3(f.after, 2)}` : ''}`).join('; ') + (g.items.length > 8 ? ' …' : '')));
      box.appendChild(p);
    }
    if (!log.fixedTotal) box.appendChild(el('p', T('rgNoFixes'), 'muted'));
    if (log.unfixed.length) {
      const p = document.createElement('p');
      p.appendChild(el('b', `${T('rgUnfixed')}: `));
      p.appendChild(document.createTextNode(log.unfixed.map((u) => `${u.joint || u.role || '?'} (${u.reason})`).join(', ')));
      box.appendChild(p);
    }
  }

  function renderJointErrors() {
    const box = $('rg-err-box');
    box.innerHTML = '';
    const e = S.jointErrors;
    if (!e) { box.appendChild(el('p', '—', 'muted')); return; }
    // (a) Per-joint error vs the calibration ground truth (verify's own
    // perJointErrorMm — measured positions from js/autorig-calibration.js,
    // scaled to this rig's height). Works even for mesh-only files.
    const cp = S.calPerJoint;
    if (cp && cp.count > 0) {
      const h = document.createElement('p');
      h.appendChild(el('b', `${T('rgErrCal')}: `));
      h.appendChild(document.createTextNode(`form ${cp.form || '—'} · H=${cp.heightM} m · n=${cp.count} · mean ${cp.meanMm === null ? '—' : cp.meanMm.toFixed(1) + ' mm'} · max ${cp.maxMm === null ? '—' : cp.maxMm.toFixed(1) + ' mm'}`));
      box.appendChild(h);
      const table = document.createElement('table');
      table.className = 'measure';
      table.innerHTML = '<thead><tr><th>Joint</th><th>Role</th><th>Error (mm)</th><th>Expected GT (m)</th></tr></thead>';
      const tb = document.createElement('tbody');
      for (const r of cp.entries) {
        const tr = document.createElement('tr');
        tr.appendChild(el('td', r.joint));
        tr.appendChild(el('td', r.role || '—'));
        tr.appendChild(el('td', r.errorMm.toFixed(1), r.errorMm === cp.maxMm ? 'bad' : (r.errorMm <= 20 ? 'ok' : '')));
        tr.appendChild(el('td', formatVec3(r.expected)));
        tb.appendChild(tr);
      }
      table.appendChild(tb);
      const wrap = document.createElement('div');
      wrap.className = 'scroll-table';
      wrap.appendChild(table);
      box.appendChild(wrap);
    } else if (cp) {
      const h = document.createElement('p');
      h.appendChild(el('b', `${T('rgErrCal')}: `));
      h.appendChild(document.createTextNode(T('rgErrCalEmpty')));
      box.appendChild(h);
    }
    // (b) Per-joint error vs the input file's own rig (ground truth).
    const h2 = document.createElement('p');
    h2.appendChild(el('b', `${T('rgErrGt')}: `));
    if (!S.gtBones || !Object.keys(S.gtBones).length) {
      h2.appendChild(document.createTextNode(T('rgNoGroundTruth')));
      box.appendChild(h2);
      return;
    }
    h2.appendChild(document.createTextNode(`n=${e.summary.compared}/${e.summary.total} · mean ${e.summary.meanMm === null ? '—' : e.summary.meanMm.toFixed(1) + ' mm'} · max ${e.summary.maxMm === null ? '—' : e.summary.maxMm.toFixed(1) + ' mm'} (${e.summary.maxJoint || '—'})`));
    box.appendChild(h2);
    const table = document.createElement('table');
    table.className = 'measure';
    table.innerHTML = '<thead><tr><th>Joint</th><th>Role</th><th>GT bone</th><th>Error (mm)</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const r of e.rows) {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', r.joint));
      tr.appendChild(el('td', r.role || '—'));
      tr.appendChild(el('td', r.bone || '—'));
      const worst = e.summary.maxMm !== null && r.errorMm === e.summary.maxMm;
      tr.appendChild(el('td', r.errorMm === null ? '—' : r.errorMm.toFixed(1), worst ? 'bad' : (r.errorMm !== null && r.errorMm <= 20 ? 'ok' : '')));
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    const wrap = document.createElement('div');
    wrap.className = 'scroll-table';
    wrap.appendChild(table);
    box.appendChild(wrap);
  }

  function renderTimings() {
    const box = $('rg-time-box');
    box.innerHTML = '';
    for (const t of S.timings) {
      const p = document.createElement('p');
      p.appendChild(el('b', `${t.id}: `));
      p.appendChild(document.createTextNode(`${(t.durationMs / 1000).toFixed(1)} s`));
      box.appendChild(p);
    }
    if (!S.timings.length) box.appendChild(el('p', '—', 'muted'));
  }

  // ---------- pipeline ----------
  async function runPipeline() {
    if (S.running || !S.file) return;
    S.running = true;
    hideFail();
    $('rg-neck-note').textContent = '';
    $('rg-verify-note').textContent = '';
    $('rg-btn-run').disabled = true;
    S.roundSnapshots = [];
    S.timings = [];
    S.corrections = [];
    const profileId = $('rg-profile-sel').value;
    const formSel = $('rg-form-sel').value;
    const formOverride = formSel === 'auto' ? null : formSel;
    const maxRounds = Math.max(RIG_GEN_MIN_ROUNDS, Math.min(RIG_GEN_MAX_ROUNDS, parseInt($('rg-rounds-sel').value, 10) || RIG_GEN_DEFAULT_ROUNDS));
    $('rg-bar-slot').innerHTML = '';
    const wired = wireAutoGenBarFn($('rg-bar-slot'), {});
    const bar = wired.bar;
    const isCancelled = () => bar.signal.aborted;
    const totalSteps = RIG_GEN_STEPS.length;
    bar.start(totalSteps, T('rgRunning'));
    const labelOf = (id) => T(RIG_GEN_STEPS.find((s) => s.id === id).labelKey);

    const steps = [
      { id: 'import', label: labelOf('import'), run: async ({ progress }) => {
        progress(0.3);
        if (/\.blend$/i.test(S.file.name)) {
          const buf = new Uint8Array(await S.file.arrayBuffer());
          const rep = await analyzeBlendFn(buf);
          const boxEl = $('rg-blend-box');
          boxEl.style.display = '';
          $('rg-blend-report').textContent = JSON.stringify({ ok: rep.ok, header: rep.header, totalBlocks: rep.totalBlocks, counts: rep.counts, readable: rep.readable, unreadable: rep.unreadable, warnings: rep.warnings, error: rep.error || null }, null, 2);
          throw new Error(`${T('rgBlendTitle')}: ${rep.error || T('rgBlendNote')}`);
        }
        const loaded = await loadCharacterFileFn(S.file);
        S.loaded = loaded;
        S.geo = extractGeometry(loaded.object);
        if (!S.geo.positions.length) throw new Error('import: no mesh positions');
        S.gtBones = extractGroundTruthBones(loaded.object);
        showInViewport(loaded.object);
        $('rg-char-status').textContent = `${S.file.name} — ${S.geo.positions.length / 3} verts · ${Object.keys(S.gtBones).length} GT bones`;
        $('rg-char-status').className = 'status ok';
        progress(1);
        return { name: S.file.name, size: S.file.size, meshes: S.geo.parts.length, verts: S.geo.positions.length / 3, tris: S.geo.indices.length / 3, height: loaded.stats.height, gtBones: Object.keys(S.gtBones).length };
      } },
      { id: 'measure', label: labelOf('measure'), run: async () => {
        const lm = await runWorker('measure', { positions: S.geo.positions, indices: S.geo.indices, ...(formOverride ? { form: formOverride } : {}) }, null, isCancelled);
        S.landmarks = lm;
        S.facing = lm.facing && lm.facing.vec ? lm.facing.vec : [0, 0, 1];
        renderLandmarks(lm);
        return { form: lm.form, height: lm.height, unmeasured: lm.unmeasured, facing: lm.facing };
      } },
      { id: 'calibrate', label: labelOf('calibrate'), run: async ({ progress }) => {
        progress(0.2);
        const loaded = await loadCalibrationModule();
        S.calibrationStatus = loaded;
        S.calForm = null;
        if (loaded.ok) {
          S.calibration = loaded.module;
          const norm = normalizeCalibrationTable(loaded.module);
          const formId = (S.landmarks.form && S.landmarks.form.id) || null;
          let entry = null;
          try { entry = S.calibration.getCalibration(formId); } catch (_) { entry = null; }
          const picked = pickCalibrationForm(norm, entry, S.landmarks.height);
          if (picked.form) {
            S.calForm = picked.form.formId;
            const box = $('rg-calib-box');
            box.innerHTML = renderLiveCalibrationHtml(picked.form);
            $('rg-calib-status').textContent = picked.method === 'alias'
              ? `${T('rgCalibLive')} (${picked.form.label || picked.form.formId})`
              : `${T('rgCalibHeightFallback', { form: picked.form.label || picked.form.formId, h: fmt(S.landmarks.height, 2), measured: formId || '—' })}`;
            progress(1);
            return { source: 'live-module', form: picked.form.formId, method: picked.method, rows: picked.form.rows.length };
          }
          if (norm.ok && norm.kind === 'ratio-table') {
            renderCalibration(T('rgCalibLive'), norm.rows, 'js/autorig-calibration.js — CALIBRATION_TABLE');
            progress(1);
            return { source: 'live-module', rows: norm.rows.length };
          }
          renderCalibration(T('rgCalibNoForm'), KNOWN_CALIBRATION_NV2.rows, KNOWN_CALIBRATION_NV2.source);
          progress(1);
          return { source: 'known-nv2-table', reason: 'no-calibration-for-form', form: formId, rows: KNOWN_CALIBRATION_NV2.rows.length };
        }
        // Module not on the server yet (builder 1, parallel work): show the
        // KNOWN real numbers, labelled, and apply no correction.
        renderCalibration(`${T('rgCalibMissing')} (${loaded.reason || ''})`, KNOWN_CALIBRATION_NV2.rows, KNOWN_CALIBRATION_NV2.source);
        progress(1);
        return { source: 'known-nv2-table', reason: loaded.reason, rows: KNOWN_CALIBRATION_NV2.rows.length };
      } },
      { id: 'build', label: labelOf('build'), run: async ({ progress }) => {
        progress(0.2);
        const res = await runWorker('place', { landmarks: S.landmarks, profileId, positions: S.geo.positions }, null, isCancelled);
        S.placed = res.placed;
        S.skin = res.skin;
        S.joints = res.placed.joints;
        progress(0.6);
        const fixed = fixArmRollFn(S.joints, S.facing);
        S.restQuats = fixed.restQuats;
        // Calibration is applied INSIDE placeJoints (js/autorig-place.js):
        // a fallback joint corrected there carries calibrated:true +
        // calibrationErrorMm. This page must NOT correct again here — a
        // second correctPlacement would double the offset. It only
        // REPORTS what place did (today: nothing, because the measured
        // compound form id does not resolve in the calibration module —
        // see the calibrate step).
        S.corrections = (S.joints || []).filter((j) => j.calibrated).map((j) => ({
          joint: j.name, role: j.role || null,
          calibrationErrorMm: j.calibrationErrorMm ?? null, deltaMm: null,
        }));
        renderJoints();
        $('rg-corrections').textContent = S.corrections.length
          ? `${T('rgCorrections')}: ${S.corrections.length} — ${S.corrections.map((c) => `${c.joint}${c.calibrationErrorMm !== null ? ` (ratio err ${c.calibrationErrorMm.toFixed(1)} mm)` : ''}`).join(', ')}`
          : (!S.calibrationStatus || !S.calibrationStatus.ok ? T('rgNoCorrections') : (S.calForm ? T('rgPlaceNoCalib') : T('rgNoCalibForm')));
        progress(1);
        return { profile: res.placed.profile, joints: res.placed.joints.length, measured: res.placed.report.measuredCount, fallback: res.placed.report.fallbackCount, unweighted: res.skin.unweighted, maxDev: res.skin.maxDev, armCorrections: (fixed.corrections || []).length, calibCorrections: S.corrections.length };
      } },
      { id: 'verify', label: labelOf('verify'), run: async ({ progress }) => {
        // Form passed to verify: the RESOLVED calibration form id when the
        // calibrate step found one ('chibi'), else the measured form id.
        // The measured id is a compound variant ('chibi-thin-...') that
        // the calibration module cannot resolve, which would also block
        // verify's own perJointErrorMm height fallback — passing the
        // resolved id keeps that table alive.
        const verifyForm = S.calForm || (S.landmarks.form && S.landmarks.form.id) || null;
        const preVerifyJoints = S.joints;
        const v = await runWorker('verify', { positions: S.geo.positions, indices: S.geo.indices, joints: S.joints, height: S.landmarks.height, landmarks: S.landmarks, form: verifyForm, maxRounds }, (p) => {
          S.roundSnapshots.push(p);
          const frac = p.maxRounds ? Math.min(1, ((p.round - 1) + (p.phase === 'done' ? 1 : 0.5)) / p.maxRounds) : 0;
          progress(frac, `${labelOf('verify')} — ${T('rgRound')} ${p.round}/${p.maxRounds} (${p.phase})`);
        }, isCancelled);
        S.verify = v;
        // verifyRig's cloneJoints drops role/source — re-attach them from
        // the pre-verify joints (same names) so the joints table and the
        // GT error table keep their roles.
        S.joints = (v.joints || []).map((j) => {
          const orig = (preVerifyJoints || []).find((o) => o.name === j.name);
          return orig ? { ...j, role: orig.role ?? j.role ?? null, source: orig.source ?? j.source, calibrated: orig.calibrated ?? j.calibrated, calibrationErrorMm: orig.calibrationErrorMm ?? j.calibrationErrorMm ?? null } : j;
        });
        S.calPerJoint = v.perJointErrorMm || null;
        renderGates(v);
        renderFixLog();
        renderJoints();
        // Per-joint error vs the INPUT file's own rig: the GT bones must be
        // role-mapped with autoMap on the GT bone names — verify's mapping
        // maps roles to the NEW rig's bone names, which do not match the
        // GT rig's names, so using it here compared 0 joints (bug found
        // in the first browser run: n=0/64).
        let gtRoleMap = {};
        try {
          const mappingMod = await import('./mapping.js');
          const gtNames = Object.keys(S.gtBones || {});
          const isQuad = (S.landmarks.form && S.landmarks.form.id === 'quadruped') || (S.placed && S.placed.profile === 'quadruped26');
          const res = isQuad ? mappingMod.autoMapQuadruped(gtNames) : mappingMod.autoMap(gtNames);
          gtRoleMap = (res && res.map) || {};
        } catch (_) { gtRoleMap = {}; }
        S.jointErrors = computeJointErrors(S.joints, S.gtBones, gtRoleMap);
        renderJointErrors();
        const failed = Object.entries(v.gates).filter(([, ok]) => !ok).map(([k]) => k);
        if (failed.length) {
          throw new Error(`verify gates failed: ${failed.join(', ')} (Test Rig ${v.testRig.score}, mapping ${v.mapping.mapped}/${v.mapping.total}, rounds ${v.rounds}, unfixed ${v.unfixed.length})`);
        }
        progress(1);
        return { rounds: v.rounds, gates: v.gates, score: v.testRig.score, mapping: v.mapping, fixed: v.fixed.length, unfixed: v.unfixed.length, jointErrorMeanMm: S.jointErrors.summary.meanMm, jointErrorMaxMm: S.jointErrors.summary.maxMm };
      } },
      { id: 'export', label: labelOf('export'), run: async ({ progress }) => {
        progress(0.3);
        const { group } = buildExportScene();
        const roleBoneMap = (S.verify && S.verify.mapping && S.verify.mapping.map) || {};
        // Rig-only export: this page generates the RIG (no procedural clip
        // — the Walk clip lives on the Auto Rig Pro Gen AI page).
        const blob = await exportCharacterGLBFN(group, [], roleBoneMap);
        S.exportBlob = blob;
        S.exportName = exportFileName(S.file.name);
        downloadBlobFn(blob, S.exportName);
        progress(0.7);
        const buf = await blob.arrayBuffer();
        const re = await new GLTFLoaderCtor().parseAsync(buf, '');
        let skinCount = 0, nodeCount = 0, boneCount = 0;
        re.scene.traverse((o) => { nodeCount++; if (o.isSkinnedMesh) skinCount++; if (o.isBone) boneCount++; });
        S.reloaded = re;
        showInViewport(re.scene);
        $('rg-export-info').textContent = `${T('rgExportDone')} ${S.exportName} — ${(blob.size / 1024).toFixed(0)} KB · ${T('rgReloaded')}: ${nodeCount} nodes, ${skinCount} skinned, ${boneCount} bones, ${re.animations.length} clip(s) — ${T('rgRigOnlyNote')}`;
        S.jointsJson = {
          tool: 'Auto Gen Rig AI Pro — Sinh Rig (Demo-Game3D)', sourceFile: S.file.name, profile: S.placed.profile,
          height: S.landmarks.height, form: S.landmarks.form, facing: S.landmarks.facing,
          joints: S.joints, landmarks: S.landmarks.landmarks, unmeasured: S.landmarks.unmeasured,
          calibration: { status: S.calibrationStatus ? (S.calibrationStatus.ok ? 'live-module' : S.calibrationStatus.reason) : 'not-run', form: S.calForm, corrections: S.corrections },
          verify: { rounds: S.verify.rounds, gates: S.verify.gates, score: S.verify.testRig.score, mapping: S.verify.mapping },
          jointErrors: S.jointErrors,
          calibrationPerJoint: S.calPerJoint,
          timings: S.timings,
        };
        $('rg-btn-dl-glb').disabled = false;
        $('rg-btn-dl-json').disabled = false;
        progress(1);
        return { file: S.exportName, bytes: blob.size, nodes: nodeCount, skinned: skinCount, bones: boneCount, animations: re.animations.map((a) => a.name) };
      } },
    ];

    const res = await runRigGenSteps(steps, {
      isCancelled,
      onProgress: (p) => {
        bar.setProgress(p.stepIndex + p.frac, p.totalSteps, `${T('rgStepOf', { i: p.stepIndex + 1, n: p.totalSteps })}: ${p.label}`);
      },
    });
    S.timings = res.timings || [];
    renderTimings();
    S.running = false;
    $('rg-btn-run').disabled = false;
    if (res.cancelled) {
      $('rg-status-line').textContent = T('rgCancelled');
    } else if (!res.completed) {
      bar.fail(`${res.failedStep || ''}`);
      showFail(res.failedStep || '?', res.error ? res.error.message : '');
      $('rg-status-line').textContent = `${T('rgFailTitle')}: ${res.failedStep}`;
    } else {
      bar.complete(T('rgDone'));
      $('rg-status-line').textContent = `${T('rgDone')} — ${S.exportName}`;
    }
  }

  // ---------- wiring ----------
  async function init() {
    try {
      const threeMod = await import('three');
      THREE = threeMod;
      const [{ GLTFLoader }, { OrbitControls }, imp, exp, blend, prog, arm, i18n] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/controls/OrbitControls.js'),
        import('./import.js'),
        import('./export.js'),
        import('./blend-import.js'),
        import('./autogen-progress.js'),
        import('./autorig-armaxis.js'),
        import('./i18n.js'),
      ]);
      GLTFLoaderCtor = GLTFLoader;
      OrbitControlsCtor = OrbitControls;
      loadCharacterFileFn = imp.loadCharacterFile;
      exportCharacterGLBFN = exp.exportCharacterGLB;
      downloadBlobFn = exp.downloadBlob;
      downloadJsonFn = exp.downloadJson;
      analyzeBlendFn = blend.analyzeBlend;
      wireAutoGenBarFn = prog.wireAutoGenBar;
      fixArmRollFn = arm.fixArmRoll;
      i18nT = i18n.t;
      applyI18nFn = i18n.applyI18n;
      lang = i18n.getLang();
    } catch (e) {
      $('rg-status-line').textContent = `init failed: ${e && e.message ? e.message : e}`;
      return;
    }
    applyI18nFn(lang);
    initViewport();

    // Blender 5.1 script link status (builder 2, parallel work): the link
    // is always shown; the chip says honestly whether the file is on the
    // server yet.
    checkScriptAvailable(fetch, BLENDER_SCRIPT_PATH).then((r) => {
      const chip = $('rg-blender-status');
      chip.textContent = r.ok ? T('rgBlenderScriptOk') : `${T('rgBlenderScriptMissing')} (HTTP ${r.status === null || r.status === undefined ? '—' : r.status})`;
      chip.className = r.ok ? 'status ok' : 'status bad';
    });

    const input = $('rg-file-input');
    $('rg-btn-import').addEventListener('click', () => input.click());
    $('rg-btn-import2').addEventListener('click', () => input.click());
    const onFile = (f) => {
      if (!f) return;
      S.file = f;
      $('rg-char-status').textContent = `${f.name} — ${(f.size / 1024).toFixed(0)} KB`;
      $('rg-char-status').className = 'status ok';
      $('rg-btn-run').disabled = false;
      $('rg-status-line').textContent = '';
    };
    input.addEventListener('change', () => onFile(input.files[0]));
    const dz = $('rg-dropzone');
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); onFile(e.dataTransfer.files[0]); });
    $('rg-viewport').addEventListener('dragover', (e) => { e.preventDefault(); });
    $('rg-viewport').addEventListener('drop', (e) => { e.preventDefault(); onFile(e.dataTransfer.files[0]); });
    $('rg-btn-run').addEventListener('click', runPipeline);
    $('rg-btn-what').addEventListener('click', () => {
      const b = $('rg-what-box');
      b.style.display = b.style.display === 'none' ? '' : 'none';
    });
    $('rg-btn-dl-glb').addEventListener('click', () => { if (S.exportBlob) downloadBlobFn(S.exportBlob, S.exportName); });
    $('rg-btn-dl-json').addEventListener('click', () => { if (S.jointsJson) downloadJsonFn(S.jointsJson, S.exportName.replace(/\.glb$/i, '') + '-joints.json'); });
    $('rg-btn-fit').addEventListener('click', () => { if (S.viewObj) showInViewport(S.viewObj); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
