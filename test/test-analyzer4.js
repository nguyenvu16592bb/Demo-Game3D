// test-analyzer4.js — test H4 (vòng 4): scoreCategories + counts.
// Unit tests on synthetic inputs + real measurements on the nv2 GLBs in
// ~/workspace/nhanvat23/ (READ-ONLY — no files copied into the repo).
// GLB reader below is written inline in this file (same minimal pattern as
// test/test-analyzer.js: parseGLB, readAccessor, nodeWorlds), extended with
// NORMAL accessor reading for the Normals category.
// Run: node test/test-analyzer4.js  (twice; both runs must be 0 FAIL)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeModel, scoreCategories, countChecks, estimateDecodedBytes, CATEGORIES } from '../js/analyzer.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-analyzer4.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const byId = (cats, id) => cats.find((c) => c.id === id);

// ---------- minimal GLB reader (inline; see header) ----------
function parseGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not glTF: ' + filePath);
  const length = buf.readUInt32LE(8);
  let off = 12, json = null, bin = null;
  while (off < length) {
    const chunkLen = buf.readUInt32LE(off);
    const chunkType = buf.toString('ascii', off + 4, off + 8);
    if (chunkType === 'JSON') json = JSON.parse(buf.toString('utf8', off + 8, off + 8 + chunkLen));
    else if (chunkType === 'BIN\0') bin = buf.subarray(off + 8, off + 8 + chunkLen);
    off += 8 + chunkLen;
  }
  return { json, bin };
}
const COMP = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function readAccessor(gltf, idx) {
  const acc = gltf.json.accessors[idx];
  const bv = gltf.json.bufferViews[acc.bufferView];
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const n = NCOMP[acc.type], size = COMP[acc.componentType];
  const stride = bv.byteStride || n * size;
  const out = new Float64Array(acc.count * n);
  for (let i = 0; i < acc.count; i++) {
    for (let k = 0; k < n; k++) {
      const o = base + i * stride + k * size;
      if (acc.componentType === 5126) out[i * n + k] = gltf.bin.readFloatLE(o);
      else if (acc.componentType === 5123) out[i * n + k] = gltf.bin.readUInt16LE(o);
      else if (acc.componentType === 5125) out[i * n + k] = gltf.bin.readUInt32LE(o);
      else if (acc.componentType === 5121) out[i * n + k] = gltf.bin.readUInt8(o);
      else if (acc.componentType === 5122) out[i * n + k] = gltf.bin.readInt16LE(o);
      else out[i * n + k] = gltf.bin.readInt8(o);
    }
  }
  return { data: out, count: acc.count, n };
}
function matIdentity() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
function matMul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function quatToMat(q) {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [1 - (yy + zz), xy + wz, xz - wy, 0, xy - wz, 1 - (xx + zz), yz + wx, 0, xz + wy, yz - wx, 1 - (xx + yy), 0, 0, 0, 0, 1];
}
function nodeLocal(node) {
  if (node.matrix) return node.matrix;
  let m = matIdentity();
  const t = node.translation || [0, 0, 0], r = node.rotation || [0, 0, 0, 1], s = node.scale || [1, 1, 1];
  m = matMul(m, quatToMat(r));
  m = [m[0] * s[0], m[1] * s[0], m[2] * s[0], m[3], m[4] * s[1], m[5] * s[1], m[6] * s[1], m[7], m[8] * s[2], m[9] * s[2], m[10] * s[2], m[11], m[12], m[13], m[14], m[15]];
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2];
  return m;
}
function nodeWorlds(gltf) {
  const worlds = new Array(gltf.json.nodes.length);
  const scene = gltf.json.scenes[gltf.json.scene || 0];
  const walk = (ni, parent) => {
    const w = parent ? matMul(parent, nodeLocal(gltf.json.nodes[ni])) : nodeLocal(gltf.json.nodes[ni]);
    worlds[ni] = w;
    for (const c of gltf.json.nodes[ni].children || []) walk(c, w);
  };
  for (const ni of scene.nodes) walk(ni, null);
  return worlds;
}
function jpegSize(buf) {
  let o = 2;
  while (o < buf.length - 1) {
    if (buf[o] !== 0xFF) { o++; continue; }
    const m = buf[o + 1];
    if (m === 0xD8 || m === 0xD1 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { o += 2; continue; }
    const len = buf.readUInt16BE(o + 2);
    if (m === 0xC0 || m === 0xC1 || m === 0xC2) return { w: buf.readUInt16BE(o + 7), h: buf.readUInt16BE(o + 5) };
    o += 2 + len;
  }
  return null;
}

// ---------- measure one real GLB into analyzer input (with normals) ----------
function measureGLB(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const meshes = gltf.json.meshes || [];
  let tris = 0, verts = 0;
  const positions = [];
  const indices = [];
  const uvs = [];
  let skinVerts = 0, skinUnweighted = 0, skinMaxDev = 0;
  let normMissing = 0, normInvalid = 0, normChecked = 0;
  let meshNodes = 0;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    meshNodes++;
    const mesh = meshes[node.mesh];
    for (const prim of mesh.primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      const tex = prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(gltf, prim.attributes.TEXCOORD_0) : null;
      verts += pos.count;
      tris += Math.round((idx ? idx.count : pos.count) / 3);
      const w = worlds[ni];
      const base = positions.length;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.data[i * 3], y = pos.data[i * 3 + 1], z = pos.data[i * 3 + 2];
        positions.push([
          w[0] * x + w[4] * y + w[8] * z + w[12],
          w[1] * x + w[5] * y + w[9] * z + w[13],
          w[2] * x + w[6] * y + w[10] * z + w[14],
        ]);
        if (tex) uvs.push(tex.data[i * 2], tex.data[i * 2 + 1]);
        else uvs.push(NaN, NaN);
      }
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i < n; i++) indices.push(base + (idx ? idx.data[i] : i));
      if (prim.attributes.NORMAL !== undefined) {
        const nrm = readAccessor(gltf, prim.attributes.NORMAL);
        for (let i = 0; i < nrm.count; i++) {
          normChecked++;
          const x = nrm.data[i * 3], y = nrm.data[i * 3 + 1], z = nrm.data[i * 3 + 2];
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || Math.hypot(x, y, z) < 1e-6) normInvalid++;
        }
      } else {
        normMissing += pos.count;
      }
      if (prim.attributes.JOINTS_0 !== undefined && prim.attributes.WEIGHTS_0 !== undefined) {
        const wt = readAccessor(gltf, prim.attributes.WEIGHTS_0);
        for (let i = 0; i < wt.count; i++) {
          skinVerts++;
          let sum = 0, mx = 0;
          for (let k = 0; k < 4; k++) { const v = wt.data[i * 4 + k]; sum += v; mx = Math.max(mx, v); }
          if (mx === 0) skinUnweighted++;
          skinMaxDev = Math.max(skinMaxDev, Math.abs(sum - 1));
        }
      }
    }
  }
  const textures = (gltf.json.images || []).map((img) => {
    const bv = gltf.json.bufferViews[img.bufferView];
    const slice = gltf.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const dim = img.mimeType === 'image/jpeg' ? jpegSize(slice) : null;
    return { name: img.name || '(unnamed)', width: dim ? dim.w : null, height: dim ? dim.h : null, bytes: bv.byteLength };
  });
  const skins = gltf.json.skins || [];
  const jointCount = skins.reduce((a, s) => a + s.joints.length, 0);
  let minY = Infinity, maxY = -Infinity;
  for (const p of positions) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  return {
    name: path.basename(filePath),
    sizeBytes: fs.statSync(filePath).size,
    tris, verts, meshes: meshNodes,
    skinnedMeshes: skins.length,
    materials: (gltf.json.materials || []).length,
    textures,
    height: maxY - minY, feetMinY: minY,
    bones: jointCount,
    animations: (gltf.json.animations || []).length,
    positions, indices, uvs,
    normals: { missing: normMissing, invalid: normInvalid, checked: normChecked },
    skin: skinVerts ? { verts: skinVerts, unweighted: skinUnweighted, maxDev: skinMaxDev, checked: skinVerts } : null,
  };
}

