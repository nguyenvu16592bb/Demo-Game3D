// model-metadata-app.js — Model Metadata (vòng 5, phase 5D).
// Import mô hình -> hiển thị đầy đủ metadata (tên file, dung lượng,
// hash SHA-256, định dạng + phiên bản, generator, copyright nếu có,
// cây node, extensions, extras) + xuất metadata ra file JSON.
// Mọi thứ xử lý local trong trình duyệt, không tải lên đâu cả.
// Phần đầu là các hàm THUẦN (không DOM, không THREE) để harness Node
// test trực tiếp; phần cuối là app trình duyệt (chỉ chạy khi có
// `document`), load model qua js/import.js + viewport js/viewer.js
// bằng dynamic import để Node vẫn import được file này.
import { formatBytes, sha256Hex, detectFormat, parseGLBHeader, FORMAT_LABELS } from './file-validator-app.js';
import { detectSkinnedGLTF } from './skinned.js';

// ---------- cây node glTF (thuần) ----------
export function buildNodeTree(json) {
  const nodes = json.nodes || [];
  const childrenOf = new Map();
  for (let i = 0; i < nodes.length; i++) {
    for (const c of nodes[i].children || []) {
      if (!childrenOf.has(i)) childrenOf.set(i, []);
      childrenOf.get(i).push(c);
    }
  }
  const isChild = new Set();
  for (const list of childrenOf.values()) for (const c of list) isChild.add(c);
  const visited = new Set();
  const build = (idx, depth) => {
    if (visited.has(idx) || depth > 100) return null;
    visited.add(idx);
    const n = nodes[idx] || {};
    const type = n.skin !== undefined ? 'skinned-node' : n.mesh !== undefined ? 'mesh' : n.camera !== undefined ? 'camera' : 'node';
    return {
      index: idx, name: n.name || '(không tên)', type,
      mesh: n.mesh !== undefined ? n.mesh : null,
      skin: n.skin !== undefined ? n.skin : null,
      children: (childrenOf.get(idx) || []).map((c) => build(c, depth + 1)).filter(Boolean),
    };
  };
  const scenes = json.scenes || [];
  const sceneIdx = json.scene !== undefined ? json.scene : 0;
  const roots = (scenes[sceneIdx] && scenes[sceneIdx].nodes) || [];
  const tree = roots.map((r) => build(r, 0)).filter(Boolean);
  const orphans = nodes.map((_, i) => i).filter((i) => !visited.has(i));
  return { tree, orphans, nodeCount: nodes.length };
}
export function flattenNodeTree(tree) {
  const out = [];
  const walk = (node, depth) => { out.push({ ...node, depth, children: undefined }); for (const c of node.children || []) walk(c, depth + 1); };
  for (const t of tree) walk(t, 0);
  return out;
}

// ---------- metadata glTF / GLB (thuần) ----------
export function extractGLTFMetadata(json, fileInfo = {}) {
  const asset = json.asset || {};
  const { tree, orphans, nodeCount } = buildNodeTree(json);
  const skin = detectSkinnedGLTF(json);
  return {
    format: fileInfo.formatLabel || 'glTF',
    version: asset.version || null,
    generator: asset.generator || null,
    copyright: asset.copyright || null,
    extras: asset.extras !== undefined ? asset.extras : null,
    counts: {
      scenes: (json.scenes || []).length, nodes: nodeCount, meshes: (json.meshes || []).length,
      materials: (json.materials || []).length, textures: (json.textures || []).length,
      images: (json.images || []).length, animations: (json.animations || []).length,
      skins: (json.skins || []).length, joints: skin.jointCount,
      accessors: (json.accessors || []).length, bufferViews: (json.bufferViews || []).length,
      buffers: (json.buffers || []).length,
    },
    extensionsUsed: json.extensionsUsed || [],
    extensionsRequired: json.extensionsRequired || [],
    nodeTree: tree,
    orphanNodeIndices: orphans,
    meshes: (json.meshes || []).map((m, i) => ({
      index: i, name: m.name || '(không tên)',
      primitives: (m.primitives || []).map((p) => ({
        attributes: Object.keys(p.attributes || {}), indices: p.indices !== undefined, material: p.material !== undefined ? p.material : null, mode: p.mode !== undefined ? p.mode : 4,
      })),
    })),
    materials: (json.materials || []).map((m, i) => ({ index: i, name: m.name || '(không tên)', hasBaseColorTexture: !!(m.pbrMetallicRoughness && m.pbrMetallicRoughness.baseColorTexture) })),
    images: (json.images || []).map((im, i) => ({ index: i, name: im.name || '(không tên)', mimeType: im.mimeType || null, hasBufferView: im.bufferView !== undefined, hasUri: !!im.uri })),
    animations: (json.animations || []).map((a, i) => ({ index: i, name: a.name || '(không tên)', channels: (a.channels || []).length, samplers: (a.samplers || []).length })),
    skins: (json.skins || []).map((s, i) => ({ index: i, name: s.name || '(không tên)', joints: (s.joints || []).length, skeleton: s.skeleton !== undefined ? s.skeleton : null })),
    isSkinned: skin.isSkinned,
  };
}

