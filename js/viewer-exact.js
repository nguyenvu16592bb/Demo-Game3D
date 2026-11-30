// viewer-exact.js — Trình xem 3D "exact": re-implementation gốc theo giao diện
// đã lưu của 3DLabTools (xem docs/VIEWER-EXACT.md). VIẾT MỚI HOÀN TOÀN:
// không copy markup, CSS hay JS chunk nào từ file đã lưu; chỉ dùng nhãn,
// bố cục và token màu đã đọc làm tham chiếu. Three.js r160 qua CDN
// (importmap trong tools/3d-viewer.html), giống viewer hiện tại.
// File này KHÔNG import tĩnh 'three': phần thuần (helper) chạy được
// dưới Node cho test; phần trình duyệt dùng dynamic import() trong init.
// File cục bộ: import GLB/glTF/FBX chỉ trong trình duyệt, không rời máy.
// i18n: import tĩnh an toàn dưới Node (js/i18n.js không chạm DOM ở top-level).
import { t, applyI18n, getLang, setLang } from './i18n.js';
// Viewport scroll + auto-fit (2026-11-30): pure zoom-limit / fit-distance
// math — no three import, Node-safe like i18n.js (test/test-viewer-scroll-autofit.js).
import { fitDistanceForSphere, zoomLimitsFor, needsRefit } from './viewer-fit.js';

export const FOV_MIN = 20;
export const FOV_MAX = 120;
export const FOV_DEFAULT = 50;
export const EXPOSURE_MIN = 0.2;
export const EXPOSURE_MAX = 3;
export const EXPOSURE_DEFAULT = 1.0;
export const LIGHT_MIN = 0;
export const LIGHT_MAX = 5;
export const KEY_LIGHT_DEFAULT = 3.0;
export const CAM_NEAR_DEFAULT = 0.01;
export const CAM_FAR_DEFAULT = 1000;
export const FIT_MARGIN_DEFAULT = 1.15;
export const CAM_PRESETS = ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'];
export const ACCEPT_RE = /\.(glb|gltf|fbx)$/i;
export const ANIM_SPEEDS = [0.25, 0.5, 1, 1.5, 2];

export function clampFov(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return FOV_DEFAULT;
  return Math.min(FOV_MAX, Math.max(FOV_MIN, n));
}
export function clampExposure(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return EXPOSURE_DEFAULT;
  return Math.min(EXPOSURE_MAX, Math.max(EXPOSURE_MIN, n));
}
export function clampLight(v, max = LIGHT_MAX) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(LIGHT_MIN, n));
}
// Hướng camera cài sẵn (vector đơn vị, hệ Y-up). front = nhìn từ +Z.
export function cameraPresetDir(name) {
  const inv = 1 / Math.sqrt(3);
  switch (name) {
    case 'front': return { x: 0, y: 0, z: 1 };
    case 'back': return { x: 0, y: 0, z: -1 };
    case 'left': return { x: -1, y: 0, z: 0 };
    case 'right': return { x: 1, y: 0, z: 0 };
    case 'top': return { x: 0, y: 1, z: 0 };
    case 'bottom': return { x: 0, y: -1, z: 0 };
    case 'iso': return { x: inv, y: inv, z: inv };
    default: return { x: 0, y: 0, z: 1 };
  }
}
export function cameraPresetPosition(name, center, distance) {
  const d = cameraPresetDir(name);
  return { x: center.x + d.x * distance, y: center.y + d.y * distance, z: center.z + d.z * distance };
}
// Khoảng cách để vừa khít một vật kích thước `size` với FOV dọc (độ).
export function fitDistance(size, fovDeg, margin = FIT_MARGIN_DEFAULT) {
  const s = Math.max(Number(size) || 0.1, 0.1);
  const f = clampFov(fovDeg);
  return (s / 2) / Math.tan((f * Math.PI) / 360) * margin;
}
// Frustum cho camera trực giao bao vừa vật kích thước `size` (tỉ lệ khung hình aspect).
export function orthoFrustum(size, aspect) {
  const half = Math.max(Number(size) || 1, 0.1) / 2;
  const a = Number(aspect) || 1;
  return { left: -half * a, right: half * a, top: half, bottom: -half };
}
export function formatDuration(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}
// v: mét. Trả { value, label } theo đơn vị hiển thị.
export function formatSize(v, unit = 'm') {
  const n = Number(v) || 0;
  if (unit === 'cm') return { value: n * 100, label: `${(n * 100).toFixed(1)} cm` };
  if (unit === 'mm') return { value: n * 1000, label: `${Math.round(n * 1000)} mm` };
  return { value: n, label: `${n.toFixed(3)} m` };
}
export function countClips(animations) {
  return Array.isArray(animations) ? animations.length : 0;
}
export function acceptFile(name) {
  return typeof name === 'string' && ACCEPT_RE.test(name);
}
export function annotationLabel(n) {
  return `Chú thích ${Math.max(1, Math.round(Number(n) || 1))}`;
}
// Preset môi trường: màu nền phẳng + độ phơi sáng (xấp xỉ — chỉ đổi nền,
// không phải environment map thật; xem docs/VIEWER-EXACT.md).
export const ENV_PRESETS = {
  studio: { bg: '#080b0f', exposure: 1.0 },
  garden: { bg: '#16241c', exposure: 1.1 },
  sunset: { bg: '#2b1a12', exposure: 1.2 },
  beach: { bg: '#1e2a33', exposure: 1.1 },
  mountain: { bg: '#232030', exposure: 1.15 },
  room: { bg: '#1b1b1b', exposure: 1.0 },
  white: { bg: '#e8e8e8', exposure: 1.0 },
};
export function envPreset(name) {
  return ENV_PRESETS[name] || ENV_PRESETS.studio;
}
// Xấp xỉ màu ánh sáng từ nhiệt độ Kelvin (Tanner Helland). Trả '#rrggbb'.
export function kelvinToHex(kelvin) {
  const t = Math.min(10000, Math.max(3000, Number(kelvin) || 6500)) / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.4708025861 * Math.log(t) - 161.1195681661; }
  else { r = 329.698727446 * Math.pow(t - 60, -0.1332047592); g = 288.1221695283 * Math.pow(t - 60, -0.0755148492); }
  if (t >= 66) b = 255;
  else if (t <= 19) b = 0;
  else b = 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (x) => Math.max(0, Math.min(255, Math.round(x)));
  const h = (x) => c(x).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

