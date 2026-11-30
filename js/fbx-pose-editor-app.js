// fbx-pose-editor-app.js — FBX Pose Editor browser app (browser only for
// the 3D part). Chỉ chỉnh TƯ THẾ khớp (pose) của nhân vật trong file FBX rồi
// xuất GLB — không rig lại, không sửa rig/mapping, không sửa hình học.
//
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists
// and loads three.js r160 / OrbitControls / FBXLoader / GLTFExporter via
// dynamic import (importmap in tools/fbx-pose-editor.html, y hệt mẫu
// tools/gltf-viewer.html dòng 8-11).
//
// Tái dùng (import, không viết lại, không sửa file gốc):
//   - js/rigbiendang.js: DEFORM_DEG (= 15°) + detectDeformation — ngưỡng
//     cảnh báo biến dạng đo thật 2026-11-30. CHỈ đọc hằng số/hàm, không sửa.
//   - js/fbx-viewer-app.js: parseFBXHeader/isFBX, buildBoneTree,
//     flattenBoneTree, formatBytes, formatNumber, computeFitDistance.
//   - js/autogen-progress.js (dynamic import): wireAutoGenBar + runSteps —
//     thanh loading % + tên bước + Hủy thật cho nút nạp file / xuất GLB.
//
// Xuất GLB, không xuất FBX: trình duyệt không có FBX writer — GLTFExporter
// của three.js chỉ xuất glTF/GLB. Tư thế đã chỉnh được "nướng" vào transform
// của xương trong file GLB xuất ra (skinned mesh + skeleton được giữ).
// Preset pose chỉ lưu trong sessionStorage của trang này (không lên server,
// mất khi đóng tab nếu dùng sessionStorage — đúng theo yêu cầu "lưu trong
// session").

import { DEFORM_DEG, detectDeformation } from './rigbiendang.js';
import {
  parseFBXHeader, isFBX, buildBoneTree, flattenBoneTree,
  formatBytes, formatNumber, computeFitDistance,
} from './fbx-viewer-app.js';

export { DEFORM_DEG, detectDeformation, parseFBXHeader, isFBX, buildBoneTree, flattenBoneTree, formatBytes, formatNumber, computeFitDistance };

// ---------- giới hạn góc ----------
// Slider xoay mỗi trục: ±60°. Đủ cho chỉnh tư thế (gập khuỷu/gối, xoay vai,
// nghiêng đầu...) nhưng chặn góc cực đoan tự làm gãy khớp. Ngưỡng CẢNH BÁO
// biến dạng là DEFORM_DEG = 15° lệch so với tư thế gốc (đo thật, xem
// js/rigbiendang.js) — vượt ngưỡng thì báo đỏ, không chặn (người dùng có
// thể cố tình tạo tư thế cực đoan, nhưng phải thấy cảnh báo).
export const SLIDER_LIMIT_DEG = 60;

// ---------- toán góc thuần (độ) ----------

export function wrapDeg(d) {
  if (!Number.isFinite(d)) return 0;
  let v = d % 360;
  if (v > 180) v -= 360;
  if (v < -180) v += 360;
  return v;
}

// Kẹp góc về [-limit, +limit] (mặc định ±60°).
export function clampAngleDeg(v, limit = SLIDER_LIMIT_DEG) {
  if (!Number.isFinite(v)) return 0;
  const lim = Number.isFinite(limit) && limit > 0 ? limit : SLIDER_LIMIT_DEG;
  return Math.max(-lim, Math.min(lim, v));
}

// Độ lệch (độ) giữa 2 bộ góc Euler [x,y,z] (độ): chuẩn của vector hiệu
// các trục đã wrap về [-180,180]. Lệch đúng 1 trục 70° -> 70°; lệch 3 trục
// 10° mỗi trục -> 17,3°. Cùng chuẩn với poseAngleDeg trong rigbiendang.js.
export function eulerDeviationDeg(a, b) {
  const av = Array.isArray(a) ? a : [a?.x ?? 0, a?.y ?? 0, a?.z ?? 0];
  const bv = Array.isArray(b) ? b : [b?.x ?? 0, b?.y ?? 0, b?.z ?? 0];
  const dx = wrapDeg((av[0] || 0) - (bv[0] || 0));
  const dy = wrapDeg((av[1] || 0) - (bv[1] || 0));
  const dz = wrapDeg((av[2] || 0) - (bv[2] || 0));
  return Math.hypot(dx, dy, dz);
}

