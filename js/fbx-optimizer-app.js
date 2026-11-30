// fbx-optimizer-app.js — FBX Optimizer (FBX-only, chuyên sâu).
//
// KHÁC model-optimizer (tools/model-optimizer.html + js/model-optimizer-app.js):
// - model-optimizer nhận GLB/glTF/FBX/OBJ/STL, chỉ có 1 thanh trượt "giữ %
//   tam giác" + gộp mesh + làm tròn tọa độ, xuất GLB tĩnh (bỏ skin/xương).
// - Trang này CHỈ nhận .fbx, và làm những thứ model-optimizer KHÔNG có:
//   1) Mục tiêu kích thước chọn trước theo mốc (<1MB / 700K / 500K / 300K,
//      mẫu optimizer tiers đã có trong repo) — tỉ lệ giữ tris được GIẢI
//      từ mốc (solveKeepRatio), không phải nhập tay %.
//   2) Resize texture nhúng (4096→2048/1024/512) bằng canvas downscale.
//   3) Dedupe: đỉnh trùng (weld), material trùng, xương không dùng.
//   4) Bỏ morph target / clip hoạt ảnh KHÔNG chọn (chọn từng clip giữ lại).
//   5) Bảng trước/sau TỪNG hạng mục (tris, verts, textures, dung lượng,
//      xương giữ/bỏ, clip giữ/bỏ) + thanh tiến độ từng bước + Hủy thật.
//   6) Xuất GLB đã tối ưu + nút "Kiểm lại GLB" (nạp lại GLB vừa xuất,
//      đếm mesh/xương để đối chiếu).
// - File đã rig: CHẤP NHẬN kèm cảnh báo (không chặn). Mặc định GIỮ toàn
//   bộ xương; "Bỏ xương không dùng" là tùy chọn, chỉ bỏ xương có tổng
//   trọng số skin = 0 và remap lại skinIndex (xem remapSkinIndices).
// - Trình duyệt KHÔNG xuất FBX trực tiếp — file xuất là GLB, ghi rõ
//   trong UI (FBX là định dạng độc quyền của Autodesk, không có
//   FBXExporter trong three.js).
//
// Pure helpers ở đầu file: không import three, không chạm DOM — chạy
// được dưới Node và được test bởi test/test-fbx-optimizer.js (theo mẫu
// test/test-fbx-viewer.js). Phần trình duyệt ở cuối file chỉ chạy khi
// có `document`, nạp three.js r160 / FBXLoader / GLTFExporter bằng
// dynamic import qua importmap trong tools/fbx-optimizer.html.
import { decimate, estimateGLBSize } from './lod.js';
import { dedupePositions, reductionPercent } from './glb-optimizer-app.js';
import { formatBytes, parseFBXHeader, isFBX } from './fbx-viewer-app.js';

export { decimate, estimateGLBSize, dedupePositions, reductionPercent, formatBytes, parseFBXHeader, isFBX };

export const MAX_BYTES = 100 * 1024 * 1024; // 100 MB, theo quy ước các tool khác

// ---------- mục tiêu kích thước (optimizer tiers) ----------
// Mốc theo mẫu tiers đã có trong repo: <1MB / 700K / 500K / 300K.
// 700K tốt cho mọi model; 500K chỉ cho model nhẹ; 300K thường chỉ đạt
// best-effort (xem MEMORY: optimizer tiers 2026-11-27) — UI ghi rõ.
export const FBX_SIZE_TIERS = [
  { id: '1mb', label: '< 1 MB', bytes: 1024 * 1024 },
  { id: '700k', label: '700 KB', bytes: 700 * 1024 },
  { id: '500k', label: '500 KB', bytes: 500 * 1024 },
  { id: '300k', label: '300 KB', bytes: 300 * 1024 },
];
export const FBX_TIER_IDS = FBX_SIZE_TIERS.map((t) => t.id);
export function tierById(id) {
  return FBX_SIZE_TIERS.find((t) => t.id === id) || FBX_SIZE_TIERS[0];
}

// Gợi ý mốc: mốc lớn nhất còn NHỎ HƠN file gốc (bước giảm tiếp theo).
// File đã ≤ 300 KB thì không cần giảm nữa (alreadyMet).
export function suggestTier(fileBytes) {
  if (!Number.isFinite(fileBytes) || fileBytes <= 0) return { tier: FBX_SIZE_TIERS[0], alreadyMet: false };
  for (const tier of FBX_SIZE_TIERS) {
    if (fileBytes > tier.bytes) return { tier, alreadyMet: false };
  }
  return { tier: FBX_SIZE_TIERS[FBX_SIZE_TIERS.length - 1], alreadyMet: true };
}