// ---------- metadata FBX / OBJ / STL (thuần, chỉ đọc header — xấp xỉ, ghi rõ) ----------
export function extractFBXMetadata(bytes, fileInfo = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const det = detectFormat(b, fileInfo.name || '');
  if (det.format === 'fbx-binary') {
    const version = b.length >= 27 ? ((b[23] | (b[24] << 8) | (b[25] << 16) | (b[26] << 24)) >>> 0) : null;
    return { format: 'FBX nhị phân', version, approximate: true, note: 'Bản clone chỉ đọc header FBX nhị phân (magic + version) — không parse toàn bộ cây node FBX.' };
  }
  let text = '';
  for (let i = 0; i < Math.min(b.length, 65536); i++) { if (b[i] === 0) break; text += String.fromCharCode(b[i]); }
  const ver = /FBXVersion:\s*(\d+)/.exec(text);
  const creator = /Creator:\s*"([^"]*)"/.exec(text);
  const count = (re) => (text.match(re) || []).length;
  return {
    format: 'FBX văn bản (ASCII)', version: ver ? parseInt(ver[1], 10) : null, generator: creator ? creator[1] : null,
    approximate: true, note: 'Đếm object bằng regex trên 64 KB đầu của file FBX ASCII — là xấp xỉ, không phải parse đầy đủ.',
    counts: { models: count(/\n\tModel:/g), geometries: count(/\n\tGeometry:/g), deformers: count(/\n\tDeformer:/g), animationStacks: count(/\n\tAnimationStack:/g) },
  };
}
export function extractOBJMetadata(text) {
  const counts = { v: 0, vt: 0, vn: 0, f: 0, o: 0, g: 0, mtllib: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('v ')) counts.v++;
    else if (line.startsWith('vt ')) counts.vt++;
    else if (line.startsWith('vn ')) counts.vn++;
    else if (line.startsWith('f ')) counts.f++;
    else if (line.startsWith('o ')) counts.o++;
    else if (line.startsWith('g ')) counts.g++;
    else if (line.startsWith('mtllib ')) counts.mtllib.push(line.slice(7).trim());
  }
  return { format: 'OBJ (Wavefront)', counts, approximate: false, note: 'Đếm trực tiếp từng dòng lệnh OBJ.' };
}
export function extractSTLMetadata(bytes, format) {
  if (format === 'stl-binary') {
    const count = bytes.length >= 84 ? ((bytes[80] | (bytes[81] << 8) | (bytes[82] << 16) | (bytes[83] << 24)) >>> 0) : 0;
    return { format: 'STL nhị phân', counts: { triangles: count }, approximate: false, note: 'Số tam giác đọc từ header 84 byte.' };
  }
  let text = '';
  for (let i = 0; i < bytes.length; i++) { if (bytes[i] === 0) break; text += String.fromCharCode(bytes[i]); }
  const facets = (text.match(/facet\s+normal/gi) || []).length;
  return { format: 'STL ASCII', counts: { triangles: facets }, approximate: false, note: 'Đếm khối "facet normal" trong text.' };
}

export function buildMetadataReport(file, sha256, formatInfo, metadata) {
  return {
    tool: 'Model Metadata (bản clone — vòng 5, phase 5D)',
    generatedAt: new Date().toISOString(),
    note: 'Metadata đọc trực tiếp từ file trong trình duyệt. Không phải metadata gốc của 3DLabTools (20 tool gốc đang "Sắp ra mắt").',
    file: { name: file.name, size: file.size, sizeHuman: formatBytes(file.size), sha256, format: formatInfo.format, formatLabel: formatInfo.formatLabel || FORMAT_LABELS[formatInfo.format] },
    metadata,
  };
}

