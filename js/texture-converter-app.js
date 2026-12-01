// texture-converter-app.js — Texture Converter (browser UI; pure helpers
// below run under plain Node and are unit-tested by test/test-round5c.js).
// Flow: 1. Chọn nhiều ảnh (PNG/JPG/WebP) · 2. Chọn định dạng đích +
// resize · 3. Chuyển đổi (canvas.toBlob) · 4. Tải từng ảnh xuống hoặc
// tải TẤT CẢ trong 1 file ZIP (ZIP store tự viết, không nén, không cần
// server hay CDN — xem buildZipStore/ZipStore).
//
// GHI RÕ: ảnh có kênh alpha (PNG) chuyển sang JPG sẽ mất alpha (nền
// đen) — UI cảnh báo trước khi chuyển. ZIP chỉ ĐÓNG GÓI các file đã
// chuyển xong, không nén thêm (ảnh đã nén sẵn bằng codec của nó).
import { formatBytes } from './glb-converter-app.js';

export { formatBytes };

export const IMAGE_FORMATS = [
  { id: 'png', label: 'PNG', mime: 'image/png', ext: 'png', supportsAlpha: true },
  { id: 'jpg', label: 'JPG', mime: 'image/jpeg', ext: 'jpg', supportsAlpha: false },
  { id: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp', supportsAlpha: true },
];

export function formatById(id) {
  return IMAGE_FORMATS.find((f) => f.id === id) || null;
}

export function mimeForFormat(id) {
  const f = formatById(id);
  return f ? f.mime : null;
}

export function isSupportedImage(name) {
  return /\.(png|jpe?g|webp)$/i.test(name || '');
}

export function extOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

// Tên file đích: giữ tên gốc, đổi đuôi theo định dạng đích.
export function convertFileName(name, targetFormat) {
  const f = formatById(targetFormat);
  if (!f) throw new Error('Định dạng đích không hỗ trợ: ' + targetFormat);
  return (name || 'image').replace(/\.[A-Za-z0-9]+$/, '') + '.' + f.ext;
}

// Tính kích thước sau resize: giữ tỉ lệ, cạnh dài nhất <= maxDim.
// maxDim null/0 = giữ nguyên. Không phóng to ảnh nhỏ hơn maxDim.
export function resizeDimensions(width, height, maxDim) {
  if (!maxDim || maxDim <= 0) return { width, height, changed: false };
  const longest = Math.max(width, height);
  if (longest <= maxDim) return { width, height, changed: false };
  const scale = maxDim / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    changed: true,
  };
}

// Cảnh báo mất alpha khi đích là JPG mà nguồn có thể có alpha (PNG/WebP).
export function alphaLossWarning(sourceNames, targetFormat) {
  const f = formatById(targetFormat);
  if (f && f.supportsAlpha) return null;
  const risky = (sourceNames || []).filter((n) => /\.(png|webp)$/i.test(n));
  if (!risky.length) return null;
  return `JPG không giữ kênh alpha: ${risky.length} ảnh PNG/WebP (${risky.slice(0, 3).join(', ')}${risky.length > 3 ? ', …' : ''}) sẽ mất vùng trong suốt (nền đen).`;
}

// ---------- ZIP store tự viết (không nén, không cần thư viện ngoài) ----------
// Đủ để đóng gói các file đã chuyển thành 1 file .zip tải xuống trong
// trình duyệt. Không nén (method 0 = stored) vì ảnh PNG/JPG/WebP đã
// nén sẵn — nén thêm không nhỏ đi bao nhiêu mà tốn CPU. Ghi đúng
// CRC-32 + local header + central directory + EOCD nên mở được bằng
// unzip / 7-Zip / trình giải nén của Windows/macOS.

// CRC-32 (IEEE 802.3, đa thức 0xEDB88320), trả về uint32 không dấu.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || []);
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const d = date instanceof Date ? date : new Date();
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  return {
    time: ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((Math.floor(d.getSeconds() / 2)) & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0xf) << 5) | (d.getDate() & 0x1f),
  };
}

