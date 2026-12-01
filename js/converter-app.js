// converter-app.js — 3D Converter đa định dạng (vòng 5A, phase 5A).
// Pure logic ở đầu file (không import three) nên chạy được dưới Node
// để test — harness test/test-round5a.js import trực tiếp file này.
// Phần chạy trình duyệt ở cuối file, chỉ chạy khi có `document`, và
// nạp three.js / loader / exporter bằng dynamic import qua importmap.
//
// Tool gốc trên 3DLabTools ghi "Sắp ra mắt" nên không có giao diện thật
// để đối chiếu — đây là thiết kế bản gốc theo quy ước site: xử lý local
// trong trình duyệt, khung tool chung, flow Import → Chọn đích → Xuất file.
//
// Định dạng:
//  - Import: GLB / glTF / FBX / OBJ / STL (loader của three.js).
//  - Xuất: GLB / glTF (GLTFExporter), OBJ (writer tự viết), STL ASCII /
//    STL nhị phân (writer tự viết).
//  - FBX làm đích XUẤT thì KHÔNG hỗ trợ trong trình duyệt: three.js
//    không có FBX writer, không có encoder FBX nào chạy được bằng
//    JavaScript thuần trong trình duyệt. Lựa chọn FBX bị vô hiệu kèm
//    giải thích trong UI — không bịa nút giả. Muốn FBX: xuất GLB rồi
//    mở bằng Blender và xuất FBX.
// Giới hạn khác (ghi rõ trong UI): file .gltf rời kèm .bin/.bin ngoài
// có thể thiếu buffer khi import (nên dùng .glb); OBJ import không kèm
// MTL/texture (OBJLoader chỉ đọc hình học); STL không có material,
// UV hay animation; chuyển đổi nào cũng làm mất animation (trừ GLB→
// GLB/glTF giữ clip khi loader đọc được).
export const CONVERT_IMPORT_FORMATS = ['glb', 'gltf', 'fbx', 'obj', 'stl'];
export const CONVERT_IMPORT_ACCEPT = '.glb,.gltf,.fbx,.obj,.stl';

// Đích xuất. supported=false: hiển thị nhưng vô hiệu, kèm lý do.
export const CONVERT_EXPORT_FORMATS = [
  { id: 'glb', label: 'GLB (.glb)', ext: 'glb', supported: true, note: 'Nhị phân glTF, giữ mesh + material + animation (khi có).' },
  { id: 'gltf', label: 'glTF (.gltf)', ext: 'gltf', supported: true, note: 'glTF JSON + .bin rời.' },
  { id: 'obj', label: 'OBJ (.obj)', ext: 'obj', supported: true, note: 'Chỉ hình học (vị trí, normal, UV). Mất material, animation, skin.' },
  { id: 'stl-ascii', label: 'STL ASCII (.stl)', ext: 'stl', supported: true, note: 'Chỉ hình học tam giác. Mất material, UV, animation, skin.' },
  { id: 'stl-binary', label: 'STL nhị phân (.stl)', ext: 'stl', supported: true, note: 'Chỉ hình học tam giác, nhỏ hơn STL ASCII. Mất material, UV, animation, skin.' },
  { id: 'fbx', label: 'FBX (.fbx)', ext: 'fbx', supported: false,
    note: 'KHÔNG hỗ trợ xuất FBX trong trình duyệt — three.js không có FBX writer và không có encoder FBX nào chạy bằng JavaScript thuần. Muốn FBX: xuất GLB rồi mở bằng Blender và xuất FBX.' },
];

export const FBX_EXPORT_NOTE =
  'Không hỗ trợ xuất FBX trong trình duyệt — three.js không có FBX writer và không có encoder FBX nào chạy bằng JavaScript thuần. Muốn FBX: xuất GLB rồi mở bằng Blender và xuất FBX.';

export const CONVERT_LIMITS = {
  maxFileBytes: 100 * 1024 * 1024, // 100 MB, theo quy ước các tool khác
};

