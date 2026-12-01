// fbx-inspector-app.js — FBX Inspector browser app (browser only for the 3D part).
// Pure helpers are exported and Node-safe: no static `three` import, no
// top-level DOM access — the browser init only runs when `document` exists.
// The page is READ-ONLY: it parses an .fbx with FBXLoader and displays its
// structure (nodes, bones, clips, tracks, materials, textures, morphs) plus
// warnings. It never modifies, converts or rigs the file. Everything runs
// locally in the browser; nothing is uploaded.
// Loading progress reuses js/progress-bar.js (real step fractions + real
// Cancel between steps; FBXLoader.parse itself is one synchronous step, so
// Cancel takes effect at the next step boundary — see initApp).
import { t, getLang } from './i18n.js';

// Chuỗi mới dùng t('fbxMocap...') — key chưa có trong js/i18n.js (coordinator
// gộp sau) nên t() trả lại đúng key; mt() rơi về chuỗi VI ghi sẵn. Không sửa
// js/i18n.js trực tiếp. Bảng key đầy đủ (VI + EN) nằm trong báo cáo bàn giao.
export function mt(key, fallback) {
  const v = t(getLang(), key);
  return v === key ? fallback : v;
}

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

function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error('parseFBXHeader expects an ArrayBuffer, Uint8Array or Buffer');
}

// FBX header only (no full parse): binary files carry the version as a
// little-endian uint32 at offset 23, right after the 23-byte magic
// "Kaydara FBX Binary  \0". ASCII files carry "FBXVersion: NNNN" in the
// header comment block. Returns { format, version, versionLabel }.
// versionLabel is the familiar "7.7" style rendering of 7700.
export function parseFBXHeader(buf) {
  const u8 = toU8(buf);
  if (u8.length < 27) throw new Error('File FBX quá ngắn (dưới 27 byte)');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = String.fromCharCode(...u8.subarray(0, 7));
  if (magic === 'Kaydara') {
    const version = dv.getUint32(23, true);
    if (!version || version < 1000 || version > 9999) throw new Error('Không đọc được phiên bản FBX binary (offset 23)');
    return { format: 'binary', version, versionLabel: fbxVersionLabel(version) };
  }
  const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 4096)));
  const m = head.match(/FBXVersion\s*:\s*(\d{4})/);
  if (m) {
    const version = parseInt(m[1], 10);
    return { format: 'ascii', version, versionLabel: fbxVersionLabel(version) };
  }
  throw new Error('Không phải file FBX (không thấy magic binary "Kaydara" hay "FBXVersion" ASCII)');
}

export function fbxVersionLabel(version) {
  if (!version) return '—';
  // FBX version is major*1000 + minor*100: 7700 -> 7.7, 7400 -> 7.4.
  return `${Math.floor(version / 1000)}.${Math.floor((version % 1000) / 100)}`;
}

// "Hips.position" -> { node: 'Hips', property: 'position' }
// "mixamorig:LeftArm.quaternion" -> { node: 'mixamorig:LeftArm', property: 'quaternion' }
// "Head.morphTargetInfluences[2]" -> { node: 'Head', property: 'morph', morphIndex: 2 }
export function parseTrackName(name = '') {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { node: name || '(không rõ)', property: '(không rõ)', morphIndex: null };
  const node = name.slice(0, dot);
  const prop = name.slice(dot + 1);
  const morph = prop.match(/^morphTargetInfluences\[(\d+)\]$/);
  if (morph) return { node, property: 'morph', morphIndex: parseInt(morph[1], 10) };
  return { node, property: prop, morphIndex: null };
}

