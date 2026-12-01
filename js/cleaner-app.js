// cleaner-app.js — Mesh Cleaner (browser only).
// Kept approach from v1: removeDegenerate + GLTFExporter for the cleaned
// GLB. Extended with: pure-geometry measurement (js/mesh-geometry.js — no
// three import, same code the Node harness tests), isolated-vertex
// compaction, optional small-component removal, normals recompute, in-memory
// Undo, Original/Cleaned toggle, issue overlays (boundary / non-manifold /
// problem faces, capped at 2,000 per category), per-shell component review,
// and the retopology engine selector.
//
// ROUND 3 — matches the real 3DLabTools Mesh Cleaner (observed 2026-11-29):
// * NO WELD: duplicate positions are INFO (UV/normal seams, valid) and are
//   never merged. The old mergeVertices step is gone.
// * Boundary edges (edge used by exactly 1 triangle on WELDED topology)
//   replace the old raw-index "open edges". Analyzer counts open edges by
//   raw vertex index, so the two numbers differ (nv2: 23,072 vs 0) — normal.
// * A file with ANY skin is ANALYZE-ONLY: 0 safe fixes, Apply + export
//   disabled, "No cleanup needed" / "Analyze only (UNSUPPORTED)".
// * Apply is disabled whenever safe fixes = 0, even for a static file
//   (the original nv2 file has 0 safe fixes).
// Safe fixes = degenerate + zero-area faces + isolated verts (+ small
// component tris only when "Xóa mảnh nhỏ" is on). See countSafeFixes().
//
// Rules: GLB only, max 100 MB. Skinned meshes are MEASURED but never
// modified (cleaning must not break skin/animations). Multi-group
// (multi-material) meshes are measured only — their material groups are
// left untouched. Materials, textures and animations are preserved:
// cleaning touches geometry only; export re-exports the whole scene.
// The original file is never overwritten; Undo keeps original geometries
// in memory. Retopology (QuadriFlow / OpenVDB) does NOT run in the browser:
// the engine selector only records a choice in the clean plan.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadCharacterFile } from './import.js';
import { Viewer } from './viewer.js';
import {
  analyzeGeometry, buildCleanPlan, componentOfFace, countSafeFixes,
  findProblemEdges, MAX_OVERLAY_PRIMITIVES,
} from './mesh-geometry.js';
import { retopologize, measureDeviation, countSharpEdges } from './retopology.js';
import { wireAutoGenBar, runSteps } from './autogen-progress.js';
import { t, applyI18n, getLang, setLang, translateCleanPlanRow } from './i18n.js';

const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024; // 100 MB, as observed on the real tool

let viewer = null;
let model = null;
let fileName = '';
let lang = getLang();
let lastStats = null;
let animations = [];
let records = []; // per mesh: { mesh, name, skinned, multiGroup, originalGeo, cleanedGeo, before, after, skippedReason }
let view = 'original'; // 'original' | 'cleaned'
let cleanedApplied = false;
let overlayBudget = { open: 0, nonman: 0, prob: 0 };
let engineSuggestion = null; // {sharp, total, ratio, band, surface} — measured (A2-3)
let retopoResult = null; // {out, dev, ms, targetQuads, surface} after a real export (A2-2)
let retopoRunning = false;
let retopoWrap = null; // wireAutoGenBar($('retopo-progress')) — wired once in init

// Bilingual inline strings for NEW dynamic text. (js/i18n.js is out of
// scope for this round, so new wording lives here, not in the dict.)
const viEn = (vi, en) => (lang === 'vi' ? vi : en);

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 4000);
}
const fmt = (n) => (n ?? 0).toLocaleString('en-US');

// --- geometry helpers (kept from v1, extended) -------------------------------
// A2-1 — non-indexed geometry: one vertex per triangle corner, so a
// sequential index (0,1,2,…) reproduces the exact same triangles. The old
// code returned 0 here and the UI reported "0 errors" while nothing was
// cleaned. Only complete triangles are indexed; a dangling vertex past
// the last full triangle (count % 3 !== 0) stays unreferenced and is
// dropped later by compactGeometry as an isolated vertex.
// Throws only when there is no position attribute at all (or < 3 verts);
// applyClean() catches it per mesh and reports it instead of a fake 0.
// NOTE: no welding — duplicate positions are INFO (UV/normal seams,
// Round 3 rule) and are preserved exactly; cleaning removes degenerate /
// zero-area faces and isolated verts only.
function ensureSequentialIndex(geo) {
  if (geo.index) return false;
  const pos = geo.attributes.position;
  if (!pos || pos.count < 3) throw new Error('no-position');
  const triVerts = Math.floor(pos.count / 3) * 3;
  const Ctor = triVerts > 65535 ? Uint32Array : Uint16Array;
  const idx = new Ctor(triVerts);
  for (let i = 0; i < triVerts; i++) idx[i] = i;
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return true;
}

function removeDegenerate(geo) {
  ensureSequentialIndex(geo);
  const idx = geo.index.array;
  const pos = geo.attributes.position;
  const keep = [];
  let removed = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    if (a === b || b === c || a === c) { removed++; continue; }
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
    if (Math.hypot(crx, cry, crz) < 1e-12) { removed++; continue; }
    keep.push(a, b, c);
  }
  geo.setIndex(keep);
  return removed;
}

