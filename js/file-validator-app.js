// file-validator-app.js — 3D File Validator (vòng 5, phase 5D).
// Kéo-thả BẤT KỲ file nào -> nhận diện định dạng bằng magic bytes,
// kiểm tra header / cấu trúc từng định dạng, báo cáo dung lượng, hash
// SHA-256, verdict từng định dạng + gợi ý tool phù hợp trong repo.
// Mọi thứ xử lý local trong trình duyệt, không tải lên đâu cả.
//
// CẤU TRÚC FILE: phần đầu là các hàm THUẦN (không DOM, không THREE,
// không Node API) để harness Node test được trực tiếp; phần cuối là
// app trình duyệt, chỉ chạy khi có `document`. Các tool model-validator
// và model-metadata import lại các hàm thuần từ đây thay vì copy.
// MD5 KHÔNG có sẵn trong WebCrypto nên tool chỉ dùng SHA-256 và ghi rõ.
import { detectSkinnedGLTF } from './skinned.js';

// ---------- định dạng ----------
export const FORMATS = ['glb', 'gltf', 'fbx-binary', 'fbx-text', 'obj', 'stl-ascii', 'stl-binary', 'png', 'jpg', 'webp', 'unknown'];
export const FORMAT_LABELS = {
  'glb': 'GLB (glTF nhị phân)', 'gltf': 'glTF JSON', 'fbx-binary': 'FBX nhị phân',
  'fbx-text': 'FBX văn bản (ASCII)', 'obj': 'OBJ (Wavefront)', 'stl-ascii': 'STL ASCII',
  'stl-binary': 'STL nhị phân', 'png': 'PNG', 'jpg': 'JPEG', 'webp': 'WebP', 'unknown': 'Không nhận diện được',
};
export const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB, theo quy ước các tool khác

// ---------- format helpers ----------
export function formatBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
  return n + ' B';
}
export function bytesToHex(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, '0');
  return s;
}
export function computeVerdict({ errors = 0, warnings = 0 } = {}) {
  if (errors > 0) return 'Lỗi';
  if (warnings > 0) return 'Cần xem lại';
  return 'Đạt';
}
export function verdictClass(v) {
  return v === 'Đạt' ? 'ok' : v === 'Cần xem lại' ? 'warn' : 'bad';
}
export function summarizeChecks(checks = []) {
  let passes = 0, warnings = 0, errors = 0;
  for (const c of checks) {
    if (c.status === 'pass') passes++;
    else if (c.status === 'warn') warnings++;
    else if (c.status === 'fail') errors++;
  }
  return { passes, warnings, errors, verdict: computeVerdict({ errors, warnings }) };
}

// SHA-256 qua WebCrypto (trình duyệt). Trả null khi không có subtle
// crypto (vd. trang http không an toàn) — app hiển thị rõ lý do.
export async function sha256Hex(buf) {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return null;
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return bytesToHex(new Uint8Array(digest));
  } catch {
    return null;
  }
}

// ---------- nhận diện định dạng bằng magic bytes ----------
function ascii(bytes, off, len) {
  let s = '';
  for (let i = off; i < Math.min(bytes.length, off + len); i++) s += String.fromCharCode(bytes[i]);
  return s;
}
function u32le(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}
function headText(bytes, maxLen = 8192) {
  const n = Math.min(bytes.length, maxLen);
  // Bỏ BOM UTF-8 nếu có.
  let start = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
  let s = '';
  for (let i = start; i < n; i++) {
    const b = bytes[i];
    if (b === 0) break; // gặp byte 0 -> không phải text
    s += String.fromCharCode(b);
  }
  return s;
}