// One clip, summarised: duration, track count, total keys, per-track detail
// and an fps estimate. FBX itself stores no fps, so fps is ESTIMATED as
// 1 / (smallest positive gap between consecutive key times) across all
// tracks and is labelled as such everywhere it is shown.
export function describeClip(clip) {
  const tracks = (clip.tracks || []).map((t) => {
    const parsed = parseTrackName(t.name || '');
    const times = t.times || [];
    return {
      name: t.name || '(không tên)',
      node: parsed.node,
      property: parsed.property,
      morphIndex: parsed.morphIndex,
      keys: times.length,
      firstTime: times.length ? +times[0].toFixed(4) : null,
      lastTime: times.length ? +times[times.length - 1].toFixed(4) : null,
    };
  });
  const totalKeys = tracks.reduce((a, t) => a + t.keys, 0);
  let minGap = Infinity;
  for (const t of clip.tracks || []) {
    const times = t.times || [];
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - times[i - 1];
      if (gap > 0 && gap < minGap) minGap = gap;
    }
  }
  const fpsEstimate = Number.isFinite(minGap) ? Math.round((1 / minGap) * 100) / 100 : null;
  const duration = typeof clip.duration === 'number' ? clip.duration : 0;
  const frames = fpsEstimate ? Math.round(duration * fpsEstimate) + 1 : null;
  const joints = new Set(tracks.map((t) => t.node)).size;
  const base = {
    name: clip.name || '(không tên)',
    duration: Math.round(duration * 1000) / 1000,
    frames,
    fpsEstimate,
    tracks: tracks.length,
    totalKeys,
    trackDetails: tracks,
    joints,
  };
  base.mocap = describeMocapClip({ ...clip, duration }, base);
  return base;
}

// Metadata clip mocap cho 1 clip trong file FBX: fps (ước tính từ khoảng
// key nhỏ nhất — FBX không lưu FPS riêng), số frame, số khớp có track,
// thời lượng, tên clip. `desc` là kết quả describeClip của chính clip đó
// (tránh tính lại); không có desc thì tự tính từ clip thô.
// likelyMocap: 'cmu-like' khi fps ≈ 120 và khớp ≥ 20 (đúng dạng clip CMU
// 31 khớp 120 fps của repo) — chỉ là gợi ý, ghi rõ "có thể là"; fps 30/60
// hay khớp ít thì likelyMocap = null (không khẳng định nguồn). Clip nguồn
// video (GLB/BVH đã retarget từ studio, rồi xuất lại FBX) cũng hiện đúng
// metadata này — không lọc theo nguồn.
export function describeMocapClip(clip, desc = null) {
  const d = desc || describeClipLite(clip);
  const joints = d.joints ?? new Set((clip.tracks || []).map((t) => parseTrackName(t.name || '').node)).size;
  const fps = d.fpsEstimate ?? null;
  const frames = d.frames ?? null;
  const duration = d.duration ?? (typeof clip.duration === 'number' ? clip.duration : 0);
  const likelyMocap = fps !== null && Math.abs(fps - 120) < 1 && joints >= 20
    ? 'cmu-like' : null;
  return {
    name: d.name || clip.name || '(không tên)',
    duration,
    fpsEstimate: fps,
    frames,
    joints,
    tracks: d.tracks ?? (clip.tracks || []).length,
    totalKeys: d.totalKeys ?? 0,
    likelyMocap,
    likelySource: likelyMocap === 'cmu-like'
      ? 'Có thể là mocap CMU (120 fps, ≥20 khớp) — chỉ là gợi ý theo fps/khớp, không khẳng định nguồn file.'
      : 'Không đủ dấu hiệu nhận là mocap (fps/khớp không khớp dạng CMU 120 fps).',
    note: 'FPS và số khung là ước tính từ khoảng key nhỏ nhất (FBX không lưu FPS riêng).',
  };
}

// describeClip rút gọn (không đệ quy vào describeMocapClip) để
// describeMocapClip dùng khi không có desc sẵn.
export function describeClipLite(clip) {
  const tracks = clip.tracks || [];
  let minGap = Infinity;
  let totalKeys = 0;
  const nodes = new Set();
  for (const t of tracks) {
    const times = t.times || [];
    totalKeys += times.length;
    nodes.add(parseTrackName(t.name || '').node);
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - times[i - 1];
      if (gap > 0 && gap < minGap) minGap = gap;
    }
  }
  const fpsEstimate = Number.isFinite(minGap) ? Math.round((1 / minGap) * 100) / 100 : null;
  const duration = typeof clip.duration === 'number' ? clip.duration : 0;
  return {
    name: clip.name || '(không tên)',
    duration: Math.round(duration * 1000) / 1000,
    frames: fpsEstimate ? Math.round(duration * fpsEstimate) + 1 : null,
    fpsEstimate,
    tracks: tracks.length,
    totalKeys,
    joints: nodes.size,
  };
}

const MAP_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap', 'displacementMap', 'envMap'];