// ---------- unit tests (synthetic) ----------
console.log('--- unit ---');
check('CATEGORIES: 9 hạng mục, đúng thứ tự/id', CATEGORIES.length === 9
  && CATEGORIES.map((c) => c.id).join(',') === 'geometry,materials,textures,performance,normals,uv,transforms,hierarchy,animation',
  CATEGORIES.map((c) => c.id).join(','));

// Small synthetic indexed quad (2 tris, clean UVs, valid normals, full rig).
const quadInput = {
  name: 'quad.glb', sizeBytes: 500000, tris: 2, verts: 4, meshes: 1,
  skinnedMeshes: 1, materials: 2, bones: 41,
  textures: [{ name: 'base', width: 1024, height: 1024, bytes: 400000 }],
  height: 1.0, feetMinY: 0, animations: 0,
  positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
  indices: [0, 1, 2, 0, 2, 3],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  normals: { missing: 0, invalid: 0, checked: 4 },
  skin: { verts: 4, unweighted: 0, maxDev: 0, checked: 4 },
};
const quadCats = scoreCategories(analyzeModel(quadInput, 'web').metrics, 'web');
check('synthetic quad: 9 hạng mục, mọi điểm 0–100', quadCats.length === 9 && quadCats.every((c) => c.score >= 0 && c.score <= 100 && c.detail && c.measuredFrom),
  JSON.stringify(quadCats.map((c) => `${c.id}=${c.score}`)));