// bytes: Uint8Array. fileName chỉ dùng làm gợi ý phụ khi magic bytes
// không đủ (vd. file .gltf rỗng phần đầu). Trả { format, confidence, detail }.
export function detectFormat(bytes, fileName = '') {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (b.length === 0) return { format: 'unknown', confidence: 'low', detail: 'File rỗng (0 byte).' };
  if (ascii(b, 0, 4) === 'glTF') return { format: 'glb', confidence: 'high', detail: 'Magic bytes "glTF" ở offset 0.' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a)
    return { format: 'png', confidence: 'high', detail: 'Chữ ký PNG 8 byte.' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return { format: 'jpg', confidence: 'high', detail: 'Marker SOI JPEG (FF D8 FF).' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP')
    return { format: 'webp', confidence: 'high', detail: 'Chunk RIFF/WEBP.' };
  if (ascii(b, 0, 20) === 'Kaydara FBX Binary  ' && b[20] === 0)
    return { format: 'fbx-binary', confidence: 'high', detail: 'Magic "Kaydara FBX Binary" + byte 0.' };
  const head = headText(b);
  const trimmed = head.replace(/^\s+/, '');
  if (trimmed.startsWith('; FBX'))
    return { format: 'fbx-text', confidence: 'high', detail: 'Bắt đầu bằng "; FBX" (FBX ASCII).' };
  // STL nhị phân: 84-byte header + uint32 số tam giác, khớp đúng kích thước file.
  if (b.length >= 84) {
    const triCount = u32le(b, 80);
    if (triCount > 0 && 84 + triCount * 50 === b.length) {
      const startsSolid = ascii(b, 0, 5) === 'solid';
      return { format: 'stl-binary', confidence: startsSolid ? 'medium' : 'high', detail: `Header 84 byte + ${triCount} tam giác × 50 byte khớp đúng kích thước file.` };
    }
  }
  if (/^solid[ \t\r\n]/.test(trimmed) && /facet\s+normal/i.test(head))
    return { format: 'stl-ascii', confidence: 'high', detail: 'Bắt đầu bằng "solid" và có khối "facet normal".' };
  if (trimmed.startsWith('{')) {
    if (/"asset"\s*:/.test(head)) return { format: 'gltf', confidence: 'high', detail: 'JSON object có khóa "asset" (glTF).' };
    if (/"(meshes|nodes|scenes|buffers)"\s*:/.test(head)) return { format: 'gltf', confidence: 'medium', detail: 'JSON object có khóa glTF (meshes/nodes/scenes/buffers) nhưng thiếu "asset".' };
  }
  // OBJ: các dòng đầu là lệnh v/vt/vn/f/o/g/mtllib/usemtl hoặc comment.
  const lines = head.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 20);
  const objLine = /^(v|vt|vn|vp|f|o|g|s|mtllib|usemtl|l|p)\s/;
  const hasV = lines.some((l) => /^v\s/.test(l));
  const objLines = lines.filter((l) => objLine.test(l) || l.startsWith('#')).length;
  if (hasV && lines.length > 0 && objLines === lines.length)
    return { format: 'obj', confidence: 'high', detail: `Các dòng đầu đều là lệnh OBJ (${objLines} dòng, có đỉnh "v ").` };
  if (hasV && objLines >= Math.max(1, Math.floor(lines.length / 2)))
    return { format: 'obj', confidence: 'medium', detail: 'Có đỉnh "v " và phần lớn dòng đầu là lệnh OBJ.' };
  if (ext === 'gltf' && trimmed.startsWith('{'))
    return { format: 'gltf', confidence: 'low', detail: 'Đuôi .gltf nhưng JSON không có khóa glTF quen thuộc.' };
  return { format: 'unknown', confidence: 'low', detail: 'Magic bytes / phần đầu file không khớp định dạng nào đã biết (GLB, glTF, FBX, OBJ, STL, PNG, JPG, WebP).' };
}

// ---------- đọc header GLB ----------
export function parseGLBHeader(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 12) return { valid: false, error: 'File ngắn hơn 12 byte, không đủ header GLB.' };
  if (ascii(b, 0, 4) !== 'glTF') return { valid: false, error: 'Magic bytes không phải "glTF".' };
  const version = u32le(b, 4);
  const declaredLength = u32le(b, 8);
  let off = 12, json = null, jsonError = null, binLength = 0, chunkCount = 0;
  while (off + 8 <= b.length) {
    const chunkLen = u32le(b, off);
    const chunkType = u32le(b, off + 4);
    chunkCount++;
    if (chunkType === 0x4e4f534a) { // 'JSON'
      try { json = JSON.parse(new TextDecoder().decode(b.subarray(off + 8, off + 8 + chunkLen))); }
      catch (e) { jsonError = 'Chunk JSON parse lỗi: ' + e.message; }
    } else if (chunkType === 0x004e4942) { // 'BIN\0'
      binLength = chunkLen;
    }
    off += 8 + chunkLen;
  }
  return { valid: true, version, declaredLength, actualLength: b.length, json, jsonError, binLength, chunkCount };
}

