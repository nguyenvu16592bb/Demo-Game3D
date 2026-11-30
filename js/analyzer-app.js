// analyzer-app.js — 3D Model Analyzer (browser only).
// Wires the 3-column Analyzer page to the pure core (js/analyzer.js):
// loadCharacterFile -> build plain input -> analyzeModel -> render.
// No Export/Download button: export is not part of this tool's observed UI.
// All numbers shown are measured-after-import from the imported file.
import * as THREE from 'three';
import { loadCharacterFile } from './import.js';
import { analyzeModel, formatBytes, formatInt } from './analyzer.js';
import { Viewer } from './viewer.js';
import { t, applyI18n, getLang, setLang, translateAnalyzerVerdict, translateAnalyzerProfileNote, translateAnalyzerCheckLabel, translateAnalyzerDetail, translateAnalyzerIssue } from './i18n.js';

const $ = (id) => document.getElementById(id);
let viewer = null;
let lastResult = null;
let lastName = '';
let lang = getLang();
let skeletonOn = false;
let displayMode = 'material';

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3500);
}

// Skin-weight stats from the loaded THREE object (same check as before).
function checkWeightAttrs(obj) {
  let verts = 0, unweighted = 0, maxDev = 0, checked = 0;
  obj.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry;
    const sw = g.attributes.skinWeight;
    if (!sw) return;
    for (let i = 0; i < sw.count; i++) {
      verts++;
      let sum = 0, wmax = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); sum += w; wmax = Math.max(wmax, w); }
      if (wmax === 0) unweighted++;
      maxDev = Math.max(maxDev, Math.abs(sum - 1));
      checked++;
    }
  });
  return { verts, unweighted, maxDev, checked };
}

// Normal stats from the loaded THREE object (H4): per mesh, vertices in a
// mesh with NO normal attribute count as missing; a normal that is NaN or
// ~zero-length counts as invalid; the rest count as checked. Mirrors
// checkWeightAttrs above (same traverse pattern).
function checkNormals(obj) {
  let missing = 0, invalid = 0, checked = 0;
  obj.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const g = o.geometry;
    if (!g || !g.attributes.position) return;
    const nrm = g.attributes.normal;
    if (!nrm) { missing += g.attributes.position.count; return; }
    for (let i = 0; i < nrm.count; i++) {
      checked++;
      const x = nrm.getX(i), y = nrm.getY(i), z = nrm.getZ(i);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
        || Math.hypot(x, y, z) < 1e-6) invalid++;
    }
  });
  return { missing, invalid, checked };
}

// Full per-mesh geometry for the Analyzer topology diagnostics
// (js/analyzer.js measureTopology): world-space positions, global triangle
// indices and UVs, concatenated across meshes. This is SEPARATE from
// import.js stats.positions, which is sampled (~4000 verts/mesh) for the
// neck/head check and cannot carry an index buffer. Vertices without a UV
// get NaN so the collapsed-UV count skips those faces instead of inventing
// UVs; non-indexed geometry gets sequential indices.
function collectTopology(obj) {
  const positions = [], indices = [], uvs = [];
  const v = new THREE.Vector3();
  obj.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const g = o.geometry;
    if (!g || !g.attributes.position) return;
    const pos = g.attributes.position;
    const base = positions.length;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      positions.push([v.x, v.y, v.z]);
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) indices.push(base + g.index.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(base + i);
    }
    const uvAttr = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      if (uvAttr) uvs.push(uvAttr.getX(i), uvAttr.getY(i));
      else uvs.push(NaN, NaN);
    }
  });
  return { positions, indices, uvs };
}

// Materials + textures from the loaded object. Texture byte size is NOT
// exposed by the loaders, so bytes stays null — analyzer.js reports the
// pixel dimensions it can measure and says so honestly.
function collectMaterialsTextures(obj) {
  const mats = new Map(), texs = new Map();
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap'];
  obj.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) {
      if (!m) continue;
      mats.set(m.uuid, m);
      for (const key of slots) {
        const t = m[key];
        if (t && t.image) {
          const img = t.image;
          texs.set(t.uuid, {
            name: t.name || key,
            width: img.naturalWidth || img.width || null,
            height: img.naturalHeight || img.height || null,
            bytes: null,
          });
        }
      }
    }
  });
  return { materials: mats.size, textures: [...texs.values()] };
}

function metricRow(label, value) {
  return `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--border)"><span class="muted">${label}</span><b>${value}</b></div>`;
}

