// obj-converter-app.js — OBJ Converter (browser UI; pure helpers below
// run under plain Node and are unit-tested by test/test-round5c.js).
// Flow: 1. Import OBJ (+MTL tùy chọn) · 2. Chọn định dạng đích ·
// 3. Chuyển đổi · 4. Tải xuống. Mọi xử lý chạy local trong trình duyệt.
//
// Đích: GLB, glTF tách (.gltf + .bin), STL (binary/ASCII).
// OBJ -> FBX: KHÔNG hỗ trợ (không có FBX writer trong trình duyệt) —
// nút FBX bị vô hiệu kèm giải thích, không bịa nút giả.
// Honest limits: OBJ không có animation/skin/skeleton nên file xuất
// cũng không có; material MTL chỉ giữ màu cơ bản (map_Kd -> map),
// PBR (roughness/metalness) không có trong MTL nên không giữ được.
import { formatBytes, pctReduction, extOf, replaceExt, buildSTLBinary, buildSTLText, countTriangles } from './glb-converter-app.js';

export { formatBytes, pctReduction, extOf, replaceExt, countTriangles };

export const OBJ_TARGETS = [
  { id: 'glb', label: 'GLB (.glb)', supported: true, note: 'Đóng gói bằng GLTFExporter.' },
  { id: 'gltf', label: 'glTF tách (.gltf + .bin)', supported: true, note: 'Xuất JSON + BIN riêng.' },
  { id: 'stl', label: 'STL (.stl)', supported: true, note: 'Lưới tĩnh — chỉ hình học, không màu, không UV.' },
  { id: 'fbx', label: 'FBX (.fbx)', supported: false, note: 'KHÔNG hỗ trợ: không có FBX writer trong trình duyệt.' },
];

export function targetById(id) {
  return OBJ_TARGETS.find((t) => t.id === id) || null;
}

// Đếm nhanh nội dung file OBJ text (không cần three.js): dùng để đo
// file nguồn trong UI và để unit test. `f` đếm theo mặt (dòng f),
// kể cả mặt n-gon (1 dòng f = 1 mặt, dù fan-triangulate ra nhiều tris).
export function parseOBJStats(text) {
  let vertices = 0, texcoords = 0, normals = 0, faces = 0, objects = 0;
  const materials = new Set();
  let tris = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [head, ...rest] = line.split(/\s+/);
    if (head === 'v') vertices++;
    else if (head === 'vt') texcoords++;
    else if (head === 'vn') normals++;
    else if (head === 'f') { faces++; tris += Math.max(0, rest.length - 2); }
    else if (head === 'o' || head === 'g') objects++;
    else if (head === 'usemtl' && rest[0]) materials.add(rest[0]);
  }
  return { vertices, texcoords, normals, faces, tris, objects, materials: [...materials] };
}

// ---------- browser app (dynamic three.js imports only) ----------
const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024;

let GLTFExporter = null;
let Viewer = null;
let viewer = null;
let originalObj = null;
let fileName = '';
let fileStats = null;
let chosenTarget = 'glb';
let converted = null; // [{blob, name}]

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
    'Tiếp theo: nhập một file OBJ (kèm MTL nếu có).',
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
function meshesFromObject(root) {
  const meshes = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (!g || !g.attributes.position) return;
    meshes.push({
      name: (o.name || 'mesh').replace(/[^\w\-]+/g, '_'),
      positions: g.attributes.position.array,
      indices: g.index ? g.index.array : null,
      normals: g.attributes.normal ? g.attributes.normal.array : null,
      uvs: g.attributes.uv ? g.attributes.uv.array : null,
    });
  });
  return meshes;
}

