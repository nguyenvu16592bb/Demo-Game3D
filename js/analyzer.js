// analyzer.js — 3D Model Analyzer core. Pure ES module: NO 'three' import,
// no DOM, no FileReader — runs under plain Node AND in the browser.
// Input is plain data (counts, bbox, texture list, sampled positions), so
// Node can test it without three.js. The browser app (analyzer-app.js)
// builds that input from import.js stats + the loaded THREE object.
//
// Observed live on the real 3DLabTools Analyzer (2026-11-29 06:37-06:39,
// VI pages, no login, no real upload — empty state + "What does this tool
// do" dialog only): 3 columns (TÓM TẮT PHÂN TÍCH + HỒ SƠ MỨC SẴN SÀNG /
// viewport / CHẨN ĐOÁN), readiness profile combobox default "Web Ready"
// (Web Ready / Game Ready / DCC Ready), footer "GLB · FBX · Được phân tích
// trong trình duyệt của bạn" + "Mô hình gốc · Số liệu tính cả các bản sao
// lưới · Kích thước theo đơn vị mô hình", dialog flow 1. Import GLB/FBX ·
// 2. Check your metrics · 3. See readiness + issues. NO Export/Download
// button on the empty state — export is not part of this tool's observed UI.
// Post-import numbers are NOT invented here: every metric below is computed
// from the imported file at runtime (marked "measured-after-import").

import { checkNeckHeadGeometry } from './rig.js';

// Budgets per readiness profile. Web = tightest (browser delivery);
// Game = draw-call / tri budgets for a realtime game character;
// DCC = loose on size/tris, strict on rig + topology + skin quality.
export const PROFILES = {
  web: {
    id: 'web', label: 'Web Ready',
    tris: 100000, verts: 150000, meshes: 20, materials: 8,
    fileBytes: 10 * 1024 * 1024, texMaxDim: 2048, texTotalBytes: 8 * 1024 * 1024,
    needsRig: false, strictTopology: false,
    note: 'Ngân sách cho web: tris / kích thước texture / dung lượng file.',
  },
  game: {
    id: 'game', label: 'Game Ready',
    tris: 200000, verts: 300000, meshes: 50, materials: 16,
    fileBytes: 50 * 1024 * 1024, texMaxDim: 4096, texTotalBytes: 32 * 1024 * 1024,
    needsRig: true, strictTopology: false,
    note: 'Ngân sách cho game: tris / draw call (mesh) / rig dùng được.',
  },
  dcc: {
    id: 'dcc', label: 'DCC Ready',
    tris: 500000, verts: 800000, meshes: 100, materials: 32,
    fileBytes: 200 * 1024 * 1024, texMaxDim: 8192, texTotalBytes: 128 * 1024 * 1024,
    needsRig: true, strictTopology: true,
    note: 'Chuẩn DCC: rig + skin + hình học cổ/đầu phải sạch, topology nghiêm ngặt.',
  },
};

export const SEVERITY_ORDER = ['Critical', 'High', 'Medium', 'Low'];

// ---- topology diagnostics (measured from the mesh, never hardcoded) ----
// Calibrated against the real 3DLabTools Analyzer measurement on
// nhanvat2_Rigged.glb (2026-11-29): components 1,249 (recommended 0–200),
// collapsed UV faces 13 (recommended 0), open edges 23,072, tiny faces 552,
// non-manifold 0. The real tool does not publish its exact thresholds or
// scoring formula, so the definitions below are the CLONE'S OWN:
//   - components: union-find over triangles sharing a VERTEX (raw indices,
//     no welding — seam duplicates stay separate, as in js/mesh-geometry.js
//     analyzeGeometry; shared-edge counting would give exactly 1,249,
//     shared-vertex gives 1,231, both within ±5% of the real 1,249).
//   - collapsed UV: UV triangle with |cross| <= 1e-8 (2x UV area). On nv2
//     the 13 collapsed faces are exactly 0 and the next smallest is 6e-8,
//     so any epsilon in (0, 6e-8) gives the same count.
//   - tiny faces: 3D area < 7% of the MEAN face area (relative, so it
//     works at any model scale). The 7% fraction is the clone's own
//     calibration: it reproduces the real tool's 552 exactly on nv2
//     (area < 10% of the median would give 627, +13.6%). The real tool
//     does not publish its tiny-face threshold, so this is an
//     approximation, stated as such — not the official definition.
//   - open edges: an (undirected) edge used by exactly 1 triangle, counted
//     on RAW indices — duplicated seam vertices inflate this (the Mesh
//     Cleaner welds 23,072 -> 0), so it is DISPLAYED, not scored.
//   - non-manifold edges: an edge used by > 2 triangles.
//   - UV overflow (H4, vòng 4): a vertex whose u or v lies outside [0,1]
//     (finite UVs only). On all 3 nv2 files the count is 0 — the overflow
//     term exists so a model that DOES tile outside [0,1] loses UV points
//     instead of silently scoring 100.
export const TOPOLOGY = {
  componentsRecommendedMax: 200,
  componentsWarnMax: 2000,
  collapsedUvWarnMax: 50,
  collapsedUvEps: 1e-8,
  tinyFaceMeanFrac: 0.07,
  zeroAreaEps: 1e-12, // |cross| below this => zero-area face (same as mesh-geometry.js)
};

