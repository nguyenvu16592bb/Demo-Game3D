// model-optimizer-app.js — Model Optimizer (browser UI; pure helpers
// below run under plain Node and are unit-tested by test/test-round5c.js).
// Flow: 1. Import GLB/glTF/FBX/OBJ/STL · 2. Chọn mức tối ưu ·
// 3. Áp dụng tối ưu · 4. Xuất GLB. Mọi xử lý chạy local trong trình
// duyệt, không tải lên.
//
// Tối ưu gồm: decimate (edge-collapse), gộp mesh (tùy chọn), quantize
// tọa độ (tùy chọn), prune mesh rỗng (tùy chọn).
//
// GHI RÕ — decimation ở đây là edge-collapse gần đúng (js/lod.js: gộp
// cạnh ngắn nhất trước, không dùng quadric error metric), KHÔNG phải
// QuadriFlow / Quadric Edge Collapse chuyên nghiệp: chi tiết mỏng
// (ngón tay, viền áo choàng) có thể mềm đi nhanh hơn. Hãy so sánh
// Bản gốc / Đã tối ưu trong viewport trước khi xuất.
// File đã rig được CHẤP NHẬN (chỉ xử lý hình học); file xuất là GLB
// tĩnh — skin và bộ xương KHÔNG được giữ lại.
import { decimate, estimateGLBSize } from './lod.js';
import { formatBytes, pctReduction, countTriangles } from './glb-converter-app.js';

export { decimate, estimateGLBSize, formatBytes, pctReduction, countTriangles };
export const MAX_BYTES = 100 * 1024 * 1024;

// Gộp nhiều mesh phẳng thành 1 mesh: nối positions, dời indices theo
// offset đỉnh. Mesh không có indices được xem là non-indexed (tuần tự).
// normals/uvs chỉ gộp khi MỌI mesh đều có (không bịa dữ liệu thiếu).
export function mergeMeshes(meshes) {
  let verts = 0, tris = 0;
  let hasN = meshes.length > 0, hasUV = meshes.length > 0;
  for (const m of meshes) {
    const n = Math.floor(m.positions.length / 3);
    verts += n;
    tris += Math.floor((m.indices ? m.indices.length : n) / 3);
    if (!m.normals) hasN = false;
    if (!m.uvs) hasUV = false;
  }
  const positions = new Float32Array(verts * 3);
  const indices = new Uint32Array(tris * 3);
  const normals = hasN ? new Float32Array(verts * 3) : null;
  const uvs = hasUV ? new Float32Array(verts * 2) : null;
  let vOff = 0, iOff = 0;
  for (const m of meshes) {
    const n = Math.floor(m.positions.length / 3);
    positions.set(m.positions.subarray(0, n * 3), vOff * 3);
    if (normals) normals.set(m.normals.subarray(0, n * 3), vOff * 3);
    if (uvs) uvs.set(m.uvs.subarray(0, n * 2), vOff * 2);
    const idx = m.indices;
    if (idx) {
      for (let i = 0; i < idx.length; i++) indices[iOff + i] = idx[i] + vOff;
      iOff += idx.length;
    } else {
      for (let i = 0; i < n; i++) indices[iOff + i] = vOff + i;
      iOff += n;
    }
    vOff += n;
  }
  return { name: 'merged', positions, indices, normals, uvs };
}

// Làm tròn tọa độ về `decimals` chữ số thập phân (quantize). decimals
// null/undefined = giữ nguyên (trả về bản sao).
export function quantizePositions(positions, decimals) {
  const out = new Float32Array(positions);
  if (decimals === null || decimals === undefined) return out;
  const f = 10 ** decimals;
  for (let i = 0; i < out.length; i++) out[i] = Math.round(out[i] * f) / f;
  return out;
}

// Thống kê trước/sau từ số tam giác + đỉnh + bytes ước tính.
export function optimizeStats(before, after) {
  return {
    trisBefore: before.tris, trisAfter: after.tris,
    vertsBefore: before.verts, vertsAfter: after.verts,
    bytesBefore: before.bytes, bytesAfter: after.bytes,
    trisReductionPct: pctReduction(before.tris, after.tris),
    bytesReductionPct: pctReduction(before.bytes, after.bytes),
  };
}

export function extOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