// ---------- texture nhúng ----------
export const TEXTURE_MAX_OPTIONS = [
  { id: 'orig', label: 'Giữ nguyên', maxPx: 0 },
  { id: '2048', label: 'Tối đa 2048 px', maxPx: 2048 },
  { id: '1024', label: 'Tối đa 1024 px', maxPx: 1024 },
  { id: '512', label: 'Tối đa 512 px', maxPx: 512 },
];
export function textureMaxById(id) {
  return TEXTURE_MAX_OPTIONS.find((o) => o.id === id) || TEXTURE_MAX_OPTIONS[0];
}
// Kích thước sau resize (giữ tỉ lệ, không phóng to ảnh nhỏ hơn mốc).
export function downscaleDims(w, h, maxPx) {
  const W = Math.max(1, Math.floor(w) || 0), H = Math.max(1, Math.floor(h) || 0);
  if (!maxPx || maxPx <= 0 || (W <= maxPx && H <= maxPx)) return { w: W, h: H, scale: 1, needsResize: false };
  const scale = maxPx / Math.max(W, H);
  return { w: Math.max(1, Math.round(W * scale)), h: Math.max(1, Math.round(H * scale)), scale, needsResize: true };
}
// Ước tính bytes texture RGBA8 chưa nén (dùng cho bảng trước/sau).
export function estimateTextureBytes(w, h) {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 0;
  return Math.floor(w) * Math.floor(h) * 4;
}
// Ước tính bytes texture KHI XUẤT GLB (nén, không phải RGBA thô):
// - Ảnh nhúng FBX nạp qua data-URL: đo thật từ độ dài base64 (×3/4).
// - Không đo được src: fallback w*h/2 bytes (≈ JPEG ~4 bit/px) — ghi
//   rõ là ước tính, không phải số đo. Dùng cho solveKeepRatio để mốc
//   kích thước không bị phá bởi ước tính RGBA (gấp ~8 lần thực tế).
export function estimateImageBytes({ src = '', width = 0, height = 0 } = {}) {
  if (typeof src === 'string' && src.startsWith('data:')) {
    const comma = src.indexOf(',');
    const b64len = comma >= 0 ? src.length - comma - 1 : 0;
    return Math.floor(b64len * 0.75);
  }
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return Math.floor(width) * Math.floor(height) / 2;
  }
  return 0;
}

// ---------- cảnh báo file rig ----------
// Wording riêng của trang này (không phải quote site): file rig được
// CHẤP NHẬN kèm cảnh báo, không chặn (quyết định user 2026-11-29 cho
// LOD/Texture/Retopology; xem js/skinned.js). Mặc định giữ toàn bộ
// xương; chỉ khi user bật "Bỏ xương không dùng" mới bỏ xương có tổng
// trọng số = 0 — và khi đó skin/binding có thể mất nếu bỏ nhầm.
export const FBX_OPTIMIZER_RIGGED_WARNING =
  'Mô hình đã rig (skinned): FBX Optimizer chấp nhận file rig. Mặc định GIỮ toàn bộ xương và skin; nếu bật “Bỏ xương không dùng”, xương bị bỏ sẽ mất khỏi file xuất và skin/binding gắn với xương đó có thể mất — file xuất là GLB (trình duyệt không xuất FBX trực tiếp).';

// ---------- validate file ----------
export function validateFbxFile(name, size) {
  if (!name || !/\.fbx$/i.test(name)) return { ok: false, error: 'Chỉ nhận file .fbx — trang này chuyên cho FBX.' };
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: 'File rỗng hoặc không đọc được kích thước.' };
  if (size > MAX_BYTES) return { ok: false, error: `File vượt giới hạn 100 MB (${formatBytes(size)}).` };
  return { ok: true, error: null };
}

// ---------- giải tỉ lệ giữ tris từ mốc kích thước ----------
// Mô hình tuyến tính, ghi rõ trong UI là ước tính: bytes hình học ~ tỉ
// lệ với keep (tris + verts giảm theo keep), bytes texture sau resize
// đã biết trước, overhead JSON ~4 KB. keep kẹp [0.05, 1]: dưới 5% thì
// model nát — thay vì giảm tiếp, báo willMeet=false (best-effort).
export function solveKeepRatio({ estGeoBytes, estTexBytes, targetBytes }) {
  const geo = Math.max(0, estGeoBytes || 0);
  const tex = Math.max(0, estTexBytes || 0);
  const target = Math.max(0, targetBytes || 0);
  const overhead = 4096;
  if (geo <= 0) return { keep: 1, expectedBytes: tex + overhead, willMeet: tex + overhead <= target, reason: 'Không đo được bytes hình học — giữ nguyên tris.' };
  let keep = (target - tex - overhead) / geo;
  if (keep >= 1) return { keep: 1, expectedBytes: geo + tex + overhead, willMeet: geo + tex + overhead <= target, reason: 'Mốc đã đạt được mà không cần giảm tris.' };
  if (keep <= 0.05) {
    return { keep: 0.05, expectedBytes: Math.round(geo * 0.05) + tex + overhead, willMeet: false, reason: 'Kể cả giữ chỉ 5% tris vẫn vượt mốc — mốc này chỉ đạt best-effort (thử mốc cao hơn hoặc giảm texture mạnh hơn).' };
  }
  return { keep, expectedBytes: Math.round(geo * keep) + tex + overhead, willMeet: true, reason: '' };
}

// ---------- dedupe material ----------
// Hai material trùng nhau khi cùng tên + cùng màu diffuse + cùng map
// (so bằng key chuỗi, không so object). Trả danh sách giữ + map cũ→mới.
export function dedupeMaterialKeys(materials) {
  const seen = new Map(); // key -> kept index
  const kept = [];
  const remap = new Array(materials.length).fill(-1);
  let removed = 0;
  materials.forEach((m, i) => {
    const key = `${m?.name || ''}|${m?.color || ''}|${m?.map || ''}`;
    if (seen.has(key)) { remap[i] = seen.get(key); removed++; }
    else { seen.set(key, kept.length); remap[i] = kept.length; kept.push(m); }
  });
  return { kept, remap, removed };
}

