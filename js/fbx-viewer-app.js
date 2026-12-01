// fbx-viewer-app.js — FBX Viewer browser app (browser only for the 3D part).
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists
// and loads three.js r160 / OrbitControls / FBXLoader via dynamic import
// (importmap in tools/fbx-viewer.html). FBXLoader r160 resolves its own
// `fflate` dependency relatively (../libs/fflate.module.js), so the
// gltf-viewer import map (three + three/addons/) is sufficient — no extra
// importmap entry is needed.
//
// FBX-only features (beyond the generic 3d-viewer): skeleton lines
// (SkeletonHelper) + per-bone markers, bone hierarchy tree with click to
// highlight + bone info, clip player, morph-target sliders, embedded
// texture list, FBX stats, PNG screenshot, step progress with real Cancel
// (shared js/autogen-progress.js, imported dynamically, never edited).
// Everything runs locally; nothing is uploaded.

export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

export function formatNumber(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

export function formatClipTime(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

// Distance from the bounding-box centre that fits maxDim in view.
// Pure geometry: half-size / tan(fov/2), times a margin.
export function computeFitDistance(maxDim, fovDeg = 50, margin = 1.25) {
  if (!Number.isFinite(maxDim) || maxDim <= 0) return 5;
  const fov = Number.isFinite(fovDeg) && fovDeg > 0 && fovDeg < 180 ? fovDeg : 50;
  const m = Number.isFinite(margin) && margin > 0 ? margin : 1.25;
  return (maxDim / 2 / Math.tan(((fov / 2) * Math.PI) / 180)) * m;
}

// FBX files store lengths in cm by default, so a 1.8 m character has a
// ~180-unit bounding box. Report the raw size, plus a metres hint ONLY
// when the raw value is in a plausible centimetre range — labelled as a
// guess, never as a measured metre value.
export function bboxMetersHint(raw) {
  if (!Number.isFinite(raw) || raw <= 0) return { meters: null, label: '—' };
  if (raw >= 50 && raw <= 300) {
    return { meters: raw / 100, label: `${raw.toFixed(1)} đơn vị (≈ ${(raw / 100).toFixed(2)} m nếu đơn vị là cm)` };
  }
  return { meters: null, label: `${raw.toFixed(1)} đơn vị` };
}

// ---------- FBX header (binary + ASCII), no three.js needed ----------

export const FBX_BINARY_MAGIC = 'Kaydara FBX Binary  \0'; // 21 bytes incl. NUL

export function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error('parseFBXHeader expects an ArrayBuffer, Uint8Array or Buffer');
}

// Binary FBX: 21-byte magic "Kaydara FBX Binary  \0", 2 reserved bytes,
// then uint32 LE version at offset 23 (e.g. 7400 = FBX 2019, 7500 = 2020).
// ASCII FBX: starts with "; FBX" and carries "FileVersion: NNNN".
// Returns { format: 'binary'|'ascii', version } or throws.
export function parseFBXHeader(buf) {
  const u8 = toU8(buf);
  if (u8.length < 27) throw new Error('File quá ngắn, không phải FBX');
  const magic = String.fromCharCode(...u8.subarray(0, FBX_BINARY_MAGIC.length));
  if (magic === FBX_BINARY_MAGIC) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const version = dv.getUint32(23, true);
    if (version < 6000 || version > 9000) throw new Error(`Phiên bản FBX nhị phân lạ: ${version}`);
    return { format: 'binary', version };
  }
  const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 4096)));
  if (head.startsWith('; FBX')) {
    const m = head.match(/FileVersion:\s*(\d+)/);
    const version = m ? parseInt(m[1], 10) : 0;
    if (!version || version < 6000 || version > 9000) throw new Error('File FBX ASCII không đọc được phiên bản');
    return { format: 'ascii', version };
  }
  throw new Error('Không phải file FBX (không có magic nhị phân “Kaydara FBX Binary” hay đầu ASCII “; FBX”)');
}

export function isFBX(buf) {
  try { parseFBXHeader(buf); return true; } catch { return false; }
}

// ---------- view modes (pure material props; applied in the browser) ----------

export function viewModeMaterialProps(mode) {
  if (mode === 'wireframe') return { wireframe: true, transparent: false, opacity: 1, depthWrite: true };
  if (mode === 'xray') return { wireframe: false, transparent: true, opacity: 0.35, depthWrite: false };
  // 'solid' and anything unknown: opaque solid.
  return { wireframe: false, transparent: false, opacity: 1, depthWrite: true };
}

