// texture-compressor-app.js — Texture Compressor (vòng 5A, phase 5A).
// Pure logic ở đầu file (không import three) nên chạy được dưới Node
// để test — harness test/test-round5a.js import trực tiếp file này.
// Phần chạy trình duyệt ở cuối file, chỉ chạy khi có `document`.
// (Tool này không cần three.js hay viewport 3D — chỉ dùng canvas.)
//
// Tool gốc trên 3DLabTools ghi "Sắp ra mắt" nên không có giao diện thật
// để đối chiếu — đây là thiết kế bản gốc theo quy ước site: xử lý local
// trong trình duyệt, khung tool chung, flow Import → Nén → Tải xuống.
//
// ⚠ GHI RÕ TRONG UI (không bịa): trình duyệt KHÔNG có encoder KTX2 /
// Basis, nên "nén texture" ở đây là resize + mã hoá lại bằng canvas
// (PNG/JPG/WebP) — KHÔNG phải KTX2/Basis. Muốn KTX2: dùng công cụ
// Basis Universal (KTX-Software) trên máy tính.
//
// Hai nguồn ảnh:
//  - Import ảnh trực tiếp (PNG/JPG/WebP).
//  - Trích texture nhúng từ GLB đã import (liệt kê ảnh nhúng trong file).
export const TEXCOMP_FORMATS = ['png', 'jpg', 'webp'];
export const TEXCOMP_RESIZE_OPTIONS = [512, 1024, 2048];
export const TEXCOMP_IMPORT_ACCEPT = 'image/png,image/jpeg,image/webp,.glb';

// Cảnh báo xấp xỉ — hiển thị nguyên văn trong UI và được harness assert.
export const KTX2_NOTE =
  'Không có encoder KTX2/Basis trong trình duyệt — nén ở đây là resize + mã hoá lại bằng canvas (PNG/JPG/WebP), KHÔNG phải KTX2/Basis. Muốn KTX2: dùng Basis Universal (KTX-Software) trên máy tính.';

export const TEXCOMP_LIMITS = {
  maxFileBytes: 100 * 1024 * 1024, // 100 MB cho file GLB nguồn
  maxImages: 50,                  // tối đa 50 ảnh mỗi lần nén
};

// ---------- pure helpers ----------
export function clampNumber(v, min, max) {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}
export function clampQuality(q) {
  return clampNumber(q, 0.1, 1);
}
export function isImageFormat(format) {
  return TEXCOMP_FORMATS.includes(String(format || '').toLowerCase());
}

// % giảm dung lượng: before -> after. null khi before không hợp lệ.
export function reductionPercent(before, after) {
  if (!before || before <= 0 || after === null || after === undefined || after < 0) return null;
  return Math.round((1 - after / before) * 1000) / 10;
}

// Tên file ảnh đích: thay đuôi bằng định dạng đã chọn.
export function outputImageName(inputName, format) {
  const f = String(format || 'png').toLowerCase();
  const base = String(inputName || 'texture').replace(/\.[^.]*$/, '');
  return `${base || 'texture'}.${f === 'jpg' ? 'jpg' : f}`;
}

// Tính kích thước đích khi resize: giữ tỉ lệ, không upscale.
// maxDim = 0/null: giữ nguyên. Trả { width, height, changed }.
export function targetDimensions(width, height, maxDim) {
  if (!width || !height || width <= 0 || height <= 0) return null;
  if (!maxDim || Math.max(width, height) <= maxDim) return { width, height, changed: false };
  const scale = maxDim / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    changed: true,
  };
}

// Tổng hợp kết quả nén nhiều ảnh: [{ origBytes, bytes }] -> totals + %.
export function summarizeImageResults(items) {
  let origBytes = 0, bytes = 0;
  for (const it of items || []) { origBytes += it.origBytes || 0; bytes += it.bytes || 0; }
  return { count: (items || []).length, origBytes, bytes, reduction: reductionPercent(origBytes, bytes) };
}

// ---------- browser app (chỉ chạy khi có document) ----------
if (typeof document !== 'undefined') {
  startTextureCompressorApp();
}

