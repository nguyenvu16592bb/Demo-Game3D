// viewer-app.js — 3D Viewer tool (browser only), full layout per the observed
// 3dlabtools.com/vi/tools/3d-viewer (2026-11-29, no login, no upload).
// Viewer supports GLB · glTF · FBX ONLY — OBJ/STL are separate coming-soon
// tools and are NOT accepted here. Measure / Share-Embed buttons were NOT
// seen when no model is loaded, so they are not fabricated (see docs).
import * as THREE from 'three';
import { Viewer } from '../js/viewer.js';
import { loadCharacterFile } from '../js/import.js';

const $ = (id) => document.getElementById(id);
let viewer = null, model = null, stats = null, mixer = null;
let originalMaterials = new Map();
let history = [], historyIdx = -1; // model-position undo/redo
let noteCount = 0;
const DEFAULTS = { bg: '#1a1d24', fov: 45, key: 1.8, fill: 1.2, rim: 2.0, ambient: 0.5, temp: 6500, exposure: 1, fitMargin: 1.15 };

function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3500);
}
function tempToColor(k) {
  if (k < 4500) return '#ffb46b';
  if (k <= 7000) return '#ffffff';
  return '#cfe4ff';
}
function modelCenter() {
  if (!model) return new THREE.Vector3(0, 0.6, 0);
  return new THREE.Box3().setFromObject(model).getCenter(new THREE.Vector3());
}
function modelRadius() {
  if (!model) return 1;
  const s = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  return Math.max(s.x, s.y, s.z, 0.1);
}
function setCameraPreset(preset) {
  const c = modelCenter(), d = modelRadius() * 1.6 * parseFloat($('fit-margin').value || 1.15);
  const pos = {
    front: [c.x, c.y, c.z + d], back: [c.x, c.y, c.z - d],
    left: [c.x - d, c.y, c.z], right: [c.x + d, c.y, c.z],
    top: [c.x, c.y + d, c.z], bottom: [c.x, c.y - d, c.z],
    iso: [c.x + d * 0.8, c.y + d * 0.6, c.z + d * 0.8],
  }[preset] || [0, 1.2, 2.5];
  viewer.camera.position.set(...pos);
  viewer.controls.target.copy(c);
  viewer.controls.update();
}
function fitCamera() {
  const c = modelCenter(), d = modelRadius() * 1.6 * parseFloat($('fit-margin').value || 1.15);
  viewer.camera.position.set(c.x + d * 0.8, c.y + d * 0.5, c.z + d);
  viewer.controls.target.copy(c);
  viewer.controls.update();
}
function pushHistory() {
  if (!model) return;
  history = history.slice(0, historyIdx + 1);
  history.push(model.position.clone());
  historyIdx = history.length - 1;
  $('btn-undo').disabled = historyIdx <= 0;
  $('btn-redo').disabled = true;
}
function applyDisplayMode(mode) {
  if (!model) return;
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (mode === 'material') {
      if (originalMaterials.has(o.uuid)) o.material = originalMaterials.get(o.uuid);
      return;
    }
    if (!originalMaterials.has(o.uuid)) originalMaterials.set(o.uuid, o.material);
    if (mode === 'solid') o.material = new THREE.MeshStandardMaterial({ color: 0x888888 });
    else if (mode === 'normals') o.material = new THREE.MeshNormalMaterial();
    else if (mode === 'matcap') o.material = new THREE.MeshMatcapMaterial({ matcap: matcapTexture() });
    else if (mode === 'uv') o.material = new THREE.MeshBasicMaterial({ map: checkerTexture() });
  });
}
let _matcap = null, _checker = null;
function matcapTexture() {
  if (_matcap) return _matcap;
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(48, 48, 8, 64, 64, 90);
  grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.5, '#9aa0ae'); grad.addColorStop(1, '#222222');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  _matcap = new THREE.CanvasTexture(cv);
  return _matcap;
}
function checkerTexture() {
  if (_checker) return _checker;
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    g.fillStyle = (x + y) % 2 ? '#222' : '#fff';
    g.fillRect(x * 32, y * 32, 32, 32);
  }
  g.fillStyle = '#f00'; g.font = '20px sans-serif'; g.fillText('UV', 8, 24);
  _checker = new THREE.CanvasTexture(cv);
  _checker.wrapS = _checker.wrapT = THREE.RepeatWrapping;
  return _checker;
}
function renderModelPanel() {
  $('crumb').textContent = `Trình xem 3D / ${stats.name}`;
  $('model-empty').textContent = '';
  const tree = $('obj-tree');
  tree.innerHTML = '';
  const items = [];
  model.traverse((o) => { if (o.isMesh || o.isBone || o.isGroup) items.push(o); });
  for (const o of items.slice(0, 200)) {
    const li = document.createElement('li');
    li.textContent = `${o.type}: ${o.name || '(unnamed)'}`;
    li.style.cursor = 'pointer';
    li.onclick = () => {
      $('obj-info').innerHTML = `<b>${o.name || o.type}</b> — type ${o.type}<br>` +
        `position (${o.position.x.toFixed(2)}, ${o.position.y.toFixed(2)}, ${o.position.z.toFixed(2)})`;
      if (o.isMesh) {
        const box = new THREE.Box3().setFromObject(o);
        const s = box.getSize(new THREE.Vector3());
        $('obj-info').innerHTML += `<br>size ${s.x.toFixed(2)} × ${s.y.toFixed(2)} × ${s.z.toFixed(2)} m`;
      }
    };
    tree.appendChild(li);
  }
  // Animation strip
  const clips = stats.animations || [];
  $('anim-count').textContent = clips.length;
  if (!clips.length) {
    $('anim-list').textContent = 'Không có hoạt ảnh — Mô hình này không có đoạn hoạt ảnh nào.';
    $('anim-controls').innerHTML = '';
  } else {
    $('anim-list').textContent = '';
    $('anim-controls').innerHTML = '';
    mixer = new THREE.AnimationMixer(model);
    viewer.onTick = (dt) => mixer.update(dt);
    clips.forEach((c, i) => {
      const b = document.createElement('button');
      b.textContent = `▶ ${c.name} (${c.duration.toFixed(2)}s)`;
      b.onclick = () => {
        mixer.stopAllAction();
        const src = model.animations?.[i];
        if (src) mixer.clipAction(src).play();
      };
      $('anim-controls').appendChild(b);
    });
    const stop = document.createElement('button');
    stop.textContent = '■ Dừng';
    stop.onclick = () => mixer.stopAllAction();
    $('anim-controls').appendChild(stop);
  }
  for (const id of ['btn-save', 'btn-center', 'btn-ground', 'btn-reset-pos', 'btn-refresh-size', 'btn-download', 'btn-download2']) $(id).disabled = false;
}
function refreshSize() {
  if (!model) return;
  const s = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  const u = $('sel-unit').value;
  const f = u === 'cm' ? 100 : u === 'mm' ? 1000 : 1;
  $('size-info').textContent = `Kích thước: ${(s.x * f).toFixed(2)} × ${(s.y * f).toFixed(2)} × ${(s.z * f).toFixed(2)} ${u}`;
}

