// lod-app.js — LOD Generator tool (browser only), per the observed
// 3dlabtools.com/vi/tools/lod-generator (2026-11-29, no login, no upload).
// Accepts .glb, static or rigged (rigged files: geometry only, skin /
// binding not kept in the export). Flow: 1. Import a GLB · 2. Choose reduction
// levels · 3. Generate LODs · 4. Export. Decimation itself lives in the
// pure module ../js/lod.js (own edge-collapse, no 'three' import there);
// this file only bridges three.js geometry <-> that module, previews the
// levels side by side in the Viewer, and exports the selected level via
// GLTFExporter. Files stay local in the browser; nothing is uploaded.
//
// Honest limits (also shown in the page):
// - Decimation is shortest-edge collapse (no quadric metric): thin details
//   can soften — compare Original vs LOD in the preview before exporting.
// - Per-vertex attributes are carried, never blended; morph targets are
//   NOT carried (a morphed mesh decimates its base shape only).
// - Export writes the currently selected level only, as one GLB.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { Viewer } from '../js/viewer.js';
import { loadCharacterFile } from '../js/import.js';
import { generateLODs, suggestLevels, formatBytes, estimateGLBSize, measureLODDeviation } from '../js/lod.js';
import { chooseLODLevelAsync, decimateToKeep } from '../js/autogen-budget.js';
import { ProgressBar } from '../js/progress-bar.js';
import { wireAutoGenBar } from '../js/autogen-progress.js';
import { isSkinnedStats } from '../js/skinned.js';
import { stripSkinToStatic } from '../js/static-export.js';
import { downloadBlob } from '../js/export.js';
import { t, applyI18n, getLang, setLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024; // "Up to 100 MB"
const LEVEL_NAMES = ['LOD1', 'LOD2', 'LOD3'];

let viewer = null;
let original = null; // { object, stats }
let lodGroups = {}; // name -> { group, levels, totals }
let lodDeviations = {}; // name -> measureLODDeviation() result (largest mesh)
let largestInput = null; // { positions, indices } of the largest indexed mesh (deviation reference)
let currentView = 'original';
let generating = false;
let isSkinnedFile = false; // true when the imported GLB has a skin/skeleton
let lang = getLang();
const fmtN = (n) => Number(n).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US');

function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3500);
}
function setStatus(text, ok) {
  const el = $('char-status');
  el.textContent = text;
  el.classList.toggle('ok', !!ok);
  el.classList.toggle('bad', !ok);
}

// ---------- reduction sliders ----------
function readLevels() {
  return LEVEL_NAMES.map((name, i) => ({
    name,
    keep: Math.min(95, Math.max(5, parseInt($(`lod-keep-${i + 1}`).value, 10) || 50)) / 100,
  }));
}
function sliderLabels() {
  LEVEL_NAMES.forEach((name, i) => {
    $(`lod-keep-${i + 1}-val`).textContent = `${$(`lod-keep-${i + 1}`).value}%`;
  });
}
function applySuggestion(levels) {
  levels.forEach((lv, i) => {
    $(`lod-keep-${i + 1}`).value = Math.round(lv.keep * 100);
  });
  sliderLabels();
  markStale();
}
function markStale() {
  if (Object.keys(lodGroups).length) {
    $('results-stale').hidden = false;
  }
}

// ---------- geometry bridge: three.js <-> pure lod.js ----------
function geometryToInput(geo) {
  const posAttr = geo.attributes.position;
  if (!posAttr || posAttr.isInterleavedBufferAttribute) return null;
  const positions = new Float32Array(posAttr.array);
  const indices = geo.index ? new Uint32Array(geo.index.array) : null;
  const attributes = {};
  for (const [name, attr] of Object.entries(geo.attributes)) {
    if (name === 'position' || attr.isInterleavedBufferAttribute) continue;
    attributes[name] = { array: attr.array, itemSize: attr.itemSize };
  }
  return { positions, indices, attributes };
}
function buildDecimatedGeometry(input, keep) {
  const [lv] = generateLODs(input.positions, input.indices, [{ name: 'tmp', keep }], { attributes: input.attributes });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(lv.positions, 3));
  if (lv.indices.length) geo.setIndex(new THREE.BufferAttribute(lv.indices, 1));
  for (const [name, attr] of Object.entries(lv.attributes)) {
    const Ctor = name === 'skinIndex' ? THREE.Uint16BufferAttribute : THREE.BufferAttribute;
    geo.setAttribute(name, new Ctor(attr.array, attr.itemSize));
  }
  return { geometry: geo, triangles: lv.triangles, vertices: lv.vertices };
}

