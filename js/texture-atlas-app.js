// texture-atlas-app.js — Texture Atlas Tool (browser UI; pure helpers
// below run under plain Node and are unit-tested by test/test-round5c.js).
// Flow: 1. Import nhiều ảnh (hoặc trích texture từ GLB) ·
// 2. Đóng gói atlas (shelf packing) · 3. Xem preview + bảng map ·
// 4. Tải atlas PNG + mapping JSON.
//
// Thuật toán đóng gói: shelf packing tự viết (xếp ảnh thành từng hàng
// ngang; hàng mới khi hết chiều rộng; chiều cao atlas = tổng chiều cao
// các hàng + padding). Đơn giản, xác định (deterministic), đủ cho tool
// trình duyệt — không phải MaxRects chuyên nghiệp, có thể lãng phí
// khoảng trống khi ảnh chênh lệch kích thước nhiều.
//
// GHI RÕ trong UI: atlas chỉ GHÉP ẢNH thành 1 ảnh lớn. Tool KHÔNG tự
// remap UV của mesh trong mô hình (việc đó — đổi UV từng đỉnh theo
// rect mới — nằm ngoài phạm vi tool này); mapping JSON chỉ cho biết
// ảnh cũ nằm ở vùng nào của atlas để dùng tay / tool khác remap sau.
import { formatBytes } from './glb-converter-app.js';

export { formatBytes };

export const ATLAS_LIMITS = { maxSize: 4096, defaultSize: 2048, padding: 4 };

// Xếp các rect (ảnh) vào atlas theo shelf packing.
// items: [{ name, width, height }] (width/height > 0).
// Trả về { placements: [{ name, x, y, width, height }], width, height,
//   overflow: bool, wastedPct }.
// - Sắp xếp: cao dần? Không — giữ THỨ TỰ ĐẦU VÀO để mapping ổn định,
//   dễ đối chiếu (không sắp xếp lại âm thầm).
// - Hàng (shelf) đầy khi thêm rect sẽ vượt atlasWidth -> sang hàng mới.
// - overflow = true khi tổng chiều cao vượt atlasWidth (atlas vuông
//   max atlasWidth x atlasWidth) hoặc một ảnh đơn lẻ rộng hơn atlas.
export function packShelf(items, atlasWidth = ATLAS_LIMITS.defaultSize, padding = ATLAS_LIMITS.padding) {
  const placements = [];
  let x = 0, y = 0, shelfH = 0;
  let overflow = false;
  for (const it of items) {
    if (!it || it.width <= 0 || it.height <= 0) throw new Error('Kích thước ảnh phải > 0: ' + (it && it.name));
    if (it.width > atlasWidth) overflow = true;
    if (x > 0 && x + it.width > atlasWidth) {
      y += shelfH + padding;
      x = 0;
      shelfH = 0;
    }
    placements.push({ name: it.name, x, y, width: it.width, height: it.height });
    x += it.width + padding;
    shelfH = Math.max(shelfH, it.height);
  }
  const height = placements.length ? y + shelfH : 0;
  if (height > atlasWidth) overflow = true;
  const used = placements.reduce((s, p) => s + p.width * p.height, 0);
  const total = atlasWidth * Math.max(height, 1);
  return { placements, width: atlasWidth, height, overflow, wastedPct: total ? 100 * (1 - used / total) : 0 };
}

// Kiểm tra không có 2 rect nào chồng lấn (kể cả chạm mép thì KHÔNG
// tính là chồng — padding đã tách chúng ra).
export function validateNoOverlap(placements) {
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i], b = placements[j];
      const overlap = a.x < b.x + b.width && a.x + a.width > b.x
        && a.y < b.y + b.height && a.y + a.height > b.y;
      if (overlap) return { ok: false, pair: [a.name, b.name] };
    }
  }
  return { ok: true, pair: null };
}

// Mapping JSON: ảnh cũ -> rect trong atlas + tọa độ UV (gốc dưới-trái,
// theo quy ước UV của glTF: v=0 ở dưới). Atlas PNG vẽ theo canvas
// (gốc trên-trái) nên v = 1 - (y+h)/atlasHeight.
export function buildAtlasMapping(pack, atlasWidth) {
  const atlasHeight = pack.height;
  return {
    tool: 'Demo-Game3D Texture Atlas Tool',
    atlas: { width: atlasWidth, height: atlasHeight },
    note: 'Atlas chỉ ghép ảnh. Tool KHÔNG tự remap UV của mesh trong mô hình — dùng bảng này để remap tay / bằng tool khác.',
    images: pack.placements.map((p) => ({
      name: p.name,
      rect: { x: p.x, y: p.y, width: p.width, height: p.height },
      uv: {
        u0: p.x / atlasWidth,
        v0: 1 - (p.y + p.height) / atlasHeight,
        u1: (p.x + p.width) / atlasWidth,
        v1: 1 - p.y / atlasHeight,
      },
    })),
  };
}