// Drop vertices no face references, remapping EVERY attribute so skin
// weights, UVs, colors and normals survive the compaction.
function compactGeometry(geo) {
  ensureSequentialIndex(geo);
  const idx = geo.index.array;
  const n = geo.attributes.position.count;
  const used = new Uint8Array(n);
  for (let i = 0; i < idx.length; i++) used[idx[i]] = 1;
  const remap = new Int32Array(n).fill(-1);
  let kept = 0;
  for (let i = 0; i < n; i++) if (used[i]) remap[i] = kept++;
  const removed = n - kept;
  if (!removed) return 0;
  const newIndex = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) newIndex[i] = remap[idx[i]];
  geo.setIndex(new THREE.BufferAttribute(newIndex, 1));
  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.attributes[name];
    const out = new attr.array.constructor(kept * attr.itemSize);
    for (let i = 0; i < n; i++) {
      if (remap[i] < 0) continue;
      for (let k = 0; k < attr.itemSize; k++) out[remap[i] * attr.itemSize + k] = attr.array[i * attr.itemSize + k];
    }
    geo.setAttribute(name, new THREE.BufferAttribute(out, attr.itemSize));
  }
  // Morph targets index vertices by position — a weld changes the count, so
  // they cannot survive cleaning. Drop them rather than export corrupt data.
  if (geo.morphAttributes && Object.keys(geo.morphAttributes).length) {
    geo.morphAttributes = {};
    geo.morphTargetsRelative = false;
  }
  return removed;
}

// Drop faces belonging to components with < minTris triangles.
// (A2-1: works on non-indexed geometry too — a sequential index is built
// first; componentOfFace itself already accepts a null index.)
function removeSmallComponents(geo, minTris = 4) {
  ensureSequentialIndex(geo);
  const pos = geo.attributes.position.array;
  const idx = geo.index.array;
  const { faceComponent, sizes } = componentOfFace(pos, idx);
  const small = new Set();
  sizes.forEach((s, id) => { if (s < minTris) small.add(id); });
  if (!small.size) return { faces: 0, components: 0 };
  const keep = [];
  let faces = 0;
  for (let t = 0; t < idx.length / 3; t++) {
    if (small.has(faceComponent[t])) { faces++; continue; }
    keep.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
  }
  geo.setIndex(keep);
  return { faces, components: small.size };
}

function analyzeMeshGeometry(geo) {
  const pos = geo.attributes.position.array;
  const idx = geo.index ? geo.index.array : null;
  const uv = geo.attributes.uv ? geo.attributes.uv.array : undefined;
  return analyzeGeometry(pos, idx, uv ? { uv } : {});
}

function countStats(obj) {
  let tris = 0, verts = 0;
  obj.traverse((o) => {
    if (o.isMesh && o.geometry) {
      const g = o.geometry;
      verts += g.attributes.position ? g.attributes.position.count : 0;
      tris += (g.index ? g.index.count : (g.attributes.position?.count || 0)) / 3;
    }
  });
  return { tris: Math.round(tris), verts };
}

function aggregate(recs, key) {
  const sum = { verts: 0, tris: 0, duplicateVerts: 0, degenerateFaces: 0, zeroAreaFaces: 0,
    nonManifoldEdges: 0, openEdges: 0, boundaryEdges: 0, isolatedVerts: 0, isolatedFaces: 0,
    components: 0, smallComponents: 0, smallComponentTris: 0, uvSeams: 0, uvSeamVerts: 0 };
  let uvKnown = false;
  for (const r of recs) {
    const a = r[key];
    if (!a) continue;
    for (const k of Object.keys(sum)) sum[k] += a[k] || 0;
    if (a.uvSeams !== null && a.uvSeams !== undefined) uvKnown = true;
  }
  if (!uvKnown) sum.uvSeams = null;
  return sum;
}

// Round 3 gates (same rules as the real tool):
// * analyze-only: the file contains ANY skinned mesh -> measure only, never
//   clean. 0 safe fixes, Apply + export disabled.
// * otherwise Apply is enabled only when safe fixes > 0 (degenerate /
//   zero-area faces + isolated verts, + small-component tris when the
//   "Xóa mảnh nhỏ" checkbox is on). Duplicate positions are INFO and never
//   count; boundary edges are never auto-fixed.
function isAnalyzeOnly() {
  return records.some((r) => r.skinned);
}
function currentSafeFixes(before) {
  if (isAnalyzeOnly()) return 0;
  return countSafeFixes(before, { removeSmallComponents: $('opt-small').checked });
}
function refreshCleanGate() {
  const before = aggregate(records, 'before');
  const safe = currentSafeFixes(before);
  $('btn-clean').disabled = !model || safe === 0;
  if (!cleanedApplied) $('btn-export-cleaned').disabled = true;
  return safe;
}

