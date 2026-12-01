// pipeline-app.js — Asset Pipeline app (browser only).
// One GLB imported ONCE, carried through 6 steps in-page with no re-import:
//   1 Phân tích → 2 Làm sạch → 3 Retopology → 4 LOD → 5 Texture → 6 Xuất.
// The current file bytes are kept in IndexedDB (db demo-game3d-pipeline)
// after every completed step, so a reload can resume. Geometry work reuses
// js/lod.js decimate/generateLODs (pure, edge-collapse); texture resize is
// canvas-based. Long steps run through js/autogen-progress.js (real % +
// real Cancel between meshes).
//
// Honest limits (also stated in the UI):
// - Retopology = edge-collapse decimation, NOT QuadriFlow/OpenVDB.
// - The standalone tools (Analyzer, LOD, Texture...) do NOT read this
//   page's IndexedDB handoff — opening one needs a re-import there.
// - Steps 2–4 are geometry-only; skin attributes are carried per-vertex
//   when present, but the rig itself is not verified here.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { decimate, generateLODs } from './lod.js';
import { PIPELINE_STEPS, LOD_LEVELS,
  stepUnlocked, summarizeStats, diffStats, formatBytes, formatInt } from './pipeline-core.js';
import { wireAutoGenBar, runSteps } from './autogen-progress.js';

const $ = (id) => document.getElementById(id);
const DB_NAME = 'demo-game3d-pipeline', STORE = 'files', KEY = 'current';

let renderer, scene, camera, controls;
let fileRec = null;      // { name, sizeBytes, bytes }
let model = null;        // THREE.Group (parsed, mutated by steps)
let origStats = null, curStats = null;
let doneSteps = [];
let stepResults = {};
let lodData = {};        // { LOD1: { totalTris, perMesh: [{mesh, geometry}] } }
let viewingLod = null;
let textureList = [];

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(value) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, KEY);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
async function idbGet() {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function idbClear() {
  const db = await idb();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(false);
  });
}

