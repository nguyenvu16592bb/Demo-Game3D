// fbx-merger-app.js — FBX Merger browser app (browser only for the 3D part).
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists
// and loads three.js r160 / OrbitControls / FBXLoader / GLTFExporter via
// dynamic import (importmap in tools/fbx-merger.html, same lines 8-11 as
// tools/gltf-viewer.html). FBXLoader r160 resolves its own `fflate`
// dependency relatively (../libs/fflate.module.js), so the gltf-viewer
// import map (three + three/addons/) is sufficient — no extra importmap
// entry is needed.
//
// What the tool does: load several .fbx files, lay them out side by side
// (auto X offsets from bounding boxes, or manual X offsets) or stacked at
// the origin, rename colliding node/bone/clip names (never silently
// overwrite), preview the merged scene, play merged clips, and export the
// merged scene as .glb. Browsers cannot export FBX directly — the page
// says so plainly and exports GLB only (open it in Blender to re-export
// FBX). Everything runs locally; nothing is uploaded.
//
// NOTE — why these helpers are defined HERE instead of imported from
// ./fbx-viewer-app.js: that module runs its page-specific browser init
// (`if (typeof document !== 'undefined') initApp()`) on module evaluation,
// so importing it from any other page starts the FBX Viewer app on the
// wrong page (extra WebGL canvas, console error on missing viewer IDs,
// error toast). The helpers below are verbatim copies of the stable
// fbx-viewer-app.js originals (same behaviour, same outputs — the Node
// test asserts the shared values), kept local so this page stays
// self-contained. If the viewer helpers ever change, update both copies.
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