// ---------- stats / bones / morphs / textures (plain-object friendly) ----------

const TEXTURE_SLOTS = ['map', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'displacementMap', 'alphaMap'];

export function collectFBXStats(root, fileSize = 0, animations = []) {
  const stats = {
    verts: 0, tris: 0, meshes: 0, skinnedMeshes: 0, nodes: 0,
    materials: 0, bones: 0, textures: 0,
    boneNames: [], meshNames: [], materialNames: [],
    clips: Array.isArray(animations) ? animations.length : 0,
    clipNames: (Array.isArray(animations) ? animations : []).map((c) => c?.name || '(không tên)'),
    totalClipDuration: (Array.isArray(animations) ? animations : [])
      .reduce((s, c) => s + (Number.isFinite(c?.duration) ? c.duration : 0), 0),
    fileSize,
  };
  const materialIds = new Set();
  const textureIds = new Set();
  const seenBone = new Set();
  root.traverse((o) => {
    stats.nodes++;
    if (o.isBone) {
      stats.bones++;
      if (o.name && !seenBone.has(o.name)) { seenBone.add(o.name); stats.boneNames.push(o.name); }
    }
    if (o.isMesh || o.isSkinnedMesh) {
      stats.meshes++;
      if (o.isSkinnedMesh) stats.skinnedMeshes++;
      if (o.name) stats.meshNames.push(o.name);
      const g = o.geometry;
      if (g?.attributes?.position) {
        stats.verts += g.attributes.position.count;
        stats.tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
      }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (!materialIds.has(m.uuid || m)) { materialIds.add(m.uuid || m); stats.materialNames.push(m.name || '(không tên)'); }
        for (const slot of TEXTURE_SLOTS) {
          const tex = m[slot];
          if (tex && typeof tex === 'object') {
            const key = tex.uuid || tex;
            if (!textureIds.has(key)) textureIds.add(key);
          }
        }
      }
    }
  });
  stats.materials = materialIds.size;
  stats.textures = textureIds.size;
  return stats;
}

// bones: [{ name, parentName }] (parentName null for roots, or a name not
// present in the list -> also treated as a root). Returns nested nodes
// { name, parentName, children, depth }. Cycle-safe: a bone already on the
// current DFS path is cut off instead of recursing forever.
export function buildBoneTree(bones) {
  const list = Array.isArray(bones) ? bones : [];
  const byName = new Map();
  for (const b of list) {
    if (!b || typeof b.name !== 'string' || !b.name) continue;
    if (!byName.has(b.name)) byName.set(b.name, { name: b.name, parentName: b.parentName || null, children: [], depth: 0 });
  }
  const roots = [];
  for (const node of byName.values()) {
    const parent = node.parentName ? byName.get(node.parentName) : null;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  const assign = (node, depth, path) => {
    if (visited.has(node.name)) return; // already placed via another path
    visited.add(node.name);
    node.depth = depth;
    if (path.has(node.name)) return;
    path.add(node.name);
    for (const c of node.children) assign(c, depth + 1, path);
    path.delete(node.name);
  };
  const visited = new Set();
  for (const r of roots) assign(r, 0, new Set());
  // Nodes no root reaches (e.g. a parent cycle A<->B) become roots
  // themselves instead of vanishing — the path guard above cuts the loop.
  for (const node of byName.values()) {
    if (!visited.has(node.name)) { roots.push(node); assign(node, 0, new Set()); }
  }
  return roots;
}

export function flattenBoneTree(tree) {
  const out = [];
  const seen = new Set();
  const walk = (nodes, path) => {
    for (const n of nodes || []) {
      if (!n || seen.has(n.name)) continue; // cycle-safe: each bone once
      seen.add(n.name);
      const p = path ? `${path}/${n.name}` : n.name;
      out.push({ name: n.name, depth: n.depth || 0, childCount: (n.children || []).length, parentName: n.parentName || null, path: p });
      walk(n.children, p);
    }
  };
  walk(tree, '');
  return out;
}

export function findBoneNode(tree, name) {
  const seen = new Set();
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (!n || seen.has(n.name)) continue;
      seen.add(n.name);
      if (n.name === name) return n;
      const found = walk(n.children);
      if (found) return found;
    }
    return null;
  };
  return walk(tree);
}