// Measure topology from flat positions + triangle indices + optional UVs.
// positions: flat [x,y,z,...] (world or local — counts are transform-invariant
// for rigid transforms); indices: flat triangle indices into positions, or
// null (then null is returned: without an index buffer the faces are unknown
// and must NOT be guessed from sequential vertices); uvs: flat [u,v,...] with
// NaN where a vertex has no UV (faces touching a NaN UV are skipped for the
// collapsed-UV count). Returns null when indices are missing.
export function measureTopology(positions, indices, uvs = null) {
  if (!indices || !indices.length || !positions || positions.length < 9) return null;
  const n = Math.floor(positions.length / 3);
  const tris = Math.floor(indices.length / 3);
  if (tris <= 0) return null;
  const parent = new Int32Array(tris);
  for (let i = 0; i < tris; i++) parent[i] = i;
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) { const t = parent[x]; parent[x] = r; x = t; }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const edgeKey = (a, b) => {
    const lo = a < b ? a : b, hi = a < b ? b : a;
    return lo * 4294967296 + hi;
  };
  const edgeCount = new Map();
  const vertToFace = new Map();
  const areas = [];
  let degenerateFaces = 0, zeroAreaFaces = 0;
  let collapsedUvFaces = 0, uvFaces = 0, uvVerts = 0, uvOverflowVerts = 0;
  if (uvs) {
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(uvs[i * 2]) && Number.isFinite(uvs[i * 2 + 1])) {
        uvVerts++;
        if (uvs[i * 2] < 0 || uvs[i * 2] > 1 || uvs[i * 2 + 1] < 0 || uvs[i * 2 + 1] > 1) uvOverflowVerts++;
      }
    }
  }
  for (let t = 0; t < tris; t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
    if (a === b || b === c || a === c || a >= n || b >= n || c >= n || a < 0 || b < 0 || c < 0) {
      degenerateFaces++;
      continue;
    }
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];
    const crx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const cry = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const crz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const cl = Math.hypot(crx, cry, crz);
    if (cl < TOPOLOGY.zeroAreaEps) { zeroAreaFaces++; continue; }
    areas.push(0.5 * cl);
    for (const v of [a, b, c]) {
      const prev = vertToFace.get(v);
      if (prev === undefined) vertToFace.set(v, t);
      else union(t, prev);
    }
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = edgeKey(x, y);
      edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
    }
    if (uvs) {
      const u0 = uvs[a * 2], v0 = uvs[a * 2 + 1];
      const u1 = uvs[b * 2], v1 = uvs[b * 2 + 1];
      const u2 = uvs[c * 2], v2 = uvs[c * 2 + 1];
      if (Number.isFinite(u0) && Number.isFinite(v0) && Number.isFinite(u1) && Number.isFinite(v1) && Number.isFinite(u2) && Number.isFinite(v2)) {
        uvFaces++;
        if (Math.abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) <= TOPOLOGY.collapsedUvEps) collapsedUvFaces++;
      }
    }
  }
  // Components = distinct union-find roots among non-degenerate faces
  // (a face enters vertToFace only if it survived the checks above).
  const seenRoots = new Set();
  for (const f of vertToFace.values()) seenRoots.add(find(f));
  let openEdges = 0, nonManifoldEdges = 0;
  for (const v of edgeCount.values()) {
    if (v === 1) openEdges++;
    else if (v > 2) nonManifoldEdges++;
  }
  let medianFaceArea = null, meanFaceArea = null, tinyFaces = 0;
  if (areas.length) {
    const sorted = [...areas].sort((x, y) => x - y);
    medianFaceArea = sorted[Math.floor(sorted.length / 2)];
    meanFaceArea = areas.reduce((s, v) => s + v, 0) / areas.length;
    const tinyThreshold = TOPOLOGY.tinyFaceMeanFrac * meanFaceArea;
    for (const a of areas) if (a < tinyThreshold) tinyFaces++;
  }
  return {
    trisMeasured: tris,
    components: seenRoots.size,
    collapsedUvFaces, uvFaces,
    uvCoverage: n ? uvVerts / n : 0,
    uvOverflowVerts, uvVertsChecked: uvVerts,
    uvOverflowFrac: uvVerts ? uvOverflowVerts / uvVerts : 0,
    tinyFaces, medianFaceArea, meanFaceArea,
    openEdges, nonManifoldEdges,
    degenerateFaces, zeroAreaFaces,
  };
}

