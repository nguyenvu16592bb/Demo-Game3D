// texture-app.js — Texture Optimizer browser app (browser only).
// Canvas-based: resize/compress textures, generate missing UVs (box projection),
// bake AO + Normal APPROXIMATIONS (labelled as such — curvature / face-normal
// based, not ray-traced), export optimized GLB. Everything runs locally;
// nothing is uploaded. Accepts .glb, static or rigged (rigged files:
// UV/texture only, skin/binding not kept in the export).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Viewer } from './viewer.js';
import { loadCharacterFile } from './import.js';
import {
  LIMITS, analyzeUVs, sumTriangleAreas, texelDensity, texelDensityRating,
  resizeDimensions, estimateTextureBytes, formatMime,
  parseImageDimensions, listTexturesFromGLTF, summarizeTextures,
  validateLimits, generateBoxUVs, wrapUVsToTile, approximateVertexAO,
  buildOptimizationPlan,
} from './texture-ops.js';
import { isSkinnedStats, detectSkinnedGLTF, TEXTURE_RIGGED_WARNING } from './skinned.js';
import { stripSkinToStatic } from './static-export.js';

const $ = (id) => document.getElementById(id);
const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
const fmtBytes = (n) => n === null || n === undefined ? '—' : n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';

const viewer = new Viewer($('viewport'));
let original = null;      // THREE.Object3D (original GLB)
let optimized = null;     // THREE.Object3D (after Apply) or null
let showingOptimized = false;
let fileBuf = null;       // ArrayBuffer of the imported GLB
let fileName = '';
let measurement = null;   // {textures:[...], uvReports:[...], tris, ...}
let applied = false;
let isSkinnedFile = false; // true when the imported GLB has a skin/skeleton

function setStep(n) {
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  $('next-label').textContent = [
    'Tiếp theo: nhập một GLB (tĩnh hoặc đã rig).',
    'Tiếp theo: xem UV và texture, rồi bấm “Áp dụng tối ưu”.',
    'Tiếp theo: xem kết quả kiểm chứng, rồi xuất GLB đã tối ưu.',
    'Xong — GLB đã tối ưu sẵn sàng để tải xuống.',
  ][n] || '';
}

// ---------- GLB JSON chunk (for the real texture list) ----------
function parseGLBJson(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file.');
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

// ---------- measure: real UV + texture stats from the loaded model ----------
function measure() {
  const { json, bin } = parseGLBJson(fileBuf);
  const texList = listTexturesFromGLTF(json).map((t) => {
    let width = null, height = null, format = null;
    if (bin && t.bufferView !== null && t.bufferView !== undefined) {
      const bv = json.bufferViews[t.bufferView];
      const d = parseImageDimensions(bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength));
      if (d) { width = d.width; height = d.height; format = d.format; }
    }
    return { ...t, width, height, format };
  });
  const summary = summarizeTextures(texList);
  const uvReports = [];
  let tris = 0, missingUV = 0;
  original.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const pos = g.attributes.position;
    tris += Math.round((g.index ? g.index.count : pos.count) / 3);
    if (!g.attributes.uv) { missingUV++; uvReports.push({ name: o.name || '(mesh)', hasUV: false }); return; }
    const uv = g.attributes.uv.array;
    const a = analyzeUVs(uv);
    const areas = sumTriangleAreas(pos.array, uv, g.index ? g.index.array : null);
    const dens = texelDensity(areas.uvArea, areas.worldArea, 1024);
    uvReports.push({ name: o.name || '(mesh)', hasUV: true, ...a, ...areas, density1024: dens });
  });
  const limits = validateLimits({ fileBytes: fileBuf.byteLength, triangles: tris });
  measurement = { texList, summary, uvReports, tris, missingUV, limits, fileBytes: fileBuf.byteLength };
  return measurement;
}