check('synthetic quad: UV 100 (0 collapsed, coverage 100%, overflow 0)', byId(quadCats, 'uv').score === 100, `uv=${byId(quadCats, 'uv').score}`);
check('synthetic quad: Normals 100 (0 thiếu, 0 không hợp lệ)', byId(quadCats, 'normals').score === 100, `normals=${byId(quadCats, 'normals').score}`);
check('synthetic quad: Materials/Textures/Performance/Transforms/Hierarchy/Animation 100', ['materials', 'textures', 'performance', 'transforms', 'hierarchy', 'animation'].every((id) => byId(quadCats, id).score === 100),
  JSON.stringify(quadCats.map((c) => `${c.id}=${c.score}`)));
check('synthetic quad: Geometry 96 (chỉ trừ open edges: 4 cạnh hở / 6 cạnh = −4)', byId(quadCats, 'geometry').score === 96, `geometry=${byId(quadCats, 'geometry').score}`);

const emptyCats = analyzeModel({ name: 'empty.glb', sizeBytes: 100, tris: 0, verts: 0, meshes: 0, positions: [] }).categories;
check('empty file: mọi hạng mục 0', emptyCats.length === 9 && emptyCats.every((c) => c.score === 0), JSON.stringify(emptyCats.map((c) => c.score)));