// ---------- xương: đo mức dùng + remap skinIndex ----------
// skinIndexArrays: mảng các typed array skinIndex (itemSize 4) của từng
// mesh; skinWeightArrays: mảng tương ứng. Trả totalWeight từng bone +
// used (tổng trọng số > 0). Xương có tổng trọng số = 0 thì không có
// đỉnh nào thực sự chịu ảnh hưởng — bỏ được mà không cần chia lại trọng số.
export function computeBoneUsage(skinIndexArrays, skinWeightArrays, boneCount) {
  const totalWeight = new Array(Math.max(0, boneCount || 0)).fill(0);
  const used = new Array(Math.max(0, boneCount || 0)).fill(false);
  (skinIndexArrays || []).forEach((idxArr, mi) => {
    const wArr = (skinWeightArrays || [])[mi];
    if (!idxArr || !wArr) return;
    const n = Math.min(idxArr.length, wArr.length);
    for (let i = 0; i < n; i++) {
      const b = idxArr[i];
      const w = wArr[i];
      if (b >= 0 && b < totalWeight.length && Number.isFinite(w) && w > 0) {
        totalWeight[b] += w;
        used[b] = true;
      }
    }
  });
  return { totalWeight, used };
}
// Xương bỏ được = không used VÀ không phải tổ tiên của xương used
// (bỏ tổ tiên sẽ gãy chuỗi xương con). ancestorsOf: (boneIndex) => [tổ tiên].
export function findUnusedBones(boneNames, used, ancestorsOf) {
  const unused = [];
  const usedSet = new Set();
  (used || []).forEach((u, i) => { if (u) usedSet.add(i); });
  const ancestorOfUsed = new Set();
  usedSet.forEach((i) => {
    for (const a of (ancestorsOf ? ancestorsOf(i) : [])) ancestorOfUsed.add(a);
  });
  (boneNames || []).forEach((name, i) => {
    if (!used[i] && !ancestorOfUsed.has(i)) unused.push({ index: i, name: name || `(xương ${i})` });
  });
  return unused;
}
// Viết lại skinIndex theo map cũ→mới (mới = -1 nghĩa là xương đã bỏ;
// đỉnh nào trỏ tới xương đã bỏ thì giữ nguyên index nhưng trọng số của
// nó phải = 0 — hàm này chỉ remap, việc kiểm tra trọng số = 0 thuộc về
// computeBoneUsage/findUnusedBones trước khi gọi).
export function remapSkinIndices(skinIndexArray, oldToNew) {
  if (!skinIndexArray) return null;
  const Ctor = skinIndexArray.constructor;
  const out = new Ctor(skinIndexArray.length);
  for (let i = 0; i < skinIndexArray.length; i++) {
    const v = skinIndexArray[i];
    out[i] = (v >= 0 && v < oldToNew.length && oldToNew[v] >= 0) ? oldToNew[v] : v;
  }
  return out;
}

// ---------- clip hoạt ảnh: chọn giữ ----------
// keepNames = null/undefined: giữ tất cả. Ngược lại chỉ giữ clip có tên
// trong danh sách (tên trùng nhau thì giữ tất cả bản trùng tên đó).
export function selectClips(clips, keepNames) {
  const list = Array.isArray(clips) ? clips : [];
  if (keepNames === null || keepNames === undefined) return { kept: list.slice(), dropped: [] };
  const keep = new Set(keepNames);
  const kept = [], dropped = [];
  for (const c of list) (keep.has(c?.name) ? kept : dropped).push(c);
  return { kept, dropped };
}

// ---------- bảng trước/sau từng hạng mục ----------
// before/after: { tris, verts, textures, textureBytes, bytes, bones,
//   bonesKept, clips, clipsKept, materials, morphs } (số nào thiếu thì
// hàng đó ghi '—'). Trả rows [{ label, before, after, deltaPct }] —
// deltaPct = % giảm (dương = nhẹ đi), null khi không tính được.
export function buildCompareRows(before = {}, after = {}) {
  const num = (v) => (Number.isFinite(v) ? v : null);
  const row = (label, b, a, fmt) => {
    const bb = num(b), aa = num(a);
    const delta = (bb !== null && aa !== null && bb > 0) ? reductionPercent(bb, aa) : null;
    return { label, before: bb === null ? '—' : fmt(bb), after: aa === null ? '—' : fmt(aa), deltaPct: delta };
  };
  const fmtInt = (v) => Math.round(v).toLocaleString('en-US');
  return [
    row('Tam giác (tris)', before.tris, after.tris, fmtInt),
    row('Đỉnh (verts)', before.verts, after.verts, fmtInt),
    row('Texture nhúng', before.textures, after.textures, fmtInt),
    row('Bytes texture (ước tính)', before.textureBytes, after.textureBytes, formatBytes),
    row('Dung lượng file', before.bytes, after.bytes, formatBytes),
    row('Xương (giữ lại / tổng)', before.bonesKept ?? before.bones, after.bonesKept ?? after.bones, fmtInt),
    row('Clip hoạt ảnh (giữ lại / tổng)', before.clipsKept ?? before.clips, after.clipsKept ?? after.clips, fmtInt),
    row('Material (sau dedupe)', before.materials, after.materials, fmtInt),
    row('Morph target', before.morphs, after.morphs, fmtInt),
  ];
}

// ---------- tiến độ + hủy thật ----------
export const OPTIMIZE_STEPS = [
  { id: 'measure', label: 'Đo mô hình gốc', weight: 5 },
  { id: 'dedupe', label: 'Dedupe đỉnh + material trùng', weight: 15 },
  { id: 'decimate', label: 'Giảm tam giác (decimate)', weight: 45 },
  { id: 'texture', label: 'Resize texture nhúng', weight: 15 },
  { id: 'prune', label: 'Bỏ xương / morph / clip không chọn', weight: 10 },
  { id: 'export', label: 'Xuất GLB', weight: 10 },
];
export function createCancelToken() {
  const token = {
    cancelled: false,
    cancel() { token.cancelled = true; },
    throwIfCancelled() { if (token.cancelled) throw new Error('cancelled'); },
  };
  return token;
}
// % tiến độ từ bước đang chạy (0-based) + phần đã xong trong bước.
export function stepProgress(stepIndex, fracInStep = 0) {
  const total = OPTIMIZE_STEPS.reduce((s, st) => s + st.weight, 0);
  let done = 0;
  for (let i = 0; i < OPTIMIZE_STEPS.length; i++) {
    if (i < stepIndex) done += OPTIMIZE_STEPS[i].weight;
    else if (i === stepIndex) done += OPTIMIZE_STEPS[i].weight * Math.min(1, Math.max(0, fracInStep));
  }
  return Math.min(100, Math.round((done / total) * 100));
}