// Distance from the bounding-box centre that fits maxDim in view.
// Pure geometry: half-size / tan(fov/2), times a margin.
export function computeFitDistance(maxDim, fovDeg = 50, margin = 1.25) {
  if (!Number.isFinite(maxDim) || maxDim <= 0) return 5;
  const fov = Number.isFinite(fovDeg) && fovDeg > 0 && fovDeg < 180 ? fovDeg : 50;
  const m = Number.isFinite(margin) && margin > 0 ? margin : 1.25;
  return (maxDim / 2 / Math.tan(((fov / 2) * Math.PI) / 180)) * m;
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

// ---------- layout modes / clip modes ----------
export const MERGE_LAYOUTS = ['side', 'stack'];
export const CLIP_MODES = ['all', 'first', 'manual'];
export const MERGE_LAYOUT_LABELS = { side: 'Xếp cạnh nhau', stack: 'Chồng lên nhau tại gốc' };
export const CLIP_MODE_LABELS = {
  all: 'Giữ tất cả clip của mọi file',
  first: 'Chỉ giữ clip của file đầu tiên',
  manual: 'Chọn tay từng clip',
};
export const NO_FBX_EXPORT_NOTE =
  'Trình duyệt không xuất FBX trực tiếp — chỉ xuất GLB. Mở file GLB bằng Blender rồi chọn File → Export → FBX nếu cần file .fbx.';

// ---------- name collision planning (pure, string-level) ----------
// planRenames(nameLists): nameLists = array (per file) of arrays of node/
// bone names in traversal order. The first occurrence of a name keeps it;
// every later duplicate gets `_2`, `_3`, … until free (checked against
// every name already taken, including earlier renames). Empty names are
// skipped (nothing to rename). Returns { renamed, renames, collisions }.
export function planRenames(nameLists) {
  const taken = new Set();
  const renamed = [];
  const renames = [];
  let collisions = 0;
  (nameLists || []).forEach((names, fileIndex) => {
    const out = [];
    for (const raw of names || []) {
      const name = typeof raw === 'string' ? raw : '';
      if (!name) { out.push(name); continue; }
      if (!taken.has(name)) {
        taken.add(name);
        out.push(name);
        continue;
      }
      collisions++;
      let n = 2;
      let candidate = `${name}_${n}`;
      while (taken.has(candidate)) { n++; candidate = `${name}_${n}`; }
      taken.add(candidate);
      out.push(candidate);
      renames.push({ fileIndex, from: name, to: candidate });
    }
    renamed.push(out);
  });
  return { renamed, renames, collisions };
}

// planClipNames(clips): clips = [{ fileIndex, name }]. Same dedupe rule as
// planRenames, but keeps the file order. Returns { names, renames,
// collisions } where names[i] is the final clip name for clips[i].
export function planClipNames(clips) {
  const lists = [];
  (clips || []).forEach((c) => {
    while (lists.length <= c.fileIndex) lists.push([]);
    lists[c.fileIndex].push(c.name || '');
  });
  const plan = planRenames(lists);
  // Rebuild in input order: consume each file's renamed list sequentially.
  const cursor = {};
  const finalNames = (clips || []).map((c) => {
    const fi = c.fileIndex;
    cursor[fi] = cursor[fi] || 0;
    const name = plan.renamed[fi][cursor[fi]];
    cursor[fi]++;
    return name;
  });
  return { names: finalNames, renames: plan.renames, collisions: plan.collisions };
}

// renameTrackName(trackName, renameMap): rewrite one animation-track name
// after its node was renamed. Track names look like
// "Hips.position", "mixamorig:Hips.quaternion" or "LeftArm.scale".
// renameMap is a plain object { oldName: newName } (or a Map). Only the
// node part (before the first '.') is touched; the property suffix is
// kept verbatim. A "prefix:Name" node part matches on the part after the
// last ':' as well. Names without '.' are returned unchanged.
export function renameTrackName(trackName, renameMap) {
  if (typeof trackName !== 'string' || !trackName) return trackName;
  const dot = trackName.indexOf('.');
  if (dot < 0) return trackName;
  const nodePart = trackName.slice(0, dot);
  const rest = trackName.slice(dot); // includes '.'
  const get = (k) => (renameMap instanceof Map ? renameMap.get(k) : renameMap?.[k]);
  const direct = get(nodePart);
  if (direct) return direct + rest;
  const colon = nodePart.lastIndexOf(':');
  if (colon >= 0) {
    const bare = nodePart.slice(colon + 1);
    const renamed = get(bare);
    if (renamed) return nodePart.slice(0, colon + 1) + renamed + rest;
  }
  return trackName;
}

// ---------- node-name collection / restore (duck-typed traverse) ----------
// collectNodeNames(root): names of every descendant (incl. root) in
// traversal order. Works on real three objects and on plain fakes with a
// traverse(fn) method — Node tests use fakes.
export function collectNodeNames(root) {
  const names = [];
  if (!root || typeof root.traverse !== 'function') return names;
  root.traverse((o) => { names.push(o && typeof o.name === 'string' ? o.name : ''); });
  return names;
}

// applyRenamePlan(root, renamedNames): assign the planned names back onto
// the nodes in traversal order, remembering each original name in
// node.userData._fbxMergerOrigName so a later re-merge can restore it
// first (re-merging must never rename an already-renamed name).
export function applyRenamePlan(root, renamedNames) {
  if (!root || typeof root.traverse !== 'function') return 0;
  let i = 0;
  let changed = 0;
  root.traverse((o) => {
    if (!o) return;
    const planned = renamedNames[i++];
    if (planned === undefined) return;
    if (o.userData && o.userData._fbxMergerOrigName === undefined) {
      o.userData._fbxMergerOrigName = o.name;
    }
    if (o.name !== planned) { o.name = planned; changed++; }
  });
  return changed;
}

// restoreOriginalNames(root): undo applyRenamePlan using the stored
// originals. Returns how many nodes were restored.
export function restoreOriginalNames(root) {
  if (!root || typeof root.traverse !== 'function') return 0;
  let restored = 0;
  root.traverse((o) => {
    if (!o || !o.userData) return;
    const orig = o.userData._fbxMergerOrigName;
    if (orig !== undefined) {
      if (o.name !== orig) { o.name = orig; restored++; }
      delete o.userData._fbxMergerOrigName;
    }
  });
  return restored;
}

// buildRenameMap(originalNames, renamedNames): { oldName: newName } for
// the names that actually changed (first occurrence wins when a name
// repeats inside one file — the rename plan already guarantees the map
// keys are the pre-rename names).
export function buildRenameMap(originalNames, renamedNames) {
  const map = {};
  const len = Math.min((originalNames || []).length, (renamedNames || []).length);
  for (let i = 0; i < len; i++) {
    const from = originalNames[i];
    const to = renamedNames[i];
    if (from && to && from !== to && map[from] === undefined) map[from] = to;
  }
  return map;
}

// ---------- layout offsets (pure) ----------
// defaultGap(widths): side-by-side gap = 25% of the widest file, at least
// 0.2 units — scales with the files instead of assuming metres or cm.
export function defaultGap(widths) {
  const list = (widths || []).filter((w) => Number.isFinite(w) && w > 0);
  if (!list.length) return 0.5;
  return Math.max(0.2, 0.25 * Math.max(...list));
}

// computeSideOffsets(widths, gap): X centre of each file so the files sit
// edge to edge with `gap` between them, whole row centred on x=0.
// widths = per-file bounding-box X sizes. Returns centres, same length.
export function computeSideOffsets(widths, gap) {
  const ws = (widths || []).map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const g = Number.isFinite(gap) && gap >= 0 ? gap : 0;
  const total = ws.reduce((s, w) => s + w, 0) + g * Math.max(0, ws.length - 1);
  const centres = [];
  let x = -total / 2;
  for (const w of ws) {
    centres.push(x + w / 2);
    x += w + g;
  }
  return centres;
}

// computeLayoutOffsets(mode, widths, gap, manualOffsets): the single
// entry point the app uses. 'stack' -> all zeros. 'side' -> auto offsets
// unless manualOffsets (array of numbers, one per file) is given.
export function computeLayoutOffsets(mode, widths, gap, manualOffsets) {
  const n = (widths || []).length;
  if (mode === 'stack') return new Array(n).fill(0);
  if (Array.isArray(manualOffsets) && manualOffsets.length === n &&
      manualOffsets.every((v) => Number.isFinite(v))) {
    return manualOffsets.slice();
  }
  return computeSideOffsets(widths, gap);
}

// parseOffsetList(text, count): "0, 2.5, -1" -> { offsets, error }.
// error is a Vietnamese message; offsets is null on error. Empty text
// means "auto" -> { offsets: null, error: null }.// computeNormalizeFactors(heights, enabled): scale factors that make
// every file as tall as the first one. Real files disagree wildly about
// units — e.g. a Mixamo FBX ~1.8 units tall next to an nv2 FBX ~180 units
// tall — so without this the small file is an invisible speck in the
// merged preview. factors[0] is always 1; a file with a missing/zero
// height also gets 1 (never scaled). Disabled -> all 1 (original scales
// kept, logged as such).
export function computeNormalizeFactors(heights, enabled) {
  const hs = (heights || []).map((h) => (Number.isFinite(h) && h > 0 ? h : 0));
  if (!enabled || !hs.length || !hs[0]) return hs.map(() => 1);
  return hs.map((h) => (h > 0 ? hs[0] / h : 1));
}

export function parseOffsetList(text, count) {
  const raw = (text || '').trim();
  if (!raw) return { offsets: null, error: null };
  const parts = raw.split(/[,\s;]+/).filter(Boolean);
  if (parts.length !== count) {
    return { offsets: null, error: `Cần đúng ${count} số (đã nhập ${parts.length}), cách nhau bằng dấu phẩy.` };
  }
  const offsets = [];
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isFinite(v)) return { offsets: null, error: `"${p}" không phải là số.` };
    offsets.push(v);
  }
  return { offsets, error: null };
}