// Chuẩn hoá 1 offset pose về {x,y,z} độ, đã kẹp ±SLIDER_LIMIT_DEG.
// Trả null khi đầu vào không phải số/obj hợp lệ.
export function normalizeOffset(v) {
  if (v == null) return null;
  let x, y, z;
  if (Array.isArray(v)) {
    if (v.length < 3) return null;
    [x, y, z] = v;
  } else if (typeof v === 'object') {
    ({ x, y, z } = v);
  } else {
    return null;
  }
  if (![x, y, z].every(Number.isFinite)) return null;
  return { x: clampAngleDeg(x), y: clampAngleDeg(y), z: clampAngleDeg(z) };
}

export function isZeroOffset(o) {
  const n = normalizeOffset(o);
  return !!n && n.x === 0 && n.y === 0 && n.z === 0;
}

// ---------- độ lệch tư thế hiện tại so với gốc ----------
// current/rest: Map hoặc object { boneName: [x,y,z] độ } (Euler XYZ).
// Trả { maxDeg, changedCount, overThreshold: [{name, deg}], perBone }.
// overThreshold dùng đúng DEFORM_DEG import từ rigbiendang.js.
function toEulerArray(v) {
  if (v == null) return null;
  let x, y, z;
  if (Array.isArray(v)) {
    if (v.length < 3) return null;
    [x, y, z] = v;
  } else if (typeof v === 'object') {
    ({ x, y, z } = v);
  } else {
    return null;
  }
  if (![x, y, z].every(Number.isFinite)) return null;
  return [x, y, z];
}

export function poseDeviation(current, rest) {
  const entries = current instanceof Map ? [...current.entries()]
    : (current && typeof current === 'object' ? Object.entries(current) : []);
  const getRest = (name) => (rest instanceof Map ? rest.get(name) : rest?.[name]);
  const perBone = [];
  let maxDeg = 0;
  let changedCount = 0;
  for (const [name, curVal] of entries) {
    const restVal = getRest(name);
    if (restVal == null) continue;
    // Đo lệch KHÔNG kẹp ±60°: hàm này đo tư thế thật (vd. clip 70°),
    // kẹp chỉ áp cho offset do slider người dùng nhập (normalizeOffset).
    const cur = toEulerArray(curVal);
    const rst = toEulerArray(restVal);
    if (!cur || !rst) continue;
    const deg = eulerDeviationDeg(cur, rst);
    if (deg > 0.001) changedCount++;
    if (deg > maxDeg) maxDeg = deg;
    perBone.push({ name: String(name), deg: Math.round(deg * 100) / 100 });
  }
  perBone.sort((a, b) => b.deg - a.deg);
  return {
    maxDeg: Math.round(maxDeg * 100) / 100,
    changedCount,
    overThreshold: perBone.filter((p) => p.deg > DEFORM_DEG),
    perBone,
  };
}

// ---------- preset pose (lưu trong session) ----------

export const POSE_PRESET_SESSION_KEY = 'fbx-pose-editor-presets-v1';
export const PRESET_NAME_MAX = 60;

// Tên preset: bỏ khoảng trắng thừa, 1..60 ký tự, không chứa ký tự điều
// khiển. Trả tên đã làm sạch, hoặc null khi không hợp lệ.
export function sanitizePresetName(name) {
  if (typeof name !== 'string') return null;
  const clean = name.trim().replace(/[\u0000-\u001f\u007f]+/g, '').replace(/\s+/g, ' ');
  if (!clean || clean.length > PRESET_NAME_MAX) return null;
  return clean;
}

// offsets: Map/object { boneName: {x,y,z} độ }. Chỉ giữ xương có offset
// khác 0 (preset gọn, nạp lại không chạm xương chưa chỉnh). Trả object
// { name, savedAt, offsets } hoặc null khi tên/chưa có gì để lưu.
export function serializePreset(name, offsets) {
  const cleanName = sanitizePresetName(name);
  if (!cleanName) return null;
  const entries = offsets instanceof Map ? [...offsets.entries()]
    : (offsets && typeof offsets === 'object' ? Object.entries(offsets) : []);
  const kept = {};
  for (const [bone, v] of entries) {
    const n = normalizeOffset(v);
    if (n && !isZeroOffset(n)) kept[String(bone)] = n;
  }
  if (!Object.keys(kept).length) return null;
  return { name: cleanName, savedAt: Date.now(), offsets: kept };
}