// ---------- browser app (dynamic three.js imports only) ----------
const $ = (id) => document.getElementById(id);

let THREE = null, GLTFExporter = null, Viewer = null;
let viewer = null;
let originalObj = null;
let optimizedObj = null;
let fileName = '';
let fileBytes = 0;
let isSkinnedFile = false;
let applied = false;

function toast(msg) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 4000);
}
function setStatus(text, ok) {
  const el = $('char-status'); if (!el) return;
  el.textContent = text;
  el.classList.toggle('ok', !!ok);
  el.classList.toggle('bad', !ok);
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: nhập một mô hình (GLB / glTF / FBX / OBJ / STL).',
    'Tiếp theo: chỉnh mức tối ưu rồi bấm “Áp dụng tối ưu”.',
    'Tiếp theo: so sánh Bản gốc / Đã tối ưu, rồi xuất GLB.',
    'Xong — GLB đã tối ưu sẵn sàng để tải xuống.',
  ][n] || '';
}

function meshStats(root) {
  let tris = 0, verts = 0, meshes = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (!g || !g.attributes.position) return;
    meshes++;
    verts += g.attributes.position.count;
    tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
  });
  return { tris, verts, meshes };
}

function geometryToInput(geo) {
  const posAttr = geo.attributes.position;
  if (!posAttr || posAttr.isInterleavedBufferAttribute) return null;
  const attributes = {};
  for (const [name, attr] of Object.entries(geo.attributes)) {
    if (name === 'position' || attr.isInterleavedBufferAttribute) continue;
    attributes[name] = { array: attr.array, itemSize: attr.itemSize };
  }
  return {
    positions: new Float32Array(posAttr.array),
    indices: geo.index ? new Uint32Array(geo.index.array) : null,
    attributes,
  };
}

function buildGeometryFromDecimated(lv) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(lv.positions, 3));
  if (lv.indices.length) geo.setIndex(new THREE.BufferAttribute(lv.indices, 1));
  for (const [name, attr] of Object.entries(lv.attributes)) {
    const Ctor = name === 'skinIndex' ? THREE.Uint16BufferAttribute : THREE.BufferAttribute;
    geo.setAttribute(name, new Ctor(attr.array, attr.itemSize));
  }
  return geo;
}

async function loadModel(file) {
  const buf = await file.arrayBuffer();
  const ext = extOf(file.name);
  if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const res = await new GLTFLoader().parseAsync(buf, '');
    return res.scene;
  }
  if (ext === 'fbx') {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    return new FBXLoader().parse(buf, '');
  }
  if (ext === 'obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    const text = new TextDecoder().decode(new Uint8Array(buf));
    return new OBJLoader().parse(text);
  }
  if (ext === 'stl') {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    const geo = new STLLoader().parse(buf);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x9aa0ae }));
    mesh.name = file.name.replace(/\.stl$/i, '');
    const group = new THREE.Group();
    group.add(mesh);
    return group;
  }
  throw new Error('Định dạng không hỗ trợ: chỉ nhận .glb / .gltf / .fbx / .obj / .stl.');
}

async function onImport(file) {
  if (!file) return;
  if (!/^\.(glb|gltf|fbx|obj|stl)$/i.test('.' + extOf(file.name))) { toast('Chỉ nhận GLB / glTF / FBX / OBJ / STL.'); return; }
  if (file.size > MAX_BYTES) { toast(`File vượt giới hạn 100 MB (${formatBytes(file.size)}).`); return; }
  try {
    setStatus('Đang tải…', false);
    originalObj = await loadModel(file);
    fileName = file.name;
    fileBytes = file.size;
    optimizedObj = null; applied = false; isSkinnedFile = false;
    originalObj.traverse((o) => { if (o.isSkinnedMesh) isSkinnedFile = true; });
    viewer.setObject(originalObj);
    const empty = $('empty-state'); if (empty) empty.style.display = 'none';
    const st = meshStats(originalObj);
    setStatus(`Đã tải: ${file.name} · ${st.tris.toLocaleString('vi-VN')} tris`, true);
    $('btn-apply').disabled = false;
    $('btn-export').disabled = true;
    $('btn-export').textContent = isSkinnedFile ? 'Xuất GLB tĩnh đã tối ưu' : 'Xuất GLB đã tối ưu';
    renderResults(null);
    setStep(1);
    toast('Đã tải mô hình — chỉnh mức tối ưu rồi bấm “Áp dụng tối ưu”.');
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast('Không đọc được file: ' + e.message);
  }
}