// ---------- app trình duyệt ----------
const $ = (id) => document.getElementById(id);
function toast(msg) {
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 4000);
}
function hideEmptyState() {
  // css/main.css đặt #empty-state { display:flex } nên thuộc tính hidden
  // (UA rule display:none) bị đè — phải ẩn bằng style.display mới mất thật.
  const el = $('empty-state'); if (el) el.style.display = 'none';
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: nhập một mô hình (GLB / glTF / FBX / OBJ / STL).',
    'Tiếp theo: xem metadata, rồi xuất file JSON.',
    'Xong — file metadata JSON sẵn sàng để tải xuống.',
  ][n] || '';
}
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function renderTree(tree) {
  if (!tree.length) return '<p class="muted">Không có node nào.</p>';
  const walk = (nodes, depth) => '<ul class="tree">' + nodes.map((n) =>
    `<li><span class="tree-type">${n.type}</span> <b>${esc(n.name)}</b> <span class="muted">#${n.index}${n.mesh !== null ? ' · mesh ' + n.mesh : ''}${n.skin !== null ? ' · skin ' + n.skin : ''}</span>${n.children && n.children.length ? walk(n.children, depth + 1) : ''}</li>`).join('') + '</ul>';
  return walk(tree, 0);
}
let lastReport = null, lastFile = null, viewer = null;

