// texture-converter-app.js — Texture Converter (browser UI; pure helpers
// below run under plain Node and are unit-tested by test/test-round5c.js).
// Flow: 1. Chọn nhiều ảnh (PNG/JPG/WebP) · 2. Chọn định dạng đích +
// resize · 3. Chuyển đổi (canvas.toBlob) · 4. Tải từng ảnh xuống.
//
// GHI RÕ: trình duyệt KHÔNG đóng gói ZIP — mỗi ảnh tải xuống riêng
// (nút “Tải tất cả” tải lần lượt từng file). Ảnh có kênh alpha (PNG)
// chuyển sang JPG sẽ mất alpha (nền đen) — UI cảnh báo trước khi chuyển.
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

// ---------- browser app (no three.js needed) ----------
const $ = (id) => document.getElementById(id);

let files = []; // [{file, name, size, width, height, status, outBlob, outName, outBytes}]
let targetFormat = 'webp';
let quality = 0.85;
let maxDim = 0; // 0 = giữ nguyên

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
    'Tiếp theo: tải từng ảnh đã chuyển xuống (không đóng gói ZIP).',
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

async function onConvertAll() {
  if (!files.length) return;
  $('btn-convert').disabled = true;
  const warn = alphaLossWarning(files.map((f) => f.name), targetFormat);
  if (warn) toast(warn);
  let ok = 0, fail = 0;
  for (const item of files) {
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
  }
  $('btn-convert').disabled = false;
  if (ok) setStep(2);
  toast(`Đã chuyển ${ok}/${files.length} ảnh sang ${targetFormat.toUpperCase()}${fail ? ` (${fail} lỗi)` : ''}. Tải từng file xuống — trình duyệt không đóng gói ZIP.`);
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
    toast(`Đang tải ${done.length} file, từng file một (không đóng gói ZIP).`);
  };
  $('btn-clear').onclick = () => { files = []; renderList(); setStep(0); };
  renderList();
  setStep(0);
}

if (typeof document !== 'undefined') init();
