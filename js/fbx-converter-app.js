// fbx-converter-app.js — FBX Converter chuyên sâu cho FBX (chỉ nhận .fbx).
//
// KHÁC tools/converter.html (3D Converter đa định dạng) ở những điểm sau —
// KHÔNG clone lại nó:
//  - Chỉ nhận .fbx (kéo-thả + chọn file, nhiều file 1 lần — batch convert).
//  - Đích xuất: GLB / OBJ / STL ASCII / STL nhị phân / JSON (dump scene).
//    FBX -> FBX KHÔNG hỗ trợ trong trình duyệt (three.js không có FBX
//    writer) — hiển thị rõ, không giả vờ làm được.
//  - Chọn clip animation để xuất (GLB chỉ chứa clip đã chọn, hoặc tất cả);
//    chọn giữ/bỏ animation, giữ/bỏ skin.
//  - Xuất texture nhúng trong FBX ra file ảnh riêng (nút riêng).
//  - Log từng bước + kích thước trước/sau từng file + thời gian; file đã
//    rig thì cảnh báo RÕ skin/binding có thể mất khi sang OBJ/STL (quy tắc
//    đã quyết: xử lý kèm cảnh báo, không chặn).
//  - Nút chạy lâu có thanh loading % + tên bước + Hủy thật (tái dùng
//    js/progress-bar.js qua import động).
//  - Sau khi xuất GLB, parse lại file GLB vừa xuất để kiểm (đúng số mesh /
//    xương) rồi mới báo xong — converter.html không có bước này.
//
// Cấu trúc file theo mẫu js/converter-app.js: pure logic ở đầu (không
// import three) nên chạy được dưới Node để test — harness
// test/test-fbx-converter.js import trực tiếp file này. Phần chạy trình
// duyệt ở cuối file, chỉ chạy khi có `document`, và nạp three.js /
// FBXLoader / GLTFExporter bằng dynamic import qua importmap.
// Writers OBJ/STL — logic thuần lấy từ js/converter-app.js (không sửa file
// đó). KHÔNG import converter-app.js: module đó tự chạy cả app Converter
// khi có `document` (gắn listener lên #file-input, new Viewer(null)…),
// import nó vào trang này gây pageerror + tranh listener. Vì vậy writers
// được sao nguyên vào đây để trang FBX Converter tự chủ hoàn toàn.
// meshes: [{ name, positions, normals?, uvs?, indices? (null = tuần tự) }]
export function trianglesOf(mesh) {
  const pos = mesh.positions;
  const n = Math.floor(pos.length / 3);
  const idx = mesh.indices;
  return idx ? Math.floor(idx.length / 3) : Math.floor(n / 3);
}

export function faceNormal(pos, a, b, c) {
  const e1x = pos[b * 3] - pos[a * 3], e1y = pos[b * 3 + 1] - pos[a * 3 + 1], e1z = pos[b * 3 + 2] - pos[a * 3 + 2];
  const e2x = pos[c * 3] - pos[a * 3], e2y = pos[c * 3 + 1] - pos[a * 3 + 1], e2z = pos[c * 3 + 2] - pos[a * 3 + 2];
  let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

// OBJ: một `o <tên>` cho mỗi mesh; offset toàn cục cho v/vt/vn.
export function buildOBJ(meshes) {
  const lines = ['# Converted in-browser by Demo-Game3D FBX Converter (OBJ writer)'];
  let vOff = 0, vtOff = 0, vnOff = 0;
  for (const mesh of meshes || []) {
    const pos = mesh.positions || [];
    const nor = mesh.normals || null;
    const uv = mesh.uvs || null;
    const idx = mesh.indices || null;
    const n = Math.floor(pos.length / 3);
    if (n === 0) continue;
    lines.push(`o ${String(mesh.name || 'mesh').replace(/[\r\n]/g, '_')}`);
    for (let i = 0; i < n; i++) lines.push(`v ${pos[i * 3]} ${pos[i * 3 + 1]} ${pos[i * 3 + 2]}`);
    if (uv) for (let i = 0; i < Math.floor(uv.length / 2); i++) lines.push(`vt ${uv[i * 2]} ${uv[i * 2 + 1]}`);
    if (nor) for (let i = 0; i < Math.floor(nor.length / 3); i++) lines.push(`vn ${nor[i * 3]} ${nor[i * 3 + 1]} ${nor[i * 3 + 2]}`);
    const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(n / 3);
    for (let t = 0; t < triCount; t++) {
      const vs = [0, 1, 2].map((k) => (idx ? idx[t * 3 + k] : t * 3 + k) + 1);
      const face = vs.map((vi) => {
        let s = String(vi + vOff);
        if (uv || nor) s += '/';
        if (uv) s += String(vi + vtOff);
        if (nor) s += `/${vi + vnOff}`;
        return s;
      });
      lines.push(`f ${face.join(' ')}`);
    }
    vOff += n;
    if (uv) vtOff += Math.floor(uv.length / 2);
    if (nor) vnOff += Math.floor(nor.length / 3);
  }
  return lines.join('\n') + '\n';
}

// STL ASCII: "solid <tên>" + facet/vertex cho mỗi tam giác.
export function buildSTLAscii(meshes, solidName = 'model') {
  const name = String(solidName).replace(/[\r\n]/g, '_');
  const lines = [`solid ${name}`];
  for (const mesh of meshes || []) {
    const pos = mesh.positions || [];
    const idx = mesh.indices || null;
    const n = Math.floor(pos.length / 3);
    const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(n / 3);
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx[t * 3] : t * 3;
      const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
      const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      const [nx, ny, nz] = faceNormal(pos, a, b, c);
      lines.push(`  facet normal ${nx} ${ny} ${nz}`);
      lines.push('    outer loop');
      for (const vi of [a, b, c]) lines.push(`      vertex ${pos[vi * 3]} ${pos[vi * 3 + 1]} ${pos[vi * 3 + 2]}`);
      lines.push('    endloop');
      lines.push('  endfacet');
    }
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n') + '\n';
}

// STL nhị phân: header 80 byte + uint32 số tam giác + 50 byte/tam giác.
export function buildSTLBinary(meshes) {
  let total = 0;
  for (const mesh of meshes || []) total += trianglesOf(mesh);
  const out = new Uint8Array(84 + total * 50);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, total, true);
  let off = 84;
  for (const mesh of meshes || []) {
    const pos = mesh.positions || [];
    const idx = mesh.indices || null;
    const n = Math.floor(pos.length / 3);
    const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(n / 3);
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx[t * 3] : t * 3;
      const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
      const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      const [nx, ny, nz] = faceNormal(pos, a, b, c);
      dv.setFloat32(off, nx, true); dv.setFloat32(off + 4, ny, true); dv.setFloat32(off + 8, nz, true);
      for (const [k, vi] of [0, 1, 2].map((k, i) => [k, [a, b, c][i]])) {
        dv.setFloat32(off + 12 + k * 12, pos[vi * 3], true);
        dv.setFloat32(off + 16 + k * 12, pos[vi * 3 + 1], true);
        dv.setFloat32(off + 20 + k * 12, pos[vi * 3 + 2], true);
      }
      dv.setUint16(off + 48, 0, true);
      off += 50;
    }
  }
  return out;
}