// ---------- clip selection (pure) ----------
// selectClipKeys(mode, files, manualSet): files = [{ clips: [names] }];
// manualSet = Set of "fileIndex:clipIndex" keys (manual mode only).
// Returns [{ fileIndex, clipIndex, name }] in file order.
export function selectClipKeys(mode, files, manualSet) {
  const out = [];
  (files || []).forEach((f, fi) => {
    (f.clips || []).forEach((name, ci) => {
      if (mode === 'all') out.push({ fileIndex: fi, clipIndex: ci, name });
      else if (mode === 'first' && fi === 0) out.push({ fileIndex: fi, clipIndex: ci, name });
      else if (mode === 'manual' && manualSet && manualSet.has(`${fi}:${ci}`)) {
        out.push({ fileIndex: fi, clipIndex: ci, name });
      }
    });
  });
  return out;
}

// ---------- merge stats / sizes (pure) ----------
// mergeStatsSummary(fileStats): fileStats = [{ meshes, bones, clips,
// verts, tris, fileSize }] -> summed totals + file count.
export function mergeStatsSummary(fileStats) {
  const total = { files: 0, meshes: 0, bones: 0, clips: 0, verts: 0, tris: 0, fileSize: 0 };
  for (const s of fileStats || []) {
    total.files++;
    total.meshes += s.meshes || 0;
    total.bones += s.bones || 0;
    total.clips += s.clips || 0;
    total.verts += s.verts || 0;
    total.tris += s.tris || 0;
    total.fileSize += s.fileSize || 0;
  }
  return total;
}

