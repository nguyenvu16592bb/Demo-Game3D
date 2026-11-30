// glb-compressor-app.js — GLB Compressor (vòng 5A, phase 5A).
// Pure logic ở đầu file (không import three) nên chạy được dưới Node
// để test — harness test/test-round5a.js import trực tiếp file này.
// Phần chạy trình duyệt ở cuối file, chỉ chạy khi có `document`, và
// nạp three.js / Viewer / loader bằng dynamic import qua importmap.
//
// Tool gốc trên 3DLabTools ghi "Sắp ra mắt" nên không có giao diện thật
// để đối chiếu — đây là thiết kế bản gốc theo quy ước site: xử lý local
// trong trình duyệt, khung tool chung, flow Import → Nén → Xuất file.
//
// ⚠ GHI RÕ TRONG UI (không bịa): trình duyệt KHÔNG có encoder
// Draco / meshopt, nên "nén" ở đây là quantize vị trí + thu nhỏ và
// mã hoá lại texture bằng canvas — KHÔNG phải nén Draco/meshopt.
// File nén ra vẫn là GLB chuẩn, mở được ở mọi trình xem GLB.
import { formatBytes } from './lod.js';
import { detectSkinnedGLTF, isSkinnedStats } from './skinned.js';
import {
  listTexturesFromGLTF, summarizeTextures, resizeDimensions,
  estimateTextureBytes, formatMime,
} from './texture-ops.js';
import { quantizePositions } from './glb-optimizer-app.js';

export const COMPRESSOR_LIMITS = {
  maxFileBytes: 100 * 1024 * 1024, // 100 MB, theo quy ước các tool khác
  maxTriangles: 500000,
};

// Cảnh báo xấp xỉ — hiển thị nguyên văn trong UI và được harness assert.
export const DRACO_NOTE =
  'Không có encoder Draco/meshopt trong trình duyệt — nén ở đây là quantize vị trí + thu nhỏ texture (canvas), KHÔNG phải nén Draco/meshopt. File xuất vẫn là GLB chuẩn.';

export const COMPRESSOR_RIGGED_WARNING =
  'Mô hình đã rig (skinned): GLB Compressor chỉ xử lý hình học và texture. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.';

// Preset nén: quantizeBits (vị trí) + maxTextureDim + quality (texture).
// Nhẹ giữ gần như nguyên chất lượng; Tối đa giảm mạnh nhất.
export const COMPRESS_PRESETS = {
  light: { id: 'light', label: 'Nhẹ', quantizeBits: 14, maxTextureDim: 1024, quality: 0.9,
    note: 'Giảm nhẹ, gần như không thấy khác biệt.' },
  balanced: { id: 'balanced', label: 'Cân bằng', quantizeBits: 12, maxTextureDim: 1024, quality: 0.8,
    note: 'Giảm khá, chất lượng vẫn tốt cho xem trên web.' },
  max: { id: 'max', label: 'Tối đa', quantizeBits: 10, maxTextureDim: 512, quality: 0.7,
    note: 'Giảm mạnh nhất; có thể thấy rõ trên bề mặt cong và texture.' },
};
export function presetFor(name) {
  return COMPRESS_PRESETS[name] || null;
}
export function presetNames() {
  return Object.keys(COMPRESS_PRESETS);
}

// ---------- pure helpers ----------
export function clampNumber(v, min, max) {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}
export function clampQuality(q) {
  return clampNumber(q, 0.1, 1);
}

// % giảm dung lượng: before -> after. null khi before không hợp lệ.
export function reductionPercent(before, after) {
  if (!before || before <= 0 || after === null || after === undefined || after < 0) return null;
  return Math.round((1 - after / before) * 1000) / 10;
}

// Ước tính dung lượng texture sau nén (heuristic, ghi rõ là ước tính
// trong UI — dung lượng thật đo sau khi canvas.toBlob chạy xong).
export function estimateCompressedTexture(width, height, format, quality) {
  return estimateTextureBytes(width, height, format, clampQuality(quality));
}

