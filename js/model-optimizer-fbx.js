// model-optimizer-fbx.js — Phân tích FBX cho tools/model-optimizer.html
// (hạng mục "Mở rộng nâng cấp model-optimizer": FBX + tối ưu GLB rig/animation).
//
// PURE, Node-testable: không import THREE, không chạm DOM. Mọi hàm làm việc
// trên object duck-typed (THREE Object3D thật trong trình duyệt, hoặc object
// giả trong test Node) và trên ArrayBuffer/Uint8Array/Buffer thô.
//
// TÁI DÙNG — ĐÃ INLINE (b4, 2026-12-01; xem khối INLINED PURE FUNCTIONS ở
// cuối file): các hàm thuần dưới đây VỐN import từ 3 module khác, nhưng cả 3
// đều boot app của trang khác ở cấp module khi chạy trong trình duyệt
// (fbx-inspector-app.js:417 initApp, fbx-optimizer-app.js:822,
// fbx-auto-gen-ai-app.js:766+1940 initViewer+bindUI) nên KHÔNG thể import
// vào trang model-optimizer. Logic được copy nguyên văn, file gốc không sửa.
//   - parseFBXHeader/describeClip/describeTexture/analyzeFBXInspector/
//     buildWarnings — gốc js/fbx-inspector-app.js.
//   - planScaleFix — gốc js/fbx-auto-gen-ai-app.js (cm→m: [50,300] -> ×0.01).
//   - estimateImageBytes/computeBoneUsage/findUnusedBones/remapSkinIndices
//     — gốc js/fbx-optimizer-app.js.
//   - js/lod.js: estimateGLBSize (ước tính bytes hình học GLB) — import duy
//     nhất còn lại, đã kiểm là thuần.
//   - js/import.js (module nhập dùng chung) là nơi GỌI analyzeFBX này sau khi
//     FBXLoader.parse xong — module này KHÔNG tự load file, KHÔNG chứa loader.
//
// ĐÍNH CHÍNH TIỀN ĐỀ: js/fbx-optimizer-app.js KHÔNG có phát hiện đơn vị
// (grep toàn file: không có UnitScaleFactor/cm/m nào) — phát hiện đơn vị
// thực tế nằm ở js/fbx-inspector-app.js (UnitScaleFactor từ FBXLoader +
// đoán theo độ lớn bbox khi file không khai báo) và planScaleFix ở
// js/fbx-auto-gen-ai-app.js. Module này theo đúng 2 nguồn đó.
//
// ĐƠN VỊ FBX: GlobalSettings.UnitScaleFactor = số cm trên 1 đơn vị file
// (1 = cm, 100 = m) nên mét = đơn vị thô × factor / 100. FBXLoader r160
// ĐỌC factor vào group.userData.unitScaleFactor nhưng KHÔNG áp dụng.
// Một số file KHÔNG khai báo node này (vd thieulam-Rigged-FixedAxes-
// LowPoly-Grounded.fbx, FBX 7300) — khi đó đoán theo độ lớn bbox
// (chiều dài lớn nhất > 10 -> cm, còn lại m) và ghi rõ unitGuessed: true.
//
// TRÌNH DUYỆT KHÔNG XUẤT FBX TRỰC TIẾP: trang model-optimizer xuất GLB;
// muốn FBX thì dùng script Blender 5.1 — xem BLENDER_EXPORT_INTERFACE
// (định nghĩa interface cho builder 3, scripts/model_optimizer_blender51.py).
import { estimateGLBSize } from './lod.js'; // import thuần duy nhất còn lại (xem khối INLINED ở dưới)

// (parseFBXHeader/describeClip/describeTexture/planScaleFix được export
// trực tiếp ở chỗ định nghĩa inline bên dưới — không export lại ở đây.)

