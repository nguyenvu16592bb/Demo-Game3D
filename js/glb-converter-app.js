// glb-converter-app.js — GLB Converter (browser only for the UI; the
// pure helpers below run under plain Node too and are unit-tested by
// test/test-round5c.js).
// Flow: 1. Import GLB/glTF · 2. Chọn định dạng đích · 3. Chuyển đổi ·
// 4. Tải xuống. Mọi xử lý chạy local trong trình duyệt, không tải lên.
//
// Định dạng hỗ trợ:
// - GLB -> glTF tách (.gltf + .bin riêng, tách chunk JSON/BIN thật)
// - glTF (.gltf + .bin) -> GLB (đóng gói lại bằng GLTFExporter)
// - GLB -> OBJ (text, tự viết: v / vt / vn / f, 1-indexed)
// - GLB -> STL (binary hoặc ASCII, tự viết)
// - GLB -> FBX: KHÔNG hỗ trợ — không có FBX writer trong trình duyệt
//   (three.js chỉ có FBXLoader, không có FBXExporter). Nút FBX trong UI
//   bị vô hiệu kèm đúng giải thích này; không bịa nút giả.
//
// Honest limits:
// - OBJ/STL xuất ra là lưới TĨNH: animation, skin/skeleton, morph và
//   material PBR không được giữ (OBJ giữ tên material + vt/vn khi có;
//   STL chỉ giữ hình học, không màu, không UV).
// - GLB -> glTF tách: file .bin giữ nguyên bytes của chunk BIN gốc.

export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} MB`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)} KB`;
  return `${n} B`;
}

export function pctReduction(before, after) {
  if (!before || before <= 0) return 0;
  return 100 * (1 - after / before);
}

export function extOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

export function replaceExt(name, ext) {
  return (name || 'model').replace(/\.[A-Za-z0-9]+$/, '') + '.' + ext;
}

// Các đích chuyển đổi của tool này. `supported: false` = ghi rõ lý do,
// nút tương ứng trong UI bị vô hiệu (không bịa nút giả).
export const GLB_TARGETS = [
  { id: 'gltf', label: 'glTF tách (.gltf + .bin)', supported: true, note: 'Tách chunk JSON/BIN của GLB gốc.' },
  { id: 'glb', label: 'GLB (.glb)', supported: true, note: 'Đóng gói lại từ glTF tách (hoặc giữ nguyên file GLB gốc).' },
  { id: 'obj', label: 'OBJ (.obj)', supported: true, note: 'Lưới tĩnh — mất animation, skin, material PBR.' },
  { id: 'stl', label: 'STL (.stl)', supported: true, note: 'Lưới tĩnh — chỉ hình học, không màu, không UV.' },
  { id: 'fbx', label: 'FBX (.fbx)', supported: false, note: 'KHÔNG hỗ trợ: không có FBX writer trong trình duyệt (three.js chỉ đọc FBX, không xuất FBX).' },
];

export function targetById(id) {
  return GLB_TARGETS.find((t) => t.id === id) || null;
}

// ---------- GLB chunk helpers (pure, ArrayBuffer in / out) ----------
function pad4(n) { return (n + 3) & ~3; }

export function parseGLB(buf) {
  const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf)
    : buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes.length < 12) throw new Error('File quá ngắn, không phải GLB.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Không phải file GLB (thiếu magic "glTF").');
  const length = dv.getUint32(8, true);
  if (length !== bytes.length) throw new Error(`Độ dài GLB khai báo ${length} B nhưng file thật ${bytes.length} B.`);
  let off = 12, json = null, bin = null;
  while (off < length) {
    if (off + 8 > length) throw new Error('Chunk GLB bị cắt.');
    const chunkLen = dv.getUint32(off, true);
    const chunkType = dv.getUint32(off + 4, true);
    if (off + 8 + chunkLen > length) throw new Error('Chunk GLB vượt quá độ dài file.');
    if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(bytes.subarray(off + 8, off + 8 + chunkLen)));
    else if (chunkType === 0x004e4942) bin = bytes.slice(off + 8, off + 8 + chunkLen);
    off += 8 + chunkLen;
  }
  if (!json) throw new Error('GLB thiếu chunk JSON.');
  // Cắt padding của chunk BIN về đúng byteLength khai báo trong JSON
  // (chunk được pad tới bội số 4; phần pad là byte 0, không phải dữ liệu).
  if (bin && json.buffers && json.buffers[0] && typeof json.buffers[0].byteLength === 'number') {
    bin = bin.slice(0, json.buffers[0].byteLength);
  }
  return { json, bin };
}