export function formatBytes(n) {
  if (!isFinite(n) || n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatInt(n) {
  if (n == null || !isFinite(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

// ---- input normalisation ----
// Accepts: positions as [[x,y,z],...] or flat [x,y,z,x,y,z,...];
// bbox as {min:[x,y,z],max:[x,y,z]} or {minX,minY,minZ,maxX,maxY,maxZ};
// textures as [{name,width,height,bytes}] or a plain count (number);
// materials as a count or an array; bones as a count or an array of names.
function toTriples(positions) {
  if (!positions || !positions.length) return [];
  if (Array.isArray(positions[0])) return positions.map((p) => [+p[0], +p[1], +p[2]]);
  const out = [];
  for (let i = 0; i + 2 < positions.length; i += 3) out.push([+positions[i], +positions[i + 1], +positions[i + 2]]);
  return out;
}

function normalizeBBox(input, triples) {
  const b = input.bbox;
  if (b && Array.isArray(b.min) && Array.isArray(b.max)) {
    return { min: [...b.min], max: [...b.max] };
  }
  if (b && isFinite(b.minX)) {
    return { min: [b.minX, b.minY, b.minZ], max: [b.maxX, b.maxY, b.maxZ] };
  }
  if (triples.length) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const p of triples) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
    return { min, max };
  }
  return null;
}

export function normalizeMetrics(input = {}) {
  const triples = toTriples(input.positions);
  const bboxRaw = normalizeBBox(input, triples);
  const bbox = bboxRaw ? {
    min: bboxRaw.min, max: bboxRaw.max,
    size: [bboxRaw.max[0] - bboxRaw.min[0], bboxRaw.max[1] - bboxRaw.min[1], bboxRaw.max[2] - bboxRaw.min[2]],
    center: [(bboxRaw.min[0] + bboxRaw.max[0]) / 2, (bboxRaw.min[1] + bboxRaw.max[1]) / 2, (bboxRaw.min[2] + bboxRaw.max[2]) / 2],
  } : null;
  const textures = Array.isArray(input.textures)
    ? input.textures.map((t) => ({
      name: t.name || '(unnamed)',
      width: t.width ?? null, height: t.height ?? null,
      bytes: t.bytes ?? null,
    }))
    : (typeof input.textures === 'number' ? Array.from({ length: input.textures }, () => ({ name: '(unnamed)', width: null, height: null, bytes: null })) : []);
  const texBytes = textures.reduce((a, t) => a + (t.bytes || 0), 0);
  const texDims = textures.filter((t) => t.width && t.height);
  const bones = Array.isArray(input.bones) ? input.bones : [];
  const boneCount = Array.isArray(input.bones) ? input.bones.length : (input.bones ?? input.jointCount ?? 0);
  const height = input.height ?? (bbox ? bbox.size[1] : 0);
  // Topology diagnostics need the real index buffer + UVs. They are optional:
  // callers that only pass counts/positions (e.g. test-round2.js) get
  // topology: null and the old score behaviour — nothing is guessed from
  // sequential vertices, because that would invent faces for indexed files.
  const indices = (input.indices && input.indices.length)
    ? Array.from(input.indices, (v) => Math.round(v)) : null;
  const uvs = (input.uvs && input.uvs.length) ? Array.from(input.uvs, (v) => +v) : null;
  const flatPositions = [];
  for (const p of triples) flatPositions.push(p[0], p[1], p[2]);
  const topology = measureTopology(flatPositions, indices, uvs);
  // Normals stats (H4): the caller counts them from the real normal
  // attribute — missing = vertices in meshes with NO normal attribute,
  // invalid = NaN or ~zero-length normal, checked = vertices WITH a normal
  // attribute. Absent input means "not measured", NOT "all good".
  const normalsIn = input.normals || {};
  const normals = {
    missing: Math.round(normalsIn.missing ?? 0),
    invalid: Math.round(normalsIn.invalid ?? 0),
    checked: Math.round(normalsIn.checked ?? 0),
  };
  return {
    name: input.name || '(unnamed)',
    sizeBytes: input.sizeBytes ?? input.size ?? 0,
    tris: Math.round(input.tris ?? 0),
    verts: Math.round(input.verts ?? input.vertices ?? 0),
    meshes: input.meshes ?? 0,
    skinnedMeshes: input.skinnedMeshes ?? 0,
    materials: Array.isArray(input.materials) ? input.materials.length : (input.materials ?? 0),
    textures, textureCount: textures.length, textureBytes: texBytes,
    textureMaxDim: texDims.length ? Math.max(...texDims.map((t) => Math.max(t.width, t.height))) : null,
    textureTotalPx: texDims.reduce((a, t) => a + t.width * t.height, 0),
    bbox, height, feetMinY: input.feetMinY ?? (bbox ? bbox.min[1] : null),
    bones: boneCount, boneNames: bones,
    jointCount: boneCount,
    animations: Array.isArray(input.animations) ? input.animations.length : (input.animations ?? 0),
    positions: triples, positionsCount: triples.length,
    indices, uvs, topology, normals,
    skin: input.skin ? {
      verts: input.skin.verts ?? 0,
      unweighted: input.skin.unweighted ?? 0,
      maxDev: input.skin.maxDev ?? 0,
      checked: input.skin.checked ?? (input.skin.verts ?? 0),
    } : null,
  };
}

// ---- profile-independent issues (measured from the file) ----
export function collectIssues(m) {
  const issues = [];
  const push = (severity, code, text) => issues.push({ severity, code, text });
  if (!m.meshes || m.tris <= 0) {
    push('Critical', 'NO_MESH', 'Không có mesh / không có tam giác — file rỗng hoặc không đọc được hình học.');
    return issues; // nothing else is measurable
  }
  if (m.skinnedMeshes === 0 && m.bones === 0) {
    push('High', 'NO_RIG', 'Không có skinned mesh và không có xương — nhân vật chưa rig, cần tạo skeleton trước (xem Animation Tool → Tạo bộ xương & Skin).');
  } else if (m.bones > 0 && m.bones < 15) {
    push('Medium', 'FEW_BONES', `Chỉ có ${m.bones} xương — rig có thể thiếu tay/chân (chuẩn tối thiểu ~15 xương).`);
  }
  if (m.skin && m.skin.checked > 0) {
    if (m.skin.unweighted > 0) push('High', 'SKIN_UNWEIGHTED', `${formatInt(m.skin.unweighted)}/${formatInt(m.skin.verts)} đỉnh chưa có trọng số skin (trọng số lớn nhất = 0).`);
    if (m.skin.maxDev > 0.001) push('High', 'SKIN_DEV', `Skin weights lệch khỏi tổng 1.0 tối đa ${m.skin.maxDev.toFixed(4)}.`);
  }
  // Topology diagnostics — measured from the mesh (only when the caller
  // passed an index buffer; see normalizeMetrics). Open edges and tiny
  // faces are DISPLAYED as measured numbers (summary), not warnings:
  // the raw open-edge count is inflated by duplicated seam vertices
  // (Mesh Cleaner welds 23,072 -> 0 on nv2), so warning on it would
  // punish every multi-part character the real tool still scores 90+.
  if (m.topology) {
    const t = m.topology;
    if (t.components > TOPOLOGY.componentsRecommendedMax) {
      push('Medium', 'MANY_COMPONENTS', `${formatInt(t.components)} connected components — khuyến nghị 0–200. File có nhiều mảnh rời (quần áo / phụ kiện tách riêng); hợp nhất các mesh sẽ giảm số này.`);
    }
    if (t.collapsedUvFaces > 0) {
      push('Medium', 'COLLAPSED_UV', `${formatInt(t.collapsedUvFaces)} collapsed UV faces (diện tích UV ≈ 0, khuyến nghị 0) — các mặt này gộp về cùng 1 điểm UV nên texture tại đó bị kéo/vỡ.`);
    }
    if (t.nonManifoldEdges > 0) {
      push('Medium', 'NON_MANIFOLD', `${formatInt(t.nonManifoldEdges)} cạnh non-manifold (1 cạnh thuộc > 2 tam giác) — topology cần sửa tay trong DCC.`);
    }
  }
  if (m.feetMinY != null) {
    if (m.feetMinY > 0.01) push('Medium', 'FEET_FLOATING', `Chân không chạm đất (min Y = ${m.feetMinY.toFixed(3)} m, cao hơn mặt đất ${(m.feetMinY * 100).toFixed(1)} cm).`);
    else if (m.feetMinY < -0.01) push('Medium', 'FEET_BELOW', `Chân chìm dưới mặt đất (min Y = ${m.feetMinY.toFixed(3)} m).`);
  }
  // Neck/Head surrounding geometry — reuses js/rig.js (pure, Node-importable).
  // Real 3DLabTools error on mesh-only nv2: "Skeleton not usable: Neck has
  // no surrounding geometry". Only relevant while no rig exists yet: it
  // answers "can a skeleton be generated from this mesh?" — a model that
  // already has a rig does not need skeleton generation.
  if (m.positionsCount > 0 && m.height > 0 && m.bones === 0 && m.skinnedMeshes === 0) {
    const neck = checkNeckHeadGeometry(m.positions, m.height);
    if (!neck.neck.ok) push('Critical', 'NECK_NO_GEOMETRY', `Neck has no surrounding geometry (${neck.neck.max} verts trong 0.05 m tại điểm cổ) — skeleton không dùng được.`);
    if (!neck.head.ok) push('Critical', 'HEAD_NO_GEOMETRY', `Head has no surrounding geometry (${neck.head.max} verts trong 0.05 m tại điểm đầu) — skeleton không dùng được.`);
  }
  if (m.textureCount === 0) push('Low', 'NO_TEXTURE', 'Không có texture — mô hình hiển thị màu trơn / trắng.');
  if (m.materials === 0) push('Low', 'NO_MATERIAL', 'Không có material nào được khai báo.');
  return issues;
}

// ---- per-profile readiness ----
// CÔNG THỨC ĐIỂM (tự định nghĩa của bản clone — KHÔNG phải công thức chính
// thức của 3DLabTools; site không công bố công thức). Xuất phát 100 điểm,
// mỗi check fail trừ toàn bộ weight, warn trừ một nửa (làm tròn):
//   Triangles 25 · Vertices 10 · Meshes 10 · Materials 5 · File size 10
//   Texture size 10 (0 nếu không có texture) · Rig 20 nếu profile cần rig
//   (Web: 5, warn nếu chưa rig) · Feet 5
//   DCC Topology 10 (warn "không kiểm chứng được" nếu thiếu index buffer;
//   đo thật được khi có index buffer: pass nếu 0 open + 0 non-manifold,
//   warn nếu còn open edges, fail nếu skin lỗi hoặc có non-manifold)
//   + MỚI (chỉ khi có index buffer; xem measureTopology):
//   Connected components — Web/Game weight 6, DCC weight 2:
//     pass <= 200, warn 201–2000, fail > 2000 (khuyến nghị 0–200)
//   Collapsed UV faces — Web/Game weight 4, DCC weight 2 (chỉ khi có UV):
//     pass = 0, warn 1–50, fail > 50 (khuyến nghị 0)
//   Open edges / tiny faces KHÔNG trừ điểm — chỉ hiển thị số đo.
// Hiệu chuẩn 2026-11-29 trên nhanvat2_Rigged.glb (thật: Web 95 / Game 94 /
// DCC 96): clone ra Web 95 / Game 95 / DCC 93 — trong band mục tiêu
// (Web 90–97, Game 90–96, DCC 93–98). Verdict (H1, vòng 3 — khớp quan sát
// thật ngày 2026-11-29: nhanvat2_Rigged.glb thật Web 95 / Game 94 / DCC 96
// đều "Needs Review" vì có 2 cảnh báo): 0 check warn/fail → "Sẵn sàng";
// có bất kỳ check warn/fail nào (dù Medium) → "Cần xem lại". Điểm vẫn
// tính như cũ (fail trừ đủ weight, warn trừ một nửa); ngưỡng điểm >= 85 /
// >= 60 không còn quyết định verdict nữa, tier "Chưa sẵn sàng" bỏ.
// Each check: {label, status: 'pass'|'warn'|'fail', detail, weight}.
// fail deducts full weight, warn deducts half (rounded). Score clamped 0-100.
export function scoreReadiness(m, profileId = 'web') {
  const p = PROFILES[profileId] || PROFILES.web;
  // No geometry at all: nothing passes — score 0 regardless of budgets
  // (0 tris would otherwise "pass" every budget check).
  if (!m.meshes || m.tris <= 0) {
    return { profile: p.id, label: p.label, score: 0, verdict: 'Cần xem lại',
      checks: [{ label: 'Hình học', status: 'fail', detail: 'Không có mesh / không có tam giác — file rỗng hoặc không đọc được hình học.', weight: 100 }],
      note: p.note };
  }
  const checks = [];
  const add = (label, status, detail, weight) => checks.push({ label, status, detail, weight });
  const over = (v, budget) => (v > budget ? v / budget : 0);

  add('Triangles', m.tris <= p.tris ? 'pass' : (over(m.tris, p.tris) < 1.5 ? 'warn' : 'fail'),
    `${formatInt(m.tris)} / ngân sách ${formatInt(p.tris)}`, 25);
  add('Vertices', m.verts <= p.verts ? 'pass' : (over(m.verts, p.verts) < 1.5 ? 'warn' : 'fail'),
    `${formatInt(m.verts)} / ngân sách ${formatInt(p.verts)}`, 10);
  add('Meshes (draw calls)', m.meshes <= p.meshes ? 'pass' : (over(m.meshes, p.meshes) < 2 ? 'warn' : 'fail'),
    `${m.meshes} mesh / ngân sách ${p.meshes}`, 10);
  add('Materials', m.materials <= p.materials ? 'pass' : 'warn',
    `${m.materials} material / ngân sách ${p.materials}`, 5);
  add('Kích thước file', m.sizeBytes <= p.fileBytes ? 'pass' : (over(m.sizeBytes, p.fileBytes) < 2 ? 'warn' : 'fail'),
    `${formatBytes(m.sizeBytes)} / ngân sách ${formatBytes(p.fileBytes)}`, 10);
  if (m.textureMaxDim != null) {
    add('Kích thước texture', m.textureMaxDim <= p.texMaxDim ? 'pass' : 'warn',
      `lớn nhất ${m.textureMaxDim}px / ngân sách ${p.texMaxDim}px (${m.textureCount} texture${m.textureBytes ? ', ' + formatBytes(m.textureBytes) : ''})`, 10);
  } else if (m.textureCount > 0) {
    add('Kích thước texture', 'warn', `${m.textureCount} texture — chưa đọc được kích thước ảnh (chỉ có dung lượng ${formatBytes(m.textureBytes)})`, 5);
  } else {
    add('Kích thước texture', 'pass', 'Không có texture', 0);
  }
  if (p.needsRig) {
    add('Rig dùng được', (m.skinnedMeshes > 0 && m.bones >= 15) ? 'pass' : 'fail',
      m.bones > 0 ? `${m.bones} xương, ${m.skinnedMeshes} skinned mesh` : 'chưa rig (0 xương, 0 skinned mesh)', 20);
  } else {
    add('Rig dùng được', (m.bones === 0) ? 'warn' : 'pass',
      m.bones > 0 ? `${m.bones} xương, ${m.skinnedMeshes} skinned mesh` : 'chưa rig — chấp nhận được cho Web Ready (xem tĩnh)', 5);
  }
  if (m.feetMinY != null) {
    add('Chân chạm đất', Math.abs(m.feetMinY) <= 0.01 ? 'pass' : 'warn',
      `min Y = ${m.feetMinY.toFixed(3)} m`, 5);
  }
  // Topology checks — only when the caller passed an index buffer (+ UVs).
  // Weights differ per profile on purpose: Web/Game penalise fragmentation
  // and broken UVs (realtime delivery), DCC tolerates multi-part models
  // (the real tool scored DCC Geometry 100 on this same file) so its
  // topology weights are smaller. Open edges / tiny faces are NOT scored
  // (see collectIssues): the raw open-edge count is inflated by duplicated
  // seam vertices and the real tool still scored this file 90+.
  if (m.topology) {
    const t = m.topology;
    const compW = profileId === 'dcc' ? 2 : 6;
    const uvW = profileId === 'dcc' ? 2 : 4;
    add('Connected components',
      t.components <= TOPOLOGY.componentsRecommendedMax ? 'pass'
        : t.components <= TOPOLOGY.componentsWarnMax ? 'warn' : 'fail',
      `${formatInt(t.components)} mảnh (khuyến nghị 0–200)`, compW);
    if (t.uvFaces > 0) {
      add('Collapsed UV faces',
        t.collapsedUvFaces === 0 ? 'pass'
          : t.collapsedUvFaces <= TOPOLOGY.collapsedUvWarnMax ? 'warn' : 'fail',
        `${formatInt(t.collapsedUvFaces)} mặt UV suy biến / ${formatInt(t.uvFaces)} mặt có UV (khuyến nghị 0)`, uvW);
    }
  }
  if (p.strictTopology) {
    // With a measured topology the manifold question IS answerable; without
    // an index buffer it is not, and the old honest "cannot verify" stands.
    const skinOk = !m.skin || (m.skin.unweighted === 0 && m.skin.maxDev <= 0.001);
    if (m.topology) {
      const t = m.topology;
      if (!skinOk || t.nonManifoldEdges > 0) {
        add('Topology (DCC)', 'fail',
          `Skin ${skinOk ? 'sạch' : 'có lỗi'}; ${formatInt(t.nonManifoldEdges)} cạnh non-manifold, ${formatInt(t.openEdges)} cạnh hở (đo trên chỉ số thô).`, 10);
      } else if (t.openEdges > 0) {
        add('Topology (DCC)', 'warn',
          `Không có cạnh non-manifold, skin sạch — nhưng còn ${formatInt(t.openEdges)} cạnh hở đo trên chỉ số thô (phần lớn là đỉnh trùng ở đường nối; xem Mesh Cleaner).`, 10);
      } else {
        add('Topology (DCC)', 'pass',
          `Topology đo được sạch: 0 cạnh hở, 0 cạnh non-manifold, skin sạch.`, 10);
      }
    } else {
      add('Topology (DCC)', skinOk && m.bones >= 15 ? 'warn' : 'fail',
        'Không kiểm chứng được manifold từ số liệu đếm — cần kiểm tra topology trong DCC (Blender). Skin ' + (skinOk ? 'sạch' : 'có lỗi') + '.', 10);
    }
  }

  let score = 100;
  for (const c of checks) {
    if (c.status === 'fail') score -= c.weight;
    else if (c.status === 'warn') score -= Math.round(c.weight / 2);
  }
  score = Math.max(0, Math.min(100, score));
  // H1 (vòng 3): verdict theo issue, không theo điểm — có bất kỳ check
  // warn/fail nào (dù Medium) → "Cần xem lại"; chỉ "Sẵn sàng" khi mọi
  // check đều pass. Điểm (score) vẫn tính như cũ.
  const verdict = checks.some((c) => c.status !== 'pass') ? 'Cần xem lại' : 'Sẵn sàng';
  return { profile: p.id, label: p.label, score, verdict, checks, note: p.note };
}

// ---- per-category scores (H4, vòng 4) ----
// CÔNG THỨC HẠNG MỤC (tự định nghĩa của bản clone — KHÔNG phải công thức
// chính thức của 3DLabTools; site không công bố công thức, chỉ công bố ĐIỂM
// theo hạng mục). Mỗi hạng mục 0–100, đo được từ file; `measuredFrom` ghi
// rõ từng điểm số lấy từ đâu. scoreCategories(m, profileId): m là metrics
// đã normalize (từ normalizeMetrics); profile chỉ ảnh hưởng các hạng mục
// dùng ngân sách (Materials / Textures / Performance), các hạng mục còn lại
// không phụ thuộc profile.
//   Geometry — từ topology đo thật (measureTopology):
//     xuất phát 100, trừ: components ≤200: 0 · 201–2000: 6 · >2000: 15;
//     tiny faces: min(6, round(tinyFrac × 100 × 1.5)) với tinyFrac =
//     tinyFaces/tris; open edges: min(4, round(openRatio × 10)) với
//     openRatio = openEdges/(3×tris) — tỉ lệ cạnh hở, KHÔNG trừ theo số thô
//     (23.072 cạnh hở đo trên chỉ số thô phần lớn là đỉnh trùng ở đường nối,
//     trừ nặng sẽ phạt oan mọi nhân vật nhiều mảnh); non-manifold: 0 → 0,
//     1–100 → 10, >100 → 20; degenerate + zero-area: min(10, round(n × 0.5)).
//     Không có index buffer: điểm từ số đếm (tris/verts so ngân sách
//     profile) + ghi rõ "chưa đo topology" — điểm thô, không giả vờ đo thật.
//   Materials — số material so ngân sách profile: ≤ ngân sách → 100;
//     vượt → round(100 × ngân sách / số material); 0 material → 0.
//   Textures — min(dimScore, bytesScore, countScore): dimScore từ maxDim so
//     ngân sách texMaxDim (không đọc được kích thước → 50); bytesScore từ
//     tổng bytes so ngân sách texTotalBytes (không biết bytes → 100, không
//     phạt cái chưa đo); countScore: ≤8 texture → 100, vượt →
//     round(100 × 8 / số texture). 0 texture → 0.
//   Performance — min(drawScore, memScore): drawScore từ meshes (≈ draw
//     call, 1 mesh = 1 draw call) so ngân sách meshes; memScore từ bộ nhớ
//     giải mã ƯỚC TÍNH (xem estimateDecodedBytes) so ngân sách fileBytes.
//   Normals — badFrac = (missing + invalid) / (checked + missing); điểm =
//     100 − min(100, round(badFrac × 200)). Không có dữ liệu normal nào
//     được truyền vào → 50 trung tính + ghi rõ "chưa đo", KHÔNG mặc định 100.
//   UV — xuất phát 100, trừ: collapsed UV faces > 0 →
//     min(70, round(18 + 0.6 × collapsedUvFaces)); coverage:
//     round((1 − uvCoverage) × 30); overflow: min(20, round(overflowFrac
//     × 200)). Không có topology/UV → 50 trung tính + ghi rõ "chưa đo".
//   Transforms — bbox không hợp lệ → 0; |feetMinY| ≤ 0.01 m → 0;
//     0.01–0.1 m → −25; > 0.1 m → −50.
//   Hierarchy — 40 điểm có ≥1 mesh + 30 điểm có ≥1 xương + 30 điểm có
//     ≥15 xương (rig đầy đủ). Mesh-only → 40, rig đầy đủ → 100.
//   Animation — có ≥1 clip → 100; không clip nhưng rig đầy đủ (≥15 xương +
//     skinned mesh) → 100 (rig sẵn sàng nhận clip — khớp thật: file rigged
//     0 clip vẫn Animation 100); 1–14 xương → 50; không rig, không clip → 0.
// HIỆU CHUẨN 2026-11-29 trên nhanvat2_Rigged.glb (thật, Web):
//   Geometry 90 / Materials 100 / Textures 100 / Performance 100 /
//   Normals 100 / UV 75 / Transforms 100 / Hierarchy 100 / Animation 100.
//   Clone (Web): Geometry 90 ✓ khớp · UV 74 (band mục tiêu 70–80, lệch −1
//   so với thật) · 7 hạng mục còn lại 100 ✓ khớp. Quá trình hiệu chuẩn:
//   UV ban đầu chỉ trừ theo tỉ lệ collapsed (13/50.000 = 0,026% → ~99)
//   nên phải dùng thang theo SỐ ĐẾM (18 + 0.6×count, chặn 70) mới vào band
//   70–80 — tool thật hiển nhiên cũng phạt nặng vài mặt UV suy biến, dù
//   công thức chính xác của họ không công bố. Geometry: components −6 (tier
//   201–2000), tiny −2, open −2 → 90 khớp; nếu components −8 thì ra 88
//   (vẫn trong band 85–95 nhưng lệch −2). NeckFix kiểm chứng tính nhạy của
//   UV: 2.029 collapsed → UV 30 (không bị chặn cùng mức với rigged).
//   LỆCH CÒN LẠI: thật cho DCC Geometry 100 trên cùng file này, clone cho
//   90 ở mọi profile (Geometry không phụ thuộc profile) — ghi nhận, chưa ép.
export const CATEGORIES = [
  { id: 'geometry', label: 'Geometry' },
  { id: 'materials', label: 'Materials' },
  { id: 'textures', label: 'Textures' },
  { id: 'performance', label: 'Performance' },
  { id: 'normals', label: 'Normals' },
  { id: 'uv', label: 'UV' },
  { id: 'transforms', label: 'Transforms' },
  { id: 'hierarchy', label: 'Hierarchy' },
  { id: 'animation', label: 'Animation' },
];

const clampScore = (v) => Math.max(0, Math.min(100, Math.round(v)));

// Bộ nhớ giải mã ƯỚC TÍNH (bytes) — công thức ước tính của clone, KHÔNG phải
// số đo chính xác của trình giải mã: mỗi đỉnh 12 B position (3×float32) +
// 12 B normal (3×float32) + 8 B UV (2×float32) + 24 B skin nếu skinned
// (4 joints × 2 B uint16 + 4 weights × 4 B float32); cộng chỉ số tam giác
// tris×3 × (2 B nếu verts ≤ 65.535, 4 B nếu hơn). Kiểm chứng trên nv2:
// rigged ước tính 2,30 MB vs thật 2,15 MB (+7%); file gốc 1,43 MB.
export function estimateDecodedBytes(m) {
  const perVert = 12 + 12 + 8 + (m.skinnedMeshes > 0 ? 24 : 0);
  const idxSize = m.verts > 65535 ? 4 : 2;
  return m.verts * perVert + m.tris * 3 * idxSize;
}

export function scoreCategories(m, profileId = 'web') {
  const p = PROFILES[profileId] || PROFILES.web;
  const noGeom = !m.meshes || m.tris <= 0;
  const zero = (id, label, detail, measuredFrom) => ({ id, label, score: 0, detail, measuredFrom });
  if (noGeom) {
    return CATEGORIES.map(({ id, label }) => zero(id, label, 'Không có hình học — không đo được hạng mục.', 'none (no geometry)'));
  }
  const out = [];
  // Geometry
  {
    const t = m.topology;
    if (t) {
      let s = 100;
      s -= t.components <= 200 ? 0 : t.components <= 2000 ? 6 : 15;
      s -= Math.min(6, Math.round((t.tinyFaces / Math.max(1, t.trisMeasured)) * 100 * 1.5));
      s -= Math.min(4, Math.round((t.openEdges / Math.max(1, 3 * t.trisMeasured)) * 10));
      s -= t.nonManifoldEdges === 0 ? 0 : t.nonManifoldEdges <= 100 ? 10 : 20;
      s -= Math.min(10, Math.round((t.degenerateFaces + t.zeroAreaFaces) * 0.5));
      out.push({ id: 'geometry', label: 'Geometry', score: clampScore(s),
        detail: `${formatInt(t.components)} components · ${formatInt(t.tinyFaces)} tiny faces · ${formatInt(t.openEdges)} open edges · ${formatInt(t.nonManifoldEdges)} non-manifold · ${formatInt(t.degenerateFaces + t.zeroAreaFaces)} degenerate/zero-area`,
        measuredFrom: 'topology (measureTopology: positions + indices + UVs)' });
    } else {
      const trisScore = m.tris <= p.tris ? 100 : Math.round(100 * p.tris / m.tris);
      const vertsScore = m.verts <= p.verts ? 100 : Math.round(100 * p.verts / m.verts);
      out.push({ id: 'geometry', label: 'Geometry', score: clampScore(Math.min(trisScore, vertsScore)),
        detail: `${formatInt(m.tris)} tris / ngân sách ${formatInt(p.tris)} · ${formatInt(m.verts)} verts / ngân sách ${formatInt(p.verts)} — CHƯA đo topology (thiếu index buffer), điểm thô từ số đếm`,
        measuredFrom: 'counts only (tris/verts vs profile budget) — topology not measured' });
    }
  }
  // Materials
  out.push({ id: 'materials', label: 'Materials',
    score: m.materials <= 0 ? 0 : m.materials <= p.materials ? 100 : clampScore(100 * p.materials / m.materials),
    detail: m.materials <= 0 ? 'Không có material nào được khai báo.' : `${m.materials} material / ngân sách ${p.materials} (${p.label})`,
    measuredFrom: 'materials count vs profile budget' });
  // Textures
  {
    let score, detail;
    if (m.textureCount === 0) {
      score = 0; detail = 'Không có texture.';
    } else {
      const dimScore = m.textureMaxDim == null ? 50 : m.textureMaxDim <= p.texMaxDim ? 100 : Math.round(100 * p.texMaxDim / m.textureMaxDim);
      const bytesScore = m.textureBytes > 0
        ? (m.textureBytes <= p.texTotalBytes ? 100 : Math.round(100 * p.texTotalBytes / m.textureBytes)) : 100;
      const countScore = m.textureCount <= 8 ? 100 : Math.round(100 * 8 / m.textureCount);
      score = Math.min(dimScore, bytesScore, countScore);
      detail = `${m.textureCount} texture · lớn nhất ${m.textureMaxDim ?? '?'}px / ngân sách ${p.texMaxDim}px · ${m.textureBytes > 0 ? formatBytes(m.textureBytes) : 'bytes chưa đo được'} / ngân sách ${formatBytes(p.texTotalBytes)}`;
    }
    out.push({ id: 'textures', label: 'Textures', score: clampScore(score), detail,
      measuredFrom: 'texture count + maxDim + bytes vs profile budget' });
  }
  // Performance
  {
    const decoded = estimateDecodedBytes(m);
    const drawScore = m.meshes <= p.meshes ? 100 : Math.round(100 * p.meshes / m.meshes);
    const memScore = decoded <= p.fileBytes ? 100 : Math.round(100 * p.fileBytes / decoded);
    out.push({ id: 'performance', label: 'Performance', score: clampScore(Math.min(drawScore, memScore)),
      detail: `${m.meshes} mesh (≈ ${m.meshes} draw call) / ngân sách ${p.meshes} · bộ nhớ giải mã ước tính ${formatBytes(decoded)} / ngân sách ${formatBytes(p.fileBytes)}`,
      measuredFrom: 'meshes (= draw calls) + decoded-bytes estimate (see estimateDecodedBytes)' });
  }
  // Normals
  {
    const n = m.normals || { missing: 0, invalid: 0, checked: 0 };
    const total = n.checked + n.missing;
    let score, detail, measuredFrom;
    if (total === 0) {
      score = 50;
      detail = 'Không có dữ liệu normal được truyền vào — chưa đo được (điểm 50 trung tính, không phải đo thật).';
      measuredFrom = 'none (no normal data passed)';
    } else {
      const badFrac = (n.missing + n.invalid) / total;
      score = clampScore(100 - Math.min(100, Math.round(badFrac * 200)));
      detail = `${formatInt(n.missing)} đỉnh thiếu normal · ${formatInt(n.invalid)} normal không hợp lệ (NaN hoặc độ dài ≈ 0) / ${formatInt(total)} đỉnh đã kiểm tra`;
      measuredFrom = 'geometry.attributes.normal (missing attribute = missing; NaN / ~zero-length = invalid)';
    }
    out.push({ id: 'normals', label: 'Normals', score, detail, measuredFrom });
  }
  // UV
  {
    const t = m.topology;
    let score, detail, measuredFrom;
    if (t) {
      let s = 100;
      if (t.collapsedUvFaces > 0) s -= Math.min(70, Math.round(18 + 0.6 * t.collapsedUvFaces));
      s -= Math.round((1 - t.uvCoverage) * 30);
      s -= Math.min(20, Math.round(t.uvOverflowFrac * 200));
      score = clampScore(s);
      detail = `${formatInt(t.collapsedUvFaces)} collapsed UV faces / ${formatInt(t.uvFaces)} mặt có UV · coverage ${(t.uvCoverage * 100).toFixed(1)}% đỉnh có UV · overflow ${formatInt(t.uvOverflowVerts)} đỉnh (${(t.uvOverflowFrac * 100).toFixed(2)}% ngoài [0,1])`;
      measuredFrom = 'topology: collapsedUvFaces + uvCoverage + uvOverflowFrac';
    } else {
      score = 50;
      detail = 'Không có topology/UV để đo (thiếu index buffer/UV) — chưa đo, điểm 50 trung tính, không phải đo thật.';
      measuredFrom = 'none (no index buffer / UV data)';
    }
    out.push({ id: 'uv', label: 'UV', score, detail, measuredFrom });
  }
  // Transforms
  {
    let score = 100, detail;
    if (!m.bbox || !m.bbox.size.every((v) => Number.isFinite(v))) {
      score = 0; detail = 'Bounding box không hợp lệ.';
    } else {
      const a = m.feetMinY == null ? null : Math.abs(m.feetMinY);
      if (a == null) { score = 50; detail = 'Không đo được vị trí chân (feetMinY).'; }
      else {
        if (a > 0.1) score -= 50; else if (a > 0.01) score -= 25;
        detail = `Chân min Y = ${m.feetMinY.toFixed(3)} m · bbox ${m.bbox.size.map((v) => v.toFixed(2)).join(' × ')} m`;
      }
    }
    out.push({ id: 'transforms', label: 'Transforms', score: clampScore(score), detail,
      measuredFrom: 'feetMinY + bbox (min/max/size)' });
  }
  // Hierarchy
  out.push({ id: 'hierarchy', label: 'Hierarchy',
    score: (m.meshes >= 1 ? 40 : 0) + (m.bones >= 1 ? 30 : 0) + (m.bones >= 15 ? 30 : 0),
    detail: `${m.meshes} mesh · ${m.bones} xương · ${m.skinnedMeshes} skinned mesh`,
    measuredFrom: 'meshes + bones + skinnedMeshes' });
  // Animation
  out.push({ id: 'animation', label: 'Animation',
    score: m.animations > 0 ? 100 : (m.bones >= 15 && m.skinnedMeshes > 0 ? 100 : m.bones >= 1 ? 50 : 0),
    detail: m.animations > 0 ? `${m.animations} clip hoạt ảnh · ${m.bones} xương`
      : (m.bones >= 15 && m.skinnedMeshes > 0 ? `0 clip — nhưng rig đầy đủ (${m.bones} xương, ${m.skinnedMeshes} skinned mesh), sẵn sàng nhận clip`
        : `${m.animations} clip · ${m.bones} xương — chưa có rig/clip để chạy hoạt ảnh`),
    measuredFrom: 'animations count + bones + skinnedMeshes' });
  return out;
}

// ---- đếm checks (H4) ----
// Số đếm của CLONE cho 1 profile: readiness checks của profile đó +
// sub-check từng hạng mục (điểm ≥90 → đạt; 70–89 → cảnh báo; <70 → lỗi) +
// issues (Critical/High → lỗi; Medium/Low → cảnh báo).
// ĐÂY KHÔNG PHẢI SỐ ĐẾM CỦA TOOL THẬT: thật báo 38 kiểm tra đạt / 0 lỗi /
// 2 cảnh báo trên file rigged (ngày 2026-11-29); clone đếm theo định nghĩa
// khác nên số khác (rigged Web: 16 đạt · 0 lỗi · 5 cảnh báo) — không được
// trình bày số đếm của clone như số của tool thật.
export function countChecks(readinessEntry, categories, issues) {
  let checksPassed = 0, errors = 0, warnings = 0;
  for (const c of readinessEntry.checks) {
    if (c.status === 'pass') checksPassed++;
    else if (c.status === 'warn') warnings++;
    else errors++;
  }
  for (const cat of categories) {
    if (cat.score >= 90) checksPassed++;
    else if (cat.score >= 70) warnings++;
    else errors++;
  }
  for (const i of issues) {
    if (i.severity === 'Critical' || i.severity === 'High') errors++;
    else warnings++;
  }
  return { checksPassed, errors, warnings };
}

// ---- main entry ----
export function analyzeModel(input, profileId = 'web') {
  const m = normalizeMetrics(input);
  const issues = collectIssues(m);
  const readiness = {};
  for (const id of Object.keys(PROFILES)) readiness[id] = scoreReadiness(m, id);
  const selected = readiness[profileId] || readiness.web;
  // Categories + counts per profile (renderReadiness đổi profile thì lấy
  // lại từ categoriesByProfile / countsByProfile); `categories` / `counts`
  // là của profile đã chọn.
  const categoriesByProfile = {};
  const countsByProfile = {};
  for (const id of Object.keys(PROFILES)) {
    categoriesByProfile[id] = scoreCategories(m, id);
    countsByProfile[id] = countChecks(readiness[id], categoriesByProfile[id], issues);
  }
  const selId = (profileId in PROFILES) ? profileId : 'web';
  return {
    metrics: m,
    issues,
    issueCounts: {
      Critical: issues.filter((i) => i.severity === 'Critical').length,
      High: issues.filter((i) => i.severity === 'High').length,
      Medium: issues.filter((i) => i.severity === 'Medium').length,
      Low: issues.filter((i) => i.severity === 'Low').length,
    },
    readiness, selected,
    categories: categoriesByProfile[selId],
    counts: countsByProfile[selId],
    categoriesByProfile, countsByProfile,
    summary: {
      name: m.name, sizeBytes: m.sizeBytes,
      tris: m.tris, verts: m.verts, meshes: m.meshes,
      materials: m.materials, textures: m.textureCount,
      height: m.height, feetMinY: m.feetMinY,
      bones: m.bones, skinnedMeshes: m.skinnedMeshes,
      topology: m.topology,
    },
  };
}