// meshes: [{ name, morphTargetDictionary, morphTargetInfluences }]
// Returns [{ meshName, meshIndex, targets: [{ name, index, value }] }].
export function collectMorphTargets(meshes) {
  const out = [];
  (Array.isArray(meshes) ? meshes : []).forEach((mesh, meshIndex) => {
    const dict = mesh?.morphTargetDictionary;
    if (!dict || typeof dict !== 'object') return;
    const targets = Object.entries(dict).map(([name, index]) => ({
      name,
      index,
      value: Array.isArray(mesh.morphTargetInfluences) ? (mesh.morphTargetInfluences[index] ?? 0) : 0,
    }));
    if (targets.length) out.push({ meshName: mesh?.name || `Mesh ${meshIndex}`, meshIndex, targets });
  });
  return out;
}

// materials: [{ name, uuid, map?, normalMap?, ... }] — returns one entry
// per (material, slot) texture found. embedded = the texture has decoded
// image data (FBX embedded images arrive as blob/data URLs).
export function collectEmbeddedTextures(materials) {
  const out = [];
  const seen = new Set();
  for (const m of Array.isArray(materials) ? materials : []) {
    if (!m || typeof m !== 'object') continue;
    for (const slot of TEXTURE_SLOTS) {
      const tex = m[slot];
      if (!tex || typeof tex !== 'object') continue;
      if (seen.has(tex)) continue;
      seen.add(tex);
      const img = tex.image;
      out.push({
        materialName: m.name || '(không tên)',
        slot,
        name: tex.name || '',
        width: img && Number.isFinite(img.width) ? img.width : null,
        height: img && Number.isFinite(img.height) ? img.height : null,
        embedded: !!(img && (img.width || img.src)),
        src: img && typeof img.src === 'string' && img.src ? img.src : null,
      });
    }
  }
  return out;
}

// Plain bone info for the info panel. bone: { name, parent, children,
// position: {x,y,z} | [x,y,z] }. worldPosition: [x,y,z] | null.
export function boneInfo(bone, worldPosition = null) {
  if (!bone) return null;
  const pos = bone.position;
  const local = Array.isArray(pos) ? pos.slice(0, 3)
    : (pos && Number.isFinite(pos.x) ? [pos.x, pos.y, pos.z] : null);
  return {
    name: bone.name || '(không tên)',
    parentName: bone.parent?.name || null,
    childCount: Array.isArray(bone.children) ? bone.children.length : 0,
    childNames: Array.isArray(bone.children) ? bone.children.map((c) => c?.name || '').filter(Boolean) : [],
    localPosition: local,
    worldPosition: Array.isArray(worldPosition) ? worldPosition.slice(0, 3) : null,
  };
}

// ---------- session memory (name + stats only; the file bytes stay in
// memory for this page lifetime — browsers cannot re-read a file after a
// reload without the user picking it again) ----------

export const FBX_VIEWER_SESSION_KEY = 'fbx-viewer-last-file';

export function saveLastFileMeta(meta) {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    sessionStorage.setItem(FBX_VIEWER_SESSION_KEY, JSON.stringify({ ...meta, savedAt: Date.now() }));
    return true;
  } catch { return false; }
}

export function loadLastFileMeta() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(FBX_VIEWER_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

export function clearLastFileMeta() {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    sessionStorage.removeItem(FBX_VIEWER_SESSION_KEY);
    return true;
  } catch { return false; }
}

