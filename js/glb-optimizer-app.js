// glb-optimizer-app.js — GLB Optimizer (vòng 5A, phase 5A).
// Pure logic ở đầu file (không import three) nên chạy được dưới Node
// để test — harness test/test-round5a.js import trực tiếp file này.
// Phần chạy trình duyệt ở cuối file, chỉ chạy khi có `document`, và
// nạp three.js / Viewer / loader bằng dynamic import qua importmap.
//
// Tool gốc trên 3DLabTools ghi "Sắp ra mắt" nên không có giao diện thật
// để đối chiếu — đây là thiết kế bản gốc theo quy ước site: xử lý local
// trong trình duyệt, khung tool chung, flow Import → Tối ưu → Xuất file.
//
// Các bước tối ưu (thật, đo được):
//  1. Dedupe đỉnh trùng (weld theo vị trí + normal + uv — KHÔNG gộp
//     đỉnh trùng vị trí nhưng khác uv/normal, vì đó là seam hợp lệ).
//  2. Quantize vị trí (số bit chọn được; 0 = không quantize).
//  3. Bỏ thuộc tính thừa (COLOR_0, TEXCOORD_1 trở đi, tangent).
//  4. Prune node rỗng / material / texture không dùng (đếm thật từ
//     GLB JSON; GLTFExporter vốn chỉ xuất phần còn dùng).
// File rigged được CHẤP NHẬN như file tĩnh (quyết định user 2026-11-29
// cho LOD/Texture): xử lý hình học, file xuất là GLB tĩnh — skin và
// liên kết bộ xương KHÔNG được giữ lại, ghi rõ trong UI.
import { formatBytes } from './lod.js';
import { detectSkinnedGLTF, isSkinnedStats } from './skinned.js';
import { listTexturesFromGLTF, summarizeTextures } from './texture-ops.js';

export const OPTIMIZER_LIMITS = {
  maxFileBytes: 100 * 1024 * 1024, // 100 MB, theo quy ước các tool khác
  maxTriangles: 500000,
};

export const OPTIMIZER_RIGGED_WARNING =
  'Mô hình đã rig (skinned): GLB Optimizer chỉ xử lý hình học. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.';

// ---------- pure helpers ----------
export function clampNumber(v, min, max) {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

// % giảm dung lượng: before -> after. null khi before không hợp lệ.
// Làm tròn 1 chữ số thập phân; âm nghĩa là file lớn lên.
export function reductionPercent(before, after) {
  if (!before || before <= 0 || after === null || after === undefined || after < 0) return null;
  return Math.round((1 - after / before) * 1000) / 10;
}

// Snap một giá trị về lưới quantize `bits` bit trong [min, max].
// bits <= 0: giữ nguyên. min === max: trả min (trục suy biến).
export function quantizeValue(v, bits, min, max) {
  if (!bits || bits <= 0) return v;
  if (!(max > min)) return min;
  const steps = (1 << bits) - 1;
  const q = Math.round(((v - min) / (max - min)) * steps) / steps;
  return min + q * (max - min);
}

// Quantize toàn bộ mảng vị trí [x,y,z,...] theo bbox từng trục.
// Trả { positions, bits, min: [x,y,z], max: [x,y,z] }.
export function quantizePositions(positions, bits) {
  const pos = positions instanceof Float32Array ? positions : Float32Array.from(positions);
  const n = Math.floor(pos.length / 3);
  if (!bits || bits <= 0 || n === 0) {
    return { positions: pos.slice(), bits: 0, min: [0, 0, 0], max: [0, 0, 0] };
  }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      const v = pos[i * 3 + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  const out = new Float32Array(pos.length);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) out[i * 3 + k] = quantizeValue(pos[i * 3 + k], bits, min[k], max[k]);
  }
  return { positions: out, bits, min, max };
}