function utf8Bytes(str) {
  return new TextEncoder().encode(str);
}

// Tên file duy nhất trong ZIP: nếu trùng tên thì thêm " (2)", " (3)"…
// trước đuôi (vd. a.webp, a (2).webp) thay vì ghi đè im lặng.
export function uniqueZipName(name, used) {
  if (!used.has(name)) return name;
  const m = /^(.*?)(\.[A-Za-z0-9]+)?$/.exec(name || 'file');
  const base = m[1] || 'file', ext = m[2] || '';
  let i = 2;
  while (used.has(`${base} (${i})${ext}`)) i++;
  return `${base} (${i})${ext}`;
}

export class ZipStore {
  constructor() {
    this.entries = []; // [{name, data: Uint8Array, crc, time, date}]
  }

  get count() { return this.entries.length; }

  get totalBytes() {
    return this.entries.reduce((s, e) => s + e.data.length, 0);
  }

  add(name, data) {
    if (typeof name !== 'string' || !name) throw new Error('Tên file trong ZIP phải là chuỗi khác rỗng.');
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || []);
    const { time, date } = dosDateTime();
    this.entries.push({ name, data: bytes, crc: crc32(bytes), time, date });
    return this;
  }

  // Trả về Uint8Array là toàn bộ file .zip (stored, không nén).
  finish() {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const e of this.entries) {
      const nameBytes = utf8Bytes(e.name);
      const local = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(local.buffer);
      ldv.setUint32(0, 0x04034b50, true); // PK\x03\x04
      ldv.setUint16(4, 20, true); // version needed
      ldv.setUint16(6, 0x0800, true); // flag: UTF-8 tên file
      ldv.setUint16(8, 0, true); // method 0 = stored
      ldv.setUint16(10, e.time, true);
      ldv.setUint16(12, e.date, true);
      ldv.setUint32(14, e.crc, true);
      ldv.setUint32(18, e.data.length, true); // compressed size = stored
      ldv.setUint32(22, e.data.length, true); // uncompressed size
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true); // extra length
      local.set(nameBytes, 30);
      localParts.push(local, e.data);
      const central = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(central.buffer);
      cdv.setUint32(0, 0x02014b50, true); // PK\x01\x02
      cdv.setUint16(4, 20, true); // version made by
      cdv.setUint16(6, 20, true); // version needed
      cdv.setUint16(8, 0x0800, true); // flag UTF-8
      cdv.setUint16(10, 0, true); // method stored
      cdv.setUint16(12, e.time, true);
      cdv.setUint16(14, e.date, true);
      cdv.setUint32(16, e.crc, true);
      cdv.setUint32(20, e.data.length, true);
      cdv.setUint32(24, e.data.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true); // extra
      cdv.setUint16(32, 0, true); // comment
      cdv.setUint16(34, 0, true); // disk number
      cdv.setUint16(36, 0, true); // internal attrs
      cdv.setUint32(38, 0, true); // external attrs
      cdv.setUint32(42, offset, true); // offset của local header
      central.set(nameBytes, 46);
      centralParts.push(central);
      offset += local.length + e.data.length;
    }
    const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true); // PK\x05\x06
    edv.setUint16(4, 0, true); // disk
    edv.setUint16(6, 0, true); // disk của central dir
    edv.setUint16(8, this.entries.length, true);
    edv.setUint16(10, this.entries.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, offset, true);
    edv.setUint16(20, 0, true); // comment length
    const total = offset + centralSize + 22;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of localParts) { out.set(p, pos); pos += p.length; }
    for (const p of centralParts) { out.set(p, pos); pos += p.length; }
    out.set(eocd, pos);
    return out;
  }
}

// Tiện ích 1 lần gọi: [{name, data}] -> Uint8Array (.zip).
export function buildZipStore(files) {
  const zip = new ZipStore();
  for (const f of files || []) zip.add(f.name, f.data);
  return zip.finish();
}