// ---------- browser app (dynamic three.js imports only) ----------
const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));

let THREE = null, GLTFExporter = null, Viewer = null;
let viewer = null;
let originalObj = null;
let optimizedObj = null;
let fileName = '';
let fileBytes = 0;
let beforeStats = null;
let afterStats = null;
let lastExportedBuf = null;
let lastExportedName = '';
let cancelToken = null;
let optimizing = false;
let startMs = 0;

const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap'];

function toast(msg) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 5000);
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
    'Tiếp theo: nhập một file .fbx (chỉ nhận .fbx).',
    'Tiếp theo: chọn mốc kích thước + texture, rồi bấm “Tối ưu theo mốc”.',
    'Tiếp theo: so sánh Bản gốc / Đã tối ưu, rồi xuất GLB.',
    'Xong — GLB đã tối ưu sẵn sàng để tải xuống (có thể bấm “Kiểm lại GLB”).',
  ][n] || '';
}
function setProgress(pct, label) {
  const fill = $('opt-progress-fill'), bar = $('opt-progress'), lab = $('opt-progress-label');
  if (fill) fill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  if (bar) bar.style.display = 'block';
  if (lab) {
    const elapsed = startMs ? ((Date.now() - startMs) / 1000).toFixed(1) : '0.0';
    const eta = pct > 5 ? ` · còn ~${(((Date.now() - startMs) / Math.max(1, pct)) * (100 - pct) / 1000).toFixed(0)}s` : '';
    lab.textContent = `${label} — ${Math.round(pct)}% · ${elapsed}s${eta}`;
  }
}
function hideProgress() { const bar = $('opt-progress'); if (bar) bar.style.display = 'none'; }
function setRunning(running) {
  optimizing = running;
  const opt = $('btn-optimize'), cancel = $('btn-cancel');
  if (opt) opt.disabled = running || !originalObj;
  if (cancel) cancel.style.display = running ? '' : 'none';
  if ($('btn-export')) $('btn-export').disabled = running || !optimizedObj;
}

// Thu thập số liệu từ scene THREE đã nạp (dùng chung collectFBXStats
// của fbx-viewer-app cho tris/verts/mesh/material/texture/bone/clip).
async function collectStats(root, animations) {
  const { collectFBXStats } = await import('./fbx-viewer-app.js');
  const base = collectFBXStats(root, fileBytes, animations || []);
  let morphs = 0, texPx = 0, texBytes = 0, texResized = 0;
  const textureList = []; // [{ w, h, bytes }] — để giải keep theo mốc (có tính resize)
  const seenTex = new Set();
  root.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.morphAttributes) {
      for (const arr of Object.values(o.geometry.morphAttributes)) morphs += arr.length;
    }
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      for (const slot of TEXTURE_SLOTS) {
        const tex = m[slot];
        if (!tex || typeof tex !== 'object' || seenTex.has(tex.uuid || tex)) continue;
        seenTex.add(tex.uuid || tex);
        const img = tex.image;
        if (img && Number.isFinite(img.width) && Number.isFinite(img.height) && img.width > 0) {
          texPx += img.width * img.height;
          const bytes = estimateImageBytes({ src: img.src || '', width: img.width, height: img.height });
          texBytes += bytes;
          textureList.push({ w: img.width, h: img.height, bytes });
        }
      }
    }
  });
  return { ...base, morphs, texPx, texBytes, texResized, textureList, bytes: fileBytes };
}

function renderResults() {
  const el = $('opt-results');
  if (!el || !beforeStats) return;
  const rig = beforeStats.skinnedMeshes > 0 || beforeStats.bones > 0;
  let html = '';
  if (rig) html += `<p class="warn">${FBX_OPTIMIZER_RIGGED_WARNING}</p>`;
  html += `<h3>Mô hình gốc — ${fileName}</h3>
    <p>${formatBytes(fileBytes)} · ${beforeStats.meshes} mesh · ${beforeStats.tris.toLocaleString('en-US')} tris · ${beforeStats.verts.toLocaleString('en-US')} verts · ${beforeStats.bones} xương · ${beforeStats.clips} clip · ${beforeStats.materials} material · ${beforeStats.textures} texture · ${beforeStats.morphs} morph</p>`;
  if (!afterStats) {
    html += '<p class="muted">Chưa tối ưu — chọn mốc kích thước rồi bấm “Tối ưu theo mốc”. Bảng trước/sau từng hạng mục sẽ hiện ở đây.</p>';
  } else {
    const rows = buildCompareRows(
      { tris: beforeStats.tris, verts: beforeStats.verts, textures: beforeStats.textures, textureBytes: beforeStats.texBytes, bytes: beforeStats.bytes, bones: beforeStats.bones, bonesKept: beforeStats.bones, clips: beforeStats.clips, clipsKept: beforeStats.clips, materials: beforeStats.materials, morphs: beforeStats.morphs },
      { tris: afterStats.tris, verts: afterStats.verts, textures: afterStats.textures, textureBytes: afterStats.texBytes, bytes: afterStats.bytes, bones: afterStats.bones, bonesKept: afterStats.bonesKept, clips: afterStats.clips, clipsKept: afterStats.clipsKept, materials: afterStats.materials, morphs: afterStats.morphs },
    );
    html += `<h3>Trước / Sau tối ưu (từng hạng mục)</h3>
    <table class="compare"><tr><th align="left">Hạng mục</th><th align="right">Trước</th><th align="right">Sau</th><th align="right">Giảm</th></tr>
    ${rows.map((r) => `<tr><td>${r.label}</td><td align="right">${r.before}</td><td align="right">${r.after}</td><td align="right">${r.deltaPct === null ? '—' : `−${r.deltaPct.toFixed(1)}%`}</td></tr>`).join('')}
    </table>
    <p class="muted">Dung lượng “Sau” là kích thước GLB xuất thật (đo sau khi xuất); trước khi xuất là ước tính từ tris/verts/texture. Decimate là edge-collapse gần đúng (js/lod.js, gộp cạnh ngắn nhất, không dùng quadric metric) — chi tiết mỏng có thể mềm đi; hãy so sánh Bản gốc / Đã tối ưu trong viewport trước khi xuất.</p>`;
    if (afterStats.note) html += `<p class="warn">${afterStats.note}</p>`;
    if (afterStats.verify) html += `<p><b>Kiểm lại GLB:</b> ${afterStats.verify}</p>`;
  }
  el.innerHTML = html;
}