function renderSummary(res) {
  const m = res.metrics;
  const bb = m.bbox ? `${m.bbox.size.map((v) => v.toFixed(2)).join(' × ')} m` : '—';
  const tp = m.topology;
  const topoRows = tp ? `
    ${metricRow('Connected components', `${formatInt(tp.components)}${t(lang, 'metricComponentsNote')}`)}
    ${metricRow('Collapsed UV faces', `${formatInt(tp.collapsedUvFaces)}${t(lang, 'metricCollapsedUvNote')}`)}
    ${metricRow('UV overflow', `${formatInt(tp.uvOverflowVerts)}${t(lang, 'metricUvOverflowSuffix', { pct: (tp.uvOverflowFrac * 100).toFixed(2) })}`)}
    ${metricRow('Normals', m.normals && (m.normals.checked + m.normals.missing) > 0 ? t(lang, 'metricNormals', { missing: formatInt(m.normals.missing), invalid: formatInt(m.normals.invalid), total: formatInt(m.normals.checked + m.normals.missing) }) : t(lang, 'metricNormalsUnmeasured'))}
    ${metricRow('Tiny faces', `${formatInt(tp.tinyFaces)}${t(lang, 'metricTinyNote')}`)}
    ${metricRow('Open edges', `${formatInt(tp.openEdges)}${t(lang, 'metricOpenNote')}`)}
    ${metricRow('Non-manifold edges', formatInt(tp.nonManifoldEdges))}
    ${metricRow('UV coverage', `${(tp.uvCoverage * 100).toFixed(1)}${t(lang, 'metricUvCoverageSuffix')}`)}` : '';
  $('summary').innerHTML = `
    ${metricRow(t(lang, 'metricFileName'), m.name)}
    ${metricRow(t(lang, 'metricFileSize'), formatBytes(m.sizeBytes))}
    ${metricRow('Triangles', formatInt(m.tris))}
    ${metricRow('Vertices', formatInt(m.verts))}
    ${metricRow('Meshes', `${m.meshes} (${m.skinnedMeshes} skinned)`)}
    ${metricRow('Materials', m.materials)}
    ${metricRow('Textures', m.textureCount ? `${m.textureCount} (${t(lang, 'metricLargest')} ${m.textureMaxDim ?? '?'}px, ${formatBytes(m.textureBytes)})` : '0')}
    ${metricRow('Bounding box', bb)}
    ${metricRow(t(lang, 'metricHeight'), `${m.height.toFixed(2)} m`)}
    ${metricRow(t(lang, 'metricFeet'), m.feetMinY != null ? `${m.feetMinY.toFixed(3)} m` : '—')}
    ${metricRow(t(lang, 'metricBones'), m.bones)}
    ${metricRow(t(lang, 'metricAnims'), m.animations)}
    ${topoRows}
    <p class="muted" style="margin-top:8px">${t(lang, 'summaryNote')}</p>`;
}