async function handleFile(file) {
  if (!file) return;
  $('char-status').textContent = 'Đang đọc…';
  $('char-status').className = 'status';
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const det = detectFormat(bytes, file.name);
  const sha = await sha256Hex(buf);
  let metadata = null, glbJson = null;
  if (det.format === 'glb') {
    const h = parseGLBHeader(bytes);
    glbJson = h.json;
    metadata = h.json ? extractGLTFMetadata(h.json, { formatLabel: 'GLB (glTF 2.0)' }) : { format: 'GLB', error: h.jsonError || 'Không đọc được chunk JSON.' };
  } else if (det.format === 'gltf') {
    try { glbJson = JSON.parse(new TextDecoder().decode(bytes)); metadata = extractGLTFMetadata(glbJson, { formatLabel: 'glTF JSON' }); }
    catch (e) { metadata = { format: 'glTF JSON', error: 'JSON parse lỗi: ' + e.message }; }
  } else if (det.format === 'fbx-binary' || det.format === 'fbx-text') {
    metadata = extractFBXMetadata(bytes, { name: file.name });
  } else if (det.format === 'obj') {
    metadata = extractOBJMetadata(new TextDecoder().decode(bytes));
  } else if (det.format === 'stl-ascii' || det.format === 'stl-binary') {
    metadata = extractSTLMetadata(bytes, det.format);
  } else {
    metadata = { format: 'Không nhận diện được', error: det.detail + ' Model Metadata chỉ nhận GLB / glTF / FBX / OBJ / STL.' };
  }
  lastReport = buildMetadataReport(file, sha, det, metadata);
  lastFile = file;
  // Viewport: chỉ GLB/FBX load được qua loader chung; OBJ/STL qua loader riêng.
  try {
    if (!viewer) {
      const { Viewer } = await import('./viewer.js');
      viewer = new Viewer($('viewport'));
    }
    const { loadCharacterFile } = await import('./import.js');
    if (/\.(glb|gltf|fbx)$/i.test(file.name)) {
      const { object } = await loadCharacterFile(file);
      viewer.setObject(object);
      hideEmptyState();
    } else if (/\.obj$/i.test(file.name)) {
      const THREE = await import('three');
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const obj = new OBJLoader().parse(new TextDecoder().decode(bytes));
      viewer.setObject(obj);
      hideEmptyState();
    } else if (/\.stl$/i.test(file.name)) {
      const THREE = await import('three');
      const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
      const geo = new STLLoader().parse(buf);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8fb8ff }));
      viewer.setObject(mesh);
      hideEmptyState();
    }
  } catch (e) {
    toast('Không xem trước được trong viewport: ' + e.message + ' — metadata bên phải vẫn đầy đủ.');
  }
  const st = $('char-status');
  st.textContent = file.name + ' — đã đọc metadata';
  st.className = 'status ok';
  const m = metadata;
  const kv = (k, v) => `<tr><td>${k}</td><td>${v === null || v === undefined ? '<span class="muted">—</span>' : esc(String(v))}</td></tr>`;
  let html = `<p><b>${esc(file.name)}</b> — ${formatBytes(file.size)} · ${esc(det.formatLabel || det.format)}</p>
    <p>SHA-256: <code>${sha || 'không tính được — trình duyệt cần HTTPS/localhost để dùng WebCrypto (MD5 không có sẵn trong WebCrypto nên tool chỉ dùng SHA-256).'}</code></p>`;
  if (m.error) {
    html += `<p style="color:var(--bad)">${esc(m.error)}</p>`;
  } else if (m.counts) {
    html += `<table class="check-table"><tbody>
      ${kv('Định dạng', m.format)}${kv('Phiên bản', m.version)}${kv('Generator', m.generator)}${kv('Copyright', m.copyright)}
      ${kv('Scenes / Nodes', m.counts.scenes + ' / ' + m.counts.nodes)}${kv('Meshes', m.counts.meshes)}${kv('Materials', m.counts.materials)}
      ${kv('Textures / Images', m.counts.textures + ' / ' + m.counts.images)}${kv('Animations', m.counts.animations)}
      ${kv('Skins / Joints', m.counts.skins + ' / ' + m.counts.joints)}${kv('Accessors / BufferViews', m.counts.accessors + ' / ' + m.counts.bufferViews)}
      ${kv('Extensions đã dùng', m.extensionsUsed.length ? m.extensionsUsed.join(', ') : '—')}
      ${kv('Extensions bắt buộc', m.extensionsRequired.length ? m.extensionsRequired.join(', ') : '—')}
      ${kv('Node mồ côi', m.orphanNodeIndices.length ? m.orphanNodeIndices.join(', ') : 'không có')}
      ${kv('Đã rig (skinned)', m.isSkinned ? 'Có — các tool chỉ xử lý hình học, không giữ skin/binding khi xuất.' : 'Không')}
    </tbody></table>`;
    if (m.extras) html += `<p>Extras (asset): <code>${esc(JSON.stringify(m.extras))}</code></p>`;
    html += `<h3>Cây node</h3><div id="meta-tree">${renderTree(m.nodeTree)}</div>`;
    if (m.animations.length) html += `<h3>Animations</h3><p>${m.animations.map((a) => esc(a.name) + ' (' + a.channels + ' channels)').join(', ')}</p>`;
    if (m.images.length) html += `<h3>Images</h3><p>${m.images.map((im) => esc(im.name) + (im.mimeType ? ' · ' + im.mimeType : '')).join(', ')}</p>`;
  } else {
    html += `<table class="check-table"><tbody>${kv('Định dạng', m.format)}${kv('Phiên bản', m.version)}${kv('Generator', m.generator || null)}${Object.entries(m.counts || {}).map(([k, v]) => kv(k, v)).join('')}</tbody></table>`;
    if (m.note) html += `<p class="muted">${esc(m.note)}</p>`;
  }
  $('meta-results').innerHTML = html;
  $('btn-export').disabled = false;
  setStep(1);
  toast('Đã đọc metadata xong.');
}
function downloadReport() {
  if (!lastReport || !lastFile) return;
  const blob = new Blob([JSON.stringify(lastReport, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = lastFile.name.replace(/\.[^.]+$/, '') + '-metadata.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  setStep(2);
}
function init() {
  $('btn-what').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-help').addEventListener('click', () => $('what-box').classList.toggle('open'));
  $('btn-import').addEventListener('click', () => $('file-input').click());
  $('btn-import2').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (e) => handleFile(e.target.files[0]));
  $('btn-export').addEventListener('click', downloadReport);
  const rb = $('btn-reset-view');
  if (rb) rb.addEventListener('click', () => { if (viewer) viewer.resetCamera(); });
  // vp từng không được khai báo -> init throw 'vp is not defined' sau
  // khi đã gắn nút, setStep(0) không chạy; guard null để kéo-thả chỉ
  // gắn khi viewport tồn tại.
  const vp = $('viewport');
  if (vp) {
    ['dragenter', 'dragover'].forEach((ev) => vp.addEventListener(ev, (e) => { e.preventDefault(); }));
    vp.addEventListener('drop', (e) => { e.preventDefault(); handleFile(e.dataTransfer.files[0]); });
  }
  setStep(0);
}
if (typeof document !== 'undefined') init();