function renderClipList(animations) {
  const box = $('clip-list');
  if (!box) return;
  const clips = animations || [];
  if (!clips.length) { box.innerHTML = '<p class="muted">File này không có clip hoạt ảnh.</p>'; return; }
  box.innerHTML = clips.map((c, i) => {
    const dur = Number.isFinite(c.duration) ? `${c.duration.toFixed(1)}s` : '—';
    return `<label><input type="checkbox" class="clip-keep" data-clip="${i}" checked> ${c.name || `(clip ${i + 1})`} · ${dur}</label><br>`;
  }).join('') + '<p class="muted">Bỏ chọn clip nào thì clip đó không xuất kèm GLB.</p>';
}

async function onImport(file) {
  if (!file) return;
  const v = validateFbxFile(file.name, file.size);
  if (!v.ok) { toast(v.error); return; }
  try {
    setStatus('Đang đọc FBX…', false);
    const buf = await file.arrayBuffer();
    const header = parseFBXHeader(new Uint8Array(buf));
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    const obj = new FBXLoader().parse(buf, '');
    originalObj = obj;
    optimizedObj = null; afterStats = null; lastExportedBuf = null;
    fileName = file.name; fileBytes = file.size;
    viewer.setObject(originalObj);
    const empty = $('empty-state'); if (empty) empty.style.display = 'none';
    beforeStats = await collectStats(originalObj, originalObj.animations || []);
    beforeStats.fbxFormat = header.format; beforeStats.fbxVersion = header.version;
    renderClipList(originalObj.animations || []);
    const sug = suggestTier(fileBytes);
    const tierInput = document.querySelector(`input[name="tier"][value="${sug.tier.id}"]`);
    if (tierInput) tierInput.checked = true;
    const rig = beforeStats.skinnedMeshes > 0 || beforeStats.bones > 0;
    const warn = $('rig-warning');
    if (warn) warn.style.display = rig ? 'block' : 'none';
    setStatus(`Đã tải: ${file.name} · FBX ${header.format} v${header.version} · ${beforeStats.tris.toLocaleString('en-US')} tris${rig ? ` · rig ${beforeStats.bones} xương` : ''}`, true);
    $('btn-optimize').disabled = false;
    $('btn-export').disabled = true;
    $('btn-verify').disabled = true;
    $('btn-opt').disabled = true;
    renderResults();
    setStep(1);
    toast(`Đã tải ${file.name} — mốc gợi ý: ${sug.tier.label}${sug.alreadyMet ? ' (file đã nhẹ hơn mốc thấp nhất)' : ''}.`);
  } catch (e) {
    console.error(e);
    setStatus('Lỗi tải file', false);
    toast('Không đọc được file FBX: ' + e.message);
  }
}

function geometryToInput(geo) {
  const posAttr = geo.attributes.position;
  if (!posAttr || posAttr.isInterleavedBufferAttribute) return null;
  const attributes = {};
  for (const [name, attr] of Object.entries(geo.attributes)) {
    if (name === 'position' || attr.isInterleavedBufferAttribute) continue;
    attributes[name] = { array: attr.array, itemSize: attr.itemSize };
  }
  return { positions: new Float32Array(posAttr.array), indices: geo.index ? new Uint32Array(geo.index.array) : null, attributes };
}
function buildGeometry(lv) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(lv.positions, 3));
  if (lv.indices.length) geo.setIndex(new THREE.BufferAttribute(lv.indices, 1));
  for (const [name, attr] of Object.entries(lv.attributes)) {
    if (name === 'skinIndex') geo.setAttribute(name, new THREE.Uint16BufferAttribute(attr.array, attr.itemSize));
    else geo.setAttribute(name, new THREE.BufferAttribute(attr.array, attr.itemSize));
  }
  return geo;
}
// Remap một attribute theo remap đỉnh của dedupePositions (old -> new).
function remapAttribute(array, itemSize, remap, newCount) {
  const out = new array.constructor(newCount * itemSize);
  for (let v = 0; v < remap.length; v++) {
    const nv = remap[v];
    if (nv < 0) continue;
    for (let k = 0; k < itemSize; k++) out[nv * itemSize + k] = array[v * itemSize + k];
  }
  return out;
}