function collectMeshes(root) {
  const out = [];
  root.traverse((o) => { if (o.isMesh && o.geometry) out.push(o); });
  return out;
}
function computeStats(root, sizeBytes) {
  let meshes = 0, triangles = 0, vertices = 0, skinned = false;
  const materials = new Set(), textures = new Set();
  root.traverse((o) => {
    if (o.isMesh && o.geometry) {
      meshes++;
      const g = o.geometry;
      const pos = g.attributes.position;
      vertices += pos ? pos.count : 0;
      triangles += g.index ? g.index.count / 3 : (pos ? pos.count / 3 : 0);
      if (o.isSkinnedMesh) skinned = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (!m) return;
        materials.add(m.uuid);
        ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'].forEach((slot) => {
          if (m[slot] && m[slot].image) textures.add(m[slot].uuid);
        });
      });
    }
  });
  let animations = 0;
  if (model && model.userData && model.userData.animations) animations = model.userData.animations.length;
  return summarizeStats({ meshes, triangles: Math.round(triangles), vertices, materials: materials.size,
    textures: textures.size, animations, skinned, sizeBytes });
}
function statsTable(s, label) {
  if (!s) return `<p class="muted">${label}: chưa có số liệu.</p>`;
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
    <tr><td>Mesh</td><td><b>${s.meshes}</b></td><td>Vật liệu</td><td><b>${s.materials}</b></td></tr>
    <tr><td>Tam giác</td><td><b>${formatInt(s.triangles)}</b></td><td>Texture</td><td><b>${s.textures}</b></td></tr>
    <tr><td>Đỉnh</td><td><b>${formatInt(s.vertices)}</b></td><td>Animation</td><td><b>${s.animations}</b></td></tr>
    <tr><td>Dung lượng</td><td><b>${formatBytes(s.sizeBytes)}</b></td><td>Đã rig</td><td><b>${s.skinned ? 'Có (chỉ xử lý hình học)' : 'Không'}</b></td></tr>
  </table>`;
}
function setStatus(msg) { $('pipe-status').textContent = msg; }
function renderSteps() {
  const wrap = $('step-list');
  wrap.innerHTML = '';
  PIPELINE_STEPS.forEach((st) => {
    const done = doneSteps.includes(st.id);
    const unlocked = fileRec && stepUnlocked(st.id, doneSteps);
    const res = stepResults[st.id];
    const div = document.createElement('div');
    div.className = 'pipe-step' + (done ? ' done' : '');
    div.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline">
        <h3 style="margin:0">Bước ${st.n} — ${st.title} ${done ? '✓' : ''}</h3>
        <span class="muted">${done ? 'Xong' : unlocked ? 'Mở' : 'Khóa'}</span>
      </div>
      <p class="muted" style="margin:6px 0">${st.desc}</p>
      <div class="actions">
        <button class="primary" data-run="${st.id}" ${unlocked ? '' : 'disabled'}>Chạy bước ${st.n}</button>
        <a href="${st.tool}"><button>Mở tool đầy đủ →</button></a>
      </div>
      <div id="res-${st.id}" style="margin-top:8px">${res ? res.html : ''}</div>
      <div id="bar-${st.id}" style="margin-top:6px"></div>`;
    wrap.appendChild(div);
  });
  wrap.querySelectorAll('[data-run]').forEach((b) => { b.onclick = () => runStep(b.dataset.run); });
}
function renderSummary() {
  $('summary-box').innerHTML = `
    <h3 style="margin:4px 0">Trước / sau</h3>
    ${origStats ? `<p class="muted">Gốc: ${origStats.triangles.toLocaleString('vi-VN')} tris · ${formatBytes(origStats.sizeBytes)}</p>` : '<p class="muted">Chưa nhập file.</p>'}
    ${curStats && origStats ? (() => { const d = diffStats(origStats, curStats);
      return `<p>Tam giác hiện tại: <b>${formatInt(curStats.triangles)}</b> (${d.triPct.toFixed(1)}% so với gốc) · Đỉnh: <b>${formatInt(curStats.vertices)}</b> · Các bước đã xong: <b>${doneSteps.length}/6</b></p>`; })() : ''}
    <p class="muted">File đang mang theo: <b>${fileRec ? fileRec.name : '—'}</b> ${fileRec ? `(${formatBytes(fileRec.sizeBytes)})` : ''}</p>`;
}

// ---------- three viewport ----------
function initThree() {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  $('pipe-viewport').appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101218);
  camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1000);
  camera.position.set(2.5, 1.8, 3.5);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x333333, 1.2));
  const dir = new THREE.DirectionalLight(0xffffff, 1.5);
  dir.position.set(3, 5, 2); scene.add(dir);
  const grid = new THREE.GridHelper(4, 10, 0x444444, 0x222222);
  scene.add(grid);
  const resize = () => {
    const w = $('pipe-viewport').clientWidth || 300, h = $('pipe-viewport').clientHeight || 320;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe($('pipe-viewport'));
  window.addEventListener('resize', resize);
  resize();
  const loop = () => { requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
  loop();
}
function showModel() {
  if (!model) return;
  const old = scene.getObjectByName('__pipe_model');
  if (old) scene.remove(old);
  model.name = '__pipe_model';
  scene.add(model);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  camera.position.set(center.x + maxDim * 1.2, center.y + maxDim * 0.8, center.z + maxDim * 1.4);
  controls.target.copy(center);
}
function meshAttributes(geo) {
  const attrs = {};
  ['normal', 'uv', 'uv1', 'skinIndex', 'skinWeight'].forEach((name) => {
    const a = geo.attributes[name];
    if (a) attrs[name] = { array: a.array, itemSize: a.itemSize };
  });
  return attrs;
}
function applyDecimated(mesh, res) {
  const g = mesh.geometry;
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.BufferAttribute(res.positions, 3));
  ng.setIndex(new THREE.BufferAttribute(res.indices, 1));
  for (const [name, attr] of Object.entries(res.attributes || {})) {
    ng.setAttribute(name, new THREE.BufferAttribute(attr.array, attr.itemSize));
  }
  if (!ng.attributes.normal) ng.computeVertexNormals();
  g.dispose();
  mesh.geometry = ng;
}
async function exportCurrentGLB() {
  const exp = new GLTFExporter();
  const out = await exp.parseAsync(model, { binary: true });
  return out instanceof ArrayBuffer ? out : out;
}
async function saveCheckpoint() {
  if (!model) return;
  try {
    const buf = await exportCurrentGLB();
    await idbPut({ name: fileRec.name, sizeBytes: buf.byteLength || buf.length || 0,
      bytes: buf, doneSteps: [...doneSteps], stepResults: JSON.parse(JSON.stringify(stepResults, (k, v) => (v && v.html ? { html: v.html } : v))),
      origStats, curStats, updatedAt: Date.now() });
    setStatus(`Đã lưu checkpoint vào IndexedDB (${formatBytes(buf.byteLength || 0)}) — tải lại trang vẫn tiếp tục được.`);
  } catch (e) { setStatus(`Không lưu được checkpoint IndexedDB: ${e.message}`); }
}