async function startTextureCompressorApp() {
  const { listTexturesFromGLTF, parseImageDimensions, resizeDimensions, formatMime } = await import('./texture-ops.js');

  const $ = (id) => document.getElementById(id);
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const fmtBytes = (n) => n === null || n === undefined ? '—' : n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';

  // items: { id, name, source ('image' | 'glb'), blob, origWidth, origHeight,
  //   origBytes, width, height, bytes, outBlob, outUrl, format, done, error }
  let items = [];
  let nextId = 1;

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập ảnh (PNG/JPG/WebP) hoặc một GLB để trích texture nhúng.',
      'Tiếp theo: chọn kích thước, chất lượng, định dạng, rồi bấm “Nén texture”.',
      'Xong — tải xuống từng ảnh đã nén ở bảng dưới.',
    ][n] || '';
  }

  function loadImageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cannot decode image.')); };
      img.src = url;
    });
  }

  function parseGLB(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Không phải file GLB.');
    const length = dv.getUint32(8, true);
    let off = 12, json = null, bin = null;
    while (off < length) {
      const chunkLen = dv.getUint32(off, true);
      const chunkType = dv.getUint32(off + 4, true);
      if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off + 8, chunkLen)));
      else if (chunkType === 0x004e4942) bin = new Uint8Array(buf, off + 8, chunkLen);
      off += 8 + chunkLen;
    }
    return { json, bin };
  }

  function renderList() {
    const el = $('tex-list');
    $('char-status').textContent = items.length ? `${items.length} ảnh` : 'Chưa có ảnh';
    $('char-status').className = items.length ? 'status ok' : 'status bad';
    if (!items.length) {
      el.innerHTML = '<p class="muted">Chưa có ảnh nào. Nhập ảnh PNG/JPG/WebP, hoặc một GLB để trích texture nhúng của nó.</p>';
      $('btn-compress').disabled = true;
      $('btn-download-all').disabled = true;
      renderSummary();
      return;
    }
    const fmt = $('sel-format').value;
    const maxDim = parseInt($('sel-maxdim').value, 10) || 0;
    const q = parseFloat($('opt-quality').value);
    el.innerHTML = `<table style="width:100%;font-size:13px;border-collapse:collapse">
      <tr><th align="left">Ảnh</th><th align="left">Nguồn</th><th align="left">Gốc</th><th align="left">Sau nén</th><th align="left">Giảm</th><th align="left"></th></tr>
      ${items.map((it) => {
        const target = targetDimensions(it.origWidth, it.origHeight, maxDim);
        const after = it.done && it.bytes !== null
          ? `${it.width}×${it.height} · ${fmtBytes(it.bytes)}`
          : (target ? `${target.width}×${target.height} · ${fmt.toUpperCase()} q=${q}` : '—');
        const pct = it.done ? reductionPercent(it.origBytes, it.bytes) : null;
        return `<tr>
          <td>${it.name}<br><span class="muted">${it.origWidth}×${it.origHeight}</span></td>
          <td>${it.source === 'glb' ? 'GLB nhúng' : 'Ảnh'}</td>
          <td>${fmtBytes(it.origBytes)}</td>
          <td>${it.error ? `<span class="warn">${it.error}</span>` : after}</td>
          <td>${pct !== null ? pct + '%' : '—'}</td>
          <td>${it.done && it.outUrl ? `<button data-dl="${it.id}">Tải xuống</button>` : ''}</td>
        </tr>`;
      }).join('')}</table>
      <p class="muted">${KTX2_NOTE}</p>`;
    el.querySelectorAll('[data-dl]').forEach((btn) => {
      btn.onclick = () => {
        const it = items.find((x) => x.id === Number(btn.dataset.dl));
        if (!it || !it.outUrl) return;
        const a = document.createElement('a');
        a.href = it.outUrl;
        a.download = outputImageName(it.name, it.format);
        a.click();
      };
    });
    $('btn-compress').disabled = false;
    $('btn-download-all').disabled = !items.some((it) => it.done && it.outUrl);
    renderSummary();
  }

  function renderSummary() {
    const el = $('tex-summary');
    const done = items.filter((it) => it.done && it.bytes !== null);
    if (!done.length) {
      el.innerHTML = '<p class="muted">Tổng trước/sau và % giảm sẽ xuất hiện ở đây sau khi nén.</p>';
      return;
    }
    const s = summarizeImageResults(done.map((it) => ({ origBytes: it.origBytes, bytes: it.bytes })));
    el.innerHTML = `<h3>Tổng đã nén (${s.count} ảnh)</h3>
      <p><b>${fmtBytes(s.origBytes)} → ${fmtBytes(s.bytes)} (giảm ${s.reduction}%)</b> — đo thật từ canvas.toBlob.</p>
      <p class="muted">Định dạng đích: ${$('sel-format').value.toUpperCase()} · Kích thước tối đa: ${$('sel-maxdim').value === '0' ? 'giữ nguyên' : $('sel-maxdim').value + ' px'} · Chất lượng: ${$('opt-quality').value}.</p>`;
  }

  async function addImageFile(file) {
    if (items.length >= TEXCOMP_LIMITS.maxImages) { toast(`Tối đa ${TEXCOMP_LIMITS.maxImages} ảnh mỗi lần.`); return; }
    try {
      const img = await loadImageFromBlob(file);
      items.push({
        id: nextId++, name: file.name, source: 'image', blob: file,
        origWidth: img.naturalWidth, origHeight: img.naturalHeight,
        origBytes: file.size, width: null, height: null, bytes: null,
        outBlob: null, outUrl: null, format: null, done: false, error: null,
      });
    } catch (e) {
      toast(`Không đọc được ảnh ${file.name}: ${e.message}`);
    }
  }

  async function addGLBFile(file) {
    if (file.size > TEXCOMP_LIMITS.maxFileBytes) { toast(`File GLB vượt giới hạn 100 MB (${fmtBytes(file.size)}).`); return; }
    try {
      const buf = await file.arrayBuffer();
      const { json, bin } = parseGLB(buf);
      const list = listTexturesFromGLTF(json);
      if (!list.length) { toast('GLB này không có texture nhúng nào.'); return; }
      let added = 0;
      for (const t of list) {
        if (items.length >= TEXCOMP_LIMITS.maxImages) { toast(`Tối đa ${TEXCOMP_LIMITS.maxImages} ảnh mỗi lần — đã thêm ${added} texture.`); break; }
        if (t.bufferView === null || t.bufferView === undefined || !bin) continue;
        const bv = json.bufferViews[t.bufferView];
        const bytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
        const blob = new Blob([bytes], { type: t.mimeType || 'image/jpeg' });
        const dims = parseImageDimensions(bytes);
        let w = dims?.width || null, h = dims?.height || null;
        try {
          const img = await loadImageFromBlob(blob);
          w = img.naturalWidth; h = img.naturalHeight;
        } catch { /* giữ dims từ header nếu decode lỗi */ }
        if (!w || !h) continue;
        items.push({
          id: nextId++, name: `${t.name}.${(t.mimeType || '').includes('png') ? 'png' : (t.mimeType || '').includes('webp') ? 'webp' : 'jpg'}`,
          source: 'glb', blob, origWidth: w, origHeight: h,
          origBytes: bytes.length, width: null, height: null, bytes: null,
          outBlob: null, outUrl: null, format: null, done: false, error: null,
        });
        added++;
      }
      toast(added ? `Đã trích ${added} texture nhúng từ ${file.name}.` : 'Không trích được texture nào từ GLB này.');
    } catch (e) {
      console.error(e);
      toast('Không đọc được GLB: ' + e.message);
    }
  }

  async function onImport(file) {
    if (!file) return;
    if (/\.glb$/i.test(file.name)) await addGLBFile(file);
    else if (/\.png$/i.test(file.name) || /\.jpe?g$/i.test(file.name) || /\.webp$/i.test(file.name)) await addImageFile(file);
    else { toast('Texture Compressor chỉ nhận ảnh PNG/JPG/WebP hoặc file .glb (để trích texture nhúng).'); return; }
    renderList();
    if (items.length) setStep(1);
  }

  async function onCompress() {
    if (!items.length) return;
    const maxDim = parseInt($('sel-maxdim').value, 10) || 0;
    const format = $('sel-format').value;
    const quality = clampQuality(parseFloat($('opt-quality').value));
    $('btn-compress').disabled = true;
    toast('Đang nén texture trong trình duyệt…');
    for (const it of items) {
      try {
        const img = await loadImageFromBlob(it.blob);
        const r = maxDim ? resizeDimensions(img.naturalWidth, img.naturalHeight, maxDim) : { width: img.naturalWidth, height: img.naturalHeight };
        const canvas = document.createElement('canvas');
        canvas.width = r.width; canvas.height = r.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, r.width, r.height);
        const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, formatMime(format), quality));
        if (!outBlob) throw new Error(`Trình duyệt không hỗ trợ xuất ${format.toUpperCase()}.`);
        it.width = r.width; it.height = r.height;
        it.bytes = outBlob.size; it.outBlob = outBlob;
        if (it.outUrl) URL.revokeObjectURL(it.outUrl);
        it.outUrl = URL.createObjectURL(outBlob);
        it.format = format; it.done = true; it.error = null;
      } catch (e) {
        it.done = false; it.error = e.message;
      }
    }
    $('btn-compress').disabled = false;
    renderList();
    setStep(2);
    const done = items.filter((it) => it.done).length;
    toast(`Đã nén xong ${done}/${items.length} ảnh. Tải xuống từng ảnh ở bảng dưới.`);
  }

  function onDownloadAll() {
    const done = items.filter((it) => it.done && it.outUrl);
    if (!done.length) return;
    // Tải tuần tự từng file (mỗi lần click một file — trình duyệt chặn
    // tải nhiều file cùng lúc nếu gọi dồn).
    done.forEach((it, i) => {
      setTimeout(() => {
        const a = document.createElement('a');
        a.href = it.outUrl;
        a.download = outputImageName(it.name, it.format);
        a.click();
      }, i * 400);
    });
    toast(`Đang tải ${done.length} ảnh đã nén…`);
  }

  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('btn-upload').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', async (e) => {
    for (const f of e.target.files) await onImport(f);
    e.target.value = '';
  });
  $('btn-compress').onclick = onCompress;
  $('btn-download-all').onclick = onDownloadAll;
  $('btn-clear').onclick = () => {
    for (const it of items) if (it.outUrl) URL.revokeObjectURL(it.outUrl);
    items = [];
    renderList();
    setStep(0);
  };
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => $('flow-dialog').showModal();
  $('btn-close-flow').onclick = () => $('flow-dialog').close();
  $('sel-format').addEventListener('change', renderList);
  $('sel-maxdim').addEventListener('change', renderList);
  $('opt-quality').addEventListener('input', (e) => { $('quality-val').textContent = e.target.value; renderList(); });
  setStep(0);
  renderList();
}