// ===========================================================================
// INLINED PURE FUNCTIONS (b4 integration, 2026-12-01) — KHÔNG import nữa.
// Lý do: 3 module gốc đều CHẠY APP CỦA TRANG KHÁC ở cấp module khi
// `document` tồn tại (trình duyệt), nên import chúng vào trang
// model-optimizer sẽ boot nhầm app khác trên cùng trang:
//   - js/fbx-inspector-app.js:417  `if (typeof document !== 'undefined') { initApp()... }`
//     -> new Viewer(#viewport) + gắn handler vào #btn-import/#file-input của trang này.
//   - js/fbx-optimizer-app.js:822 `if (typeof document !== 'undefined') { ... }`
//     -> boot app FBX Optimizer trên trang này.
//   - js/fbx-auto-gen-ai-app.js:766+1940 `if (typeof document !== 'undefined') { ... initViewer().then(bindUI) }`
//     -> tạo WebGLRenderer/canvas + gắn UI trang FBX Auto Gen AI.
//   Dưới Node cả 3 đều an toàn (document undefined) nên test cũ 57/0 vẫn
//   pass — lỗi chỉ lộ ở trình duyệt thật. Các hàm dưới đây được COPY NGUYÊN
//   VĂN logic thuần từ 3 file gốc (chỉ đổi tên để tránh đụng tên nội bộ:
//   toU8 -> toU8Strict, analyzeFBX -> analyzeFBXInspector); file gốc KHÔNG
//   bị sửa (thuộc coordinator FBX đang chạy song song). Nếu file gốc sửa
//   logic thuần, đồng bộ lại khối này và ghi rõ.
//   Nguồn từng hàm:
//     parseFBXHeader/fbxVersionLabel/parseTrackName/describeClip/
//     describeMocapClip/describeClipLite/describeMaterial/describeTexture/
//     analyzeFBXInspector/buildWarnings — js/fbx-inspector-app.js
//     planScaleFix — js/fbx-auto-gen-ai-app.js:281 (cm->m: [50,300]->x0.01)
//     estimateImageBytes/computeBoneUsage/findUnusedBones/remapSkinIndices
//       — js/fbx-optimizer-app.js
//   Import duy nhất còn lại: js/lod.js (estimateGLBSize) — đã kiểm: thuần,
//   không chạm DOM/window, không chạy code cấp module.
// ===========================================================================
function toU8Strict(buf) {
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
  const u8 = toU8Strict(buf);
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

export function analyzeFBXInspector(root, animations = [], fileMeta = {}, bbox = null) {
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

export function planScaleFix(heightRaw) {
  if (!Number.isFinite(heightRaw) || heightRaw <= 0) {
    return { action: 'unknown', factor: 1, detail: 'Không đo được chiều cao — không tự co tỉ lệ.' };
  }
  if (heightRaw >= 50 && heightRaw <= 300) {
    return {
      action: 'scale', factor: 0.01,
      detail: `Chiều cao ${heightRaw.toFixed(1)} đơn vị — trong khoảng cm (50–300) nên co ×0.01 về ${(heightRaw / 100).toFixed(2)} m.`,
    };
  }
  if (heightRaw >= 0.5 && heightRaw <= 3) {
    return { action: 'none', factor: 1, detail: `Chiều cao ${heightRaw.toFixed(2)} m — đã đúng đơn vị m, không co.` };
  }
  return { action: 'unknown', factor: 1, detail: `Chiều cao ${heightRaw.toFixed(2)} đơn vị ngoài khoảng đo được — không tự co, giữ nguyên.` };
}

export function estimateImageBytes({ src = '', width = 0, height = 0 } = {}) {
  if (typeof src === 'string' && src.startsWith('data:')) {
    const comma = src.indexOf(',');
    const b64len = comma >= 0 ? src.length - comma - 1 : 0;
    return Math.floor(b64len * 0.75);
  }
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return Math.floor(width) * Math.floor(height) / 2;
  }
  return 0;
}

// ---------- cảnh báo file rig ----------
// Wording riêng của trang này (không phải quote site): file rig được
// CHẤP NHẬN kèm cảnh báo, không chặn (quyết định user 2026-11-29 cho
// LOD/Texture/Retopology; xem js/skinned.js). Mặc định giữ toàn bộ
// xương; chỉ khi user bật "Bỏ xương không dùng" mới bỏ xương có tổng
// trọng số = 0 — và khi đó skin/binding có thể mất nếu bỏ nhầm.

export function computeBoneUsage(skinIndexArrays, skinWeightArrays, boneCount) {
  const totalWeight = new Array(Math.max(0, boneCount || 0)).fill(0);
  const used = new Array(Math.max(0, boneCount || 0)).fill(false);
  (skinIndexArrays || []).forEach((idxArr, mi) => {
    const wArr = (skinWeightArrays || [])[mi];
    if (!idxArr || !wArr) return;
    const n = Math.min(idxArr.length, wArr.length);
    for (let i = 0; i < n; i++) {
      const b = idxArr[i];
      const w = wArr[i];
      if (b >= 0 && b < totalWeight.length && Number.isFinite(w) && w > 0) {
        totalWeight[b] += w;
        used[b] = true;
      }
    }
  });
  return { totalWeight, used };
}
// Xương bỏ được = không used VÀ không phải tổ tiên của xương used
// (bỏ tổ tiên sẽ gãy chuỗi xương con). ancestorsOf: (boneIndex) => [tổ tiên].

export function findUnusedBones(boneNames, used, ancestorsOf) {
  const unused = [];
  const usedSet = new Set();
  (used || []).forEach((u, i) => { if (u) usedSet.add(i); });
  const ancestorOfUsed = new Set();
  usedSet.forEach((i) => {
    for (const a of (ancestorsOf ? ancestorsOf(i) : [])) ancestorOfUsed.add(a);
  });
  (boneNames || []).forEach((name, i) => {
    if (!used[i] && !ancestorOfUsed.has(i)) unused.push({ index: i, name: name || `(xương ${i})` });
  });
  return unused;
}
// Viết lại skinIndex theo map cũ→mới (mới = -1 nghĩa là xương đã bỏ;
// đỉnh nào trỏ tới xương đã bỏ thì giữ nguyên index nhưng trọng số của
// nó phải = 0 — hàm này chỉ remap, việc kiểm tra trọng số = 0 thuộc về
// computeBoneUsage/findUnusedBones trước khi gọi).

export function remapSkinIndices(skinIndexArray, oldToNew) {
  if (!skinIndexArray) return null;
  const Ctor = skinIndexArray.constructor;
  const out = new Ctor(skinIndexArray.length);
  for (let i = 0; i < skinIndexArray.length; i++) {
    const v = skinIndexArray[i];
    out[i] = (v >= 0 && v < oldToNew.length && oldToNew[v] >= 0) ? oldToNew[v] : v;
  }
  return out;
}

// ---------- clip hoạt ảnh: chọn giữ ----------
// keepNames = null/undefined: giữ tất cả. Ngược lại chỉ giữ clip có tên
// trong danh sách (tên trùng nhau thì giữ tất cả bản trùng tên đó).

// ---------- helpers thuần ----------
function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function toU8(buf) {
  if (!buf) return null;
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buf)) {
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return null;
}