// Weld đỉnh trùng: hai đỉnh chỉ gộp khi vị trí (làm tròn theo tolerance)
// VÀ mọi attribute kèm theo (normal, uv, ...) đều bằng nhau — seam
// (cùng vị trí, khác uv/normal) không bao giờ bị gộp.
// positions: Float32Array [x,y,z,...]; indices: Uint32Array hoặc null
// (non-indexed: tam giác tuần tự). attributes: [{ array, itemSize }]
// (tên không quan trọng, chỉ dùng giá trị). Trả { positions, indices,
// remap (old -> new, -1 = không dùng), vertices, originalVertices,
// removedVertices, triangles, originalTriangles }.
// Tam giác suy biến sau khi gộp (2 đỉnh trùng) bị loại.
export function dedupePositions(positions, indices = null, options = {}) {
  const tolerance = options.tolerance || 1e-6;
  const attrs = options.attributes || [];
  const pos = positions instanceof Float32Array ? positions : Float32Array.from(positions);
  const n = Math.floor(pos.length / 3);
  const idx = indices
    ? (indices instanceof Uint32Array ? indices : Uint32Array.from(indices))
    : null;
  const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(n / 3);
  const inv = 1 / tolerance;
  const q = (v) => Math.round(v * inv);
  // Attribute kèm theo làm tròn 1e-6 để so sánh ổn định.
  const qa = (v) => Math.round(v * 1e6);
  const map = new Map();
  const remap = new Int32Array(n).fill(-1);
  const newPos = [];
  let nv = 0;
  for (let v = 0; v < n; v++) {
    let key = `${q(pos[v * 3])},${q(pos[v * 3 + 1])},${q(pos[v * 3 + 2])}`;
    for (const a of attrs) {
      const arr = a.array, s = a.itemSize || 1;
      for (let k = 0; k < s; k++) key += `|${qa(arr[v * s + k])}`;
    }
    let m = map.get(key);
    if (m === undefined) {
      m = nv++;
      map.set(key, m);
      newPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
    }
    remap[v] = m;
  }
  const outIdx = new Uint32Array(triCount * 3);
  let outTris = 0;
  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx[t * 3] : t * 3;
    const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
    const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
    const ra = remap[a], rb = remap[b], rc = remap[c];
    if (ra < 0 || rb < 0 || rc < 0 || ra === rb || rb === rc || rc === ra) continue;
    outIdx[outTris * 3] = ra; outIdx[outTris * 3 + 1] = rb; outIdx[outTris * 3 + 2] = rc;
    outTris++;
  }
  return {
    positions: new Float32Array(newPos),
    indices: outIdx.slice(0, outTris * 3),
    remap, vertices: nv, originalVertices: n, removedVertices: n - nv,
    triangles: outTris, originalTriangles: triCount,
  };
}

// Lọc danh sách tên attribute theo lựa chọn bỏ thuộc tính thừa.
// names: ['position','normal','uv','uv1','color','tangent', ...]
export function filterAttributes(names, { dropColor = false, dropExtraUV = false, dropTangents = false } = {}) {
  return names.filter((name) => {
    if (dropColor && (name === 'color' || name === 'COLOR_0')) return false;
    if (dropTangents && name === 'tangent') return false;
    if (dropExtraUV && /^uv[1-9]\d*$/.test(name)) return false;
    return true;
  });
}

// Đếm phần tử không dùng: total - used.size (used là Set các index đã dùng).
export function countUnused(total, usedIndices) {
  const used = new Set(usedIndices || []);
  return { total, used: used.size, unused: Math.max(0, total - used.size) };
}

export function validateOptimizerInput({ fileBytes, triangles } = {}) {
  const problems = [];
  if (fileBytes !== undefined && fileBytes > OPTIMIZER_LIMITS.maxFileBytes) {
    problems.push(`File ${formatBytes(fileBytes)} vượt giới hạn 100 MB.`);
  }
  if (triangles !== undefined && triangles > OPTIMIZER_LIMITS.maxTriangles) {
    problems.push(`${triangles.toLocaleString()} tam giác vượt giới hạn 500.000 tam giác.`);
  }
  return { ok: problems.length === 0, problems };
}

