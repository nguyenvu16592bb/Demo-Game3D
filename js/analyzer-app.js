// analyzer-app.js — 3D Model Analyzer (browser only).
// Wires the 3-column Analyzer page to the pure core (js/analyzer.js):
// loadCharacterFile -> build plain input -> analyzeModel -> render.
// No Export/Download button: export is not part of this tool's observed UI.
// All numbers shown are measured-after-import from the imported file.
import * as THREE from 'three';
import { loadCharacterFile } from './import.js';
import { analyzeModel, formatBytes, formatInt } from './analyzer.js';
import { Viewer } from './viewer.js';

const $ = (id) => document.getElementById(id);
let viewer = null;
let lastResult = null;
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
  $('summary').innerHTML = `
    ${metricRow('Tên file', m.name)}
    ${metricRow('Kích thước file', formatBytes(m.sizeBytes))}
    ${metricRow('Triangles', formatInt(m.tris))}
    ${metricRow('Vertices', formatInt(m.verts))}
    ${metricRow('Meshes', `${m.meshes} (${m.skinnedMeshes} skinned)`)}
    ${metricRow('Materials', m.materials)}
    ${metricRow('Textures', m.textureCount ? `${m.textureCount} (lớn nhất ${m.textureMaxDim ?? '?'}px, ${formatBytes(m.textureBytes)})` : '0')}
    ${metricRow('Bounding box', bb)}
    ${metricRow('Chiều cao', `${m.height.toFixed(2)} m`)}
    ${metricRow('Chân (min Y)', m.feetMinY != null ? `${m.feetMinY.toFixed(3)} m` : '—')}
    ${metricRow('Xương / Joints', m.bones)}
    ${metricRow('Hoạt ảnh', m.animations)}
    <p class="muted" style="margin-top:8px">Số liệu đo sau khi nhập — tính từ file thật, không phải số mẫu.</p>`;
}

function renderReadiness(res) {
  const sel = $('profile-select').value;
  const r = res.readiness[sel] || res.readiness.web;
  const all = Object.values(res.readiness)
    .map((x) => `<div>${metricRow(x.label, `${x.score}/100 — ${x.verdict}`)}</div>`).join('');
  $('readiness').innerHTML = `
    <p style="font-size:22px;margin:6px 0"><b>${r.score}/100</b> <span class="muted">— ${r.verdict}</span></p>
    <p class="muted">${r.note}</p>
    ${r.checks.map((c) => `<div class="ret ${c.status === 'pass' ? 'Ready' : c.status === 'warn' ? 'REVIEW' : 'FAIL'}"><b>${c.label}</b> — ${c.detail}</div>`).join('')}
    <h2 style="margin-top:12px">TẤT CẢ HỒ SƠ</h2>
    ${all}`;
}

function renderDiagnostics(res) {
  const el = $('diagnostics');
  if (!res.issues.length) {
    el.innerHTML = '<p>✓ Không phát hiện vấn đề — mô hình đạt các kiểm tra cơ bản của Analyzer.</p>';
    return;
  }
  const counts = res.issueCounts;
  el.innerHTML = `
    <p><b>${res.issues.length} vấn đề:</b> ${counts.Critical} Critical · ${counts.High} High · ${counts.Medium} Medium · ${counts.Low} Low</p>
    ${res.issues.map((i) => `<div class="ret ${i.severity === 'Critical' || i.severity === 'High' ? 'FAIL' : 'REVIEW'}"><b>[${i.severity}] ${i.code}</b><br>${i.text}</div>`).join('')}
    <p class="muted">Mở trong <a href="animation.html">Animation Tool</a> để tạo skeleton / kiểm tra rig.</p>`;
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
    // Exact bbox from the loaded object (sampled positions alone would
    // only approximate the extremes).
    const box = new THREE.Box3().setFromObject(object);
    const res = analyzeModel({
      name: stats.name, sizeBytes: stats.size,
      tris: stats.tris, verts: stats.verts,
      meshes: stats.meshes, skinnedMeshes: stats.skinnedMeshes,
      materials: mt.materials, textures: mt.textures,
      bbox: { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] },
      height: stats.height, feetMinY: stats.feetMinY,
      bones: stats.bones, animations: stats.animations.length,
      positions: stats.positions,
      skin: skin.checked ? skin : null,
    }, $('profile-select').value);
    viewer.setObject(object);
    $('empty-state').style.display = 'none';
    const st = $('char-status');
    const sel = res.selected;
    st.textContent = `${stats.name} — ${sel.label} ${sel.score}/100 (${sel.verdict})`;
    st.className = 'status ' + (sel.score >= 85 ? 'ok' : sel.score >= 60 ? '' : 'bad');
    renderAll(res);
    toast(`Đã phân tích ${stats.name}: ${formatInt(stats.tris)} tris, ${res.issues.length} vấn đề.`);
  } catch (err) {
    toast('Không mở được file: ' + err.message);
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
  $('btn-lang').onclick = () => toast('Bản clone demo — giao diện tiếng Việt.');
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
}
document.addEventListener('DOMContentLoaded', init);