function walkObject(root, fn) {
  if (!root) return;
  if (typeof root.traverse === 'function') { root.traverse(fn); return; }
  const rec = (o) => { fn(o); for (const c of (o.children || [])) rec(c); };
  rec(root);
}

// Đọc 1 attribute dạng BufferAttribute thật ({array, count, itemSize,
// getX/getY...}) hoặc object giả ({array} / mảng thường / {count, getX}).
function attrArray(attr) {
  if (!attr) return null;
  if (attr.array) return attr.array;
  if (Array.isArray(attr)) return attr;
  return null;
}
function attrCount(attr) {
  if (!attr) return 0;
  if (typeof attr.count === 'number') return attr.count;
  const a = attrArray(attr);
  if (a) return Math.floor(a.length / Math.max(1, attr.itemSize || 3));
  return 0;
}
function attrComponent(attr, i, comp) {
  const getter = ['getX', 'getY', 'getZ', 'getW'][comp];
  if (attr && typeof attr[getter] === 'function') return attr[getter](i);
  const a = attrArray(attr);
  const itemSize = (attr && attr.itemSize) || 3;
  if (a && i * itemSize + comp < a.length) return a[i * itemSize + comp];
  return 0;
}

// ---------- 1) UnitScaleFactor từ bytes thô của file FBX ----------
// Binary: trong node GlobalSettings, property P lưu dạng
//   S "UnitScaleFactor", S "double", S "Number", S "", D <giá trị>
// (mỗi property: 1 byte kiểu + giá trị; string = uint32 độ dài + bytes).
// ASCII: dòng P: "UnitScaleFactor", "double", "Number", "",<giá trị>.
// Trả về số cm/đơn vị (1 = cm, 100 = m) hoặc null nếu không tìm thấy.
// Đã kiểm trên file thật: X-Bot (ASCII) -> 1; thandieu-Mixamo -> 100;
// nv2/nv3_Rigged_Anims, soidown Anims, boss1 -> 1; lenhhosung Fixed -> 100.
export function parseUnitScaleFactor(buf) {
  const u8 = toU8(buf);
  if (!u8 || u8.length < 27) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = String.fromCharCode(...u8.subarray(0, 7));
  const isBinary = magic === 'Kaydara';
  if (!isBinary) {
    // ASCII FBX: chỉ quét ~200 KB đầu (header + GlobalSettings nằm đầu file).
    const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 200000)));
    const m = head.match(/"UnitScaleFactor"\s*,\s*"[^"]*"\s*,\s*"[^"]*"\s*,\s*"[^"]*"\s*,\s*(-?[0-9.eE+]+)/);
    if (!m) return null;
    const v = parseFloat(m[1]);
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  // Binary: tìm chuỗi tên rồi đi tiếp qua các property string tới giá trị D/F.
  const needle = [85, 110, 105, 116, 83, 99, 97, 108, 101, 70, 97, 99, 116, 111, 114]; // 'UnitScaleFactor'
  let idx = -1;
  outer: for (let i = 0; i + needle.length <= u8.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (u8[i + j] !== needle[j]) continue outer;
    }
    idx = i;
    break;
  }
  if (idx < 0) return null;
  let pos = idx + needle.length;
  for (let step = 0; step < 6 && pos < u8.length; step++) {
    const t = String.fromCharCode(u8[pos]);
    if (t === 'D') {
      if (pos + 9 > u8.length) return null;
      const v = dv.getFloat64(pos + 1, true);
      return Number.isFinite(v) && v > 0 ? v : null;
    }
    if (t === 'F') {
      if (pos + 5 > u8.length) return null;
      const v = dv.getFloat32(pos + 1, true);
      return Number.isFinite(v) && v > 0 ? v : null;
    }
    if (t === 'S') {
      if (pos + 5 > u8.length) return null;
      const len = dv.getUint32(pos + 1, true);
      pos += 1 + 4 + len;
      continue;
    }
    if (t === 'I') { pos += 5; continue; }
    if (t === 'L') { pos += 9; continue; }
    return null; // kiểu property lạ — không đoán mò giá trị
  }
  return null;
}