// ---------- phần trình duyệt (dynamic import, không chạy dưới Node) ----------
const $ = (id) => document.getElementById(id);
let toastTimer = null;
function toast(msg) {
  const el = $('vx-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('vx-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('vx-show'), 2600);
}

async function initExact() {
  const viewport = $('vx-viewport');
  if (!viewport) return;
  let lang = getLang();
  let THREE, OrbitControls, GLTFLoader, FBXLoader;
  try {
    THREE = await import('three');
    ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
    ({ GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'));
    ({ FBXLoader } = await import('three/addons/loaders/FBXLoader.js'));
  } catch (e) {
    toast(t(lang, 'vxThreeFailed'));
    return;
  }

  const state = {
    model: null, file: null, animations: [], mixer: null, mixerAction: null,
    playing: false, selected: null, annotations: [], placingNote: false,
    viewMode: 'orbit', // orbit | first | third
    fov: FOV_DEFAULT, exposure: EXPOSURE_DEFAULT, bg: 'dark', shading: 'smooth',
    projection: 'persp', fitMargin: FIT_MARGIN_DEFAULT,
    fpYaw: 0, fpPitch: 0,
    zoomMin: 0, zoomMax: Infinity, // OrbitControls distance limits, set by applyZoomLimits()
  };
  const fmtNum = (n) => Number(n).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US');
  // Re-render every dynamic string after a language switch (static labels
  // go through applyI18n; model line / stats / size / notes / anim strip
  // are rebuilt here).
  function renderLanguage() {
    applyI18n(lang);
    const btn = $('vx-btn-lang');
    if (btn) btn.textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
    if (state.model && state.info) {
      const info = state.info;
      $('vx-model-empty').textContent = t(lang, 'vxModelLine', { name: info.name, meshes: info.meshes, tris: fmtNum(info.tris), verts: fmtNum(info.verts), joints: info.jointCount });
      $('vx-model-stats').textContent = t(lang, 'vxModelStats', { fmt: info.name.split('.').pop().toUpperCase(), kb: (info.sizeBytes / 1024).toFixed(1), rigged: info.skinnedMeshes > 0 ? t(lang, 'vxYes') : t(lang, 'vxNo') });
      updateSize();
    }
    renderNotes();
    if (state.animations.length) buildAnimStrip();
    else $('vx-anim-play').textContent = t(lang, 'vxPlay');
  }

  // ----- renderer / scene / cameras -----
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = state.exposure;
  renderer.shadowMap.enabled = true;
  renderer.domElement.style.position = 'absolute';
  renderer.domElement.style.inset = '0';
  viewport.insertBefore(renderer.domElement, viewport.firstChild);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x080b0f);
  const persp = new THREE.PerspectiveCamera(state.fov, 1, CAM_NEAR_DEFAULT, CAM_FAR_DEFAULT);
  persp.position.set(0, 1.2, 2.5);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, CAM_NEAR_DEFAULT, CAM_FAR_DEFAULT);
  ortho.position.copy(persp.position);
  let camera = persp;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 0.6, 0);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x333333, 0.5);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, KEY_LIGHT_DEFAULT);
  key.position.set(2, 4, 3);
  key.castShadow = true;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 1.2);
  fill.position.set(-3, 1, 2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 2.0);
  rim.position.set(0, 2, -4);
  scene.add(rim);
  const grid = new THREE.GridHelper(4, 20, 0x444444, 0x2a2a2a);
  scene.add(grid);
  const axes = new THREE.AxesHelper(1);
  axes.visible = false;
  scene.add(axes);
  let boxHelper = null;

  function resize() {
    const w = viewport.clientWidth || 300, h = viewport.clientHeight || 300;
    renderer.setSize(w, h);
    persp.aspect = w / h;
    persp.updateProjectionMatrix();
    const s = state.model ? modelSize() : 2;
    const fr = orthoFrustum(s, w / h);
    ortho.left = fr.left; ortho.right = fr.right; ortho.top = fr.top; ortho.bottom = fr.bottom;
    ortho.updateProjectionMatrix();
    // A narrower window can push a perspective-framed model out of view.
    refitIfNeeded();
  }
  window.addEventListener('resize', resize);
  function modelBox() {
    if (!state.model) return null;
    return new THREE.Box3().setFromObject(state.model);
  }
  function modelSize() {
    const box = modelBox();
    if (!box) return 1;
    const s = box.getSize(new THREE.Vector3());
    return Math.max(s.x, s.y, s.z, 0.1);
  }
  function modelCenter() {
    const box = modelBox();
    return box ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0.6, 0);
  }
  // Bounding sphere of the current model (2026-11-30): the fit distance
  // and zoom limits are computed from the SPHERE, not maxDim, so a narrow
  // canvas (480x737, aspect 0.65) frames the model too — the old
  // fitDistance(size, fov) used the vertical FOV only, and the 1.8 m FBX
  // overflowed at import (head + feet cut off).
  function modelSphere() {
    if (!state.model) return null;
    const box = modelBox();
    if (!box || box.isEmpty()) return { center: new THREE.Vector3(0, 0.6, 0), radius: 0.5 };
    const s = box.getBoundingSphere(new THREE.Sphere());
    return { center: s.center, radius: Math.max(s.radius, 0.05) };
  }
  function modelFitDistance() {
    const sp = modelSphere();
    if (!sp) return 0;
    return fitDistanceForSphere(sp.radius, state.fov, persp.aspect, state.fitMargin);
  }
  // (Re)bound the zoom range to the current model: min keeps the camera
  // outside the inner half of the bounding sphere (it can never enter the
  // mesh), max keeps the model at >= ~9 deg angular size (never a dot).
  // Called from fitModel() and whenever the FOV changes (see fov input).
  function applyZoomLimits() {
    const sp = modelSphere();
    if (!sp) return;
    const fit = fitDistanceForSphere(sp.radius, state.fov, persp.aspect, state.fitMargin);
    const { min, max } = zoomLimitsFor(sp.radius, fit);
    controls.minDistance = min;
    controls.maxDistance = max;
    state.zoomMin = min;
    state.zoomMax = max;
    persp.near = Math.max(0.001, min * 0.02);
    persp.far = Math.max(1000, max * 4);
    persp.updateProjectionMatrix();
  }
  // Pull the camera back just enough to frame the whole model — only ever
  // zooms OUT. Called on resize (perspective mode only; ortho re-frames
  // via its frustum in resize()).
  function refitIfNeeded() {
    if (!state.model || camera !== persp) return;
    const fit = modelFitDistance();
    if (!fit) return;
    const dist = camera.position.distanceTo(controls.target);
    if (!needsRefit(dist, fit)) return;
    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-8) dir.set(0.577, 0.577, 0.577);
    dir.normalize();
    camera.position.copy(controls.target).addScaledVector(dir, fit);
    controls.update();
  }
  function applyCamera(preset) {
    const c = modelCenter();
    const d = modelFitDistance() || fitDistance(modelSize(), state.fov, state.fitMargin);
    const p = cameraPresetPosition(preset, { x: c.x, y: c.y, z: c.z }, d);
    camera.position.set(p.x, p.y, p.z);
    controls.target.copy(c);
    controls.update();
  }
  function fitModel() {
    if (!state.model) return;
    const s = modelSize();
    const w = viewport.clientWidth || 300, h = viewport.clientHeight || 300;
    const fr = orthoFrustum(s * state.fitMargin, w / h);
    ortho.left = fr.left; ortho.right = fr.right; ortho.top = fr.top; ortho.bottom = fr.bottom;
    ortho.updateProjectionMatrix();
    applyCamera('iso');
    applyZoomLimits();
  }
  function setActiveCamera(next) {
    camera = next;
    controls.object = next;
    controls.update();
  }
  function setProjection(proj) {
    state.projection = proj;
    document.querySelectorAll('#vx-projection .vx-btn').forEach((b) =>
      b.classList.toggle('vx-on', b.dataset.vxProj === proj));
    if (proj === 'ortho') {
      const w = viewport.clientWidth || 300, h = viewport.clientHeight || 300;
      const fr = orthoFrustum(modelSize() * state.fitMargin, w / h);
      ortho.left = fr.left; ortho.right = fr.right; ortho.top = fr.top; ortho.bottom = fr.bottom;
      ortho.position.copy(persp.position);
      ortho.updateProjectionMatrix();
      setActiveCamera(ortho);
    } else {
      persp.position.copy(ortho.position);
      setActiveCamera(persp);
    }
    $('vx-fov').disabled = proj === 'ortho';
  }
  function setShading(mode) {
    state.shading = mode;
    document.querySelectorAll('#vx-shading .vx-btn').forEach((b) =>
      b.classList.toggle('vx-on', b.dataset.vxShading === mode));
    if (!state.model) return;
    state.model.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        m.wireframe = mode === 'wire';
        m.flatShading = mode === 'flat';
        m.needsUpdate = true;
      }
    });
  }
  function setBackground(mode) {
    state.bg = mode;
    document.querySelectorAll('#vx-bg .vx-btn').forEach((b) =>
      b.classList.toggle('vx-on', b.dataset.vxBg === mode));
    if (mode === 'transparent') {
      scene.background = null;
      renderer.setClearColor(0x000000, 0);
    } else if (mode === 'light') {
      scene.background = new THREE.Color(0xe8e8e8);
      renderer.setClearColor(0xe8e8e8, 1);
    } else {
      scene.background = new THREE.Color(0x080b0f);
      renderer.setClearColor(0x080b0f, 1);
    }
    const custom = $('vx-bg-color');
    if (custom) custom.value = mode === 'light' ? '#e8e8e8' : '#080b0f';
  }
  function setExposure(v) {
    state.exposure = clampExposure(v);
    renderer.toneMappingExposure = state.exposure;
    $('vx-exposure').value = state.exposure;
    $('vx-exposure-val').textContent = state.exposure.toFixed(1);
    $('vx-env-exposure').value = state.exposure;
    $('vx-env-exposure-val').textContent = state.exposure.toFixed(1);
  }
  function setControlsEnabled(hasModel) {
    document.querySelectorAll('[data-needs-model]').forEach((el) => { el.disabled = !hasModel; });
    $('vx-anim-play').disabled = !hasModel || state.animations.length === 0;
    $('vx-anim-time').disabled = !hasModel || state.animations.length === 0;
    $('vx-anim-speed').disabled = !hasModel || state.animations.length === 0;
  }
  function setStatus(text, hasModel) {
    const el = $('vx-status');
    el.textContent = text;
    el.classList.toggle('has-model', !!hasModel);
  }

  // ----- import -----
  function analyzeModel(obj, file) {
    let meshes = 0, skinned = 0, tris = 0, verts = 0;
    const bones = [];
    obj.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        if (o.isSkinnedMesh) skinned++;
        const g = o.geometry;
        if (g && g.attributes.position) {
          verts += g.attributes.position.count;
          tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
        }
      }
      if (o.isBone) bones.push(o.name);
    });
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    return {
      name: file.name, sizeBytes: file.size, meshes, skinnedMeshes: skinned,
      tris: Math.round(tris), verts, bones, jointCount: bones.length,
      size: { x: size.x, y: size.y, z: size.z }, minY: box.min.y,
    };
  }
  async function loadFile(file) {
    if (!acceptFile(file.name)) {
      toast(t(lang, 'vxOnlyFiles'));
      return;
    }
    const buf = await file.arrayBuffer();
    let obj, animations = [];
    try {
      if (/\.(glb|gltf)$/i.test(file.name)) {
        const res = await new GLTFLoader().parseAsync(buf, '');
        obj = res.scene;
        animations = res.animations || [];
      } else {
        obj = new FBXLoader().parse(buf, '');
        animations = obj.animations || [];
      }
    } catch (e) {
      toast(t(lang, 'vxReadFailed', { msg: e && e.message ? e.message : e }));
      return;
    }
    obj.updateMatrixWorld(true);
    if (state.model) {
      scene.remove(state.model);
      if (state.mixer) { state.mixer.stopAllAction(); state.mixer = null; }
    }
    state.model = obj;
    state.file = file;
    state.animations = animations;
    state.selected = null;
    state.annotations = [];
    renderNotes();
    scene.add(obj);
    const info = analyzeModel(obj, file);
    state.info = info;
    $('vx-empty').style.display = 'none';
    setStatus(file.name, true);
    setControlsEnabled(true);
    $('vx-btn-save').disabled = false;
    $('vx-model-empty').textContent = t(lang, 'vxModelLine', { name: file.name, meshes: info.meshes, tris: fmtNum(info.tris), verts: fmtNum(info.verts), joints: info.jointCount });
    $('vx-model-stats').textContent = t(lang, 'vxModelStats', { fmt: file.name.split('.').pop().toUpperCase(), kb: (file.size / 1024).toFixed(1), rigged: info.skinnedMeshes > 0 ? t(lang, 'vxYes') : t(lang, 'vxNo') });
    updateSize();
    buildTree();
    buildAnimStrip();
    fitModel();
    resize();
    toast(t(lang, 'vxLoaded', { name: file.name }));
  }
  function updateSize() {
    const el = $('vx-size-info');
    if (!state.model || !state.info) { el.textContent = t(lang, 'vxNoSize'); return; }
    const unit = $('vx-unit').value;
    const s = state.info.size;
    el.textContent = t(lang, 'vxSizeLine', { w: formatSize(s.x, unit).label, h: formatSize(s.y, unit).label, d: formatSize(s.z, unit).label });
  }
  function centerModel() {
    if (!state.model) return;
    const box = modelBox();
    const c = box.getCenter(new THREE.Vector3());
    state.model.position.x -= c.x;
    state.model.position.z -= c.z;
    state.model.updateMatrixWorld(true);
    updateSize();
    toast(t(lang, 'vxCentered'));
  }
  function groundModel() {
    if (!state.model) return;
    const box = modelBox();
    state.model.position.y -= box.min.y;
    state.model.updateMatrixWorld(true);
    updateSize();
    toast(t(lang, 'vxGrounded'));
  }

  // ----- scene tree + properties -----
  function buildTree() {
    const ul = $('vx-obj-tree');
    ul.innerHTML = '';
    if (!state.model) return;
    const walk = (obj, parentEl, depth) => {
      const li = document.createElement('li');
      li.style.paddingLeft = `${8 + depth * 14}px`;
      const label = document.createElement('span');
      label.className = 'vx-grow';
      label.textContent = `${obj.name || t(lang, 'vxUnnamed')} · ${obj.type}`;
      li.appendChild(label);
      li.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectObject(obj, li);
      });
      parentEl.appendChild(li);
      for (const child of obj.children) walk(child, parentEl, depth + 1);
    };
    for (const child of state.model.children) walk(child, ul, 0);
  }
  function selectObject(obj, li) {
    state.selected = obj;
    document.querySelectorAll('#vx-obj-tree li').forEach((x) => x.classList.remove('vx-selected'));
    if (li) li.classList.add('vx-selected');
    if (boxHelper) { scene.remove(boxHelper); boxHelper = null; }
    boxHelper = new THREE.BoxHelper(obj, 0x29c9e7);
    scene.add(boxHelper);
    const info = $('vx-obj-info');
    const p = obj.position, r = obj.rotation, s = obj.scale;
    let extra = '';
    if (obj.isMesh && obj.geometry && obj.geometry.attributes.position) {
      const pos = obj.geometry.attributes.position;
      const tri = (obj.geometry.index ? obj.geometry.index.count : pos.count) / 3;
      extra = `<p class="vx-muted vx-small">${t(lang, 'vxObjGeo', { tris: fmtNum(Math.round(tri)), verts: fmtNum(pos.count) })}</p>`;
    }
    info.innerHTML = `<p><b>${obj.name || t(lang, 'vxUnnamed')}</b> — ${obj.type}</p>` +
      `<p class="vx-muted vx-small">${t(lang, 'vxObjTransform', { px: p.x.toFixed(2), py: p.y.toFixed(2), pz: p.z.toFixed(2), rx: THREE.MathUtils.radToDeg(r.x).toFixed(0), ry: THREE.MathUtils.radToDeg(r.y).toFixed(0), rz: THREE.MathUtils.radToDeg(r.z).toFixed(0), sx: s.x.toFixed(2), sy: s.y.toFixed(2), sz: s.z.toFixed(2) })}</p>${extra}`;
  }

  // ----- annotations -----
  function makeNoteSprite(n) {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const ctx = cv.getContext('2d');
    ctx.beginPath(); ctx.arc(32, 32, 26, 0, Math.PI * 2);
    ctx.fillStyle = '#29c9e7'; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = '#0b1020'; ctx.stroke();
    ctx.fillStyle = '#0b1020'; ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(n), 32, 34);
    const tex = new THREE.CanvasTexture(cv);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    sp.scale.set(0.12, 0.12, 1);
    return sp;
  }
  function renderNotes() {
    const ul = $('vx-notes-list');
    ul.innerHTML = '';
    if (state.annotations.length === 0) {
      const li = document.createElement('li');
      li.className = 'vx-muted';
      li.textContent = t(lang, 'vxNoNotes');
      ul.appendChild(li);
      return;
    }
    state.annotations.forEach((a, i) => {
      const li = document.createElement('li');
      const chip = document.createElement('span');
      chip.className = 'vx-chip';
      chip.textContent = String(i + 1);
      const label = document.createElement('span');
      label.className = 'vx-grow';
      // NOTE: annotationLabel() stays VI (pinned by test-viewer-exact.js);
      // the UI label goes through t() so EN mode shows English.
      label.textContent = t(lang, 'vxNoteLabel', { n: i + 1 });
      const del = document.createElement('button');
      del.className = 'vx-btn-icon';
      del.textContent = '×';
      del.title = t(lang, 'vxDelNote');
      del.addEventListener('click', (ev) => {
        ev.stopPropagation();
        scene.remove(a.sprite);
        state.annotations.splice(i, 1);
        renderNotes();
      });
      li.appendChild(chip); li.appendChild(label); li.appendChild(del);
      li.addEventListener('click', () => {
        controls.target.set(a.point.x, a.point.y, a.point.z);
        controls.update();
      });
      ul.appendChild(li);
    });
  }
  const raycaster = new THREE.Raycaster();
  function placeNoteAt(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const nd = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(nd, camera);
    let point = null;
    if (state.model) {
      const hits = raycaster.intersectObject(state.model, true);
      if (hits.length) point = hits[0].point.clone();
    }
    if (!point) point = controls.target.clone();
    const sprite = makeNoteSprite(state.annotations.length + 1);
    sprite.position.copy(point);
    scene.add(sprite);
    state.annotations.push({ point, sprite });
    state.placingNote = false;
    $('vx-btn-add-note').textContent = '+';
    renderNotes();
    toast(t(lang, 'vxNoteAdded', { label: t(lang, 'vxNoteLabel', { n: state.annotations.length }) }));
  }

  // ----- animation strip -----
  function buildAnimStrip() {
    const list = $('vx-anim-list');
    const ctrls = $('vx-anim-controls');
    const empty = $('vx-anim-empty');
    const detail = $('vx-anim-empty-detail');
    $('vx-anim-count').textContent = String(countClips(state.animations));
    list.innerHTML = '';
    if (state.animations.length === 0) {
      empty.hidden = false; detail.hidden = false;
      list.hidden = true; ctrls.hidden = true;
      return;
    }
    empty.hidden = true; detail.hidden = true;
    list.hidden = false; ctrls.hidden = false;
    state.mixer = new THREE.AnimationMixer(state.model);
    state.animations.forEach((clip, i) => {
      const b = document.createElement('button');
      b.className = 'vx-btn vx-anim-clip' + (i === 0 ? ' vx-on' : '');
      b.textContent = `${clip.name || t(lang, 'vxUnnamed')} · ${formatDuration(clip.duration)}`;
      b.addEventListener('click', () => {
        list.querySelectorAll('.vx-anim-clip').forEach((x) => x.classList.remove('vx-on'));
        b.classList.add('vx-on');
        playClip(i);
      });
      list.appendChild(b);
    });
    playClip(0, false);
  }
  function playClip(i, autoplay = true) {
    if (!state.mixer || !state.animations[i]) return;
    if (state.mixerAction) state.mixerAction.stop();
    const clip = state.animations[i];
    state.mixerAction = state.mixer.clipAction(clip);
    state.mixerAction.loop = $('vx-anim-loop').checked ? THREE.LoopRepeat : THREE.LoopOnce;
    state.mixerAction.clampWhenFinished = true;
    state.mixer.timeScale = Number($('vx-anim-speed').value) || 1;
    state.clipDuration = clip.duration;
    $('vx-anim-time').max = String(clip.duration);
    $('vx-anim-time').value = '0';
    updateAnimTimeLabel(0);
    state.playing = autoplay;
    $('vx-anim-play').textContent = autoplay ? t(lang, 'vxPause') : t(lang, 'vxPlay');
    state.mixerAction.play();
    state.mixerAction.paused = !autoplay;
  }
  function updateAnimTimeLabel(t) {
    const d = state.clipDuration || 0;
    $('vx-anim-time-val').textContent = `${formatDuration(t)} / ${formatDuration(d)}`;
  }

  // ----- view modes: orbit / first person / third person -----
  function setViewMode(mode) {
    state.viewMode = mode;
    const isFirst = mode === 'first';
    controls.enabled = !isFirst;
    if (isFirst && state.model) {
      const c = modelCenter();
      const s = modelSize();
      camera.position.set(c.x, c.y + s * 0.35, c.z + s * 0.9);
      state.fpYaw = 0; state.fpPitch = 0;
      camera.rotation.order = 'YXZ';
      camera.rotation.set(0, 0, 0); // nhìn thẳng -Z về phía mô hình
      toast(t(lang, 'vxFirstPersonHint'));
    } else if (mode === 'third') {
      applyCamera('iso');
      toast(t(lang, 'vxThirdPersonHint'));
    } else {
      controls.update();
    }
  }
  let fpDrag = null;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (state.viewMode === 'first') fpDrag = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointermove', (e) => {
    if (!fpDrag || state.viewMode !== 'first') return;
    const dx = e.clientX - fpDrag.x, dy = e.clientY - fpDrag.y;
    fpDrag = { x: e.clientX, y: e.clientY };
    state.fpYaw -= dx * 0.005;
    state.fpPitch = Math.max(-1.5, Math.min(1.5, state.fpPitch - dy * 0.005));
    camera.rotation.order = 'YXZ';
    camera.rotation.y = state.fpYaw;
    camera.rotation.x = state.fpPitch;
  });
  window.addEventListener('pointerup', () => { fpDrag = null; });
  renderer.domElement.addEventListener('wheel', (e) => {
    if (state.viewMode !== 'first') return;
    e.preventDefault();
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const next = camera.position.clone().addScaledVector(dir, -Math.sign(e.deltaY) * 0.1);
    if (state.model) {
      // First-person steps are fixed 0.1 m and were unbounded — clamp the
      // move to the zoom range so the camera can neither enter the mesh
      // nor walk away from the model.
      const c = modelCenter();
      const dist = next.distanceTo(c);
      const min = state.zoomMin || 0.05;
      const max = state.zoomMax || Infinity;
      if (dist < min || dist > max) return;
    }
    camera.position.copy(next);
  }, { passive: false });

  // ----- wiring -----
  const fileInput = $('vx-file-input');
  const doImport = () => fileInput.click();
  $('vx-btn-import').addEventListener('click', doImport);
  $('vx-btn-import2').addEventListener('click', doImport);
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) loadFile(fileInput.files[0]);
    fileInput.value = '';
  });
  viewport.addEventListener('dragover', (e) => { e.preventDefault(); viewport.classList.add('vx-dragging'); });
  viewport.addEventListener('dragleave', () => viewport.classList.remove('vx-dragging'));
  viewport.addEventListener('drop', (e) => {
    e.preventDefault();
    viewport.classList.remove('vx-dragging');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });
  renderer.domElement.addEventListener('click', (e) => {
    if (!state.placingNote) return;
    placeNoteAt(e.clientX, e.clientY);
  });

  const openWhat = () => { const d = $('vx-what-dialog'); if (d && d.showModal) d.showModal(); };
  $('vx-btn-help').addEventListener('click', openWhat);
  $('vx-btn-what').addEventListener('click', openWhat);
  $('vx-what-close').addEventListener('click', () => $('vx-what-dialog').close());
  $('vx-btn-my-models').addEventListener('click', () => toast(t(lang, 'vxLoginAgain')));
  $('vx-btn-resources').addEventListener('click', () => toast(t(lang, 'vxLoginAgain')));
  $('vx-btn-account').addEventListener('click', () => toast(t(lang, 'vxNeedLogin')));
  $('vx-btn-upload').addEventListener('click', () => toast(t(lang, 'vxNeedLoginUpload')));
  $('vx-btn-save').addEventListener('click', () => toast(t(lang, 'vxNeedLoginSave')));
  $('vx-btn-lang').addEventListener('click', () => { lang = setLang(lang === 'vi' ? 'en' : 'vi'); renderLanguage(); });

  document.querySelectorAll('#vx-cam-presets .vx-btn').forEach((b) =>
    b.addEventListener('click', () => { if (state.model) applyCamera(b.dataset.vxCam); }));
  $('vx-btn-fit').addEventListener('click', fitModel);
  $('vx-btn-fit-sel').addEventListener('click', () => {
    if (state.selected) {
      const box = new THREE.Box3().setFromObject(state.selected);
      const c = box.getCenter(new THREE.Vector3());
      controls.target.copy(c);
      controls.update();
    } else fitModel();
  });
  $('vx-opt-autorotate').addEventListener('change', (e) => { controls.autoRotate = e.target.checked; controls.autoRotateSpeed = 1.5; });
  $('vx-opt-grid').addEventListener('change', (e) => { grid.visible = e.target.checked; });
  $('vx-opt-axes').addEventListener('change', (e) => { axes.visible = e.target.checked; });
  $('vx-opt-shadows').addEventListener('change', (e) => {
    key.castShadow = e.target.checked;
    renderer.shadowMap.enabled = e.target.checked;
  });
  document.querySelectorAll('#vx-projection .vx-btn').forEach((b) =>
    b.addEventListener('click', () => setProjection(b.dataset.vxProj)));
  $('vx-fov').addEventListener('input', (e) => {
    state.fov = clampFov(e.target.value);
    $('vx-fov-val').textContent = `${state.fov}°`;
    persp.fov = state.fov;
    persp.updateProjectionMatrix();
    // A narrower FOV needs a longer fit distance — re-derive the zoom
    // limits and pull back if the model no longer fits.
    applyZoomLimits();
    refitIfNeeded();
  });
  $('vx-cam-near').addEventListener('change', (e) => {
    const v = Math.max(0.001, Number(e.target.value) || CAM_NEAR_DEFAULT);
    persp.near = v; ortho.near = v;
    persp.updateProjectionMatrix(); ortho.updateProjectionMatrix();
  });
  $('vx-cam-far').addEventListener('change', (e) => {
    const v = Math.max(10, Number(e.target.value) || CAM_FAR_DEFAULT);
    persp.far = v; ortho.far = v;
    persp.updateProjectionMatrix(); ortho.updateProjectionMatrix();
  });
  $('vx-cam-zoom').addEventListener('change', (e) => {
    const v = Math.min(100, Math.max(0.01, Number(e.target.value) || 1));
    camera.zoom = v;
    camera.updateProjectionMatrix();
  });
  $('vx-fit-margin').addEventListener('change', (e) => {
    state.fitMargin = Math.min(3, Math.max(1, Number(e.target.value) || FIT_MARGIN_DEFAULT));
    applyZoomLimits();
    refitIfNeeded();
  });
  document.querySelectorAll('#vx-shading .vx-btn').forEach((b) =>
    b.addEventListener('click', () => setShading(b.dataset.vxShading)));
  document.querySelectorAll('#vx-bg .vx-btn').forEach((b) =>
    b.addEventListener('click', () => setBackground(b.dataset.vxBg)));
  $('vx-exposure').addEventListener('input', (e) => setExposure(e.target.value));
  $('vx-key-light').addEventListener('input', (e) => {
    key.intensity = clampLight(e.target.value);
    $('vx-key-light-val').textContent = key.intensity.toFixed(1);
  });
  $('vx-fill-light').addEventListener('input', (e) => {
    fill.intensity = clampLight(e.target.value);
    $('vx-fill-light-val').textContent = fill.intensity.toFixed(1);
  });
  $('vx-rim-light').addEventListener('input', (e) => {
    rim.intensity = clampLight(e.target.value);
    $('vx-rim-light-val').textContent = rim.intensity.toFixed(1);
  });
  $('vx-ambient-light').addEventListener('input', (e) => {
    hemi.intensity = clampLight(e.target.value, 2);
    $('vx-ambient-light-val').textContent = hemi.intensity.toFixed(1);
  });
  $('vx-temp').addEventListener('input', (e) => {
    const hex = kelvinToHex(e.target.value);
    key.color.set(hex); fill.color.set(hex); rim.color.set(hex);
    $('vx-temp-val').textContent = `${e.target.value}K`;
  });
  $('vx-btn-add-note').addEventListener('click', () => {
    if (!state.model) return;
    state.placingNote = !state.placingNote;
    $('vx-btn-add-note').textContent = state.placingNote ? '✓' : '+';
    toast(state.placingNote ? t(lang, 'vxPlaceNoteHint') : t(lang, 'vxPlaceNoteCancel'));
  });
  $('vx-btn-center').addEventListener('click', centerModel);
  $('vx-btn-ground').addEventListener('click', groundModel);
  $('vx-unit').addEventListener('change', updateSize);
  $('vx-btn-download').addEventListener('click', () => {
    if (!state.file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(state.file);
    a.download = state.file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('vx-nav-mode').addEventListener('change', (e) => {
    const m = e.target.value;
    controls.mouseButtons = {
      LEFT: m === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: m === 'pan' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
    };
    if (m === 'zoom') controls.enableZoom = true;
  });
  $('vx-tb-first').addEventListener('click', () => setViewMode('first'));
  $('vx-tb-third').addEventListener('click', () => setViewMode('third'));
  $('vx-tb-screenshot').addEventListener('click', () => {
    renderer.render(scene, camera);
    renderer.domElement.toBlob((blob) => {
      if (!blob) { toast(t(lang, 'vxScreenshotFail')); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (state.file ? state.file.name.replace(/\.[^.]+$/, '') : 'model') + '-screenshot.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast(t(lang, 'vxScreenshotDone'));
    }, 'image/png');
  });
  $('vx-tb-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (viewport.requestFullscreen) viewport.requestFullscreen();
  });
  $('vx-btn-scene-settings').addEventListener('click', () => {
    $('vx-scene-popover').hidden = !$('vx-scene-popover').hidden;
  });
  $('vx-env-close').addEventListener('click', () => { $('vx-scene-popover').hidden = true; });
  document.querySelectorAll('#vx-env-presets .vx-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const p = envPreset(b.dataset.vxEnv);
      setBackground('dark');
      scene.background = new THREE.Color(p.bg);
      renderer.setClearColor(p.bg, 1);
      setExposure(p.exposure);
      $('vx-bg-color').value = p.bg;
    }));
  $('vx-bg-color').addEventListener('input', (e) => {
    scene.background = new THREE.Color(e.target.value);
    renderer.setClearColor(e.target.value, 1);
  });
  $('vx-env-exposure').addEventListener('input', (e) => setExposure(e.target.value));

  $('vx-anim-play').addEventListener('click', () => {
    if (!state.mixerAction) return;
    state.playing = !state.playing;
    state.mixerAction.paused = !state.playing;
    $('vx-anim-play').textContent = state.playing ? t(lang, 'vxPause') : t(lang, 'vxPlay');
  });
  $('vx-anim-time').addEventListener('input', (e) => {
    if (!state.mixerAction) return;
    state.mixerAction.paused = true;
    state.playing = false;
    $('vx-anim-play').textContent = t(lang, 'vxPlay');
    state.mixer.setTime(Number(e.target.value));
    updateAnimTimeLabel(Number(e.target.value));
  });
  $('vx-anim-loop').addEventListener('change', (e) => {
    if (state.mixerAction) state.mixerAction.loop = e.target.checked ? THREE.LoopRepeat : THREE.LoopOnce;
  });
  $('vx-anim-speed').addEventListener('change', (e) => {
    if (state.mixer) state.mixer.timeScale = Number(e.target.value) || 1;
  });

  // ----- render loop -----
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    controls.update();
    if (state.mixer && state.playing) {
      state.mixer.update(dt);
      const t = state.mixerAction ? state.mixerAction.time : 0;
      $('vx-anim-time').value = String(t);
      updateAnimTimeLabel(t);
    }
    renderer.render(scene, camera);
  });
  resize();
  setControlsEnabled(false);
  renderLanguage();
  // Debug/test hook (read-only): browser tests measure camera distance and
  // zoom limits the same way __demo3dViewer does on animation.html.
  window.__viewerExact = {
    get state() { return { ...state, model: !!state.model }; },
    get camera() { return camera; },
    get controls() { return controls; },
    get model() { return state.model; },
    fitModel, applyZoomLimits, refitIfNeeded,
  };
}

if (typeof document !== 'undefined' && document.getElementById('vx-viewport')) {
  initExact().catch((e) => {
    const el = document.getElementById('vx-toast');
    if (el) { el.textContent = t(getLang(), 'vxInitError', { msg: e && e.message ? e.message : e }); el.classList.add('vx-show'); }
  });
}