function renderResults() {
  const m = measurement;
  const el = $('tex-results');
  if (!m) { el.innerHTML = '<p class="muted">UV, bản đồ đã bake, số liệu texture và kết quả kiểm chứng sẽ xuất hiện ở đây khi mô hình được tải.</p>'; return; }
  const uvRows = m.uvReports.map((r) => {
    if (!r.hasUV) return `<tr><td>${r.name}</td><td colspan="4" class="warn">Không có UV — sẽ tạo bằng box projection</td></tr>`;
    return `<tr><td>${r.name}</td><td>${r.count.toLocaleString()}</td><td>U[${r.minU.toFixed(3)}, ${r.maxU.toFixed(3)}]<br>V[${r.minV.toFixed(3)}, ${r.maxV.toFixed(3)}]</td><td>${r.overflowCount === 0 ? 'Không tràn' : `<span class="warn">Tràn: ${r.overflowCount} (${(r.overflowFraction * 100).toFixed(1)}%)</span>`}</td><td>${r.density1024 === null ? '— (UV area 0)' : r.density1024.toFixed(0) + ' tex/m (' + texelDensityRating(r.density1024) + ')'}</td></tr>`;
  }).join('');
  const texRows = m.texList.map((t) => {
    const est = t.width && t.height ? estimateTextureBytes(t.width, t.height, $('sel-format').value, parseFloat($('opt-quality').value)) : null;
    return `<tr><td>${t.name}</td><td>${t.mimeType || '—'}</td><td>${t.width ? t.width + '×' + t.height : '—'}</td><td>${fmtBytes(t.byteLength)}</td><td>${est ? '≈ ' + fmtBytes(est.estimatedBytes) + ' (' + $('sel-format').value.toUpperCase() + ')' : '—'}</td><td>${t.usedByMaterials.join(', ') || '—'}</td></tr>`;
  }).join('');
  const recs = [];
  if (m.missingUV) recs.push(`<li>${m.missingUV} mesh không có UV — bật “Tạo UV còn thiếu” để tạo bằng box projection.</li>`);
  const ov = m.uvReports.filter((r) => r.hasUV && r.overflowCount > 0);
  if (ov.length) recs.push(`<li class="warn">UV tràn [0,1] ở ${ov.length} mesh — kiểm tra wrap/repeat trước khi xuất (bản clone chỉ cảnh báo, không tự sửa UV gốc).</li>`);
  const deg = m.uvReports.filter((r) => r.hasUV && r.uvArea === 0);
  if (deg.length) recs.push(`<li class="warn">UV suy biến (diện tích UV = 0) ở ${deg.length} mesh — mọi UV trùng một điểm, texel density không đo được.</li>`);
  for (const t of m.texList) {
    if (t.width && t.height && Math.max(t.width, t.height) > parseInt($('sel-maxdim').value, 10)) {
      const r = resizeDimensions(t.width, t.height, parseInt($('sel-maxdim').value, 10));
      recs.push(`<li>Texture ${t.name} (${t.width}×${t.height}) nên thu nhỏ còn ${r.width}×${r.height}.</li>`);
    }
  }
  if (!recs.length) recs.push('<li>Không có vấn đề lớn — chỉ nén lại theo định dạng đã chọn.</li>');
  el.innerHTML = `
    ${isSkinnedFile ? `<p class="warn"><b>${TEXTURE_RIGGED_WARNING}</b></p>` : ''}
    <h3>Số liệu đã đo</h3>
    <p>${fileName} · ${fmtBytes(m.fileBytes)} · ${m.tris.toLocaleString()} tam giác · ${m.uvReports.length} mesh · ${m.limits.ok ? 'trong giới hạn 100 MB / 500.000 tam giác' : '<span class="warn">' + m.limits.problems.join(' ') + '</span>'}</p>
    <h3>Texture (${m.summary.count} · tổng ${fmtBytes(m.summary.totalBytes)})</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Tên</th><th align="left">MIME</th><th align="left">Kích thước</th><th align="left">Dung lượng</th><th align="left">Ước tính sau nén*</th><th align="left">Dùng bởi</th></tr>${texRows}</table>
    <p class="muted">*Ước tính nén là heuristic (PNG ~55%, JPG ~12%, WebP ~9% của RGBA gốc) — dung lượng thật đo sau khi bấm “Áp dụng tối ưu”.</p>
    <h3>UV theo mesh</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Mesh</th><th align="left">Số UV</th><th align="left">Khoảng</th><th align="left">Tràn [0,1]</th><th align="left">Texel density @1024</th></tr>${uvRows}</table>
    <h3>Đề xuất</h3><ul>${recs.join('')}</ul>
    <div id="verify-box"></div>`;
}