async function onOptimize() {
  if (!originalObj || optimizing) return;
  const tier = tierById(document.querySelector('input[name="tier"]:checked')?.value || '1mb');
  const texOpt = textureMaxById($('sel-texture')?.value || 'orig');
  const pruneBones = $('chk-prune-bones')?.checked || false;
  const dropMorph = $('chk-drop-morph')?.checked || false;
  const keepClipIdx = new Set([...document.querySelectorAll('.clip-keep:checked')].map((el) => parseInt(el.dataset.clip, 10)));
  const clips = originalObj.animations || [];
  const keptClips = clips.filter((_, i) => keepClipIdx.has(i));

  cancelToken = createCancelToken();
  setRunning(true);
  startMs = Date.now();
  setStep(1);
  try {
    const { clone } = await import('three/addons/utils/SkeletonUtils.js');
    const work = clone(originalObj);
    // B1 — Đo gốc + giải keep từ mốc.
    setProgress(stepProgress(0, 0.5), 'Đo mô hình gốc');
    await tick(); cancelToken.throwIfCancelled();
    const estGeo = estimateGLBSize({ triangles: beforeStats.tris, vertices: beforeStats.verts, hasNormals: true, hasUVs: true, hasSkin: beforeStats.skinnedMeshes > 0 });
    // Texture sau resize: bytes co theo tỉ lệ diện tích (d²) — mốc chỉ
    // đạt được khi tính đúng texture sau resize, không phải texture gốc.
    let estTexAfter = beforeStats.texBytes;
    if (texOpt.maxPx > 0 && beforeStats.textureList) {
      estTexAfter = 0;
      for (const t of beforeStats.textureList) {
        const d = downscaleDims(t.w, t.h, texOpt.maxPx);
        estTexAfter += d.needsResize ? Math.round(t.bytes * (d.w * d.h) / (t.w * t.h)) : t.bytes;
      }
    }
    setProgress(stepProgress(0, 1), 'Đo mô hình gốc');
    const solved = solveKeepRatio({ estGeoBytes: estGeo, estTexBytes: estTexAfter, targetBytes: tier.bytes });

    // B2 — Dedupe đỉnh trùng + material trùng.
    setProgress(stepProgress(1, 0), 'Dedupe đỉnh + material trùng');
    let dedupedVerts = 0, dedupedMats = 0;
    const meshGeos = [];
    work.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && o.geometry) meshGeos.push(o); });
    for (let i = 0; i < meshGeos.length; i++) {
      cancelToken.throwIfCancelled();
      const o = meshGeos[i];
      const input = geometryToInput(o.geometry);
      if (!input) continue;
      const attrs = Object.entries(input.attributes).map(([name, a]) => ({ array: a.array, itemSize: a.itemSize }));
      const dd = dedupePositions(input.positions, input.indices, { attributes: attrs });
      if (dd.removedVertices > 0) {
        dedupedVerts += dd.removedVertices;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(dd.positions, 3));
        if (dd.indices.length) geo.setIndex(new THREE.BufferAttribute(dd.indices, 1));
        // Remap mọi attribute theo dd.remap (đỉnh cũ -> đỉnh mới) để
        // normal/uv/skin không lệch sau khi weld; attribute nào thiếu
        // thì bỏ (không bịa dữ liệu).
        for (const [name, attr] of Object.entries(input.attributes)) {
          if (attr.array.length < (input.positions.length / 3) * attr.itemSize) continue;
          const remapped = remapAttribute(attr.array, attr.itemSize, dd.remap, dd.vertices);
          if (name === 'skinIndex') geo.setAttribute(name, new THREE.Uint16BufferAttribute(remapped, attr.itemSize));
          else geo.setAttribute(name, new THREE.BufferAttribute(remapped, attr.itemSize));
        }
        o.geometry.dispose();
        o.geometry = geo;
      }
      setProgress(stepProgress(1, (i + 1) / Math.max(1, meshGeos.length)), 'Dedupe đỉnh + material trùng');
      await tick();
    }
    // Material trùng: gộp theo key tên+màu+map.
    const matList = [];
    work.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m && !matList.includes(m)) matList.push(m);
    });
    const matDesc = matList.map((m) => ({ name: m.name || '', color: m.color ? `#${m.color.getHexString()}` : '', map: m.map ? (m.map.uuid || '') : '' }));
    const ddMat = dedupeMaterialKeys(matDesc);
    dedupedMats = ddMat.removed;
    if (ddMat.removed > 0) {
      const keptMats = ddMat.kept.map((_, ki) => matList[ddMat.remap.indexOf(ki)]);
      work.traverse((o) => {
        if (!o.isMesh && !o.isSkinnedMesh) return;
        if (Array.isArray(o.material)) o.material = o.material.map((m) => keptMats[ddMat.remap[matList.indexOf(m)]] || m);
        else if (o.material) o.material = keptMats[ddMat.remap[matList.indexOf(o.material)]] || o.material;
      });
    }

    // B3 — Giảm tris theo keep đã giải.
    setProgress(stepProgress(2, 0), `Giảm tam giác (giữ ~${Math.round(solved.keep * 100)}%)`);
    for (let i = 0; i < meshGeos.length; i++) {
      cancelToken.throwIfCancelled();
      const o = meshGeos[i];
      if (!o.parent) continue; // đã bị bỏ ở bước trước (không có ở đây)
      const input = geometryToInput(o.geometry);
      if (!input) continue;
      const tris = Math.floor((input.indices ? input.indices.length : input.positions.length) / 3);
      const target = Math.max(4, Math.round(tris * solved.keep));
      if (target >= tris) continue;
      const d = decimate(input.positions, input.indices, target, { attributes: input.attributes });
      o.geometry.dispose();
      o.geometry = buildGeometry(d);
      setProgress(stepProgress(2, (i + 1) / Math.max(1, meshGeos.length)), `Giảm tam giác (giữ ~${Math.round(solved.keep * 100)}%)`);
      await tick();
    }

    // B4 — Resize texture nhúng.
    setProgress(stepProgress(3, 0), 'Resize texture nhúng');
    let resizedTex = 0, texBytesAfter = beforeStats.texBytes;
    if (texOpt.maxPx > 0) {
      const seen = new Set();
      const texJobs = [];
      work.traverse((o) => {
        if (!o.isMesh && !o.isSkinnedMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          for (const slot of TEXTURE_SLOTS) {
            const tex = m[slot];
            if (tex && typeof tex === 'object' && !seen.has(tex.uuid)) { seen.add(tex.uuid); texJobs.push(tex); }
          }
        }
      });
      for (let i = 0; i < texJobs.length; i++) {
        cancelToken.throwIfCancelled();
        const tex = texJobs[i];
        const img = tex.image;
        if (!img || !Number.isFinite(img.width) || img.width <= 0) continue;
        const d = downscaleDims(img.width, img.height, texOpt.maxPx);
        if (!d.needsResize) continue;
        try {
          if (img.decode) await img.decode().catch(() => {});
          const canvas = document.createElement('canvas');
          canvas.width = d.w; canvas.height = d.h;
          canvas.getContext('2d').drawImage(img, 0, 0, d.w, d.h);
          const nt = new THREE.CanvasTexture(canvas);
          nt.colorSpace = tex.colorSpace;
          nt.wrapS = tex.wrapS; nt.wrapT = tex.wrapT;
          // Thay texture trong mọi material đang dùng nó.
          work.traverse((o) => {
            if (!o.isMesh && !o.isSkinnedMesh) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              if (!m) continue;
              for (const slot of TEXTURE_SLOTS) if (m[slot] === tex) { m[slot] = nt; m.needsUpdate = true; }
            }
          });
          texBytesAfter -= estimateImageBytes({ src: img.src || '', width: img.width, height: img.height })
            - estimateImageBytes({ src: img.src || '', width: img.width, height: img.height }) * (d.w * d.h) / (img.width * img.height);
          resizedTex++;
        } catch (e) { console.warn('Resize texture thất bại, giữ nguyên:', e); }
        setProgress(stepProgress(3, (i + 1) / Math.max(1, texJobs.length)), 'Resize texture nhúng');
        await tick();
      }
    }

    // B5 — Bỏ xương không dùng / morph / clip không chọn.
    setProgress(stepProgress(4, 0), 'Bỏ xương / morph / clip không chọn');
    await tick(); cancelToken.throwIfCancelled();
    let removedBones = 0;
    if (pruneBones) {
      const skeletons = new Set();
      work.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) skeletons.add(o.skeleton); });
      for (const skel of skeletons) {
        const bones = skel.bones || [];
        const idxArrs = [], wArrs = [];
        work.traverse((o) => {
          if (o.isSkinnedMesh && o.skeleton === skel && o.geometry?.attributes?.skinIndex) {
            idxArrs.push(o.geometry.attributes.skinIndex.array);
            wArrs.push(o.geometry.attributes.skinWeight.array);
          }
        });
        const usage = computeBoneUsage(idxArrs, wArrs, bones.length);
        const ancestorsOf = (bi) => {
          const out = [];
          let p = bones[bi]?.parent;
          while (p) { const pi = bones.indexOf(p); if (pi < 0) break; out.push(pi); p = p.parent; }
          return out;
        };
        const unused = findUnusedBones(bones.map((b) => b.name), usage.used, ancestorsOf);
        if (unused.length) {
          const removeSet = new Set(unused.map((u) => u.index));
          const oldToNew = bones.map((_, i) => (removeSet.has(i) ? -1 : 0));
          let next = 0;
          for (let i = 0; i < oldToNew.length; i++) if (oldToNew[i] === 0) oldToNew[i] = next++;
          // Remap skinIndex trên mọi mesh dùng skeleton này.
          work.traverse((o) => {
            if (o.isSkinnedMesh && o.skeleton === skel && o.geometry?.attributes?.skinIndex) {
              const attr = o.geometry.attributes.skinIndex;
              o.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(remapSkinIndices(attr.array, oldToNew), 4));
            }
          });
          // Bỏ bone khỏi skeleton + khỏi scene graph.
          const keptBones = bones.filter((_, i) => !removeSet.has(i));
          skel.bones = keptBones;
          skel.boneInverses = (skel.boneInverses || []).filter((_, i) => !removeSet.has(i));
          for (const u of unused) { const b = bones[u.index]; if (b?.parent) b.parent.remove(b); }
          removedBones += unused.length;
        }
      }
    }
    let droppedMorphs = 0;
    work.traverse((o) => {
      if ((!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
      if (dropMorph && o.geometry.morphAttributes) {
        for (const arr of Object.values(o.geometry.morphAttributes)) droppedMorphs += arr.length;
        o.geometry.morphAttributes = {};
        if (o.morphTargetInfluences) o.morphTargetInfluences = [];
      }
    });
    work.animations = keptClips;
    setProgress(stepProgress(4, 1), 'Bỏ xương / morph / clip không chọn');

    // B6 — Đo sau (chưa xuất: dung lượng sau = ước tính, cập nhật lại
    // sau khi xuất thật).
    setProgress(stepProgress(5, 0.5), 'Đo kết quả');
    await tick(); cancelToken.throwIfCancelled();
    optimizedObj = work;
    const after = await collectStats(work, keptClips);
    after.bonesKept = after.bones;
    after.clipsKept = keptClips.length;
    after.bytes = Math.round(estGeo * solved.keep + texBytesAfter + 4096);
    after.texBytes = Math.max(0, Math.round(texBytesAfter));
    after.texResized = resizedTex;
    after.note = [
      solved.willMeet ? '' : `Mốc ${tier.label}: ${solved.reason}`,
      dedupedVerts ? `Dedupe: bỏ ${dedupedVerts.toLocaleString('en-US')} đỉnh trùng.` : '',
      dedupedMats ? `Dedupe: gộp ${dedupedMats} material trùng.` : '',
      removedBones ? `Đã bỏ ${removedBones} xương không dùng (tổng trọng số skin = 0).` : 'Giữ toàn bộ xương.',
      droppedMorphs ? `Đã bỏ ${droppedMorphs} morph target.` : '',
      keptClips.length < clips.length ? `Giữ ${keptClips.length}/${clips.length} clip.` : '',
    ].filter(Boolean).join(' ');
    afterStats = after;
    setProgress(100, 'Xong');
    renderResults();
    $('btn-opt').disabled = false;
    $('btn-export').disabled = false;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    viewer.setObject(optimizedObj);
    setStep(2);
    toast(`Đã tối ưu: ${beforeStats.tris.toLocaleString('en-US')} → ${after.tris.toLocaleString('en-US')} tris, ước tính ${formatBytes(after.bytes)} (mốc ${tier.label}${solved.willMeet ? '' : ' — best-effort'}).`);
  } catch (e) {
    if (e && e.message === 'cancelled') {
      toast('Đã hủy tối ưu — giữ nguyên bản gốc.');
      viewer.setObject(originalObj);
    } else {
      console.error(e);
      toast('Tối ưu thất bại: ' + (e?.message || e));
    }
  } finally {
    setRunning(false);
    hideProgress();
  }
}