// Đọc lại tên các entry từ central directory của 1 file .zip (để test
// và kiểm chứng ZIP xuất ra có đủ file). Trả về [] khi không phải ZIP.
export function zipEntryNames(zipBytes) {
  const bytes = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes || []);
  if (bytes.length < 22) return [];
  // EOCD nằm ở cuối (không comment) — quét ngược tối đa 64KB + 22.
  let eocd = -1;
  const start = Math.max(0, bytes.length - 22 - 65536);
  for (let i = bytes.length - 22; i >= start; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) return [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const names = [];
  const dec = new TextDecoder('utf-8');
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    names.push(dec.decode(bytes.subarray(off + 46, off + 46 + nameLen)));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

// ---------- browser app (no three.js needed) ----------
const $ = (id) => document.getElementById(id);

let files = []; // [{file, name, size, width, height, status, outBlob, outName, outBytes}]
let targetFormat = 'webp';
let quality = 0.85;
let maxDim = 0; // 0 = giữ nguyên
let convBarWrap = null; // {bar, signal} từ autogen-progress (tạo lười)

function toast(msg) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 4000);
}
function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  const next = $('next-label');
  if (next) next.textContent = [
    'Tiếp theo: chọn một hoặc nhiều ảnh PNG / JPG / WebP.',
    'Tiếp theo: chọn định dạng đích, resize rồi bấm “Chuyển đổi tất cả”.',
    'Tiếp theo: tải từng ảnh đã chuyển xuống, hoặc tải tất cả trong 1 file ZIP.',
    'Xong — ảnh đã chuyển sẵn sàng để tải xuống.',
  ][n] || '';
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được ảnh: ' + file.name)); };
    img.src = url;
  });
}

function renderList() {
  const el = $('img-list');
  if (!el) return;
  if (!files.length) {
    el.innerHTML = '<p class="muted">Chưa chọn ảnh nào. Chọn nhiều file cùng lúc được.</p>';
    return;
  }
  el.innerHTML = files.map((f, i) => {
    const dims = f.width ? `${f.width}×${f.height}` : '—';
    const target = f.width ? resizeDimensions(f.width, f.height, maxDim) : null;
    const out = f.outBlob ? `${convertFileName(f.name, targetFormat)} · ${formatBytes(f.outBytes)}` : 'chưa chuyển';
    return `<tr><td>${f.name}</td><td>${dims}</td><td>${formatBytes(f.size)}</td>` +
      `<td>${target && target.changed ? `→ ${target.width}×${target.height}` : 'giữ nguyên'}</td>` +
      `<td>${f.status}</td><td>${out}</td>` +
      `<td>${f.outBlob ? `<button data-dl="${i}">Tải xuống</button>` : ''}</td></tr>`;
  }).join('');
  el.querySelectorAll('[data-dl]').forEach((b) => {
    b.onclick = () => {
      const f = files[+b.dataset.dl];
      if (f && f.outBlob) download(f.outBlob, f.outName);
    };
  });
  const warn = alphaLossWarning(files.map((f) => f.name), targetFormat);
  const warnEl = $('alpha-warn');
  if (warnEl) { warnEl.textContent = warn || ''; warnEl.hidden = !warn; }
  const done = files.filter((f) => f.outBlob).length;
  const dlAll = $('btn-download-all');
  if (dlAll) dlAll.disabled = done === 0;
  const dlZip = $('btn-download-zip');
  if (dlZip) dlZip.disabled = done === 0;
  const summary = $('img-summary');
  if (summary) summary.textContent = `${files.length} ảnh · ${done} đã chuyển · đích ${targetFormat.toUpperCase()}${maxDim ? ` · tối đa ${maxDim}px` : ''}`;
}

async function onFiles(list) {
  const picked = [...list].filter((f) => isSupportedImage(f.name));
  const skipped = list.length - picked.length;
  if (skipped) toast(`Bỏ qua ${skipped} file không phải PNG/JPG/WebP.`);
  if (!picked.length) return;
  for (const file of picked) {
    const item = { file, name: file.name, size: file.size, width: 0, height: 0, status: 'Đang đọc…', outBlob: null, outName: '', outBytes: 0 };
    files.push(item);
    renderList();
    try {
      const img = await loadImage(file);
      item.width = img.naturalWidth;
      item.height = img.naturalHeight;
      item.status = 'Sẵn sàng';
    } catch (e) {
      item.status = 'Lỗi: ' + e.message;
    }
  }
  renderList();
  setStep(1);
}

