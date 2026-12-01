// retopology-app.js — Auto Retopology Alpha tool (browser only).
// Layout observed live on 3dlabtools.com/vi/tools/auto-retopology
// (2026-11-29, no login, no real upload): 2 main columns — large viewport
// left/center, right column RETOPOLOGY + NGUỒN; footer preview group
// Original / Result / Wireframe; 4-step flow Import -> target -> Optimize
// -> Preview. The remesh itself is js/retopology.js: an edge-collapse
// decimation APPROXIMATION (Alpha), NOT QuadriFlow — the output is a
// decimated triangle mesh with tris ~= 2x target quads, and the UI says so.
// Static geometry only: skin weights / bones / animations are NOT carried
// over; the file never leaves the browser.
import * as THREE from 'three';
import { Viewer } from '../js/viewer.js';
import { loadCharacterFile } from '../js/import.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { retopologize, measureDeviation } from '../js/retopology.js';
import { detectRiggedModel } from '../js/skinned.js';
import { t, applyI18n, getLang, setLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
let viewer = null, model = null, stats = null;
let merged = null; // { positions: Float32Array, indices: Uint32Array }
let resultMesh = null, resultData = null, resultDev = null, resultMs = 0;
let currentView = 'original'; // 'original' | 'result'
let wireframe = false;
let lang = getLang();
let lastRigged = false;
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
function setSteps(done) {
  // done: number of completed steps (0..4); next step is active.
  const ids = ['step-import', 'step-target', 'step-optimize', 'step-preview'];
  ids.forEach((id, i) => {
    const el = $(id);
    el.classList.toggle('done', i < done);
    el.classList.toggle('active', i === done);
  });
}
function fitTo(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.1);
  viewer.camera.position.set(center.x + maxDim * 1.2, center.y + maxDim * 0.6, center.z + maxDim * 1.6);
  viewer.controls.target.copy(center);
  viewer.controls.update();
}

// Merge every mesh of the loaded object into ONE world-space
// positions/indices pair (static geometry only — bind pose for skinned
// meshes; skin weights / bones / animations are dropped by design).
function mergeStaticGeometry(obj) {
  obj.updateMatrixWorld(true);
  const positions = [], indices = [];
  let meshes = 0;
  const v = new THREE.Vector3();
  obj.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const g = o.geometry;
    if (!g || !g.attributes.position) return;
    meshes++;
    const pos = g.attributes.position;
    const off = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      positions.push(v.x, v.y, v.z);
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) indices.push(off + g.index.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(off + i);
    }
  });
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), meshes };
}

function applyView() {
  if (!model) return;
  const showingResult = currentView === 'result' && resultMesh;
  model.visible = !showingResult;
  if (resultMesh) resultMesh.visible = !!showingResult;
  if (showingResult) {
    resultMesh.material.wireframe = wireframe;
  } else {
    viewer.setDisplayMode(wireframe ? 'wireframe' : 'material');
  }
  $('preview-original').classList.toggle('on', !showingResult);
  $('preview-result').classList.toggle('on', !!showingResult);
  $('preview-wireframe').classList.toggle('on', wireframe);
}

// Count materials + distinct textures by traversing the loaded object —
// the same rule as js/analyzer-app.js collectMaterialsTextures (READ-ONLY
// reference): one entry per material uuid, one per texture uuid across the
// 8 texture slots. Textures are counted by uuid, not by image: two slots
// sharing one texture count once.
function countMaterialsTextures(obj) {
  const mats = new Set(), texs = new Set();
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap'];
  obj.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) {
      if (!m) continue;
      mats.add(m.uuid);
      for (const key of slots) {
        const tx = m[key];
        if (tx && tx.image) texs.add(tx.uuid);
      }
    }
  });
  return { materials: mats.size, textures: texs.size };
}