// --- A2-3: engine suggestion from MEASURED sharp-edge ratio -----------------
// Old text ("QuadriFlow là ứng viên tốt nhất theo số đo") was a hard-coded
// string with no measurement behind it. Now: count interior edges whose
// dihedral angle exceeds 30° (countSharpEdges, js/retopology.js — read-only
// reuse) over every mesh, and suggest from the ratio. Bands calibrated on
// real files (Node, same function): xamtro 2.68% / coco 4.51% /
// thandieu 5.21% / nv2 10.05% / nv3 10.45% — so nv2/nv3 (which the old
// text called "best for QuadriFlow") actually measure hard-surface-leaning.
// surface: the mode the in-browser edge-collapse export uses.
const SHARP_ORGANIC_MAX = 0.05; // < 5% sharp edges -> smooth organic surface
const SHARP_MIXED_MAX = 0.10; // 5–10% -> mixed; >= 10% -> hard-surface-leaning
function measureEngineSuggestion() {
  let sharp = 0, total = 0;
  for (const r of records) {
    const geo = r.originalGeo;
    if (!geo?.attributes?.position) continue;
    const pos = geo.attributes.position.array;
    const idx = geo.index ? geo.index.array : null;
    const seq = idx || Uint32Array.from(
      { length: Math.floor(pos.length / 3) }, (_, i) => i);
    const s = countSharpEdges(pos, seq, 30);
    sharp += s.sharp; total += s.total;
  }
  if (!total) { engineSuggestion = null; return; }
  const ratio = sharp / total;
  const band = ratio < SHARP_ORGANIC_MAX ? 'organic'
    : ratio < SHARP_MIXED_MAX ? 'mixed' : 'hard';
  engineSuggestion = { sharp, total, ratio, band, surface: band === 'organic' ? 'organic' : 'hard' };
}

function engineNoteText() {
  if (!model) {
    return t(lang, 'cleanEngineNoFile');
  }
  if (!engineSuggestion) {
    return t(lang, 'cleanEngineNoMeasure');
  }
  const pct = (engineSuggestion.ratio * 100).toFixed(2);
  const base = t(lang, 'cleanEngineMeasured', { sharp: fmt(engineSuggestion.sharp), total: fmt(engineSuggestion.total), pct });
  if (engineSuggestion.band === 'organic') {
    return base + t(lang, 'cleanEngineOrganic');
  }
  if (engineSuggestion.band === 'mixed') {
    return base + t(lang, 'cleanEngineMixed');
  }
  return base + t(lang, 'cleanEngineHard');
}

// The what-box note + engine note live in js/i18n.js (cleanWhatRetopoNote /
// cleanEngine* keys), so the honest wording is applied here, after every
// applyI18n() call.
function refreshEngineNote() {
  const el = $('engine-note');
  if (el) el.textContent = engineNoteText();
  const what = $('what-retopo-note');
  if (what) {
    what.textContent = t(lang, 'cleanWhatRetopoNote');
  }
}

// Target for the retopology export: halve the triangle count
// (target tris = 2 × target quads), clamped to the retopology tool's range.
function retopoTargetQuads() {
  const before = aggregate(records, 'before');
  return Math.max(100, Math.min(50000, Math.round((before.tris || 0) / 4)));
}

// --- rendering ---------------------------------------------------------------
function renderAssetInfo(stats) {
  lastStats = stats;
  const mb = (stats.size / (1024 * 1024)).toFixed(2);
  $('asset-info').innerHTML =
    `<span class="kv">${t(lang, 'cleanAssetName')}<b>${stats.name}</b></span><br>` +
    `<span class="kv">${t(lang, 'cleanAssetSize')}<b>${mb} MB</b></span><br>` +
    `<span class="kv">${t(lang, 'cleanAssetMesh')}<b>${stats.meshes} (${stats.skinnedMeshes} skinned)</b></span><br>` +
    `<span class="kv">${t(lang, 'cleanAssetTris')}<b>${fmt(stats.tris)}</b></span><br>` +
    `<span class="kv">${t(lang, 'cleanAssetVerts')}<b>${fmt(stats.verts)}</b></span><br>` +
    `<span class="kv">${t(lang, 'cleanAssetHeight')}<b>${stats.height.toFixed(2)} m</b></span>`;
}

function issueRows(a, afterHeader) {
  const row = (label, before, after) => {
    const cls = after === 0 ? 'good' : (after < before ? '' : 'bad');
    return `<tr><td>${label}</td><td>${fmt(before)}</td><td class="${cls}">${fmt(after)}</td></tr>`;
  };
  return `<table class="clean-table"><tr><th>${t(lang, 'issueTableHead')}</th><th>${t(lang, 'issueBefore')}</th><th>${afterHeader ?? t(lang, 'issueAfter')}</th></tr>` +
    row(t(lang, 'issueDup'), a.before.duplicateVerts, a.after.duplicateVerts) +
    row(t(lang, 'issueDegen'), a.before.degenerateFaces, a.after.degenerateFaces) +
    row(t(lang, 'issueZeroArea'), a.before.zeroAreaFaces, a.after.zeroAreaFaces) +
    row(t(lang, 'issueBoundary'), a.before.boundaryEdges, a.after.boundaryEdges) +
    row(t(lang, 'issueNonManifold'), a.before.nonManifoldEdges, a.after.nonManifoldEdges) +
    row(t(lang, 'issueIsolated'), a.before.isolatedVerts, a.after.isolatedVerts) +
    row(t(lang, 'issueSmall'), a.before.smallComponents, a.after.smallComponents) +
    (a.before.uvSeams === null ? '' : row(t(lang, 'issueUvSeam'), a.before.uvSeams, a.after.uvSeams)) +
    `<tr><td>${t(lang, 'issueComponents')}</td><td>${fmt(a.before.components)}</td><td>${fmt(a.after.components)}</td></tr>` +
    `<tr><td>${t(lang, 'issueVertsTris')}</td><td>${fmt(a.before.verts)} / ${fmt(a.before.tris)}</td><td>${fmt(a.after.verts)} / ${fmt(a.after.tris)}</td></tr>` +
    `</table>` +
    `<p class="muted">${t(lang, 'cleanBoundaryNote')}</p>`;
}