// ---------- canvas texture resize / compress ----------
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
  return { canvas, blob: outBlob, width: r.width, height: r.height, origWidth: img.naturalWidth, origHeight: img.naturalHeight, resized: r.changed };
}

// ---------- bake approximations (canvas, UV-space triangle fill) ----------
function bakeMapCanvas(mesh, kind) {
  const g = mesh.geometry;
  const pos = g.attributes.position, uv = g.attributes.uv, nor = g.attributes.normal;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = kind === 'ao' ? '#ffffff' : '#8080ff';
  ctx.fillRect(0, 0, size, size);
  if (!uv || !g.index) return canvas;
  const idx = g.index.array;
  const ao = kind === 'ao' ? approximateVertexAO(pos.array, nor ? nor.array : null, idx) : null;
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idx[t], idx[t + 1], idx[t + 2]];
    let fill;
    if (kind === 'ao') {
      const m = Math.round(((ao[tri[0]] + ao[tri[1]] + ao[tri[2]]) / 3) * 255);
      fill = `rgb(${m},${m},${m})`;
    } else {
      // face normal -> RGB (approximation: flat per-face normal, not ray-traced)
      const a = tri[0], b = tri[1], c = tri[2];
      const e1 = [pos.array[b * 3] - pos.array[a * 3], pos.array[b * 3 + 1] - pos.array[a * 3 + 1], pos.array[b * 3 + 2] - pos.array[a * 3 + 2]];
      const e2 = [pos.array[c * 3] - pos.array[a * 3], pos.array[c * 3 + 1] - pos.array[a * 3 + 1], pos.array[c * 3 + 2] - pos.array[a * 3 + 2]];
      let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
      const len = Math.hypot(nx, ny, nz) || 1; nx /= len; ny /= len; nz /= len;
      fill = `rgb(${Math.round((nx * 0.5 + 0.5) * 255)},${Math.round((ny * 0.5 + 0.5) * 255)},${Math.round((nz * 0.5 + 0.5) * 255)})`;
    }
    ctx.fillStyle = fill;
    ctx.beginPath();
    tri.forEach((vi, k) => {
      const x = uv.array[vi * 2] * size, y = (1 - uv.array[vi * 2 + 1]) * size;
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath(); ctx.fill();
  }
  return canvas;
}

// ---------- import ----------
async function onImport(file) {
  if (!file) return;
  isSkinnedFile = false;
  if (!/\.glb$/i.test(file.name)) { toast('Texture Optimizer chỉ nhận file .glb.'); return; }
  if (file.size > LIMITS.maxFileBytes) { toast(`File vượt giới hạn 100 MB (${fmtBytes(file.size)}).`); return; }
  try {
    fileBuf = await file.arrayBuffer();
    fileName = file.name;
    const { object, stats } = await loadCharacterFile(file);
    original = object;
    optimized = null; applied = false; showingOptimized = false;
    $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on'); $('btn-opt').disabled = true;
    $('btn-export').disabled = true;
    $('btn-apply').disabled = false;
    // Rigged files are ACCEPTED (user decision 2026-11-29): UV/texture
    // are measured and optimized exactly like a static file, but skin
    // weights + skeleton binding are NOT kept in the export — the
    // export button says so, and onExport strips skin/bones via
    // stripSkinToStatic. Warn clearly; keep every button enabled.
    const { json } = parseGLBJson(fileBuf);
    isSkinnedFile = isSkinnedStats(stats) || detectSkinnedGLTF(json).isSkinned;
    $('btn-export').textContent = isSkinnedFile ? 'Xuất GLB tĩnh đã tối ưu' : 'Xuất GLB đã tối ưu';
    viewer.setObject(original);
    viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
    $('char-status').textContent = `${file.name} · ${stats.tris.toLocaleString()} tris`;
    $('char-status').className = 'status ok';
    $('empty-state').style.display = 'none';
    measure();
    renderResults();
    setStep(1);
    toast('Đã tải GLB — xem UV và texture ở panel phải.');
  } catch (e) {
    console.error(e);
    toast('Không đọc được GLB: ' + e.message);
  }
}