// Kế hoạch tối ưu hiển thị trong UI (mỗi bước ghi rõ có áp dụng không).
export function buildOptimizerPlan({ dedupe = true, quantizeBits = 0, dropColor = false, dropExtraUV = false, dropTangents = false, pruneUnused = true } = {}) {
  const steps = [
    { id: 'dedupe', label: 'Gộp đỉnh trùng (weld theo vị trí + normal + uv, giữ seam)', applies: dedupe },
    { id: 'quantize', label: quantizeBits > 0 ? `Quantize vị trí ${quantizeBits} bit` : 'Quantize vị trí (tắt — giữ nguyên độ chính xác)', applies: quantizeBits > 0 },
    { id: 'drop-attrs', label: `Bỏ thuộc tính thừa${dropColor ? ' (COLOR_0)' : ''}${dropExtraUV ? ' (TEXCOORD_1+)' : ''}${dropTangents ? ' (tangent)' : ''}`, applies: dropColor || dropExtraUV || dropTangents },
    { id: 'prune', label: 'Prune node rỗng / material / texture không dùng', applies: pruneUnused },
  ];
  return { steps, quantizeBits };
}

// ---------- browser app (chỉ chạy khi có document) ----------
// CHỈ chạy trên trang GLB Optimizer (#opt-dedupe chỉ có ở
// tools/glb-optimizer.html). File này được import bởi
// glb-compressor-app.js (chỉ để dùng quantizePositions) — không có guard,
// app optimizer sẽ khởi động CẢ trên trang Compressor và chiếm cùng các id
// DOM (btn-orig / btn-apply / btn-export / file-input / toast / viewport)
// gây: PAGEERROR `onclick` null lúc tải, onImport `classList` null +
// toast "Không đọc được GLB" giả, crash nút btn-orig, nút btn-apply chết
// lặng (đo thật bằng trình duyệt 2026-11-30). Guard này sửa tất cả các
// lỗi đó mà không đổi hành vi trên trang Optimizer.
// LƯU Ý 2026-12-01 (builder2 retest): guard cũ chỉ kiểm #opt-results,
// nhưng id đó CŨNG có ở tools/fbx-optimizer.html (và model-optimizer /
// export-optimizer) nên app GLB Optimizer vẫn boot trên trang FBX Optimizer:
// crash PAGEERROR `$('btn-upload').onclick` null (trang FBX không có nút
// này) + chiếm #viewport/#file-input/btn-export của trang FBX. Thêm điều
// kiện #opt-dedupe (chỉ có ở trang GLB Optimizer) để phân biệt.
if (typeof document !== 'undefined' && document.getElementById('opt-results') && document.getElementById('opt-dedupe')) {
  startOptimizerApp();
}