function renderResults() {
  const el = $('conv-results');
  if (!el || !originalObj || !fileStats) return;
  const meshes = meshesFromObject(originalObj);
  const rows = OBJ_TARGETS.map((t) => `<tr><td>${t.label}</td><td>${t.supported ? 'Hỗ trợ' : '<span class="warn">Không hỗ trợ</span>'}</td><td>${t.note}</td></tr>`).join('');
  el.innerHTML = `
    <h3>File nguồn</h3>
    <p>${fileName} · ${fileStats.vertices.toLocaleString('vi-VN')} đỉnh · ${fileStats.faces.toLocaleString('vi-VN')} mặt (~${fileStats.tris.toLocaleString('vi-VN')} tris khi triangulate) · ${meshes.length} mesh · ${fileStats.materials.length ? 'material: ' + fileStats.materials.join(', ') : 'không có material'}</p>
    <h3>Định dạng đích</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Đích</th><th align="left">Trạng thái</th><th align="left">Ghi chú</th></tr>${rows}</table>
    <p class="muted">OBJ không có animation/skin nên file xuất cũng không có. MTL chỉ giữ màu cơ bản; PBR không giữ được.</p>
    <div id="conv-out"></div>`;
}

async function onImport(objFile, mtlFile) {
  if (!objFile) return;
  if (extOf(objFile.name) !== 'obj') { toast('OBJ Converter chỉ nhận file .obj.'); return; }
  if (objFile.size > MAX_BYTES) { toast(`File vượt giới hạn 100 MB (${formatBytes(objFile.size)}).`); return; }
  try {
    setStatus('Đang tải…', false);
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
    const text = await objFile.text();
    fileStats = parseOBJStats(text);
    fileName = objFile.name;
    let materials = null;
    if (mtlFile) {
      try {
        const mtlText = await mtlFile.text();
        materials = new MTLLoader().parse(mtlText, '');
        materials.preload();
      } catch (e) {
        console.warn('MTL parse failed, continuing without materials:', e);
        toast('Không đọc được MTL — chuyển tiếp không có material.');
      }
    }
    const loader = new OBJLoader();
    if (materials) loader.setMaterials(materials);
    originalObj = loader.parse(text);
    viewer.setObject(originalObj);
    const empty = $('empty-state'); if (empty) empty.style.display = 'none';
    setStatus(`Đã tải: ${objFile.name} · ~${fileStats.tris.toLocaleString('vi-VN')} tris`, true);
    $('btn-convert').disabled = false;
    converted = null;
    $('btn-download').disabled = true;
    renderResults();
    setStep(1);
    toast('Đã tải OBJ — chọn định dạng đích rồi bấm “Chuyển đổi”.');
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast('Không đọc được OBJ: ' + e.message);
  }
}