// Re-render every dynamic string (crumb, asset panel, hint, suggestion,
// results table, export label) after a language switch.
function refreshDynamicTexts() {
  if (!original) return;
  $('crumb').textContent = t(lang, 'lodCrumb', { name: original.stats.name });
  renderAsset(original.stats);
  $('btn-export').textContent = isSkinnedFile ? t(lang, 'exportGlbStatic') : t(lang, 'exportGlb');
  if (isSkinnedFile) {
    $('results-hint').className = 'warn';
    $('results-hint').textContent = t(lang, 'lodRiggedWarning');
  } else if (!Object.keys(lodGroups).length) {
    $('results-hint').className = 'muted';
    $('results-hint').textContent = t(lang, 'lodNoLevels');
  }
  const suggested = suggestLevels({ triangles: original.stats.tris, sizeBytes: original.stats.size });
  $('suggestion-text').textContent = t(lang, 'lodSuggested', {
    tris: fmtN(original.stats.tris),
    levels: suggested.map((l) => `${l.name} ${Math.round(l.keep * 100)}%`).join(' · '),
  });
  if (Object.keys(lodGroups).length) renderResults();
}

// ---------- import ----------
async function onFile(file) {
  if (!file) return;
  isSkinnedFile = false;
  if (!/\.glb$/i.test(file.name)) {
    toast(t(lang, 'lodOnlyGlb'));
    return;
  }
  if (file.size > MAX_BYTES) {
    toast(t(lang, 'fileTooBig100', { size: formatBytes(file.size) }));
    return;
  }
  try {
    setStatus(t(lang, 'lodLoading'), false);
    const res = await loadCharacterFile(file);
    original = res;
    lodGroups = {};
    lodDeviations = {};
    // Deviation reference (A3-1): the largest indexed mesh, measured
    // against its own decimated copy per level in generateAll().
    largestInput = null;
    res.object.traverse((o) => {
      if ((!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
      const input = geometryToInput(o.geometry);
      if (!input || !input.indices) return;
      const tris = input.indices.length / 3;
      if (!largestInput || tris > largestInput.tris) largestInput = { ...input, tris };
    });
    currentView = 'original';
    // Rigged files are ACCEPTED (user decision 2026-11-29): LODs are
    // generated from the mesh geometry exactly like a static file, but
    // skin weights + skeleton binding are NOT kept in the export —
    // the export button says so, and exportCurrent strips skin/bones
    // via stripSkinToStatic. Warn clearly; keep every button enabled.
    isSkinnedFile = isSkinnedStats(res.stats);
    renderAsset(res.stats);
    $('btn-export').textContent = isSkinnedFile ? t(lang, 'exportGlbStatic') : t(lang, 'exportGlb');
    viewer.setObject(res.object);
    $('empty-state').style.display = 'none';
    setStatus(t(lang, 'lodLoaded', { name: res.stats.name }), true);
    // Enable the flow: sliders + generate.
    LEVEL_NAMES.forEach((_, i) => { $(`lod-keep-${i + 1}`).disabled = false; });
    $('btn-generate').disabled = false;
    $('btn-suggest').disabled = false;
    $('btn-lod-budget').disabled = false;
    $('results-empty').hidden = true;
    $('results-table').hidden = true;
    $('results-stale').hidden = true;
    $('results-hint').hidden = false;
    // Suggested levels for this model size.
    const suggested = suggestLevels({ triangles: res.stats.tris, sizeBytes: res.stats.size });
    $('suggestion').hidden = false;
    applySuggestion(suggested);
    refreshDynamicTexts();
    updateViewButtons();
    toast(t(lang, 'lodImported', { name: res.stats.name, tris: fmtN(res.stats.tris) }));
  } catch (e) {
    console.error(e);
    setStatus(t(lang, 'lodLoadError'), false);
    toast(t(lang, 'lodReadFailed', { msg: e.message }));
  }
}

function renderAsset(stats) {
  $('asset-empty').hidden = true;
  $('asset-info').hidden = false;
  $('asset-info').innerHTML =
    `<b>${stats.name}</b><br>` +
    `${t(lang, 'lodAssetSize', { size: formatBytes(stats.size) })}<br>` +
    `${t(lang, 'lodAssetTris', { tris: fmtN(stats.tris), verts: fmtN(stats.verts) })}<br>` +
    `${t(lang, 'lodAssetMeshes', { meshes: stats.meshes, skinned: stats.skinnedMeshes ? ` (skinned ${stats.skinnedMeshes})` : '', h: stats.height.toFixed(2) })}` +
    (stats.jointCount ? `<br>${t(lang, 'lodAssetBones', { n: stats.jointCount })}` : '') +
    (isSkinnedFile ? `<br><span class="warn">${t(lang, 'lodRiggedWarning')}</span>` : '');
}

// ---------- generate ----------
async function generateAll() {
  if (!original || generating) return;
  generating = true;
  $('btn-generate').disabled = true;
  $('btn-generate-all').disabled = true;
  $('btn-export').disabled = true;
  $('btn-export-all').disabled = true;
  setStatus(t(lang, 'lodGenerating'), false);
  // Let the UI paint before the (synchronous, seconds-long) decimation.
  await new Promise((r) => setTimeout(r, 30));
  try {
    const levels = readLevels();
    // Progress: one bar for the whole run, % per LOD level (the big steps),
    // cancellable between levels. A cancel discards the partial clones and
    // leaves the previous LOD results untouched (renderResults needs ALL
    // levels, so a partial table would be broken).
    if (!generateBar) generateBar = wireAutoGenBar($('lod-generate-slot'), { texts: pbTexts() });
    // wireAutoGenBar returns {bar, controller, signal} — the bar methods
    // live on .bar, the abort signal on .signal. (Calling .start() on the
    // wrapper itself throws; fixed 2026-11-30 after browser verification
    // showed the bar constructed but never started.)
    generateBar.bar.start(levels.length, t(lang, 'lodGenerate'));
    const groups = {};
    const totals = {};
    const deviations = {};
    let cancelled = false;
    for (let li = 0; li < levels.length; li++) {
      const lv = levels[li];
      if (generateBar.signal && generateBar.signal.aborted) { cancelled = true; break; }
      generateBar.bar.setProgress(li, levels.length, `${lv.name} — ${Math.round(lv.keep * 100)}%`);
      await new Promise((r) => setTimeout(r, 0)); // let the bar paint
      const clone = cloneSkinned(original.object);
      let tris = 0, verts = 0, meshes = 0, skipped = 0;
      let largestDecimated = null; // decimated geometry of the largest mesh (deviation sample)
      clone.traverse((o) => {
        if (!o.isMesh && !o.isSkinnedMesh) return;
        const input = geometryToInput(o.geometry);
        if (!input) { skipped++; return; }
        const out = buildDecimatedGeometry(input, lv.keep);
        if (input.indices && (!largestDecimated || input.indices.length / 3 > largestDecimated.tris)) {
          largestDecimated = { positions: out.geometry.attributes.position.array, indices: out.geometry.index.array, tris: out.triangles };
        }
        o.geometry.dispose();
        o.geometry = out.geometry;
        tris += out.triangles; verts += out.vertices; meshes++;
      });
      // A3-1: deviation of this level vs the original, on the largest mesh
      // (same sampled point-to-triangle measure as Retopology). Slow on
      // 50k-tri meshes (~1-2 s/level in-browser) — it runs after the
      // decimation, inside the same cancellable progress run.
      if (largestInput && largestDecimated) {
        try {
          deviations[lv.name] = measureLODDeviation(
            largestInput.positions, largestInput.indices,
            largestDecimated.positions, largestDecimated.indices,
            original.stats.height);
        } catch (e) { console.warn('LOD deviation measure failed for', lv.name, e); }
      }
      groups[lv.name] = clone;
      totals[lv.name] = { keep: lv.keep, tris, verts, meshes, skipped,
        // Size estimate from the pure module (positions+normals+uvs+indices).
        // Rigged files export as STATIC GLB (skin stripped), so their
        // estimate carries no skin bytes.
        estBytes: estimateGLBSize({ triangles: tris, vertices: verts, hasNormals: true, hasUVs: true, hasSkin: !isSkinnedFile && original.stats.skinnedMeshes > 0 }) };
      generateBar.bar.setProgress(li + 1, levels.length, `${lv.name} — ${fmtN(tris)} tris`);
    }
    // A cancel that lands during the LAST level's decimation is only seen
    // after the loop: re-check the signal here so a late cancel still
    // counts as cancelled (results discarded) instead of "completed".
    if (!cancelled && generateBar.signal && generateBar.signal.aborted) cancelled = true;
    if (cancelled) {
      // Previous LOD results (if any) stay on screen untouched; restore
      // their buttons so the user can still export them.
      if (Object.keys(lodGroups).length) {
        $('btn-generate-all').disabled = false;
        $('btn-export').disabled = false;
        $('btn-export-all').disabled = false;
      }
      setStatus(t(lang, 'agsCancelled'), false);
      toast(t(lang, 'agsCancelled'));
      return;
    }
    lodGroups = {};
    for (const lv of levels) lodGroups[lv.name] = { group: groups[lv.name], totals: totals[lv.name] };
    lodDeviations = deviations;
    renderResults();
    $('results-stale').hidden = true;
    $('btn-generate-all').disabled = false;
    $('btn-export').disabled = false;
    $('btn-export-all').disabled = false;
    updateViewButtons();
    setStatus(t(lang, 'lodGenerated', { n: levels.length }), true);
    toast(t(lang, 'lodCreatedToast'));
    generateBar.bar.complete();
  } catch (e) {
    console.error(e);
    if (generateBar) generateBar.bar.fail(String(e && e.message || e));
    toast(t(lang, 'lodGenerateFailedMsg', { msg: e.message }));
    setStatus(t(lang, 'lodGenerateFailed'), false);
  } finally {
    generating = false;
    $('btn-generate').disabled = false;
  }
}

function renderResults() {
  $('results-hint').hidden = true;
  $('results-empty').hidden = true;
  const table = $('results-table');
  table.hidden = false;
  const orig = original.stats;
  const rows = [
    `<tr><td><b>${t(lang, 'lodTableOriginal')}</b></td><td>100%</td><td>${fmtN(orig.tris)}</td>` +
    `<td>${fmtN(orig.verts)}</td><td>—</td><td>${formatBytes(orig.size)}</td></tr>`,
  ];
  for (const name of LEVEL_NAMES) {
    const tt = lodGroups[name].totals;
    const keptPct = orig.tris ? (100 * tt.tris / orig.tris) : 0;
    const dev = lodDeviations[name];
    const devCell = dev
      ? `<td>${(dev.symmetricMean * 1000).toFixed(3)} mm (${dev.meanPct.toFixed(3)}%)</td><td>${(Math.max(dev.p95, dev.reverseP95) * 1000).toFixed(3)} mm (${dev.p95Pct.toFixed(3)}%)</td><td>${dev.validation === 'pass' ? '✓' : '✗'}</td>`
      : `<td colspan="3" class="muted">—</td>`;
    rows.push(`<tr><td><b>${name}</b></td><td>${Math.round(tt.keep * 100)}%</td>` +
      `<td>${fmtN(tt.tris)}</td><td>${fmtN(tt.verts)}</td>` +
      `<td>−${(100 - keptPct).toFixed(1)}%</td><td>~${formatBytes(tt.estBytes)}</td>${devCell}</tr>`);
  }
  // 9-column table is wider than the right panel at 1280px (and at 390px):
  // wrap it in a horizontal scroller so the Lệch p95 / KĐ columns are
  // reachable instead of clipped off the panel edge (probe 2026-12-01).
  table.innerHTML =
    `<div style="overflow-x:auto"><table style="min-width:560px;font-size:13px;border-collapse:collapse">` +
    `<tr><th style="text-align:left">${t(lang, 'lodTableLevel')}</th><th style="text-align:left">${t(lang, 'lodTableKeep')}</th><th style="text-align:left">Tris</th>` +
    `<th style="text-align:left">${t(lang, 'lodTableVerts')}</th><th style="text-align:left">${t(lang, 'lodTableReduction')}</th><th style="text-align:left">${t(lang, 'lodTableEstimate')}</th>` +
    `<th style="text-align:left">${t(lang, 'lodTableDevMean')}</th><th style="text-align:left">${t(lang, 'lodTableDevP95')}</th><th style="text-align:left">${t(lang, 'lodTableValidation')}</th></tr>` +
    rows.join('') + `</table></div>` +
    `<p class="muted">${t(lang, 'lodTableNote')}</p>` +
    `<p class="muted">${t(lang, 'lodTableDevNote', { height: original.stats.height.toFixed(2) })}</p>` +
    (isSkinnedFile ? `<p class="warn">${t(lang, 'lodRiggedWarning')}</p>` : '');
}

// ---------- preview toggle / export ----------
function updateViewButtons() {
  document.querySelectorAll('[data-view]').forEach((b) => {
    const v = b.dataset.view;
    b.classList.toggle('on', v === currentView);
    b.disabled = v !== 'original' && !lodGroups[v];
  });
}
function showView(view) {
  if (view !== 'original' && !lodGroups[view]) return;
  currentView = view;
  viewer.setObject(view === 'original' ? original.object : lodGroups[view].group);
  updateViewButtons();
}

// ---------- export all levels (A3-1) ----------
// One GLB file per generated LOD level (LOD1/LOD2/LOD3), downloaded
// sequentially with a short pause between files so the browser does not
// block the later downloads as pop-ups. The preview groups are never
// mutated (rigged files are stripped from a copy, as in exportCurrent).
// Progress + Cancel reuse the Generate bar (generateBar, same slot): one
// step per level, cancellable BETWEEN levels — a cancel stops the levels
// not yet exported (already-downloaded files stay downloaded; the toast
// says exactly which levels were exported).
async function exportAllLevels() {
  if (!original || !Object.keys(lodGroups).length) return;
  const base = original.stats.name.replace(/\.glb$/i, '');
  const suffix = isSkinnedFile ? '-static' : '';
  const levels = LEVEL_NAMES.filter((lv) => lodGroups[lv]);
  if (!generateBar) generateBar = wireAutoGenBar($('lod-generate-slot'), { texts: pbTexts() });
  $('btn-export').disabled = true;
  $('btn-export-all').disabled = true;
  generateBar.bar.start(levels.length, t(lang, 'lodExportAllStart'));
  const exported = [];
  try {
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      if (generateBar.signal && generateBar.signal.aborted) break;
      generateBar.bar.setProgress(i, levels.length, `${level}…`);
      const exportGroup = isSkinnedFile ? stripSkinToStatic(lodGroups[level].group) : lodGroups[level].group;
      const filename = `${base}-${level}${suffix}.glb`;
      const exporter = new GLTFExporter();
      const result = await exporter.parseAsync(exportGroup, { binary: true });
      const blob = new Blob([result], { type: 'model/gltf-binary' });
      downloadBlob(blob, filename);
      exported.push({ level, filename, size: blob.size });
      generateBar.bar.setProgress(i + 1, levels.length, `${level} — ${formatBytes(blob.size)}`);
      await new Promise((r) => setTimeout(r, 400)); // let the download start
      if (generateBar.signal && generateBar.signal.aborted) break;
    }
    if (exported.length === levels.length) {
      generateBar.bar.complete();
      toast(t(lang, 'lodExportAllDone', { levels: exported.map((e) => e.level).join('/') }));
    } else if (exported.length) {
      generateBar.bar.cancel();
      toast(t(lang, 'lodExportAllCancelledPartial', { exported: exported.map((e) => e.level).join(', '), remaining: levels.filter((lv) => !exported.some((e) => e.level === lv)).join(', ') }));
    } else {
      generateBar.bar.cancel();
      toast(t(lang, 'lodExportAllCancelledNone'));
    }
  } catch (e) {
    console.error(e);
    generateBar.bar.fail(String(e && e.message || e));
    toast(t(lang, 'lodExportFailed', { msg: e.message }));
  } finally {
    $('btn-export').disabled = false;
    $('btn-export-all').disabled = false;
  }
}

async function exportCurrent() {
  if (!original) return;
  const level = currentView;
  const group = level === 'original' ? original.object : lodGroups[level].group;
  // Rigged files export as STATIC GLB: skin + skeleton are stripped
  // from a copy (the preview groups are never mutated).
  const exportGroup = isSkinnedFile ? stripSkinToStatic(group) : group;
  const base = original.stats.name.replace(/\.glb$/i, '');
  const suffix = isSkinnedFile ? '-static' : '';
  const filename = level === 'original' ? `${base}-original${suffix}.glb` : `${base}-${level}${suffix}.glb`;
  try {
    $('btn-export').disabled = true;
    toast(t(lang, 'lodExporting'));
    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(exportGroup, { binary: true });
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    downloadBlob(blob, filename);
    toast(t(lang, 'lodExported', { file: filename, size: formatBytes(blob.size) }));
  } catch (e) {
    console.error(e);
    toast(t(lang, 'lodExportFailed', { msg: e.message }));
  } finally {
    $('btn-export').disabled = false;
  }
}

// ---------- Auto Gen — LOD theo ngân sách (item 6) ----------
// Tries the reduction levels on the LARGEST indexed mesh, measures the
// silhouette against the original at each level, and picks the smallest
// level that still fits the tri budget AND keeps >= 95% silhouette. The
// chosen keep is applied to the LOD1 slider and all levels regenerate.
// Localized display strings for the budget progress bar (js/i18n.js pb* keys).
function pbTexts() {
  return {
    cancelBtn: t(lang, 'pbCancelBtn'),
    running: (d) => t(lang, 'pbRunning', { dur: d }),
    done: (d) => t(lang, 'pbDone', { dur: d }),
    stopped: (d) => t(lang, 'pbStopped', { dur: d }),
    cancelledLabel: t(lang, 'pbCancelledLabel'),
    cancelledAfter: (d) => t(lang, 'pbCancelledAfter', { dur: d }),
    almostDone: t(lang, 'pbAlmostDone'),
    remaining: (d) => t(lang, 'pbRemaining', { dur: d }),
  };
}
let lodBudgetBar = null;
let lodBudgetController = null;
let generateBar = null; // shared Auto Gen bar for "Tạo các mức LOD"
async function onLodBudget() {
  if (!original) return;
  const budgetTris = parseInt($('lod-budget-tris').value, 10) || 25000;
  let ref = null;
  original.object.traverse((o) => {
    if ((!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
    const input = geometryToInput(o.geometry);
    if (!input || !input.indices) return; // silhouette needs indexed geometry
    const tris = input.indices.length / 3;
    if (!ref || tris > ref.tris) ref = { input, tris };
  });
  if (!ref) { toast(t(lang, 'lodLoadError')); return; }
  const slot = $('lod-budget-slot');
  if (!lodBudgetBar) lodBudgetBar = new ProgressBar(slot, { cancellable: true, label: '', texts: pbTexts() });
  lodBudgetController = new AbortController();
  lodBudgetBar.onCancel = () => lodBudgetController.abort();
  $('btn-lod-budget').disabled = true;
  lodBudgetBar.start(8, t(lang, 'agsLodBudgetBtn'));
  try {
    const res = await chooseLODLevelAsync({
      triangles: ref.tris, budgetTris,
      decimateTo: (keep) => decimateToKeep(ref.input.positions, ref.input.indices, keep),
      refPositions: ref.input.positions, refIndices: ref.input.indices,
      onProgress: (done, total, label, info) => {
        let l = label;
        if (info) {
          l = info.triangles != null
            ? t(lang, 'agsLodTriedLevel', { done, total, tris: fmtN(info.triangles), sil: (info.silhouette * 100).toFixed(1) })
            : t(lang, 'agsLodTrying', { done: done + 1, total, keep: Math.round(info.keep * 100) });
        }
        lodBudgetBar.setProgress(done, total, l);
      },
      signal: lodBudgetController.signal,
    });
    lodBudgetBar.complete();
    const lines = res.tried.map((x) => t(lang, 'agsLodTried', { keep: Math.round(x.keep * 100), tris: fmtN(x.triangles), sil: (x.silhouette * 100).toFixed(1), mark: x.fits ? '✓' : '✗' }));
    if (res.chosen) {
      const slider = $('lod-keep-1');
      slider.value = Math.round(res.chosen.keep * 100);
      sliderLabels();
      $('lod-budget-report').innerHTML = `<b>${t(lang, 'agsLodBudgetDone', { budget: fmtN(budgetTris), keep: Math.round(res.chosen.keep * 100), tris: fmtN(res.chosen.triangles), sil: (res.chosen.silhouette * 100).toFixed(1) })}</b><br>` + lines.join('<br>');
      toast(t(lang, 'agsLodBudgetDone', { budget: fmtN(budgetTris), keep: Math.round(res.chosen.keep * 100), tris: fmtN(res.chosen.triangles), sil: (res.chosen.silhouette * 100).toFixed(1) }));
      await generateAll();
    } else {
      const smallest = res.tried[res.tried.length - 1];
      $('lod-budget-report').innerHTML = `<b>${t(lang, 'agsBudgetNoReach', { budget: fmtN(budgetTris), detail: `${fmtN(smallest.triangles)} tris` })}</b><br>` + lines.join('<br>');
      toast(t(lang, 'agsBudgetNoReach', { budget: fmtN(budgetTris), detail: `${fmtN(smallest.triangles)} tris` }));
    }
  } catch (e) {
    if (e && e.message === 'cancelled') { lodBudgetBar.cancel(); toast(t(lang, 'agsCancelled')); }
    else { lodBudgetBar.fail(String(e && e.message || e)); toast(t(lang, 'lodLoadError')); }
  } finally {
    $('btn-lod-budget').disabled = false;
  }
}

// ---------- wire up ----------
function init() {
  viewer = new Viewer($('viewport'));
  viewer.setGrid(true);
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-help').onclick = () => $('what-box').classList.toggle('open');
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => {
    onFile(e.target.files[0]);
    e.target.value = '';
  });
  $('btn-lang').onclick = () => {
    lang = setLang(lang === 'vi' ? 'en' : 'vi');
    applyI18n(lang);
    $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
    refreshDynamicTexts();
  };
  $('btn-signin').onclick = () => alert(t(lang, 'signinDemo'));
  $('btn-upload').onclick = () => $('file-input').click();
  $('btn-generate').onclick = generateAll;
  $('btn-generate-all').onclick = generateAll;
  $('btn-lod-budget').onclick = onLodBudget;
  $('btn-export').onclick = exportCurrent;
  $('btn-export-all').onclick = exportAllLevels;
  $('btn-suggest').onclick = () => {
    if (!original) return;
    applySuggestion(suggestLevels({ triangles: original.stats.tris, sizeBytes: original.stats.size }));
    toast(t(lang, 'lodSuggestApplied'));
  };
  LEVEL_NAMES.forEach((_, i) => {
    $(`lod-keep-${i + 1}`).addEventListener('input', () => { sliderLabels(); markStale(); });
  });
  sliderLabels();
  document.querySelectorAll('[data-view]').forEach((b) => {
    b.onclick = () => showView(b.dataset.view);
  });
  $('sel-display').addEventListener('change', (e) => viewer.setDisplayMode(e.target.value));
  $('tb-fit').onclick = () => viewer.fitModel();
  $('tb-grid').onclick = (e) => {
    const on = !viewer.grid.visible;
    viewer.setGrid(on);
    e.target.classList.toggle('on', on);
  };
  updateViewButtons();
  applyI18n(lang);
  $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
}

init();