async function onExport() {
  if (!optimizedObj) return;
  try {
    $('btn-export').disabled = true;
    toast('Đang xuất GLB… (trình duyệt không xuất FBX trực tiếp)');
    const exporter = new GLTFExporter();
    const keptClips = optimizedObj.animations || [];
    const result = await exporter.parseAsync(optimizedObj, { binary: true, animations: keptClips });
    const buf = result instanceof ArrayBuffer ? result : result;
    lastExportedBuf = buf;
    const blob = new Blob([buf], { type: 'model/gltf-binary' });
    lastExportedName = fileName.replace(/\.fbx$/i, '') + '-fbx-optimized.glb';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = lastExportedName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    // Cập nhật dung lượng "Sau" bằng kích thước GLB thật.
    if (afterStats) { afterStats.bytes = blob.size; renderResults(); }
    $('btn-verify').disabled = false;
    setStep(3);
    toast(`Đã xuất ${lastExportedName} (${formatBytes(blob.size)}). Bấm “Kiểm lại GLB” để nạp lại và đối chiếu mesh/xương.`);
  } catch (e) {
    console.error(e);
    toast('Xuất GLB thất bại: ' + e.message);
  } finally {
    $('btn-export').disabled = false;
  }
}

async function onVerify() {
  if (!lastExportedBuf) return;
  try {
    $('btn-verify').disabled = true;
    toast('Đang nạp lại GLB vừa xuất để kiểm…');
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const res = await new GLTFLoader().parseAsync(lastExportedBuf.slice(0), '');
    let meshes = 0, bones = 0, tris = 0, clips = (res.animations || []).length;
    res.scene.traverse((o) => {
      if (o.isBone) bones++;
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        const g = o.geometry;
        if (g?.attributes?.position) tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
      }
    });
    if (afterStats) {
      afterStats.verify = `GLB xuất lại đọc được: ${meshes} mesh · ${tris.toLocaleString('en-US')} tris · ${bones} xương · ${clips} clip (so với sau tối ưu: ${afterStats.tris.toLocaleString('en-US')} tris · ${afterStats.bonesKept} xương · ${afterStats.clipsKept} clip).`;
      renderResults();
    }
    toast(`Kiểm lại GLB OK: ${meshes} mesh, ${tris.toLocaleString('en-US')} tris, ${bones} xương, ${clips} clip.`);
  } catch (e) {
    console.error(e);
    toast('Kiểm lại GLB thất bại: ' + e.message);
  } finally {
    $('btn-verify').disabled = false;
  }
}

