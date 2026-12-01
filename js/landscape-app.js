// landscape-app.js — Landscape Studio app (browser only).
// Builds a procedural 3D landscape from js/landscape-core.js and renders it
// with three.js (OrbitControls). Live parameter editing, 5 presets, water,
// trees, time-of-day lighting, PNG snapshot + GLB export (GLTFExporter).
// Long generation runs through js/autogen-progress.js (real % + Cancel).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { PRESETS, PRESET_IDS, presetParams, generateHeightfield, colorize, buildTerrainGeometry, placeTrees, formatBytes } from './landscape-core.js';
import { wireAutoGenBar, runSteps } from './autogen-progress.js';

const $ = (id) => document.getElementById(id);
const els = {};
['preset','seed','size','height','water','trees','treecount','timeofday','wireframe','autorotate',
 'btn-generate','btn-png','btn-glb','btn-reset-cam','btn-random-seed','status','stats','bar-wrap',
 'viewport','height-val','water-val','trees-val','time-val','limit-note'].forEach((id) => { els[id] = $(id); });

let renderer, scene, camera, controls, terrainMesh, waterMesh, treeGroup, sunLight, hemi;
let params = presetParams('hills');
let current = null; // { heights, size, stats, trees, geo }
let generating = false;

const STR = {
  vi: { ready: 'Sẵn sàng', generating: 'Đang tạo cảnh quan…', done: 'Đã tạo xong', noScene: 'Chưa có cảnh quan — bấm “Tạo cảnh quan”.', exported: 'Đã xuất file', needScene: 'Tạo cảnh quan trước đã.' },
  en: { ready: 'Ready', generating: 'Generating landscape…', done: 'Done', noScene: 'No landscape yet — press “Generate landscape”.', exported: 'File exported', needScene: 'Generate a landscape first.' },
};
let lang = 'vi';
const t = (k) => (STR[lang] && STR[lang][k]) || STR.vi[k];