async function onConvert() {
  if (!originalObj) return;
  const t = targetById(chosenTarget);
  if (!t || !t.supported) { toast('Định dạng đích này không hỗ trợ.'); return; }
  const out = $('conv-out');
  const base = fileName.replace(/\.obj$/i, '');
  try {
    $('btn-convert').disabled = true;
    toast('Đang chuyển đổi trong trình duyệt…');
    if (chosenTarget === 'glb') {
      const result = await new GLTFExporter().parseAsync(originalObj, { binary: true });
      converted = [{ blob: new Blob([result], { type: 'model/gltf-binary' }), name: base + '.glb' }];
      if (out) out.innerHTML = `<p>Đã chuyển sang GLB: <b>${base}.glb</b> (${formatBytes(result.byteLength)}).</p>`;
    } else if (chosenTarget === 'gltf') {
      const result = await new GLTFExporter().parseAsync(originalObj, { binary: false });
      const gltfText = JSON.stringify(result, null, 2);
      const bin = result.buffers && result.buffers[0] ? new Uint8Array(result.buffers[0]) : new Uint8Array(0);
      // GLTFExporter (binary:false) nhúng buffer dưới dạng data URI; tách
      // ra file .bin riêng khi có thể, nếu không giữ nguyên .gltf.
      const dataUri = result.buffers && result.buffers[0] && result.buffers[0].uri;
      if (dataUri && dataUri.startsWith('data:')) {
        const b64 = dataUri.split(',')[1];
        const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const json = JSON.parse(gltfText);
        json.buffers = [{ byteLength: raw.length, uri: base + '.bin' }];
        converted = [
          { blob: new Blob([JSON.stringify(json, null, 2)], { type: 'model/gltf+json' }), name: base + '.gltf' },
          { blob: new Blob([raw], { type: 'application/octet-stream' }), name: base + '.bin' },
        ];
        if (out) out.innerHTML = `<p>Đã chuyển sang glTF tách: <b>${base}.gltf</b> + <b>${base}.bin</b> (${formatBytes(raw.length)}). Tải cả hai file, để cùng thư mục khi mở lại.</p>`;
      } else {
        converted = [{ blob: new Blob([gltfText], { type: 'model/gltf+json' }), name: base + '.gltf' }];
        if (out) out.innerHTML = `<p>Đã chuyển sang glTF: <b>${base}.gltf</b> (${formatBytes(gltfText.length)}).</p>`;
      }
      void bin;
    } else if (chosenTarget === 'stl') {
      const meshes = meshesFromObject(originalObj);
      const ascii = $('sel-stl-kind') && $('sel-stl-kind').value === 'ascii';
      if (ascii) {
        const text = buildSTLText(meshes, base);
        converted = [{ blob: new Blob([text], { type: 'model/stl' }), name: base + '.stl' }];
        if (out) out.innerHTML = `<p>Đã chuyển sang STL ASCII: <b>${base}.stl</b> (${formatBytes(text.length)}, ${countTriangles(meshes).toLocaleString('vi-VN')} tam giác).</p>`;
      } else {
        const buf = buildSTLBinary(meshes, base);
        converted = [{ blob: new Blob([buf], { type: 'model/stl' }), name: base + '.stl' }];
        if (out) out.innerHTML = `<p>Đã chuyển sang STL nhị phân: <b>${base}.stl</b> (${formatBytes(buf.byteLength)}, ${countTriangles(meshes).toLocaleString('vi-VN')} tam giác).</p>`;
      }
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
  // OBJ chỉ OK sau retry settle 12 s). File chọn sớm xếp hàng (cặp
  // OBJ+MTL) + báo "Đang nhập…" ngay, xử lý khi app sẵn sàng.
  // Chỉ 1 listener change duy nhất.
  let appReady = false;
  let queuedPair = null;
  const handlePicked = (files) => {
    const obj = files.find((f) => /\.obj$/i.test(f.name));
    const mtl = files.find((f) => /\.mtl$/i.test(f.name));
    if (!obj) {
      // Không có file .obj trong lựa chọn (vd chỉ chọn .mtl hoặc file
      // khác): báo rõ ngay, không xếp hàng, không im lặng.
      if (files.length) toast('OBJ Converter chỉ nhận file .obj.');
      return;
    }
    if (!appReady) {
      queuedPair = { obj, mtl };
      setStatus(`Đang nhập ${obj.name}…`, false);
      return;
    }
    onImport(obj, mtl);
  };
  const fi = $('file-input');
  if (fi) fi.addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    handlePicked(files);
  });

  await import('three');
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
    r.addEventListener('change', () => {
      chosenTarget = r.value;
      const stlRow = $('stl-kind-row');
      if (stlRow) stlRow.style.display = chosenTarget === 'stl' ? '' : 'none';
      if (originalObj) renderResults();
    });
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
  if (queuedPair) { const p = queuedPair; queuedPair = null; onImport(p.obj, p.mtl); }
  else if (fi && fi.files && fi.files.length) { const files = [...fi.files]; fi.value = ''; handlePicked(files); }
}

if (typeof document !== 'undefined') {
  init().catch((e) => { console.error(e); const t = $('toast'); if (t) { t.textContent = 'Không tải được three.js (cần mạng để lấy CDN).'; t.classList.add('show'); } });
}