function renderResults() {
  const before = aggregate(records, 'before');
  const after = cleanedApplied ? aggregate(records, 'after') : null;
  const analyzeOnly = isAnalyzeOnly();
  const safe = currentSafeFixes(before);
  if (!after) {
    const status = analyzeOnly
      ? `<p class="warn">${t(lang, 'cleanAnalyzeOnly')}</p>`
      : safe === 0
        ? `<p class="muted">${t(lang, 'cleanNoCleanup')}</p>`
        : `<p class="muted">${t(lang, 'cleanResultsEmpty')}</p>`;
    $('clean-results').innerHTML = status +
      issueRows({ before, after: before }, t(lang, 'issueAfterNotCleaned')) +
      `<p class="muted">${t(lang, 'cleanSafeFixes', { n: fmt(safe), small: $('opt-small').checked ? t(lang, 'cleanSafeFixesSmall') : '' })}</p>`;
    return;
  }
  const skipped = records.filter((r) => r.skippedReason).map((r) => r.name).join(', ');
  const skippedReason = records.find((r) => r.skippedReason)?.skippedReason;
  const failed = records.filter((r) => r.cleanError);
  $('clean-results').innerHTML = issueRows({ before, after }) +
    `<p class="muted">${t(lang, 'cleanRemovedSummary', { degen: fmt(before.degenerateFaces + before.zeroAreaFaces - after.degenerateFaces - after.zeroAreaFaces), iso: fmt(before.isolatedVerts - after.isolatedVerts) })} ` +
    `${t(lang, 'cleanDupKept')}</p>` +
    (failed.length ? `<p class="warn">${t(lang, 'cleanFailedPrefix')}${failed.map((r) => `${r.name} (${r.cleanError === 'no-position' ? t(lang, 'cleanFailedNoPosition') : t(lang, 'cleanFailedUnknown')})`).join(', ')}</p>` : '') +
    (skipped ? `<p class="warn">${t(lang, 'cleanSkipped', { names: skipped, reason: skippedReason ? t(lang, skippedReason === 'skinned' ? 'cleanSkippedSkinned' : 'cleanSkippedMulti') : '' })}</p>` : '') +
    `<p class="muted">${t(lang, 'cleanMaterialsKept')}</p>`;
}

function renderPlan() {
  const before = aggregate(records, 'before');
  const rows = buildCleanPlan(before);
  const engine = $('sel-engine').selectedOptions[0]?.textContent || '';
  const analyzeOnly = isAnalyzeOnly();
  const safe = currentSafeFixes(before);
  $('clean-plan').innerHTML =
    (analyzeOnly
      ? `<p class="warn">${t(lang, 'cleanPlanAnalyzeOnly')}</p>`
      : `<p class="muted">${t(lang, 'cleanPlanSafe', { n: fmt(safe) })}</p>`) +
    rows.map((r) => {
      const tr = translateCleanPlanRow(r, lang);
      return `<div class="plan-row"><span>${tr.label}${r.count === null ? '' : ` — <b>${fmt(r.count)}</b>`}</span>` +
      `<span class="${r.fixable ? '' : 'fix-no'}">${r.fixable ? t(lang, 'cleanFixable') : t(lang, 'cleanManual')}</span></div>` +
      `<div class="plan-row" style="border:0;padding-top:0"><span class="muted">${tr.action}</span></div>`;
    }).join('') +
    `<p class="muted" style="margin-top:8px">${enginePlanText(engine)}</p>`;
}

// A2-2/A2-3 — the plan's engine line is now built from the measured
// suggestion + what the export button really does, instead of the old
// i18n string that said no retopology file is created here.
function enginePlanText(engine) {
  const sel = t(lang, 'cleanEngineSelected', { engine });
  if (!model || !engineSuggestion) {
    return sel + t(lang, 'cleanEngineNoMeasureYet');
  }
  return sel + engineNoteText() + ' ' + t(lang, 'cleanEngineExportNote', { mode: engineSuggestion.surface === 'hard' ? t(lang, 'cleanEngineExportModeHard') : 'organic', quads: fmt(retopoTargetQuads()) });
}

function setStep(n, state) {
  const el = $(`step-${n}`);
  if (el) el.className = `step ${state}`; // done | active | (none)
}

// --- overlays (ĐÁNH DẤU) ------------------------------------------------------
function clearMarkers() {
  for (const r of records) {
    const m = r.mesh.userData.markers;
    if (!m) continue;
    for (const o of Object.values(m)) if (o) { r.mesh.remove(o); o.geometry?.dispose?.(); }
    r.mesh.userData.markers = null;
  }
  overlayBudget = { open: 0, nonman: 0, prob: 0 };
}

function lineSegments(pairs, positions, color) {
  const arr = new Float32Array(pairs.length * 6);
  pairs.forEach(([a, b], i) => {
    arr[i * 6] = positions[a * 3]; arr[i * 6 + 1] = positions[a * 3 + 1]; arr[i * 6 + 2] = positions[a * 3 + 2];
    arr[i * 6 + 3] = positions[b * 3]; arr[i * 6 + 4] = positions[b * 3 + 1]; arr[i * 6 + 5] = positions[b * 3 + 2];
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }));
}