// ---------- hằng số / định dạng ----------
export const FBX_ONLY_ACCEPT = '.fbx';
export const FBX_CONVERTER_LIMITS = {
  maxFileBytes: 100 * 1024 * 1024, // 100 MB, theo quy ước các tool khác
};

export const FBX_EXPORT_NOTE =
  'Không hỗ trợ xuất FBX trong trình duyệt — three.js không có FBX writer và không có encoder FBX nào chạy bằng JavaScript thuần. Muốn FBX: xuất GLB rồi mở bằng Blender và xuất FBX.';

export const FBX_ONLY_NOTE =
  'FBX Converter chỉ nhận file .fbx. File .glb / .gltf / .obj / .stl dùng 3D Converter (tools/converter.html).';

export const SKIN_LOSS_WARNING_OBJ_STL =
  'File đã rig (skinned): đích OBJ/STL chỉ giữ hình học — trọng số skin và liên kết bộ xương (binding) sẽ MẤT ở file xuất. Muốn giữ rig + animation, xuất GLB và bật "Giữ skin".';

export const SKIN_LOSS_WARNING_GLB_NO_SKIN =
  'File đã rig (skinned) nhưng đã tắt "Giữ skin": file GLB xuất ra là tĩnh — trọng số skin và liên kết bộ xương (binding) sẽ MẤT. Bật "Giữ skin" để giữ rig.';

// Đích xuất. supported=false: hiển thị nhưng vô hiệu, kèm lý do.
export const FBX_CONVERT_TARGETS = [
  { id: 'glb', label: 'GLB (.glb)', ext: 'glb', supported: true,
    note: 'Giữ mesh, material, animation (clip đã chọn) và skin (khi bật "Giữ skin").' },
  { id: 'obj', label: 'OBJ (.obj)', ext: 'obj', supported: true,
    note: 'Chỉ hình học (vị trí, normal, UV). Mất material, animation, skin.' },
  { id: 'stl-ascii', label: 'STL ASCII (.stl)', ext: 'stl', supported: true,
    note: 'Chỉ hình học tam giác. Mất material, UV, animation, skin.' },
  { id: 'stl-binary', label: 'STL nhị phân (.stl)', ext: 'stl', supported: true,
    note: 'Chỉ hình học tam giác, nhỏ hơn STL ASCII. Mất material, UV, animation, skin.' },
  { id: 'json', label: 'JSON dump (.json)', ext: 'json', supported: true,
    note: 'Dump scene: cây node, xương, clip, material, texture — không phải file 3D, chỉ để xem/kiểm tra.' },
  { id: 'fbx', label: 'FBX (.fbx)', ext: 'fbx', supported: false, note: FBX_EXPORT_NOTE },
];

export function isFbxFile(name) {
  return String(name || '').toLowerCase().endsWith('.fbx');
}

export function exportFormatById(id) {
  return FBX_CONVERT_TARGETS.find((f) => f.id === id) || null;
}

export function isExportSupported(id) {
  const f = exportFormatById(id);
  return f ? f.supported : false;
}

export function supportedExportIds() {
  return FBX_CONVERT_TARGETS.filter((f) => f.supported).map((f) => f.id);
}

// Tên file đích: thay đuôi file nguồn bằng đuôi của định dạng đích.
export function outputFileName(inputName, formatId) {
  const f = exportFormatById(formatId);
  if (!f) return null;
  const base = String(inputName || 'model').replace(/\.[^.]*$/, '');
  return `${base || 'model'}.${f.ext}`;
}