// ---------- 2) Phát hiện đơn vị + scaleFix ----------
// unitScaleFactor: số cm trên 1 đơn vị file (1 = cm, 100 = m), null nếu
// file không khai báo. heightRaw: chiều cao bbox theo đơn vị thô của file.
// Quy tắc đoán (giống js/fbx-inspector-app.js): chiều dài lớn nhất > 10
// -> cm, còn lại m — và LUÔN ghi rõ unitGuessed khi phải đoán.
// scaleFix lấy đúng planScaleFix của js/fbx-auto-gen-ai-app.js trên chiều
// cao thô; chỉ áp khi factor là 1/100 hoặc đã đoán (factor lạ như inch
// 2.54 thì không tự co).
export function detectUnits({ unitScaleFactor = null, heightRaw = null } = {}) {
  const h = (typeof heightRaw === 'number' && Number.isFinite(heightRaw)) ? heightRaw : null;
  let factor = (typeof unitScaleFactor === 'number' && Number.isFinite(unitScaleFactor) && unitScaleFactor > 0)
    ? unitScaleFactor : null;
  let unitGuessed = false;
  if (factor === null) {
    factor = (h !== null && h > 10) ? 1 : 100;
    unitGuessed = true;
  }
  const units = factor === 100 ? 'm' : factor === 1 ? 'cm' : 'unknown';
  const unitLabel = units === 'm' ? 'm' : units === 'cm' ? 'cm' : `${factor} cm/đơn vị`;
  let scaleFix;
  if (units === 'unknown' || h === null) {
    scaleFix = {
      action: 'unknown', factor: 1,
      detail: units === 'unknown'
        ? `Hệ số đơn vị ${factor} cm/đơn vị không phải m hay cm — không tự co, giữ nguyên.`
        : 'Không đo được chiều cao — không tự co tỉ lệ.',
    };
  } else {
    scaleFix = planScaleFix(h);
  }
  return { units, unitScaleFactor: factor, unitGuessed, unitLabel, scaleFix };
}

// ---------- 3) BBox thuần (không cần THREE.Box3) ----------
// Áp matrixWorld.elements (column-major, THREE.Matrix4) nếu có, còn không
// coi như identity. Trả { min, max, size, center } (mảng [x,y,z], làm tròn
// 4 chữ số) hoặc null khi không có đỉnh nào.
export function computeBBox(object) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let found = false;
  walkObject(object, (o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const pos = o.geometry && o.geometry.attributes && o.geometry.attributes.position;
    const arr = attrArray(pos);
    if (!arr || arr.length < 3) return;
    const itemSize = (pos && pos.itemSize) || 3;
    const el = o.matrixWorld && o.matrixWorld.elements;
    const hasMat = Array.isArray(el) && el.length === 16;
    for (let i = 0; i + 2 < arr.length; i += itemSize) {
      let x = arr[i], y = arr[i + 1], z = arr[i + 2];
      if (hasMat) {
        const nx = el[0] * x + el[4] * y + el[8] * z + el[12];
        const ny = el[1] * x + el[5] * y + el[9] * z + el[13];
        const nz = el[2] * x + el[6] * y + el[10] * z + el[14];
        x = nx; y = ny; z = nz;
      }
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      found = true;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  });
  if (!found) return null;
  const r4 = (v) => Math.round(v * 10000) / 10000;
  const min = [r4(minX), r4(minY), r4(minZ)];
  const max = [r4(maxX), r4(maxY), r4(maxZ)];
  return {
    min, max,
    size: [r4(maxX - minX), r4(maxY - minY), r4(maxZ - minZ)],
    center: [r4((minX + maxX) / 2), r4((minY + maxY) / 2), r4((minZ + maxZ) / 2)],
  };
}