function initThree() {
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  els.viewport.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5e0);
  scene.fog = new THREE.Fog(0x87b5e0, 120, 320);
  camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1000);
  camera.position.set(55, 42, 75);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 4, 0);
  controls.enableDamping = true;
  hemi = new THREE.HemisphereLight(0xbfd9ff, 0x3d5a3a, 0.9);
  scene.add(hemi);
  sunLight = new THREE.DirectionalLight(0xfff2d0, 1.6);
  sunLight.position.set(60, 90, 30);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  scene.add(sunLight);
  scene.add(new THREE.AmbientLight(0xffffff, 0.15));
  const resize = () => {
    const w = els.viewport.clientWidth || 300, h = els.viewport.clientHeight || 320;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(els.viewport);
  window.addEventListener('resize', resize);
  resize();
  const loop = () => { requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
  loop();
}

function applyTimeOfDay() {
  const v = parseFloat(els.timeofday.value); // 0..24
  els['time-val'].textContent = `${v.toFixed(0)}:00`;
  const day = Math.max(0, Math.sin(((v - 6) / 12) * Math.PI)); // 0 night .. 1 noon
  const warm = v < 9 || v > 16;
  scene.background.setHSL(0.58, 0.55, 0.25 + day * 0.45);
  scene.fog.color.copy(scene.background);
  sunLight.intensity = 0.15 + day * 1.6;
  sunLight.color.setHex(warm ? 0xffb36b : 0xfff2d0);
  const ang = ((v - 6) / 12) * Math.PI;
  sunLight.position.set(Math.cos(ang) * 90, Math.max(8, Math.sin(ang) * 90 + 10), 40);
  hemi.intensity = 0.25 + day * 0.7;
}

function buildSceneFromCurrent() {
  if (terrainMesh) { scene.remove(terrainMesh); terrainMesh.geometry.dispose(); terrainMesh.material.dispose(); }
  if (waterMesh) { scene.remove(waterMesh); waterMesh.geometry.dispose(); waterMesh.material.dispose(); }
  if (treeGroup) { scene.remove(treeGroup); }
  const { heights, size, stats, trees } = current;
  const geo = buildTerrainGeometry(heights, size, params.worldSize);
  const colors = colorize(heights, size, params, stats);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(geo.positions, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setIndex(new THREE.BufferAttribute(geo.indices, 1));
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: false, wireframe: els.wireframe.checked });
  terrainMesh = new THREE.Mesh(g, mat);
  terrainMesh.receiveShadow = true; terrainMesh.castShadow = true;
  scene.add(terrainMesh);
  const wgeo = new THREE.PlaneGeometry(params.worldSize, params.worldSize, 1, 1);
  const wmat = new THREE.MeshStandardMaterial({ color: 0x2f7fc4, transparent: true, opacity: 0.75, roughness: 0.15, metalness: 0.1 });
  waterMesh = new THREE.Mesh(wgeo, wmat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = params.waterLevel;
  scene.add(waterMesh);
  // Trees: one shared trunk + foliage geometry, instanced meshes.
  treeGroup = new THREE.Group();
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 2.2, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 });
  const leafGeo = new THREE.ConeGeometry(1.5, 4.2, 8);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f6b2a, roughness: 1 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, trees.length));
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, Math.max(1, trees.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  trees.forEach((tr, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), tr.rot);
    sc.setScalar(tr.scale); pos.set(tr.x, tr.y + 1.1 * tr.scale, tr.z);
    m.compose(pos, q, sc); trunks.setMatrixAt(i, m);
    pos.set(tr.x, tr.y + (2.2 + 2.1) * tr.scale, tr.z);
    m.compose(pos, q, sc); leaves.setMatrixAt(i, m);
  });
  trunks.castShadow = true; leaves.castShadow = true;
  treeGroup.add(trunks); treeGroup.add(leaves);
  scene.add(treeGroup);
  const tris = geo.triangles + trees.length * (6 + 8);
  els.stats.innerHTML = `Đỉnh: <b>${geo.vertices.toLocaleString('vi-VN')}</b> · Tam giác địa hình: <b>${geo.triangles.toLocaleString('vi-VN')}</b> · Cây: <b>${trees.length}</b> · Cao độ: <b>${stats.min.toFixed(1)} … ${stats.max.toFixed(1)} m</b> (trung bình ${stats.mean.toFixed(1)} m) · Mực nước: <b>${params.waterLevel.toFixed(1)} m</b> · Tổng tam giác ≈ <b>${tris.toLocaleString('vi-VN')}</b>`;
  els.status.textContent = t('done');
}

async function generateSequential() {
  if (generating) return;
  generating = true;
  els['btn-generate'].disabled = true;
  els.status.textContent = t('generating');
  const { bar, signal } = wireAutoGenBar(els['bar-wrap'], { label: 'Tạo cảnh quan' });
  const size = parseInt(els.size.value, 10);
  const p = { ...params, size, seed: parseInt(els.seed.value, 10) || 0,
    heightScale: parseFloat(els.height.value), waterLevel: parseFloat(els.water.value),
    treeDensity: parseFloat(els.trees.value), treeCount: parseInt(els.treecount.value, 10),
    baseFreq: PRESETS[params.preset].baseFreq, octaves: PRESETS[params.preset].octaves };
  let hf = null, trees = [];
  const result = await runSteps([
    { label: 'Sinh địa hình (noise fBm)', run: async ({ progress }) => {
      hf = generateHeightfield(p, (done, n) => progress(done / n, `Hàng ${done}/${n}`));
      return hf;
    } },
    { label: 'Đặt cây theo độ dốc / cao độ', run: async ({ progress }) => {
      await new Promise((r) => setTimeout(r, 0));
      if (signal.aborted) return [];
      trees = placeTrees(hf.heights, size, p);
      progress(1);
      return trees;
    } },
  ], { bar, signal });
  if (!result.cancelled && hf) {
    params = p;
    current = { heights: hf.heights, size, stats: { min: hf.min, max: hf.max, mean: hf.mean }, trees };
    buildSceneFromCurrent();
  } else if (result.cancelled) {
    els.status.textContent = 'Đã hủy — giữ cảnh quan cũ.';
  }
  generating = false;
  els['btn-generate'].disabled = false;
}

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function exportPNG() {
  if (!current) { els.status.textContent = t('needScene'); return; }
  renderer.render(scene, camera);
  renderer.domElement.toBlob((blob) => {
    if (!blob) { els.status.textContent = 'Xuất ảnh thất bại (canvas trống).'; return; }
    download(`landscape-${params.preset}-${params.seed}.png`, blob);
    els.status.textContent = `${t('exported')}: PNG ${formatBytes(blob.size)}.`;
  }, 'image/png');
}