// One material, summarised. `maps` lists the texture slots actually set.
export function describeMaterial(mat) {
  const color = mat.color && typeof mat.color.getHexString === 'function'
    ? `#${mat.color.getHexString()}` : null;
  const maps = [];
  for (const slot of MAP_SLOTS) {
    if (mat[slot]) maps.push({ slot, texture: mat[slot].name || '(không tên)' });
  }
  return {
    name: mat.name || '(không tên)',
    type: mat.type || '(không rõ)',
    color,
    transparent: !!mat.transparent,
    opacity: typeof mat.opacity === 'number' ? mat.opacity : null,
    maps,
  };
}

// One texture, summarised. `source` is honest about what the browser has:
// 'nhúng' (data-URL / canvas — the pixels are inside the file or generated),
// 'ngoài' (an external file path — the .fbm folder is usually NOT present
// when a lone .fbx is dropped), 'thiếu' (a map slot points at a texture
// whose image never loaded).
export function describeTexture(tex) {
  const img = tex.image || null;
  let source = 'thiếu';
  let width = null, height = null;
  if (img) {
    width = typeof img.width === 'number' ? img.width : null;
    height = typeof img.height === 'number' ? img.height : null;
    const src = typeof img.src === 'string' ? img.src : '';
    if (src.startsWith('data:')) source = 'nhúng';
    else if (src) source = 'ngoài';
    else if (width || height) source = 'nhúng';
  }
  return {
    name: tex.name || (img && img.src ? String(img.src).split('/').pop() : '(không tên)'),
    source,
    width,
    height,
    file: img && typeof img.src === 'string' && !img.src.startsWith('data:') ? img.src : null,
  };
}