export function nextPow2(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

// ---------- browser app (no three.js needed; GLB parse is local) ----------
const $ = (id) => document.getElementById(id);

let images = []; // [{name, img, width, height}]
let pack = null;
let atlasCanvas = null;
let atlasSize = ATLAS_LIMITS.defaultSize;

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
    'Tiếp theo: nhập nhiều ảnh, hoặc trích texture từ một file GLB.',
    'Tiếp theo: bấm “Đóng gói atlas” để xếp các ảnh vào 1 atlas.',
    'Tiếp theo: xem preview + bảng map, rồi tải atlas PNG + mapping JSON.',
    'Xong — atlas PNG và mapping JSON sẵn sàng để tải xuống.',
  ][n] || '';
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function loadImageFromBlob(blob, name) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ name, img, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được ảnh: ' + name)); };
    img.src = url;
  });
}

function renderList() {
  const el = $('img-list');
  if (!el) return;
  if (!images.length) {
    el.innerHTML = '<p class="muted">Chưa có ảnh nào. Nhập nhiều ảnh cùng lúc, hoặc trích texture từ GLB.</p>';
  } else {
    el.innerHTML = images.map((im, i) =>
      `<tr><td>${im.name}</td><td>${im.width}×${im.height}</td><td><button data-rm="${i}">Xóa</button></td></tr>`).join('');
    el.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = () => { images.splice(+b.dataset.rm, 1); pack = null; renderAll(); };
    });
  }
  const packBtn = $('btn-pack');
  if (packBtn) packBtn.disabled = images.length === 0;
  const summary = $('img-summary');
  if (summary) summary.textContent = `${images.length} ảnh` + (pack ? ` · atlas ${atlasSize}×${pack.height}px` : '');
}

function renderAll() {
  renderList();
  renderMap();
}

function renderMap() {
  const el = $('atlas-results');
  if (!el) return;
  if (!pack) {
    el.innerHTML = '<p class="muted">Chưa đóng gói atlas — bảng map ảnh cũ → vùng mới sẽ hiện ở đây.</p>';
    return;
  }
  const mapping = buildAtlasMapping(pack, atlasSize);
  const rows = mapping.images.map((im) =>
    `<tr><td>${im.name}</td><td>${im.rect.x}, ${im.rect.y}</td><td>${im.rect.width}×${im.rect.height}</td>` +
    `<td>U [${im.uv.u0.toFixed(3)}, ${im.uv.u1.toFixed(3)}] · V [${im.uv.v0.toFixed(3)}, ${im.uv.v1.toFixed(3)}]</td></tr>`).join('');
  el.innerHTML = `
    <h3>Atlas: ${atlasSize}×${pack.height}px</h3>
    <p>${pack.placements.length} ảnh · lãng phí ≈ ${pack.wastedPct.toFixed(1)}% diện tích (shelf packing, không phải MaxRects)${pack.overflow ? ' · <span class="warn">TRÀN: atlas vượt giới hạn — giảm số ảnh hoặc tăng kích thước atlas.</span>' : ''}</p>
    <p class="warn"><b>Atlas chỉ ghép ảnh — KHÔNG tự remap UV của mesh trong mô hình.</b> Dùng mapping JSON dưới đây để remap tay / bằng tool khác.</p>
    <table style="width:100%;font-size:13px;border-collapse:collapse">
      <tr><th align="left">Ảnh cũ</th><th align="left">Vị trí (x, y)</th><th align="left">Cỡ</th><th align="left">Vùng UV mới</th></tr>${rows}
    </table>
    <div class="actions" style="margin-top:10px">
      <button id="btn-dl-atlas" class="primary">Tải atlas PNG</button>
      <button id="btn-dl-map" class="primary">Tải mapping JSON</button>
    </div>`;
  $('btn-dl-atlas').onclick = () => {
    if (!atlasCanvas) return;
    atlasCanvas.toBlob((blob) => {
      if (blob) { download(blob, 'atlas.png'); setStep(3); }
      else toast('Không xuất được atlas PNG (canvas.toBlob trả về null).');
    }, 'image/png');
  };
  $('btn-dl-map').onclick = () => {
    const blob = new Blob([JSON.stringify(mapping, null, 2)], { type: 'application/json' });
    download(blob, 'atlas-mapping.json');
    setStep(3);
  };
}

