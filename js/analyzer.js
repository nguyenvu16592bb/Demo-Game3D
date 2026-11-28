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
// Each check: {label, status: 'pass'|'warn'|'fail', detail, weight}.
// fail deducts full weight, warn deducts half (rounded). Score clamped 0-100.
export function scoreReadiness(m, profileId = 'web') {
  const p = PROFILES[profileId] || PROFILES.web;
  // No geometry at all: nothing passes — score 0 regardless of budgets
  // (0 tris would otherwise "pass" every budget check).
  if (!m.meshes || m.tris <= 0) {
    return { profile: p.id, label: p.label, score: 0, verdict: 'Chưa sẵn sàng',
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
  if (p.strictTopology) {
    // Manifold/topology strictness cannot be proven from counts alone: no
    // index buffer is passed in, so this is reported honestly, not faked.
    const skinOk = !m.skin || (m.skin.unweighted === 0 && m.skin.maxDev <= 0.001);
    add('Topology (DCC)', skinOk && m.bones >= 15 ? 'warn' : 'fail',
      'Không kiểm chứng được manifold từ số liệu đếm — cần kiểm tra topology trong DCC (Blender). Skin ' + (skinOk ? 'sạch' : 'có lỗi') + '.', 10);
  }

  let score = 100;
  for (const c of checks) {
    if (c.status === 'fail') score -= c.weight;
    else if (c.status === 'warn') score -= Math.round(c.weight / 2);
  }
  score = Math.max(0, Math.min(100, score));
  const verdict = score >= 85 ? 'Sẵn sàng' : score >= 60 ? 'Cần xem lại' : 'Chưa sẵn sàng';
  return { profile: p.id, label: p.label, score, verdict, checks, note: p.note };
}

// ---- main entry ----
export function analyzeModel(input, profileId = 'web') {
  const m = normalizeMetrics(input);
  const issues = collectIssues(m);
  const readiness = {};
  for (const id of Object.keys(PROFILES)) readiness[id] = scoreReadiness(m, id);
  const selected = readiness[profileId] || readiness.web;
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
    summary: {
      name: m.name, sizeBytes: m.sizeBytes,
      tris: m.tris, verts: m.verts, meshes: m.meshes,
      materials: m.materials, textures: m.textureCount,
      height: m.height, feetMinY: m.feetMinY,
      bones: m.bones, skinnedMeshes: m.skinnedMeshes,
    },
  };
}