// ---------- 4) Mức dùng skin + xương không dùng (đo được) ----------
// Xương KHÔNG DÙNG = tổng trọng số skin = 0 (theo computeBoneUsage của
// js/fbx-optimizer-app.js) VÀ không phải tổ tiên của xương đang dùng
// (findUnusedBones) VÀ không có track clip nào trỏ tới nó. Trả về cả
// danh sách skinned mesh để trang hiển thị.
export function collectSkinUsage(object, boneNames = []) {
  const names = boneNames || [];
  const nameToIndex = new Map();
  names.forEach((n, i) => { if (!nameToIndex.has(n)) nameToIndex.set(n, i); });
  const used = new Array(names.length).fill(false);
  const totalWeight = new Array(names.length).fill(0);
  const skinnedMeshes = [];
  // Cây cha của xương (theo parent thật) để tìm tổ tiên của xương đang dùng.
  const parentOf = new Map(); // tên xương -> tên xương cha (hoặc null)
  walkObject(object, (o) => {
    if (o.isBone) {
      let p = o.parent || null;
      while (p && !p.isBone) p = p.parent || null;
      parentOf.set(o.name || '', p ? (p.name || '') : null);
    }
  });
  const ancestorsOf = (i) => {
    const out = [];
    let cur = parentOf.get(names[i]);
    const guard = new Set([names[i]]);
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      if (nameToIndex.has(cur)) out.push(nameToIndex.get(cur));
      cur = parentOf.get(cur);
    }
    return out;
  };
  walkObject(object, (o) => {
    if (!o.isSkinnedMesh) return;
    const geo = o.geometry || {};
    const attrs = geo.attributes || {};
    const posAttr = attrs.position;
    const index = geo.index;
    const vertices = attrCount(posAttr);
    const triangles = index ? Math.round(attrCount(index) / 3) : Math.round(vertices / 3);
    const skeleton = o.skeleton || null;
    const skelBones = (skeleton && skeleton.bones) || [];
    const joints = skelBones.map((b) => b.name || '(không tên)');
    const skinIndex = attrs.skinIndex;
    const skinWeight = attrs.skinWeight;
    if (skinIndex && skinWeight && skelBones.length) {
      const idxArr = attrArray(skinIndex);
      const wArr = attrArray(skinWeight);
      if (idxArr && wArr) {
        const { used: usedJ, totalWeight: twJ } = computeBoneUsage(
          [idxArr], [wArr], skelBones.length);
        usedJ.forEach((u, j) => {
          if (!u) return;
          const gi = nameToIndex.get(skelBones[j] && skelBones[j].name);
          if (gi !== undefined) {
            used[gi] = true;
            totalWeight[gi] += twJ[j] || 0;
          }
        });
      }
    }
    skinnedMeshes.push({ name: o.name || '(không tên)', vertices, triangles, joints });
  });
  const unused = findUnusedBones(names, used, ancestorsOf);
  return { used, totalWeight, unused, skinnedMeshes };
}

// Tên node trong track clip FBXLoader thường giữ nguyên tên xương
// ('mixamorig:LeftArm'), nhưng có file rút gọn tiền tố — so cả tên đầy đủ
// lẫn phần sau dấu ':' cuối cùng.
function trackNodeMatchesBone(trackNode, boneName) {
  if (!trackNode || !boneName) return false;
  if (trackNode === boneName) return true;
  const short = (s) => { const i = s.lastIndexOf(':'); return i >= 0 ? s.slice(i + 1) : s; };
  return short(trackNode) === short(boneName);
}