// Ngược lại: kiểm tra 1 object preset đã parse. Trả preset đã chuẩn hoá
// (offset đã kẹp ±60°) hoặc null khi sai định dạng.
export function parsePreset(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cleanName = sanitizePresetName(raw.name);
  if (!cleanName) return null;
  if (!raw.offsets || typeof raw.offsets !== 'object' || Array.isArray(raw.offsets)) return null;
  const kept = {};
  for (const [bone, v] of Object.entries(raw.offsets)) {
    const n = normalizeOffset(v);
    if (n && !isZeroOffset(n)) kept[String(bone)] = n;
  }
  if (!Object.keys(kept).length) return null;
  return {
    name: cleanName,
    savedAt: Number.isFinite(raw.savedAt) ? raw.savedAt : Date.now(),
    offsets: kept,
  };
}

function readPresetStore() {
  try {
    if (typeof sessionStorage === 'undefined') return {};
    const raw = sessionStorage.getItem(POSE_PRESET_SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      const p = parsePreset(v);
      if (p) out[k] = p;
    }
    return out;
  } catch { return {}; }
}

function writePresetStore(store) {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    sessionStorage.setItem(POSE_PRESET_SESSION_KEY, JSON.stringify(store));
    return true;
  } catch { return false; }
}

// Lưu (ghi đè nếu trùng tên). Trả preset đã lưu, hoặc null khi không lưu được.
export function savePresetToSession(name, offsets) {
  const preset = serializePreset(name, offsets);
  if (!preset) return null;
  const store = readPresetStore();
  store[preset.name] = preset;
  return writePresetStore(store) ? preset : null;
}