async function onImageFiles(list) {
  const picked = [...list].filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));
  if (!picked.length) { toast('Chỉ nhận ảnh PNG / JPG / WebP.'); return; }
  for (const f of picked) {
    try {
      images.push(await loadImageFromBlob(f, f.name));
    } catch (e) {
      toast(e.message);
    }
  }
  pack = null;
  renderAll();
  if (images.length) setStep(1);
}

// Trích texture nhúng trong GLB: đọc chunk JSON, lấy images[] + bufferViews.
async function onGlbFile(file) {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) { toast('Không phải file GLB.'); return; }
    const length = dv.getUint32(8, true);
    let off = 12, json = null, bin = null;
    while (off < length) {
      const chunkLen = dv.getUint32(off, true);
      const chunkType = dv.getUint32(off + 4, true);
      if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(bytes.subarray(off + 8, off + 8 + chunkLen)));
      else if (chunkType === 0x004e4942) bin = bytes.subarray(off + 8, off + 8 + chunkLen);
      off += 8 + chunkLen;
    }
    if (!json || !json.images || !json.images.length) { toast('GLB này không có texture nhúng.'); return; }
    let got = 0;
    for (let i = 0; i < json.images.length; i++) {
      const im = json.images[i];
      if (im.bufferView === undefined || !bin) continue;
      const bv = json.bufferViews[im.bufferView];
      const slice = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const name = im.name || `texture_${i}.${(im.mimeType || 'image/png').split('/')[1] || 'png'}`;
      try {
        images.push(await loadImageFromBlob(new Blob([slice], { type: im.mimeType || 'image/png' }), name));
        got++;
      } catch (e) { console.warn('skip texture', name, e); }
    }
    if (!got) toast('Không trích được texture nào từ GLB (có thể texture nằm ở URI ngoài, không nhúng trong file).');
    else toast(`Đã trích ${got} texture từ ${file.name}.`);
    pack = null;
    renderAll();
    if (images.length) setStep(1);
  } catch (e) {
    console.error(e);
    toast('Không đọc được GLB: ' + e.message);
  }
}

function onPack() {
  if (!images.length) return;
  const pad = ATLAS_LIMITS.padding;
  pack = packShelf(images.map((im) => ({ name: im.name, width: im.width, height: im.height })), atlasSize, pad);
  const check = validateNoOverlap(pack.placements);
  if (!check.ok) { toast('Lỗi đóng gói: chồng lấn ' + check.pair.join(' / ')); return; }
  const canvas = document.createElement('canvas');
  canvas.width = atlasSize;
  canvas.height = Math.max(pack.height, 1);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const p of pack.placements) {
    const im = images.find((x) => x.name === p.name);
    if (im) ctx.drawImage(im.img, p.x, p.y, p.width, p.height);
  }
  atlasCanvas = canvas;
  const prev = $('atlas-preview');
  if (prev) {
    prev.innerHTML = '';
    canvas.style.maxWidth = '100%';
    canvas.style.height = 'auto';
    canvas.style.border = '1px solid var(--border)';
    prev.appendChild(canvas);
  }
  renderMap();
  setStep(2);
  toast(pack.overflow
    ? 'Atlas bị TRÀN giới hạn — thử tăng kích thước atlas hoặc bớt ảnh.'
    : `Đã đóng gói ${pack.placements.length} ảnh vào atlas ${atlasSize}×${pack.height}px.`);
}

function init() {
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => { const d = $('flow-dialog'); if (d) d.showModal(); };
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import-glb').onclick = () => $('glb-input').click();
  $('file-input').addEventListener('change', (e) => { onImageFiles([...e.target.files]); e.target.value = ''; });
  $('glb-input').addEventListener('change', (e) => { onGlbFile(e.target.files[0]); e.target.value = ''; });
  $('sel-atlas-size').addEventListener('change', (e) => {
    atlasSize = parseInt(e.target.value, 10) || ATLAS_LIMITS.defaultSize;
    if (pack) { pack = null; renderAll(); toast('Đã đổi kích thước atlas — bấm “Đóng gói atlas” lại.'); }
  });
  $('btn-pack').onclick = onPack;
  $('btn-clear').onclick = () => { images = []; pack = null; atlasCanvas = null; const p = $('atlas-preview'); if (p) p.innerHTML = '<p class="muted">Preview atlas sẽ hiện ở đây sau khi đóng gói.</p>'; renderAll(); setStep(0); };
  renderAll();
  setStep(0);
}

if (typeof document !== 'undefined') init();