async function convertOne(item) {
  const img = await loadImage(item.file);
  const r = resizeDimensions(img.naturalWidth, img.naturalHeight, maxDim);
  const canvas = document.createElement('canvas');
  canvas.width = r.width;
  canvas.height = r.height;
  const ctx = canvas.getContext('2d');
  if (targetFormat === 'jpg') { ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, r.width, r.height); }
  ctx.drawImage(img, 0, 0, r.width, r.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeForFormat(targetFormat), quality));
  if (!blob) throw new Error(`Trình duyệt không hỗ trợ xuất ${targetFormat.toUpperCase()} (canvas.toBlob trả về null). Thử PNG/JPG.`);
  return blob;
}

// Thanh tiến trình dùng chung (js/autogen-progress.js, KHÔNG sửa file
// đó). Import động trong hàm để không chạm khối import ở đầu file và
// để các hàm thuần phía trên vẫn import được dưới Node. Slot chứa bar
// được tạo bằng JS trong init() (không sửa HTML).
async function ensureConvBar() {
  if (convBarWrap) return convBarWrap;
  const { wireAutoGenBar } = await import('./autogen-progress.js');
  const slot = $('conv-progress-slot');
  if (!slot) throw new Error('Không có chỗ đặt thanh tiến trình (conv-progress-slot).');
  convBarWrap = wireAutoGenBar(slot);
  return convBarWrap;
}

async function onConvertAll() {
  if (!files.length) return;
  let barWrap;
  try {
    barWrap = await ensureConvBar();
  } catch (e) {
    console.error(e);
    toast('Không tạo được thanh tiến trình: ' + e.message);
    return;
  }
  const { runSteps } = await import('./autogen-progress.js');
  $('btn-convert').disabled = true;
  const warn = alphaLossWarning(files.map((f) => f.name), targetFormat);
  if (warn) toast(warn);
  let ok = 0, fail = 0;
  const bar = barWrap.bar;
  bar.start(files.length, 'Chuẩn bị chuyển đổi…');
  // Mỗi ảnh là 1 bước: % = số ảnh đã chuyển / tổng số ảnh (số đo thật).
  // Lỗi 1 ảnh không dừng cả loạt (ghi lại rồi chuyển ảnh tiếp theo).
  // Hủy dừng giữa các ảnh; ảnh đã chuyển xong vẫn giữ lại để tải.
  const result = await runSteps(files.map((item) => ({
    label: `Chuyển ${item.name}`,
    run: async ({ progress }) => {
      item.status = 'Đang chuyển…';
      renderList();
      try {
        const blob = await convertOne(item);
        item.outBlob = blob;
        item.outBytes = blob.size;
        item.outName = convertFileName(item.name, targetFormat);
        item.status = 'Xong';
        ok++;
      } catch (e) {
        console.error(e);
        item.status = 'Lỗi: ' + e.message;
        fail++;
      }
      renderList();
      progress(1);
      return item.status;
    },
  })), { bar, signal: barWrap.signal });
  $('btn-convert').disabled = false;
  renderList();
  if (result.cancelled) {
    toast(`Đã hủy sau ${ok + fail}/${files.length} ảnh — ảnh chuyển xong vẫn giữ lại để tải.`);
    return;
  }
  if (ok) {
    setStep(2);
    bar.complete('Chuyển xong');
  } else {
    bar.fail('Chuyển đổi thất bại');
  }
  toast(`Đã chuyển ${ok}/${files.length} ảnh sang ${targetFormat.toUpperCase()}${fail ? ` (${fail} lỗi)` : ''}. Tải từng file xuống, hoặc bấm “Tải tất cả (.zip)” để tải 1 file ZIP.`);
}