function init() {
  viewer = new Viewer($('viewport'));
  viewer.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // Extra lights beyond Viewer's default (key/fill/rim/ambient).
  const key = new THREE.DirectionalLight(0xffffff, DEFAULTS.key); key.position.set(2, 4, 3); key.castShadow = true;
  const fill = new THREE.DirectionalLight(0xffffff, DEFAULTS.fill); fill.position.set(-3, 2, -2);
  const rim = new THREE.DirectionalLight(0xffffff, DEFAULTS.rim); rim.position.set(0, 3, -4);
  const amb = new THREE.AmbientLight(0xffffff, DEFAULTS.ambient);
  viewer.scene.add(key, fill, rim, amb);
  viewer.keyLight = key; viewer.fillLight = fill; viewer.rimLight = rim; viewer.ambLight = amb;
  const bindLight = (id, valId, fn) => {
    $(id).oninput = (e) => { $(valId).textContent = e.target.value; fn(parseFloat(e.target.value)); };
  };
  bindLight('light-key', 'light-key-val', (v) => { key.intensity = v; });
  bindLight('light-fill', 'light-fill-val', (v) => { fill.intensity = v; });
  bindLight('light-rim', 'light-rim-val', (v) => { rim.intensity = v; });
  bindLight('light-ambient', 'light-ambient-val', (v) => { amb.intensity = v; });
  $('light-temp').oninput = (e) => {
    $('light-temp-val').textContent = e.target.value + 'K';
    key.color.set(tempToColor(parseInt(e.target.value)));
  };
  $('btn-adv-light').onclick = () => { $('adv-light').hidden = !$('adv-light').hidden; };
  $('col-key').oninput = (e) => key.color.set(e.target.value);
  $('col-fill').oninput = (e) => fill.color.set(e.target.value);
  $('col-rim').oninput = (e) => rim.color.set(e.target.value);

  // Import (GLB/glTF/FBX only)
  const doImport = () => $('file-input').click();
  $('btn-import').onclick = doImport;
  $('btn-import2').onclick = doImport;
  $('btn-upload').onclick = doImport;
  $('file-input').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const res = await loadCharacterFile(f);
      model = res.object; stats = res.stats;
      model.animations = res.animations;
      originalMaterials = new Map();
      viewer.setObject(model);
      $('empty-state').style.display = 'none';
      pushHistory();
      renderModelPanel();
      refreshSize();
    } catch (err) { toast('Không mở được file: ' + err.message); }
  });
  $('btn-my-models').onclick = () => toast('Please log in again — bản clone không làm login.');
  $('btn-save').onclick = () => {
    localStorage.setItem('demo3d-viewer-settings', JSON.stringify({ bg: viewer.scene.background, fov: viewer.camera.fov }));
    toast('Đã lưu cài đặt cảnh.');
  };
  $('btn-help').onclick = () => toast('Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển.');
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-close-panel').onclick = () => { const p = $('scene-panel'); p.style.display = p.style.display === 'none' ? '' : 'none'; };
  $('btn-lang').onclick = () => toast('Giao diện chính là tiếng Việt; bản EN đang làm dở.');

  // Camera presets + view mode
  document.querySelectorAll('[data-cam]').forEach((b) => { b.onclick = () => setCameraPreset(b.dataset.cam); });
  $('opt-autorotate').onchange = (e) => { viewer.controls.autoRotate = e.target.checked; };
  $('opt-grid').onchange = (e) => viewer.setGrid(e.target.checked);
  $('opt-axes').onchange = (e) => viewer.setAxes(e.target.checked);
  $('opt-shadows').onchange = (e) => {
    viewer.renderer.shadowMap.enabled = e.target.checked;
    key.castShadow = e.target.checked;
    if (model) model.traverse((o) => { if (o.isMesh) { o.castShadow = e.target.checked; o.receiveShadow = e.target.checked; } });
  };
  $('fov').oninput = (e) => { $('fov-val').textContent = e.target.value + '°'; viewer.camera.fov = parseInt(e.target.value); viewer.camera.updateProjectionMatrix(); };
  $('cam-near').onchange = (e) => { viewer.camera.near = parseFloat(e.target.value) || 0.01; viewer.camera.updateProjectionMatrix(); };
  $('cam-far').onchange = (e) => { viewer.camera.far = parseFloat(e.target.value) || 1000; viewer.camera.updateProjectionMatrix(); };
  $('cam-zoom').onchange = (e) => { viewer.camera.zoom = parseFloat(e.target.value) || 1; viewer.camera.updateProjectionMatrix(); };
  $('btn-reset-cam').onclick = () => viewer.resetCamera();

  // Background + theme + layout
  document.querySelectorAll('[data-bg]').forEach((b) => { b.onclick = () => { viewer.scene.background = new THREE.Color(b.dataset.bg); }; });
  $('bg-custom').oninput = (e) => { viewer.scene.background = new THREE.Color(e.target.value); };
  $('btn-reset-bg').onclick = () => { viewer.scene.background = new THREE.Color(DEFAULTS.bg); };
  $('sel-theme').onchange = (e) => {
    const v = e.target.value;
    const light = v === 'light' || (v === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
    document.body.classList.toggle('light', light);
  };
  $('btn-reset-layout').onclick = () => {
    viewer.resetCamera(); viewer.setGrid(true); viewer.setAxes(false);
    viewer.scene.background = new THREE.Color(DEFAULTS.bg);
    $('fov').value = 45; viewer.camera.fov = 45; viewer.camera.updateProjectionMatrix();
    toast('Đã đặt lại bố cục.');
  };

  // Scene settings / environment
  $('btn-scene-settings').onclick = () => { $('scene-settings').hidden = !$('scene-settings').hidden; };
  const ENVS = {
    studio: ['#1a1d24', 1.0], 'studio-bg': ['#2a2f3a', 1.0], 'japan-garden': ['#cfe8d0', 1.1],
    sunset: ['#ff9a5c', 1.2], beach: ['#bfe3f0', 1.2], 'mountain-sunrise': ['#ffd9a0', 1.1],
    room: ['#8a7a66', 0.9], 'white-room': ['#ffffff', 1.0],
  };
  document.querySelectorAll('[data-env]').forEach((b) => {
    b.onclick = () => {
      const [bg, ex] = ENVS[b.dataset.env];
      viewer.scene.background = new THREE.Color(bg);
      viewer.renderer.toneMappingExposure = ex;
      $('exposure').value = ex; $('exposure-val').textContent = ex.toFixed(2);
    };
  });
  $('btn-clear-env').onclick = () => { viewer.scene.background = new THREE.Color(DEFAULTS.bg); };
  $('env-bg-color').oninput = (e) => { viewer.scene.background = new THREE.Color(e.target.value); };
  $('env-color').oninput = (e) => { amb.color.set(e.target.value); };
  $('exposure').oninput = (e) => { $('exposure-val').textContent = parseFloat(e.target.value).toFixed(2); viewer.renderer.toneMappingExposure = parseFloat(e.target.value); };
  $('btn-reset-env').onclick = () => {
    viewer.scene.background = new THREE.Color(DEFAULTS.bg);
    viewer.renderer.toneMappingExposure = 1; $('exposure').value = 1; $('exposure-val').textContent = '1.00';
  };

  // Annotations (no-op when no model — as observed)
  const addNote = () => {
    if (!model) return; // observed: "Thêm chú thích" opens no panel when no model
    noteCount++;
    const c = modelCenter();
    const li = document.createElement('li');
    li.textContent = `Chú thích ${noteCount} — (${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)})`;
    const list = $('notes-list');
    if (noteCount === 1) list.innerHTML = '';
    list.appendChild(li);
  };
  $('btn-add-note').onclick = addNote;
  $('tb-add-note').onclick = addNote;

  // Bottom toolbar
  $('nav-mode').onchange = (e) => {
    viewer.controls.mouseButtons = e.target.value === 'Di chuyển'
      ? { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }
      : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  };
  $('tb-reset').onclick = () => viewer.resetCamera();
  $('tb-fit').onclick = fitCamera;
  $('tb-grid').onclick = (e) => { const v = !viewer.grid.visible; viewer.setGrid(v); e.target.classList.toggle('on', v); $('opt-grid').checked = v; };
  $('tb-autorotate').onclick = (e) => { const on = !viewer.controls.autoRotate; viewer.controls.autoRotate = on; e.target.classList.toggle('on', on); $('opt-autorotate').checked = on; };
  $('sel-display').onchange = (e) => applyDisplayMode(e.target.value);
  $('tb-screenshot').onclick = () => {
    viewer.renderer.render(viewer.scene, viewer.camera);
    viewer.renderer.domElement.toBlob((blob) => {
      if (!blob) { toast('Không chụp được ảnh.'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'screenshot.png'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
  };
  $('tb-fullscreen').onclick = () => {
    const el = $('viewport');
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  };

  // Model properties
  $('btn-center').onclick = () => {
    if (!model) return;
    const box = new THREE.Box3().setFromObject(model);
    const c = box.getCenter(new THREE.Vector3());
    model.position.x -= c.x; model.position.z -= c.z;
    pushHistory(); refreshSize();
  };
  $('btn-ground').onclick = () => {
    if (!model) return;
    const box = new THREE.Box3().setFromObject(model);
    model.position.y -= box.min.y;
    pushHistory(); refreshSize();
  };
  $('btn-reset-pos').onclick = () => {
    if (!model) return;
    model.position.set(0, 0, 0);
    pushHistory(); refreshSize();
  };
  $('btn-refresh-size').onclick = refreshSize;
  $('sel-unit').onchange = refreshSize;
  const downloadOriginal = () => {
    if (!stats?.originalFile) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(stats.originalFile);
    a.download = stats.originalFile.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('btn-download').onclick = downloadOriginal;
  $('btn-download2').onclick = downloadOriginal;

  // Undo / Redo (model position)
  $('btn-undo').onclick = () => {
    if (historyIdx <= 0) return;
    historyIdx--;
    model.position.copy(history[historyIdx]);
    $('btn-undo').disabled = historyIdx <= 0;
    $('btn-redo').disabled = false;
    refreshSize();
  };
  $('btn-redo').onclick = () => {
    if (historyIdx >= history.length - 1) return;
    historyIdx++;
    model.position.copy(history[historyIdx]);
    $('btn-redo').disabled = historyIdx >= history.length - 1;
    $('btn-undo').disabled = false;
    refreshSize();
  };
}
document.addEventListener('DOMContentLoaded', init);