// ---------- kích thước ảnh (PNG / JPEG / WebP) ----------
export function parsePNGInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 24) return null;
  return { format: 'png', width: u32le(b, 16), height: u32le(b, 20), bitDepth: b[24], colorType: b[25] };
}
export function parseJPEGInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let off = 2;
  while (off + 9 < b.length) {
    if (b[off] !== 0xff) { off++; continue; }
    const marker = b[off + 1];
    if (marker === 0xd9) break; // EOI
    if (marker === 0xda) break; // SOS: hết header
    const len = (b[off + 2] << 8) | b[off + 3];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { format: 'jpg', height: (b[off + 5] << 8) | b[off + 6], width: (b[off + 7] << 8) | b[off + 8], precision: b[off + 4] };
    }
    off += 2 + len;
  }
  return null;
}
export function parseWebPInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8X') {
    const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    return { format: 'webp', width: w, height: h, variant: 'VP8X (lossless/có alpha)' };
  }
  if (chunk === 'VP8L') {
    const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { format: 'webp', width: 1 + (v & 0x3fff), height: 1 + ((v >> 14) & 0x3fff), variant: 'VP8L (lossless)' };
  }
  if (chunk === 'VP8 ') {
    const w = b[26] | (b[27] << 8);
    const h = b[28] | (b[29] << 8);
    return { format: 'webp', width: w & 0x3fff, height: h & 0x3fff, variant: 'VP8 (lossy)' };
  }
  return { format: 'webp', width: null, height: null, variant: chunk || 'không rõ' };
}

// ---------- kiểm tra text OBJ / STL ASCII (thuần) ----------
export function checkObjText(text) {
  const lines = text.split(/\r?\n/);
  let vertices = 0, faces = 0, badFaces = 0, maxIndex = 0, lineNo = 0, badFaceLines = [];
  for (const raw of lines) {
    lineNo++;
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v') vertices++;
    else if (parts[0] === 'f') {
      faces++;
      for (let i = 1; i < parts.length; i++) {
        const idx = parseInt(parts[i].split('/')[0], 10);
        if (Number.isNaN(idx)) { badFaces++; if (badFaceLines.length < 5) badFaceLines.push(lineNo); continue; }
        const abs = idx < 0 ? vertices + idx + 1 : idx; // chỉ số âm = đếm ngược từ đỉnh cuối (đã đọc tới đây)
        if (abs > maxIndex) maxIndex = abs;
        if (idx > 0 && idx > vertices) { badFaces++; if (badFaceLines.length < 5) badFaceLines.push(lineNo); }
      }
    }
  }
  return { vertices, faces, badFaces, maxIndex, badFaceLines, outOfRange: maxIndex > vertices };
}

// ---------- gợi ý tool ----------
export function suggestTool(format) {
  switch (format) {
    case 'glb': case 'gltf': case 'fbx-binary': case 'fbx-text': case 'obj': case 'stl-ascii': case 'stl-binary':
      return { href: 'model-validator.html', label: 'Model Validator', note: 'Kiểm tra cấu trúc, hình học, skin weight và clip của mô hình này.' };
    case 'png': case 'jpg': case 'webp':
      return { href: 'texture.html', label: 'Texture Optimizer', note: 'Tối ưu kích thước / nén ảnh này trước khi dùng làm texture.' };
    default:
      return null;
  }
}