export function isImportSupported(ext) {
  return CONVERT_IMPORT_FORMATS.includes(String(ext || '').toLowerCase().replace(/^\./, ''));
}
export function exportFormatById(id) {
  return CONVERT_EXPORT_FORMATS.find((f) => f.id === id) || null;
}
export function isExportSupported(id) {
  const f = exportFormatById(id);
  return f ? f.supported : false;
}
export function supportedExportIds() {
  return CONVERT_EXPORT_FORMATS.filter((f) => f.supported).map((f) => f.id);
}

// Tên file đích: thay đuôi file nguồn bằng đuôi của định dạng đích.
export function outputFileName(inputName, formatId) {
  const f = exportFormatById(formatId);
  if (!f) return null;
  const base = String(inputName || 'model').replace(/\.[^.]*$/, '');
  return `${base || 'model'}.${f.ext}`;
}

// ---------- pure writers (đầu vào là dữ liệu hình học thuần) ----------
// meshes: [{ name, positions: Float32Array|Array (x,y,z,...),
//   normals?: Float32Array|Array, uvs?: Float32Array|Array,
//   indices?: Uint32Array|Array|null (null = tam giác tuần tự) }]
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
// Định dạng mặt: v, v/vt, v//vn hoặc v/vt/vn tuỳ attribute có sẵn.
export function buildOBJ(meshes) {
  const lines = ['# Converted in-browser by Demo-Game3D 3D Converter (OBJ writer)'];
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

// STL nhị phân: header 80 byte + uint32 số tam giác + 50 byte/tam giác
// (normal f32x3, 3 đỉnh f32x3, attribute uint16 = 0).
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

// ---------- browser app (chỉ chạy khi có document) ----------
if (typeof document !== 'undefined') {
  startConverterApp();
}

async function startConverterApp() {
  const $ = (id) => document.getElementById(id);
  // Gắn listener nhập file NGAY, trước mọi dynamic import (mẫu nhóm C,
  // FULLSITE-RETEST): import three.js + 5 loader mất nhiều giây — file
  // chọn trước lúc đó mất im lặng vì change không fire lại (đo thật:
  // chọn OBJ/STL ngay sau mở trang -> silent, OK sau 12-15 s). File chọn
  // sớm xếp hàng + báo "Đang nhập…" ngay, xử lý khi app sẵn sàng.
  // Chỉ 1 listener change duy nhất. ($ dời lên đây để nhánh xếp hàng
  // dùng được trước khi import xong — tránh TDZ.)
  let appReady = false;
  let queuedFile = null;
  const handlePicked = (file) => {
    if (!file) return;
    if (!appReady) {
      queuedFile = file;
      const st = $('char-status');
      if (st) { st.textContent = `Đang nhập ${file.name}…`; st.className = 'status'; }
      return;
    }
    onImport(file);
  };
  const fi = $('file-input');
  if (fi) fi.addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; handlePicked(f); });

  const THREE = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
  const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { Viewer } = await import('./viewer.js');

  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };

  const viewer = new Viewer($('viewport'));
  let source = null;       // THREE.Object3D đã import
  let animations = [];     // clip đọc được (chỉ GLB/glTF/FBX có)
  let fileName = '', fileBytes = 0, sourceExt = '';
  let converted = false;

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một file 3D (GLB / glTF / FBX / OBJ / STL).',
      'Tiếp theo: chọn định dạng đích, rồi bấm “Chuyển đổi”.',
      'Xong — file đã chuyển đổi sẵn sàng để tải xuống.',
    ][n] || '';
  }

  function collectMeshes(obj) {
    const meshes = [];
    obj.traverse((o) => {
      if (!o.isMesh) return;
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

  function measureStats(obj) {
    let tris = 0, verts = 0, meshes = 0;
    obj.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry;
      if (g?.attributes?.position) {
        verts += g.attributes.position.count;
        tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
      }
    });
    return { tris, verts, meshes };
  }

  function renderResults() {
    const el = $('conv-results');
    if (!source) { el.innerHTML = '<p class="muted">Thông tin file nguồn và file đích sẽ xuất hiện ở đây khi file được tải.</p>'; return; }
    const s = measureStats(source);
    const target = $('sel-target').value;
    const fmt = exportFormatById(target);
    const outName = outputFileName(fileName, target);
    el.innerHTML = `
      <h3>File nguồn</h3>
      <p>${fileName} · ${(fileBytes / 1048576).toFixed(2)} MB · ${s.meshes} mesh · ${s.tris.toLocaleString()} tam giác · ${s.verts.toLocaleString()} đỉnh · ${animations.length} clip hoạt ảnh${animations.length ? ` (${animations.map((a) => a.name || '(unnamed)').join(', ')})` : ''}</p>
      <h3>File đích</h3>
      <p><b>${fmt.label}</b> → <b>${outName}</b></p>
      <p class="muted">${fmt.note}</p>
      ${target === 'fbx' ? `<p class="warn"><b>${FBX_EXPORT_NOTE}</b></p>` : ''}
      ${['obj', 'stl-ascii', 'stl-binary'].includes(target) ? '<p class="warn">Đích OBJ/STL chỉ giữ hình học — material, UV (STL), animation và skin sẽ mất.</p>' : ''}
      ${sourceExt === 'gltf' ? '<p class="muted">File .gltf rời: buffer/texture ngoài có thể không nạp được nếu thiếu file kèm theo — nên dùng .glb để chuyển đổi đầy đủ.</p>' : ''}
      ${sourceExt === 'obj' ? '<p class="muted">OBJ import không kèm MTL/texture — chỉ đọc hình học.</p>' : ''}
      ${sourceExt === 'stl' ? '<p class="muted">STL không có material, UV hay animation.</p>' : ''}
      <div id="verify-box"></div>`;
  }

  function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function loadFile(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const buf = await file.arrayBuffer();
    if (ext === 'glb' || ext === 'gltf') {
      const res = await new GLTFLoader().parseAsync(buf, '');
      return { object: res.scene, animations: res.animations || [] };
    }
    if (ext === 'fbx') {
      const obj = new FBXLoader().parse(buf, '');
      return { object: obj, animations: obj.animations || [] };
    }
    if (ext === 'obj') {
      const text = new TextDecoder().decode(buf);
      const obj = new OBJLoader().parse(text);
      return { object: obj, animations: [] };
    }
    if (ext === 'stl') {
      const geom = new STLLoader().parse(buf);
      const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial());
      mesh.name = file.name.replace(/\.[^.]*$/, '');
      const group = new THREE.Group();
      group.add(mesh);
      return { object: group, animations: [] };
    }
    throw new Error('Định dạng không hỗ trợ: .' + ext);
  }

  async function onImport(file) {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!isImportSupported(ext)) { toast('3D Converter chỉ nhận .glb / .gltf / .fbx / .obj / .stl.'); return; }
    if (file.size > CONVERT_LIMITS.maxFileBytes) { toast(`File vượt giới hạn 100 MB (${(file.size / 1048576).toFixed(2)} MB).`); return; }
    try {
      const { object, animations: anims } = await loadFile(file);
      source = object; animations = anims;
      fileName = file.name; fileBytes = file.size; sourceExt = ext;
      converted = false;
      $('btn-convert').disabled = false;
      object.updateMatrixWorld(true);
      viewer.setObject(object);
      viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
      $('char-status').textContent = `${file.name} · ${measureStats(object).tris.toLocaleString()} tris`;
      $('char-status').className = 'status ok';
      $('empty-state').style.display = 'none';
      renderResults();
      setStep(1);
      toast('Đã tải file — chọn định dạng đích rồi bấm “Chuyển đổi”.');
    } catch (e) {
      console.error(e);
      toast('Không đọc được file: ' + e.message);
    }
  }

  async function onConvert() {
    if (!source) return;
    const target = $('sel-target').value;
    const fmt = exportFormatById(target);
    if (!fmt || !fmt.supported) { toast(FBX_EXPORT_NOTE); return; }
    const outName = outputFileName(fileName, target);
    $('btn-convert').disabled = true;
    toast('Đang chuyển đổi trong trình duyệt…');
    try {
      if (target === 'glb' || target === 'gltf') {
        const binary = target === 'glb';
        new GLTFExporter().parse(source, (result) => {
          const blob = binary
            ? new Blob([result], { type: 'model/gltf-binary' })
            : new Blob([JSON.stringify(result, null, 2)], { type: 'model/gltf+json' });
          downloadBlob(blob, outName);
          finishConvert(`Đã chuyển đổi → ${outName} (${(blob.size / 1024).toFixed(1)} KB). GLB/glTF giữ được mesh, material${animations.length ? ' và ' + animations.length + ' clip hoạt ảnh' : ''}.`);
        }, (e) => { $('btn-convert').disabled = false; toast('Chuyển đổi thất bại: ' + e.message); }, { binary });
        return;
      }
      const meshes = collectMeshes(source);
      const totalTris = meshes.reduce((s, m) => s + trianglesOf(m), 0);
      if (target === 'obj') {
        const text = buildOBJ(meshes);
        downloadBlob(new Blob([text], { type: 'text/plain' }), outName);
        finishConvert(`Đã chuyển đổi → ${outName} (${meshes.length} mesh, ${totalTris.toLocaleString()} tam giác, ${text.split('\n').length} dòng OBJ). Chỉ giữ hình học — material, animation và skin đã mất.`);
      } else if (target === 'stl-ascii') {
        const text = buildSTLAscii(meshes, fileName.replace(/\.[^.]*$/, ''));
        downloadBlob(new Blob([text], { type: 'model/stl' }), outName);
        finishConvert(`Đã chuyển đổi → ${outName} (${totalTris.toLocaleString()} tam giác, STL ASCII). Chỉ giữ hình học.`);
      } else if (target === 'stl-binary') {
        const bytes = buildSTLBinary(meshes);
        downloadBlob(new Blob([bytes], { type: 'model/stl' }), outName);
        finishConvert(`Đã chuyển đổi → ${outName} (${totalTris.toLocaleString()} tam giác, STL nhị phân ${bytes.length.toLocaleString()} B). Chỉ giữ hình học.`);
      }
    } catch (e) {
      console.error(e);
      $('btn-convert').disabled = false;
      toast('Chuyển đổi thất bại: ' + e.message);
    }
  }

  function finishConvert(msg) {
    converted = true;
    $('btn-convert').disabled = false;
    setStep(2);
    const vbox = $('verify-box');
    if (vbox) vbox.innerHTML = `<p><b>${msg}</b></p>`;
    toast(msg);
  }

  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('btn-upload').onclick = () => $('file-input').click();
  $('btn-convert').onclick = onConvert;
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => $('flow-dialog').showModal();
  $('btn-close-flow').onclick = () => $('flow-dialog').close();
  $('sel-target').addEventListener('change', () => { if (source) renderResults(); });
  $('opt-wire').addEventListener('change', (e) => viewer.setDisplayMode(e.target.checked ? 'wireframe' : 'material'));
  $('btn-reset-view').onclick = () => { viewer.resetCamera(); };
  setStep(0);
  // App đã sẵn sàng: xử lý file chọn sớm (đã xếp hàng), hoặc file đã chọn
  // trước cả khi module này nạp xong — change đã mất nhưng input vẫn giữ
  // file, không để im lặng.
  appReady = true;
  if (queuedFile) { const f = queuedFile; queuedFile = null; onImport(f); }
  else if (fi && fi.files && fi.files.length) { const f = fi.files[0]; fi.value = ''; onImport(f); }
}