export function validateCompressorInput({ fileBytes, triangles } = {}) {
  const problems = [];
  if (fileBytes !== undefined && fileBytes > COMPRESSOR_LIMITS.maxFileBytes) {
    problems.push(`File ${formatBytes(fileBytes)} vượt giới hạn 100 MB.`);
  }
  if (triangles !== undefined && triangles > COMPRESSOR_LIMITS.maxTriangles) {
    problems.push(`${triangles.toLocaleString()} tam giác vượt giới hạn 500.000 tam giác.`);
  }
  return { ok: problems.length === 0, problems };
}

// ---------- browser app (chỉ chạy khi có document) ----------
if (typeof document !== 'undefined') {
  startCompressorApp();
}

async function startCompressorApp() {
  const $ = (id) => document.getElementById(id);
  // Gắn listener nhập file NGAY, trước khi nạp three.js: dynamic import
  // mất nhiều giây trên máy chậm (đo thật bằng trình duyệt: listener chỉ
  // gắn sau ~12 s từ lúc mở trang) — file chọn trước lúc đó mất im lặng
  // vì sự kiện change không fire lại, trang trông như từ chối file.
  // File chọn sớm được xếp hàng + báo "Đang nhập…" ngay, xử lý khi app
  // sẵn sàng.
  let appReady = false;
  let queuedFile = null;
  const handlePicked = (file) => {
    if (!file) return;
    if (!appReady) {
      queuedFile = file;
      $('char-status').textContent = `Đang nhập ${file.name}…`;
      $('char-status').className = 'status';
      return;
    }
    onImport(file);
  };
  $('file-input').addEventListener('change', (e) => handlePicked(e.target.files[0]));

  const THREE = await import('three');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { Viewer } = await import('./viewer.js');
  const { loadCharacterFile } = await import('./import.js');
  const { stripSkinToStatic } = await import('./static-export.js');

  const toast = (msg) => { const t = $('toast'); if (!t) return; t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
  const fmtBytes = (n) => n === null || n === undefined ? '—' : formatBytes(n);

  const viewer = new Viewer($('viewport'));
  let original = null, compressed = null, showingCompressed = false;
  let fileBuf = null, fileName = '', fileBytes = 0;
  let beforeStats = null, afterStats = null, baselineExportBytes = null, compressedExportBytes = null;
  let texList = [], isSkinnedFile = false, applied = false;

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một GLB.',
      'Tiếp theo: chọn preset nén, rồi bấm “Nén GLB”.',
      'Tiếp theo: xem dung lượng trước/sau, rồi xuất GLB đã nén.',
      'Xong — GLB đã nén sẵn sàng để tải xuống.',
    ][n] || '';
  }

  function parseGLBJson(buf) {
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

  function currentPreset() {
    const sel = document.querySelector('input[name="preset"]:checked');
    return presetFor(sel ? sel.value : 'balanced') || COMPRESS_PRESETS.balanced;
  }

  function renderResults() {
    const el = $('comp-results');
    if (!beforeStats) { el.innerHTML = '<p class="muted">Dung lượng trước/sau và % giảm sẽ xuất hiện ở đây khi mô hình được tải.</p>'; return; }
    const p = currentPreset();
    const pct = (baselineExportBytes !== null && compressedExportBytes !== null)
      ? reductionPercent(baselineExportBytes, compressedExportBytes) : null;
    const texRows = texList.map((t) => {
      const est = t.width && t.height ? estimateCompressedTexture(t.width, t.height, $('sel-texfmt').value, parseFloat($('opt-quality').value)) : null;
      const r = t.width && t.height ? resizeDimensions(t.width, t.height, p.maxTextureDim) : null;
      return `<tr><td>${t.name}</td><td>${t.width ? `${t.width}×${t.height}` : '—'}</td><td>${r ? `${r.width}×${r.height}` : '—'}</td><td>${fmtBytes(t.byteLength)}</td><td>${est ? '≈ ' + fmtBytes(est.estimatedBytes) : '—'}</td></tr>`;
    }).join('');
    el.innerHTML = `
      ${isSkinnedFile ? `<p class="warn"><b>${COMPRESSOR_RIGGED_WARNING}</b></p>` : ''}
      <p class="warn"><b>${DRACO_NOTE}</b></p>
      <h3>Dung lượng trước / sau</h3>
      <p>${fileName} · ${fmtBytes(fileBytes)} · ${beforeStats.tris.toLocaleString()} tam giác · ${beforeStats.meshes} mesh</p>
      <table style="width:100%;font-size:13px;border-collapse:collapse">
        <tr><th align="left">Hạng mục</th><th align="left">Trước</th><th align="left">Sau</th></tr>
        <tr><td>File gốc</td><td>${fmtBytes(fileBytes)}</td><td>—</td></tr>
        <tr><td>GLB xuất *</td><td>${baselineExportBytes !== null ? fmtBytes(baselineExportBytes) : '—'}</td><td>${compressedExportBytes !== null ? fmtBytes(compressedExportBytes) : '—'}</td></tr>
        <tr><td>Tam giác</td><td>${beforeStats.tris.toLocaleString()}</td><td>${afterStats ? afterStats.tris.toLocaleString() : '—'}</td></tr>
        <tr><td>Đỉnh</td><td>${beforeStats.verts.toLocaleString()}</td><td>${afterStats ? afterStats.verts.toLocaleString() : '—'}</td></tr>
      </table>
      ${pct !== null ? `<p><b>Giảm ${pct}%</b> dung lượng GLB xuất (${fmtBytes(baselineExportBytes)} → ${fmtBytes(compressedExportBytes)}).</p>` : '<p class="muted">% giảm dung lượng đo sau khi bấm “Nén GLB” (so GLB xuất trước/sau, cùng một GLTFExporter).</p>'}
      <p class="muted">* GLB xuất được tạo lại bằng GLTFExporter nên dung lượng có thể khác file gốc — % giảm so sánh hai lần xuất cùng một exporter. Preset hiện tại: <b>${p.label}</b> — quantize ${p.quantizeBits} bit, texture tối đa ${p.maxTextureDim} px, chất lượng ${$('opt-quality').value}. ${p.note}</p>
      <h3>Texture (${texList.length})</h3>
      <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Tên</th><th align="left">Gốc</th><th align="left">Sau resize</th><th align="left">Dung lượng gốc</th><th align="left">Ước tính sau nén*</th></tr>${texRows || '<tr><td colspan="5" class="muted">Không có texture nhúng.</td></tr>'}</table>
      <p class="muted">*Ước tính nén là heuristic — dung lượng thật đo sau khi bấm “Nén GLB”.</p>
      <div id="verify-box"></div>`;
  }

  function loadImageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cannot decode texture image.')); };
      img.src = url;
    });
  }
  async function resizeImageBlob(blob, maxDim, format, quality) {
    const img = await loadImageFromBlob(blob);
    const r = resizeDimensions(img.naturalWidth, img.naturalHeight, maxDim);
    const canvas = document.createElement('canvas');
    canvas.width = r.width; canvas.height = r.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, r.width, r.height);
    const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, formatMime(format), quality));
    if (!outBlob) throw new Error(`Trình duyệt không hỗ trợ xuất ${format.toUpperCase()} (canvas.toBlob trả về null). Thử PNG/JPG.`);
    return { canvas, blob: outBlob, width: r.width, height: r.height, origWidth: img.naturalWidth, origHeight: img.naturalHeight };
  }

  function exportGLB(obj) {
    return new Promise((resolve, reject) => {
      new GLTFExporter().parse(obj, (result) => {
        resolve(result instanceof ArrayBuffer ? result : new TextEncoder().encode(JSON.stringify(result)).buffer);
      }, (e) => reject(e), { binary: true });
    });
  }

  async function onImport(file) {
    if (!file) return;
    if (!/\.glb$/i.test(file.name)) { toast('GLB Compressor chỉ nhận file .glb.'); return; }
    if (file.size > COMPRESSOR_LIMITS.maxFileBytes) { toast(`File vượt giới hạn 100 MB (${fmtBytes(file.size)}).`); return; }
    // Phản hồi NGAY trước khi parse: loadCharacterFile chặn main thread
    // nhiều giây với file lớn (đo thật: GLB rigged ~13 s trên VM kiểm) —
    // không có dòng này trang trông như từ chối im lặng.
    $('char-status').textContent = `Đang nhập ${file.name}…`;
    $('char-status').className = 'status';
    toast(`Đang nhập ${file.name}…`);
    await new Promise((r) => setTimeout(r, 30)); // cho trình duyệt vẽ trạng thái rồi mới parse
    try {
      fileBuf = await file.arrayBuffer();
      fileName = file.name; fileBytes = file.size;
      const { object, stats } = await loadCharacterFile(file);
      original = object;
      compressed = null; applied = false; showingCompressed = false;
      afterStats = null; baselineExportBytes = null; compressedExportBytes = null;
      $('btn-orig').classList.add('on'); $('btn-comp').classList.remove('on'); $('btn-comp').disabled = true;
      $('btn-export').disabled = true; $('btn-apply').disabled = false;
      const { json, bin } = parseGLBJson(fileBuf);
      isSkinnedFile = isSkinnedStats(stats) || detectSkinnedGLTF(json).isSkinned;
      $('btn-export').textContent = isSkinnedFile ? 'Xuất GLB tĩnh đã nén' : 'Xuất GLB đã nén';
      texList = listTexturesFromGLTF(json).map((t) => {
        let width = null, height = null;
        if (bin && t.bufferView !== null && t.bufferView !== undefined) {
          const bv = json.bufferViews[t.bufferView];
          const bytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
          // parseImageDimensions cần Buffer-like; dùng fallback byte tay:
          if (bytes[0] === 0x89 && bytes[1] === 0x50) {
            width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
            height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
          }
        }
        return { ...t, width, height };
      });
      beforeStats = measureStats(original);
      viewer.setObject(original);
      viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
      $('char-status').textContent = `${file.name} · ${stats.tris.toLocaleString()} tris`;
      $('char-status').className = 'status ok';
      $('empty-state').style.display = 'none';
      renderResults();
      setStep(1);
      toast('Đã tải GLB — chọn preset rồi bấm “Nén GLB”.');
    } catch (e) {
      console.error(e);
      $('char-status').textContent = 'Không đọc được GLB: ' + e.message;
      $('char-status').className = 'status bad';
      toast('Không đọc được GLB: ' + e.message);
    }
  }

  async function onApply() {
    if (!original || !beforeStats) return;
    const p = currentPreset();
    const texFmt = $('sel-texfmt').value;
    const quality = clampQuality(parseFloat($('opt-quality').value));
    $('btn-apply').disabled = true;
    toast('Đang nén trong trình duyệt…');
    try {
      baselineExportBytes = (await exportGLB(isSkinnedFile ? stripSkinToStatic(original) : original)).byteLength;
      compressed = original.clone(true);
      compressed.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry = o.geometry.clone();
        o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
      });
      // 1) Quantize vị trí theo preset.
      compressed.traverse((o) => {
        if (!o.isMesh || !o.geometry.attributes.position) return;
        const q = quantizePositions(o.geometry.attributes.position.array, p.quantizeBits);
        o.geometry.setAttribute('position', new THREE.BufferAttribute(q.positions, 3));
      });
      // 2) Thu nhỏ + mã hoá lại texture nhúng (canvas).
      const { json, bin } = parseGLBJson(fileBuf);
      let texBefore = 0, texAfter = 0;
      const canvases = [];
      for (const t of texList) {
        if (t.bufferView === null || t.bufferView === undefined || !bin) continue;
        const bv = json.bufferViews[t.bufferView];
        const bytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
        const blob = new Blob([bytes], { type: t.mimeType || 'image/jpeg' });
        const r = await resizeImageBlob(blob, p.maxTextureDim, texFmt, quality);
        canvases.push(r.canvas);
        texBefore += t.byteLength || 0;
        texAfter += r.blob.size;
      }
      compressed.traverse((o) => {
        if (!o.isMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((mat, mi) => {
          if (!mat || !mat.map || !canvases.length) return;
          const src = canvases[mi % canvases.length];
          const ct = new THREE.CanvasTexture(src);
          ct.flipY = mat.map.flipY; ct.colorSpace = mat.map.colorSpace;
          mat.map = ct;
          mat.needsUpdate = true;
        });
      });
      const toExport = isSkinnedFile ? stripSkinToStatic(compressed) : compressed;
      compressedExportBytes = (await exportGLB(toExport)).byteLength;
      afterStats = measureStats(compressed);
      applied = true; showingCompressed = true;
      $('btn-comp').disabled = false;
      $('btn-comp').classList.add('on'); $('btn-orig').classList.remove('on');
      $('btn-export').disabled = false;
      viewer.setObject(compressed);
      viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
      setStep(2);
      renderResults();
      const vbox = $('verify-box');
      if (vbox) {
        const pct = reductionPercent(baselineExportBytes, compressedExportBytes);
        vbox.innerHTML = `<h3>Kết quả kiểm chứng (sau nén)</h3>
          <ul>
            <li>Preset: <b>${p.label}</b> — quantize ${p.quantizeBits} bit, texture tối đa ${p.maxTextureDim} px, ${texFmt.toUpperCase()} q=${quality}.</li>
            <li>Texture nhúng: ${fmtBytes(texBefore)} → ${fmtBytes(texAfter)} (đo thật từ canvas.toBlob).</li>
            <li>GLB xuất: ${fmtBytes(baselineExportBytes)} → ${fmtBytes(compressedExportBytes)} (${pct}%).</li>
          </ul>
          <p class="muted">${DRACO_NOTE}</p>`;
      }
      toast(`Đã nén: GLB xuất ${fmtBytes(baselineExportBytes)} → ${fmtBytes(compressedExportBytes)}.`);
    } catch (e) {
      console.error(e);
      $('btn-apply').disabled = false;
      toast('Nén thất bại: ' + e.message);
    }
  }

  function onExport() {
    if (!compressed || !applied) return;
    const toExport = isSkinnedFile ? stripSkinToStatic(compressed) : compressed;
    new GLTFExporter().parse(toExport, (result) => {
      const blob = result instanceof ArrayBuffer ? new Blob([result], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName.replace(/\.glb$/i, '') + (isSkinnedFile ? '-compressed-static.glb' : '-compressed.glb');
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      setStep(3);
      toast('Đã xuất GLB đã nén.');
    }, (e) => toast('Xuất GLB thất bại: ' + e.message), { binary: true });
  }

  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('btn-upload').onclick = () => $('file-input').click();
  $('btn-apply').onclick = onApply;
  $('btn-export').onclick = onExport;
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => $('flow-dialog').showModal();
  $('btn-close-flow').onclick = () => $('flow-dialog').close();
  $('btn-orig').onclick = () => {
    if (!original) return;
    showingCompressed = false;
    $('btn-orig').classList.add('on'); $('btn-comp').classList.remove('on');
    viewer.setObject(original);
    viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
  };
  $('btn-comp').onclick = () => {
    if (!compressed) return;
    showingCompressed = true;
    $('btn-comp').classList.add('on'); $('btn-orig').classList.remove('on');
    viewer.setObject(compressed);
    viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
  };
  document.querySelectorAll('input[name="preset"]').forEach((r) => r.addEventListener('change', () => { if (beforeStats) renderResults(); }));
  $('sel-texfmt').addEventListener('change', () => { if (beforeStats) renderResults(); });
  $('opt-quality').addEventListener('input', (e) => { $('quality-val').textContent = e.target.value; if (beforeStats) renderResults(); });
  $('opt-wire').addEventListener('change', (e) => viewer.setDisplayMode(e.target.checked ? 'wireframe' : 'material'));
  $('btn-reset-view').onclick = () => { viewer.resetCamera(); };
  setStep(0);
  // App đã sẵn sàng: xử lý file đã xếp hàng lúc chờ nạp three.js (nếu có).
  appReady = true;
  if (queuedFile) { const f = queuedFile; queuedFile = null; onImport(f); }
}