// ---------- apply optimization ----------
async function onApply() {
  if (!original || !measurement) return;
  const maxDim = parseInt($('sel-maxdim').value, 10);
  const format = $('sel-format').value;
  const quality = parseFloat($('opt-quality').value);
  const doGenUV = $('opt-genuv').checked;
  const doAO = $('opt-bake-ao').checked;
  const doNormal = $('opt-bake-normal').checked;
  const plan = buildOptimizationPlan(
    { missingUV: measurement.missingUV > 0, uvOverflow: measurement.uvReports.some((r) => r.hasUV && r.overflowCount > 0),
      overflowCount: measurement.uvReports.reduce((s, r) => s + (r.overflowCount || 0), 0),
      textures: measurement.texList.map((t, i) => ({ index: i, name: t.name, width: t.width, height: t.height })) },
    { maxDim, format, quality, generateUV: doGenUV, bakeAO: doAO, bakeNormal: doNormal });
  $('btn-apply').disabled = true;
  toast('Đang tối ưu trong trình duyệt…');
  try {
    optimized = original.clone(true);
    // Re-clone geometries AND materials so the original stays untouched
    // (toggle Bản gốc / Đã tối ưu must not mutate the original).
    optimized.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry = o.geometry.clone();
      o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
    });
    const { json, bin } = parseGLBJson(fileBuf);
    const beforeBytes = measurement.summary.totalBytes;
    let afterBytes = 0;
    const perTex = [];
    // 1) UV generation for meshes without UVs (box projection, then wrap to [0,1])
    optimized.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      if (!g.attributes.uv && doGenUV) {
        const gen = generateBoxUVs(g.attributes.position.array, g.attributes.normal ? g.attributes.normal.array : null, 1);
        g.setAttribute('uv', new THREE.BufferAttribute(wrapUVsToTile(gen), 2));
      }
    });
    // 2) Resize + compress each embedded texture image (canvas toBlob)
    const texBySource = new Map(); // image index -> {canvas, blob, ...}
    for (const t of measurement.texList) {
      if (t.bufferView === null || t.bufferView === undefined || !bin) continue;
      const bv = json.bufferViews[t.bufferView];
      const bytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const blob = new Blob([bytes], { type: t.mimeType || 'image/jpeg' });
      const r = await resizeImageBlob(blob, maxDim, format, quality);
      texBySource.set(t.index, r);
      afterBytes += r.blob.size;
      perTex.push({ name: t.name, from: `${r.origWidth}×${r.origHeight} ${fmtBytes(t.byteLength)}`, to: `${r.width}×${r.height} ${fmtBytes(r.blob.size)} ${format.toUpperCase()}` });
    }
    // Swap material maps to the resized canvas textures (match by glTF texture source order:
    // materials in the loaded scene keep their map; replace each material's map once).
    const usedCanvases = [...texBySource.values()];
    optimized.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((mat, mi) => {
        if (!mat) return;
        const src = usedCanvases[mi % usedCanvases.length];
        if (mat.map && src) {
          const ct = new THREE.CanvasTexture(src.canvas);
          ct.flipY = mat.map.flipY; ct.colorSpace = mat.map.colorSpace;
          mat.map = ct;
        }
        if (doAO) {
          const aoCanvas = bakeMapCanvas(o, 'ao');
          const aoTex = new THREE.CanvasTexture(aoCanvas);
          mat.aoMap = aoTex; mat.aoMapIntensity = 1;
        }
        if (doNormal) {
          const nCanvas = bakeMapCanvas(o, 'normal');
          mat.normalMap = new THREE.CanvasTexture(nCanvas);
        }
        mat.needsUpdate = true;
      });
    });
    applied = true;
    showingOptimized = true;
    $('btn-opt').disabled = false;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    $('btn-export').disabled = false;
    viewer.setObject(optimized);
    viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
    setStep(2);
    // Verification: re-measure the OPTIMIZED object (UV overflow + sizes)
    const verify = [];
    optimized.traverse((o) => {
      if (!o.isMesh || !o.geometry.attributes.uv) return;
      const a = analyzeUVs(o.geometry.attributes.uv.array);
      verify.push({ name: o.name || '(mesh)', overflow: a.overflowCount, count: a.count });
    });
    const vbox = $('verify-box');
    if (vbox) {
      vbox.innerHTML = `<h3>Kết quả kiểm chứng (sau tối ưu)</h3>
        <p>Texture: ${fmtBytes(beforeBytes)} → ${fmtBytes(afterBytes)} (${beforeBytes ? Math.round((1 - afterBytes / beforeBytes) * 100) : 0}% nhỏ hơn, đo thật từ canvas.toBlob).</p>
        <ul>${perTex.map((p) => `<li>${p.name}: ${p.from} → ${p.to}</li>`).join('')}</ul>
        <p>UV sau tối ưu: ${verify.map((v) => `${v.name}: ${v.count} UV, tràn ${v.overflow}`).join(' · ') || '—'}</p>
        <p class="muted">Baking có thể thay đổi diện mạo. ${doAO || doNormal ? 'Bản đồ bake là XẤP XỈ (AO: curvature proxy; Normal: pháp tuyến mặt) — không phải ray-traced bake.' : ''} UV và texture được tối ưu trong trình duyệt.</p>`;
    }
    toast(`Đã tối ưu: texture ${fmtBytes(beforeBytes)} → ${fmtBytes(afterBytes)}. Bấm “Xuất GLB đã tối ưu” để tải xuống.`);
  } catch (e) {
    console.error(e);
    $('btn-apply').disabled = false;
    toast('Tối ưu thất bại: ' + e.message);
  }
}