function renderResults(stats) {
  const el = $('opt-results');
  if (!el || !originalObj) return;
  const before = meshStats(originalObj);
  let html = `
    ${isSkinnedFile ? '<p class="warn">File đã rig (skinned): chỉ xử lý hình học. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.</p>' : ''}
    <h3>Mô hình gốc</h3>
    <p>${fileName} · ${formatBytes(fileBytes)} · ${before.meshes} mesh · ${before.tris.toLocaleString('vi-VN')} tam giác · ${before.verts.toLocaleString('vi-VN')} đỉnh</p>
    <p class="warn">Decimation là edge-collapse gần đúng (gộp cạnh ngắn nhất, không dùng quadric metric) — KHÔNG phải QuadriFlow. Chi tiết mỏng có thể mềm đi; hãy so sánh trong viewport trước khi xuất.</p>`;
  if (stats) {
    html += `
    <h3>Trước / Sau tối ưu</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse">
      <tr><th align="left"></th><th align="left">Trước</th><th align="left">Sau</th><th align="left">Giảm</th></tr>
      <tr><td>Tam giác</td><td>${stats.trisBefore.toLocaleString('vi-VN')}</td><td>${stats.trisAfter.toLocaleString('vi-VN')}</td><td>−${stats.trisReductionPct.toFixed(1)}%</td></tr>
      <tr><td>Đỉnh</td><td>${stats.vertsBefore.toLocaleString('vi-VN')}</td><td>${stats.vertsAfter.toLocaleString('vi-VN')}</td><td>−${pctReduction(stats.vertsBefore, stats.vertsAfter).toFixed(1)}%</td></tr>
      <tr><td>Dung lượng (ước tính*)</td><td>${formatBytes(stats.bytesBefore)}</td><td>${formatBytes(stats.bytesAfter)}</td><td>−${stats.bytesReductionPct.toFixed(1)}%</td></tr>
    </table>
    <p class="muted">*Ước tính từ số tam giác/đỉnh (vị trí + pháp tuyến + UV + chỉ số); dung lượng file xuất thật đo sau khi xuất.</p>`;
  } else {
    html += '<p class="muted">Chưa áp dụng tối ưu — bảng trước/sau sẽ hiện ở đây.</p>';
  }
  el.innerHTML = html;
}

