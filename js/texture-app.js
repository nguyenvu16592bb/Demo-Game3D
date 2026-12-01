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
  buildOptimizationPlan, buildMaterialSlotMap, findSlotMapEntry,
} from './texture-ops.js';
import { isSkinnedStats, detectSkinnedGLTF } from './skinned.js';
import { stripSkinToStatic } from './static-export.js';
import { chooseTextureSetting } from './autogen-budget.js';
import { ProgressBar } from './progress-bar.js';
import { wireAutoGenBar } from './autogen-progress.js';
import { t, applyI18n, getLang, setLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
const fmtBytes = (n) => n === null || n === undefined ? '—' : n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';

const viewer = new Viewer($('viewport'));
let lang = getLang();
let currentStep = 0;
let original = null;      // THREE.Object3D (original GLB)
let optimized = null;     // THREE.Object3D (after Apply) or null
let showingOptimized = false;
let fileBuf = null;       // ArrayBuffer of the imported GLB
let fileName = '';
let measurement = null;   // {textures:[...], uvReports:[...], tris, ...}
let applied = false;
let isSkinnedFile = false; // true when the imported GLB has a skin/skeleton

function setStep(n) {
  currentStep = n;
  document.querySelectorAll('#steps .step').forEach((el, i) => {
    el.classList.toggle('done', i < n);
    el.classList.toggle('active', i === n);
  });
  $('next-label').textContent = t(lang, ['texNext1', 'texNext2', 'texNext3', 'texNext4'][n]) || '';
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
  if (!m) { el.innerHTML = `<p class="muted">${t(lang, 'texResultsEmpty')}</p>`; return; }
  // The optimisation plan for the CURRENT control values (A3-3): when no
  // step would change anything the real site says "Nothing to optimize"
  // and disables Optimize — so do we (Apply button below).
  const plan = currentPlan();
  const uvRows = m.uvReports.map((r) => {
    if (!r.hasUV) return `<tr><td>${r.name}</td><td colspan="4" class="warn">${t(lang, 'texNoUv')}</td></tr>`;
    return `<tr><td>${r.name}</td><td>${r.count.toLocaleString()}</td><td>U[${r.minU.toFixed(3)}, ${r.maxU.toFixed(3)}]<br>V[${r.minV.toFixed(3)}, ${r.maxV.toFixed(3)}]</td><td>${r.overflowCount === 0 ? t(lang, 'texNoOverflow') : `<span class="warn">${t(lang, 'texOverflow', { n: r.overflowCount, pct: (r.overflowFraction * 100).toFixed(1) })}</span>`}</td><td>${r.density1024 === null ? '— (UV area 0)' : r.density1024.toFixed(0) + ' tex/m (' + texelDensityRating(r.density1024) + ')'}</td></tr>`;
  }).join('');
  const texRows = m.texList.map((t) => {
    // Estimate in the TARGET format — with "giữ định dạng gốc" each
    // texture is estimated in its own source format, not one global one.
    const fmt = $('sel-format').value === 'original' ? (t.format || 'png') : $('sel-format').value;
    const est = t.width && t.height ? estimateTextureBytes(t.width, t.height, fmt, parseFloat($('opt-quality').value)) : null;
    return `<tr><td>${t.name}</td><td>${t.mimeType || '—'}</td><td>${t.width ? t.width + '×' + t.height : '—'}</td><td>${fmtBytes(t.byteLength)}</td><td>${est ? '≈ ' + fmtBytes(est.estimatedBytes) + ' (' + fmt.toUpperCase() + ')' : '—'}</td><td>${t.usedByMaterials.join(', ') || '—'}</td></tr>`;
  }).join('');
  const recs = [];
  if (m.missingUV) recs.push(`<li>${t(lang, 'texRecMissingUv', { n: m.missingUV })}</li>`);
  const ov = m.uvReports.filter((r) => r.hasUV && r.overflowCount > 0);
  if (ov.length) recs.push(`<li class="warn">${t(lang, 'texRecOverflow', { n: ov.length })}</li>`);
  const deg = m.uvReports.filter((r) => r.hasUV && r.uvArea === 0);
  if (deg.length) recs.push(`<li class="warn">${t(lang, 'texRecDegenerate', { n: deg.length })}</li>`);
  for (const tt of m.texList) {
    if (tt.width && tt.height && Math.max(tt.width, tt.height) > parseInt($('sel-maxdim').value, 10)) {
      const r = resizeDimensions(tt.width, tt.height, parseInt($('sel-maxdim').value, 10));
      recs.push(`<li>${t(lang, 'texRecResize', { name: tt.name, w: tt.width, h: tt.height, rw: r.width, rh: r.height })}</li>`);
    }
  }
  if (!recs.length) recs.push(`<li>${t(lang, 'texRecNone')}</li>`);
  // A3-3: plan status line + Apply enablement follow the plan, not a
  // fixed rule. (Plan strings use i18n keys texPlanHasWork /
  // texNothingToOptimizeTitle / texPlanNoWorkDetail.)
  const planLine = plan.hasWork
    ? `<p>${t(lang, 'texPlanHasWork', { done: plan.steps.filter((s) => s.applies).length, total: plan.steps.length })}</p>`
    : `<p><b>${t(lang, 'texNothingToOptimizeTitle')}</b> — ${t(lang, 'texPlanNoWorkDetail')}</p>`;
  $('btn-apply').disabled = !plan.hasWork;
  el.innerHTML = `
    ${isSkinnedFile ? `<p class="warn"><b>${t(lang, 'texRiggedWarning')}</b></p>` : ''}
    <h3>${t(lang, 'texMeasuredHeading')}</h3>
    <p>${t(lang, 'texMeasuredLine', { file: fileName, size: fmtBytes(m.fileBytes), tris: m.tris.toLocaleString(), meshes: m.uvReports.length, limits: m.limits.ok ? t(lang, 'texWithinLimits') : '<span class="warn">' + m.limits.problems.join(' ') + '</span>' })}</p>
    <h3>${t(lang, 'texTexturesHeading', { n: m.summary.count, bytes: fmtBytes(m.summary.totalBytes) })}</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">${t(lang, 'texTableName')}</th><th align="left">MIME</th><th align="left">${t(lang, 'texTableSize')}</th><th align="left">${t(lang, 'texTableBytes')}</th><th align="left">${t(lang, 'texTableEst')}</th><th align="left">${t(lang, 'texTableUsedBy')}</th></tr>${texRows}</table>
    <p class="muted">${t(lang, 'texEstNote')}</p>
    <h3>${t(lang, 'texUvHeading')}</h3>
    <table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th align="left">Mesh</th><th align="left">${t(lang, 'texUvTableCount')}</th><th align="left">${t(lang, 'texUvTableRange')}</th><th align="left">${t(lang, 'texUvTableOverflow')}</th><th align="left">${t(lang, 'texUvTableDensity')}</th></tr>${uvRows}</table>
    <h3>${t(lang, 'texRecHeading')}</h3><ul>${recs.join('')}</ul>
    ${planLine}
    <div id="verify-box"></div>`;
}

// ---------- optimisation plan for the current controls (A3-3) ----------
// Same inputs onApply() uses, so the "Không có gì để tối ưu" state and
// the Apply button always agree with what Apply would actually do.
function currentPlan() {
  if (!measurement) return { steps: [], hasWork: false };
  return buildOptimizationPlan(
    { missingUV: measurement.missingUV > 0, uvOverflow: measurement.uvReports.some((r) => r.hasUV && r.overflowCount > 0),
      overflowCount: measurement.uvReports.reduce((s, r) => s + (r.overflowCount || 0), 0),
      textures: measurement.texList.map((t, i) => ({ index: i, name: t.name, width: t.width, height: t.height, format: t.format })) },
    { maxDim: parseInt($('sel-maxdim').value, 10), format: $('sel-format').value,
      quality: parseFloat($('opt-quality').value), generateUV: $('opt-genuv').checked,
      bakeAO: $('opt-bake-ao').checked, bakeNormal: $('opt-bake-normal').checked });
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
  if (!outBlob) throw new Error(t(lang, 'texFormatUnsupported', { format: format.toUpperCase() }));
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
  if (!/\.glb$/i.test(file.name)) { toast(t(lang, 'texOnlyGlb')); return; }
  if (file.size > LIMITS.maxFileBytes) { toast(t(lang, 'texTooBig', { size: fmtBytes(file.size) })); return; }
  try {
    fileBuf = await file.arrayBuffer();
    fileName = file.name;
    const { object, stats } = await loadCharacterFile(file);
    original = object;
    optimized = null; applied = false; showingOptimized = false;
    $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on'); $('btn-opt').disabled = true;
    $('btn-export').disabled = true;
    $('btn-apply').disabled = false;
    $('btn-tex-budget').disabled = false;
    // Rigged files are ACCEPTED (user decision 2026-11-29): UV/texture
    // are measured and optimized exactly like a static file, but skin
    // weights + skeleton binding are NOT kept in the export — the
    // export button says so, and onExport strips skin/bones via
    // stripSkinToStatic. Warn clearly; keep every button enabled.
    const { json } = parseGLBJson(fileBuf);
    isSkinnedFile = isSkinnedStats(stats) || detectSkinnedGLTF(json).isSkinned;
    $('btn-export').textContent = isSkinnedFile ? t(lang, 'texExportStatic') : t(lang, 'texExport');
    viewer.setObject(original);
    viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
    $('char-status').textContent = `${file.name} · ${stats.tris.toLocaleString()} tris`;
    $('char-status').className = 'status ok';
    $('empty-state').style.display = 'none';
    measure();
    renderResults();
    setStep(1);
    toast(t(lang, 'texLoaded'));
  } catch (e) {
    console.error(e);
    toast(t(lang, 'texReadFailed', { msg: e.message }));
  }
}

// ---------- apply optimization ----------
async function onApply({ onProgress = null, signal = null } = {}) {
  if (!original || !measurement) return { ok: false, error: new Error('no model') };
  // 3 bước lớn: (0) tạo UV cho mesh thiếu UV, (1) nén từng texture,
  // (2) gán texture + bake AO/normal + kiểm chứng. onProgress(step, frac,
  // label) báo tiến độ thật; signal hủy được giữa các texture và trước
  // bước 2 (bản optimized là clone — hủy thì bỏ, bản gốc không đổi).
  const cancelled = () => !!(signal && signal.aborted);
  const maxDim = parseInt($('sel-maxdim').value, 10);
  const format = $('sel-format').value;
  const quality = parseFloat($('opt-quality').value);
  const doGenUV = $('opt-genuv').checked;
  const doAO = $('opt-bake-ao').checked;
  const doNormal = $('opt-bake-normal').checked;
  const plan = buildOptimizationPlan(
    { missingUV: measurement.missingUV > 0, uvOverflow: measurement.uvReports.some((r) => r.hasUV && r.overflowCount > 0),
      overflowCount: measurement.uvReports.reduce((s, r) => s + (r.overflowCount || 0), 0),
      textures: measurement.texList.map((t, i) => ({ index: i, name: t.name, width: t.width, height: t.height, format: t.format })) },
    { maxDim, format, quality, generateUV: doGenUV, bakeAO: doAO, bakeNormal: doNormal });
  // A3-3: nothing to do (e.g. defaults 1024 px + original format on a file
  // already at 1024 px) — the button is disabled in that state, but the
  // budget flow calls onApply directly, so guard here too.
  if (!plan.hasWork) {
    toast(t(lang, 'texNothingToOptimize'));
    return { ok: false, nothingToDo: true };
  }
  $('btn-apply').disabled = true;
  toast(t(lang, 'texOptimizing'));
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
    onProgress?.(0, 0, t(lang, 'texGenUv'));
    optimized.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      if (!g.attributes.uv && doGenUV) {
        const gen = generateBoxUVs(g.attributes.position.array, g.attributes.normal ? g.attributes.normal.array : null, 1);
        g.setAttribute('uv', new THREE.BufferAttribute(wrapUVsToTile(gen), 2));
      }
    });
    onProgress?.(0, 1, t(lang, 'texGenUv'));
    // 2) Resize + compress each embedded texture image (canvas toBlob)
    const texBySource = new Map(); // image index -> {canvas, blob, ...}
    const texTotal = measurement.texList.filter((t) => t.bufferView !== null && t.bufferView !== undefined && bin).length;
    let texDone = 0;
    for (const t of measurement.texList) {
      if (t.bufferView === null || t.bufferView === undefined || !bin) continue;
      if (cancelled()) throw { code: 'cancelled' };
      onProgress?.(1, texDone / Math.max(texTotal, 1), `Texture ${texDone + 1}/${texTotal}…`);
      const bv = json.bufferViews[t.bufferView];
      const bytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const blob = new Blob([bytes], { type: t.mimeType || 'image/jpeg' });
      // A3-3: "giữ định dạng gốc" resolves per texture to its own source
      // format (a 1024 px JPEG stays JPEG, a PNG stays PNG) instead of
      // forcing every texture through one global format.
      const texFormat = format === 'original' ? (t.format || 'png') : format;
      const r = await resizeImageBlob(blob, maxDim, texFormat, quality);
      texBySource.set(t.index, r);
      afterBytes += r.blob.size;
      perTex.push({ name: t.name, from: `${r.origWidth}×${r.origHeight} ${fmtBytes(t.byteLength)}`, to: `${r.width}×${r.height} ${fmtBytes(r.blob.size)} ${texFormat.toUpperCase()}` });
      texDone++;
      onProgress?.(1, texDone / Math.max(texTotal, 1), `Texture ${texDone}/${texTotal}`);
    }
    if (cancelled()) throw { code: 'cancelled' };
    // Swap material maps to the resized canvas textures, BY SLOT (A3-4).
    // The glTF material -> slot -> source-image map tells us exactly which
    // resized canvas belongs in each slot: mat.map gets the material's own
    // baseColor image, mat.normalMap its own normal image, and so on. Slots
    // sharing one source image (roughnessMap + metalnessMap both come from
    // metallicRoughnessTexture) share one CanvasTexture. A slot whose source
    // was not resized (e.g. an external-URI texture) is left untouched.
    // The old code assigned `usedCanvases[mi % usedCanvases.length]` — the
    // material's INDEX into the canvas list — so with 2+ materials the 2nd
    // material silently received the 1st material's texture.
    onProgress?.(2, 0, t(lang, 'agsTexApplying'));
    const slotMap = buildMaterialSlotMap(json);
    // One CanvasTexture per (source image, flipY, colorSpace): slots that
    // share a source image AND the same sampler settings (roughnessMap +
    // metalnessMap) share one texture; slots with different settings
    // (map is sRGB, normalMap is linear) get separate instances so neither
    // slot's colorSpace is clobbered by the other.
    const canvasTexByKey = new Map();
    const canvasTextureFor = (imageIndex, oldTex) => {
      if (imageIndex === null || imageIndex === undefined) return null;
      const src = texBySource.get(imageIndex);
      if (!src) return null;
      const key = `${imageIndex}|${oldTex ? oldTex.flipY : ''}|${oldTex ? oldTex.colorSpace : ''}`;
      if (canvasTexByKey.has(key)) return canvasTexByKey.get(key);
      const ct = new THREE.CanvasTexture(src.canvas);
      if (oldTex) { ct.flipY = oldTex.flipY; ct.colorSpace = oldTex.colorSpace; }
      canvasTexByKey.set(key, ct);
      return ct;
    };
    const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'];
    optimized.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((mat) => {
        if (!mat) return;
        const entry = findSlotMapEntry(slotMap, mat.name);
        for (const slot of TEXTURE_SLOTS) {
          const old = mat[slot];
          if (!old) continue;
          // Named material with a known slot map: replace from the slot's
          // own source image. Unnamed/duplicate materials: fall back to the
          // old texture's image only when exactly one canvas exists (the
          // single-texture case is unambiguous); otherwise leave the slot
          // alone rather than guessing a wrong texture.
          let replacement = null;
          if (entry && entry.slots[slot] !== null && entry.slots[slot] !== undefined) {
            replacement = canvasTextureFor(entry.slots[slot], old);
          } else if (texBySource.size === 1) {
            replacement = canvasTextureFor([...texBySource.keys()][0], old);
          }
          if (replacement) mat[slot] = replacement;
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
      vbox.innerHTML = `<h3>${t(lang, 'texVerifyHeading')}</h3>
        <p>${t(lang, 'texVerifyTextures', { before: fmtBytes(beforeBytes), after: fmtBytes(afterBytes), pct: beforeBytes ? Math.round((1 - afterBytes / beforeBytes) * 100) : 0 })}</p>
        <ul>${perTex.map((p) => `<li>${p.name}: ${p.from} → ${p.to}</li>`).join('')}</ul>
        <p>${t(lang, 'texVerifyUv', { list: verify.map((v) => t(lang, 'texVerifyUvItem', { name: v.name, count: v.count, overflow: v.overflow })).join(' · ') || '—' })}</p>
        <p class="muted">${t(lang, 'texVerifyBakeNote', { bakeNote: doAO || doNormal ? t(lang, 'texBakeApprox') : '' })}</p>`;
    }
    toast(t(lang, 'texOptimizedToast', { before: fmtBytes(beforeBytes), after: fmtBytes(afterBytes) }));
    onProgress?.(2, 1, t(lang, 'texApply'));
    return { ok: true };
  } catch (e) {
    // A cancel is not an error: do not log it as one (console.error here
    // used to print "{code: cancelled}" on every cancel).
    if (e && e.code === 'cancelled') { $('btn-apply').disabled = false; toast(t(lang, 'agsCancelled')); return { ok: false, cancelled: true }; }
    console.error(e);
    $('btn-apply').disabled = false;
    toast(t(lang, 'texOptimizeFailed', { msg: e.message }));
    return { ok: false, error: e };
  }
}