async function onDownloadZip() {
  const done = files.filter((f) => f.outBlob);
  if (!done.length) return;
  let barWrap;
  try {
    barWrap = await ensureConvBar();
  } catch (e) {
    console.error(e);
    toast('Không tạo được thanh tiến trình: ' + e.message);
    return;
  }
  const { runSteps } = await import('./autogen-progress.js');
  const zipBtn = $('btn-download-zip');
  if (zipBtn) zipBtn.disabled = true;
  const zip = new ZipStore();
  const used = new Set();
  const bar = barWrap.bar;
  // Mỗi file là 1 bước (thêm vào ZIP) + 1 bước cuối tải ZIP xuống.
  // Tên trùng nhau được đổi thành "tên (2).ext" thay vì ghi đè.
  bar.start(done.length + 1, 'Chuẩn bị đóng gói ZIP…');
  const result = await runSteps([
    ...done.map((f) => ({
      label: `Thêm ${f.outName} vào ZIP`,
      run: async ({ progress }) => {
        const name = uniqueZipName(f.outName, used);
        used.add(name);
        zip.add(name, new Uint8Array(await f.outBlob.arrayBuffer()));
        progress(1);
        return name;
      },
    })),
    {
      label: 'Tải file ZIP xuống',
      run: async ({ progress }) => {
        const bytes = zip.finish();
        download(new Blob([bytes], { type: 'application/zip' }), `texture-converted-${targetFormat}.zip`);
        progress(1);
        return bytes.length;
      },
    },
  ], { bar, signal: barWrap.signal });
  if (zipBtn) zipBtn.disabled = false;
  renderList();
  if (result.cancelled) {
    toast('Đã hủy đóng gói ZIP — chưa tải file nào xuống.');
    return;
  }
  if (result.error) {
    bar.fail(result.error.message);
    toast('Không đóng gói được ZIP: ' + result.error.message);
    return;
  }
  bar.complete('Đóng gói xong');
  setStep(3);
  toast(`Đã tải ZIP: ${done.length} file trong 1 file texture-converted-${targetFormat}.zip (ZIP store, không nén thêm).`);
}

function init() {
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => { const d = $('flow-dialog'); if (d) d.showModal(); };
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('btn-upload').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => { onFiles([...e.target.files]); e.target.value = ''; });
  document.querySelectorAll('input[name="target"]').forEach((r) => {
    r.addEventListener('change', () => { targetFormat = r.value; renderList(); });
  });
  $('sel-maxdim').addEventListener('change', (e) => {
    maxDim = parseInt(e.target.value, 10) || 0;
    renderList();
  });
  $('opt-quality').addEventListener('input', (e) => { quality = parseFloat(e.target.value); $('quality-val').textContent = quality.toFixed(2); });
  $('btn-convert').onclick = onConvertAll;
  $('btn-download-all').onclick = () => {
    const done = files.filter((f) => f.outBlob);
    done.forEach((f, i) => setTimeout(() => download(f.outBlob, f.outName), i * 500));
    setStep(3);
    toast(`Đang tải ${done.length} file, từng file một. Muốn 1 file duy nhất: bấm “Tải tất cả (.zip)”.`);
  };
  // Nút ZIP tạo bằng JS (không sửa HTML): nằm cạnh "Tải tất cả".
  const dlAll = $('btn-download-all');
  if (dlAll && !$('btn-download-zip')) {
    const zipBtn = document.createElement('button');
    zipBtn.id = 'btn-download-zip';
    zipBtn.className = 'primary';
    zipBtn.textContent = 'Tải tất cả (.zip)';
    zipBtn.disabled = true;
    zipBtn.onclick = onDownloadZip;
    dlAll.after(zipBtn);
  }
  // Slot cho thanh tiến trình (tạo bằng JS — không sửa HTML).
  const stateAside = document.querySelector('.state');
  if (stateAside && !$('conv-progress-slot')) {
    const slot = document.createElement('div');
    slot.id = 'conv-progress-slot';
    stateAside.appendChild(slot);
  }
  $('btn-clear').onclick = () => { files = []; renderList(); setStep(0); };
  renderList();
  setStep(0);
}

if (typeof document !== 'undefined') init();