// ---------- steps ----------
async function runStep(id) {
  if (!model) { setStatus('Nhập GLB trước đã.'); return; }
  if (!stepUnlocked(id, doneSteps)) { setStatus('Chạy các bước trước theo thứ tự đã.'); return; }
  const barWrap = $(`bar-${id}`);
  const { bar, signal } = wireAutoGenBar(barWrap, { label: `Bước ${PIPELINE_STEPS.find((s) => s.id === id).n}` });
  const meshes = collectMeshes(model);
  const setRes = (html) => { stepResults[id] = { html }; $(`res-${id}`).innerHTML = html; };

  if (id === 'analyze') {
    curStats = computeStats(model, fileRec.sizeBytes);
    setRes(`<p>Đã phân tích <b>${fileRec.name}</b>:</p>${statsTable(curStats, 'Hiện tại')}
      ${curStats.skinned ? '<p class="warn">File đã rig: các bước sau chỉ xử lý hình học; skin được mang theo theo đỉnh, rig không được kiểm chứng ở đây.</p>' : ''}`);
    doneSteps = [...new Set([...doneSteps, id])];
    renderSteps(); renderSummary(); setStatus('Bước 1 xong.');
    return;
  }
  if (id === 'clean') {
    let removedTris = 0, removedVerts = 0;
    const steps = meshes.map((mesh) => ({
      label: `Làm sạch mesh ${mesh.name || '(không tên)'}`,
      run: async ({ progress }) => {
        const g = mesh.geometry;
        const pos = g.attributes.position.array;
        const idx = g.index ? g.index.array : null;
        const res = decimate(pos, idx, g.index ? g.index.count / 3 : pos.length / 9, { attributes: meshAttributes(g) });
        removedTris += res.originalTriangles - res.triangles;
        removedVerts += res.originalVertices - res.vertices;
        applyDecimated(mesh, res);
        progress(1);
        return res;
      },
    }));
    const r = await runSteps(steps, { bar, signal });
    if (r.cancelled) { setStatus('Đã hủy bước Làm sạch — các mesh đã làm xong giữ nguyên, mesh còn lại chưa chạm.'); renderSteps(); return; }
    curStats = computeStats(model, fileRec.sizeBytes);
    setRes(`<p>Đã xóa <b>${formatInt(removedTris)}</b> mặt suy biến/trùng và <b>${formatInt(removedVerts)}</b> đỉnh thừa trên ${meshes.length} mesh. Tam giác còn: <b>${formatInt(curStats.triangles)}</b>.</p>`);
    doneSteps = [...new Set([...doneSteps, id])];
    await saveCheckpoint(); renderSteps(); renderSummary(); setStatus('Bước 2 xong.');
    return;
  }
  if (id === 'retopo') {
    const keep = parseFloat(($('sel-retopo-keep') && $('sel-retopo-keep').value) || '0.5');
    let before = 0, after = 0;
    const steps = meshes.map((mesh) => ({
      label: `Retopology mesh ${mesh.name || '(không tên)'}`,
      run: async ({ progress }) => {
        const g = mesh.geometry;
        const tris = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
        before += tris;
        const res = decimate(g.attributes.position.array, g.index ? g.index.array : null,
          Math.max(4, Math.round(tris * keep)), { attributes: meshAttributes(g) });
        after += res.triangles;
        applyDecimated(mesh, res);
        progress(1);
        return res;
      },
    }));
    const r = await runSteps(steps, { bar, signal });
    if (r.cancelled) { setStatus('Đã hủy bước Retopology — các mesh đã làm xong giữ nguyên.'); renderSteps(); return; }
    curStats = computeStats(model, fileRec.sizeBytes);
    setRes(`<p>Edge-collapse giữ <b>${Math.round(keep * 100)}%</b>: ${formatInt(before)} → <b>${formatInt(after)}</b> tam giác (giảm ${before ? ((100 * (before - after)) / before).toFixed(1) : 0}%). Đây là decimation, <b>không phải QuadriFlow</b>.</p>`);
    doneSteps = [...new Set([...doneSteps, id])];
    await saveCheckpoint(); renderSteps(); renderSummary(); setStatus('Bước 3 xong.');
    return;
  }
  if (id === 'lod') {
    lodData = {};
    const steps = LOD_LEVELS.map((lv) => ({
      label: `Tạo ${lv.name} (giữ ${Math.round(lv.keep * 100)}%)`,
      run: async ({ progress }) => {
        let total = 0; const perMesh = [];
        meshes.forEach((mesh) => {
          const g = mesh.geometry;
          const tris = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
          const res = generateLODs(g.attributes.position.array, g.index ? g.index.array : null,
            [{ name: lv.name, keep: lv.keep }], { attributes: meshAttributes(g) })[0];
          total += res.triangles;
          const ng = new THREE.BufferGeometry();
          ng.setAttribute('position', new THREE.BufferAttribute(res.positions, 3));
          ng.setIndex(new THREE.BufferAttribute(res.indices, 1));
          for (const [name, attr] of Object.entries(res.attributes || {})) ng.setAttribute(name, new THREE.BufferAttribute(attr.array, attr.itemSize));
          if (!ng.attributes.normal) ng.computeVertexNormals();
          perMesh.push({ mesh, geometry: ng });
        });
        lodData[lv.name] = { totalTris: total, perMesh };
        progress(1);
        return total;
      },
    }));
    const r = await runSteps(steps, { bar, signal });
    if (r.cancelled) { setStatus('Đã hủy bước LOD.'); renderSteps(); return; }
    const rows = LOD_LEVELS.map((lv) => `<tr><td>${lv.name}</td><td>${formatInt(lodData[lv.name].totalTris)} tris</td>
      <td><button data-view-lod="${lv.name}">Xem</button> <button data-dl-lod="${lv.name}">Tải GLB</button></td></tr>`).join('');
    setRes(`<p>Đã tạo 3 mức LOD từ lưới hiện tại (${formatInt(curStats.triangles)} tris):</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">${rows}
      <tr><td>Gốc</td><td>${formatInt(curStats.triangles)} tris</td><td><button data-view-lod="orig">Xem</button></td></tr></table>
      <p class="muted">“Xem” đổi hình học trong viewport của trang này; “Tải GLB” xuất scene với hình học mức đó.</p>`);
    document.querySelectorAll('[data-view-lod]').forEach((b) => { b.onclick = () => viewLod(b.dataset.viewLod); });
    document.querySelectorAll('[data-dl-lod]').forEach((b) => { b.onclick = () => downloadLod(b.dataset.dlLod); });
    doneSteps = [...new Set([...doneSteps, id])];
    renderSteps(); renderSummary(); setStatus('Bước 4 xong.');
    // Re-attach (renderSteps rebuilt the DOM, wiping the buttons above):
    attachLodButtons();
    return;
  }
  if (id === 'texture') {
    const maxSize = parseInt(($('sel-tex-size') && $('sel-tex-size').value) || '1024', 10);
    collectTextures();
    if (!textureList.length) {
      setRes('<p>File không có texture nào — bước này không có gì để làm (ghi nhận: 0 texture).</p>');
      doneSteps = [...new Set([...doneSteps, id])];
      renderSteps(); renderSummary(); setStatus('Bước 5 xong (0 texture).');
      return;
    }
    const steps = textureList.map((tx) => ({
      label: `Thu nhỏ texture ${tx.name}`,
      run: async ({ progress }) => {
        const img = tx.texture.image;
        const w0 = img.width, h0 = img.height;
        if (Math.max(w0, h0) <= maxSize) { tx.after = `${w0}×${h0} (giữ nguyên)`; progress(1); return tx; }
        const scale = maxSize / Math.max(w0, h0);
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w0 * scale)); cv.height = Math.max(1, Math.round(h0 * scale));
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        const nt = new THREE.CanvasTexture(cv);
        nt.colorSpace = tx.texture.colorSpace;
        // Replace every material slot that used this texture object.
        model.traverse((o) => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => {
            if (!m) return;
            ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'].forEach((slot) => {
              if (m[slot] === tx.texture) m[slot] = nt;
            });
          });
        });
        tx.texture = nt;
        tx.after = `${cv.width}×${cv.height}`;
        progress(1);
        return tx;
      },
    }));
    const r = await runSteps(steps, { bar, signal });
    if (r.cancelled) { setStatus('Đã hủy bước Texture — các texture đã thu nhỏ giữ nguyên.'); renderSteps(); return; }
    const rows = textureList.map((tx) => `<tr><td>${tx.name}</td><td>${tx.before}</td><td>${tx.after}</td></tr>`).join('');
    setRes(`<p>Đã xử lý <b>${textureList.length}</b> texture (giới hạn ${maxSize}px, thu nhỏ bằng canvas, giữ tỉ lệ):</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th style="text-align:left">Texture</th><th style="text-align:left">Trước</th><th style="text-align:left">Sau</th></tr>${rows}</table>`);
    doneSteps = [...new Set([...doneSteps, id])];
    await saveCheckpoint(); renderSteps(); renderSummary(); setStatus('Bước 5 xong.');
    return;
  }
  if (id === 'export') {
    const steps = [
      { label: 'Tổng hợp trước/sau', run: async ({ progress }) => { progress(1); return true; } },
      { label: 'GLTFExporter.parseAsync', run: async ({ progress }) => {
        const out = await exportCurrentGLB();
        progress(1);
        return out;
      } },
    ];
    const r = await runSteps(steps, { bar, signal });
    if (r.cancelled || !r.results[1]) { setStatus('Đã hủy xuất.'); return; }
    const out = r.results[1];
    const blob = new Blob([out], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (fileRec.name || 'model').replace(/\.glb$/i, '') + '-pipeline.glb';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    const d = origStats ? diffStats(origStats, curStats) : null;
    setRes(`<p>Đã xuất <b>${a.download}</b> (${formatBytes(blob.size)}).</p>
      ${d ? `<p>Tam giác: ${formatInt(origStats.triangles)} → <b>${formatInt(curStats.triangles)}</b> (${d.triPct.toFixed(1)}%) · Dung lượng gốc ${formatBytes(origStats.sizeBytes)} → xuất ${formatBytes(blob.size)}.</p>` : ''}`);
    doneSteps = [...new Set([...doneSteps, id])];
    renderSteps(); renderSummary(); setStatus('Bước 6 xong — pipeline hoàn tất.');
  }
}
function attachLodButtons() {
  document.querySelectorAll('[data-view-lod]').forEach((b) => { b.onclick = () => viewLod(b.dataset.viewLod); });
  document.querySelectorAll('[data-dl-lod]').forEach((b) => { b.onclick = () => downloadLod(b.dataset.dlLod); });
}
function viewLod(name) {
  const meshes = collectMeshes(model);
  if (name === 'orig') {
    // Restore original geometries (do NOT dispose the LOD geometry: it is
    // still referenced by lodData and must stay viewable/exportable).
    meshes.forEach((m) => { if (m.userData._origGeo) { m.geometry = m.userData._origGeo; delete m.userData._origGeo; } });
    viewingLod = null; setStatus('Đang xem lưới gốc.');
    return;
  }
  const lv = lodData[name];
  if (!lv) return;
  meshes.forEach((m) => {
    if (!m.userData._origGeo) m.userData._origGeo = m.geometry;
    const entry = lv.perMesh.find((e) => e.mesh === m);
    if (entry) m.geometry = entry.geometry;
  });
  viewingLod = name; setStatus(`Đang xem ${name} (${formatInt(lv.totalTris)} tris).`);
}
async function downloadLod(name) {
  const lv = lodData[name];
  if (!lv) return;
  const prev = viewingLod;
  viewLod(name);
  try {
    const out = await exportCurrentGLB();
    const blob = new Blob([out], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (fileRec.name || 'model').replace(/\.glb$/i, '') + `-${name}.glb`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStatus(`Đã tải ${name} (${formatBytes(blob.size)}).`);
  } finally { viewLod(prev || 'orig'); }
}
function collectTextures() {
  const seen = new Map();
  model.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m) return;
      ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'].forEach((slot) => {
        const tx = m[slot];
        if (tx && tx.image && !seen.has(tx.uuid)) {
          seen.set(tx.uuid, { texture: tx, slot, name: `${slot} · ${tx.image.width}×${tx.image.height}`,
            before: `${tx.image.width}×${tx.image.height}`, after: '—' });
        }
      });
    });
  });
  textureList = [...seen.values()];
}