// ---------- kiểm tra cấu trúc theo định dạng ----------
// Trả { format, formatLabel, confidence, checks, ...summary }.
// checks: [{ id, label, status: 'pass'|'warn'|'fail', detail }]
export function validateFileBytes(bytes, fileName = '') {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const det = detectFormat(b, fileName);
  const checks = [];
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });
  if (b.length === 0) add('empty', 'File không rỗng', 'fail', 'File 0 byte.');
  else add('size', 'Kích thước file', 'pass', formatBytes(b.length) + (b.length > MAX_FILE_BYTES ? ' — vượt giới hạn 100 MB của các tool.' : ''));
  if (b.length > MAX_FILE_BYTES) add('limit', 'Giới hạn 100 MB', 'warn', 'File vượt 100 MB — các tool trong repo chỉ nhận tối đa 100 MB.');
  add('detect', 'Nhận diện định dạng', det.format === 'unknown' ? 'fail' : det.confidence === 'high' ? 'pass' : 'warn',
    FORMAT_LABELS[det.format] + ' — ' + det.detail);

  if (det.format === 'glb') {
    const h = parseGLBHeader(b);
    add('glb-version', 'Phiên bản GLB', h.version === 2 ? 'pass' : 'fail', 'glTF version ' + h.version + (h.version === 2 ? '' : ' — tool chỉ hỗ trợ glTF 2.0.'));
    add('glb-length', 'Độ dài khai báo khớp file thật', h.declaredLength === h.actualLength ? 'pass' : 'fail',
      `Khai báo ${formatBytes(h.declaredLength)}, thực tế ${formatBytes(h.actualLength)}.`);
    if (h.jsonError) add('glb-json', 'Chunk JSON parse được', 'fail', h.jsonError);
    else if (!h.json) add('glb-json', 'Có chunk JSON', 'fail', 'Không tìm thấy chunk JSON.');
    else {
      add('glb-json', 'Chunk JSON parse được', 'pass', `${h.chunkCount} chunk(s), BIN ${formatBytes(h.binLength)}.`);
      const j = h.json;
      add('glb-asset', 'Có asset.version', j.asset && j.asset.version ? 'pass' : 'fail', j.asset ? 'asset.version = ' + (j.asset.version || '(thiếu)') : 'Thiếu object "asset".');
      const binLen = h.binLength;
      let badBV = 0;
      for (const bv of j.bufferViews || []) {
        const end = (bv.byteOffset || 0) + bv.byteLength;
        if (end > binLen) badBV++;
      }
      add('glb-bufferviews', 'bufferViews nằm trong chunk BIN', badBV === 0 ? 'pass' : 'fail', `${(j.bufferViews || []).length} bufferView(s), ${badBV} cái tràn khỏi BIN (${formatBytes(binLen)}).`);
      let badAcc = 0;
      for (const acc of j.accessors || []) {
        if (acc.bufferView !== undefined && !(j.bufferViews || [])[acc.bufferView]) badAcc++;
      }
      add('glb-accessors', 'accessors trỏ tới bufferView có thật', badAcc === 0 ? 'pass' : 'fail', `${(j.accessors || []).length} accessor(s), ${badAcc} cái trỏ sai.`);
      let badImg = 0, extImg = 0;
      for (const img of j.images || []) {
        if (img.bufferView !== undefined && !(j.bufferViews || [])[img.bufferView]) badImg++;
        if (img.uri && !img.uri.startsWith('data:')) extImg++;
      }
      add('glb-images', 'Texture tham chiếu có thật trong file', badImg === 0 ? 'pass' : 'fail', `${(j.images || []).length} image(s), ${badImg} bufferView sai, ${extImg} uri ngoài (file texture rời, không kèm trong GLB).`);
      if (extImg > 0) add('glb-extimg', 'Texture ngoài', 'warn', `${extImg} texture trỏ tới file rời — mở bằng Trình xem 3D có thể thiếu texture.`);
      const skin = detectSkinnedGLTF(j);
      add('glb-skin', 'File đã rig (skinned)', skin.isSkinned ? 'warn' : 'pass',
        skin.isSkinned ? `${skin.skinCount} skin(s), ${skin.jointCount} joint(s) — các tool chỉ xử lý hình học, không giữ skin/binding khi xuất.` : 'File tĩnh, không có skin/skeleton.');
    }
  } else if (det.format === 'gltf') {
    let j = null;
    try { j = JSON.parse(new TextDecoder().decode(b)); } catch (e) { add('gltf-json', 'JSON parse được', 'fail', e.message); }
    if (j) {
      add('gltf-json', 'JSON parse được', 'pass', 'glTF JSON hợp lệ.');
      add('gltf-asset', 'Có asset.version', j.asset && j.asset.version ? 'pass' : 'fail', j.asset ? 'asset.version = ' + (j.asset.version || '(thiếu)') : 'Thiếu object "asset".');
      const extBuf = (j.buffers || []).filter((x) => x.uri && !x.uri.startsWith('data:')).length;
      if (extBuf > 0) add('gltf-buf', 'Buffer ngoài (.bin rời)', 'warn', `${extBuf} buffer trỏ tới file rời — cần đặt file .bin cạnh file .gltf thì mới mở đủ.`);
      else add('gltf-buf', 'Buffer kèm trong file', 'pass', `${(j.buffers || []).length} buffer(s), đều là data URI hoặc không cần file rời.`);
    }
  } else if (det.format === 'fbx-binary') {
    const ver = b.length >= 27 ? u32le(b, 23) : 0;
    add('fbx-version', 'Phiên bản FBX', ver >= 7000 ? 'pass' : 'warn', 'FBX version ' + ver + (ver >= 7000 ? '' : ' — bản FBX cũ, loader có thể không đọc hết.'));
    add('fbx-scope', 'Phạm vi kiểm tra', 'warn', 'Chỉ kiểm tra header FBX nhị phân — không parse toàn bộ cây node FBX trong bản clone này.');
  } else if (det.format === 'fbx-text') {
    const t = headText(b, 65536);
    add('fbx-header', 'Có khối FBXHeaderExtension', /FBXHeaderExtension/.test(t) ? 'pass' : 'warn', 'FBX ASCII: header extension ' + (/FBXHeaderExtension/.test(t) ? 'có.' : 'không thấy trong 64 KB đầu.'));
    add('fbx-objects', 'Có khối Objects', /^\s*Objects\s*:/m.test(t) ? 'pass' : 'warn', 'Khối Objects ' + (/^\s*Objects\s*:/m.test(t) ? 'có.' : 'không thấy trong 64 KB đầu.'));
  } else if (det.format === 'obj') {
    const info = checkObjText(new TextDecoder().decode(b));
    add('obj-verts', 'Có đỉnh', info.vertices > 0 ? 'pass' : 'fail', `${info.vertices} đỉnh (v).`);
    add('obj-faces', 'Có mặt', info.faces > 0 ? 'pass' : 'warn', `${info.faces} mặt (f).`);
    add('obj-indices', 'Chỉ số mặt hợp lệ', info.badFaces === 0 ? 'pass' : 'fail',
      info.badFaces === 0 ? `Chỉ số lớn nhất ${info.maxIndex} ≤ ${info.vertices} đỉnh.` : `${info.badFaces} chỉ số mặt vượt quá ${info.vertices} đỉnh (dòng ${info.badFaceLines.join(', ')}).`);
  } else if (det.format === 'stl-ascii') {
    const t = headText(b, b.length);
    const facets = (t.match(/facet\s+normal/gi) || []).length;
    add('stl-facets', 'Có facet', facets > 0 ? 'pass' : 'fail', `${facets} facet(s).`);
    add('stl-end', 'Có "endsolid"', /endsolid/i.test(t) ? 'pass' : 'warn', 'File STL ASCII ' + (/endsolid/i.test(t) ? 'đóng khối endsolid.' : 'thiếu endsolid — có thể bị cắt ngang.'));
  } else if (det.format === 'stl-binary') {
    const triCount = u32le(b, 80);
    add('stl-count', 'Số tam giác khớp kích thước file', 84 + triCount * 50 === b.length ? 'pass' : 'fail', `${triCount} tam giác, 84 + n×50 = ${formatBytes(84 + triCount * 50)} so với file ${formatBytes(b.length)}.`);
  } else if (det.format === 'png') {
    const info = parsePNGInfo(b);
    add('png-ihdr', 'Kích thước ảnh (IHDR)', info && info.width > 0 && info.height > 0 ? 'pass' : 'fail', info ? `${info.width}×${info.height} px, bit depth ${info.bitDepth}.` : 'Không đọc được IHDR.');
    add('png-iend', 'Có chunk IEND (file đủ)', ascii(b, b.length - 12, 4) === 'IEND' ? 'pass' : 'warn', 'Chunk cuối ' + (ascii(b, b.length - 12, 4) === 'IEND' ? 'là IEND — file đủ.' : 'không phải IEND — file có thể bị cắt ngang.'));
  } else if (det.format === 'jpg') {
    const info = parseJPEGInfo(b);
    add('jpg-sof', 'Khung ảnh (SOF) + kích thước', info ? 'pass' : 'fail', info ? `${info.width}×${info.height} px.` : 'Không tìm thấy khung SOF trong header.');
    add('jpg-eoi', 'Có marker EOI (file đủ)', b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9 ? 'pass' : 'warn', 'Marker cuối ' + (b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9 ? 'là EOI — file đủ.' : 'không phải EOI — file có thể bị cắt ngang.'));
  } else if (det.format === 'webp') {
    const info = parseWebPInfo(b);
    const riffSize = u32le(b, 4);
    add('webp-riff', 'Kích thước RIFF khớp file', riffSize + 8 === b.length ? 'pass' : 'warn', `RIFF khai báo ${formatBytes(riffSize + 8)}, file ${formatBytes(b.length)}.`);
    add('webp-dims', 'Kích thước ảnh', info && info.width ? 'pass' : 'warn', info ? `${info.width}×${info.height} px (${info.variant}).` : 'Không đọc được kích thước.');
  } else {
    add('unknown', 'Định dạng không nhận diện được', 'fail', det.detail + ' Thử mở bằng Model Validator nếu đây là file mô hình 3D.');
  }
  const summary = summarizeChecks(checks);
  return {
    format: det.format, formatLabel: FORMAT_LABELS[det.format], confidence: det.confidence, detail: det.detail,
    fileSize: b.length, checks, ...summary,
    suggestion: suggestTool(det.format),
  };
}