// ---------- export ----------
function onExport() {
  if (!optimized || !applied) return;
  // Rigged files export as STATIC GLB: skin + skeleton are stripped
  // from a copy (the optimized preview object is never mutated).
  const toExport = isSkinnedFile ? stripSkinToStatic(optimized) : optimized;
  const exporter = new GLTFExporter();
  exporter.parse(toExport, (result) => {
    const blob = result instanceof ArrayBuffer ? new Blob([result], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName.replace(/\.glb$/i, '') + (isSkinnedFile ? '-optimized-static.glb' : '-optimized.glb');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStep(3);
    toast('Đã xuất GLB đã tối ưu.');
  }, (e) => toast('Xuất GLB thất bại: ' + e.message), { binary: true });
}

// ---------- wiring ----------
$('btn-import').onclick = () => $('file-input').click();
$('btn-import2').onclick = () => $('file-input').click();
$('btn-upload').onclick = () => $('file-input').click();
$('file-input').addEventListener('change', (e) => onImport(e.target.files[0]));
$('btn-apply').onclick = onApply;
$('btn-export').onclick = onExport;
$('btn-what').onclick = () => $('what-box').classList.toggle('open');
$('btn-flow').onclick = () => $('flow-dialog').showModal();
$('btn-close-flow').onclick = () => $('flow-dialog').close();
$('btn-orig').onclick = () => {
  if (!original) return;
  showingOptimized = false;
  $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on');
  viewer.setObject(original);
  viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
};
$('btn-opt').onclick = () => {
  if (!optimized) return;
  showingOptimized = true;
  $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
  viewer.setObject(optimized);
  viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
};
$('opt-wire').addEventListener('change', (e) => viewer.setDisplayMode(e.target.checked ? 'wireframe' : 'material'));
$('sel-format').addEventListener('change', () => { if (measurement) renderResults(); });
$('sel-maxdim').addEventListener('change', () => { if (measurement) renderResults(); });
$('opt-quality').addEventListener('input', (e) => { $('quality-val').textContent = e.target.value; if (measurement) renderResults(); });
$('btn-reset-view').onclick = () => { viewer.resetCamera(); };
setStep(0);