export function formatBytes(bytes) {
  const b = Number(bytes);
  if (!isFinite(b) || b < 0) return '—';
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(2)} MB`;
}

// ---------- chọn clip animation để xuất ----------
// allClipNames: tên mọi clip trong file. selectedNames: tên clip user tick.
// keepAnimation=false -> xuất GLB không có clip nào (dù đã tick).
export function selectClipsForExport(allClipNames, selectedNames, keepAnimation) {
  if (!keepAnimation) return [];
  const all = Array.isArray(allClipNames) ? allClipNames : [];
  const sel = new Set(Array.isArray(selectedNames) ? selectedNames : []);
  return all.filter((n) => sel.has(n));
}

// ---------- cảnh báo mất skin ----------
// stats: { skinnedMeshes } — số mesh có skin. Trả về chuỗi cảnh báo hoặc null.
export function stripSkinWarning({ skinnedMeshes = 0, keepSkin = true, targetId = 'glb' } = {}) {
  if (!skinnedMeshes || skinnedMeshes <= 0) return null;
  if (targetId === 'obj' || targetId === 'stl-ascii' || targetId === 'stl-binary') {
    return SKIN_LOSS_WARNING_OBJ_STL;
  }
  if (targetId === 'glb' && !keepSkin) return SKIN_LOSS_WARNING_GLB_NO_SKIN;
  return null;
}

// ---------- tóm tắt 1 entry hàng đợi (pure, null-safe) ----------
// stats=null khi file đang được parse — hàm này KHÔNG được throw trong
// trường hợp đó (hồi quy: renderQueue từng đọc e.stats.meshes khi stats
// còn null, throw "Cannot read properties of null (reading 'meshes')" và
// làm chết cả addFiles trước khi parse bắt đầu).
export function queueDetail(entry) {
  const e = entry || {};
  if (!e.stats) return 'Đang đọc…';
  const s = e.stats;
  return `${s.meshes} mesh · ${(s.triangles || 0).toLocaleString()} tris · ${s.bones} xương · ${(e.animations || []).length} clip${s.skinnedMeshes ? ' · đã rig' : ''} — ${e.status || ''}`;
}
// ---------- tổng số tris cả hàng đợi (pure, null-safe) ----------
// Hồi quy: renderQueue từng reduce e.stats.triangles khi stats còn null
// (file đang parse) → throw "Cannot read properties of null (reading
// 'triangles')" NGAY SAU khi push entry, làm chết cả addFiles trước khi
// parse bắt đầu (entry hiện "Đang đọc…" mãi, main thread vẫn rảnh).
export function queueTotalTris(entries) {
  return (entries || []).reduce((s, e) => s + (e && e.stats ? e.stats.triangles || 0 : 0), 0);
}

// 84 byte header + 50 byte / tam giác (xem js/converter-app.js buildSTLBinary).
export function estimateSTLBinaryBytes(triangles) {
  return 84 + Math.max(0, Math.floor(triangles || 0)) * 50;
}

// ---------- tên file texture xuất riêng ----------
export function textureExportName(sourceBase, texName, index) {
  const base = String(sourceBase || 'model').replace(/\.[^.]*$/, '').replace(/[^\w\-]+/g, '_');
  const tex = String(texName || `texture${index}`).replace(/[^\w\-]+/g, '_').slice(0, 60) || `texture${index}`;
  return `${base}_tex${index}_${tex}.png`;
}

// ---------- JSON dump scene (đích .json) ----------
// info: {
//   sourceName, sourceBytes, exportedAt (ISO string),
//   stats: { meshes, triangles, vertices, bones, skinnedMeshes, clips, materials, textures },
//   nodes: [{ name, type, children: [...] }] (cây node, đệ quy),
//   bones: [tên xương],
//   clips: [{ name, duration, tracks }],
//   materials: [{ name, type, maps: [tên map] }],
//   textures: [{ name, width, height, source }],
// }
// Trả về object thuần (JSON-serializable) — không chứa tham chiếu three.js.
export function buildSceneDump(info = {}) {
  const stats = info.stats || {};
  return {
    tool: 'Demo-Game3D FBX Converter — scene dump',
    format: 'fbx-converter-scene-dump/1',
    source: {
      name: info.sourceName || '',
      bytes: info.sourceBytes || 0,
      size: formatBytes(info.sourceBytes || 0),
    },
    exportedAt: info.exportedAt || new Date().toISOString(),
    stats: {
      meshes: stats.meshes || 0,
      triangles: stats.triangles || 0,
      vertices: stats.vertices || 0,
      bones: stats.bones || 0,
      skinnedMeshes: stats.skinnedMeshes || 0,
      clips: stats.clips || 0,
      materials: stats.materials || 0,
      textures: stats.textures || 0,
    },
    nodes: Array.isArray(info.nodes) ? info.nodes : [],
    bones: Array.isArray(info.bones) ? info.bones : [],
    clips: Array.isArray(info.clips) ? info.clips : [],
    materials: Array.isArray(info.materials) ? info.materials : [],
    textures: Array.isArray(info.textures) ? info.textures : [],
    notes: [
      'Dump này chỉ mô tả scene đã đọc từ file FBX — không phải file 3D, không mở được bằng Blender/Unity.',
      'FBX -> FBX không hỗ trợ trong trình duyệt (three.js không có FBX writer).',
    ],
  };
}

export function sceneDumpToJson(info) {
  return JSON.stringify(buildSceneDump(info), null, 2);
}

// ---------- browser app (chỉ chạy khi có document) ----------
if (typeof document !== 'undefined') {
  startFbxConverterApp();
}

async function startFbxConverterApp() {
  const THREE = await import('three');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { ProgressBar } = await import('./progress-bar.js');

  const $ = (id) => document.getElementById(id);
  const toast = (msg) => {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 4500);
  };
  const nowTime = () => new Date().toLocaleTimeString('vi-VN');

  // Hàng đợi batch: mỗi entry giữ scene đã parse sẵn để convert lại
  // nhiều đích mà không cần đọc lại file.
  const queue = []; // {id, file, name, size, object, animations, stats, textures, selectedClips:Set, status, logs:[], results:[]}
  let selectedId = null;
  let batchRunning = false;
  let bar = null;

  const TEXTURE_MAP_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'displacementMap', 'alphaMap'];

  function log(entry, step, msg) {
    const line = { time: nowTime(), step, msg };
    if (entry) entry.logs.push(line);
    const list = $('log-list');
    if (!list) return;
    const li = document.createElement('li');
    li.innerHTML = `<b>[${line.time}]</b> ${entry ? `<b>${escapeHtml(entry.name)}</b> — ` : ''}<b>${escapeHtml(step)}</b>: ${escapeHtml(msg)}`;
    list.prepend(li);
    while (list.children.length > 200) list.removeChild(list.lastChild);
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function measureStats(obj) {
    let tris = 0, verts = 0, meshes = 0, skinnedMeshes = 0;
    const bones = new Set();
    const materials = new Set();
    const textures = new Set();
    obj.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        if (o.isSkinnedMesh) {
          skinnedMeshes++;
          if (o.skeleton) for (const b of o.skeleton.bones) bones.add(b.name || '(unnamed bone)');
        }
        const g = o.geometry;
        if (g?.attributes?.position) {
          verts += g.attributes.position.count;
          tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
        }
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          materials.add(m.name || m.type || 'material');
          for (const k of TEXTURE_MAP_KEYS) {
            const t = m[k];
            if (t && t.image !== undefined) textures.add(t);
          }
        }
      }
      if (o.isBone) bones.add(o.name || '(unnamed bone)');
    });
    return {
      meshes, triangles: tris, vertices: verts, skinnedMeshes,
      bones: bones.size,
      clips: (obj.animations || []).length,
      materials: materials.size, textures: textures.size,
    };
  }

  function collectTextures(obj) {
    const seen = new Map(); // texture object -> {name, texture, width, height}
    let i = 0;
    obj.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const k of TEXTURE_MAP_KEYS) {
          const t = m[k];
          if (!t || seen.has(t)) continue;
          const img = t.image;
          const w = img && typeof img === 'object' ? (img.width || img.videoWidth || 0) : 0;
          const h = img && typeof img === 'object' ? (img.height || img.videoHeight || 0) : 0;
          seen.set(t, { name: t.name || `${m.name || 'material'}_${k}`, mapKey: k, texture: t, width: w, height: h, index: i++ });
        }
      }
    });
    return [...seen.values()];
  }

  function nodeTree(o) {
    return {
      name: o.name || '(unnamed)',
      type: o.isSkinnedMesh ? 'SkinnedMesh' : o.isMesh ? 'Mesh' : o.isBone ? 'Bone' : o.type || 'Object3D',
      children: (o.children || []).map(nodeTree),
    };
  }

  function describeScene(entry) {
    const obj = entry.object;
    const materials = [];
    const seenMat = new Set();
    obj.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || seenMat.has(m)) continue;
        seenMat.add(m);
        materials.push({
          name: m.name || '(unnamed)',
          type: m.type || '',
          maps: TEXTURE_MAP_KEYS.filter((k) => m[k]),
        });
      }
    });
    const bones = [];
    const seenBone = new Set();
    obj.traverse((o) => {
      if (o.isBone && !seenBone.has(o.name)) { seenBone.add(o.name); bones.push(o.name || '(unnamed bone)'); }
    });
    return {
      sourceName: entry.name,
      sourceBytes: entry.size,
      exportedAt: new Date().toISOString(),
      stats: { ...entry.stats, clips: (entry.animations || []).length },
      nodes: [nodeTree(obj)],
      bones,
      clips: (entry.animations || []).map((c) => ({
        name: c.name || '(unnamed)',
        duration: +(c.duration || 0).toFixed(3),
        tracks: (c.tracks || []).length,
      })),
      materials,
      textures: entry.textures.map((t) => ({
        name: t.name, map: t.mapKey, width: t.width || 0, height: t.height || 0,
      })),
    };
  }

  function collectMeshes(obj) {
    const meshes = [];
    obj.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const g = o.geometry;
      if (!g?.attributes?.position) return;
      meshes.push({
        name: o.name || 'mesh',
        positions: g.attributes.position.array,
        normals: g.attributes.normal ? g.attributes.normal.array : null,
        uvs: g.attributes.uv ? g.attributes.uv.array : null,
        indices: g.index ? g.index.array : null,
      });
    });
    return meshes;
  }

  // Clone tĩnh: SkinnedMesh -> Mesh thường, bỏ skinIndex/skinWeight.
  // Xương giữ nguyên dạng node (không còn skin ràng buộc) — file xuất là tĩnh.
  function makeStaticClone(obj) {
    const clone = obj.clone(true);
    const skinned = [];
    clone.traverse((o) => { if (o.isSkinnedMesh) skinned.push(o); });
    for (const s of skinned) {
      const g = s.geometry.clone();
      g.deleteAttribute('skinIndex');
      g.deleteAttribute('skinWeight');
      const mesh = new THREE.Mesh(g, s.material);
      mesh.name = s.name;
      mesh.position.copy(s.position);
      mesh.quaternion.copy(s.quaternion);
      mesh.scale.copy(s.scale);
      if (s.parent) { s.parent.add(mesh); s.parent.remove(s); }
    }
    clone.updateMatrixWorld(true);
    return clone;
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    return url; // caller giữ URL để nút "Tải lại" dùng; thu hồi khi xóa hàng đợi
  }

  function currentTarget() {
    const r = document.querySelector('input[name="target"]:checked');
    return r ? r.value : 'glb';
  }

  function getEntry(id) { return queue.find((e) => e.id === id); }

  function renderQueue() {
    const list = $('queue-list');
    if (!queue.length) {
      list.innerHTML = '<li>Chưa có file nào — kéo-thả file .fbx vào khung bên dưới hoặc bấm “Chọn file FBX”.</li>';
    } else {
      list.innerHTML = '';
      for (const e of queue) {
        const li = document.createElement('li');
        li.className = e.id === selectedId ? 'selected' : '';
        // queueDetail() là pure + null-safe (stats=null lúc đang parse) —
        // renderQueue dùng đúng hàm đã test, không đọc e.stats.* trực tiếp.
        li.innerHTML = `<b>${escapeHtml(e.name)}</b> · ${formatBytes(e.size)} · ${escapeHtml(queueDetail(e))}`.replace('đã rig', '<span class="warn">đã rig</span>');
        li.style.cursor = 'pointer';
        li.onclick = () => { selectedId = e.id; renderQueue(); renderDetail(); };
        list.appendChild(li);
      }
    }
    $('btn-convert-one').disabled = !selectedId || batchRunning;
    $('btn-convert-all').disabled = !queue.length || batchRunning;
    $('btn-export-textures').disabled = !selectedId || batchRunning;
    $('char-status').textContent = queue.length
      ? `${queue.length} file FBX · ${queueTotalTris(queue).toLocaleString()} tris`
      : 'Chưa tải file FBX';
    $('char-status').className = queue.length ? 'status ok' : 'status bad';
  }

  function renderDetail() {
    const box = $('detail-box');
    const e = getEntry(selectedId);
    if (!e) { box.innerHTML = '<p class="muted">Chọn một file trong hàng đợi để xem clip, texture và tùy chọn xuất.</p>'; return; }
    if (!e.stats) {
      box.innerHTML = `<h3>${escapeHtml(e.name)}</h3><p class="muted">Đang đọc file FBX (${formatBytes(e.size)})…</p>`;
      return;
    }
    const target = currentTarget();
    const warn = stripSkinWarning({ skinnedMeshes: e.stats.skinnedMeshes, keepSkin: $('opt-keep-skin').checked, targetId: target });
    const clipNames = e.animations.map((c) => c.name || '(unnamed)');
    box.innerHTML = `
      <h3>${escapeHtml(e.name)}</h3>
      <p>${formatBytes(e.size)} · ${e.stats.meshes} mesh · ${e.stats.triangles.toLocaleString()} tam giác · ${e.stats.vertices.toLocaleString()} đỉnh · ${e.stats.bones} xương · ${e.stats.skinnedMeshes} skinned mesh · ${e.stats.materials} material · ${e.stats.textures} texture</p>
      ${warn ? `<p class="warn"><b>Cảnh báo:</b> ${escapeHtml(warn)}</p>` : ''}
      ${e.stats.skinnedMeshes && target === 'glb' && $('opt-keep-skin').checked ? '<p class="muted">GLB + giữ skin: rig và animation được giữ (khi clip được chọn).</p>' : ''}
      <h4>Clip animation (${clipNames.length}) — tick để xuất vào GLB</h4>
      ${clipNames.length
        ? `<div id="clip-list">${clipNames.map((n, i) => `<label style="display:block"><input type="checkbox" data-clip="${i}" ${e.selectedClips.has(n) ? 'checked' : ''}> ${escapeHtml(n)}</label>`).join('')}</div>`
        : '<p class="muted">File này không có clip animation.</p>'}
      <h4>Texture nhúng (${e.textures.length})</h4>
      ${e.textures.length
        ? `<ul>${e.textures.map((t) => `<li>${escapeHtml(t.name)} (${escapeHtml(t.mapKey)})${t.width ? ` — ${t.width}×${t.height}` : ' — chưa rõ kích thước'}</li>`).join('')}</ul>`
        : '<p class="muted">Không tìm thấy texture nhúng trong file FBX này.</p>'}
      <h4>Nhật ký file</h4>
      <ol>${e.logs.map((l) => `<li><b>[${escapeHtml(l.time)}] ${escapeHtml(l.step)}</b>: ${escapeHtml(l.msg)}</li>`).join('') || '<li>Chưa có.</li>'}</ol>`;
    box.querySelectorAll('#clip-list input[data-clip]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const n = clipNames[+cb.dataset.clip];
        if (cb.checked) e.selectedClips.add(n); else e.selectedClips.delete(n);
      });
    });
  }

  function renderResults() {
    const box = $('results-box');
    const rows = queue.flatMap((e) => e.results.map((r) => ({ e, r })));
    if (!rows.length) {
      box.innerHTML = '<p class="muted">Kết quả convert (trước/sau, thời gian) sẽ xuất hiện ở đây.</p>';
      return;
    }
    box.innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:13px">
      <tr><th style="text-align:left">File</th><th style="text-align:left">Đích</th><th>Trước</th><th>Sau</th><th>Tỉ lệ</th><th>Thời gian</th><th>Trạng thái</th><th></th></tr>
      ${rows.map(({ e, r }) => `<tr>
        <td>${escapeHtml(e.name)}</td><td>${escapeHtml(r.targetLabel)}</td>
        <td style="text-align:right">${formatBytes(r.beforeBytes)}</td>
        <td style="text-align:right">${formatBytes(r.afterBytes)}</td>
        <td style="text-align:right">${r.beforeBytes ? (100 * r.afterBytes / r.beforeBytes).toFixed(0) + '%' : '—'}</td>
        <td style="text-align:right">${r.ms < 1000 ? r.ms + ' ms' : (r.ms / 1000).toFixed(1) + ' s'}</td>
        <td>${escapeHtml(r.status)}${r.verify ? `<br><span class="muted">${escapeHtml(r.verify)}</span>` : ''}</td>
        <td>${r.url ? `<a href="${r.url}" download="${escapeHtml(r.outName)}">Tải lại</a>` : ''}</td>
      </tr>`).join('')}</table>`;
  }

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: thêm file .fbx vào hàng đợi (kéo-thả hoặc chọn file).',
      'Tiếp theo: chọn đích xuất + clip, rồi bấm “Chuyển đổi”.',
      'Xong — file đã convert sẵn sàng để tải xuống / tải lại.',
    ][n] || '';
  }

  async function addFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    let added = 0;
    for (const file of files) {
      if (!isFbxFile(file.name)) {
        log(null, 'Từ chối', `"${file.name}" không phải .fbx — FBX Converter chỉ nhận file .fbx.`);
        toast(`"${file.name}" không phải .fbx — đã bỏ qua.`);
        continue;
      }
      if (file.size > FBX_CONVERTER_LIMITS.maxFileBytes) {
        log(null, 'Từ chối', `"${file.name}" vượt giới hạn 100 MB (${formatBytes(file.size)}).`);
        toast(`"${file.name}" vượt giới hạn 100 MB.`);
        continue;
      }
      const entry = {
        id: `fbx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file, name: file.name, size: file.size,
        object: null, animations: [], stats: null, textures: [],
        selectedClips: new Set(), status: 'Đang đọc…', logs: [], results: [],
      };
      queue.push(entry);
      selectedId = entry.id;
      renderQueue();
      try {
        log(entry, 'Đọc FBX', `Đang parse ${formatBytes(file.size)} bằng FBXLoader…`);
        const buf = await file.arrayBuffer();
        const obj = new FBXLoader().parse(buf, '');
        entry.object = obj;
        entry.animations = obj.animations || [];
        entry.stats = measureStats(obj);
        entry.textures = collectTextures(obj);
        for (const c of entry.animations) entry.selectedClips.add(c.name || '(unnamed)');
        entry.status = 'Đã đọc xong';
        log(entry, 'Đọc FBX', `Xong: ${entry.stats.meshes} mesh, ${entry.stats.triangles.toLocaleString()} tris, ${entry.stats.bones} xương, ${entry.animations.length} clip, ${entry.stats.materials} material, ${entry.stats.textures} texture${entry.stats.skinnedMeshes ? ' — file ĐÃ RIG' : ''}.`);
        added++;
      } catch (err) {
        console.error(err);
        entry.status = 'Lỗi đọc file';
        log(entry, 'Lỗi', `Không đọc được file FBX: ${err.message}`);
        toast(`Không đọc được "${file.name}": ${err.message}`);
      }
    }
    renderQueue();
    renderDetail();
    if (added) { setStep(1); toast(`Đã thêm ${added} file FBX — chọn đích xuất rồi bấm “Chuyển đổi”.`); }
  }

  function exportGLBAsync(scene, { binary, animations }) {
    return new Promise((resolve, reject) => {
      new GLTFExporter().parse(scene, (result) => resolve(result), (err) => reject(err), { binary, animations });
    });
  }

  async function verifyGLB(arrayBuffer, entry) {
    const res = await new GLTFLoader().parseAsync(arrayBuffer, '');
    let meshes = 0, bones = 0;
    res.scene.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) meshes++;
      if (o.isBone) bones++;
    });
    const ok = meshes === entry.stats.meshes;
    return `Kiểm lại GLB: ${meshes}/${entry.stats.meshes} mesh, ${bones} xương, ${(res.animations || []).length} clip — ${ok ? 'KHỚP' : 'LỆCH SỐ MESH (xem lại)'}`;
  }

  // Texture hỏng trước khi xuất GLB: FBX thường tham chiếu texture ngoài
  // (đường dẫn Windows / thư mục .fbm) không có trên máy — TextureLoader
  // tải 404, ảnh không có dữ liệu, GLTFExporter throw "No valid image
  // data found. Unable to process texture" và cả file convert thất bại.
  // Sửa: chờ ảnh texture tải xong (tối đa 3 s/ảnh), ảnh nào lỗi/thiếu thì
  // tạm gỡ map khỏi material TRONG LÚC xuất rồi gắn lại sau (không đổi
  // scene gốc vĩnh viễn), ghi rõ texture nào đã bỏ vào nhật ký.
  function textureImageUsable(img) {
    if (!img || typeof img !== 'object') return false;
    if (typeof img.naturalWidth === 'number') return img.complete && img.naturalWidth > 0;
    if (typeof img.width === 'number') return img.width > 0 && img.height > 0;
    return false;
  }

  async function withSanitizedTextures(scene, fn, entry) {
    const stripped = []; // { material, key, texture, label }
    const pending = [];
    scene.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const k of TEXTURE_MAP_KEYS) {
          const t = m[k];
          if (!t) continue;
          // Texture placeholder của FBXLoader (file .tga/.psd không có loader,
          // hoặc texture ngoài thiếu): new Texture() với image === undefined.
          // GLTFExporter throw "No valid image data found" với image này —
          // phải gỡ map, không được bỏ qua (continue) như trước.
          if (!t.image) {
            stripped.push({ material: m, key: k, texture: t, label: `${m.name || 'material'}:${k} (không có ảnh)` });
            continue;
          }
          const img = t.image;
          if (img instanceof HTMLImageElement && !img.complete) {
            pending.push({ material: m, key: k, texture: t, img });
          } else if (!textureImageUsable(img)) {
            stripped.push({ material: m, key: k, texture: t, label: `${m.name || 'material'}:${k}` });
          }
        }
      }
    });
    // Chờ ảnh đang tải (FBXLoader tải texture bất đồng bộ sau parse).
    for (const p of pending) {
      try {
        await Promise.race([
          p.img.decode(),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
        ]);
      } catch (_) { /* decode lỗi/timeout -> gỡ map bên dưới */ }
      if (!textureImageUsable(p.img)) {
        stripped.push({ material: p.material, key: p.key, texture: p.texture, label: `${p.material.name || 'material'}:${p.key}` });
      }
    }
    for (const s of stripped) s.material[s.key] = null;
    if (stripped.length && entry) {
      log(entry, 'Texture', `Bỏ ${stripped.length} texture không có dữ liệu ảnh (file ngoài thiếu / tải lỗi) để GLB xuất được: ${[...new Set(stripped.map((s) => s.label))].join(', ')}. Mesh/material còn lại giữ nguyên.`);
    }
    try {
      return await fn();
    } finally {
      for (const s of stripped) s.material[s.key] = s.texture;
    }
  }

  async function convertOne(entry, targetId, signal) {
    const t0 = performance.now();
    const fmt = exportFormatById(targetId);
    const outName = outputFileName(entry.name, targetId);
    const keepAnim = $('opt-keep-anim').checked;
    const keepSkin = $('opt-keep-skin').checked;
    entry.status = `Đang convert → ${fmt.label}…`;
    renderQueue();
    const warn = stripSkinWarning({ skinnedMeshes: entry.stats.skinnedMeshes, keepSkin, targetId });
    if (warn) log(entry, 'Cảnh báo', warn);
    if (signal?.aborted) throw new Error('cancelled');

    let blob, verify = '';
    if (targetId === 'json') {
      log(entry, 'Dump JSON', 'Đang gom cây node, xương, clip, material, texture…');
      const text = sceneDumpToJson(describeScene(entry));
      blob = new Blob([text], { type: 'application/json' });
      log(entry, 'Dump JSON', `Xong: ${text.split('\n').length} dòng JSON.`);
    } else if (targetId === 'glb') {
      const allNames = entry.animations.map((c) => c.name || '(unnamed)');
      const chosen = selectClipsForExport(allNames, [...entry.selectedClips], keepAnim);
      const clips = entry.animations.filter((c) => chosen.includes(c.name || '(unnamed)'));
      log(entry, 'Chuẩn bị GLB', keepAnim
        ? `Xuất ${clips.length}/${allNames.length} clip (${clips.map((c) => c.name || '(unnamed)').join(', ') || 'không có clip'})${keepSkin ? ', giữ skin' : ', BỎ skin (file tĩnh)'}.`
        : 'Bỏ animation theo tùy chọn — GLB xuất ra không có clip.');
      const scene = keepSkin ? entry.object : makeStaticClone(entry.object);
      if (signal?.aborted) throw new Error('cancelled');
      log(entry, 'Xuất GLB', 'GLTFExporter đang ghi GLB…');
      const result = await withSanitizedTextures(scene, () => exportGLBAsync(scene, { binary: true, animations: clips }), entry);
      blob = new Blob([result], { type: 'model/gltf-binary' });
      log(entry, 'Xuất GLB', `Xong: ${formatBytes(blob.size)}.`);
      if (signal?.aborted) throw new Error('cancelled');
      log(entry, 'Kiểm lại GLB', 'Đang parse lại file GLB vừa xuất…');
      try {
        const ab = await blob.arrayBuffer();
        verify = await verifyGLB(ab, entry);
        log(entry, 'Kiểm lại GLB', verify);
      } catch (err) {
        verify = `Không kiểm lại được GLB: ${err.message}`;
        log(entry, 'Kiểm lại GLB', verify);
      }
    } else {
      // OBJ / STL: chỉ hình học — dùng clone tĩnh để skin không lọt vào.
      const scene = entry.stats.skinnedMeshes ? makeStaticClone(entry.object) : entry.object;
      log(entry, 'Chuẩn bị hình học', `Gom ${entry.stats.meshes} mesh → writer ${fmt.label}…`);
      const meshes = collectMeshes(scene);
      const totalTris = meshes.reduce((s, m) => s + trianglesOf(m), 0);
      if (signal?.aborted) throw new Error('cancelled');
      if (targetId === 'obj') {
        const text = buildOBJ(meshes);
        blob = new Blob([text], { type: 'text/plain' });
        log(entry, 'Xuất OBJ', `Xong: ${totalTris.toLocaleString()} tam giác, ${text.split('\n').length} dòng.`);
      } else if (targetId === 'stl-ascii') {
        const text = buildSTLAscii(meshes, entry.name.replace(/\.[^.]*$/, ''));
        blob = new Blob([text], { type: 'model/stl' });
        log(entry, 'Xuất STL', `Xong STL ASCII: ${totalTris.toLocaleString()} tam giác.`);
      } else if (targetId === 'stl-binary') {
        const bytes = buildSTLBinary(meshes);
        blob = new Blob([bytes], { type: 'model/stl' });
        log(entry, 'Xuất STL', `Xong STL nhị phân: ${totalTris.toLocaleString()} tam giác, ${formatBytes(bytes.length)}.`);
      }
    }

    if (signal?.aborted) throw new Error('cancelled');
    const url = downloadBlob(blob, outName);
    const ms = Math.round(performance.now() - t0);
    entry.results.push({
      targetId, targetLabel: fmt.label, outName,
      beforeBytes: entry.size, afterBytes: blob.size, ms,
      status: 'Xong', verify, url,
    });
    entry.status = `Xong → ${outName}`;
    log(entry, 'Hoàn tất', `${entry.name} (${formatBytes(entry.size)}) → ${outName} (${formatBytes(blob.size)}, ${(100 * blob.size / entry.size).toFixed(0)}%) trong ${ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'}.`);
    renderQueue();
    renderDetail();
    renderResults();
  }

  async function convertBatch(entries) {
    if (batchRunning) return;
    const targetId = currentTarget();
    const fmt = exportFormatById(targetId);
    if (!fmt || !fmt.supported) { toast(FBX_EXPORT_NOTE); return; }
    batchRunning = true;
    renderQueue();
    const stepsPerFile = 4; // chuẩn bị, xuất, tải về, kiểm tra (JSON: 2 bước thật, vẫn tính 4 khung)
    const total = entries.length * stepsPerFile;
    if (!bar) {
      bar = new ProgressBar($('progress-slot'), {
        cancellable: true,
        label: '',
        texts: {
          cancelBtn: 'Hủy',
          running: (d) => `Đang chạy ${d}`,
          done: (d) => `Xong trong ${d}`,
          stopped: (d) => `Dừng sau ${d}`,
          cancelledLabel: 'Đã hủy',
          cancelledAfter: (d) => `Đã hủy sau ${d}`,
          almostDone: 'Sắp xong',
          remaining: (d) => `Còn ~${d} (ước tính)`,
        },
      });
    }
    bar.start(total, `Chuẩn bị convert ${entries.length} file → ${fmt.label}…`);
    const signal = bar.signal;
    let done = 0, okCount = 0;
    for (const entry of entries) {
      if (signal.aborted) { log(entry, 'Hủy', 'Dừng batch theo yêu cầu — các file chưa convert giữ nguyên.'); break; }
      bar.setProgress(done, total, `Đang convert ${entry.name} → ${fmt.label}…`);
      try {
        await convertOne(entry, targetId, signal);
        okCount++;
      } catch (err) {
        if (err.message === 'cancelled' || signal.aborted) {
          entry.status = 'Đã hủy';
          log(entry, 'Hủy', 'Convert dừng giữa chừng theo yêu cầu.');
          break;
        }
        console.error(err);
        entry.status = 'Lỗi convert';
        log(entry, 'Lỗi', `Convert thất bại: ${err.message}`);
      }
      done += stepsPerFile;
      bar.setProgress(done, total, `Xong ${entry.name} (${done / stepsPerFile}/${entries.length} file)…`);
      renderQueue();
    }
    batchRunning = false;
    if (signal.aborted) { bar.cancel(); }
    else if (okCount === 0) { bar.fail('Convert thất bại — xem nhật ký để biết lý do.'); }
    else { bar.complete(`Convert xong ${okCount}/${entries.length} file → ${fmt.label}`); }
    renderQueue();
    renderDetail();
    renderResults();
    if (okCount) setStep(2);
    toast(signal.aborted
      ? `Đã hủy — convert xong ${okCount}/${entries.length} file, các file còn lại giữ nguyên.`
      : `Convert xong ${okCount}/${entries.length} file → ${fmt.label}.`);
  }

  async function exportTextures(entry) {
    if (!entry || !entry.textures.length) { toast('File này không có texture nhúng để xuất.'); return; }
    const base = entry.name.replace(/\.[^.]*$/, '');
    let ok = 0, skipped = 0;
    for (const t of entry.textures) {
      try {
        const img = t.texture.image;
        if (!img || typeof img !== 'object') { skipped++; log(entry, 'Texture', `Bỏ qua "${t.name}": không có dữ liệu ảnh.`); continue; }
        if (img instanceof HTMLImageElement && !img.complete) {
          await img.decode().catch(() => { throw new Error('ảnh chưa tải xong'); });
        }
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (!w || !h) { skipped++; log(entry, 'Texture', `Bỏ qua "${t.name}": ảnh 0×0.`); continue; }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0);
        const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
        if (!blob) { skipped++; continue; }
        const name = textureExportName(base, t.name, t.index);
        downloadBlob(blob, name);
        ok++;
        log(entry, 'Texture', `Đã xuất "${t.name}" (${w}×${h}) → ${name} (${formatBytes(blob.size)}).`);
      } catch (err) {
        skipped++;
        log(entry, 'Texture', `Không xuất được "${t.name}": ${err.message}`);
      }
    }
    toast(ok ? `Đã xuất ${ok} texture${skipped ? `, bỏ qua ${skipped}` : ''}.` : 'Không xuất được texture nào — xem nhật ký.');
    renderDetail();
  }

  // ---------- gắn UI ----------
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  const dz = $('dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); addFiles(e.dataTransfer.files); });
  dz.addEventListener('click', () => $('file-input').click());
  $('btn-convert-one').onclick = () => { const e = getEntry(selectedId); if (e) convertBatch([e]); };
  $('btn-convert-all').onclick = () => convertBatch([...queue]);
  $('btn-export-textures').onclick = () => exportTextures(getEntry(selectedId));
  $('btn-clear').onclick = () => {
    for (const e of queue) for (const r of e.results) if (r.url) URL.revokeObjectURL(r.url);
    queue.length = 0;
    selectedId = null;
    renderQueue(); renderDetail(); renderResults();
    setStep(0);
    log(null, 'Hàng đợi', 'Đã xóa toàn bộ hàng đợi.');
  };
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  document.querySelectorAll('input[name="target"]').forEach((r) => {
    r.addEventListener('change', () => { renderDetail(); });
  });
  $('opt-keep-anim').addEventListener('change', renderDetail);
  $('opt-keep-skin').addEventListener('change', renderDetail);
  renderQueue();
  renderDetail();
  setStep(0);
}