// ---------- export ----------
// ---------- Auto Gen — Texture theo ngân sách (item 6) ----------
// Tries resolution/format/quality combos arithmetically (no render), picks
// the smallest setting that still fits the byte budget at >= 95% measured
// quality proxy, applies it to the controls, and runs the normal Apply.
// When no combo fits, the smallest tried setting is reported honestly and
// NOT applied (chosen.fits === false).
// Localized display strings for the budget progress bar (js/i18n.js pb* keys).
function pbTexts() {
  return {
    cancelBtn: t(lang, 'pbCancelBtn'),
    running: (d) => t(lang, 'pbRunning', { dur: d }),
    done: (d) => t(lang, 'pbDone', { dur: d }),
    stopped: (d) => t(lang, 'pbStopped', { dur: d }),
    cancelledLabel: t(lang, 'pbCancelledLabel'),
    cancelledAfter: (d) => t(lang, 'pbCancelledAfter', { dur: d }),
    almostDone: t(lang, 'pbAlmostDone'),
    remaining: (d) => t(lang, 'pbRemaining', { dur: d }),
  };
}
let texBudgetBar = null;
async function onTexBudget() {
  if (!measurement) return;
  const budgetMB = parseFloat($('tex-budget-mb').value) || 8;
  const budgetBytes = Math.round(budgetMB * 1024 * 1024);
  const slot = $('tex-budget-slot');
  if (!texBudgetBar) texBudgetBar = new ProgressBar(slot, { cancellable: false, label: '', texts: pbTexts() });
  texBudgetBar.start(2, t(lang, 'agsTexBudgetBtn'));
  await new Promise((r) => setTimeout(r, 0));
  try {
    const textures = measurement.texList.map((x) => ({ width: x.width || 1024, height: x.height || 1024, format: (x.format || 'png').toLowerCase(), quality: 0.85 }));
    const res = chooseTextureSetting({ textures, budgetBytes });
    const chosen = res.chosen;
    const lines = res.tried.slice(0, 12).map((x) => `${x.maxDim}px ${x.format} q${x.quality} → ${fmtBytes(x.estBytes)} (${(x.qualityProxy * 100).toFixed(0)}%)${x.fits ? ' ✓' : ''}`);
    if (chosen && chosen.fits) {
      texBudgetBar.setProgress(1, 2, t(lang, 'agsTexApplying'));
      // Apply the chosen setting to the controls (add the exact maxDim
      // option when it is not one of the preset values, e.g. 256 px).
      const sel = $('sel-maxdim');
      if (![...sel.options].some((o) => +o.value === chosen.maxDim)) {
        const opt = document.createElement('option');
        opt.value = String(chosen.maxDim); opt.textContent = `${chosen.maxDim} px`;
        sel.appendChild(opt);
      }
      sel.value = String(chosen.maxDim);
      $('sel-format').value = chosen.format;
      $('opt-quality').value = String(chosen.quality);
      $('quality-val').textContent = String(chosen.quality);
      $('tex-budget-report').innerHTML = `<b>${t(lang, 'agsTexBudgetDone', { budget: fmtBytes(budgetBytes), dim: chosen.maxDim, fmt: chosen.format, q: chosen.quality, bytes: fmtBytes(chosen.estBytes), qual: (chosen.qualityProxy * 100).toFixed(0) })}</b><br>` + lines.join('<br>');
      toast(t(lang, 'agsTexBudgetDone', { budget: fmtBytes(budgetBytes), dim: chosen.maxDim, fmt: chosen.format, q: chosen.quality, bytes: fmtBytes(chosen.estBytes), qual: (chosen.qualityProxy * 100).toFixed(0) }));
      // The budget bar's step 2 IS the Apply: report the Apply's 3 big
      // steps as sub-progress of that step (no second bar on top of it).
      const res2 = await onApply({
        onProgress: (step, frac, label) => texBudgetBar.setProgress(1 + (step + frac) / 3, 2, label),
      });
      if (res2?.ok || res2?.nothingToDo) texBudgetBar.complete();
      else texBudgetBar.fail(res2?.cancelled ? t(lang, 'agsCancelled') : String(res2?.error?.message || 'apply failed'));
    } else {
      texBudgetBar.complete();
      $('tex-budget-report').innerHTML = `<b>${t(lang, 'agsBudgetNoReach', { budget: fmtBytes(budgetBytes), detail: `${fmtBytes(chosen ? chosen.estBytes : 0)}` })}</b><br>` + lines.join('<br>');
      toast(t(lang, 'agsBudgetNoReach', { budget: fmtBytes(budgetBytes), detail: `${fmtBytes(chosen ? chosen.estBytes : 0)}` }));
    }
  } catch (e) {
    texBudgetBar.fail(String(e && e.message || e));
    toast(t(lang, 'texLoadError'));
  }
}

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
    toast(t(lang, 'texExported'));
  }, (e) => toast(t(lang, 'texExportFailed', { msg: e.message })), { binary: true });
}