export function listPresetsFromSession() {
  return Object.values(readPresetStore())
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

export function loadPresetFromSession(name) {
  const cleanName = sanitizePresetName(name);
  if (!cleanName) return null;
  return readPresetStore()[cleanName] || null;
}

export function deletePresetFromSession(name) {
  const cleanName = sanitizePresetName(name);
  if (!cleanName) return false;
  const store = readPresetStore();
  if (!(cleanName in store)) return false;
  delete store[cleanName];
  return writePresetStore(store);
}

// Tên file GLB xuất: "<tên fbx gốc>-pose.glb", ký tự lạ -> "_".
export function poseExportFileName(fbxName) {
  const base = String(fbxName || 'fbx-pose')
    .replace(/\.fbx$/i, '')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'fbx-pose';
  return `${base}-pose.glb`;
}

// ---------- browser app (guarded: never runs under Node) ----------
if (typeof document !== 'undefined') {
  initApp().catch((err) => {
    const t = document.getElementById('toast');
    if (t) { t.textContent = 'Lỗi: ' + err.message; t.classList.add('show'); }
    console.error(err);
  });
}

async function initApp() {
  const THREE = await import('three');
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { wireAutoGenBar, runSteps } = await import('./autogen-progress.js');

  const $ = (id) => document.getElementById(id);
  const toast = (msg) => {
    const t = $('toast');
    t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 4000);
  };

  // ----- renderer / scene -----
  const viewport = $('viewport');
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  viewport.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101218);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 2000);
  camera.position.set(2.5, 1.6, 3.2);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 0.9, 0);
  const grid = new THREE.GridHelper(10, 20, 0x4f8cff, 0x333845);
  scene.add(grid);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x88aaff, 0.8);
  fill.position.set(-4, 3, -4);
  scene.add(fill);

  // ----- state -----
  let model = null;
  let boneObjects = []; // THREE.Bone[]
  let boneByName = new Map();
  let restQuats = new Map(); // name -> THREE.Quaternion (tư thế gốc của file)
  let restEulerDeg = new Map(); // name -> {x,y,z} độ (để đo lệch bằng detectDeformation)
  let offsets = new Map(); // name -> {x,y,z} độ offset so với gốc
  let boneMarkers = [];
  let skeletonHelper = null;
  let modelBox = null;
  let selectedBoneName = null;
  let selectedMarker = null;
  let currentFileName = '';
  let clock = new THREE.Clock();

  const eulerDegOf = (bone) => ({
    x: THREE.MathUtils.radToDeg(bone.rotation.x),
    y: THREE.MathUtils.radToDeg(bone.rotation.y),
    z: THREE.MathUtils.radToDeg(bone.rotation.z),
  });

  // Áp offset (độ) lên 1 xương: quaternion = rest * Euler(offset, XYZ).
  // Chỉ xoay, không động tới position/scale/rig — đúng "chỉ chỉnh POSE".
  function applyOffsetToBone(bone) {
    const rest = restQuats.get(bone.name);
    if (!rest) return;
    const o = offsets.get(bone.name) || { x: 0, y: 0, z: 0 };
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(o.x),
      THREE.MathUtils.degToRad(o.y),
      THREE.MathUtils.degToRad(o.z),
      'XYZ',
    ));
    bone.quaternion.copy(rest).multiply(q);
    bone.updateMatrixWorld(true);
  }

  function applyAllOffsets() {
    for (const b of boneObjects) applyOffsetToBone(b);
  }

  // Độ lệch hiện tại so với gốc — đo bằng detectDeformation của
  // rigbiendang.js (ngưỡng DEFORM_DEG = 15°) trên Euler độ thực tế.
  function currentDeviation() {
    const current = {};
    const rest = {};
    for (const b of boneObjects) {
      current[b.name] = eulerDegOf(b);
      rest[b.name] = restEulerDeg.get(b.name) || { x: 0, y: 0, z: 0 };
    }
    return detectDeformation({ current, rest, eulerUnit: 'deg' });
  }

  function updateDeviationPanel() {
    const det = currentDeviation();
    const changed = [...offsets.values()].filter((o) => !isZeroOffset(o)).length;
    $('dev-max').textContent = `${det.maxDeg.toFixed(1)}°`;
    $('dev-changed').textContent = `${changed} / ${boneObjects.length} xương đã chỉnh`;
    $('dev-threshold').textContent = `Ngưỡng cảnh báo biến dạng: ${DEFORM_DEG}° (js/rigbiendang.js)`;
    const warn = $('dev-warn');
    if (!model) {
      warn.hidden = true;
      $('dev-list').innerHTML = '<p class="muted">Nạp file FBX để đo độ lệch tư thế.</p>';
      return;
    }
    if (det.deformed && det.joints.length) {
      warn.hidden = false;
      warn.textContent = `⚠ Cảnh báo: ${det.joints.length} khớp lệch vượt ${DEFORM_DEG}° so với tư thế gốc — tư thế có thể biến dạng: ` +
        det.joints.slice(0, 5).map((j) => `${j.name} ${j.deg}°`).join(', ') +
        (det.joints.length > 5 ? ` (+${det.joints.length - 5} khớp nữa)` : '');
    } else {
      warn.hidden = true;
    }
    $('dev-list').innerHTML = det.maxDeg > 0
      ? `<p class="muted">Khớp lệch nhiều nhất: ${det.joints.length ? det.joints.map((j) => `${j.name} ${j.deg}°`).join(', ') : 'chưa khớp nào vượt ngưỡng ' + DEFORM_DEG + '°'}. Lệch lớn nhất ${det.maxDeg.toFixed(1)}°.</p>`
      : '<p class="muted">Tư thế đang ở tư thế gốc của file (chưa chỉnh).</p>';
  }

  const sizeViewport = () => {
    const w = viewport.clientWidth || 800;
    const h = viewport.clientHeight || 420;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  sizeViewport();
  new ResizeObserver(() => { sizeViewport(); if (model) fitCamera(false); }).observe(viewport);

  function fitCamera(resetDirection = true) {
    if (!model || !modelBox) return;
    const center = modelBox.getCenter(new THREE.Vector3());
    const size = modelBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const dist = computeFitDistance(maxDim, camera.fov, 1.25);
    const dir = resetDirection
      ? new THREE.Vector3(1, 0.55, 1).normalize()
      : camera.position.clone().sub(controls.target).normalize();
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.near = Math.max(0.01, dist / 1000);
    camera.far = Math.max(100, dist * 100);
    camera.updateProjectionMatrix();
    controls.target.copy(center);
    controls.update();
  }

  // ----- bone tree -----
  function renderBoneTree() {
    const flat = boneObjects.map((b) => {
      let parentBone = null;
      let p = b.parent;
      while (p) { if (p.isBone) { parentBone = p; break; } p = p.parent; }
      return { name: b.name || '(không tên)', parentName: parentBone ? parentBone.name : null };
    });
    const tree = buildBoneTree(flat);
    const rows = flattenBoneTree(tree);
    $('bone-count').textContent = `${rows.length} xương · bấm một xương để chọn (highlight trên viewport) rồi kéo trượt xoay.`;
    const ul = $('bone-tree');
    ul.innerHTML = '';
    for (const r of rows) {
      const li = document.createElement('li');
      li.textContent = r.name;
      li.style.paddingLeft = `${6 + r.depth * 14}px`;
      li.dataset.boneName = r.name;
      li.dataset.searchText = r.name.toLowerCase();
      li.addEventListener('click', () => selectBone(r.name));
      ul.appendChild(li);
    }
    $('bone-search').disabled = false;
    $('bone-search').value = '';
  }

  $('bone-search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#bone-tree li').forEach((li) => {
      li.classList.toggle('hidden-by-search', !!q && !li.dataset.searchText.includes(q));
    });
  });

  // ----- sliders -----
  const axes = ['x', 'y', 'z'];
  const axisLabel = { x: 'Xoay X', y: 'Xoay Y', z: 'Xoay Z' };

  function syncSliders() {
    const o = (selectedBoneName && offsets.get(selectedBoneName)) || { x: 0, y: 0, z: 0 };
    for (const ax of axes) {
      const slider = $(`rot-${ax}`);
      const out = $(`rot-${ax}-val`);
      slider.value = String(o[ax]);
      out.textContent = `${Number(o[ax]).toFixed(1)}°`;
      slider.disabled = !selectedBoneName;
    }
    $('bone-selected-name').textContent = selectedBoneName || 'Chưa chọn xương nào';
    $('btn-reset-bone').disabled = !selectedBoneName;
  }

  for (const ax of axes) {
    $(`rot-${ax}`).addEventListener('input', (e) => {
      if (!selectedBoneName) return;
      const bone = boneByName.get(selectedBoneName);
      if (!bone) return;
      const o = { ...(offsets.get(selectedBoneName) || { x: 0, y: 0, z: 0 }) };
      o[ax] = clampAngleDeg(parseFloat(e.target.value));
      offsets.set(selectedBoneName, o);
      applyOffsetToBone(bone);
      $(`rot-${ax}-val`).textContent = `${o[ax].toFixed(1)}°`;
      updateDeviationPanel();
    });
  }

  function selectBone(name) {
    document.querySelectorAll('#bone-tree li').forEach((li) => li.classList.toggle('selected', li.dataset.boneName === name));
    if (selectedMarker) {
      selectedMarker.material.color.set(0x4f8cff);
      selectedMarker.scale.setScalar(selectedMarker.userData.baseScale || 1);
      selectedMarker = null;
    }
    const bone = boneByName.get(name);
    if (!bone) { selectedBoneName = null; syncSliders(); return; }
    selectedBoneName = name;
    const marker = boneMarkers.find((m) => m.userData.boneName === name);
    if (marker) {
      marker.material = marker.material.clone();
      marker.material.color.set(0xf08c00);
      marker.scale.setScalar((marker.userData.baseScale || 1) * 2);
      selectedMarker = marker;
    }
    syncSliders();
  }

  $('btn-reset-bone').addEventListener('click', () => {
    if (!selectedBoneName) return;
    const bone = boneByName.get(selectedBoneName);
    offsets.set(selectedBoneName, { x: 0, y: 0, z: 0 });
    if (bone) applyOffsetToBone(bone);
    syncSliders();
    updateDeviationPanel();
    toast(`Đã đặt lại xương ${selectedBoneName} về tư thế gốc.`);
  });

  $('btn-reset-all').addEventListener('click', () => {
    offsets.clear();
    applyAllOffsets();
    syncSliders();
    updateDeviationPanel();
    toast('Đã đặt lại toàn bộ tư thế về tư thế gốc của file.');
  });

  // ----- presets (session) -----
  function refreshPresetSelect() {
    const sel = $('preset-select');
    const prev = sel.value;
    sel.innerHTML = '<option value="">— Chọn preset đã lưu —</option>';
    for (const p of listPresetsFromSession()) {
      const opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = `${p.name} (${Object.keys(p.offsets).length} xương)`;
      sel.appendChild(opt);
    }
    if (prev) sel.value = prev;
    $('btn-preset-load').disabled = !sel.value;
    $('btn-preset-delete').disabled = !sel.value;
  }

  $('preset-select').addEventListener('change', (e) => {
    $('btn-preset-load').disabled = !e.target.value;
    $('btn-preset-delete').disabled = !e.target.value;
  });

  $('btn-preset-save').addEventListener('click', () => {
    if (!model) { toast('Chưa có mô hình — nạp file FBX trước.'); return; }
    const name = $('preset-name').value;
    const preset = savePresetToSession(name, offsets);
    if (!preset) {
      toast('Không lưu được: đặt tên preset (1–60 ký tự) và chỉnh ít nhất 1 xương khác 0°.');
      return;
    }
    $('preset-name').value = '';
    refreshPresetSelect();
    $('preset-select').value = preset.name;
    $('btn-preset-load').disabled = false;
    $('btn-preset-delete').disabled = false;
    toast(`Đã lưu preset “${preset.name}” (${Object.keys(preset.offsets).length} xương) trong session này.`);
  });

  $('btn-preset-load').addEventListener('click', () => {
    const name = $('preset-select').value;
    if (!name) return;
    if (!model) { toast('Chưa có mô hình — nạp file FBX trước rồi nạp preset.'); return; }
    const preset = loadPresetFromSession(name);
    if (!preset) { toast('Không tìm thấy preset này trong session.'); refreshPresetSelect(); return; }
    offsets.clear();
    let applied = 0;
    let skipped = 0;
    for (const [boneName, o] of Object.entries(preset.offsets)) {
      const bone = boneByName.get(boneName);
      if (!bone) { skipped++; continue; }
      offsets.set(boneName, normalizeOffset(o));
      applyOffsetToBone(bone);
      applied++;
    }
    syncSliders();
    updateDeviationPanel();
    toast(`Đã nạp preset “${name}”: áp ${applied} xương${skipped ? `, bỏ qua ${skipped} xương không có trong file này` : ''}.`);
  });

  $('btn-preset-delete').addEventListener('click', () => {
    const name = $('preset-select').value;
    if (!name) return;
    if (deletePresetFromSession(name)) {
      refreshPresetSelect();
      toast(`Đã xóa preset “${name}”.`);
    }
  });

  // ----- screenshot / fit -----
  $('btn-screenshot').addEventListener('click', () => {
    if (!model) { toast('Chưa có mô hình để chụp.'); return; }
    renderer.render(scene, camera);
    renderer.domElement.toBlob((blob) => {
      if (!blob) { toast('Không chụp được ảnh.'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const base = (currentFileName || 'fbx-pose').replace(/\.fbx$/i, '').replace(/[^\w.-]+/g, '_');
      a.download = `fbx-pose-${base}-${Date.now()}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Đã tải ảnh PNG tư thế hiện tại.');
    }, 'image/png');
  });
  $('btn-fit').addEventListener('click', () => { if (model) { fitCamera(true); toast('Đã vừa khít mô hình.'); } });
  $('opt-skeleton').addEventListener('change', (e) => { if (skeletonHelper) skeletonHelper.visible = e.target.checked; });
  $('opt-grid').addEventListener('change', (e) => { grid.visible = e.target.checked; });

  // ----- export GLB (progress + Hủy thật giữa các bước) -----
  // Marker chọn xương là helper chỉ để hiển thị trên viewport — chúng là
  // con trực tiếp của xương nên GLTFExporter sẽ xuất kèm thành ~40 mesh
  // hình cầu lạ trong file GLB nếu không gỡ ra. Gỡ tạm trước khi parse,
  // gắn lại ngay sau (kể cả khi parse lỗi) để viewport không mất marker.
  function detachBoneMarkers() {
    for (const m of boneMarkers) {
      if (m.parent) m.parent.remove(m);
    }
  }
  function attachBoneMarkers() {
    for (const m of boneMarkers) {
      if (m.parent) continue;
      const bone = boneByName.get(m.userData.boneName);
      if (bone) bone.add(m);
    }
  }

  const exportWrap = wireAutoGenBar($('export-progress'), { label: 'Xuất GLB' });
  const exportBar = exportWrap.bar;
  $('btn-export-glb').addEventListener('click', async () => {
    if (!model) { toast('Chưa có mô hình — nạp file FBX trước.'); return; }
    if (exportBar && exportBar.busy) { toast('Đang xuất — chờ xong hoặc bấm Hủy.'); return; }
    exportBar.start(3, 'Chuẩn bị xuất GLB…');
    let glbBlob = null;
    const outName = poseExportFileName(currentFileName);
    const result = await runSteps([
      {
        label: 'Chuẩn bị mô hình (tư thế đã chỉnh)',
        run: async ({ progress }) => {
          // Đảm bảo transform xương hiện tại đã cập nhật hết trước khi xuất.
          applyAllOffsets();
          model.updateMatrixWorld(true);
          progress(1);
          return true;
        },
      },
      {
        label: 'Xuất GLB bằng GLTFExporter',
        run: async ({ progress }) => {
          // GLTFExporter.parse là 1 lần gọi không hủy được giữa chừng —
          // Hủy chỉ có tác dụng TRƯỚC bước này (runSteps kiểm tra signal
          // giữa các bước) và SAU bước này (không tải file). Nếu người dùng
          // bấm Hủy đúng lúc đang parse, file vẫn xuất xong nhưng sẽ bị
          // bỏ, không tải về — đó là Hủy thật ở mức tải file.
          // Gỡ marker chọn xương trước khi xuất (xem detachBoneMarkers).
          detachBoneMarkers();
          try {
            const exporter = new GLTFExporter();
            glbBlob = await new Promise((resolve, reject) => {
              exporter.parse(model, (res) => {
                if (res instanceof ArrayBuffer) resolve(new Blob([res], { type: 'model/gltf-binary' }));
                else reject(new Error('GLTFExporter không trả về ArrayBuffer GLB.'));
              }, (err) => reject(err instanceof Error ? err : new Error(String(err))), { binary: true });
            });
          } finally {
            attachBoneMarkers();
          }
          progress(1);
          return glbBlob;
        },
      },
      {
        label: 'Tải file GLB về máy',
        run: async ({ progress }) => {
          if (!glbBlob) throw new Error('Chưa có dữ liệu GLB để tải.');
          const url = URL.createObjectURL(glbBlob);
          const a = document.createElement('a');
          a.href = url;
          a.download = outName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
          progress(1);
          return outName;
        },
      },
    ], { bar: exportBar, signal: exportWrap.signal });
    if (result.cancelled) {
      toast('Đã hủy xuất GLB — không tải file nào về. Tư thế trong viewport giữ nguyên.');
      return;
    }
    if (result.error) {
      console.error(result.error);
      toast('Xuất GLB lỗi: ' + (result.error?.message || result.error));
      return;
    }
    exportBar.complete(`Đã xuất ${outName} (${formatBytes(glbBlob.size)})`);
    toast(`Đã xuất ${outName} — file GLB mang tư thế đã chỉnh. Trình duyệt không xuất FBX trực tiếp.`);
  });

  // ----- load pipeline (progress + Hủy thật) -----
  const loadWrap = wireAutoGenBar($('load-progress'), { label: 'Nạp file FBX' });
  const loadBar = loadWrap.bar;

  async function loadFile(file) {
    if (!file) return;
    if (!/\.fbx$/i.test(file.name)) { toast('Hãy chọn file .fbx.'); return; }
    loadBar.start(4, 'Chuẩn bị nạp file…');
    let buffer = null;
    let header = null;
    let group = null;
    const result = await runSteps([
      {
        label: 'Đọc file',
        run: async ({ progress }) => {
          buffer = await file.arrayBuffer();
          progress(1);
          return buffer;
        },
      },
      {
        label: 'Kiểm tra đầu FBX',
        run: async ({ progress }) => {
          header = parseFBXHeader(buffer);
          progress(1);
          return header;
        },
      },
      {
        label: 'Phân tích FBX (FBXLoader)',
        run: async ({ progress }) => {
          const loader = new FBXLoader();
          group = loader.parse(buffer, '');
          progress(1);
          return group;
        },
      },
      {
        label: 'Dựng cảnh + chụp tư thế gốc',
        run: async ({ progress }) => {
          buildScene(group, file);
          progress(1);
          return group;
        },
      },
    ], { bar: loadBar, signal: loadWrap.signal });
    if (result.cancelled) {
      toast('Đã hủy nạp file — mô hình cũ (nếu có) vẫn giữ nguyên.');
      return;
    }
    if (result.error) {
      console.error(result.error);
      toast('Không tải được: ' + (result.error?.message || result.error));
      return;
    }
    loadBar.complete(`Đã tải ${file.name} (FBX ${header.format}, v${header.version})`);
    const st = $('fbx-status');
    st.textContent = 'Đã tải: ' + file.name;
    st.classList.remove('bad'); st.classList.add('ok');
    $('file-list').innerHTML = `<li>${file.name} — ${formatBytes(file.size)}</li>`;
    currentFileName = file.name;
    toast('Đã tải ' + file.name);
  }

  function clearModel() {
    if (model) { scene.remove(model); model = null; }
    if (skeletonHelper) { scene.remove(skeletonHelper); skeletonHelper = null; }
    boneMarkers = []; boneObjects = []; boneByName = new Map();
    restQuats = new Map(); restEulerDeg = new Map(); offsets = new Map();
    modelBox = null; selectedBoneName = null; selectedMarker = null;
    $('bone-tree').innerHTML = '';
    $('bone-count').textContent = 'Chưa có xương.';
    $('bone-search').disabled = true;
    $('empty-state').style.display = '';
    $('results').innerHTML = '<p class="muted">Số đỉnh, tam giác, xương và dung lượng file sẽ xuất hiện ở đây khi mô hình được tải.</p>';
    syncSliders();
    updateDeviationPanel();
  }

  function buildScene(group, file) {
    clearModel();
    model = group;
    scene.add(model);
    $('empty-state').style.display = 'none';
    modelBox = new THREE.Box3().setFromObject(model);
    boneObjects = [];
    model.traverse((o) => { if (o.isBone) boneObjects.push(o); });
    boneByName = new Map(boneObjects.map((b) => [b.name, b]));
    // Chụp tư thế gốc NGAY lúc load (quaternion + Euler độ của từng xương).
    for (const b of boneObjects) {
      restQuats.set(b.name, b.quaternion.clone());
      restEulerDeg.set(b.name, eulerDegOf(b));
      offsets.set(b.name, { x: 0, y: 0, z: 0 });
    }
    skeletonHelper = new THREE.SkeletonHelper(model);
    skeletonHelper.visible = $('opt-skeleton').checked;
    scene.add(skeletonHelper);
    const markerGeo = new THREE.SphereGeometry(0.02, 10, 8);
    boneMarkers = boneObjects.map((bone) => {
      const mat = new THREE.MeshBasicMaterial({ color: 0x4f8cff, depthTest: false, transparent: true, opacity: 0.9 });
      const marker = new THREE.Mesh(markerGeo, mat);
      marker.userData.boneName = bone.name;
      // Đánh dấu để thống kê bên dưới (và mọi traverse đếm mesh khác) bỏ
      // qua helper này — không thì 41 sphere marker bị tính thành 41 mesh
      // + ~3.300 đỉnh / ~4.600 tam giác giả (đo thật: GLB xuất ra chỉ có
      // đúng 1 mesh thật; panel từng báo sai "42 mesh").
      marker.userData.isPoseEditorMarker = true;
      marker.renderOrder = 999;
      bone.add(marker);
      return marker;
    });
    const size = modelBox.getSize(new THREE.Vector3());
    const markerScale = Math.max(1, Math.max(size.x, size.y, size.z) * 0.4);
    for (const m of boneMarkers) { m.scale.setScalar(markerScale); m.userData.baseScale = markerScale; }
    let verts = 0; let tris = 0; let meshes = 0;
    model.traverse((o) => {
      // Bỏ qua marker chọn xương (xem isPoseEditorMarker ở trên): chúng là
      // helper của trang, không phải mesh của file.
      if (o.userData?.isPoseEditorMarker) return;
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        const g = o.geometry;
        if (g?.attributes?.position) {
          verts += g.attributes.position.count;
          tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
        }
      }
    });
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>${formatNumber(verts)}</b><span>Đỉnh</span></div>
      <div><b>${formatNumber(tris)}</b><span>Tam giác</span></div>
      <div><b>${boneObjects.length}</b><span>Xương</span></div>
      <div><b>${formatBytes(file.size)}</b><span>Dung lượng file</span></div>
    </div>
    <p class="muted" style="margin-top:8px">File: ${file.name} · ${meshes} mesh · Tư thế gốc đã chụp (${boneObjects.length} xương) — kéo trượt để chỉnh, Reset để về gốc.</p>`;
    renderBoneTree();
    syncSliders();
    updateDeviationPanel();
    fitCamera(true);
  }

  $('btn-clear').addEventListener('click', () => {
    clearModel();
    $('file-list').innerHTML = '<li>Chưa chọn file nào.</li>';
    const st = $('fbx-status');
    st.textContent = 'Chưa tải mô hình';
    st.classList.remove('ok'); st.classList.add('bad');
    toast('Đã xóa mô hình.');
  });

  // ----- import / drag-drop / what-box -----
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) await loadFile(file);
  });
  viewport.addEventListener('dragover', (e) => {
    e.preventDefault();
    viewport.classList.add('drop-active');
    $('drop-hint').classList.add('show');
  });
  viewport.addEventListener('dragleave', (e) => {
    if (e.target === viewport || !viewport.contains(e.relatedTarget)) {
      viewport.classList.remove('drop-active');
      $('drop-hint').classList.remove('show');
    }
  });
  viewport.addEventListener('drop', async (e) => {
    e.preventDefault();
    viewport.classList.remove('drop-active');
    $('drop-hint').classList.remove('show');
    const file = e.dataTransfer?.files?.[0];
    if (file) await loadFile(file);
  });

  refreshPresetSelect();
  syncSliders();
  updateDeviationPanel();

  // ----- render loop -----
  function animate() {
    requestAnimationFrame(animate);
    const delta = clock.getDelta();
    void delta;
    controls.update();
    renderer.render(scene, camera);
  }
  animate();
}