function rebuildMarkers() {
  clearMarkers();
  for (const r of records) {
    const geo = r.mesh.geometry;
    if (!geo?.attributes?.position) continue;
    const pos = geo.attributes.position.array;
    const idx = geo.index ? geo.index.array : null;
    const { boundaryEdges, nonManifoldEdges, problemFaces } = findProblemEdges(pos, idx);
    const markers = {};
    const take = (list, budgetKey) => {
      const room = MAX_OVERLAY_PRIMITIVES - overlayBudget[budgetKey];
      const slice = list.slice(0, Math.max(0, room));
      overlayBudget[budgetKey] += slice.length;
      return slice;
    };
    const open = take(boundaryEdges, 'open');
    if (open.length) markers.open = lineSegments(open, pos, 0xf08c00);
    const nonman = take(nonManifoldEdges, 'nonman');
    if (nonman.length) markers.nonman = lineSegments(nonman, pos, 0xe03131);
    const prob = take(problemFaces, 'prob');
    if (prob.length) {
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(pos.slice(), 3));
      const pidx = new Uint32Array(prob.length * 3);
      prob.forEach((t, i) => {
        pidx[i * 3] = idx ? idx[t * 3] : t * 3;
        pidx[i * 3 + 1] = idx ? idx[t * 3 + 1] : t * 3 + 1;
        pidx[i * 3 + 2] = idx ? idx[t * 3 + 2] : t * 3 + 2;
      });
      pg.setIndex(new THREE.BufferAttribute(pidx, 1));
      markers.prob = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0xe03131, wireframe: true, transparent: true, opacity: 0.9 }));
    }
    for (const o of Object.values(markers)) { o.raycast = () => {}; r.mesh.add(o); }
    r.mesh.userData.markers = markers;
  }
  applyMarkerVisibility();
}

function applyMarkerVisibility() {
  for (const r of records) {
    const m = r.mesh.userData.markers;
    if (!m) continue;
    if (m.open) m.open.visible = $('mk-open').checked;
    if (m.nonman) m.nonman.visible = $('mk-nonman').checked;
    if (m.prob) m.prob.visible = $('mk-prob').checked;
  }
}

function applyGeomView() {
  const mode = $('sel-geomview').value;
  for (const r of records) {
    const a = view === 'cleaned' && r.after ? r.after : r.before;
    const hasIssues = a && !a.clean;
    r.mesh.visible = mode === 'all' ? true : mode === 'issues' ? hasIssues : !hasIssues;
  }
}

// --- import / clean / export ---------------------------------------------------
async function onImport(file) {
  if (!/\.glb$/i.test(file.name)) { toast(t(lang, 'cleanOnlyGlb')); return; }
  if (file.size > MAX_BYTES) { toast(t(lang, 'cleanTooBig')); return; }
  try {
    const { object, stats, animations: anims } = await loadCharacterFile(file);
    model = object;
    animations = anims || [];
    model.animations = animations; // keep clips on the scene so export preserves them
    fileName = file.name.replace(/\.glb$/i, '');
    records = [];
    model.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const skinned = !!o.isSkinnedMesh;
      const multiGroup = (o.geometry.groups?.length || 0) > 1;
      const before = analyzeMeshGeometry(o.geometry);
      records.push({
        mesh: o, name: o.name || '(mesh)', skinned, multiGroup,
        originalGeo: o.geometry.clone(), cleanedGeo: null, before, after: null,
        // skippedReason is a code ('skinned' | 'multi'), translated at render time.
        skippedReason: skinned ? 'skinned' : multiGroup ? 'multi' : null,
      });
    });
    cleanedApplied = false;
    view = 'original';
    viewer.setObject(model);
    $('empty-state').style.display = 'none';
    $('char-status').textContent = `${file.name} · ${fmt(stats.tris)} tris`;
    $('char-status').className = 'status ok';
    renderAssetInfo(stats);
    renderResults();
    renderPlan();
    rebuildMarkers();
    applyGeomView();
    measureEngineSuggestion();
    refreshEngineNote();
    renderPlan(); // plan's engine line uses the measured suggestion
    retopoResult = null;
    renderRetopoResult();
    $('btn-review').disabled = false;
    $('sel-engine').disabled = false;
    // Retopo export needs at least one eligible (static, single-material)
    // mesh: skinned meshes are analyze-only (skin would be lost) and
    // multi-group meshes are excluded from the merge.
    $('btn-export-retopo').disabled = isAnalyzeOnly() || !records.some((r) => !r.skippedReason);
    $('tb-cleaned').disabled = true;
    $('btn-undo').disabled = true;
    // Round 3 gate: Apply (+ cleaned export) stay disabled in analyze-only
    // mode and whenever safe fixes = 0 — even for a static file with 0
    // errors. Export is only enabled after a successful Apply.
    $('btn-export-cleaned').disabled = true;
    refreshCleanGate();
    $('tb-original').classList.add('on');
    $('tb-cleaned').classList.remove('on');
    setStep(1, 'done'); setStep(2, 'active'); setStep(3, ''); setStep(4, '');
    toast(isAnalyzeOnly()
      ? t(lang, 'cleanImportedSkinned', { name: file.name })
      : t(lang, 'cleanImported', { name: file.name, tris: fmt(stats.tris), n: records.length }));
  } catch (err) {
    toast(t(lang, 'openFailed', { msg: err.message }));
  }
}

