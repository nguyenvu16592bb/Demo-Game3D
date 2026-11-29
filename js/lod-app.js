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
import { generateLODs, suggestLevels, formatBytes, estimateGLBSize } from '../js/lod.js';
import { isSkinnedStats, LOD_RIGGED_WARNING } from '../js/skinned.js';
import { stripSkinToStatic } from '../js/static-export.js';
import { downloadBlob } from '../js/export.js';

const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024; // "Up to 100 MB"
const LEVEL_NAMES = ['LOD1', 'LOD2', 'LOD3'];

let viewer = null;
let original = null; // { object, stats }
let lodGroups = {}; // name -> { group, levels, totals }
let currentView = 'original';
let generating = false;
let isSkinnedFile = false; // true when the imported GLB has a skin/skeleton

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

// ---------- import ----------
async function onFile(file) {
  if (!file) return;
  isSkinnedFile = false;
  if (!/\.glb$/i.test(file.name)) {
    toast('Chỉ nhận file .glb.');
    return;
  }
  if (file.size > MAX_BYTES) {
    toast(`File quá lớn (${formatBytes(file.size)}) — tối đa 100 MB.`);
    return;
  }
  try {
    setStatus('Đang tải…', false);
    const res = await loadCharacterFile(file);
    original = res;
    lodGroups = {};
    currentView = 'original';
    // Rigged files are ACCEPTED (user decision 2026-11-29): LODs are
    // generated from the mesh geometry exactly like a static file, but
    // skin weights + skeleton binding are NOT kept in the export —
    // the export button says so, and exportCurrent strips skin/bones
    // via stripSkinToStatic. Warn clearly; keep every button enabled.
    isSkinnedFile = isSkinnedStats(res.stats);
    $('crumb').textContent = `LOD Generator / ${res.stats.name}`;
    renderAsset(res.stats);
    $('btn-export').textContent = isSkinnedFile ? 'Xuất GLB tĩnh' : 'Xuất GLB';
    viewer.setObject(res.object);
    $('empty-state').style.display = 'none';
    setStatus(`Đã tải: ${res.stats.name}`, true);
    // Enable the flow: sliders + generate.
    LEVEL_NAMES.forEach((_, i) => { $(`lod-keep-${i + 1}`).disabled = false; });
    $('btn-generate').disabled = false;
    $('btn-suggest').disabled = false;
    $('results-empty').hidden = true;
    $('results-table').hidden = true;
    $('results-stale').hidden = true;
    $('results-hint').hidden = false;
    if (isSkinnedFile) {
      $('results-hint').className = 'warn';
      $('results-hint').textContent = LOD_RIGGED_WARNING;
    } else {
      $('results-hint').className = 'muted';
      $('results-hint').textContent = 'Chưa tạo mức LOD nào — chỉnh mức giảm rồi bấm “Tạo các mức LOD”.';
    }
    // Suggested levels for this model size.
    const suggested = suggestLevels({ triangles: res.stats.tris, sizeBytes: res.stats.size });
    $('suggestion').hidden = false;
    $('suggestion-text').textContent =
      `Đề xuất theo kích thước mô hình (${res.stats.tris.toLocaleString('vi-VN')} tris): ` +
      suggested.map((l) => `${l.name} ${Math.round(l.keep * 100)}%`).join(' · ') + '.';
    applySuggestion(suggested);
    updateViewButtons();
    toast(`Đã nhập ${res.stats.name} — ${res.stats.tris.toLocaleString('vi-VN')} tris.`);
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast(`Không đọc được file: ${e.message}`);
  }
}

function renderAsset(stats) {
  $('asset-empty').hidden = true;
  $('asset-info').hidden = false;
  $('asset-info').innerHTML =
    `<b>${stats.name}</b><br>` +
    `Kích thước: ${formatBytes(stats.size)}<br>` +
    `Tam giác: ${stats.tris.toLocaleString('vi-VN')} · Đỉnh: ${stats.verts.toLocaleString('vi-VN')}<br>` +
    `Lưới: ${stats.meshes}${stats.skinnedMeshes ? ` (skinned ${stats.skinnedMeshes})` : ''} · ` +
    `Cao: ${stats.height.toFixed(2)} m` +
    (stats.jointCount ? `<br>Xương: ${stats.jointCount}` : '') +
    (isSkinnedFile ? `<br><span class="warn">${LOD_RIGGED_WARNING}</span>` : '');
}