// Đóng gói JSON object + BIN bytes thành ArrayBuffer GLB hợp lệ.
export function buildGLB(jsonObj, binBytes) {
  const jsonText = JSON.stringify(jsonObj);
  const jsonRaw = new TextEncoder().encode(jsonText);
  const jsonLen = pad4(jsonRaw.length);
  const bin = binBytes ? (binBytes instanceof Uint8Array ? binBytes : new Uint8Array(binBytes)) : new Uint8Array(0);
  const binLen = pad4(bin.length);
  const total = 12 + 8 + jsonLen + (bin.length ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonRaw, 20);
  // padding JSON bằng khoảng trắng (0x20) theo spec.
  out.fill(0x20, 20 + jsonRaw.length, 20 + jsonLen);
  if (bin.length) {
    const o = 20 + jsonLen;
    dv.setUint32(o, binLen, true);
    dv.setUint32(o + 4, 0x004e4942, true);
    out.set(bin, o + 8);
  }
  return out.buffer;
}

// Tách GLB thành .gltf text + .bin bytes (dùng cho đích glTF tách).
// Trong .gltf, buffer[0].uri trỏ tới file .bin cùng tên.
export function splitGLBToGltf(buf, baseName) {
  const { json, bin } = parseGLB(buf);
  const out = JSON.parse(JSON.stringify(json));
  const binName = replaceExt(baseName || 'model.glb', 'bin');
  out.buffers = [{ byteLength: bin ? bin.length : 0, uri: binName }];
  return { gltfText: JSON.stringify(out, null, 2), gltfJson: out, bin: bin || new Uint8Array(0), binName };
}

// ---------- OBJ / STL writers (pure; meshes = plain arrays) ----------
// mesh: { name, positions: Float32Array|number[] (3N),
//         indices: Uint32Array|number[]|null (3T, null = non-indexed),
//         normals?: same length as positions, uvs?: Float32Array (2N) }
// toạ độ ghi nguyên xi (local space, không áp matrixWorld) — UI ghi rõ.
export function buildOBJ(meshes) {
  const lines = ['# OBJ exported by Demo-Game3D GLB Converter (static mesh, no animation / skin)'];
  let vOff = 0, vtOff = 0, vnOff = 0;
  for (const m of meshes) {
    const pos = m.positions, n = Math.floor(pos.length / 3);
    lines.push(`o ${m.name || 'mesh'}`);
    for (let i = 0; i < n; i++) lines.push(`v ${fmtNum(pos[i * 3])} ${fmtNum(pos[i * 3 + 1])} ${fmtNum(pos[i * 3 + 2])}`);
    if (m.uvs) {
      const uv = m.uvs;
      for (let i = 0; i < Math.floor(uv.length / 2); i++) lines.push(`vt ${fmtNum(uv[i * 2])} ${fmtNum(uv[i * 2 + 1])}`);
    }
    if (m.normals) {
      const no = m.normals;
      for (let i = 0; i < n; i++) lines.push(`vn ${fmtNum(no[i * 3])} ${fmtNum(no[i * 3 + 1])} ${fmtNum(no[i * 3 + 2])}`);
    }
    const idx = m.indices || sequential(n);
    const hasUV = !!m.uvs, hasN = !!m.normals;
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const f = [idx[t], idx[t + 1], idx[t + 2]].map((vi) => {
        const v = vOff + vi + 1;
        if (hasUV && hasN) return `${v}/${vtOff + vi + 1}/${vnOff + vi + 1}`;
        if (hasUV) return `${v}/${vtOff + vi + 1}`;
        if (hasN) return `${v}//${vnOff + vi + 1}`;
        return `${v}`;
      });
      lines.push(`f ${f.join(' ')}`);
    }
    vOff += n;
    if (m.uvs) vtOff += Math.floor(m.uvs.length / 2);
    if (m.normals) vnOff += n;
  }
  return lines.join('\n') + '\n';
}