function applyClean() {
  if (!model) return;
  // Round 3 gates (defense in depth — the button is already disabled):
  // analyze-only files are never cleaned, and there is nothing to apply
  // when safe fixes = 0.
  if (isAnalyzeOnly()) { toast(t(lang, 'cleanAnalyzeOnlyToast')); return; }
  const safe = currentSafeFixes(aggregate(records, 'before'));
  if (safe === 0) { toast(t(lang, 'cleanNothingToApply')); return; }
  const doNormals = $('opt-normals').checked;
  const doIsolated = $('opt-isolated').checked;
  const doSmall = $('opt-small').checked;
  let degen = 0, isoRemoved = 0, smallFaces = 0, smallComps = 0, skipped = 0, cleanFailed = 0;
  for (const r of records) {
    if (r.skippedReason) { skipped++; r.after = r.before; continue; }
    // NO WELD (Round 3): duplicate positions are INFO (UV/normal seams)
    // and are preserved — the old mergeVertices step is gone. Only
    // degenerate/zero-area faces, isolated verts and (optionally) small
    // components are removed. Non-indexed meshes get a sequential index
    // first (see ensureSequentialIndex) so they are really cleaned.
    const geo = r.originalGeo.clone();
    try {
      degen += removeDegenerate(geo);
      if (doSmall) {
        const s = removeSmallComponents(geo, 4);
        smallFaces += s.faces; smallComps += s.components;
      }
      if (doIsolated) isoRemoved += compactGeometry(geo);
      if (doNormals) geo.computeVertexNormals();
    } catch (err) {
      // Never report a fake "0 removed": the mesh keeps its original
      // geometry and the failure is named in the results panel.
      r.cleanError = err.message === 'no-position' ? 'no-position' : 'clean-failed';
      r.after = r.before;
      cleanFailed++;
      continue;
    }
    r.cleanedGeo = geo;
    r.mesh.geometry = geo;
    r.after = analyzeMeshGeometry(geo);
  }
  cleanedApplied = true;
  view = 'cleaned';
  $('tb-cleaned').disabled = false;
  $('btn-undo').disabled = false;
  $('btn-export-cleaned').disabled = false;
  $('tb-cleaned').classList.add('on');
  $('tb-original').classList.remove('on');
  renderResults();
  renderPlan();
  rebuildMarkers();
  applyGeomView();
  setStep(2, 'done'); setStep(3, 'done'); setStep(4, 'active');
  toast(t(lang, 'cleanAppliedToast', {
    degen: fmt(degen), iso: fmt(isoRemoved),
    small: doSmall ? t(lang, 'cleanAppliedSmall', { faces: fmt(smallFaces), comps: fmt(smallComps) }) : '',
    skipped: skipped ? t(lang, 'cleanAppliedSkipped', { n: skipped }) : '',
  }) + (cleanFailed ? ` ${t(lang, 'cleanAppliedFailed', { n: cleanFailed })}` : ''));
}

function undoClean() {
  if (!cleanedApplied) return;
  for (const r of records) {
    r.mesh.geometry = r.originalGeo;
    r.after = null;
  }
  cleanedApplied = false;
  view = 'original';
  $('tb-original').classList.add('on');
  $('tb-cleaned').classList.remove('on');
  $('tb-cleaned').disabled = true;
  $('btn-undo').disabled = true;
  $('btn-export-cleaned').disabled = true; // nothing cleaned to export anymore
  renderResults();
  renderPlan();
  rebuildMarkers();
  applyGeomView();
  setStep(3, ''); setStep(4, '');
  toast(t(lang, 'cleanUndone'));
}

function setView(v) {
  if (!model) return;
  if (v === 'cleaned' && !cleanedApplied) { toast(t(lang, 'cleanApplyFirst')); return; }
  view = v;
  for (const r of records) r.mesh.geometry = v === 'cleaned' && r.cleanedGeo ? r.cleanedGeo : r.originalGeo;
  $('tb-original').classList.toggle('on', v === 'original');
  $('tb-cleaned').classList.toggle('on', v === 'cleaned');
  rebuildMarkers();
  applyGeomView();
}