function renderSource() {
  if (!stats) { $('source-info').textContent = t(lang, 'retopoSourceEmpty'); return; }
  // A3-5: the real site's NGUỒN panel also lists Materials, Textures,
  // Animations, Rigged Yes/No and Format — the 5 fields this panel was
  // missing. (Inline VI/EN strings, no new i18n keys — same precedent as
  // the hardcoded LOD deviation note in js/lod-app.js.)
  const mt = model ? countMaterialsTextures(model) : { materials: 0, textures: 0 };
  const format = ((stats.name.match(/\.([^.]+)$/) || [])[1] || '—').toUpperCase();
  const rigged = lastRigged || stats.jointCount > 0 || stats.skinnedMeshes > 0;
  const anims = Array.isArray(stats.animations) ? stats.animations.length : 0;
  $('source-info').innerHTML =
    `<b>${stats.name}</b><br>` +
    `${t(lang, 'retopoSourceLine1', { size: (stats.size / 1024).toFixed(0), meshes: stats.meshes, tris: fmtN(stats.tris), verts: fmtN(stats.verts) })}<br>` +
    `${t(lang, 'retopoSourceLine2', { h: stats.height.toFixed(2), bones: stats.jointCount })}<br>` +
    `Materials: ${mt.materials} · Textures: ${mt.textures} · Animations: ${anims}<br>` +
    `${lang === 'vi' ? `Rigged: ${rigged ? 'Có' : 'Không'} · Định dạng: ${format}` : `Rigged: ${rigged ? 'Yes' : 'No'} · Format: ${format}`}`;
}

function renderResults() {
  const el = $('results');
  if (!resultData || !resultDev) { el.innerHTML = ''; return; }
  const mm = (v) => (v * 1000).toFixed(2);
  el.innerHTML =
    `<h3 style="margin:10px 0 6px">${t(lang, 'retopoResultsTitle')}</h3>` +
    `<div>${t(lang, 'retopoResultsTris', { a: fmtN(resultData.inputTris), b: fmtN(resultData.tris), q: fmtN(resultData.quadsApprox), t: fmtN(resultData.targetQuads) })}</div>` +
    `<div>${t(lang, 'retopoResultsVerts', { a: fmtN(resultData.inputVerts), b: fmtN(resultData.verts), c: fmtN(resultData.collapses), s: (resultMs / 1000).toFixed(1) })}</div>` +
    `<div>${t(lang, 'retopoResultsDev', { mean: mm(resultDev.mean), p95: mm(resultDev.p95), max: mm(resultDev.max) })}</div>` +
    `<div>${t(lang, 'retopoResultsReverse', { mean: mm(resultDev.reverseMean), max: mm(resultDev.reverseMax) })}</div>` +
    `<p class="muted">${t(lang, 'retopoResultsNote')}</p>`;
}

async function doImport(file) {
  try {
    setStatus(t(lang, 'retopoImporting'), false);
    const res = await loadCharacterFile(file);
    model = res.object; stats = res.stats;
    merged = mergeStaticGeometry(model);
    if (resultMesh) { viewer.scene.remove(resultMesh); resultMesh.geometry.dispose(); }
    resultMesh = null; resultData = null; resultDev = null;
    currentView = 'original'; wireframe = false;
    viewer.setObject(model);
    model.visible = true;
    $('empty-state').style.display = 'none';
    $('preview-original').disabled = false;
    $('preview-result').disabled = true;
    $('preview-wireframe').disabled = false;
    $('btn-optimize').disabled = false;
    $('input-target-quads').disabled = false;
    $('sel-surface').disabled = false;
    $('btn-export').disabled = true;
    $('btn-export').style.display = 'none';
    // Rigged files are ACCEPTED (real site, /vi/tools/auto-retopology):
    // status "Ready to optimize." + the warning below, Optimize stays
    // enabled. Static files keep the previous hint/status. See
    // js/skinned.js — no refusal anywhere in this tool.
    const rig = detectRiggedModel({
      skinCount: stats.skinnedMeshes,
      jointCount: stats.jointCount,
      skinnedMeshCount: stats.skinnedMeshes,
      animationCount: stats.animations.length,
    });
    if (rig.isRigged) {
      $('optimize-hint').textContent = t(lang, 'retopoRiggedWarning');
    } else {
      $('optimize-hint').textContent = t(lang, 'retopoOptimizeHintSet');
    }
    lastRigged = rig.isRigged;
    renderSource();
    renderResults();
    setSteps(1);
    if (rig.isRigged) {
      setStatus(t(lang, 'retopoReadyStatus'), true);
    } else {
      setStatus(`${stats.name} — ${fmtN(stats.tris)} tris`, true);
    }
    applyView();
  } catch (err) {
    setStatus(t(lang, 'retopoImportFailed'), false);
    toast(t(lang, 'openFailed', { msg: err.message }));
  }
}