// ---------- browser app (guarded: never runs under Node) ----------
// CHỈ boot app Viewer trên đúng trang FBX Viewer (#view-modes chỉ có ở
// tools/fbx-viewer.html). Module này còn được import để dùng helper
// (parseFBXHeader, collectFBXStats, ...) từ fbx-optimizer-app.js và
// fbx-pose-editor-app.js — trước đây import là boot cả app Viewer: tạo thêm
// renderer trên #viewport của trang khác rồi crash ở $('opt-skeleton') /
// $('opt-bones') (không có trên trang đó), kèm toast "Lỗi: ..." giả.
// (builder2 retest 2026-12-01, đo thật bằng trình duyệt: fbx-optimizer có
// console TypeError tại initApp fbx-viewer-app.js:455.)
if (typeof document !== 'undefined' && document.getElementById('view-modes')) {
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
  let mixer = null;
  let clips = [];
  let currentAction = null;
  let currentClipIndex = -1;
  let skeletonHelper = null;
  let markerGroup = null; // THREE.Group in scene space (NOT parented to bones:
  // Blender FBX armatures can carry a ~100x bone scale, which would blow
  // bone-parented markers up to screen-filling size; scene-space markers
  // are repositioned from bone world positions every frame instead)
  let boneMarkers = []; // meshes in markerGroup, one per bone
  let boneObjects = []; // THREE.Bone list
  let morphMeshes = [];
  let materialOriginals = new Map(); // uuid -> { wireframe, transparent, opacity, depthWrite }
  let viewMode = 'solid';
  let selectedBoneName = null;
  let selectedMarker = null;
  let currentFile = null; // { file, buffer } kept in memory for this session
  let currentFileName = '';
  let modelBox = null; // THREE.Box3 of the loaded model
  let clock = new THREE.Clock();

  const setStep = (n) => {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file .fbx.',
      'Tiếp theo: xem, bật skeleton, chọn clip để phát.',
      'Xong — xem thống kê, xương, morph, texture ở cột phải; chụp ảnh PNG nếu cần.',
    ][n] || '';
  };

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

  // ----- view mode / layers -----
  const applyViewMode = (mode) => {
    viewMode = mode;
    document.querySelectorAll('#view-modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    if (!model) return;
    const props = viewModeMaterialProps(mode);
    model.traverse((o) => {
      if (!(o.isMesh || o.isSkinnedMesh)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (!materialOriginals.has(m.uuid)) {
          materialOriginals.set(m.uuid, { wireframe: !!m.wireframe, transparent: !!m.transparent, opacity: m.opacity, depthWrite: m.depthWrite !== false });
        }
        if (mode === 'solid') {
          const orig = materialOriginals.get(m.uuid);
          m.wireframe = orig.wireframe; m.transparent = orig.transparent; m.opacity = orig.opacity; m.depthWrite = orig.depthWrite;
        } else {
          m.wireframe = props.wireframe; m.transparent = props.transparent; m.opacity = props.opacity; m.depthWrite = props.depthWrite;
        }
        m.needsUpdate = true;
      }
    });
  };
  document.querySelectorAll('#view-modes button').forEach((b) =>
    b.addEventListener('click', () => applyViewMode(b.dataset.mode)));

  $('opt-skeleton').addEventListener('change', (e) => { if (skeletonHelper) skeletonHelper.visible = e.target.checked; });
  $('opt-bones').addEventListener('change', (e) => { if (markerGroup) markerGroup.visible = e.target.checked; });
  $('opt-grid').addEventListener('change', (e) => { grid.visible = e.target.checked; });
  $('opt-rotate').addEventListener('change', (e) => { controls.autoRotate = e.target.checked; });

  // ----- stats / bone tree / morph / texture panels -----
  function renderStats(stats, fileName) {
    const h = modelBox ? modelBox.getSize(new THREE.Vector3()) : null;
    const heightHint = h ? bboxMetersHint(h.y) : null;
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>${formatNumber(stats.verts)}</b><span>Đỉnh</span></div>
      <div><b>${formatNumber(stats.tris)}</b><span>Tam giác</span></div>
      <div><b>${stats.bones}</b><span>Xương</span></div>
      <div><b>${stats.clips}</b><span>Clip hoạt ảnh</span></div>
      <div><b>${stats.materials}</b><span>Vật liệu</span></div>
      <div><b>${stats.textures}</b><span>Texture (gắn vật liệu)</span></div>
      <div><b>${stats.meshes}</b><span>Mesh (${stats.skinnedMeshes} skinned)</span></div>
      <div><b>${formatBytes(stats.fileSize)}</b><span>Dung lượng file</span></div>
    </div>
    <p class="muted" style="margin-top:8px">File: ${fileName} · Cao bbox: ${heightHint ? heightHint.label : '—'} · Tổng thời lượng clip: ${formatClipTime(stats.totalClipDuration)}</p>`;
  }

  function renderBoneTree() {
    const flat = boneObjects.map((b) => {
      let parentBone = null;
      let p = b.parent;
      while (p) { if (p.isBone) { parentBone = p; break; } p = p.parent; }
      return { name: b.name || '(không tên)', parentName: parentBone ? parentBone.name : null };
    });
    const tree = buildBoneTree(flat);
    const rows = flattenBoneTree(tree);
    $('bone-count').textContent = `${rows.length} xương · bấm một xương để xem thông tin và highlight trên mô hình.`;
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

  function selectBone(name) {
    document.querySelectorAll('#bone-tree li').forEach((li) => li.classList.toggle('selected', li.dataset.boneName === name));
    if (selectedMarker) { selectedMarker.material.color.set(0x4f8cff); selectedMarker.scale.setScalar(selectedMarker.userData.baseScale || 1); selectedMarker = null; }
    const bone = boneObjects.find((b) => b.name === name);
    const infoEl = $('bone-info');
    if (!bone) { infoEl.hidden = true; selectedBoneName = null; return; }
    selectedBoneName = name;
    const marker = boneMarkers.find((m) => m.userData.boneName === name);
    if (marker) {
      marker.material = marker.material.clone();
      marker.material.color.set(0xf08c00);
      marker.scale.setScalar((marker.userData.baseScale || 1) * 2);
      selectedMarker = marker;
    }
    const world = bone.getWorldPosition(new THREE.Vector3());
    const info = boneInfo(bone, [world.x, world.y, world.z]);
    const depth = flattenBoneTree(buildBoneTree(boneObjects.map((b) => {
      let pb = null; let p = b.parent;
      while (p) { if (p.isBone) { pb = p; break; } p = p.parent; }
      return { name: b.name, parentName: pb ? pb.name : null };
    }))).find((r) => r.name === name);
    infoEl.hidden = false;
    infoEl.innerHTML = `<b>${info.name}</b>
      Cha: ${info.parentName || '(gốc)'} · Độ sâu: ${depth ? depth.depth : '—'} · Con: ${info.childCount}${info.childNames.length ? ` (${info.childNames.join(', ')})` : ''}<br>
      Vị trí local: ${info.localPosition ? info.localPosition.map((v) => v.toFixed(2)).join(', ') : '—'}<br>
      Vị trí world: ${info.worldPosition ? info.worldPosition.map((v) => v.toFixed(2)).join(', ') : '—'}`;
  }

  $('bone-search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#bone-tree li').forEach((li) => {
      li.classList.toggle('hidden-by-search', !!q && !li.dataset.searchText.includes(q));
    });
  });

  function renderMorphs() {
    const groups = collectMorphTargets(morphMeshes);
    const box = $('morph-list');
    if (!groups.length) { box.innerHTML = '<p class="muted">File này không có morph target.</p>'; $('btn-morph-reset').disabled = true; return; }
    box.innerHTML = '';
    let total = 0;
    for (const g of groups) {
      const h = document.createElement('h3');
      h.style.cssText = 'font-size:12px;color:var(--muted);margin:8px 0 4px';
      h.textContent = g.meshName;
      box.appendChild(h);
      for (const t of g.targets) {
        total++;
        const row = document.createElement('div');
        row.className = 'morph-row';
        const label = document.createElement('span');
        label.textContent = t.name;
        label.title = t.name;
        const slider = document.createElement('input');
        slider.type = 'range'; slider.min = '0'; slider.max = '1'; slider.step = '0.01';
        slider.value = String(t.value);
        slider.setAttribute('aria-label', `Morph ${t.name} trên ${g.meshName}`);
        const out = document.createElement('output');
        out.textContent = Number(t.value).toFixed(2);
        slider.addEventListener('input', () => {
          const mesh = morphMeshes[g.meshIndex];
          if (mesh && mesh.morphTargetInfluences) mesh.morphTargetInfluences[t.index] = parseFloat(slider.value);
          out.textContent = Number(slider.value).toFixed(2);
        });
        row.appendChild(label); row.appendChild(slider); row.appendChild(out);
        box.appendChild(row);
      }
    }
    $('btn-morph-reset').disabled = false;
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = `${total} morph target trên ${groups.length} mesh — kéo trượt để thử.`;
    box.appendChild(note);
  }

  $('btn-morph-reset').addEventListener('click', () => {
    for (const m of morphMeshes) {
      if (m.morphTargetInfluences) m.morphTargetInfluences.fill(0);
    }
    renderMorphs();
    toast('Đã đặt lại tất cả morph target về 0.');
  });

  function renderTextures() {
    const materials = [];
    if (model) model.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m) materials.push(m);
      }
    });
    const list = collectEmbeddedTextures(materials);
    const box = $('texture-list');
    if (!list.length) { box.innerHTML = '<p class="muted">File này không gắn texture nào (hoặc texture chỉ tham chiếu file ngoài).</p>'; return; }
    box.innerHTML = '';
    for (const t of list) {
      const item = document.createElement('div');
      item.className = 'tex-item';
      if (t.src) {
        const img = document.createElement('img');
        img.src = t.src;
        img.alt = t.name || t.slot;
        img.addEventListener('error', () => { img.remove(); });
        item.appendChild(img);
      }
      const meta = document.createElement('div');
      meta.className = 'tex-meta';
      const b = document.createElement('b');
      b.textContent = t.name || '(không tên file)';
      const s = document.createElement('span');
      s.textContent = `${t.slot} · vật liệu “${t.materialName}” · ${t.width && t.height ? `${t.width}×${t.height}` : 'kích thước không rõ'} · ${t.embedded ? 'nhúng trong FBX' : 'tham chiếu ngoài'}`;
      meta.appendChild(b); meta.appendChild(s);
      item.appendChild(meta);
      box.appendChild(item);
    }
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = `${list.length} texture gắn vật liệu.`;
    box.appendChild(note);
  }

  // ----- clips -----
  function setupClips(group) {
    clips = group.animations || [];
    const sel = $('clip-select');
    sel.innerHTML = '';
    if (!clips.length) {
      sel.innerHTML = '<option>Chưa có clip</option>';
      sel.disabled = true;
      for (const id of ['btn-play', 'btn-pause', 'btn-stop', 'clip-time', 'clip-speed']) $(id).disabled = true;
      $('clip-time-val').textContent = '0:00 / 0:00';
      return;
    }
    clips.forEach((c, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `${c.name || `Clip ${i + 1}`} (${formatClipTime(c.duration)})`;
      sel.appendChild(opt);
    });
    sel.disabled = false;
    for (const id of ['btn-play', 'btn-pause', 'btn-stop', 'clip-time', 'clip-speed']) $(id).disabled = false;
    mixer = new THREE.AnimationMixer(group);
    currentClipIndex = 0;
    sel.value = '0';
    playClip(0, false);
    updateClipTimeLabel();
  }

  function playClip(index, autoplay = true) {
    if (!mixer || !clips[index]) return;
    if (currentAction) currentAction.stop();
    currentClipIndex = index;
    $('clip-select').value = String(index);
    currentAction = mixer.clipAction(clips[index]);
    currentAction.loop = $('opt-loop').checked ? THREE.LoopRepeat : THREE.LoopOnce;
    currentAction.timeScale = parseFloat($('clip-speed').value) || 1;
    currentAction.reset();
    if (autoplay) currentAction.play();
    else { currentAction.play(); currentAction.paused = true; }
    updateClipTimeLabel();
  }

  function updateClipTimeLabel() {
    const clip = clips[currentClipIndex];
    if (!clip || !currentAction) { $('clip-time-val').textContent = '0:00 / 0:00'; return; }
    $('clip-time-val').textContent = `${formatClipTime(currentAction.time)} / ${formatClipTime(clip.duration)}`;
    if (clip.duration > 0) $('clip-time').value = String(clamp01(currentAction.time / clip.duration));
  }

  $('clip-select').addEventListener('change', (e) => playClip(parseInt(e.target.value, 10), true));
  $('btn-play').addEventListener('click', () => {
    if (!currentAction) return;
    if (currentAction.paused) currentAction.paused = false;
    else playClip(currentClipIndex, true);
    toast(`Đang phát: ${clips[currentClipIndex]?.name || ''}`);
  });
  $('btn-pause').addEventListener('click', () => { if (currentAction) { currentAction.paused = true; toast('Đã tạm dừng clip.'); } });
  $('btn-stop').addEventListener('click', () => {
    if (!mixer) return;
    mixer.stopAllAction();
    currentAction = null;
    if (clips[currentClipIndex]) {
      currentAction = mixer.clipAction(clips[currentClipIndex]);
      currentAction.reset();
      currentAction.play();
      currentAction.paused = true;
    }
    updateClipTimeLabel();
    toast('Đã dừng clip (về tư thế đầu).');
  });
  $('clip-time').addEventListener('input', (e) => {
    const clip = clips[currentClipIndex];
    if (!clip || !currentAction) return;
    currentAction.paused = true;
    currentAction.time = parseFloat(e.target.value) * clip.duration;
    mixer.update(0);
    updateClipTimeLabel();
  });
  $('opt-loop').addEventListener('change', (e) => {
    if (currentAction) currentAction.loop = e.target.checked ? THREE.LoopRepeat : THREE.LoopOnce;
  });
  $('clip-speed').addEventListener('change', (e) => {
    if (currentAction) currentAction.timeScale = parseFloat(e.target.value) || 1;
  });

  // ----- screenshot / fit / clear -----
  $('btn-screenshot').addEventListener('click', () => {
    if (!model) { toast('Chưa có mô hình để chụp.'); return; }
    renderer.render(scene, camera);
    renderer.domElement.toBlob((blob) => {
      if (!blob) { toast('Không chụp được ảnh.'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const base = (currentFileName || 'fbx').replace(/\.fbx$/i, '').replace(/[^\w.-]+/g, '_');
      a.download = `fbx-viewer-${base}-${Date.now()}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Đã tải ảnh PNG.');
    }, 'image/png');
  });
  $('btn-fit').addEventListener('click', () => { if (model) { fitCamera(true); toast('Đã vừa khít mô hình.'); } });

  function clearModel() {
    if (mixer) { mixer.stopAllAction(); mixer = null; }
    if (model) { scene.remove(model); model = null; }
    if (skeletonHelper) { scene.remove(skeletonHelper); skeletonHelper = null; }
    if (markerGroup) { scene.remove(markerGroup); markerGroup = null; }
    boneMarkers = []; boneObjects = []; morphMeshes = []; materialOriginals = new Map();
    clips = []; currentAction = null; currentClipIndex = -1; modelBox = null;
    selectedBoneName = null; selectedMarker = null;
    $('results').innerHTML = '<p class="muted">Số đỉnh, tam giác, xương, clip, vật liệu, texture nhúng và kích thước file sẽ xuất hiện ở đây khi mô hình được tải.</p>';
    $('bone-tree').innerHTML = '';
    $('bone-count').textContent = 'Chưa có xương.';
    $('bone-info').hidden = true;
    $('bone-search').disabled = true;
    $('morph-list').innerHTML = '<p class="muted">Chưa có morph target.</p>';
    $('btn-morph-reset').disabled = true;
    $('texture-list').innerHTML = '<p class="muted">Chưa có texture.</p>';
    const sel = $('clip-select');
    sel.innerHTML = '<option>Chưa có clip</option>';
    sel.disabled = true;
    for (const id of ['btn-play', 'btn-pause', 'btn-stop', 'clip-time', 'clip-speed']) $(id).disabled = true;
    $('clip-time-val').textContent = '0:00 / 0:00';
    $('empty-state').style.display = '';
    const st = $('fbx-status');
    st.textContent = 'Chưa tải mô hình';
    st.classList.remove('ok'); st.classList.add('bad');
    setStep(0);
  }
  $('btn-clear').addEventListener('click', () => {
    clearModel();
    clearLastFileMeta();
    $('file-list').innerHTML = '<li>Chưa chọn file nào.</li>';
    $('last-session').textContent = 'Chưa có file nào trong session này.';
    $('btn-reload-last').disabled = true;
    currentFile = null;
    toast('Đã xóa mô hình.');
  });

  // ----- load pipeline (shared progress bar + real Cancel) -----
  const progressWrap = wireAutoGenBar($('load-progress'), { label: 'Nạp file FBX' });
  const loadBar = progressWrap.bar;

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
        label: 'Dựng cảnh + thống kê',
        run: async ({ progress }) => {
          buildScene(group, file);
          progress(1);
          return group;
        },
      },
    ], { bar: loadBar, signal: progressWrap.signal });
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
    currentFile = { file, buffer };
    $('btn-reload-last').disabled = false;
    setStep(2);
    toast('Đã tải ' + file.name);
  }

  function buildScene(group, file) {
    clearModel();
    model = group;
    scene.add(model);
    $('empty-state').style.display = 'none';
    modelBox = new THREE.Box3().setFromObject(model);
    // Skeleton lines + bone markers (FBX-only layers).
    boneObjects = [];
    model.traverse((o) => { if (o.isBone) boneObjects.push(o); });
    skeletonHelper = new THREE.SkeletonHelper(model);
    skeletonHelper.visible = $('opt-skeleton').checked;
    scene.add(skeletonHelper);
    const markerGeo = new THREE.SphereGeometry(0.02, 10, 8);
    markerGroup = new THREE.Group();
    markerGroup.visible = $('opt-bones').checked;
    scene.add(markerGroup);
    boneMarkers = boneObjects.map((bone) => {
      const mat = new THREE.MeshBasicMaterial({ color: 0x4f8cff, depthTest: false, transparent: true, opacity: 0.9 });
      const marker = new THREE.Mesh(markerGeo, mat);
      marker.userData.boneName = bone.name;
      marker.userData.bone = bone;
      marker.renderOrder = 999;
      markerGroup.add(marker);
      return marker;
    });
    // Scale markers relative to model size so they stay visible:
    // world radius ~0.8% of the largest bbox dimension. Markers live in
    // scene space, so their size is NOT multiplied by any bone scale.
    const size = modelBox.getSize(new THREE.Vector3());
    const markerScale = Math.max(1, Math.max(size.x, size.y, size.z) * 0.4);
    for (const m of boneMarkers) { m.scale.setScalar(markerScale); m.userData.baseScale = markerScale; }
    updateMarkerPositions();
    morphMeshes = [];
    model.traverse((o) => {
      if ((o.isMesh || o.isSkinnedMesh) && o.morphTargetDictionary) morphMeshes.push(o);
    });
    const stats = collectFBXStats(model, file.size, group.animations || []);
    renderStats(stats, file.name);
    renderBoneTree();
    renderMorphs();
    renderTextures();
    setupClips(group);
    if (viewMode !== 'solid') applyViewMode(viewMode);
    fitCamera(true);
    saveLastFileMeta({
      name: file.name, size: file.size,
      stats: { verts: stats.verts, tris: stats.tris, bones: stats.bones, clips: stats.clips, materials: stats.materials, textures: stats.textures },
    });
    $('last-session').textContent = `Đã nạp trong session này: ${file.name} (${formatBytes(file.size)}) — ${formatNumber(stats.tris)} tris, ${stats.bones} xương, ${stats.clips} clip.`;
    currentFileName = file.name;
  }

  $('btn-reload-last').addEventListener('click', async () => {
    if (!currentFile) { toast('Không còn file trong bộ nhớ của session này — hãy chọn lại file.'); return; }
    await loadFile(currentFile.file);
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

  // ----- session memory note -----
  const last = loadLastFileMeta();
  if (last) {
    $('last-session').textContent = `Session trước đã nạp: ${last.name} (${formatBytes(last.size)}) — chọn lại file để xem lại (trình duyệt không cho đọc lại file khi chưa chọn).`;
  }

  // Debug handle for automated checks (no UI): bone world scales (a
  // Blender FBX armature can carry a ~100x scale — the reason markers
  // must live in scene space, not parented to bones), marker world sizes,
  // and canvas buffer size.
  window.__fbxViewer = {
    boneWorldScale(name) {
      const b = boneObjects.find((x) => x.name === name);
      if (!b) return null;
      const v = new THREE.Vector3();
      b.getWorldScale(v);
      return [v.x, v.y, v.z];
    },
    markerWorldRadius(name) {
      const m = boneMarkers.find((x) => x.userData.boneName === name);
      if (!m) return null;
      const v = new THREE.Vector3();
      m.getWorldScale(v);
      return 0.02 * v.x; // geometry radius 0.02 * world scale
    },
    canvasSize() {
      const c = renderer.domElement;
      return { bufferWidth: c.width, bufferHeight: c.height, clientWidth: c.clientWidth, clientHeight: c.clientHeight };
    },
  };

  // ----- render loop -----
  const _markerPos = new THREE.Vector3();
  function updateMarkerPositions() {
    if (!markerGroup) return;
    for (const m of boneMarkers) {
      const bone = m.userData.bone;
      if (!bone) continue;
      bone.getWorldPosition(_markerPos);
      m.position.copy(_markerPos);
    }
  }
  function animate() {
    requestAnimationFrame(animate);
    const delta = clock.getDelta();
    if (mixer) mixer.update(delta);
    updateMarkerPositions();
    controls.update();
    if (currentAction && !currentAction.paused) updateClipTimeLabel();
    renderer.render(scene, camera);
  }
  animate();
}