// ---------- 5) Phân tích FBX đầy đủ ----------
// analyzeFBX(object, fileName, fileBytes) — object là kết quả FBXLoader.parse
// (đã updateMatrixWorld), fileBytes là bytes gốc của file .fbx (để đọc
// header + UnitScaleFactor; có thể null khi chỉ có object).
// Trả về báo cáo JSON thuần (không chứa THREE object), gồm:
//   file {name, size, format, version, versionLabel, unitScaleFactor,
//         unitGuessed, units, unitLabel, unitFactorSource}
//   height (m), heightRaw (đơn vị file), units, scaleFix
//   joints, boneNames, unusedBones [{index, name}], unusedBoneCount
//   skinnedMeshes [{name, vertices, triangles, joints}]
//   meshes, triangles, vertices (tổng)
//   clips [{name, duration, tracks, channels, keys, fpsEstimate, frames}]
//   textures [{name, w, h, bytes, source}]
//   parts {mesh, animation, texture, json, total} (xem estimateFBXPartSizes)
//   warnings [{level, code, message}]
export function analyzeFBX(object, fileName, fileBytes) {
  const bytes = toU8(fileBytes);
  let header = { format: null, version: null, versionLabel: null };
  let headerError = null;
  if (bytes) {
    try { header = parseFBXHeader(bytes); }
    catch (e) { headerError = e && e.message ? e.message : String(e); }
  }
  const factorFromBytes = bytes ? parseUnitScaleFactor(bytes) : null;
  const factorFromLoader = object && object.userData
    && typeof object.userData.unitScaleFactor === 'number'
    && Number.isFinite(object.userData.unitScaleFactor)
    && object.userData.unitScaleFactor > 0
    ? object.userData.unitScaleFactor : null;
  const factor = factorFromLoader !== null ? factorFromLoader : factorFromBytes;
  const unitFactorSource = factorFromLoader !== null ? 'loader'
    : factorFromBytes !== null ? 'bytes' : 'guessed';
  const bbox = computeBBox(object);
  const heightRaw = bbox ? bbox.size[1] : null;
  const detected = detectUnits({ unitScaleFactor: factor, heightRaw });
  const height = (heightRaw !== null && detected.unitScaleFactor)
    ? round3(heightRaw * detected.unitScaleFactor / 100) : null;

  const inspector = analyzeFBXInspector(object, (object && object.animations) || [], {
    name: fileName || '(không rõ)',
    size: bytes ? bytes.byteLength : null,
    format: header.format, version: header.version, versionLabel: header.versionLabel,
    unitScaleFactor: factor,
  }, bbox);
  const boneNames = inspector.bones.map((b) => b.name);
  const clips = inspector.clips.map((c) => ({
    name: c.name,
    duration: c.duration,
    tracks: c.tracks,
    channels: c.joints, // số khớp (node) riêng biệt có track
    keys: c.totalKeys,
    fpsEstimate: c.fpsEstimate,
    frames: c.frames,
  }));
  const trackNodes = new Set();
  for (const c of inspector.clips) {
    for (const t of (c.trackDetails || [])) trackNodes.add(t.node);
  }
  const skin = collectSkinUsage(object, boneNames);
  const unusedBones = skin.unused.filter((u) => {
    for (const tn of trackNodes) if (trackNodeMatchesBone(tn, u.name)) return false;
    return true;
  });
  // Texture: lấy từ object trực tiếp (không qua inspector.textures) để
  // bytes đo đúng src thật của ảnh: data-URL -> đo thật từ độ dài base64,
  // còn lại -> fallback w*h/2 — KHỚP với estimateFBXPartSizes (parts.texture).
  // describeTexture cho name/source/w/h; src thật lấy từ tex.image.src.
  const textures = [];
  {
    const seenTex = new Set();
    walkObject(object, (o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        for (const slot of TEXTURE_SLOTS) {
          const tex = m[slot];
          if (tex && !seenTex.has(tex)) {
            seenTex.add(tex);
            const d = describeTexture(tex);
            const img = tex.image || null;
            const src = (img && typeof img.src === 'string') ? img.src : '';
            textures.push({
              name: d.name, w: d.width, h: d.height,
              bytes: (d.width && d.height)
                ? estimateImageBytes({ src, width: d.width, height: d.height }) : null,
              source: d.source,
            });
          }
        }
      }
    });
  }
  const parts = estimateFBXPartSizes(object);

  const warnings = buildWarnings(inspector);
  if (headerError) {
    warnings.push({ level: 'error', code: 'BAD_HEADER', message: `Không đọc được header FBX: ${headerError}` });
  }
  if (factorFromLoader !== null && factorFromBytes !== null && factorFromLoader !== factorFromBytes) {
    warnings.push({ level: 'warn', code: 'UNIT_FACTOR_MISMATCH', message: `UnitScaleFactor trong file (${factorFromBytes}) khác với FBXLoader đọc được (${factorFromLoader}) — dùng số của loader, kiểm lại file gốc.` });
  }
  if (detected.unitGuessed) {
    warnings.push({ level: 'warn', code: 'UNIT_GUESSED', message: `File không khai báo UnitScaleFactor — đoán là ${detected.unitLabel} theo độ lớn bbox (chiều cao thô ${heightRaw}). Kiểm lại chiều cao ${height} m trước khi xuất.` });
  }
  if (detected.scaleFix && detected.scaleFix.action === 'scale') {
    warnings.push({ level: 'warn', code: 'CM_SCALE', message: `File lưu theo cm — ${detected.scaleFix.detail}` });
  }
  if (unusedBones.length > 0) {
    const shown = unusedBones.slice(0, 5).map((u) => u.name).join(', ');
    warnings.push({ level: 'info', code: 'UNUSED_BONE', message: `${unusedBones.length} xương không dùng (không skin weight, không track, không phải tổ tiên xương đang dùng): ${shown}${unusedBones.length > 5 ? ', …' : ''} — bỏ được khi tối ưu.` });
  }
  if (inspector.counts.bones > 0 && clips.length === 0) {
    warnings.push({ level: 'info', code: 'NO_CLIPS', message: 'File đã rig nhưng không có clip hoạt ảnh nào — chỉ tối ưu được mesh/rig, không có animation để tối ưu.' });
  }
  for (const t of textures) {
    if ((t.w && t.w > 2048) || (t.h && t.h > 2048)) {
      warnings.push({ level: 'info', code: 'BIG_TEXTURE', message: `Texture lớn: "${t.name}" ${t.w}×${t.h} — cân nhắc resize xuống ≤2048 khi tối ưu.` });
    }
  }
  return {
    file: {
      name: fileName || '(không rõ)',
      size: bytes ? bytes.byteLength : null,
      format: header.format, version: header.version, versionLabel: header.versionLabel,
      unitScaleFactor: detected.unitScaleFactor,
      unitGuessed: detected.unitGuessed,
      units: detected.units,
      unitLabel: detected.unitLabel,
      unitFactorSource,
    },
    height, heightRaw,
    units: detected.units,
    scaleFix: detected.scaleFix,
    joints: boneNames.length,
    boneNames,
    unusedBones,
    unusedBoneCount: unusedBones.length,
    skinnedMeshes: skin.skinnedMeshes,
    meshes: inspector.counts.meshes,
    triangles: inspector.counts.totalTriangles,
    vertices: inspector.counts.totalVertices,
    clips,
    textures,
    parts,
    warnings,
  };
}