// Sensitivity — scores must MOVE when the measured input moves (no hardcoding).
{
  const collapsed = { ...quadInput, uvs: [0, 0, 0, 0, 0, 0, 0, 0] }; // both tris collapse in UV
  const uvCollapsed = byId(scoreCategories(analyzeModel(collapsed, 'web').metrics, 'web'), 'uv').score;
  check('sensitivity: UV sụt khi collapsed UV tăng (2 mặt suy biến → 81, không còn 100)', uvCollapsed === 81, `uv=${uvCollapsed}`);
  const overflow = { ...quadInput, uvs: [0, 0, 2, 0, 2, 2, 0, 2] }; // 3/4 verts outside [0,1]
  const uvOverflow = byId(scoreCategories(analyzeModel(overflow, 'web').metrics, 'web'), 'uv').score;
  check('sensitivity: UV sụt khi overflow tăng (3/4 đỉnh ngoài [0,1] → 80)', uvOverflow === 80, `uv=${uvOverflow}`);
  const noRig = { ...quadInput, bones: 0, skinnedMeshes: 0, skin: null };
  const noRigCats = scoreCategories(analyzeModel(noRig, 'web').metrics, 'web');
  check('sensitivity: bỏ rig → Animation 100→0, Hierarchy 100→40', byId(noRigCats, 'animation').score === 0 && byId(noRigCats, 'hierarchy').score === 40,
    `anim=${byId(noRigCats, 'animation').score} hier=${byId(noRigCats, 'hierarchy').score}`);
  const manyMats = { ...quadInput, materials: 20 };
  check('sensitivity: 20 materials (vượt ngân sách Web 8) → Materials 40', byId(scoreCategories(analyzeModel(manyMats, 'web').metrics, 'web'), 'materials').score === 40);
  const badNormals = { ...quadInput, normals: { missing: 0, invalid: 2, checked: 2 } };
  check('sensitivity: 2/4 normal không hợp lệ → Normals 0', byId(scoreCategories(analyzeModel(badNormals, 'web').metrics, 'web'), 'normals').score === 0);
  const noNormals = { ...quadInput, normals: undefined };
  const nn = byId(scoreCategories(analyzeModel(noNormals, 'web').metrics, 'web'), 'normals');
  check('sensitivity: không có dữ liệu normal → Normals 50 trung tính + ghi rõ chưa đo (không mặc định 100)', nn.score === 50 && /chưa đo/.test(nn.detail), `normals=${nn.score} detail=${nn.detail}`);
  const noTopo = { ...quadInput, indices: undefined, uvs: undefined };
  const nt = scoreCategories(analyzeModel(noTopo, 'web').metrics, 'web');
  check('sensitivity: thiếu index buffer → Geometry/UV ghi rõ chưa đo topology (không giả vờ đo thật)', /CHƯA đo topology/.test(byId(nt, 'geometry').detail) && /chưa đo/.test(byId(nt, 'uv').detail),
    `geometry=${byId(nt, 'geometry').score} uv=${byId(nt, 'uv').score}`);
  const bigTex = { ...quadInput, textures: [{ name: 'big', width: 4096, height: 4096, bytes: 20 * 1024 * 1024 }] };
  check('sensitivity: texture 4096px + 20 MB vượt ngân sách Web (2048px / 8 MB) → Textures 40', byId(scoreCategories(analyzeModel(bigTex, 'web').metrics, 'web'), 'textures').score === 40);
  const floating = { ...quadInput, feetMinY: 0.05 };
  check('sensitivity: chân nổi 0.05 m → Transforms 75', byId(scoreCategories(analyzeModel(floating, 'web').metrics, 'web'), 'transforms').score === 75);
}
{
  // countChecks: rigged Web counts are locked by definition, not by the real 38.
  const r = analyzeModel(measureGLB(path.join(NV2, 'nhanvat2_Rigged.glb')), 'web');
  check('countChecks helper: rigged Web 16 đạt · 0 lỗi · 5 cảnh báo (số đếm của clone — thật báo 38/0/2, định nghĩa khác)',
    r.counts.checksPassed === 16 && r.counts.errors === 0 && r.counts.warnings === 5, JSON.stringify(r.counts));
  check('countChecks: passed + errors + warnings = readiness checks + 9 hạng mục + issues',
    r.counts.checksPassed + r.counts.errors + r.counts.warnings === r.readiness.web.checks.length + 9 + r.issues.length,
    `${r.counts.checksPassed}+${r.counts.errors}+${r.counts.warnings} vs ${r.readiness.web.checks.length}+9+${r.issues.length}`);
  const dec = estimateDecodedBytes(r.metrics);
  check('estimateDecodedBytes: rigged ≈ 2.30 MB, trong ±10% số thật 2.15 MB', dec >= 2.0 * 1048576 && dec <= 2.5 * 1048576, `${(dec / 1048576).toFixed(2)} MB`);
}