// ---------- import / restore ----------
async function loadBuffer(name, buf) {
  fileRec = { name, sizeBytes: buf.byteLength };
  setStatus(`Đang đọc ${name} (${formatBytes(buf.byteLength)})…`);
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buf, '');
  model = gltf.scene;
  model.userData.animations = gltf.animations || [];
  origStats = computeStats(model, buf.byteLength);
  curStats = { ...origStats };
  doneSteps = [];
  stepResults = {};
  lodData = {};
  viewingLod = null;
  showModel();
  renderSteps(); renderSummary();
  setStatus(`Đã nhập ${name} — ${origStats.meshes} mesh, ${formatInt(origStats.triangles)} tris. Chạy Bước 1 Phân tích.`);
}
function init() {
  initThree();
  renderSteps(); renderSummary();
  $('btn-import').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (!/\.glb$/i.test(f.name)) { setStatus('Pipeline chỉ nhận file .glb (GLB tĩnh).'); return; }
    const buf = await f.arrayBuffer();
    await loadBuffer(f.name, buf);
    e.target.value = '';
  });
  $('btn-resume').onclick = async () => {
    const rec = await idbGet();
    if (!rec || !rec.bytes) { setStatus('Không có checkpoint nào trong IndexedDB.'); return; }
    await loadBuffer(rec.name, rec.bytes);
    doneSteps = rec.doneSteps || [];
    stepResults = rec.stepResults || {};
    renderSteps(); renderSummary();
    setStatus(`Đã khôi phục ${rec.name} từ checkpoint (${new Date(rec.updatedAt).toLocaleString('vi-VN')}) — các bước đã xong: ${doneSteps.join(', ') || 'chưa có'}.`);
  };
  $('btn-clear').onclick = async () => {
    await idbClear();
    fileRec = null; model = null; origStats = null; curStats = null; doneSteps = []; stepResults = {}; lodData = {};
    const old = scene.getObjectByName('__pipe_model');
    if (old) scene.remove(old);
    renderSteps(); renderSummary();
    setStatus('Đã xóa checkpoint IndexedDB và file hiện tại.');
  };
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-help').onclick = () => { alert('Nhập 1 file GLB rồi chạy lần lượt 6 bước. File được mang theo trong trang (IndexedDB), không cần nhập lại giữa các bước.'); };
  // Retopo keep + texture size selects are rendered inside step cards by
  // the HTML shell (static controls above the step list).
}
document.addEventListener('DOMContentLoaded', init);
