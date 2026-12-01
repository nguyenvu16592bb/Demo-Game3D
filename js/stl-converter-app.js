// stl-converter-app.js — STL Converter (browser UI; pure helpers below
// run under plain Node and are unit-tested by test/test-round5c.js).
// Flow: 1. Import STL (ASCII hoặc binary) · 2. Chọn định dạng đích ·
// 3. Chuyển đổi · 4. Tải xuống. Mọi xử lý chạy local trong trình duyệt.
//
// Đích: GLB, glTF tách (.gltf + .bin), OBJ.
// STL -> FBX: KHÔNG hỗ trợ (không có FBX writer trong trình duyệt) —
// nút FBX bị vô hiệu kèm giải thích, không bịa nút giả.
// Honest limits: STL chỉ có hình học (không màu, không UV, không tên
// mesh, không animation/skin) nên file xuất cũng chỉ có hình học;
// pháp tuyến STL được tính lại từ mặt tam giác khi xuất OBJ/GLB.
import { formatBytes, extOf, replaceExt, buildOBJ, countTriangles } from './glb-converter-app.js';

export { formatBytes, extOf, replaceExt, countTriangles };

export const STL_TARGETS = [
  { id: 'glb', label: 'GLB (.glb)', supported: true, note: 'Đóng gói bằng GLTFExporter.' },
  { id: 'gltf', label: 'glTF tách (.gltf + .bin)', supported: true, note: 'Xuất JSON + BIN riêng.' },
  { id: 'obj', label: 'OBJ (.obj)', supported: true, note: 'Lưới tĩnh — có pháp tuyến tính từ mặt.' },
  { id: 'fbx', label: 'FBX (.fbx)', supported: false, note: 'KHÔNG hỗ trợ: không có FBX writer trong trình duyệt.' },
];

export function targetById(id) {
  return STL_TARGETS.find((t) => t.id === id) || null;
}

// Parse STL (ASCII hoặc binary) thành mesh phẳng thuần túy.
// Trả về { format: 'ascii'|'binary', positions: Float32Array (3N),
//   indices: Uint32Array (3T, tuần tự), triangles, solidName }.
// Binary: 80-byte header + uint32 số tris + 50 byte/tri (normal f32x3,
// 3 đỉnh f32x3, uint16 attribute). ASCII: dòng "solid ... / facet
// normal ... / vertex ... / endsolid ...".
export function parseSTL(buf) {
  const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf)
    : buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes.length < 84) {
    // File quá ngắn cho binary -> thử ASCII.
    return parseSTLAscii(new TextDecoder().decode(bytes));
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 5)).toLowerCase();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = dv.getUint32(80, true);
  const isBinarySize = bytes.length === 84 + triCount * 50;
  if (head === 'solid' && !isBinarySize) return parseSTLAscii(new TextDecoder().decode(bytes));
  if (triCount < 0 || triCount > 10_000_000) throw new Error('Số tam giác STL không hợp lệ.');
  if (!isBinarySize) throw new Error('File STL không khớp định dạng binary (độ dài file sai) cũng không phải ASCII.');
  const positions = new Float32Array(triCount * 9);
  for (let t = 0; t < triCount; t++) {
    const o = 84 + t * 50;
    for (let k = 0; k < 3; k++) {
      positions[t * 9 + k * 3] = dv.getFloat32(o + 12 + k * 12, true);
      positions[t * 9 + k * 3 + 1] = dv.getFloat32(o + 16 + k * 12, true);
      positions[t * 9 + k * 3 + 2] = dv.getFloat32(o + 20 + k * 12, true);
    }
  }
  const indices = new Uint32Array(triCount * 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return { format: 'binary', positions, indices, triangles: triCount, solidName: '' };
}

export function parseSTLAscii(text) {
  const positions = [];
  let solidName = '';
  let inSolid = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.toLowerCase().startsWith('solid')) {
      inSolid = true;
      solidName = line.slice(5).trim();
      continue;
    }
    if (line.toLowerCase().startsWith('endsolid')) { inSolid = false; continue; }
    if (line.toLowerCase().startsWith('vertex')) {
      const parts = line.split(/\s+/);
      if (parts.length < 4) throw new Error('Dòng vertex STL ASCII thiếu tọa độ: ' + line);
      positions.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
    }
  }
  if (!inSolid && positions.length === 0 && !/solid/i.test(text)) {
    throw new Error('Không phải file STL ASCII (thiếu từ khóa solid/vertex).');
  }
  if (positions.length % 9 !== 0) throw new Error(`STL ASCII: số tọa độ đỉnh (${positions.length}) không chia hết cho 9 (mỗi tam giác 3 đỉnh).`);
  const tris = positions.length / 9;
  const indices = new Uint32Array(tris * 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return { format: 'ascii', positions: new Float32Array(positions), indices, triangles: tris, solidName };
}