async function startOptimizerApp() {
  const $ = (id) => document.getElementById(id);
  // Gắn listener nhập file NGAY, trước khi nạp three.js: dynamic import
  // mất nhiều giây trên máy chậm (đo thật bằng trình duyệt trên trang
  // Compressor: listener chỉ gắn sau ~12 s từ lúc mở trang) — file chọn
  // trước lúc đó mất im lặng vì sự kiện change không fire lại, trang
  // trông như từ chối file. File chọn sớm được xếp hàng + báo
  // "Đang nhập…" ngay, xử lý khi app sẵn sàng.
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
  let original = null, optimized = null, showingOptimized = false;
  let fileBuf = null, fileName = '', fileBytes = 0;
  let beforeStats = null, afterStats = null, baselineExportBytes = null, optimizedExportBytes = null;
  let isSkinnedFile = false, applied = false;

  function setStep(n) {
    document.querySelectorAll('#steps .step').forEach((el, i) => {
      el.classList.toggle('done', i < n);
      el.classList.toggle('active', i === n);
    });
    $('next-label').textContent = [
      'Tiếp theo: nhập một GLB.',
      'Tiếp theo: chọn các bước tối ưu, rồi bấm “Áp dụng tối ưu”.',
      'Tiếp theo: xem bảng trước/sau, rồi xuất GLB đã tối ưu.',
      'Xong — GLB đã tối ưu sẵn sàng để tải xuống.',
    ][n] || '';
  }

  function parseGLBJson(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Không phải file GLB.');
    const length = dv.getUint32(8, true);
    let off = 12, json = null;
    while (off < length) {
      const chunkLen = dv.getUint32(off, true);
      const chunkType = dv.getUint32(off + 4, true);
      if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off + 8, chunkLen)));
      off += 8 + chunkLen;
    }
    return json;
  }

  function measureStats(obj, json) {
    let tris = 0, verts = 0, meshes = 0;
    const materials = new Set();
    obj.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry;
      if (g?.attributes?.position) {
        verts += g.attributes.position.count;
        tris += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
      }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m) materials.add(m.uuid);
    });
    const texList = json ? listTexturesFromGLTF(json) : [];
    const texSummary = summarizeTextures(texList);
    // Material/texture không dùng: đếm từ GLB JSON (primitive nào dùng material nào).
    const usedMatIdx = new Set();
    for (const mesh of json?.meshes || []) {
      for (const prim of mesh.primitives || []) {
        if (prim.material !== undefined) usedMatIdx.add(prim.material);
      }
    }
    const matCount = countUnused((json?.materials || []).length, usedMatIdx);
    return { tris, verts, meshes, materials: materials.size, materialsTotal: (json?.materials || []).length, materialsUnused: matCount.unused,
      textures: texSummary.count, textureBytes: texSummary.totalBytes, texturesEmbedded: texSummary.embedded };
  }

  function renderResults() {
    const el = $('opt-results');
    if (!beforeStats) { el.innerHTML = '<p class="muted">Thống kê trước/sau và % giảm dung lượng sẽ xuất hiện ở đây khi mô hình được tải.</p>'; return; }
    const b = beforeStats, a = afterStats;
    const row = (label, bv, av) => `<tr><td>${label}</td><td>${bv}</td><td>${av === null || av === undefined ? '—' : av}</td></tr>`;
    const pct = (baselineExportBytes !== null && optimizedExportBytes !== null)
      ? reductionPercent(baselineExportBytes, optimizedExportBytes) : null;
    el.innerHTML = `
      ${isSkinnedFile ? `<p class="warn"><b>${OPTIMIZER_RIGGED_WARNING}</b></p>` : ''}
      <h3>Thống kê trước / sau</h3>
      <table style="width:100%;font-size:13px;border-collapse:collapse">
        <tr><th align="left">Hạng mục</th><th align="left">Trước</th><th align="left">Sau</th></tr>
        ${row('Tam giác', b.tris.toLocaleString(), a ? a.tris.toLocaleString() : null)}
        ${row('Đỉnh', b.verts.toLocaleString(), a ? a.verts.toLocaleString() : null)}
        ${row('Mesh', b.meshes, a ? a.meshes : null)}
        ${row('Material (đang dùng)', b.materials, a ? a.materials : null)}
        ${row('Texture nhúng', b.textures, a ? a.textures : null)}
        ${row('Dung lượng file gốc', fmtBytes(fileBytes), null)}
        ${row('Dung lượng GLB xuất *', baselineExportBytes !== null ? fmtBytes(baselineExportBytes) : '—', optimizedExportBytes !== null ? fmtBytes(optimizedExportBytes) : null)}
      </table>
      ${pct !== null ? `<p><b>Giảm ${pct}%</b> dung lượng GLB xuất (${fmtBytes(baselineExportBytes)} → ${fmtBytes(optimizedExportBytes)}).</p>` : '<p class="muted">% giảm dung lượng đo sau khi bấm “Áp dụng tối ưu” (so GLB xuất trước/sau, cùng một GLTFExporter).</p>'}
      <p class="muted">* GLB xuất được tạo lại bằng GLTFExporter nên dung lượng có thể khác file gốc — % giảm so sánh hai lần xuất cùng một exporter, không so với file gốc.</p>
      ${b.materialsUnused ? `<p class="muted">${b.materialsUnused} / ${b.materialsTotal} material trong file gốc không được mesh nào dùng — GLTFExporter tự loại khi xuất.</p>` : ''}
      <div id="verify-box"></div>`;
  }

  function exportGLB(obj) {
    return new Promise((resolve, reject) => {
      new GLTFExporter().parse(obj, (result) => {
        resolve(result instanceof ArrayBuffer ? result : new TextEncoder().encode(JSON.stringify(result)).buffer);
      }, (e) => reject(e), { binary: true });
    });
  }

  function pruneEmptyNodes(root) {
    let removed = 0, changed = true;
    while (changed) {
      changed = false;
      root.traverse((o) => {
        if (!o.parent || o === root) return;
        const keep = o.isMesh || o.isSkinnedMesh || o.isBone || o.isCamera || o.isLight || o.children.length > 0;
        if (!keep) { o.parent.remove(o); removed++; changed = true; }
      });
    }
    return removed;
  }

  async function onImport(file) {
    if (!file) return;
    if (!/\.glb$/i.test(file.name)) { toast('GLB Optimizer chỉ nhận file .glb.'); return; }
    if (file.size > OPTIMIZER_LIMITS.maxFileBytes) { toast(`File vượt giới hạn 100 MB (${fmtBytes(file.size)}).`); return; }
    // Phản hồi NGAY trước khi parse: loadCharacterFile chặn main thread
    // nhiều giây với file lớn (đo thật: GLB rigged ~13 s, FBX rigged ~7 s
    // trên VM kiểm) — không có dòng này trang trông như từ chối im lặng.
    $('char-status').textContent = `Đang nhập ${file.name}…`;
    $('char-status').className = 'status';
    toast(`Đang nhập ${file.name}…`);
    await new Promise((r) => setTimeout(r, 30)); // cho trình duyệt vẽ trạng thái rồi mới parse
    try {
      fileBuf = await file.arrayBuffer();
      fileName = file.name; fileBytes = file.size;
      const { object, stats } = await loadCharacterFile(file);
      original = object;
      optimized = null; applied = false; showingOptimized = false;
      afterStats = null; baselineExportBytes = null; optimizedExportBytes = null;
      $('btn-orig').classList.add('on'); $('btn-opt').classList.remove('on'); $('btn-opt').disabled = true;
      $('btn-export').disabled = true; $('btn-apply').disabled = false;
      const json = parseGLBJson(fileBuf);
      isSkinnedFile = isSkinnedStats(stats) || detectSkinnedGLTF(json).isSkinned;
      $('btn-export').textContent = isSkinnedFile ? 'Xuất GLB tĩnh đã tối ưu' : 'Xuất GLB đã tối ưu';
      beforeStats = measureStats(original, json);
      viewer.setObject(original);
      viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
      $('char-status').textContent = `${file.name} · ${stats.tris.toLocaleString()} tris`;
      $('char-status').className = 'status ok';
      $('empty-state').style.display = 'none';
      renderResults();
      setStep(1);
      toast('Đã tải GLB — chọn các bước tối ưu rồi bấm “Áp dụng tối ưu”.');
    } catch (e) {
      console.error(e);
      $('char-status').textContent = 'Không đọc được GLB: ' + e.message;
      $('char-status').className = 'status bad';
      toast('Không đọc được GLB: ' + e.message);
    }
  }

  async function onApply() {
    if (!original || !beforeStats) return;
    const bits = parseInt($('sel-bits').value, 10);
    const opts = {
      dedupe: $('opt-dedupe').checked,
      quantizeBits: bits,
      dropColor: $('opt-drop-color').checked,
      dropExtraUV: $('opt-drop-uv').checked,
      dropTangents: $('opt-drop-tangent').checked,
      pruneUnused: $('opt-prune').checked,
    };
    const plan = buildOptimizerPlan(opts);
    $('btn-apply').disabled = true;
    toast('Đang tối ưu trong trình duyệt…');
    try {
      // Baseline thật: xuất lại scene gốc bằng cùng exporter để so sánh công bằng.
      baselineExportBytes = (await exportGLB(isSkinnedFile ? stripSkinToStatic(original) : original)).byteLength;
      optimized = original.clone(true);
      optimized.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry = o.geometry.clone();
        o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
      });
      let dedupedVerts = 0, droppedAttrs = 0, prunedNodes = 0;
      optimized.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry;
        // 1) Dedupe (weld) — key gồm position + normal + uv để giữ seam.
        if (opts.dedupe && g.attributes.position) {
          const attrs = [];
          if (g.attributes.normal) attrs.push({ array: g.attributes.normal.array, itemSize: 3 });
          if (g.attributes.uv) attrs.push({ array: g.attributes.uv.array, itemSize: 2 });
          const d = dedupePositions(g.attributes.position.array, g.index ? g.index.array : null, { attributes: attrs });
          if (d.removedVertices > 0) {
            dedupedVerts += d.removedVertices;
            const newAttrs = {};
            for (const name of Object.keys(g.attributes)) {
              if (name === 'position') continue;
              const src = g.attributes[name];
              const out = new src.array.constructor(d.vertices * src.itemSize);
              for (let v = 0; v < src.count; v++) {
                const nv = d.remap[v];
                if (nv < 0) continue;
                for (let k = 0; k < src.itemSize; k++) out[nv * src.itemSize + k] = src.array[v * src.itemSize + k];
              }
              newAttrs[name] = new THREE.BufferAttribute(out, src.itemSize);
            }
            g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
            g.setIndex(new THREE.BufferAttribute(d.indices, 1));
            for (const [name, attr] of Object.entries(newAttrs)) g.setAttribute(name, attr);
          }
        }
        // 2) Quantize vị trí.
        if (opts.quantizeBits > 0 && g.attributes.position) {
          const q = quantizePositions(g.attributes.position.array, opts.quantizeBits);
          g.setAttribute('position', new THREE.BufferAttribute(q.positions, 3));
        }
        // 3) Bỏ thuộc tính thừa.
        const kept = filterAttributes(Object.keys(g.attributes), opts);
        for (const name of Object.keys(g.attributes)) {
          if (!kept.includes(name)) { g.deleteAttribute(name); droppedAttrs++; }
        }
      });
      // 4) Prune node rỗng.
      if (opts.pruneUnused) prunedNodes = pruneEmptyNodes(optimized);
      const toExport = isSkinnedFile ? stripSkinToStatic(optimized) : optimized;
      optimizedExportBytes = (await exportGLB(toExport)).byteLength;
      afterStats = measureStats(optimized, parseGLBJson(fileBuf));
      applied = true; showingOptimized = true;
      $('btn-opt').disabled = false;
      $('btn-opt').classList.add('on'); $('btn-orig').classList.remove('on');
      $('btn-export').disabled = false;
      viewer.setObject(optimized);
      viewer.setDisplayMode($('opt-wire').checked ? 'wireframe' : 'material');
      setStep(2);
      renderResults();
      const vbox = $('verify-box');
      if (vbox) {
        const pct = reductionPercent(baselineExportBytes, optimizedExportBytes);
        vbox.innerHTML = `<h3>Kết quả kiểm chứng (sau tối ưu)</h3>
          <ul>
            <li>Đã gộp ${dedupedVerts.toLocaleString()} đỉnh trùng.</li>
            <li>Đã bỏ ${droppedAttrs} thuộc tính thừa.</li>
            <li>Đã prune ${prunedNodes} node rỗng.</li>
            <li>Các bước: ${plan.steps.filter((s) => s.applies).map((s) => s.label).join(' · ') || 'không có bước nào được bật'}.</li>
            <li>Dung lượng GLB xuất: ${fmtBytes(baselineExportBytes)} → ${fmtBytes(optimizedExportBytes)} (${pct}% ).</li>
          </ul>
          <p class="muted">Quantize làm tròn vị trí về lưới ${bits}-bit — sai số tối đa bằng một nửa bước lưới trên mỗi trục; xem trước trong viewport trước khi xuất.</p>`;
      }
      toast(`Đã tối ưu: GLB xuất ${fmtBytes(baselineExportBytes)} → ${fmtBytes(optimizedExportBytes)}.`);
    } catch (e) {
      console.error(e);
      $('btn-apply').disabled = false;
      toast('Tối ưu thất bại: ' + e.message);
    }
  }

  function onExport() {
    if (!optimized || !applied) return;
    const toExport = isSkinnedFile ? stripSkinToStatic(optimized) : optimized;
    new GLTFExporter().parse(toExport, (result) => {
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
  $('btn-reset-view').onclick = () => { viewer.resetCamera(); };
  setStep(0);
  // App đã sẵn sàng: xử lý file đã xếp hàng lúc chờ nạp three.js (nếu có).
  appReady = true;
  if (queuedFile) { const f = queuedFile; queuedFile = null; onImport(f); }
}