async function onApply() {
  if (!originalObj) return;
  const keepPct = parseInt($('opt-keep').value, 10) || 50;
  const keep = keepPct / 100;
  const doMerge = $('opt-merge').checked;
  const quantSel = $('sel-quantize').value;
  const decimals = quantSel === 'off' ? null : parseInt(quantSel, 10);
  const doPrune = $('opt-prune').checked;
  $('btn-apply').disabled = true;
  toast('Đang tối ưu trong trình duyệt…');
  await new Promise((r) => setTimeout(r, 30));
  try {
    const { clone } = await import('three/addons/utils/SkeletonUtils.js');
    const work = clone(originalObj);
    const before = meshStats(originalObj);
    // 1) Decimate từng mesh.
    work.traverse((o) => {
      if (!o.isMesh) return;
      const input = geometryToInput(o.geometry);
      if (!input) return;
      const target = Math.max(4, Math.round(Math.floor((input.indices ? input.indices.length : input.positions.length) / 3) * keep));
      const d = decimate(input.positions, input.indices, target, { attributes: input.attributes });
      let positions = d.positions;
      if (decimals !== null) positions = quantizePositions(positions, decimals);
      const lv = { ...d, positions };
      o.geometry.dispose();
      o.geometry = buildGeometryFromDecimated(lv);
    });
    // 2) Prune: bỏ mesh rỗng (0 tam giác) sau khi decimate.
    if (doPrune) {
      const empty = [];
      work.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry;
        const tris = g && g.attributes.position ? Math.round((g.index ? g.index.count : g.attributes.position.count) / 3) : 0;
        if (tris === 0) empty.push(o);
      });
      for (const o of empty) if (o.parent) o.parent.remove(o);
    }
    // 3) Merge: gộp các mesh còn lại thành 1 mesh (mất tên mesh riêng).
    let finalObj = work;
    if (doMerge) {
      const parts = [];
      let material = null;
      work.traverse((o) => {
        if (!o.isMesh) return;
        const input = geometryToInput(o.geometry);
        if (!input) return;
        parts.push({ ...input, name: o.name || 'mesh' });
        if (!material && o.material) material = o.material;
      });
      if (parts.length > 1) {
        const merged = mergeMeshes(parts.map((p) => ({
          name: p.name, positions: p.positions, indices: p.indices,
          normals: p.attributes.normal ? p.attributes.normal.array : null,
          uvs: p.attributes.uv ? p.attributes.uv.array : null,
        })));
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(merged.positions, 3));
        if (merged.indices.length) geo.setIndex(new THREE.BufferAttribute(merged.indices, 1));
        if (merged.normals) geo.setAttribute('normal', new THREE.BufferAttribute(merged.normals, 3));
        if (merged.uvs) geo.setAttribute('uv', new THREE.BufferAttribute(merged.uvs, 2));
        const group = new THREE.Group();
        group.add(new THREE.Mesh(geo, material || new THREE.MeshStandardMaterial({ color: 0x9aa0ae })));
        finalObj = group;
      }
    }
    optimizedObj = finalObj;
    applied = true;
    const after = meshStats(optimizedObj);
    const stats = optimizeStats(
      { tris: before.tris, verts: before.verts, bytes: estimateGLBSize({ triangles: before.tris, vertices: before.verts }) },
      { tris: after.tris, verts: after.verts, bytes: estimateGLBSize({ triangles: after.tris, vertices: after.verts }) },
    );
    renderResults(stats);
    $('btn-orig').disabled = false;
    $('btn-opt').disabled = false;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    $('btn-export').disabled = false;
    viewer.setObject(optimizedObj);
    setStep(2);
    toast(`Đã tối ưu: ${before.tris.toLocaleString('vi-VN')} → ${after.tris.toLocaleString('vi-VN')} tris (−${stats.trisReductionPct.toFixed(1)}%).`);
  } catch (e) {
    console.error(e);
    toast('Tối ưu thất bại: ' + e.message);
  } finally {
    $('btn-apply').disabled = false;
  }
}

async function onExport() {
  if (!optimizedObj || !applied) return;
  try {
    $('btn-export').disabled = true;
    toast('Đang xuất GLB…');
    let toExport = optimizedObj;
    if (isSkinnedFile) {
      const { stripSkinToStatic } = await import('./static-export.js');
      toExport = stripSkinToStatic(optimizedObj);
    }
    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(toExport, { binary: true });
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName.replace(/\.[A-Za-z0-9]+$/, '') + (isSkinnedFile ? '-optimized-static.glb' : '-optimized.glb');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStep(3);
    toast(`Đã xuất ${a.download} (${formatBytes(blob.size)}).`);
  } catch (e) {
    console.error(e);
    toast('Xuất GLB thất bại: ' + e.message);
  } finally {
    $('btn-export').disabled = false;
  }
}

async function init() {
  THREE = await import('three');
  ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
  ({ Viewer } = await import('./viewer.js'));
  viewer = new Viewer($('viewport'));
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => { const d = $('flow-dialog'); if (d) d.showModal(); };
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('btn-upload').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => { onImport(e.target.files[0]); e.target.value = ''; });
  $('btn-apply').onclick = onApply;
  $('btn-export').onclick = onExport;
  $('opt-keep').addEventListener('input', (e) => { $('opt-keep-val').textContent = `${e.target.value}%`; });
  $('btn-orig').onclick = () => {
    if (!originalObj) return;
    $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on');
    viewer.setObject(originalObj);
  };
  $('btn-opt').onclick = () => {
    if (!optimizedObj) return;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    viewer.setObject(optimizedObj);
  };
  $('opt-wire').addEventListener('change', (e) => viewer.setDisplayMode(e.target.checked ? 'wireframe' : 'material'));
  $('btn-reset-view').onclick = () => viewer.resetCamera();
  setStep(0);
}

if (typeof document !== 'undefined') {
  init().catch((e) => { console.error(e); const t = $('toast'); if (t) { t.textContent = 'Không tải được three.js (cần mạng để lấy CDN).'; t.classList.add('show'); } });
}