// Full structural analysis of a parsed FBX (a THREE Object3D `root` plus the
// animations array FBXLoader returns). Works on duck-typed objects, so the
// Node test can feed plain fakes. `bbox` is an optional plain
// { min:[x,y,z], max:[x,y,z], size:[x,y,z], center:[x,y,z] } — the browser
// computes it with THREE.Box3 and passes it in; without it bbox is null.
// UNITS: FBXLoader stores GlobalSettings.UnitScaleFactor on
// group.userData (r160: read, NOT applied). The factor is centimetres per
// file unit (1 = cm, 100 = m), so metres = raw * factor / 100. A Blender
// export in cm (factor 1) with raw height 101.045 is 1.010 m, NOT 101 m.
// Some producers OMIT the node entirely (thieulam-Rigged-FixedAxes-
// LowPoly-Grounded.fbx, FBX 7300: no UnitScaleFactor in GlobalSettings,
// verified by parsing the binary) — then the unit is GUESSED from the
// bounding-box magnitude (max dim > 10 -> cm, else m) and the guess is
// labelled as such in the report (unitGuessed: true) instead of silently
// assuming centimetres (which would report that file as 0.018 m tall).
export function analyzeFBX(root, animations = [], fileMeta = {}, bbox = null) {
  const nodes = [];
  const bones = [];
  const meshes = [];
  const materials = [];
  const textures = [];
  const morphs = [];
  const seenMaterials = new Set();
  const seenTextures = new Set();
  let unnamedNodes = 0;

  const walk = (obj, depth, parentName) => {
    const name = obj.name || '';
    if (!name) unnamedNodes++;
    const type = obj.isBone ? 'bone' : obj.isSkinnedMesh ? 'skinnedMesh' : obj.isMesh ? 'mesh'
      : obj.isCamera ? 'camera' : obj.isLight ? 'light' : 'node';
    const pos = obj.position ? [obj.position.x || 0, obj.position.y || 0, obj.position.z || 0] : [0, 0, 0];
    const node = {
      name: name || `(không tên ${type})`,
      type,
      depth,
      parent: parentName || null,
      position: pos.map((v) => Math.round(v * 10000) / 10000),
      children: [],
    };
    nodes.push(node);
    if (obj.isBone) {
      bones.push({ name: name || '(không tên)', parent: parentName || null, depth, position: node.position });
    }
    if (obj.isMesh || obj.isSkinnedMesh) {
      const geo = obj.geometry || {};
      const attrs = geo.attributes || {};
      const posAttr = attrs.position;
      const index = geo.index;
      const vertCount = posAttr ? posAttr.count : 0;
      const triCount = index ? Math.round(index.count / 3) : Math.round(vertCount / 3);
      meshes.push({
        name: name || '(không tên)',
        type,
        vertices: vertCount,
        triangles: triCount,
        morphTargets: obj.morphTargetDictionary ? Object.keys(obj.morphTargetDictionary) : [],
        material: null,
      });
      const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
      for (const m of mats) {
        if (!seenMaterials.has(m)) {
          seenMaterials.add(m);
          materials.push(describeMaterial(m));
        }
        for (const slot of MAP_SLOTS) {
          const tex = m[slot];
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            textures.push(describeTexture(tex));
          }
        }
      }
      if (obj.morphTargetDictionary && Object.keys(obj.morphTargetDictionary).length) {
        morphs.push({ mesh: name || '(không tên)', targets: Object.keys(obj.morphTargetDictionary) });
      }
    }
    for (const child of (obj.children || [])) {
      node.children.push(walk(child, depth + 1, name || null));
    }
    return node;
  };

  const tree = walk(root, 0, null);
  const clips = (animations || []).map(describeClip);
  let unitScaleFactor = (typeof fileMeta.unitScaleFactor === 'number' && fileMeta.unitScaleFactor > 0) ? fileMeta.unitScaleFactor : null;
  let unitGuessed = false;
  if (unitScaleFactor === null) {
    const maxDim = bbox ? Math.max(bbox.size[0], bbox.size[1], bbox.size[2]) : 0;
    unitScaleFactor = maxDim > 10 ? 1 : 100;
    unitGuessed = true;
  }
  const unitScale = unitScaleFactor / 100; // metres per file unit
  const scaleVec = (v) => v ? v.map((x) => Math.round(x * unitScale * 10000) / 10000) : null;
  const bboxMeters = bbox ? { min: scaleVec(bbox.min), max: scaleVec(bbox.max), size: scaleVec(bbox.size), center: scaleVec(bbox.center) } : null;
  const height = bboxMeters ? Math.round(bboxMeters.size[1] * 1000) / 1000 : null;
  const counts = {
    nodes: nodes.length,
    meshes: meshes.length,
    bones: bones.length,
    skins: meshes.filter((m) => m.type === 'skinnedMesh').length,
    clips: clips.length,
    materials: materials.length,
    textures: textures.length,
    morphTargets: morphs.reduce((a, m) => a + m.targets.length, 0),
    totalVertices: meshes.reduce((a, m) => a + m.vertices, 0),
    totalTriangles: meshes.reduce((a, m) => a + m.triangles, 0),
    unnamedNodes,
  };
  return {
    file: { name: fileMeta.name || '(không rõ)', size: fileMeta.size ?? null, format: fileMeta.format || null, version: fileMeta.version ?? null, versionLabel: fileMeta.versionLabel || null, unitScaleFactor, unitGuessed, unit: unitScaleFactor === 100 ? 'm' : unitScaleFactor === 1 ? 'cm' : `${unitScaleFactor} cm/unit` },
    counts,
    bbox,
    bboxMeters,
    height,
    tree,
    bones,
    meshes,
    clips,
    materials,
    textures,
    morphs,
  };
}

// Warnings over an analyzeFBX() report. Each warning: { level, code, message }.
export function buildWarnings(report) {
  const out = [];
  const boneNames = {};
  for (const b of report.bones) boneNames[b.name] = (boneNames[b.name] || 0) + 1;
  for (const [name, n] of Object.entries(boneNames)) {
    if (n > 1) out.push({ level: 'warn', code: 'DUP_BONE', message: `Xương trùng tên: "${name}" xuất hiện ${n} lần — retarget / bind theo tên sẽ nhầm xương.` });
  }
  if (report.counts.unnamedNodes > 0) {
    out.push({ level: 'warn', code: 'UNNAMED_NODE', message: `${report.counts.unnamedNodes} node không có tên — cây phân cấp hiển thị "(không tên …)" và không tìm được theo tên.` });
  }
  for (const clip of report.clips) {
    if (clip.tracks === 0 || clip.duration === 0) {
      out.push({ level: 'error', code: 'EMPTY_CLIP', message: `Clip rỗng: "${clip.name}" (0 track hoặc thời lượng 0).` });
    }
    for (const t of clip.trackDetails) {
      if (t.keys < 2) {
        out.push({ level: 'warn', code: 'TRACK_FEW_KEYS', message: `Track thiếu key: clip "${clip.name}" — track "${t.name}" chỉ có ${t.keys} key (cần ≥ 2 để nội suy).` });
      }
    }
  }
  for (const tex of report.textures) {
    if (tex.source === 'thiếu') {
      out.push({ level: 'warn', code: 'MISSING_TEXTURE', message: `Texture thiếu file: "${tex.name}" có slot map nhưng ảnh không tải được (thiếu thư mục .fbm hoặc file ngoài).` });
    } else if (tex.source === 'ngoài') {
      out.push({ level: 'warn', code: 'EXTERNAL_TEXTURE', message: `Texture ngoài: "${tex.name}" trỏ ra file ngoài "${tex.file || ''}" — mở một mình file .fbx sẽ mất texture này.` });
    }
  }
  if (report.counts.bones === 0 && report.counts.meshes > 0) {
    out.push({ level: 'warn', code: 'NO_BONES', message: 'File có mesh nhưng không có xương nào — file tĩnh (mesh-only), không rig được từ đây.' });
  }
  return out;
}