async function exportCleaned() {
  if (!model) return;
  if (!cleanedApplied) { toast(t(lang, 'cleanApplyFirstExport')); return; }
  try {
    const out = await new GLTFExporter().parseAsync(model, { binary: true });
    const blob = new Blob([out], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fileName}-cleaned.glb`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStep(4, 'done');
    toast(t(lang, 'cleanExported'));
  } catch (err) {
    toast(t(lang, 'cleanExportFailed', { msg: err.message }));
  }
}

// --- A2-2: real retopology export -------------------------------------------
// The old handler only re-rendered the plan + a toast and created NO file.
// Now: merge the eligible static meshes (cleaned geometry when applied),
// run the REAL in-browser edge-collapse decimation from js/retopology.js
// (read-only reuse — that file is not modified), measure the shape
// deviation, and download a real GLB. This is NOT QuadriFlow / OpenVDB:
// those engines do not run in the browser, and every label says so.
// Skinned meshes are excluded by the analyze-only gate (skin/animations
// are not carried over by design); multi-group meshes are excluded because
// the merge drops material groups. The pipeline runs through
// js/autogen-progress.js runSteps with a real % bar + a Cancel button that
// stops between steps; a synchronous step already running (edge-collapse,
// deviation) finishes first, then the pipeline stops and NO file is
// downloaded — cancel is honest at the download step, same contract as
// the FBX pose-editor export.
function mergeStaticGeometryForRetopo() {
  model.updateMatrixWorld(true);
  const positions = [], indices = [];
  const v = new THREE.Vector3();
  let meshes = 0;
  for (const r of records) {
    if (r.skippedReason) continue;
    const geo = (cleanedApplied && r.cleanedGeo) ? r.cleanedGeo : r.originalGeo;
    if (!geo?.attributes?.position) continue;
    const pos = geo.attributes.position;
    const off = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(r.mesh.matrixWorld);
      positions.push(v.x, v.y, v.z);
    }
    if (geo.index) {
      for (let i = 0; i < geo.index.count; i++) indices.push(off + geo.index.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(off + i);
    }
    meshes++;
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), meshes };
}

function renderRetopoResult() {
  const el = $('retopo-result');
  if (!el) return;
  if (!retopoResult) {
    el.innerHTML = `<p class="muted">${t(lang, 'cleanRetopoNotYet')}</p>`;
    return;
  }
  const { out, dev, ms, targetQuads, surface, exportedVerts, droppedDeadVerts } = retopoResult;
  const mm = (v) => (v * 1000).toFixed(3);
  el.innerHTML =
    `<p>${t(lang, 'cleanRetopoDoneLine1')}</p>` +
    `<p class="muted">${t(lang, 'cleanRetopoStatsLine', { inTris: fmt(out.inputTris), tris: fmt(out.tris), quads: fmt(out.quadsApprox), target: fmt(targetQuads), inVerts: fmt(out.inputVerts), verts: fmt(exportedVerts ?? out.verts), dead: droppedDeadVerts ? t(lang, 'cleanRetopoDeadVerts', { n: fmt(droppedDeadVerts) }) : '', collapses: fmt(out.collapses), reached: out.reachedTarget ? t(lang, 'cleanRetopoReachedYes') : t(lang, 'cleanRetopoReachedNo') })}<br>` +
    `${t(lang, 'cleanRetopoDevLine', { mean: mm(dev.mean), p95: mm(dev.p95), max: mm(dev.max), reverse: mm(dev.reverseMean) })}<br>` +
    `${t(lang, 'cleanRetopoMetaLine', { mode: surface === 'hard' ? t(lang, 'cleanRetopoModeHard') : 'organic', secs: (ms / 1000).toFixed(1), file: `${fileName}-retopo.glb` })}</p>`;
}

async function exportRetopo() {
  if (!model || retopoRunning) return;
  if (isAnalyzeOnly()) { toast(t(lang, 'cleanAnalyzeOnlyToast')); return; }
  const merged = mergeStaticGeometryForRetopo();
  if (!merged.meshes || !merged.indices.length) {
    toast(t(lang, 'cleanRetopoNoMesh'));
    return;
  }
  const targetQuads = retopoTargetQuads();
  const surface = engineSuggestion ? engineSuggestion.surface : 'organic';
  const inputTris = merged.indices.length / 3;
  let retopoOut = null, retopoDev = null;
  retopoRunning = true;
  $('btn-export-retopo').disabled = true;
  const t0 = performance.now();
  // start() FIRST: it resets the bar and creates a FRESH AbortController,
  // so the signal read after it is the current run's (a re-run after a
  // cancel must never inherit the old abort).
  retopoWrap.bar.start(4, t(lang, 'cleanRetopoPreparing'));
  const signal = retopoWrap.signal;
  const steps = [
    {
      label: t(lang, 'cleanRetopoStepMerge'),
      run: async () => merged,
    },
    {
      label: viEn(`Edge-collapse retopology → ${fmt(targetQuads)} quads (${surface})`, `Edge-collapse retopology → ${fmt(targetQuads)} quads (${surface})`),
      run: async () => {
        retopoOut = retopologize(merged.positions, merged.indices, { targetQuads, surface });
        return retopoOut;
      },
    },
    {
      label: t(lang, 'cleanRetopoStepDev'),
      run: async () => {
        retopoDev = measureDeviation(
          merged.positions, merged.indices, retopoOut.positions, retopoOut.indices,
          { maxSamples: 5000 });
        return retopoDev;
      },
    },
    {
      label: t(lang, 'cleanRetopoStepExport'),
      run: async () => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(retopoOut.positions, 3));
        geo.setIndex(new THREE.BufferAttribute(retopoOut.indices, 1));
        // retopologize() keeps every input vertex in the positions array,
        // including vertices no surviving face references — on a
        // non-indexed input that is 50,000 dead verts out of 125,000
        // (test §11b). Drop them before export so the downloaded GLB
        // carries only referenced vertices (compactGeometry remaps the
        // index; it is the same helper the Clean step uses).
        const droppedDeadVerts = compactGeometry(geo);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x9aa0ae, metalness: 0.1, roughness: 0.8 }));
        mesh.name = `${fileName}-retopo`;
        const group = new THREE.Group();
        group.add(mesh);
        const buf = await new GLTFExporter().parseAsync(group, { binary: true });
        // Cancel pressed during the export step: the file is finished but
        // must NOT be downloaded — checked here, before creating the link.
        if (signal.aborted) return null;
        const blob = new Blob([buf], { type: 'model/gltf-binary' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${fileName}-retopo.glb`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        return { bytes: buf.byteLength, verts: geo.attributes.position.count, droppedDeadVerts };
      },
    },
  ];
  const res = await runSteps(steps, { bar: retopoWrap.bar, signal });
  retopoRunning = false;
  $('btn-export-retopo').disabled = false;
  if (res.cancelled) {
    toast(t(lang, 'cleanRetopoCancelledNoFile'));
    return;
  }
  if (res.error) {
    toast(t(lang, 'cleanRetopoError', { msg: res.error.message }));
    return;
  }
  if (res.results[3] === null) {
    // Cancelled inside the export step (after the GLB was built).
    toast(t(lang, 'cleanRetopoCancelledBuilt'));
    return;
  }
  const ms = performance.now() - t0;
  retopoResult = { out: retopoOut, dev: retopoDev, ms, targetQuads, surface,
    exportedVerts: res.results[3].verts, droppedDeadVerts: res.results[3].droppedDeadVerts };
  retopoWrap.bar.complete(t(lang, 'cleanRetopoDone'));
  renderRetopoResult();
  toast(t(lang, 'cleanRetopoExported', { tris: fmt(retopoOut.tris), from: fmt(inputTris), mean: (retopoDev.mean * 1000).toFixed(3), file: `${fileName}-retopo.glb` }));
}