// ---------- browser app (dynamic three.js imports only) ----------
const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024;

let THREE = null, GLTFExporter = null, Viewer = null;
let viewer = null;
let originalObj = null;
let parsed = null;
let fileName = '';
let chosenTarget = 'glb';
let converted = null;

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
    'Tiếp theo: nhập một file STL (ASCII hoặc binary).',
    'Tiếp theo: chọn định dạng đích rồi bấm “Chuyển đổi”.',
    'Tiếp theo: bấm “Tải xuống” để lấy file đã chuyển.',
    'Xong — file đã chuyển sẵn sàng để tải xuống.',
  ][n] || '';
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function renderResults() {
  const el = $('conv-results');
  if (!el || !parsed) return;
  const rows = STL_TARGETS.map((t) => `<tr><td>${t.label}</td><td>${t.supported ? 'Hỗ trợ' : '<span class="warn">Không hỗ trợ</span>'}</td><td>${t.note}</td></tr>`).join('');
  el.innerHTML = `
    <h3>File nguồn</h3>
    <p>${fileName} · STL ${parsed.format === 'binary' ? 'nhị phân' : 'ASCII'}${parsed.solidName ? ` · solid “${parsed.solidName}”` : ''} · ${parsed.triangles.toLocaleString('vi-VN')} tam giác · ${(parsed.positions.length / 3).toLocaleString('vi-VN')} đỉnh (chưa gộp đỉnh trùng — STL lưu từng tam giác riêng)</p>
    <h3>Định dạng đích</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Đích</th><th align="left">Trạng thái</th><th align="left">Ghi chú</th></tr>${rows}</table>
    <p class="muted">STL chỉ có hình học nên file xuất cũng chỉ có hình học (không màu, không UV, không animation).</p>
    <div id="conv-out"></div>`;
}

async function onImport(file) {
  if (!file) return;
  if (extOf(file.name) !== 'stl') { toast('STL Converter chỉ nhận file .stl.'); return; }
  if (file.size > MAX_BYTES) { toast(`File vượt giới hạn 100 MB (${formatBytes(file.size)}).`); return; }
  try {
    setStatus('Đang tải…', false);
    const buf = await file.arrayBuffer();
    parsed = parseSTL(buf);
    fileName = file.name;
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    const geo = new STLLoader().parse(buf);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x9aa0ae }));
    mesh.name = fileName.replace(/\.stl$/i, '');
    const group = new THREE.Group();
    group.add(mesh);
    originalObj = group;
    viewer.setObject(originalObj);
    const empty = $('empty-state'); if (empty) empty.style.display = 'none';
    setStatus(`Đã tải: ${file.name} · STL ${parsed.format} · ${parsed.triangles.toLocaleString('vi-VN')} tris`, true);
    $('btn-convert').disabled = false;
    converted = null;
    $('btn-download').disabled = true;
    renderResults();
    setStep(1);
    toast('Đã tải STL — chọn định dạng đích rồi bấm “Chuyển đổi”.');
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast('Không đọc được STL: ' + e.message);
  }
}