async function init() {
  THREE = await import('three');
  ({ GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'));
  ({ Viewer } = await import('./viewer.js'));
  viewer = new Viewer($('viewport'));
  $('btn-what').onclick = () => $('what-box').classList.toggle('open');
  $('btn-flow').onclick = () => { const d = $('flow-dialog'); if (d) d.showModal(); };
  const closeFlow = $('btn-close-flow'); if (closeFlow) closeFlow.onclick = () => $('flow-dialog').close();
  $('btn-import').onclick = () => $('file-input').click();
  $('btn-import2').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => { onImport(e.target.files[0]); e.target.value = ''; });
  // Drag-drop file .fbx vào viewport.
  const vp = $('viewport');
  if (vp) {
    vp.addEventListener('dragover', (e) => { e.preventDefault(); });
    vp.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) onImport(f); });
  }
  $('btn-optimize').onclick = onOptimize;
  $('btn-cancel').onclick = () => { if (cancelToken) cancelToken.cancel(); };
  $('btn-export').onclick = onExport;
  $('btn-verify').onclick = onVerify;
  $('btn-orig').onclick = () => {
    if (!originalObj) return;
    $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on');
    viewer.setObject(originalObj);
  };
  $('btn-opt').onclick = () => {
    if (!optimizedObj) return;
    $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
    viewer.setObject(optimizedObj);
  };
  $('opt-wire').addEventListener('change', (e) => viewer.setDisplayMode(e.target.checked ? 'wireframe' : 'material'));
  $('btn-reset-view').onclick = () => viewer.resetCamera();
  setStep(0);
}

if (typeof document !== 'undefined') {
  init().catch((e) => { console.error(e); const t = $('toast'); if (t) { t.textContent = 'Không tải được three.js (cần mạng để lấy CDN).'; t.classList.add('show'); } });
}