function reviewComponents() {
  if (!records.length) return;
  const lines = records.map((r) => {
    const geo = r.mesh.geometry;
    const pos = geo.attributes.position.array;
    const idx = geo.index ? geo.index.array : null;
    const { sizes, count } = componentOfFace(pos, idx);
    const small = sizes.filter((s) => s < 4).length;
    const top = sizes.slice(0, 5).map(fmt).join(', ');
    return `<div class="plan-row"><span>${t(lang, 'cleanReviewRow', { name: `<b>${r.name}</b>`, count: fmt(count), top: fmt(sizes[0] || 0), small: fmt(small) })}</span></div>` +
      `<div class="plan-row" style="border:0;padding-top:0"><span class="muted">${t(lang, 'cleanReviewTop', { list: top, skipped: r.skippedReason ? ` · ${t(lang, r.skippedReason === 'skinned' ? 'cleanSkippedSkinned' : 'cleanSkippedMulti')}` : '' })}</span></div>`;
  }).join('');
  $('review-result').innerHTML = lines +
    `<p class="muted">${t(lang, 'cleanReviewNote')}</p>`;
  toast(t(lang, 'cleanReviewed'));
}

// --- init ----------------------------------------------------------------------
function init() {
  viewer = new Viewer($('viewport'));
  retopoWrap = wireAutoGenBar($('retopo-progress'));
  const openFile = () => $('file-input').click();
  $('btn-import').onclick = openFile;
  $('btn-import2').onclick = openFile;
  // A2-4: the header "Tải lên" (btn-upload) button is gone — it did exactly
  // what "Nhập GLB" does (openFile). Same duplicate pattern also exists on
  // analyzer / retopology / texture / lod / converter / glb-* pages; those
  // are listed in the P2 report for a later round, NOT changed here.
  $('file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) onImport(f); e.target.value = ''; });
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-help').onclick = () => $('what-box').classList.toggle('open');
  $('btn-lang').onclick = () => {
    lang = setLang(lang === 'vi' ? 'en' : 'vi');
    applyI18n(lang);
    $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
    refreshEngineNote();
    if (lastStats) renderAssetInfo(lastStats);
    if (records.length) { renderResults(); renderPlan(); }
    if (retopoResult) renderRetopoResult();
  };
  $('btn-signin').onclick = () => alert(t(lang, 'signinDemo'));
  $('btn-clean').onclick = applyClean;
  $('btn-undo').onclick = undoClean;
  $('btn-review').onclick = reviewComponents;
  $('btn-export-cleaned').onclick = exportCleaned;
  $('btn-export-retopo').onclick = exportRetopo;
  $('sel-engine').addEventListener('change', renderPlan);
  // "Xóa mảnh nhỏ" changes the safe-fix count, so the Apply gate and the
  // plan must refresh when it is toggled.
  $('opt-small').addEventListener('change', () => { refreshCleanGate(); renderResults(); renderPlan(); });
  $('tb-original').onclick = () => setView('original');
  $('tb-cleaned').onclick = () => setView('cleaned');
  $('tb-fit').onclick = () => viewer.fitModel();
  $('tb-grid').onclick = (e) => { const on = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', on); viewer.setGrid(on); };
  $('tb-axes').onclick = (e) => { const on = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', on); viewer.setAxes(on); };
  $('sel-display').addEventListener('change', (e) => viewer.setDisplayMode(e.target.value));
  $('sel-geomview').addEventListener('change', applyGeomView);
  for (const id of ['mk-open', 'mk-nonman', 'mk-prob']) $(id).addEventListener('change', applyMarkerVisibility);
  applyI18n(lang);
  refreshEngineNote();
  $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
}
document.addEventListener('DOMContentLoaded', init);