// ---------- 6) Ước tính dung lượng từng phần ----------
// Logic hình học dùng đúng estimateGLBSize của js/lod.js (POSITION f32x3,
// NORMAL f32x3, UV f32x2, skin JOINTS u16x4 + WEIGHTS f32x4, index u16/u32
// theo số đỉnh) — jsonBytes = 0 cho từng mesh, JSON tính riêng ở dưới.
// Animation: mỗi key = 4 byte thời gian + giá trị (quaternion 16 B,
// position/scale 12 B, morph/scalar 4 B). Texture: estimateImageBytes của
// js/fbx-optimizer-app.js (data-URL đo thật từ base64, còn lại w*h/2).
// JSON: ước tính 4 KB gốc + 256 B/node + 64 B/xương + 512 B/clip +
// 128 B/track. Tất cả đều là ƯỚC TÍNH (ghi rõ ở UI), số thật đo sau khi xuất.
const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap', 'displacementMap', 'envMap'];
const ANIM_VALUE_BYTES = { quaternion: 16, position: 12, scale: 12, morph: 4 };

export function estimateFBXPartSizes(object) {
  let mesh = 0, animation = 0, texture = 0;
  let nodes = 0, bones = 0, clips = 0, tracks = 0;
  const seenTextures = new Set();
  walkObject(object, (o) => {
    nodes++;
    if (o.isBone) bones++;
    if (o.isMesh || o.isSkinnedMesh) {
      const geo = o.geometry || {};
      const attrs = geo.attributes || {};
      const posAttr = attrs.position;
      const index = geo.index;
      const vertices = attrCount(posAttr);
      const triangles = index ? Math.round(attrCount(index) / 3) : Math.round(vertices / 3);
      mesh += estimateGLBSize({
        triangles, vertices,
        hasNormals: !!attrs.normal, hasUVs: !!attrs.uv,
        hasSkin: !!o.isSkinnedMesh, jsonBytes: 0,
      });
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        for (const slot of TEXTURE_SLOTS) {
          const tex = m[slot];
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            const img = tex.image || null;
            const src = (img && typeof img.src === 'string') ? img.src : '';
            const w = (img && typeof img.width === 'number') ? img.width : 0;
            const h = (img && typeof img.height === 'number') ? img.height : 0;
            texture += estimateImageBytes({ src, width: w, height: h });
          }
        }
      }
    }
  });
  for (const clip of ((object && object.animations) || [])) {
    clips++;
    for (const t of (clip.tracks || [])) {
      tracks++;
      const keys = (t.times && t.times.length) || 0;
      const prop = (t.name || '').split('.').pop();
      const valueBytes = ANIM_VALUE_BYTES[prop] !== undefined ? ANIM_VALUE_BYTES[prop] : 12;
      animation += keys * (4 + valueBytes);
    }
  }
  const json = 4096 + nodes * 256 + bones * 64 + clips * 512 + tracks * 128;
  const total = mesh + animation + texture + json;
  return { mesh, animation, texture, json, total };
}