// sizeDeltaLabel(beforeBytes, afterBytes): "3,13 MB → 2,41 MB (−23%)"
// (uses a comma decimal separator like the rest of the UI). Returns
// { label, pct } where pct is negative when the output is smaller.
export function sizeDeltaLabel(beforeBytes, afterBytes) {
  const fmt = (n) => {
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1).replace('.', ',')} KB`;
    return `${(n / 1048576).toFixed(2).replace('.', ',')} MB`;
  };
  if (!Number.isFinite(beforeBytes) || beforeBytes <= 0 ||
      !Number.isFinite(afterBytes) || afterBytes < 0) {
    return { label: `${fmt(beforeBytes)} → ${fmt(afterBytes)}`, pct: null };
  }
  const pct = Math.round((afterBytes / beforeBytes - 1) * 100);
  const sign = pct > 0 ? '+' : '';
  return { label: `${fmt(beforeBytes)} → ${fmt(afterBytes)} (${sign}${pct}%)`, pct };
}

// buildExportFileName(count): "merged-3-files.glb".
export function buildExportFileName(count) {
  const n = Number.isFinite(count) && count > 0 ? Math.round(count) : 0;
  return n > 0 ? `merged-${n}-files.glb` : 'merged.glb';
}

// sanitizeGroupName(fileName): "nhanvat2_Rigged_Anims.fbx" ->
// "nhanvat2_Rigged_Anims" (safe as a three.js group name / log label).
export function sanitizeGroupName(fileName) {
  const base = String(fileName || 'file').replace(/\.[^.]*$/, '');
  const clean = base.replace(/[^\w\-À-ỹ]+/g, '_').replace(/^_+|_+$/g, '');
  return clean || 'file';
}

// validateMergeInput(fileCount): Vietnamese error or null when OK.
export function validateMergeInput(fileCount) {
  if (!fileCount || fileCount < 1) return 'Chưa có file FBX nào — hãy thêm ít nhất 2 file để gộp.';
  if (fileCount < 2) return 'Cần ít nhất 2 file FBX để gộp — hiện chỉ có 1 file.';
  return null;
}

// logLine(text, when): "[19:23:46] text" (defaults to now).
export function logLine(text, when) {
  const d = when instanceof Date ? when : new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `[${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}] ${text}`;
}

// =====================================================================
// BROWSER APP — runs only when `document` exists (Node test imports the
// pure helpers above and never reaches this block).
// =====================================================================
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  // Element handles, keyed camelCase (HTML ids are hyphenated).
  const ELS = {
    btnWhat: 'btn-what', whatBox: 'what-box', mergeStatus: 'merge-status',
    btnAdd: 'btn-add', fileInput: 'file-input', fileList: 'file-list',
    layoutSide: 'layout-side', layoutStack: 'layout-stack',
    optGap: 'opt-gap', optOffsets: 'opt-offsets', optNormalize: 'opt-normalize',
    clipAll: 'clip-all', clipFirst: 'clip-first', clipManual: 'clip-manual',
    clipPicker: 'clip-picker',
    btnMerge: 'btn-merge', btnExport: 'btn-export', btnClear: 'btn-clear',
    btnFit: 'btn-fit', btnWire: 'btn-wire', btnGrid: 'btn-grid',
    btnPlay: 'btn-play', btnPause: 'btn-pause', clipSelect: 'clip-select',
    clipTime: 'clip-time', viewport: 'viewport', emptyState: 'empty-state',
    dropHint: 'drop-hint', mergeProgress: 'merge-progress',
    progressBar: 'progress-bar', progressPct: 'progress-pct',
    progressStep: 'progress-step', btnCancel: 'btn-cancel',
    steps: 'steps', nextLabel: 'next-label', results: 'results',
    mergeLog: 'merge-log', toast: 'toast',
  };
  const els = {};
  for (const [key, id] of Object.entries(ELS)) els[key] = $(id);

  let THREE = null, OrbitControls = null, FBXLoader = null, GLTFExporter = null;
  let renderer = null, scene = null, camera = null, controls = null;
  let gridHelper = null, clock = null, mixer = null, activeAction = null;
  let renderLoop = null; // named so export can pause/resume the loop
  let viewModeWire = false;
  // files: [{ id, name, size, group, animations, stats, clipNames }]
  let files = [];
  let fileSeq = 0;
  let mergedRoot = null;      // THREE.Group holding the merged scene
  let mergedClips = [];       // renamed AnimationClips included in export
  let mergedStats = null;
  let exportedBytes = null;
  let cancelRequested = false;
  let busy = false;           // a long load/merge/export is running
  let currentReader = null;   // FileReader of the file being read (abortable)

  function toast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => els.toast.classList.remove('show'), 4000);
  }
  function setStatus(text, ok) {
    if (!els.mergeStatus) return;
    els.mergeStatus.textContent = text;
    els.mergeStatus.classList.toggle('ok', !!ok);
    els.mergeStatus.classList.toggle('bad', !ok);
  }
  function log(text) {
    if (!els.mergeLog) return;
    const li = document.createElement('li');
    li.textContent = logLine(text);
    els.mergeLog.appendChild(li);
    els.mergeLog.scrollTop = els.mergeLog.scrollHeight;
  }
  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
  }
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));

  // ---------- progress bar (real % + step name + real Cancel) ----------
  function showProgress(step, pct) {
    if (!els.mergeProgress) return;
    els.mergeProgress.hidden = false;
    if (els.progressStep) els.progressStep.textContent = step;
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    if (els.progressBar) els.progressBar.style.width = `${p}%`;
    if (els.progressPct) els.progressPct.textContent = `${p}%`;
  }
  function hideProgress() {
    if (els.mergeProgress) els.mergeProgress.hidden = true;
  }

  // ---------- three.js scene ----------
  async function initThree() {
    THREE = await import('three');
    ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
    ({ FBXLoader } = await import('three/addons/loaders/FBXLoader.js'));
    ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    els.viewport.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x101218);
    camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10000);
    camera.position.set(3, 2, 4);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.2));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(4, 6, 3);
    scene.add(dir);
    gridHelper = new THREE.GridHelper(10, 20, 0x4f8cff, 0x333845);
    scene.add(gridHelper);
    clock = new THREE.Clock();
    const resize = () => {
      const w = els.viewport.clientWidth, h = els.viewport.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(els.viewport);
    window.addEventListener('resize', resize);
    resize();
    renderer.setAnimationLoop(renderLoop = () => {
      const dt = clock.getDelta();
      if (mixer) mixer.update(dt);
      controls.update();
      renderer.render(scene, camera);
    });
  }

  // Pause the render loop while a synchronous heavy step (GLB export)
  // runs on the main thread, so it is not starved by software rendering;
  // resume it afterwards. No-ops before init.
  function pauseRenderLoop() { if (renderer) renderer.setAnimationLoop(null); }
  function resumeRenderLoop() { if (renderer && renderLoop) renderer.setAnimationLoop(renderLoop); }

  function fitCamera() {
    if (!mergedRoot || !camera) return;
    const box = new THREE.Box3().setFromObject(mergedRoot);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const dist = computeFitDistance(maxDim, 50, 1.25);
    camera.position.set(center.x + dist * 0.7, center.y + dist * 0.5, center.z + dist * 0.9);
    controls.target.copy(center);
    controls.update();
  }

  // ---------- file list / clip picker rendering ----------
  function renderFileList() {
    if (!els.fileList) return;
    els.fileList.innerHTML = '';
    if (!files.length) {
      const li = document.createElement('li');
      li.textContent = 'Chưa chọn file nào.';
      li.className = 'muted';
      els.fileList.appendChild(li);
      return;
    }
    files.forEach((f, i) => {
      const li = document.createElement('li');
      li.className = 'merge-file';
      const s = f.stats;
      li.innerHTML = `<b>${i + 1}. ${escapeHtml(f.name)}</b>
        <span class="muted">${formatBytes(f.size)} · ${s.meshes} mesh · ${s.bones} xương · ${s.clips} clip · ${formatNumber(s.tris)} tam giác</span>
        <span class="muted">Clip: ${f.clipNames.map(escapeHtml).join(', ') || '—'}</span>`;
      const rm = document.createElement('button');
      rm.textContent = '✕ Bỏ file';
      rm.className = 'file-remove';
      rm.title = `Bỏ ${f.name} khỏi danh sách`;
      rm.addEventListener('click', () => removeFile(f.id));
      li.appendChild(rm);
      els.fileList.appendChild(li);
    });
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderClipPicker() {
    if (!els.clipPicker) return;
    const manual = els.clipManual && els.clipManual.checked;
    els.clipPicker.innerHTML = '';
    if (!manual) {
      els.clipPicker.innerHTML = '<p class="muted">Chọn “Chọn tay từng clip” ở trên để tích từng clip giữ lại khi xuất.</p>';
      return;
    }
    if (!files.length) {
      els.clipPicker.innerHTML = '<p class="muted">Chưa có file nào — hãy thêm file FBX trước.</p>';
      return;
    }
    files.forEach((f, fi) => {
      const h = document.createElement('h4');
      h.textContent = `${fi + 1}. ${f.name}`;
      els.clipPicker.appendChild(h);
      if (!f.clipNames.length) {
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = 'File này không có clip.';
        els.clipPicker.appendChild(p);
        return;
      }
      f.clipNames.forEach((name, ci) => {
        const label = document.createElement('label');
        label.className = 'clip-check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        cb.dataset.key = `${fi}:${ci}`;
        label.appendChild(cb);
        label.appendChild(document.createTextNode(` ${name}`));
        els.clipPicker.appendChild(label);
      });
    });
  }

  function currentClipMode() {
    if (els.clipFirst && els.clipFirst.checked) return 'first';
    if (els.clipManual && els.clipManual.checked) return 'manual';
    return 'all';
  }
  function currentLayoutMode() {
    return els.layoutStack && els.layoutStack.checked ? 'stack' : 'side';
  }
  function manualClipSet() {
    const set = new Set();
    els.clipPicker.querySelectorAll('input[type=checkbox]').forEach((cb) => {
      if (cb.checked) set.add(cb.dataset.key);
    });
    return set;
  }

  function refreshButtons() {
    const hasFiles = files.length > 0;
    const hasMerged = !!mergedRoot;
    if (els.btnMerge) els.btnMerge.disabled = busy || !hasFiles;
    if (els.btnExport) els.btnExport.disabled = busy || !hasMerged;
    if (els.btnClear) els.btnClear.disabled = busy || !hasFiles;
    if (els.btnFit) els.btnFit.disabled = !hasMerged;
    if (els.btnPlay) els.btnPlay.disabled = !mergedClips.length;
    if (els.btnPause) els.btnPause.disabled = !mergedClips.length;
    if (els.clipSelect) els.clipSelect.disabled = !mergedClips.length;
  }

  // ---------- loading FBX files (chunked, cancellable) ----------
  function readFileBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      currentReader = reader;
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`Không đọc được file ${file.name}`));
      reader.onabort = () => reject(new Error('cancelled'));
      reader.readAsArrayBuffer(file);
    }).finally(() => { currentReader = null; });
  }

  async function addFiles(fileList) {
    const picked = [...fileList].filter((f) => /\.fbx$/i.test(f.name));
    const rejected = [...fileList].filter((f) => !/\.fbx$/i.test(f.name));
    if (rejected.length) {
      toast(`Bỏ qua ${rejected.length} file không phải .fbx: ${rejected.map((f) => f.name).join(', ')}`);
      log(`Bỏ qua ${rejected.length} file không phải .fbx.`);
    }
    if (!picked.length) return;
    if (busy) { toast('Đang xử lý — hãy chờ xong hoặc bấm Hủy.'); return; }
    busy = true;
    cancelRequested = false;
    refreshButtons();
    setStep(0);
    let added = 0;
    try {
      for (let i = 0; i < picked.length; i++) {
        const file = picked[i];
        showProgress(`Đang đọc file ${i + 1}/${picked.length}: ${file.name}`, (i / picked.length) * 50);
        await yieldUI();
        if (cancelRequested) throw new Error('cancelled');
        let buffer;
        try {
          buffer = await readFileBuffer(file);
        } catch (e) {
          if (e && e.message === 'cancelled') throw e;
          log(`Lỗi đọc ${file.name}: ${e.message}`);
          continue;
        }
        if (cancelRequested) throw new Error('cancelled');
        // Validate the FBX header before parsing (fast, catches wrong files).
        let headerOk = false;
        try { headerOk = isFBX(new Uint8Array(buffer.slice(0, 64))); } catch (e) { headerOk = false; }
        if (!headerOk) {
          log(`Bỏ qua ${file.name}: không phải file FBX (sai header).`);
          toast(`${file.name} không phải file FBX.`);
          continue;
        }
        showProgress(`Đang phân tích FBX ${i + 1}/${picked.length}: ${file.name}`, 50 + ((i + 0.5) / picked.length) * 50);
        await yieldUI();
        if (cancelRequested) throw new Error('cancelled');
        const loader = new FBXLoader();
        let group;
        try {
          group = loader.parse(buffer, '');
        } catch (e) {
          log(`Lỗi phân tích ${file.name}: ${e.message}`);
          toast(`Không phân tích được ${file.name}.`);
          continue;
        }
        const animations = group.animations || [];
        const stats = collectFBXStats(group, file.size, animations);
        files.push({
          id: ++fileSeq,
          name: file.name,
          size: file.size,
          group,
          animations,
          stats,
          clipNames: animations.map((c) => c.name || '(không tên)'),
        });
        added++;
        log(`Đã nạp ${file.name}: ${stats.meshes} mesh, ${stats.bones} xương, ${stats.clips} clip (${stats.clipNames.join(', ') || '—'}), ${formatBytes(file.size)}.`);
      }
      if (added) {
        clearMerged('Đã thêm file mới — hãy bấm “Gộp scene” lại.');
        setStatus(`Đã nạp ${files.length} file`, true);
        setStep(1);
        if (els.nextLabel) els.nextLabel.textContent = 'Tiếp theo: chọn tùy chọn gộp rồi bấm “Gộp scene”.';
      }
    } catch (e) {
      if (e && e.message === 'cancelled') {
        log('Đã hủy nạp file (giữ lại các file đã nạp xong trước đó).');
        toast('Đã hủy.');
      } else {
        log(`Lỗi nạp file: ${e.message}`);
        toast(`Lỗi: ${e.message}`);
      }
    } finally {
      busy = false;
      hideProgress();
      renderFileList();
      renderClipPicker();
      refreshButtons();
    }
  }

  function removeFile(id) {
    const idx = files.findIndex((f) => f.id === id);
    if (idx < 0) return;
    const [gone] = files.splice(idx, 1);
    log(`Đã bỏ file ${gone.name} khỏi danh sách.`);
    if (mergedRoot) clearMerged('Đã bỏ 1 file — scene đã gộp cũ đã xóa, hãy bấm “Gộp scene” lại.');
    renderFileList();
    renderClipPicker();
    refreshButtons();
  }

  function clearMerged(note) {
    if (mergedRoot && scene) {
      scene.remove(mergedRoot);
      mergedRoot = null;
    }
    if (mixer) { mixer.stopAllAction(); mixer = null; }
    activeAction = null;
    mergedClips = [];
    mergedStats = null;
    exportedBytes = null;
    if (els.clipSelect) els.clipSelect.innerHTML = '';
    if (els.clipTime) els.clipTime.textContent = '0:00 / 0:00';
    if (els.emptyState) els.emptyState.style.display = 'flex';
    if (note) log(note);
    renderResults();
    refreshButtons();
  }

  // ---------- merge ----------
  async function mergeScene() {
    const err = validateMergeInput(files.length);
    if (err) { toast(err); log(err); return; }
    if (busy) return;
    const layout = currentLayoutMode();
    const clipMode = currentClipMode();
    const gapInput = els.optGap ? parseFloat(els.optGap.value) : NaN;
    const gap = Number.isFinite(gapInput) && gapInput >= 0 ? gapInput : null;
    const parsedOffsets = parseOffsetList(els.optOffsets ? els.optOffsets.value : '', files.length);
    if (parsedOffsets.error) { toast(parsedOffsets.error); log(`Offset nhập tay lỗi: ${parsedOffsets.error}`); return; }
    busy = true;
    cancelRequested = false;
    refreshButtons();
    setStep(1);
    try {
      // 1. Restore original names (a re-merge must never rename renames).
      showProgress('Đang khôi phục tên gốc…', 5);
      await yieldUI();
      files.forEach((f) => restoreOriginalNames(f.group));

      // 2. Measure each file's bounding box (for auto side-by-side gaps
      //    and for height normalisation — see computeNormalizeFactors).
      const boxes = files.map((f) => {
        const box = new THREE.Box3().setFromObject(f.group);
        return box.isEmpty() ? null : box.getSize(new THREE.Vector3());
      });
      const normalize = !els.optNormalize || els.optNormalize.checked;
      const factors = computeNormalizeFactors(boxes.map((s) => (s ? s.y : 0)), normalize);
      const widths = boxes.map((s, i) => (s ? s.x * factors[i] : 0));
      factors.forEach((fac, i) => {
        if (fac !== 1) {
          log(`File ${i + 1} (${files[i].name}): chiều cao ${boxes[i].y.toFixed(2)} → chuẩn hóa ×${fac.toFixed(4)} về bằng file 1 (${boxes[0].y.toFixed(2)}).`);
        }
      });
      if (!normalize) log('Giữ nguyên tỉ lệ gốc của từng file (không chuẩn hóa chiều cao).');
      const useGap = gap !== null ? gap : defaultGap(widths);
      const offsets = computeLayoutOffsets(layout, widths, useGap, parsedOffsets.offsets);
      log(`Bố cục: ${MERGE_LAYOUT_LABELS[layout]}${layout === 'side' ? `, khoảng cách ${useGap.toFixed(2)}` : ''}. Offset X: [${offsets.map((o) => o.toFixed(2)).join(', ')}].`);

      // 3. Plan + apply node/bone renames across files.
      showProgress('Đang xử lý trùng tên node/xương…', 25);
      await yieldUI();
      if (cancelRequested) throw new Error('cancelled');
      const nameLists = files.map((f) => collectNodeNames(f.group));
      const plan = planRenames(nameLists);
      const renameMaps = [];
      files.forEach((f, i) => {
        const changed = applyRenamePlan(f.group, plan.renamed[i]);
        renameMaps.push(buildRenameMap(nameLists[i], plan.renamed[i]));
        if (changed) log(`File ${i + 1} (${f.name}): đổi tên ${changed} node/xương trùng.`);
      });
      if (plan.collisions === 0) log('Không có tên node/xương nào trùng nhau.');
      else {
        log(`Đã đổi tên ${plan.collisions} tên trùng (ghi rõ từng tên):`);
        plan.renames.forEach((r) => log(`  • file ${r.fileIndex + 1}: “${r.from}” → “${r.to}”`));
      }

      // 4. Select + rename clips.
      showProgress('Đang chọn clip giữ lại…', 45);
      await yieldUI();
      if (cancelRequested) throw new Error('cancelled');
      const clipFiles = files.map((f) => ({ clips: f.clipNames }));
      const selected = selectClipKeys(clipMode, clipFiles, manualClipSet());
      const clipPlan = planClipNames(selected.map((s) => ({ fileIndex: s.fileIndex, name: s.name })));
      if (clipPlan.collisions) {
        log(`Đã đổi tên ${clipPlan.collisions} clip trùng tên:`);
        clipPlan.renames.forEach((r) => log(`  • file ${r.fileIndex + 1}: clip “${r.from}” → “${r.to}”`));
      }
      mergedClips = selected.map((s, i) => {
        const src = files[s.fileIndex].animations[s.clipIndex];
        const clip = src.clone();
        clip.name = clipPlan.names[i];
        const map = renameMaps[s.fileIndex];
        clip.tracks.forEach((t) => { t.name = renameTrackName(t.name, map); });
        return clip;
      });
      log(`Giữ lại ${mergedClips.length} clip (${CLIP_MODE_LABELS[clipMode]}): ${mergedClips.map((c) => c.name).join(', ') || '—'}.`);

      // 5. Assemble the merged scene.
      showProgress('Đang ráp scene đã gộp…', 65);
      await yieldUI();
      if (cancelRequested) throw new Error('cancelled');
      if (mergedRoot && scene) scene.remove(mergedRoot);
      mergedRoot = new THREE.Group();
      mergedRoot.name = 'MergedScene';
      files.forEach((f, i) => {
        const wrapper = new THREE.Group();
        wrapper.name = sanitizeGroupName(f.name);
        wrapper.position.x = offsets[i];
        if (factors[i] !== 1) wrapper.scale.setScalar(factors[i]);
        wrapper.add(f.group);
        mergedRoot.add(wrapper);
        log(`File ${i + 1}: ${f.name} đặt tại X = ${offsets[i].toFixed(2)}${factors[i] !== 1 ? `, tỉ lệ ×${factors[i].toFixed(4)}` : ''}.`);
      });
      scene.add(mergedRoot);
      mergedStats = mergeStatsSummary(files.map((f) => f.stats));
      if (els.emptyState) els.emptyState.style.display = 'none';
      if (els.dropHint) els.dropHint.hidden = false;

      // 6. Clip player + fit.
      showProgress('Đang căn camera…', 85);
      await yieldUI();
      setupClipPlayer();
      fitCamera();
      showProgress('Xong', 100);
      setStatus(`Đã gộp ${files.length} file · ${mergedStats.meshes} mesh · ${mergedStats.bones} xương · ${mergedClips.length} clip`, true);
      setStep(2);
      if (els.nextLabel) els.nextLabel.textContent = 'Tiếp theo: xem trước scene đã gộp, rồi bấm “Xuất GLB”.';
      log(`Đã gộp xong: ${mergedStats.meshes} mesh, ${mergedStats.bones} xương, ${mergedStats.clips} clip gốc → giữ ${mergedClips.length} clip, ${formatNumber(mergedStats.tris)} tam giác.`);
      renderResults();
    } catch (e) {
      if (e && e.message === 'cancelled') {
        log('Đã hủy gộp scene.');
        toast('Đã hủy gộp.');
      } else {
        log(`Lỗi gộp scene: ${e.message}`);
        toast(`Lỗi gộp: ${e.message}`);
      }
    } finally {
      busy = false;
      hideProgress();
      refreshButtons();
    }
  }

  function setupClipPlayer() {
    if (els.clipSelect) {
      els.clipSelect.innerHTML = '';
      mergedClips.forEach((c, i) => {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = `${c.name} (${formatClipTime(c.duration)})`;
        els.clipSelect.appendChild(o);
      });
    }
    if (mixer) { mixer.stopAllAction(); mixer = null; }
    activeAction = null;
    if (mergedRoot && mergedClips.length) {
      mixer = new THREE.AnimationMixer(mergedRoot);
    }
    updateClipTime();
  }

  function updateClipTime() {
    if (!els.clipTime) return;
    const clip = mergedClips[Number(els.clipSelect ? els.clipSelect.value : 0) || 0];
    const dur = clip ? clip.duration : 0;
    const t = activeAction ? activeAction.time : 0;
    els.clipTime.textContent = `${formatClipTime(t)} / ${formatClipTime(dur)}`;
  }

  function playClip() {
    const clip = mergedClips[Number(els.clipSelect ? els.clipSelect.value : 0) || 0];
    if (!clip || !mixer) return;
    if (activeAction) activeAction.stop();
    activeAction = mixer.clipAction(clip, mergedRoot);
    activeAction.play();
    log(`Đang phát clip đã gộp: ${clip.name}.`);
    const tick = () => {
      if (activeAction && activeAction.isRunning()) {
        updateClipTime();
        requestAnimationFrame(tick);
      } else updateClipTime();
    };
    tick();
  }
  function pauseClip() {
    if (activeAction) { activeAction.paused = true; log('Đã tạm dừng clip.'); }
    updateClipTime();
  }

  // ---------- export GLB ----------
  async function exportGLB() {
    if (!mergedRoot) { toast('Chưa có scene đã gộp — hãy bấm “Gộp scene” trước.'); return; }
    if (busy) return;
    busy = true;
    cancelRequested = false;
    refreshButtons();
    setStep(2);
    showProgress('Đang xuất GLB…', 30);
    const beforeBytes = mergedStats ? mergedStats.fileSize : 0;
    pauseRenderLoop();
    try {
      const exporter = new GLTFExporter();
      const result = await new Promise((resolve, reject) => {
        exporter.parse(mergedRoot, resolve, reject, {
          binary: true,
          animations: mergedClips,
          includeCustomExtensions: false,
        });
      });
      showProgress('Đang tạo file tải về…', 85);
      await yieldUI();
      const blob = result instanceof ArrayBuffer ? new Blob([result], { type: 'model/gltf-binary' })
        : new Blob([result], { type: 'model/gltf+json' });
      exportedBytes = blob.size;
      const fileName = buildExportFileName(files.length);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      const delta = sizeDeltaLabel(beforeBytes, exportedBytes);
      log(`Đã xuất ${fileName}: ${delta.label} (tổng FBX vào ${formatBytes(beforeBytes)} → GLB ${formatBytes(exportedBytes)}).`);
      log(NO_FBX_EXPORT_NOTE);
      setStatus(`Đã xuất ${fileName}`, true);
      setStep(3);
      if (els.nextLabel) els.nextLabel.textContent = `Đã xuất xong: ${fileName}. Mở lại file GLB bằng glTF Viewer để kiểm tra.`;
      toast(`Đã tải về ${fileName}.`);
      renderResults();
    } catch (e) {
      log(`Lỗi xuất GLB: ${e.message}`);
      toast(`Lỗi xuất GLB: ${e.message}`);
    } finally {
      resumeRenderLoop();
      busy = false;
      hideProgress();
      refreshButtons();
    }
  }

  function renderResults() {
    if (!els.results) return;
    if (!mergedStats) {
      els.results.innerHTML = '<p class="muted">Kích thước trước/sau và thống kê scene đã gộp sẽ xuất hiện ở đây sau khi bấm “Gộp scene”.</p>';
      return;
    }
    const s = mergedStats;
    const delta = exportedBytes !== null
      ? sizeDeltaLabel(s.fileSize, exportedBytes).label
      : `${formatBytes(s.fileSize)} → (chưa xuất)`;
    els.results.innerHTML = `
      <div class="stat-grid">
        <div><b>${s.files}</b><span>file FBX đã gộp</span></div>
        <div><b>${formatNumber(s.tris)}</b><span>tam giác</span></div>
        <div><b>${s.meshes}</b><span>mesh</span></div>
        <div><b>${s.bones}</b><span>xương</span></div>
        <div><b>${mergedClips.length}</b><span>clip giữ lại (gốc: ${s.clips})</span></div>
        <div><b>${formatNumber(s.verts)}</b><span>đỉnh</span></div>
      </div>
      <p style="margin-top:10px"><b>Kích thước:</b> ${delta}</p>
      <p class="muted">${NO_FBX_EXPORT_NOTE}</p>`;
  }

  function clearAll() {
    if (busy) return;
    files = [];
    clearMerged();
    if (els.mergeLog) els.mergeLog.innerHTML = '';
    log('Đã xóa tất cả file.');
    setStatus('Chưa tải mô hình', false);
    setStep(0);
    if (els.nextLabel) els.nextLabel.textContent = 'Tiếp theo: thêm ít nhất 2 file .fbx.';
    renderFileList();
    renderClipPicker();
    refreshButtons();
  }

  // ---------- wiring ----------
  function wire() {
    if (els.btnWhat) els.btnWhat.addEventListener('click', () => els.whatBox.classList.toggle('open'));
    if (els.btnAdd) els.btnAdd.addEventListener('click', () => els.fileInput.click());
    if (els.fileInput) els.fileInput.addEventListener('change', (e) => {
      addFiles(e.target.files);
      e.target.value = '';
    });
    // Drag & drop onto the viewport.
    if (els.viewport) {
      ['dragenter', 'dragover'].forEach((ev) => els.viewport.addEventListener(ev, (e) => {
        e.preventDefault();
        els.viewport.classList.add('dragging');
      }));
      ['dragleave', 'drop'].forEach((ev) => els.viewport.addEventListener(ev, (e) => {
        e.preventDefault();
        els.viewport.classList.remove('dragging');
      }));
      els.viewport.addEventListener('drop', (e) => {
        if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      });
    }
    if (els.btnMerge) els.btnMerge.addEventListener('click', mergeScene);
    if (els.btnExport) els.btnExport.addEventListener('click', exportGLB);
    if (els.btnClear) els.btnClear.addEventListener('click', clearAll);
    if (els.btnFit) els.btnFit.addEventListener('click', fitCamera);
    if (els.btnWire) els.btnWire.addEventListener('click', () => {
      viewModeWire = !viewModeWire;
      els.btnWire.classList.toggle('on', viewModeWire);
      if (mergedRoot) mergedRoot.traverse((o) => {
        if ((o.isMesh || o.isSkinnedMesh) && o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => { m.wireframe = viewModeWire; });
        }
      });
    });
    if (els.btnGrid) els.btnGrid.addEventListener('click', () => {
      if (!gridHelper) return;
      gridHelper.visible = !gridHelper.visible;
      els.btnGrid.classList.toggle('on', gridHelper.visible);
    });
    if (els.btnPlay) els.btnPlay.addEventListener('click', () => {
      if (activeAction && activeAction.paused) { activeAction.paused = false; updateClipTime(); return; }
      playClip();
    });
    if (els.btnPause) els.btnPause.addEventListener('click', pauseClip);
    if (els.clipSelect) els.clipSelect.addEventListener('change', () => {
      if (activeAction) activeAction.stop();
      activeAction = null;
      updateClipTime();
    });
    if (els.btnCancel) els.btnCancel.addEventListener('click', () => {
      cancelRequested = true;
      if (currentReader) { try { currentReader.abort(); } catch (e) { /* already done */ } }
      log('Đã bấm Hủy — đang dừng ở bước an toàn tiếp theo…');
    });
    ['clipAll', 'clipFirst', 'clipManual'].forEach((key) => {
      if (els[key]) els[key].addEventListener('change', renderClipPicker);
    });
    if (els.layoutSide) els.layoutSide.addEventListener('change', () => {
      if (els.optOffsets) els.optOffsets.disabled = false;
    });
    if (els.layoutStack) els.layoutStack.addEventListener('change', () => {
      if (els.optOffsets) els.optOffsets.disabled = true;
    });
    renderFileList();
    renderClipPicker();
    renderResults();
    refreshButtons();
    setStatus('Chưa tải mô hình', false);
  }

  initThree().then(wire).catch((e) => {
    setStatus('Lỗi tải three.js', false);
    log(`Không tải được three.js r160 từ CDN: ${e.message}`);
    if (els.results) els.results.innerHTML = `<p class="warn">Không tải được three.js r160 từ CDN (cần mạng). Lỗi: ${escapeHtml(e.message)}</p>`;
  });
}