// ---------- app trình duyệt ----------
const $ = (id) => document.getElementById(id);
function toast(msg) {
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 4000);
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: kéo-thả hoặc chọn một file bất kỳ.',
    'Tiếp theo: xem kết quả kiểm tra, rồi xuất báo cáo JSON.',
    'Xong — báo cáo JSON sẵn sàng để tải xuống.',
  ][n] || '';
}
function statusBadge(v) {
  return v === 'pass' ? '<span class="status ok">Đạt</span>' : v === 'warn' ? '<span class="status" style="background:#3a2f10;color:#ffd43b">Cảnh báo</span>' : '<span class="status bad">Lỗi</span>';
}
let lastResult = null, lastFile = null, lastHash = null;

async function handleFile(file) {
  if (!file) return;
  $('char-status').textContent = 'Đang kiểm tra…';
  $('char-status').className = 'status';
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  lastHash = await sha256Hex(buf);
  lastResult = validateFileBytes(bytes, file.name);
  lastFile = file;
  setStep(1);
  const r = lastResult;
  const st = $('char-status');
  st.textContent = r.formatLabel + ' — ' + r.verdict;
  st.className = 'status ' + (r.verdict === 'Đạt' ? 'ok' : r.verdict === 'Lỗi' ? 'bad' : '');
  const rows = r.checks.map((c) => `<tr><td>${c.label}</td><td>${statusBadge(c.status)}</td><td class="muted">${c.detail}</td></tr>`).join('');
  $('fv-results').innerHTML = `
    <p><b>${file.name}</b> — ${formatBytes(file.size)} · ${r.formatLabel} · nhận diện: ${r.confidence === 'high' ? 'chắc chắn' : r.confidence === 'medium' ? 'khá chắc' : 'không chắc'}.</p>
    <p>SHA-256: <code>${lastHash || 'không tính được — trình duyệt cần HTTPS/localhost để dùng WebCrypto (MD5 không có sẵn trong WebCrypto nên tool chỉ dùng SHA-256).'}</code></p>
    <p>Kết quả: <b>${r.passes} đạt</b> · <b class="warn">${r.warnings} cảnh báo</b> · <b style="color:var(--bad)">${r.errors} lỗi</b> — Verdict: <b>${r.verdict}</b></p>
    <table class="check-table"><thead><tr><th>Kiểm tra</th><th>Kết quả</th><th>Chi tiết</th></tr></thead><tbody>${rows}</tbody></table>
    ${r.suggestion ? `<p class="suggest">Gợi ý: mở file này bằng <a href="${r.suggestion.href}">${r.suggestion.label}</a> — ${r.suggestion.note}</p>`
      : `<p class="muted">Không có tool phù hợp trong repo cho định dạng này.</p>`}`;
  $('btn-export').disabled = false;
  toast('Đã kiểm tra xong: ' + r.verdict);
}
function downloadReport() {
  if (!lastResult || !lastFile) return;
  const report = {
    tool: '3D File Validator (bản clone — vòng 5, phase 5D)',
    generatedAt: new Date().toISOString(),
    note: 'Nhận diện bằng magic bytes + kiểm tra header/cấu trúc trong trình duyệt. Không phải bộ kiểm tra gốc của 3DLabTools (20 tool gốc đang "Sắp ra mắt").',
    file: { name: lastFile.name, size: lastFile.size, sha256: lastHash },
    result: lastResult,
  };
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = lastFile.name.replace(/\.[^.]+$/, '') + '-file-report.json';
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
  const dz = $('drop-zone');
  if (dz) {
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
    dz.addEventListener('drop', (e) => handleFile(e.dataTransfer.files[0]));
    dz.addEventListener('click', () => $('file-input').click());
  }
  setStep(0);
}
// Module này vừa là app của trang file-validator.html, vừa là thư viện
// hàm thuần cho model-metadata / model-validator (import formatBytes,
// detectFormat, parseGLBHeader, validateFileBytes...). Chỉ auto-init
// khi trang nạp file này làm script chính: nếu init chạy trên trang
// khác, nó gắn nhầm nút/file-input của trang đó (gây double-binding:
// nút What bật/tắt 2 lần, nút Export tải 2 file JSON, handleFile của
// file-validator chạy song song với handleFile của trang) rồi crash ở
// drop-zone/fv-results vì 2 phần tử đó không tồn tại trên trang khác
// ('Cannot read properties of null (reading addEventListener)' lúc tải
// + 'Cannot set properties of null (setting innerHTML)' lúc nhập).
// Kiểm tra bằng thẻ <script> của trang: trang khác chỉ import module
// này, không có thẻ script nào trỏ tới nó.
function isOwnPage() {
  return !!document.querySelector('script[src$="file-validator-app.js"]');
}
if (typeof document !== 'undefined' && isOwnPage()) init();
