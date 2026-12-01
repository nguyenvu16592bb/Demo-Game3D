// pipeline-core.js — pure pipeline logic for Asset Pipeline.
// No DOM / THREE / Node APIs: runs under plain Node AND in the browser.
// The pipeline carries ONE imported GLB through 6 steps in-page:
//   1 Phân tích → 2 Làm sạch → 3 Retopology → 4 LOD → 5 Texture → 6 Xuất.
// The file bytes / current scene live in the app + IndexedDB (see
// pipeline-app.js); this module only holds step definitions, ordering
// rules, pure geometry cleaning and number formatting.
//
// Honest limits (also stated in the UI):
// - "Retopology" here is the repo's edge-collapse decimation (js/lod.js),
//   NOT QuadriFlow/OpenVDB — those cannot run in a browser.
// - The full standalone tools (Analyzer, LOD, Texture...) do NOT read the
//   pipeline's IndexedDB handoff: opening one of them needs a re-import.
//   Inside THIS page the file is carried from step to step with no re-import.
// - After step 2/3 the exported GLB is static: skin/binding is not kept
//   (geometry-only processing, same rule as the LOD/Texture tools).
export const PIPELINE_STEPS = [
  { id: 'analyze', n: 1, title: 'Phân tích', tool: 'tools/analyzer.html',
    desc: 'Đọc GLB: số mesh, tam giác, đỉnh, vật liệu, texture, animation, có rig hay không.' },
  { id: 'clean', n: 2, title: 'Làm sạch', tool: 'tools/mesh-cleaner.html',
    desc: 'Xóa mặt suy biến, đỉnh trùng / đỉnh cô lập. Chạy thật trên hình học đã nhập.' },
  { id: 'retopo', n: 3, title: 'Retopology', tool: 'tools/retopology.html',
    desc: 'Giảm tam giác bằng edge-collapse (không phải QuadriFlow — xem giới hạn).' },
  { id: 'lod', n: 4, title: 'LOD', tool: 'tools/lod.html',
    desc: 'Tạo LOD1 50% / LOD2 25% / LOD3 10% từ lưới gốc, xem trước từng mức.' },
  { id: 'texture', n: 5, title: 'Texture', tool: 'tools/texture.html',
    desc: 'Liệt kê texture thật, thu nhỏ về kích thước chọn, báo trước/sau từng ảnh.' },
  { id: 'export', n: 6, title: 'Xuất', tool: 'tools/glb-optimizer.html',
    desc: 'Xuất GLB cuối cùng + bảng trước/sau (tam giác, đỉnh, dung lượng).' },
];
export const STEP_IDS = PIPELINE_STEPS.map((s) => s.id);

export const RETOPO_TARGETS = [
  { id: 'keep70', label: 'Giữ 70%', keep: 0.7 },
  { id: 'keep50', label: 'Giữ 50%', keep: 0.5 },
  { id: 'keep30', label: 'Giữ 30%', keep: 0.3 },
];
export const LOD_LEVELS = [
  { name: 'LOD1', keep: 0.5 }, { name: 'LOD2', keep: 0.25 }, { name: 'LOD3', keep: 0.1 },
];
export const TEXTURE_SIZES = [256, 512, 1024];

// A step may run only when every earlier step is done (or skipped by the
// user with an explicit note — the app records that, never silently).
export function stepUnlocked(stepId, doneIds) {
  const idx = STEP_IDS.indexOf(stepId);
  if (idx < 0) return false;
  if (idx === 0) return true;
  return STEP_IDS.slice(0, idx).every((id) => doneIds.includes(id));
}
export function nextStep(doneIds) {
  return STEP_IDS.find((id) => !doneIds.includes(id)) || null;
}

// Pure degenerate-triangle + unused-vertex cleaning on plain arrays.
// positions: Float32Array(3N), indices: Uint32Array(3T) or null (sequential).
// Returns { positions, indices, triangles, vertices, removedTris, removedVerts }.
export function cleanGeometry(positions, indices) {
  const pos = positions;
  const vertCount = Math.floor(pos.length / 3);
  const idx = indices ? indices : new Uint32Array(vertCount).map((_, i) => i);
  const triCount = Math.floor(idx.length / 3);
  const kept = [];
  const used = new Uint8Array(vertCount);
  let removedTris = 0;
  for (let t = 0; t < triCount; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (a === b || b === c || c === a || a >= vertCount || b >= vertCount || c >= vertCount) { removedTris++; continue; }
    // Zero-area (collinear / duplicate points) check.
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
    if (crx * crx + cry * cry + crz * crz < 1e-18) { removedTris++; continue; }
    kept.push(a, b, c);
    used[a] = 1; used[b] = 1; used[c] = 1;
  }
  const remap = new Int32Array(vertCount).fill(-1);
  let newVerts = 0;
  for (let v = 0; v < vertCount; v++) if (used[v]) remap[v] = newVerts++;
  const newPos = new Float32Array(newVerts * 3);
  for (let v = 0; v < vertCount; v++) {
    const nv = remap[v];
    if (nv < 0) continue;
    newPos[nv * 3] = pos[v * 3]; newPos[nv * 3 + 1] = pos[v * 3 + 1]; newPos[nv * 3 + 2] = pos[v * 3 + 2];
  }
  const newIdx = new Uint32Array(kept.length);
  for (let i = 0; i < kept.length; i++) newIdx[i] = remap[kept[i]];
  return {
    positions: newPos, indices: newIdx,
    triangles: kept.length / 3, vertices: newVerts,
    removedTris, removedVerts: vertCount - newVerts,
    originalTriangles: triCount, originalVertices: vertCount,
  };
}

// Summarise a parsed scene's stats object into one comparable row.
export function summarizeStats(s) {
  return {
    meshes: s.meshes || 0, triangles: s.triangles || 0, vertices: s.vertices || 0,
    materials: s.materials || 0, textures: s.textures || 0, animations: s.animations || 0,
    skinned: !!s.skinned, sizeBytes: s.sizeBytes || 0,
  };
}
export function diffStats(before, after) {
  const d = (a, b) => (a ? 100 * (b - a) / a : 0);
  return {
    triDelta: (after.triangles || 0) - (before.triangles || 0),
    triPct: d(before.triangles, after.triangles),
    vertDelta: (after.vertices || 0) - (before.vertices || 0),
    sizeDelta: (after.sizeBytes || 0) - (before.sizeBytes || 0),
  };
}
export function formatBytes(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
export function formatInt(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