async function doOptimize() {
  if (!merged) return;
  const targetQuads = Math.max(100, Math.min(50000, parseInt($('input-target-quads').value, 10) || 1000));
  const surface = $('sel-surface').value;
  $('btn-optimize').disabled = true;
  $('btn-optimize').textContent = t(lang, 'retopoOptimizing');
  setStatus(t(lang, 'retopoOptimizingStatus'), false);
  // Let the UI paint the busy state before the synchronous remesh runs.
  await new Promise((r) => setTimeout(r, 30));
  try {
    const t0 = performance.now();
    const out = retopologize(merged.positions, merged.indices, { targetQuads, surface });
    const dev = measureDeviation(merged.positions, merged.indices, out.positions, out.indices);
    resultMs = performance.now() - t0;
    resultData = out; resultDev = dev;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(out.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(out.indices, 1));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0x9aa0ae, metalness: 0.1, roughness: 0.8 });
    if (resultMesh) { viewer.scene.remove(resultMesh); resultMesh.geometry.dispose(); }
    resultMesh = new THREE.Mesh(geo, mat);
    resultMesh.name = `${stats.name.replace(/\.(glb|gltf|fbx)$/i, '')}-retopo`;
    viewer.scene.add(resultMesh);
    currentView = 'result';
    $('preview-result').disabled = false;
    $('btn-export').disabled = false;
    $('btn-export').style.display = '';
    renderResults();
    setSteps(3);
    setStatus(t(lang, 'retopoDoneStatus', { tris: fmtN(out.tris), quads: out.quadsApprox, dev: (dev.mean * 1000).toFixed(2) }), true);
    fitTo(resultMesh);
    applyView();
    toast(t(lang, 'retopoDoneToast'));
  } catch (err) {
    setStatus(t(lang, 'retopoOptimizeFailed'), false);
    toast(t(lang, 'retopoOptimizeFailedMsg', { msg: err.message }));
  } finally {
    $('btn-optimize').disabled = false;
    $('btn-optimize').textContent = t(lang, 'retopoOptimize');
  }
}

async function doExport() {
  if (!resultMesh) return;
  $('btn-export').disabled = true;
  try {
    const group = new THREE.Group();
    group.add(resultMesh.clone());
    const exporter = new GLTFExporter();
    const buf = await exporter.parseAsync(group, { binary: true });
    const blob = new Blob([buf], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = resultMesh.name + '.glb';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(t(lang, 'retopoExported'));
  } catch (err) {
    toast(t(lang, 'retopoExportFailed', { msg: err.message }));
  } finally {
    $('btn-export').disabled = false;
  }
}

function init() {
  viewer = new Viewer($('viewport'));
  setSteps(0);
  const doImportClick = () => $('file-input').click();
  $('btn-import').onclick = doImportClick;
  $('btn-import2').onclick = doImportClick;
  $('btn-upload').onclick = doImportClick;
  $('file-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) doImport(f);
    e.target.value = '';
  });
  $('btn-help').onclick = () => toast(t(lang, 'orbitHint'));
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-lang').onclick = () => {
    lang = setLang(lang === 'vi' ? 'en' : 'vi');
    applyI18n(lang);
    $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
    if (stats) {
      renderSource();
      renderResults();
      $('optimize-hint').textContent = lastRigged
        ? t(lang, 'retopoRiggedWarning') : t(lang, 'retopoOptimizeHintSet');
      if (!resultData) {
        setStatus(lastRigged ? t(lang, 'retopoReadyStatus') : `${stats.name} — ${fmtN(stats.tris)} tris`, true);
      }
    }
  };
  $('btn-signin').onclick = () => alert(t(lang, 'signinDemo'));
  $('btn-optimize').onclick = doOptimize;
  $('btn-export').onclick = doExport;
  $('input-target-quads').onchange = () => { if (model) setSteps(2); };
  $('sel-surface').onchange = () => { if (model) setSteps(2); };
  $('preview-original').onclick = () => { currentView = 'original'; applyView(); };
  $('preview-result').onclick = () => { if (resultMesh) { currentView = 'result'; applyView(); } };
  $('preview-wireframe').onclick = () => { wireframe = !wireframe; applyView(); };
  $('tb-reset').onclick = () => viewer.resetCamera();
  $('tb-fit').onclick = () => { if (currentView === 'result' && resultMesh) fitTo(resultMesh); else viewer.fitModel(); };
  $('tb-grid').onclick = (e) => { const v = !viewer.grid.visible; viewer.setGrid(v); e.target.classList.toggle('on', v); };
  $('tb-fullscreen').onclick = () => {
    const el = $('viewport');
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  };
  applyI18n(lang);
  $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
}
document.addEventListener('DOMContentLoaded', init);