// ---------- real nv2 files ----------
console.log('--- real nv2 ---');
const FILES = {
  nv2_1: { path: 'nhanvat2_1.glb', size: 2438360, md5: null, real: { geometry: null, uv: null } },
  nv2_rigged: { path: 'nhanvat2_Rigged.glb', size: 3198116, md5: '367b160e', real: { geometry: 90, uv: 75, materials: 100, textures: 100, performance: 100, normals: 100, transforms: 100, hierarchy: 100, animation: 100 } },
  nv2_neckfix: { path: 'nhanvat2_NeckFix.glb', size: 2519632, md5: '21e451bd', real: { geometry: null, uv: null } },
};
const results = {};
for (const [key, spec] of Object.entries(FILES)) {
  const full = path.join(NV2, spec.path);
  const buf = fs.readFileSync(full);
  const md5 = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
  console.log(`\n=== ${key}: ${spec.path} (${buf.length} B, md5 ${md5}…) ===`);
  check(`${key}: size matches`, buf.length === spec.size, `${buf.length} B`);
  if (spec.md5) check(`${key}: md5 matches`, md5 === spec.md5, md5);
  const input = measureGLB(full);
  const res = analyzeModel(input, 'web');
  const m = res.metrics;
  const cats = res.categories;
  console.log(`  categories Web: ${cats.map((c) => `${c.label} ${c.score}`).join(' · ')}`);
  console.log(`  counts Web: ${res.counts.checksPassed} đạt · ${res.counts.errors} lỗi · ${res.counts.warnings} cảnh báo`);
  console.log(`  normals: missing=${m.normals.missing} invalid=${m.normals.invalid} checked=${m.normals.checked} · uvOverflow=${m.topology.uvOverflowVerts} verts`);
  check(`${key}: 9 hạng mục, mọi điểm 0–100, có detail + measuredFrom`, cats.length === 9 && cats.every((c) => c.score >= 0 && c.score <= 100 && c.detail && c.measuredFrom));
  check(`${key}: UV overflow 0 đỉnh trên cả 3 file (đo thật)`, m.topology.uvOverflowVerts === 0 && m.topology.uvOverflowFrac === 0, `overflow=${m.topology.uvOverflowVerts}`);
  check(`${key}: normals đo thật — 0 thiếu, 0 không hợp lệ`, m.normals.missing === 0 && m.normals.invalid === 0 && m.normals.checked === m.verts, JSON.stringify(m.normals));
  check(`${key}: Normals 100 (khớp thật trên file rigged)`, byId(cats, 'normals').score === 100);
  check(`${key}: counts nhất quán — passed + errors + warnings = readiness checks + 9 + issues`,
    res.counts.checksPassed + res.counts.errors + res.counts.warnings === res.readiness.web.checks.length + 9 + res.issues.length,
    `${res.counts.checksPassed}+${res.counts.errors}+${res.counts.warnings} vs ${res.readiness.web.checks.length}+9+${res.issues.length}`);
  results[key] = { file: spec.path, size: buf.length, md5,
    categories: Object.fromEntries(cats.map((c) => [c.id, { score: c.score, detail: c.detail, measuredFrom: c.measuredFrom }])),
    counts: res.counts, countsByProfile: res.countsByProfile,
    topology: { components: m.topology.components, collapsedUvFaces: m.topology.collapsedUvFaces, uvOverflowVerts: m.topology.uvOverflowVerts, tinyFaces: m.topology.tinyFaces, openEdges: m.topology.openEdges, nonManifoldEdges: m.topology.nonManifoldEdges },
    normals: m.normals, decodedBytesEstimate: estimateDecodedBytes(m) };
}

const r1 = analyzeModel(measureGLB(path.join(NV2, FILES.nv2_1.path)), 'web');
check('nv2_1: Geometry Web 90 (cùng topology với rigged)', byId(r1.categories, 'geometry').score === 90, `geometry=${byId(r1.categories, 'geometry').score}`);
check('nv2_1: UV Web 74 (13 collapsed — cùng UV với rigged)', byId(r1.categories, 'uv').score === 74, `uv=${byId(r1.categories, 'uv').score}`);
check('nv2_1: Hierarchy 40 + Animation 0 (mesh-only, 0 xương, 0 clip)', byId(r1.categories, 'hierarchy').score === 40 && byId(r1.categories, 'animation').score === 0,
  `hier=${byId(r1.categories, 'hierarchy').score} anim=${byId(r1.categories, 'animation').score}`);
check('nv2_1: counts Web 13 đạt · 4 lỗi · 6 cảnh báo', r1.counts.checksPassed === 13 && r1.counts.errors === 4 && r1.counts.warnings === 6, JSON.stringify(r1.counts));