// The downloadable / copyable report: plain JSON, no THREE objects inside.
export function buildReport(analysis, warnings) {
  return {
    tool: 'FBX Inspector — Demo-Game3D',
    generatedAt: new Date().toISOString(),
    file: analysis.file,
    counts: analysis.counts,
    bbox: analysis.bbox,
    bboxMeters: analysis.bboxMeters,
    height: analysis.height,
    bones: analysis.bones,
    meshes: analysis.meshes,
    clips: analysis.clips,
    materials: analysis.materials,
    textures: analysis.textures,
    morphs: analysis.morphs,
    warnings,
    nodeTree: analysis.tree,
  };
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
  const { Viewer } = await import('./viewer.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const THREE = await import('three');
  const { createPipelineBar } = await import('./progress-bar.js');
  const $ = (id) => document.getElementById(id);
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const viewer = new Viewer($('viewport'));
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fmtVec = (v) => v ? `[${v.map((x) => (+x).toFixed(3)).join(', ')}]` : '—';
  let report = null;
  let analysis = null;

  const barWrap = $('progress-wrap');
  const { bar } = createPipelineBar(barWrap, {
    texts: {
      cancelBtn: 'Hủy', running: (d) => `Đang chạy ${d}`, done: (d) => `Xong trong ${d}`,
      stopped: (d) => `Dừng sau ${d}`, cancelledLabel: 'Đã hủy', cancelledAfter: (d) => `Đã hủy sau ${d}`,
      almostDone: 'Sắp xong', remaining: (d) => `Còn ~${d} (ước tính)`,
    },
  });
  barWrap.style.display = 'none';

  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  const resetView = () => { viewer.resetCamera(); if (viewer.model) viewer.fitModel(); };
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-reset-view2').addEventListener('click', resetView);
  $('btn-fit').addEventListener('click', () => viewer.fitModel());
  document.querySelectorAll('.insp-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.insp-tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.insp-panel').forEach((p) => p.classList.toggle('active', p.id === tab.dataset.tab));
    });
  });

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file .fbx.',
      'Tiếp theo: xem cây phân cấp, bảng xương và clip.',
      'Xong — xuất báo cáo JSON hoặc sao chép báo cáo.',
    ][n] || '';
  }

  function renderTree(node) {
    const kids = node.children.length
      ? `<ul>${node.children.map(renderTree).join('')}</ul>` : '';
    const tag = node.type !== 'node' ? ` <span class="tag">${esc(node.type)}</span>` : '';
    return `<li><details open><summary data-node="${esc(node.name)}" data-type="${esc(node.type)}" data-depth="${node.depth}" data-pos="${esc(fmtVec(node.position))}" data-kids="${node.children.length}">${esc(node.name)}${tag}</summary>${kids}</details></li>`;
  }

  const table = (head, rows) => `<div class="table-scroll"><table class="kv"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

  function renderAll() {
    const c = analysis.counts;
    $('results').innerHTML = `<div class="stat-grid">
      <div><b>FBX ${esc(analysis.file.versionLabel || '—')}</b><span>Phiên bản (${esc(analysis.file.format || '—')})</span></div>
      <div><b>${esc(formatBytes(analysis.file.size))}</b><span>Dung lượng file</span></div>
      <div><b>${c.nodes}</b><span>Node</span></div>
      <div><b>${c.meshes}</b><span>Mesh</span></div>
      <div><b>${c.bones}</b><span>Xương</span></div>
      <div><b>${c.clips}</b><span>Clip hoạt ảnh</span></div>
      <div><b>${c.materials}</b><span>Vật liệu</span></div>
      <div><b>${c.textures}</b><span>Texture</span></div>
      <div><b>${formatNumber(c.totalTriangles)}</b><span>Tam giác</span></div>
      <div><b>${formatNumber(c.totalVertices)}</b><span>Đỉnh</span></div>
      <div><b>${c.morphTargets}</b><span>Morph target</span></div>
      <div><b>${analysis.height === null ? '—' : analysis.height.toFixed(3) + ' m'}</b><span>Chiều cao (bbox Y)</span></div>
    </div>
    <p class="muted" style="margin-top:8px">Bounding box: min ${esc(fmtVec(analysis.bboxMeters?.min))} · max ${esc(fmtVec(analysis.bboxMeters?.max))} · kích thước ${esc(fmtVec(analysis.bboxMeters?.size))} (m)${analysis.file.unitGuessed ? ` — file không khai báo đơn vị, suy đoán là ${esc(analysis.file.unit)} theo độ lớn bbox (hệ số ${analysis.file.unitScaleFactor}).` : analysis.file.unitScaleFactor !== 100 ? ` — đơn vị gốc trong file là ${esc(analysis.file.unit)} (hệ số ${analysis.file.unitScaleFactor}), đã quy đổi sang m.` : ''}.</p>
    <p class="muted">Cảnh báo: ${report.warnings.length} — xem tab "Morph &amp; Cảnh báo".</p>`;
    $('node-tree').innerHTML = `<ul>${renderTree(analysis.tree)}</ul>`;
    $('node-detail').innerHTML = '<p class="muted">Bấm một node trong cây để xem chi tiết.</p>';
    $('bone-table').innerHTML = analysis.bones.length
      ? table(['#', 'Tên xương', 'Cha', 'Độ sâu', 'Vị trí (local)'],
          analysis.bones.map((b, i) => [String(i + 1), esc(b.name), esc(b.parent || '—'), String(b.depth), esc(fmtVec(b.position))]))
      : '<p class="muted">File không có xương (mesh-only).</p>';
    $('clip-table').innerHTML = analysis.clips.length
      ? table(['#', 'Tên clip', 'Số khung*', 'FPS*', 'Thời lượng', 'Track', 'Tổng key'],
          analysis.clips.map((cl, i) => [String(i + 1), esc(cl.name), cl.frames === null ? '—' : String(cl.frames), cl.fpsEstimate === null ? '—' : String(cl.fpsEstimate), `${cl.duration.toFixed(3)} s`, String(cl.tracks), formatNumber(cl.totalKeys)]))
        + '<p class="muted">* Số khung và FPS là ước tính từ khoảng key nhỏ nhất (file FBX không lưu FPS riêng).</p>'
      : '<p class="muted">File không có clip hoạt ảnh.</p>';
    const sel = $('clip-select');
    sel.innerHTML = analysis.clips.map((cl, i) => `<option value="${i}">${esc(cl.name)} (${cl.tracks} track)</option>`).join('');
    sel.disabled = !analysis.clips.length;
    renderTrackTable(0);
    renderMocapMeta(0);
    $('material-table').innerHTML = analysis.materials.length
      ? table(['#', 'Tên', 'Loại', 'Màu', 'Map'],
          analysis.materials.map((m, i) => [String(i + 1), esc(m.name), esc(m.type), m.color ? `<span style="display:inline-block;width:14px;height:14px;background:${esc(m.color)};border:1px solid var(--border);vertical-align:middle"></span> ${esc(m.color)}` : '—', m.maps.length ? esc(m.maps.map((x) => `${x.slot}: ${x.texture}`).join(', ')) : '—']))
      : '<p class="muted">Không có vật liệu.</p>';
    $('texture-table').innerHTML = analysis.textures.length
      ? table(['#', 'Tên', 'Nguồn', 'Kích thước', 'File ngoài'],
          analysis.textures.map((t, i) => [String(i + 1), esc(t.name), esc(t.source === 'nhúng' ? 'Nhúng trong file' : t.source === 'ngoài' ? 'File ngoài' : 'Thiếu file'), t.width && t.height ? `${t.width} × ${t.height}` : '—', esc(t.file || '—')]))
      : '<p class="muted">Không có texture.</p>';
    $('morph-list').innerHTML = analysis.morphs.length
      ? table(['Mesh', 'Morph target'],
          analysis.morphs.map((m) => [esc(m.mesh), esc(m.targets.join(', '))]))
      : '<p class="muted">Không có morph target.</p>';
    $('warn-list').innerHTML = report.warnings.length
      ? report.warnings.map((w) => `<p class="${w.level === 'error' ? 'bad' : 'warn'}" style="font-size:13px;margin:6px 0">[${esc(w.code)}] ${esc(w.message)}</p>`).join('')
      : '<p class="ok" style="font-size:13px">Không có cảnh báo — không trùng tên xương, không clip rỗng, không track thiếu key, không texture thiếu file.</p>';
    $('btn-export-json').disabled = false;
    $('btn-copy-report').disabled = false;
  }

  // Metadata clip mocap (fps, số frame, số khớp, thời lượng, tên clip):
  // hiện cho clip đang chọn trong tab Hoạt ảnh — mọi clip đều hiện, không
  // lọc theo nguồn (clip CMU/pack/upload/video đều có metadata như nhau).
  function renderMocapMeta(clipIdx) {
    const box = $('mocap-meta');
    if (!box) return;
    const clip = analysis?.clips[clipIdx];
    if (!clip || !clip.mocap) { box.innerHTML = '<p class="muted">Chưa có clip nào.</p>'; return; }
    const m = clip.mocap;
    box.innerHTML = table(['Tên clip', 'Thời lượng', 'FPS*', 'Số khung*', 'Số khớp', 'Track', 'Tổng key'],
      [[esc(m.name), `${m.duration.toFixed(3)} s`, m.fpsEstimate === null ? '—' : String(m.fpsEstimate), m.frames === null ? '—' : String(m.frames), String(m.joints), String(m.tracks), formatNumber(m.totalKeys)]])
      + `<p class="muted">${esc(m.likelySource)} ${esc(m.note)}</p>`;
  }

  function renderTrackTable(clipIdx) {
    const clip = analysis?.clips[clipIdx];
    if (!clip) { $('track-table').innerHTML = '<p class="muted">Chưa có clip nào.</p>'; return; }
    $('track-table').innerHTML = clip.trackDetails.length
      ? table(['#', 'Track', 'Xương / node', 'Loại track', 'Số key', 'Key đầu → cuối (s)'],
          clip.trackDetails.map((t, i) => [String(i + 1), esc(t.name), esc(t.node), esc(t.property), formatNumber(t.keys), `${t.firstTime ?? '—'} → ${t.lastTime ?? '—'}`]))
      : '<p class="muted">Clip này không có track.</p>';
  }

  $('clip-select').addEventListener('change', (e) => {
    const idx = parseInt(e.target.value, 10) || 0;
    renderTrackTable(idx);
    renderMocapMeta(idx);
  });
  $('node-tree').addEventListener('click', (e) => {
    const s = e.target.closest('summary');
    if (!s) return;
    $('node-detail').innerHTML = `<table class="kv">
      <tr><td>Tên</td><td>${esc(s.dataset.node)}</td></tr>
      <tr><td>Loại</td><td>${esc(s.dataset.type)}</td></tr>
      <tr><td>Độ sâu</td><td>${esc(s.dataset.depth)}</td></tr>
      <tr><td>Vị trí (local)</td><td>${esc(s.dataset.pos)}</td></tr>
      <tr><td>Số node con</td><td>${esc(s.dataset.kids)}</td></tr></table>`;
  });

  $('btn-export-json').addEventListener('click', () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${analysis.file.name.replace(/\.fbx$/i, '')}-fbx-inspector.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Đã tải báo cáo JSON.');
  });
  $('btn-copy-report').addEventListener('click', async () => {
    if (!report) return;
    try { await navigator.clipboard.writeText(JSON.stringify(report, null, 2)); toast('Đã sao chép báo cáo.'); }
    catch { toast('Không sao chép được — trình duyệt chặn clipboard.'); }
  });
  $('btn-clear').addEventListener('click', () => {
    report = null; analysis = null;
    window.__fbxInspector = null;
    viewer.setObject(new THREE.Group());
    $('results').innerHTML = '<p class="muted">Chiều cao, bounding box và số lượng thành phần sẽ xuất hiện ở đây khi file được tải.</p>';
    for (const id of ['node-tree', 'bone-table', 'clip-table', 'mocap-meta', 'track-table', 'material-table', 'texture-table', 'morph-list', 'warn-list']) $(id).innerHTML = '<p class="muted">Chưa tải file.</p>';
    $('node-detail').innerHTML = '';
    $('clip-select').innerHTML = ''; $('clip-select').disabled = true;
    $('btn-export-json').disabled = true; $('btn-copy-report').disabled = true;
    const st = $('char-status'); st.textContent = 'Chưa tải mô hình'; st.classList.add('bad'); st.classList.remove('ok');
    setStep(0);
  });

  async function loadFile(file) {
    if (!/\.fbx$/i.test(file.name)) { toast('Chỉ nhận file .fbx'); return; }
    const STEPS = ['Đọc file', 'Giải mã FBX', 'Phân tích cấu trúc', 'Vẽ bảng + xem trước'];
    barWrap.style.display = '';
    bar.start(STEPS.length, STEPS[0]);
    const aborted = () => bar.signal && bar.signal.aborted;
    try {
      const buf = await file.arrayBuffer();
      if (aborted()) { bar.cancel(); return; }
      bar.setProgress(1, STEPS.length, STEPS[1]);
      const header = parseFBXHeader(buf);
      // FBXLoader loads external textures ASYNC (TextureLoader.load assigns
      // texture.image only in its onLoad callback), so analysing right
      // after parse() races the image callbacks: the same file reported
      // MISSING_TEXTURE in one run and EXTERNAL_TEXTURE in the next.
      // Wait for the loader's LoadingManager to settle (or 3 s max) so
      // the texture state in the report is deterministic.
      const manager = new THREE.LoadingManager();
      await new Promise((r) => setTimeout(r, 30));
      const loader = new FBXLoader(manager);
      const group = await new Promise((resolve, reject) => {
        try { resolve(loader.parse(buf, '')); } catch (e) { reject(e); }
      });
      const animations = group.animations || [];
      for (let i = 0; i < 60 && manager.isLoading; i++) await new Promise((r) => setTimeout(r, 50));
      if (aborted()) { bar.cancel(); toast('Đã hủy sau bước giải mã — không vẽ bảng.'); return; }
      bar.setProgress(2, STEPS.length, STEPS[2]);
      await new Promise((r) => setTimeout(r, 30));
      group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(group);
      const min = box.min, max = box.max, size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
      const bbox = { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z], size: [size.x, size.y, size.z], center: [center.x, center.y, center.z] };
      analysis = analyzeFBX(group, animations, { name: file.name, size: file.size, format: header.format, version: header.version, versionLabel: header.versionLabel, unitScaleFactor: group.userData.unitScaleFactor }, bbox);
      const warnings = buildWarnings(analysis);
      report = buildReport(analysis, warnings);
      window.__fbxInspector = { report, fileName: file.name };
      if (aborted()) { bar.cancel(); toast('Đã hủy sau bước phân tích — không vẽ bảng.'); return; }
      bar.setProgress(3, STEPS.length, STEPS[3]);
      await new Promise((r) => setTimeout(r, 30));
      renderAll();
      $('empty-state').style.display = 'none';
      viewer.setObject(group);
      bar.complete(`Xong — ${analysis.counts.bones} xương, ${analysis.counts.clips} clip`);
      const st = $('char-status');
      st.textContent = 'Đã tải: ' + file.name;
      st.classList.remove('bad'); st.classList.add('ok');
      setStep(2);
      toast(`Đã soi ${file.name}: ${analysis.counts.bones} xương, ${analysis.counts.clips} clip, ${report.warnings.length} cảnh báo.`);
    } catch (err) {
      console.error(err);
      bar.fail('Lỗi: ' + err.message);
      toast('Không đọc được: ' + err.message);
    }
  }

  $('file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) await loadFile(file);
  });
  const vp = $('viewport');
  vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('drag'); });
  vp.addEventListener('dragleave', () => vp.classList.remove('drag'));
  vp.addEventListener('drop', async (e) => {
    e.preventDefault(); vp.classList.remove('drag');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) await loadFile(file);
  });
}