// ---------- 7) Interface script Blender 5.1 ----------
// Trang model-optimizer KHÔNG xuất FBX trực tiếp trong trình duyệt.
// Nút "Tải script Blender 5.1" tải file scripts/model_optimizer_blender51.py
// (builder 3 viết, đã chạy thật trên Blender 5.1.2); user chạy nó trong
// Blender 5.1 trên máy của mình để xuất FBX từ file GLB mà trang đã xuất.
// Định nghĩa dưới đây là HỢP ĐỒNG giữa trang và script — nhưng script là
// chuẩn (đã chạy thật), interface sửa theo script (xem correction trong
// BLENDER_EXPORT_INTERFACE), không sửa script theo interface cũ.
export const BLENDER_EXPORT_INTERFACE = {
  scriptPath: 'scripts/model_optimizer_blender51.py',
  blenderVersion: '5.1',
  cli: 'blender --background --python scripts/model_optimizer_blender51.py -- --input <in.glb|in.fbx> --output <out.fbx> [--keep 0.5] [--no-decimate] [--no-cleanup-bones] [--no-cleanup-weights] [--no-verify] [--report <report.json>]',
  args: {
    '--input': 'File đầu vào .glb hoặc .fbx (bắt buộc, phải tồn tại).',
    '--output': 'File .fbx ghi ra (mặc định <input>-optimized-blender51.fbx, cạnh file vào). KHÔNG được trùng đường dẫn file vào — script từ chối ghi đè file gốc.',
    '--keep': 'Tỉ lệ tam giác giữ lại, 0.05..1.0, mặc định 0.5. Áp DECIMATE (collapse) cho từng mesh; mesh có shape key bị bỏ qua (ghi vào skipped, không làm hỏng).',
    '--no-decimate': 'Bỏ bước decimate (chỉ dọn xương/trọng số).',
    '--no-cleanup-bones': 'Bỏ bước dọn xương không dùng (quy tắc 2 điều kiện, giống findUnusedBones: không track ở action/NLA nào VÀ tổng skin weight ~0; con được reparent về cha trước khi xóa).',
    '--no-cleanup-weights': 'Bỏ bước dọn entry weight = 0 trong vertex group (group rỗng sau đó bị xóa).',
    '--no-verify': 'Bỏ bước kiểm lại bằng re-import (report verified:false, verify:{skipped:true}); vẫn trả exit 0.',
    '--report': 'Ghi thêm report JSON ra FILE (ngoài stdout).',
  },
  exportSettings: {
    axis_forward: '-Z', axis_up: 'Y', apply_unit_scale: true,
    bake_space_transform: true, add_leaf_bones: false,
    object_types: ['ARMATURE', 'MESH'],
  },
  report: 'Script in report JSON ra stdout giữa 2 dòng MODEL_OPTIMIZER_JSON_BEGIN / MODEL_OPTIMIZER_JSON_END (không phải 1 dòng JSON duy nhất), gồm input_bytes/output_bytes (+md5), before_scene/after_scene/reimport_scene (bones/clips/verts/tris), decimate/weight_cleanup/bone_cleanup, verify {bones_before, bones_after_optimize, bones_reimport, clips_before, clips_after, missing_clips, frame_mismatch} và verified (true/false). Exit 0 khi verified=true hoặc verify bị skip; exit 1 khi verification mismatch; exit 2 khi lỗi đối số/file/Blender sai phiên bản.',
  inputContract: 'GLB đầu vào do trang xuất (GLTFExporter): mesh + skeleton + skin + clip (nếu file gốc rig). Script KHÔNG tự rig lại mesh-only. Chấp nhận cả FBX gốc làm đầu vào.',
  outputContract: 'FBX 7.4 binary, Y-up, đơn vị mét (UnitScaleFactor=100), giữ skeleton + clip có trong GLB (tên take sau re-import có dạng <Armature>|<Armature>|<Take>), áp hệ số scale đã truyền.',
  pageSide: 'Nút "Tải script Blender 5.1" chỉ tải file .py về máy user (fetch scripts/model_optimizer_blender51.py). Trang không chạy Blender; user tự chạy lệnh cli trên máy mình.',
  scaleNote: 'Script KHÔNG có cờ --scale/--up-axis/--forward-axis/--keep-clips/--no-embed-textures: tỉ lệ cm→m (scaleFix.factor từ analyzeFBX) được trang áp TRƯỚC khi xuất GLB (scale node gốc lúc xuất, mặc định bật khi scaleFix.action === "scale"), nên GLB đưa vào Blender đã đúng mét; Blender xuất FBX với apply_unit_scale=true.',
  correction: 'ĐÍNH CHÍNH 2026-12-01 (b4): định nghĩa interface cũ (builder 1) ghi CLI có --scale/--up-axis/--forward-axis/--keep-clips/--no-embed-textures và hàm export_fbx_from_glb() — các cờ/hàm đó KHÔNG TỒN TẠI trong script thật (đã chạy trên Blender 5.1.2). Ưu tiên giữ nguyên script đã chạy thật; interface + docs sửa theo CLI thật ở trên.',
  userNote: 'User không dùng Blender trên PC (2026-12-01): không trình bày script này như bước bắt buộc chạy Blender trên máy user; luồng chính là xuất GLB trong trình duyệt.',
};

export function blenderExportInterface() {
  return JSON.parse(JSON.stringify(BLENDER_EXPORT_INTERFACE));
}