const r2 = analyzeModel(measureGLB(path.join(NV2, FILES.nv2_rigged.path)), 'web');
check('nv2_Rigged: Geometry Web trong band 85–95 (thật 90)', byId(r2.categories, 'geometry').score >= 85 && byId(r2.categories, 'geometry').score <= 95, `geometry=${byId(r2.categories, 'geometry').score}`);
check('nv2_Rigged: Geometry Web 90 — KHỚP thật', byId(r2.categories, 'geometry').score === 90, `geometry=${byId(r2.categories, 'geometry').score}`);
check('nv2_Rigged: UV Web trong band 70–80 (thật 75)', byId(r2.categories, 'uv').score >= 70 && byId(r2.categories, 'uv').score <= 80, `uv=${byId(r2.categories, 'uv').score}`);
check('nv2_Rigged: UV Web 74 — lệch −1 so với thật 75', byId(r2.categories, 'uv').score === 74, `uv=${byId(r2.categories, 'uv').score}`);
check('nv2_Rigged: 7 hạng mục còn lại đều 100 — KHỚP thật (Materials/Textures/Performance/Normals/Transforms/Hierarchy/Animation)',
  ['materials', 'textures', 'performance', 'normals', 'transforms', 'hierarchy', 'animation'].every((id) => byId(r2.categories, id).score === 100),
  JSON.stringify(r2.categories.map((c) => `${c.id}=${c.score}`)));
check('nv2_Rigged: categories giống nhau ở cả 3 profile cho hạng mục không dùng ngân sách (Geometry/UV/Normals)',
  ['game', 'dcc'].every((p) => byId(r2.categoriesByProfile[p], 'geometry').score === 90 && byId(r2.categoriesByProfile[p], 'uv').score === 74),
  `game geometry=${byId(r2.categoriesByProfile.game, 'geometry').score} dcc uv=${byId(r2.categoriesByProfile.dcc, 'uv').score}`);

const r3 = analyzeModel(measureGLB(path.join(NV2, FILES.nv2_neckfix.path)), 'web');
check('nv2_NeckFix: UV Web 30 — thấp hẳn rigged (2.029 collapsed, không bị chặn cùng mức)', byId(r3.categories, 'uv').score === 30 && byId(r3.categories, 'uv').score < byId(r2.categories, 'uv').score - 20,
  `uv=${byId(r3.categories, 'uv').score} vs rigged ${byId(r2.categories, 'uv').score}`);
check('nv2_NeckFix: Geometry Web 90 (topology tương đương rigged)', byId(r3.categories, 'geometry').score === 90, `geometry=${byId(r3.categories, 'geometry').score}`);
check('nv2_NeckFix: Hierarchy 40 + Animation 0 (mesh-only)', byId(r3.categories, 'hierarchy').score === 40 && byId(r3.categories, 'animation').score === 0,
  `hier=${byId(r3.categories, 'hierarchy').score} anim=${byId(r3.categories, 'animation').score}`);
check('nv2_NeckFix: counts Web 13 đạt · 5 lỗi · 4 cảnh báo', r3.counts.checksPassed === 13 && r3.counts.errors === 5 && r3.counts.warnings === 4, JSON.stringify(r3.counts));

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(),
  note: 'H4 (vòng 4): bảng điểm hạng mục Analyzer — công thức TỰ ĐỊNH NGHĨA của clone (xem js/analyzer.js + docs/TOOLS-ROUND4-H4.md), KHÔNG phải công thức chính thức của 3DLabTools. Số thật đối chiếu (Analyzer Web trên nhanvat2_Rigged.glb, 2026-11-29): Geometry 90, Materials 100, Textures 100, Performance 100, Normals 100, UV 75, Transforms 100, Hierarchy 100, Animation 100; 38 kiểm tra đạt, 0 lỗi, 2 cảnh báo. Clone (Web): Geometry 90, UV 74, 7 hạng mục còn lại 100; counts của clone là 16 đạt · 0 lỗi · 5 cảnh báo — đếm theo định nghĩa khác (readiness checks + hạng mục + issues), KHÔNG phải 38 của tool thật. UV overflow đo thật = 0 trên cả 3 file; normals đo thật = 0 thiếu / 0 không hợp lệ trên cả 3 file. Lệch còn lại: thật cho DCC Geometry 100 trên cùng file, clone cho 90 ở mọi profile.',
  real: { file: 'nhanvat2_Rigged.glb', web: { geometry: 90, materials: 100, textures: 100, performance: 100, normals: 100, uv: 75, transforms: 100, hierarchy: 100, animation: 100 }, checksPassed: 38, errors: 0, warnings: 2, decodedMB: 2.15 },
  results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