// ---------- generate ----------
async function generateAll() {
  if (!original || generating) return;
  generating = true;
  $('btn-generate').disabled = true;
  $('btn-generate-all').disabled = true;
  $('btn-export').disabled = true;
  setStatus('Đang tạo LOD…', false);
  // Let the UI paint before the (synchronous, seconds-long) decimation.
  await new Promise((r) => setTimeout(r, 30));
  try {
    const levels = readLevels();
    const groups = {};
    const totals = {};
    for (const lv of levels) {
      const clone = cloneSkinned(original.object);
      let tris = 0, verts = 0, meshes = 0, skipped = 0;
      clone.traverse((o) => {
        if (!o.isMesh && !o.isSkinnedMesh) return;
        const input = geometryToInput(o.geometry);
        if (!input) { skipped++; return; }
        const out = buildDecimatedGeometry(input, lv.keep);
        o.geometry.dispose();
        o.geometry = out.geometry;
        tris += out.triangles; verts += out.vertices; meshes++;
      });
      groups[lv.name] = clone;
      totals[lv.name] = { keep: lv.keep, tris, verts, meshes, skipped,
        // Size estimate from the pure module (positions+normals+uvs+indices).
        // Rigged files export as STATIC GLB (skin stripped), so their
        // estimate carries no skin bytes.
        estBytes: estimateGLBSize({ triangles: tris, vertices: verts, hasNormals: true, hasUVs: true, hasSkin: !isSkinnedFile && original.stats.skinnedMeshes > 0 }) };
    }
    lodGroups = {};
    for (const lv of levels) lodGroups[lv.name] = { group: groups[lv.name], totals: totals[lv.name] };
    renderResults();
    $('results-stale').hidden = true;
    $('btn-generate-all').disabled = false;
    $('btn-export').disabled = false;
    updateViewButtons();
    setStatus(`Đã tạo ${levels.length} mức LOD`, true);
    toast('Đã tạo LOD1 / LOD2 / LOD3 — bấm các nút Bản gốc / LOD để so sánh.');
  } catch (e) {
    console.error(e);
    toast(`Tạo LOD thất bại: ${e.message}`);
    setStatus('Tạo LOD thất bại', false);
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
    `<tr><td><b>Bản gốc</b></td><td>100%</td><td>${orig.tris.toLocaleString('vi-VN')}</td>` +
    `<td>${orig.verts.toLocaleString('vi-VN')}</td><td>—</td><td>${formatBytes(orig.size)}</td></tr>`,
  ];
  for (const name of LEVEL_NAMES) {
    const t = lodGroups[name].totals;
    const keptPct = orig.tris ? (100 * t.tris / orig.tris) : 0;
    rows.push(`<tr><td><b>${name}</b></td><td>${Math.round(t.keep * 100)}%</td>` +
      `<td>${t.tris.toLocaleString('vi-VN')}</td><td>${t.verts.toLocaleString('vi-VN')}</td>` +
      `<td>−${(100 - keptPct).toFixed(1)}%</td><td>~${formatBytes(t.estBytes)}</td></tr>`);
  }
  table.innerHTML =
    `<table style="width:100%;font-size:13px;border-collapse:collapse">` +
    `<tr><th style="text-align:left">Mức</th><th style="text-align:left">Giữ</th><th style="text-align:left">Tris</th>` +
    `<th style="text-align:left">Đỉnh</th><th style="text-align:left">Giảm</th><th style="text-align:left">Ước tính</th></tr>` +
    rows.join('') + `</table>` +
    `<p class="muted">Kích thước là ước tính (vị trí + pháp tuyến + UV + chỉ số); file xuất thực tế đo sau khi xuất. ` +
    `LOD được tính theo phần trăm so với lưới gốc.</p>` +
    (isSkinnedFile ? `<p class="warn">${LOD_RIGGED_WARNING}</p>` : '');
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
    toast('Đang xuất GLB…');
    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(exportGroup, { binary: true });
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    downloadBlob(blob, filename);
    toast(`Đã xuất ${filename} (${formatBytes(blob.size)}).`);
  } catch (e) {
    console.error(e);
    toast(`Xuất thất bại: ${e.message}`);
  } finally {
    $('btn-export').disabled = false;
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
  $('btn-lang').onclick = () => toast('Giao diện chính là tiếng Việt; bản EN đang làm dở.');
  $('btn-signin').onclick = () => alert('Bản clone demo — không cần đăng nhập.');
  $('btn-upload').onclick = () => $('file-input').click();
  $('btn-generate').onclick = generateAll;
  $('btn-generate-all').onclick = generateAll;
  $('btn-export').onclick = exportCurrent;
  $('btn-suggest').onclick = () => {
    if (!original) return;
    applySuggestion(suggestLevels({ triangles: original.stats.tris, sizeBytes: original.stats.size }));
    toast('Đã đặt mức giảm theo đề xuất.');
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
}

init();