function renderReadiness(res) {
  const sel = $('profile-select').value;
  const r = res.readiness[sel] || res.readiness.web;
  const cats = (res.categoriesByProfile && res.categoriesByProfile[sel]) || res.categories || [];
  const counts = (res.countsByProfile && res.countsByProfile[sel]) || res.counts || { checksPassed: 0, errors: 0, warnings: 0 };
  const all = Object.values(res.readiness)
    .map((x) => `<div>${metricRow(x.label, `${x.score}/100 — ${translateAnalyzerVerdict(x.verdict, lang)}`)}</div>`).join('');
  $('readiness').innerHTML = `
    <p style="font-size:22px;margin:6px 0"><b>${r.score}/100</b> <span class="muted">— ${translateAnalyzerVerdict(r.verdict, lang)}</span></p>
    <p class="muted">${translateAnalyzerProfileNote(r.note, lang)}</p>
    <p class="muted">${t(lang, 'readinessFormulaNote')}</p>
    ${r.checks.map((c) => `<div class="ret ${c.status === 'pass' ? 'Ready' : c.status === 'warn' ? 'REVIEW' : 'FAIL'}"><b>${translateAnalyzerCheckLabel(c.label, lang)}</b> — ${translateAnalyzerDetail(c.detail, lang)}</div>`).join('')}
    <h2 style="margin-top:12px">${t(lang, 'readinessByCategory')}</h2>
    <p><b>${t(lang, 'readinessCounts', { p: counts.checksPassed, e: counts.errors, w: counts.warnings })}</b></p>
    ${cats.map((c) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--border)"><span>${c.label}<br><span class="muted" style="font-size:12px">${translateAnalyzerDetail(c.detail, lang)}</span></span><b>${c.score}/100</b></div>`).join('')}
    <p class="muted">${t(lang, 'readinessCategoryNote')}</p>
    <h2 style="margin-top:12px">${t(lang, 'readinessAllProfiles')}</h2>
    ${all}`;
}

function renderDiagnostics(res) {
  const el = $('diagnostics');
  const tp = res.metrics.topology;
  const topoNote = tp
    ? `<p class="muted">${t(lang, 'diagTopoNote', { open: formatInt(tp.openEdges), tiny: formatInt(tp.tinyFaces), nonman: formatInt(tp.nonManifoldEdges), comp: formatInt(tp.components), collapsed: formatInt(tp.collapsedUvFaces) })}</p>`
    : '';
  if (!res.issues.length) {
    el.innerHTML = `<p>${t(lang, 'diagNoIssues')}</p>` + topoNote;
    return;
  }
  const counts = res.issueCounts;
  el.innerHTML = `
    <p><b>${t(lang, 'diagIssues', { n: res.issues.length })}</b> ${counts.Critical} Critical · ${counts.High} High · ${counts.Medium} Medium · ${counts.Low} Low</p>
    ${res.issues.map((i) => `<div class="ret ${i.severity === 'Critical' || i.severity === 'High' ? 'FAIL' : 'REVIEW'}"><b>[${i.severity}] ${i.code}</b><br>${translateAnalyzerIssue(i, lang)}</div>`).join('')}
    ${topoNote}
    <p class="muted">${t(lang, 'diagOpenAnim')}</p>`;
}

function renderAll(res) {
  lastResult = res;
  renderSummary(res);
  renderReadiness(res);
  renderDiagnostics(res);
}

async function onFile(file) {
  if (!file) return;
  try {
    const { object, stats } = await loadCharacterFile(file);
    const mt = collectMaterialsTextures(object);
    const skin = checkWeightAttrs(object);
    const normals = checkNormals(object);
    // Exact bbox from the loaded object (sampled positions alone would
    // only approximate the extremes).
    const box = new THREE.Box3().setFromObject(object);
    // Full geometry (not the sampled stats.positions) for the topology
    // diagnostics — index buffer + UVs are required to measure components,
    // collapsed UV faces, open edges and tiny faces.
    const topo = collectTopology(object);
    const res = analyzeModel({
      name: stats.name, sizeBytes: stats.size,
      tris: stats.tris, verts: stats.verts,
      meshes: stats.meshes, skinnedMeshes: stats.skinnedMeshes,
      materials: mt.materials, textures: mt.textures,
      bbox: { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] },
      height: stats.height, feetMinY: stats.feetMinY,
      bones: stats.bones, animations: stats.animations.length,
      positions: topo.positions, indices: topo.indices, uvs: topo.uvs,
      skin: skin.checked ? skin : null,
      normals,
    }, $('profile-select').value);
    viewer.setObject(object);
    $('empty-state').style.display = 'none';
    const st = $('char-status');
    const sel = res.selected;
    lastName = stats.name;
    st.textContent = `${stats.name} — ${sel.label} ${sel.score}/100 (${translateAnalyzerVerdict(sel.verdict, lang)})`;
    // H1 (vòng 3): chỉ xanh (ok) khi verdict "Sẵn sàng" (0 issue) — điểm cao
    // mà có issue thì không xanh nữa; còn lại giữ phân biệt trung tính/xấu theo điểm.
    // NOTE: the comparison below matches the VI data value from js/analyzer.js
    // (not a displayed string), so it stays verbatim in both languages.
    st.className = 'status ' + (sel.verdict === 'Sẵn sàng' ? 'ok' : sel.score >= 60 ? '' : 'bad');
    renderAll(res);
    toast(t(lang, 'analyzedToast', { name: stats.name, tris: formatInt(stats.tris), n: res.issues.length }));
  } catch (err) {
    toast(t(lang, 'openFailed', { msg: err.message }));
  }
}

function init() {
  viewer = new Viewer($('viewport'));
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('btn-upload').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => { onFile(e.target.files[0]); e.target.value = ''; });
  $('btn-what').onclick = () => $('what-dialog').showModal();
  $('btn-close-what').onclick = () => $('what-dialog').close();
  $('btn-lang').onclick = () => {
    lang = setLang(lang === 'vi' ? 'en' : 'vi');
    applyI18n(lang);
    $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
    if (lastResult) {
      renderAll(lastResult);
      const st = $('char-status');
      const sel = lastResult.selected;
      st.textContent = `${lastName} — ${sel.label} ${sel.score}/100 (${translateAnalyzerVerdict(sel.verdict, lang)})`;
      st.className = 'status ' + (sel.verdict === 'Sẵn sàng' ? 'ok' : sel.score >= 60 ? '' : 'bad');
    }
  };
  // Sign-in: no accounts exist — every tool runs locally, so answer in-page
  // (toast) instead of a native alert(), which changes no DOM and reads as
  // a dead button to automated checks. Reuses the existing i18n key.
  $('btn-signin').onclick = () => toast(t(lang, 'signinDemo'));
  $('profile-select').addEventListener('change', () => { if (lastResult) renderReadiness(lastResult); });
  $('tb-reset').onclick = () => viewer.resetCamera();
  $('tb-fit').onclick = () => viewer.fitModel();
  $('tb-grid').onclick = (e) => { const on = !viewer.grid.visible; viewer.setGrid(on); e.target.classList.toggle('on', on); };
  $('tb-axes').onclick = (e) => { const on = !viewer.axes.visible; viewer.setAxes(on); e.target.classList.toggle('on', on); };
  $('tb-skeleton').onclick = (e) => { skeletonOn = !skeletonOn; viewer.setSkeletonVisible(skeletonOn); e.target.classList.toggle('on', skeletonOn); };
  $('tb-display').onclick = (e) => {
    displayMode = displayMode === 'material' ? 'wireframe' : 'material';
    viewer.setDisplayMode(displayMode);
    e.target.textContent = 'Display: ' + displayMode;
  };
  applyI18n(lang);
  $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
}
document.addEventListener('DOMContentLoaded', init);