async function exportGLB() {
  if (!current) { els.status.textContent = t('needScene'); return; }
  els.status.textContent = 'Đang xuất GLB…';
  const { bar, signal } = wireAutoGenBar(els['bar-wrap'], { label: 'Xuất GLB' });
  const result = await runSteps([
    { label: 'Chuẩn bị scene xuất (địa hình + nước + cây)', run: async ({ progress }) => { progress(1); return true; } },
    { label: 'GLTFExporter.parseAsync', run: async ({ progress }) => {
      if (signal.aborted) return null;
      const exp = new GLTFExporter();
      const out = await exp.parseAsync(scene, { binary: true });
      progress(1);
      return out;
    } },
  ], { bar, signal });
  if (result.cancelled || !result.results[1]) { els.status.textContent = 'Đã hủy xuất GLB.'; return; }
  const buf = result.results[1];
  const blob = new Blob([buf], { type: 'model/gltf-binary' });
  download(`landscape-${params.preset}-${params.seed}.glb`, blob);
  els.status.textContent = `${t('exported')}: GLB ${formatBytes(blob.size)} (địa hình + nước + cây, tĩnh, không animation).`;
}

function syncLabels() {
  els['height-val'].textContent = `${parseFloat(els.height.value).toFixed(0)} m`;
  els['water-val'].textContent = `${parseFloat(els.water.value).toFixed(1)} m`;
  els['trees-val'].textContent = `${Math.round(parseFloat(els.trees.value) * 100)}%`;
}
function applyPreset(id) {
  params = presetParams(id);
  els.height.value = params.heightScale;
  els.water.value = params.waterLevel;
  els.trees.value = params.treeDensity;
  syncLabels();
}
function init() {
  initThree();
  applyTimeOfDay();
  // Preset buttons
  document.querySelectorAll('[data-preset]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('[data-preset]').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      applyPreset(b.dataset.preset);
      generateSequential();
    };
  });
  els['btn-generate'].onclick = generateSequential;
  els['btn-png'].onclick = exportPNG;
  els['btn-glb'].onclick = exportGLB;
  els['btn-reset-cam'].onclick = () => { camera.position.set(55, 42, 75); controls.target.set(0, 4, 0); };
  els['btn-random-seed'].onclick = () => { els.seed.value = String(Math.floor(Math.random() * 1000000)); generateSequential(); };
  els.timeofday.oninput = applyTimeOfDay;
  els.wireframe.onchange = () => { if (terrainMesh) terrainMesh.material.wireframe = els.wireframe.checked; };
  els.autorotate.onchange = () => { controls.autoRotate = els.autorotate.checked; controls.autoRotateSpeed = 0.8; };
  ['height', 'water', 'trees'].forEach((id) => els[id].addEventListener('input', syncLabels));
  // Live regen (debounced) when a parameter slider changes.
  let timer = null;
  ['height', 'water', 'trees', 'treecount', 'size'].forEach((id) => {
    els[id].addEventListener('change', () => { clearTimeout(timer); timer = setTimeout(generateSequential, 250); });
  });
  els.seed.addEventListener('change', () => { clearTimeout(timer); timer = setTimeout(generateSequential, 250); });
  document.querySelector('[data-preset="hills"]').classList.add('on');
  syncLabels();
  const helpBtn = document.getElementById('btn-help');
  const whatBtn = document.getElementById('btn-what');
  const whatBox = document.getElementById('what-box');
  if (whatBtn && whatBox) whatBtn.onclick = () => whatBox.classList.toggle('open');
  if (helpBtn) helpBtn.onclick = () => { if (whatBox) whatBox.classList.toggle('open'); };
  els.status.textContent = t('noScene');
  generateSequential();
}
document.addEventListener('DOMContentLoaded', init);