async function onConvert() {
  if (!originalObj || !parsed) return;
  const t = targetById(chosenTarget);
  if (!t || !t.supported) { toast('Định dạng đích này không hỗ trợ.'); return; }
  const out = $('conv-out');
  const base = fileName.replace(/\.stl$/i, '');
  try {
    $('btn-convert').disabled = true;
    toast('Đang chuyển đổi trong trình duyệt…');
    if (chosenTarget === 'glb') {
      const result = await new GLTFExporter().parseAsync(originalObj, { binary: true });
      converted = [{ blob: new Blob([result], { type: 'model/gltf-binary' }), name: base + '.glb' }];
      if (out) out.innerHTML = `<p>Đã chuyển sang GLB: <b>${base}.glb</b> (${formatBytes(result.byteLength)}).</p>`;
    } else if (chosenTarget === 'gltf') {
      const result = await new GLTFExporter().parseAsync(originalObj, { binary: false });
      const dataUri = result.buffers && result.buffers[0] && result.buffers[0].uri;
      if (dataUri && dataUri.startsWith('data:')) {
        const raw = Uint8Array.from(atob(dataUri.split(',')[1]), (c) => c.charCodeAt(0));
        const json = JSON.parse(JSON.stringify(result));
        json.buffers = [{ byteLength: raw.length, uri: base + '.bin' }];
        converted = [
          { blob: new Blob([JSON.stringify(json, null, 2)], { type: 'model/gltf+json' }), name: base + '.gltf' },
          { blob: new Blob([raw], { type: 'application/octet-stream' }), name: base + '.bin' },
        ];
        if (out) out.innerHTML = `<p>Đã chuyển sang glTF tách: <b>${base}.gltf</b> + <b>${base}.bin</b> (${formatBytes(raw.length)}). Tải cả hai file, để cùng thư mục khi mở lại.</p>`;
      } else {
        const text = JSON.stringify(result, null, 2);
        converted = [{ blob: new Blob([text], { type: 'model/gltf+json' }), name: base + '.gltf' }];
        if (out) out.innerHTML = `<p>Đã chuyển sang glTF: <b>${base}.gltf</b> (${formatBytes(text.length)}).</p>`;
      }
    } else if (chosenTarget === 'obj') {
      const text = buildOBJ([{ name: base, positions: parsed.positions, indices: parsed.indices }]);
      converted = [{ blob: new Blob([text], { type: 'text/plain' }), name: base + '.obj' }];
      if (out) out.innerHTML = `<p>Đã chuyển sang OBJ: <b>${base}.obj</b> (${formatBytes(text.length)}, ${parsed.triangles.toLocaleString('vi-VN')} tam giác).</p>`;
    }
    $('btn-download').disabled = false;
    setStep(2);
    toast('Đã chuyển đổi xong — bấm “Tải xuống”.');
  } catch (e) {
    console.error(e);
    toast('Chuyển đổi thất bại: ' + e.message);
  } finally {
    $('btn-convert').disabled = false;
  }
}

async function init() {
  // Gắn listener nhập file NGAY, trước mọi dynamic import (mẫu nhóm C,
  // FULLSITE-RETEST): import three.js mất nhiều giây — file chọn trước
  // lúc đó mất im lặng vì change không fire lại (đo thật ở đợt quét:
  // STL chỉ OK sau retry settle 12 s). File chọn sớm xếp hàng + báo
  // "Đang nhập…" ngay, xử lý khi app sẵn sàng. Chỉ 1 listener change
  // duy nhất.
  let appReady = false;
  let queuedFile = null;
  const handlePicked = (file) => {
    if (!file) return;
    if (extOf(file.name) !== 'stl') {
      // File sai định dạng: báo rõ ngay, không xếp hàng, không im lặng.
      toast('STL Converter chỉ nhận file .stl.');
      return;
    }
    if (!appReady) {
      queuedFile = file;
      setStatus(`Đang nhập ${file.name}…`, false);
      return;
    }
    onImport(file);
  };
  const fi = $('file-input');
  if (fi) fi.addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; handlePicked(f); });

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
  document.querySelectorAll('input[name="target"]').forEach((r) => {
    r.addEventListener('change', () => { chosenTarget = r.value; if (parsed) renderResults(); });
  });
  $('btn-convert').onclick = onConvert;
  $('btn-download').onclick = () => {
    if (!converted) return;
    converted.forEach((f, i) => setTimeout(() => download(f.blob, f.name), i * 400));
    setStep(3);
    toast('Đang tải xuống…');
  };
  $('btn-reset-view').onclick = () => viewer.resetCamera();
  setStep(0);
  // App đã sẵn sàng: xử lý file chọn sớm (đã xếp hàng), hoặc file đã chọn
  // trước cả khi module này nạp xong — change đã mất nhưng input vẫn giữ
  // file, không để im lặng.
  appReady = true;
  if (queuedFile) { const f = queuedFile; queuedFile = null; onImport(f); }
  else if (fi && fi.files && fi.files.length) { const f = fi.files[0]; fi.value = ''; handlePicked(f); }
}

if (typeof document !== 'undefined') {
  init().catch((e) => { console.error(e); const t = $('toast'); if (t) { t.textContent = 'Không tải được three.js (cần mạng để lấy CDN).'; t.classList.add('show'); } });
}