function fmtNum(x) {
  if (x === 0) return '0';
  const s = Number(x).toFixed(6);
  return s.replace(/\.?0+$/, '') || '0';
}

function sequential(n) {
  const a = new Uint32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
}

export function countTriangles(meshes) {
  let t = 0;
  for (const m of meshes) {
    const n = Math.floor(m.positions.length / 3);
    t += Math.floor((m.indices ? m.indices.length : n) / 3);
  }
  return t;
}

function triPositions(meshes) {
  // Yields flat [x,y,z]*3 per triangle, in mesh order.
  const out = [];
  for (const m of meshes) {
    const pos = m.positions, n = Math.floor(pos.length / 3);
    const idx = m.indices || sequential(n);
    for (let t = 0; t + 2 < idx.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = idx[t + k];
        out.push(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]);
      }
    }
  }
  return out;
}

export function buildSTLText(meshes, solidName = 'model') {
  const flat = triPositions(meshes);
  const lines = [`solid ${solidName}`];
  for (let i = 0; i + 8 < flat.length; i += 9) {
    const n = faceNormal(flat, i);
    lines.push(`  facet normal ${fmtNum(n[0])} ${fmtNum(n[1])} ${fmtNum(n[2])}`);
    lines.push('    outer loop');
    for (let k = 0; k < 3; k++) lines.push(`      vertex ${fmtNum(flat[i + k * 3])} ${fmtNum(flat[i + k * 3 + 1])} ${fmtNum(flat[i + k * 3 + 2])}`);
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push(`endsolid ${solidName}`);
  return lines.join('\n') + '\n';
}

export function buildSTLBinary(meshes, solidName = 'model') {
  const flat = triPositions(meshes);
  const tris = Math.floor(flat.length / 9);
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  const header = new TextEncoder().encode(`Binary STL — ${solidName} — Demo-Game3D`);
  new Uint8Array(buf, 0, 80).set(header.subarray(0, 80));
  dv.setUint32(80, tris, true);
  for (let t = 0; t < tris; t++) {
    const o = 84 + t * 50;
    const n = faceNormal(flat, t * 9);
    dv.setFloat32(o, n[0], true); dv.setFloat32(o + 4, n[1], true); dv.setFloat32(o + 8, n[2], true);
    for (let k = 0; k < 3; k++) {
      dv.setFloat32(o + 12 + k * 12, flat[t * 9 + k * 3], true);
      dv.setFloat32(o + 16 + k * 12, flat[t * 9 + k * 3 + 1], true);
      dv.setFloat32(o + 20 + k * 12, flat[t * 9 + k * 3 + 2], true);
    }
    dv.setUint16(o + 48, 0, true);
  }
  return buf;
}

function faceNormal(flat, i) {
  const ax = flat[i], ay = flat[i + 1], az = flat[i + 2];
  const bx = flat[i + 3], by = flat[i + 4], bz = flat[i + 5];
  const cx = flat[i + 6], cy = flat[i + 7], cz = flat[i + 8];
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

// ---------- browser app (dynamic three.js imports only) ----------
const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024;

let THREE = null, GLTFExporter = null, GLTFLoader = null, Viewer = null, downloadBlob = null;
let originalObj = null;   // THREE.Object3D (đã load)
let originalBuf = null;   // ArrayBuffer của file gốc
let fileName = '';
let sourceKind = '';      // 'glb' | 'gltf'
let gltfBin = null;       // Uint8Array BIN đi kèm .gltf (nếu có)
let chosenTarget = 'gltf';
let isSkinnedFile = false;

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
    'Tiếp theo: nhập một file GLB hoặc glTF.',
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
  if (!el || !originalObj) return;
  const meshes = meshesFromObject(originalObj);
  const tris = countTriangles(meshes);
  const rows = GLB_TARGETS.map((t) => `<tr><td>${t.label}</td><td>${t.supported ? 'Hỗ trợ' : '<span class="warn">Không hỗ trợ</span>'}</td><td>${t.note}</td></tr>`).join('');
  el.innerHTML = `
    ${isSkinnedFile ? '<p class="warn">File đã rig (skinned): OBJ/STL xuất ra là lưới TĨNH — skin và bộ xương không được giữ lại.</p>' : ''}
    <h3>File nguồn</h3>
    <p>${fileName} · ${formatBytes(originalBuf ? originalBuf.byteLength : 0)} · ${meshes.length} mesh · ${tris.toLocaleString('vi-VN')} tam giác</p>
    <h3>Định dạng đích</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Đích</th><th align="left">Trạng thái</th><th align="left">Ghi chú</th></tr>${rows}</table>
    <p class="muted">OBJ/STL chỉ giữ hình học tĩnh. glTF tách giữ nguyên bytes texture/bin của file gốc.</p>
    <div id="conv-out"></div>`;
}

async function onImport(file, binFile) {
  if (!file) return;
  const ext = extOf(file.name);
  if (ext !== 'glb' && ext !== 'gltf') { toast('GLB Converter chỉ nhận file .glb hoặc .gltf.'); return; }
  if (file.size > MAX_BYTES) { toast(`File vượt giới hạn 100 MB (${formatBytes(file.size)}).`); return; }
  try {
    setStatus('Đang tải…', false);
    originalBuf = await file.arrayBuffer();
    fileName = file.name;
    sourceKind = ext;
    isSkinnedFile = false;
    if (ext === 'glb') {
      const { json } = parseGLB(originalBuf);
      isSkinnedFile = Array.isArray(json.skins) && json.skins.length > 0;
      gltfBin = null;
    } else {
      if (!binFile) { toast('File .gltf cần kèm file .bin cùng tên (chọn cả hai file).'); return; }
      gltfBin = new Uint8Array(await binFile.arrayBuffer());
      const text = new TextDecoder().decode(new Uint8Array(originalBuf));
      const json = JSON.parse(text);
      isSkinnedFile = Array.isArray(json.skins) && json.skins.length > 0;
      // Gói lại thành GLB tạm để GLTFLoader đọc được.
      originalBuf = buildGLB(json, gltfBin);
    }
    const res = await new GLTFLoader().parseAsync(originalBuf.slice(0), '');
    originalObj = res.scene;
    originalObj.traverse((o) => { if (o.isSkinnedMesh) isSkinnedFile = true; });
    const viewer = window.__glbConvViewer;
    if (viewer) viewer.setObject(originalObj);
    const empty = $('empty-state'); if (empty) empty.style.display = 'none';
    setStatus(`Đã tải: ${file.name}`, true);
    setDisabled('btn-convert', false);
    renderResults();
    setStep(1);
    toast('Đã tải file — chọn định dạng đích rồi bấm “Chuyển đổi”.');
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast('Không đọc được file: ' + e.message);
  }
}

async function onConvert() {
  if (!originalObj) return;
  const t = targetById(chosenTarget);
  if (!t || !t.supported) { toast('Định dạng đích này không hỗ trợ.'); return; }
  const out = $('conv-out');
  const base = fileName.replace(/\.(glb|gltf)$/i, '');
  try {
    setDisabled('btn-convert', true);
    setDisabled('btn-download', true);
    toast('Đang chuyển đổi trong trình duyệt…');
    if (chosenTarget === 'gltf') {
      if (sourceKind !== 'glb') { toast('File nguồn đã là glTF tách — không cần chuyển.'); setDisabled('btn-convert', false); return; }
      const split = splitGLBToGltf(originalBuf, fileName);
      window.__glbConvOut = [
        { blob: new Blob([split.gltfText], { type: 'model/gltf+json' }), name: replaceExt(fileName, 'gltf') },
        { blob: new Blob([split.bin], { type: 'application/octet-stream' }), name: split.binName },
      ];
      if (out) out.innerHTML = `<p>Đã tách: <b>${replaceExt(fileName, 'gltf')}</b> (${formatBytes(split.gltfText.length)}) + <b>${split.binName}</b> (${formatBytes(split.bin.length)}). Tải cả hai file, để cùng thư mục khi mở lại.</p>`;
    } else if (chosenTarget === 'glb') {
      if (sourceKind === 'glb') {
        window.__glbConvOut = [{ blob: new Blob([originalBuf], { type: 'model/gltf-binary' }), name: fileName }];
        if (out) out.innerHTML = '<p>File nguồn đã là GLB — tải lại đúng file gốc.</p>';
      } else {
        const result = await new GLTFExporter().parseAsync(originalObj, { binary: true });
        window.__glbConvOut = [{ blob: new Blob([result], { type: 'model/gltf-binary' }), name: base + '.glb' }];
        if (out) out.innerHTML = `<p>Đã đóng gói glTF → GLB: <b>${base}.glb</b> (${formatBytes(result.byteLength)}).</p>`;
      }
    } else if (chosenTarget === 'obj') {
      const meshes = meshesFromObject(originalObj);
      const text = buildOBJ(meshes);
      window.__glbConvOut = [{ blob: new Blob([text], { type: 'text/plain' }), name: base + '.obj' }];
      if (out) out.innerHTML = `<p>Đã chuyển sang OBJ: <b>${base}.obj</b> (${formatBytes(text.length)}, ${countTriangles(meshes).toLocaleString('vi-VN')} tam giác, lưới tĩnh).</p>`;
    } else if (chosenTarget === 'stl') {
      const meshes = meshesFromObject(originalObj);
      const binary = $('sel-stl-kind') && $('sel-stl-kind').value === 'ascii'
        ? null : buildSTLBinary(meshes, base);
      if (binary) {
        window.__glbConvOut = [{ blob: new Blob([binary], { type: 'model/stl' }), name: base + '.stl' }];
        if (out) out.innerHTML = `<p>Đã chuyển sang STL nhị phân: <b>${base}.stl</b> (${formatBytes(binary.byteLength)}, ${countTriangles(meshes).toLocaleString('vi-VN')} tam giác).</p>`;
      } else {
        const text = buildSTLText(meshes, base);
        window.__glbConvOut = [{ blob: new Blob([text], { type: 'model/stl' }), name: base + '.stl' }];
        if (out) out.innerHTML = `<p>Đã chuyển sang STL ASCII: <b>${base}.stl</b> (${formatBytes(text.length)}, ${countTriangles(meshes).toLocaleString('vi-VN')} tam giác).</p>`;
      }
    }
    setDisabled('btn-download', false);
    setStep(2);
    toast('Đã chuyển đổi xong — bấm “Tải xuống”.');
  } catch (e) {
    console.error(e);
    toast('Chuyển đổi thất bại: ' + e.message);
  } finally {
    setDisabled('btn-convert', false);
  }
}

function onDownload() {
  const files = window.__glbConvOut || [];
  if (!files.length) return;
  files.forEach((f, i) => setTimeout(() => download(f.blob, f.name), i * 400));
  setStep(3);
  toast(files.length > 1 ? `Đang tải ${files.length} file…` : `Đang tải ${files[0].name}…`);
}

async function init() {
  // Gắn listener nhập file NGAY, trước mọi dynamic import (mẫu nhóm C,
  // FULLSITE-RETEST): import three.js mất nhiều giây — file chọn trước
  // lúc đó mất im lặng vì change không fire lại (đo thật: chọn GLB ngay
  // sau mở trang, file vẫn nằm trong input nhưng status kẹt "Chưa tải mô
  // hình"). File chọn sớm xếp hàng + báo "Đang nhập…" ngay, xử lý khi app
  // sẵn sàng. Chỉ 1 listener change duy nhất.
  let appReady = false;
  let queuedFiles = null;
  const handleFiles = (files) => {
    const main = files.find((f) => /\.(glb|gltf)$/i.test(f.name));
    const bin = files.find((f) => /\.bin$/i.test(f.name));
    // Chọn file khác (.fbx/.obj/...) thì trước đây bị lặng im: main =
    // undefined -> onImport return sớm, không toast, không đổi UI —
    // người dùng tưởng trang treo. Báo rõ ngay tại đây.
    if (!main && files.length) toast('GLB Converter chỉ nhận file .glb hoặc .gltf.');
    onImport(main, bin);
  };
  const handlePicked = (files) => {
    if (!files.length) return;
    if (!appReady) {
      queuedFiles = files;
      setStatus(`Đang nhập ${files[0].name}…`, false);
      return;
    }
    handleFiles(files);
  };
  const fi = $('file-input');
  on('file-input', 'change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    handlePicked(files);
  });

  const three = await import('three');
  THREE = three;
  ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
  ({ GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'));
  ({ Viewer } = await import('./viewer.js'));
  ({ downloadBlob } = await import('./export.js'));
  const vpEl = $('viewport');
  if (vpEl) window.__glbConvViewer = new Viewer(vpEl);
  onClick('btn-what', () => $('what-box').classList.toggle('open'));
  onClick('btn-flow', () => { const d = $('flow-dialog'); if (d) d.showModal(); });
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  onClick('btn-import', () => $('file-input').click());
  onClick('btn-import2', () => $('file-input').click());
  onClick('btn-upload', () => $('file-input').click());
  document.querySelectorAll('input[name="target"]').forEach((r) => {
    r.addEventListener('change', () => {
      chosenTarget = r.value;
      const stlRow = $('stl-kind-row');
      if (stlRow) stlRow.style.display = chosenTarget === 'stl' ? '' : 'none';
      if (originalObj) renderResults();
    });
  });
  onClick('btn-convert', onConvert);
  onClick('btn-download', onDownload);
  onClick('btn-reset-view', () => { if (window.__glbConvViewer) window.__glbConvViewer.resetCamera(); });
  setStep(0);
  // App đã sẵn sàng: xử lý file chọn sớm (đã xếp hàng), hoặc file đã chọn
  // trước cả khi module này nạp xong — change đã mất nhưng input vẫn giữ
  // file, không để im lặng.
  appReady = true;
  if (queuedFiles) { const files = queuedFiles; queuedFiles = null; handleFiles(files); }
  else if (fi && fi.files && fi.files.length) { const files = [...fi.files]; fi.value = ''; handleFiles(files); }
}

// Gắn handler chỉ khi phần tử tồn tại — trang dùng chung module này
// (model-optimizer, obj/stl-converter, texture-*) không có đủ nút của
// trang converter nên gắn trực tiếp sẽ throw 'Cannot set properties
// of null (setting onclick)' và chặn init.
function on(id, ev, fn) { const el = $(id); if (el) el.addEventListener(ev, fn); }
function onClick(id, fn) { const el = $(id); if (el) el.onclick = fn; }
function setDisabled(id, v) { const el = $(id); if (el) el.disabled = v; }

// Module này vừa là app của trang glb-converter.html, vừa là thư viện
// hàm thuần cho các trang khác (model-optimizer, obj/stl-converter,
// texture-atlas, texture-converter import formatBytes/buildSTL/...).
// Chỉ auto-init khi trang nạp file này làm script chính — nếu init
// chạy trên trang khác, nó sẽ import 'three' (texture-* không có
// importmap -> 'Failed to resolve module specifier three') và gắn
// nhầm nút/file-input của trang đó (model-optimizer không có
// btn-convert -> throw ở init). Kiểm tra bằng thẻ <script> của trang:
// trang khác chỉ import module này, không có thẻ script nào trỏ tới nó.
function isOwnPage() {
  return !!document.querySelector('script[src$="glb-converter-app.js"]');
}

if (typeof document !== 'undefined' && isOwnPage()) {
  init().catch((e) => { console.error(e); const t = $('toast'); if (t) { t.textContent = 'Không tải được three.js (cần mạng để lấy CDN).'; t.classList.add('show'); } });
}