// ---------- wiring ----------
$('btn-import').onclick = () => $('file-input').click();
$('btn-import2').onclick = () => $('file-input').click();
$('btn-upload').onclick = () => $('file-input').click();
$('btn-lang').onclick = () => {
  lang = setLang(lang === 'vi' ? 'en' : 'vi');
  applyI18n(lang);
  $('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
  setStep(currentStep);
  if (measurement) renderResults();
  if (original) $('btn-export').textContent = isSkinnedFile ? t(lang, 'texExportStatic') : t(lang, 'texExport');
};
$('btn-signin').onclick = () => alert(t(lang, 'signinDemo'));
$('file-input').addEventListener('change', (e) => onImport(e.target.files[0]));
let texApplyBar = null;
$('btn-apply').onclick = async () => {
  // Own bar for the standalone Apply (3 big steps + cancel). When Apply
  // runs from the budget flow it reports into the budget bar instead —
  // never two bars at once. wireAutoGenBar returns {bar, controller,
  // signal} — bar methods live on .bar, the abort signal on .signal.
  if (!texApplyBar) texApplyBar = wireAutoGenBar($('tex-apply-slot'), { texts: pbTexts() });
  texApplyBar.bar.start(3, t(lang, 'texApply'));
  const res = await onApply({
    signal: texApplyBar.signal,
    onProgress: (step, frac, label) => texApplyBar.bar.setProgress(step + frac, 3, label),
  });
  if (res?.ok) texApplyBar.bar.complete();
  else if (res?.cancelled) { /* bar already shows "Đã hủy" via its button */ }
  else if (res?.nothingToDo) texApplyBar.bar.complete(); // A3-3: "Không có gì để tối ưu" is a done state, not a failure
  else texApplyBar.bar.fail(String(res?.error?.message || 'apply failed'));
};
$('btn-tex-budget').onclick = onTexBudget;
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
// A3-3: the plan (and the Apply button) also depends on these checkboxes.
for (const id of ['opt-genuv', 'opt-bake-ao', 'opt-bake-normal']) {
  $(id).addEventListener('change', () => { if (measurement) renderResults(); });
}
$('btn-reset-view').onclick = () => { viewer.resetCamera(); };
applyI18n(lang);
$('btn-lang').textContent = lang === 'vi' ? 'VI / EN' : 'EN / VI';
setStep(0);
