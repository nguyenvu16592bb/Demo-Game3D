// test-cleaner.js — Node harness for js/mesh-geometry.js (pure, no three.js).
// Self-contained: minimal GLB reader inlined here (same pattern as
// test/test-nv2.js — NOT imported). Reads the REAL nv2 files in
// ~/workspace/nhanvat23/ READ-ONLY (no GLB/FBX copied into the repo).
// Writes test/test-cleaner.json. Run: node test/test-cleaner.js
//
// ROUND 3 — behaviour under test (real 3DLabTools Mesh Cleaner, 2026-11-29):
// * boundaryEdges (edge used by exactly 1 triangle on WELDED topology) is
//   the Cleaner's definition; openEdges (raw vertex-index count) is the
//   Analyzer's definition and is kept only for comparison — nv2: 23,072
//   raw vs 0 boundary. Components are also welded-topology.
// * Duplicate positions are INFO (UV/normal seams, valid): measured, NEVER
//   welded, never counted as a safe fix. cleanGeometry() preserves them.
// * Safe fixes = degenerate + zero-area faces + isolated verts (+ small
//   components only with removeSmallComponents). All 3 nv2 files have 0.
// * A file with a skin (nhanvat2_Rigged.glb, 1 skin / 21 joints) is
//   analyze-only in the browser app — the pure module proves the inputs
//   to that gate here (hasSkin + safeFixes 0); the button gating itself
//   lives in js/cleaner-app.js and cannot run under Node.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  analyzeGeometry, cleanGeometry, countSafeFixes, recomputeNormals,
  componentOfFace, findProblemEdges, buildCleanPlan,
} from '../js/mesh-geometry.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-cleaner.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- minimal GLB reader (inlined, same pattern as test-nv2.js) ----------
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
// Per-primitive local geometry (same granularity the browser app measures).
function readPrims(filePath) {
  const gltf = parseGLB(filePath);
  const prims = [];
  for (const node of gltf.json.nodes || []) {
    if (node.mesh === undefined) continue;
    const mesh = gltf.json.meshes[node.mesh];
    for (const prim of mesh.primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      const uv = prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(gltf, prim.attributes.TEXCOORD_0) : null;
      prims.push({ name: node.name || mesh.name || '(mesh)', pos: pos.data, idx: idx ? idx.data : null, uv: uv ? uv.data : null });
    }
  }
  return prims;
}
function sumReports(reports) {
  const keys = ['verts', 'tris', 'duplicateVerts', 'degenerateFaces', 'zeroAreaFaces',
    'nonManifoldEdges', 'openEdges', 'boundaryEdges', 'isolatedVerts', 'isolatedFaces',
    'components', 'smallComponents', 'smallComponentTris', 'uvSeams', 'uvSeamVerts', 'safeFixes'];
  const out = {};
  for (const k of keys) out[k] = reports.reduce((s, r) => s + (r[k] || 0), 0);
  return out;
}
// Skin presence in the GLB JSON (glTF `skins` array) — the browser app's
// analyze-only gate keys off isSkinnedMesh, which is exactly this.
function fileHasSkin(filePath) {
  return (parseGLB(filePath).json.skins || []).length > 0;
}

// ================= synthetic unit tests (plain arrays) =================
console.log('--- synthetic ---');
// 1. Duplicate positions are INFO: two triangles sharing an edge but with
// duplicated verts. Raw-index openEdges = 6 (Analyzer's definition), but
// welded-topology boundaryEdges = 4 (only the quad's outer boundary) and
// the two tris are ONE component. Cleaning does NOT weld: verts stay 8,
// duplicates stay 4.
{
  // quad as 2 tris, verts 0..3 duplicated as 4..7 (same positions)
  const pos = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,0, 1,0,0, 1,1,0, 0,1,0]);
  const idx = new Uint16Array([0,1,2, 4,6,7]); // second tri uses the duplicated verts
  const a = analyzeGeometry(pos, idx);
  check('synthetic: duplicateVerts=4 (INFO, measured only)', a.duplicateVerts === 4, `got ${a.duplicateVerts}`);
  check('synthetic: openEdges(raw)=6 (Analyzer definition)', a.openEdges === 6, `got ${a.openEdges}`);
  check('synthetic: boundaryEdges=4 (welded topology: quad outline)', a.boundaryEdges === 4, `got ${a.boundaryEdges}`);
  check('synthetic: 1 component on welded topology (was 2 raw); it is small (2 tris < 4)', a.components === 1 && a.smallComponents === 1, `comps=${a.components} small=${a.smallComponents}`);
  check('synthetic: isolatedVerts=2 (fixture verts 3 and 5 are never referenced)', a.isolatedVerts === 2, `got ${a.isolatedVerts}`);
  check('synthetic: safeFixes=2 — exactly the 2 isolated verts, duplicates contribute 0', a.safeFixes === 2, `got ${a.safeFixes}`);
  const c = cleanGeometry(pos, idx);
  check('synthetic: clean does NOT weld (removed.duplicateVerts=0)', c.removed.duplicateVerts === 0, `got ${c.removed.duplicateVerts}`);
  check('synthetic: after clean verts=6 tris=2 (2 isolated dropped, duplicates preserved)', c.after.verts === 6 && c.after.tris === 2, `verts=${c.after.verts} tris=${c.after.tris}`);
  check('synthetic: after clean duplicateVerts=2 (the 2 surviving seam duplicates)', c.after.duplicateVerts === 2, `got ${c.after.duplicateVerts}`);
  check('synthetic: after clean boundaryEdges=4 (quad boundary stays open)', c.after.boundaryEdges === 4, `got ${c.after.boundaryEdges}`);
  check('synthetic: after clean 1 component', c.after.components === 1, `got ${c.after.components}`);
  check('synthetic: cleaned output is indexed Uint32Array', c.indices instanceof Uint32Array);
}
// 2. Degenerate + zero-area faces.
{
  const pos = new Float32Array([0,0,0, 1,0,0, 0,1,0, 2,0,0, 3,0,0, 4,0,0]);
  const idx = new Uint16Array([0,1,2, 0,0,1, 3,4,5]); // good, repeated-index, collinear
  const a = analyzeGeometry(pos, idx);
  check('synthetic: degenerateFaces=1', a.degenerateFaces === 1, `got ${a.degenerateFaces}`);
  check('synthetic: zeroAreaFaces=1 (collinear)', a.zeroAreaFaces === 1, `got ${a.zeroAreaFaces}`);
  check('synthetic: isolatedVerts=3 (verts 3-5 only belong to the dropped collinear face)', a.isolatedVerts === 3, `got ${a.isolatedVerts}`);
  check('synthetic: safeFixes=5 (1 degenerate + 1 zero-area + 3 isolated)', a.safeFixes === 5, `got ${a.safeFixes}`);
  const c = cleanGeometry(pos, idx);
  check('synthetic: clean drops 2 bad faces, keeps 1 tri', c.after.tris === 1 && c.removed.degenerateFaces === 1 && c.removed.zeroAreaFaces === 1,
    `tris=${c.after.tris} degen=${c.removed.degenerateFaces} zero=${c.removed.zeroAreaFaces}`);
  check('synthetic: clean drops the 3 newly-isolated verts too (after verts=3)', c.after.verts === 3, `verts=${c.after.verts}`);
  check('synthetic: clean drops bad faces without welding (removed dup=0)', c.removed.duplicateVerts === 0);
}
// 3. Non-manifold edge: 3 faces share one edge.
{
  const pos = new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,1, 0,-1,0]);
  const idx = new Uint16Array([0,1,2, 0,1,3, 0,1,4]);
  const a = analyzeGeometry(pos, idx);
  check('synthetic: nonManifoldEdges=1', a.nonManifoldEdges === 1, `got ${a.nonManifoldEdges}`);
  check('synthetic: boundaryEdges=6 (all outer edges)', a.boundaryEdges === 6, `got ${a.boundaryEdges}`);
  check('synthetic: openEdges(raw)=6 too (no duplicated verts here)', a.openEdges === 6, `got ${a.openEdges}`);
  const e = findProblemEdges(pos, idx);
  check('synthetic: findProblemEdges non-manifold=1, boundary=6, open(raw)=6', e.nonManifoldEdges.length === 1 && e.boundaryEdges.length === 6 && e.openEdges.length === 6,
    `nonman=${e.nonManifoldEdges.length} boundary=${e.boundaryEdges.length} open=${e.openEdges.length}`);
}
// 4. Isolated verts + isolated face + small components.
{
  // tri A (isolated, 1 tri), quad (2 tris sharing an edge), 2 unused verts
  const pos = new Float32Array([
    0,0,0, 1,0,0, 0,1,0,          // 0-2 tri A
    5,0,0, 6,0,0, 6,1,0, 5,1,0,   // 3-6 quad
    9,9,9, 8,8,8,                  // 7-8 isolated verts
  ]);
  const idx = new Uint16Array([0,1,2, 3,4,5, 3,5,6]);
  const a = analyzeGeometry(pos, idx);
  check('synthetic: isolatedVerts=2', a.isolatedVerts === 2, `got ${a.isolatedVerts}`);
  check('synthetic: isolatedFaces=1', a.isolatedFaces === 1, `got ${a.isolatedFaces}`);
  check('synthetic: components=2', a.components === 2, `got ${a.components}`);
  check('synthetic: smallComponents=2 (<4 tris)', a.smallComponents === 2, `got ${a.smallComponents}`);
  check('synthetic: safeFixes=2 by default (isolated verts only)', a.safeFixes === 2, `got ${a.safeFixes}`);
  check('synthetic: safeFixes=5 with removeSmallComponents (2 + 3 small tris)',
    countSafeFixes(a, { removeSmallComponents: true }) === 5, `got ${countSafeFixes(a, { removeSmallComponents: true })}`);
  const { faceComponent, sizes } = componentOfFace(pos, idx);
  check('synthetic: componentOfFace sizes [2,1] or [1,2]', sizes.slice().sort((x, y) => y - x).join(',') === '2,1', `sizes=${sizes}`);
  check('synthetic: componentOfFace assigns tri A its own id', faceComponent[0] !== faceComponent[1]);
  const cKeep = cleanGeometry(pos, idx); // small comps kept by default
  check('synthetic: default clean keeps small comps (3 tris)', cKeep.after.tris === 3, `tris=${cKeep.after.tris}`);
  check('synthetic: default clean drops 2 isolated verts', cKeep.removed.isolatedVerts === 2, `got ${cKeep.removed.isolatedVerts}`);
  const cDrop = cleanGeometry(pos, idx, { removeSmallComponents: true });
  check('synthetic: removeSmallComponents drops all 3 tris', cDrop.after.tris === 0 && cDrop.removed.smallComponentFaces === 3,
    `tris=${cDrop.after.tris} dropped=${cDrop.removed.smallComponentFaces}`);
}
// 5. UV seams: same welded position, two different UVs.
{
  const pos = new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,0, 1,0,0, 0,1,0]);
  const idx = new Uint16Array([0,1,2, 3,4,5]);
  const uv = new Float32Array([0,0, 1,0, 0,1, 0.5,0.5, 1,0, 0,1]); // vert 3 same pos as 0, different UV
  const a = analyzeGeometry(pos, idx, { uv });
  check('synthetic: uvSeams=1 (one position, two UVs)', a.uvSeams === 1, `got ${a.uvSeams}`);
  const aNoUv = analyzeGeometry(pos, idx);
  check('synthetic: uvSeams=null without uv array', aNoUv.uvSeams === null);
}
// 6. Non-indexed input + empty geometry + recomputeNormals.
{
  const pos = new Float32Array([0,0,0, 1,0,0, 0,1,0]);
  const a = analyzeGeometry(pos, null);
  check('synthetic: non-indexed 1 tri, 0 issues', a.tris === 1 && a.boundaryEdges === 3 && a.duplicateVerts === 0, `tris=${a.tris} boundary=${a.boundaryEdges}`);
  const c = cleanGeometry(pos, null);
  check('synthetic: non-indexed clean outputs indexed 1 tri', c.after.tris === 1 && c.indices.length === 3);
  const empty = analyzeGeometry(new Float32Array(0), new Uint16Array(0));
  check('synthetic: empty geometry = all zeros', empty.verts === 0 && empty.tris === 0 && empty.clean === true);
  check('synthetic: empty geometry has 0 safe fixes', empty.safeFixes === 0);
  const n = recomputeNormals(pos, new Uint16Array([0, 1, 2]));
  check('synthetic: recomputeNormals +Z for XY tri', Math.abs(n[2] - 1) < 1e-6 && Math.abs(n[0]) < 1e-6, `n=[${n[0].toFixed(3)},${n[1].toFixed(3)},${n[2].toFixed(3)}]`);
}
// 7. Clean plan rows (Round 3: duplicates INFO, boundary edges not fixable).
{
  const a = analyzeGeometry(new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,0]), new Uint16Array([0,1,2, 3,1,2]));
  const plan = buildCleanPlan(a);
  check('synthetic: plan has 10 rows', plan.length === 10, `got ${plan.length}`);
  check('synthetic: plan flags non-manifold as not fixable', plan.find((r) => r.id === 'nonManifold').fixable === false);
  check('synthetic: plan flags duplicates as NOT fixable (INFO, never welded)', plan.find((r) => r.id === 'duplicates').fixable === false);
  check('synthetic: plan duplicates row counts 1 duplicate position', plan.find((r) => r.id === 'duplicates').count === 1);
  check('synthetic: plan has boundaryEdges row (not openEdges), not fixable',
    plan.some((r) => r.id === 'boundaryEdges' && r.fixable === false) && !plan.some((r) => r.id === 'openEdges'));
  check('synthetic: plan boundaryEdges=0 (shared edge is internal after weld)', plan.find((r) => r.id === 'boundaryEdges').count === 0);
}
// 8. Safe-fix counting rules + boundary-vs-open divergence, in one place.
{
  // Two tris sharing an edge via duplicated verts: raw open = 6, boundary = 4.
  const pos = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,0, 1,0,0, 1,1,0, 0,1,0]);
  const idx = new Uint16Array([0,1,2, 4,6,7]);
  const a = analyzeGeometry(pos, idx);
  check('rules: openEdges(raw) 6 != boundaryEdges 4 on seam-split mesh',
    a.openEdges === 6 && a.boundaryEdges === 4, `open=${a.openEdges} boundary=${a.boundaryEdges}`);
  check('rules: duplicates never count as safe fixes', countSafeFixes({ duplicateVerts: 12647 }) === 0);
  check('rules: boundary edges never count as safe fixes', countSafeFixes({ boundaryEdges: 9 }) === 0);
  check('rules: non-manifold never counts as safe fix', countSafeFixes({ nonManifoldEdges: 3 }) === 0);
  check('rules: degenerate + zero-area + isolated verts DO count',
    countSafeFixes({ degenerateFaces: 2, zeroAreaFaces: 1, isolatedVerts: 4 }) === 7);
  check('rules: small-component tris count ONLY with removeSmallComponents',
    countSafeFixes({ smallComponentTris: 3 }) === 0
    && countSafeFixes({ smallComponentTris: 3 }, { removeSmallComponents: true }) === 3);
}

// ================= real nv2 files (read-only) =================
console.log('--- real nv2 ---');
const EXPECT = {
  // dup = duplicate positions (INFO, never welded). open = raw-index open
  // edges (Analyzer's definition, comparison only). boundary = welded-
  // topology boundary edges (Cleaner's definition) — 0 on every nv2 file.
  // comps/small are welded-topology now (old raw-index values 1,249 / 360
  // were seam artifacts). safeFixes = 0 on every file, so Apply is
  // disabled even for the static file; the rigged file is analyze-only.
  'nhanvat2_1.glb': { size: 2438360, verts: 37613, tris: 50000, dup: 12647, degen: 0, zero: 0, nonman: 0, open: 23072, boundary: 0, isoV: 0, isoF: 0, comps: 1, small: 0, uvSeams: 10229, hasSkin: false,
    after: { verts: 37613, tris: 50000, dup: 12647, boundary: 0, comps: 1 } },
  'nhanvat2_Rigged.glb': { size: 3198116, verts: 37637, tris: 50000, dup: 12671, degen: 0, zero: 0, nonman: 0, open: 23072, boundary: 0, isoV: 0, isoF: 0, comps: 1, small: 0, uvSeams: 10229, hasSkin: true,
    after: { verts: 37637, tris: 50000, dup: 12671, boundary: 0, comps: 1 } },
  'nhanvat2_NeckFix.glb': { size: 2519632, verts: 39753, tris: 52016, dup: 13777, degen: 0, zero: 0, nonman: 0, open: 25184, boundary: 0, isoV: 0, isoF: 0, comps: 3, small: 0, uvSeams: 10229, hasSkin: false,
    after: { verts: 39753, tris: 52016, dup: 13777, boundary: 0, comps: 3 } },
};
const results = {};
for (const [file, exp] of Object.entries(EXPECT)) {
  const full = path.join(NV2, file);
  const buf = fs.readFileSync(full);
  const md5 = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
  console.log(`\n=== ${file} (${buf.length} B, md5 ${md5}…) ===`);
  check(`${file}: size matches`, buf.length === exp.size, `${buf.length} B`);
  const prims = readPrims(full);
  const hasSkin = fileHasSkin(full);
  const befores = prims.map((p) => analyzeGeometry(p.pos, p.idx, p.uv ? { uv: p.uv } : {}));
  const before = sumReports(befores);
  const cleaned = prims.map((p) => cleanGeometry(p.pos, p.idx, p.uv ? { uv: p.uv } : {}));
  const after = sumReports(cleaned.map((c) => c.after));
  const removed = {
    duplicateVerts: cleaned.reduce((s, c) => s + c.removed.duplicateVerts, 0),
    degenerateFaces: cleaned.reduce((s, c) => s + c.removed.degenerateFaces, 0),
    zeroAreaFaces: cleaned.reduce((s, c) => s + c.removed.zeroAreaFaces, 0),
    isolatedVerts: cleaned.reduce((s, c) => s + c.removed.isolatedVerts, 0),
  };
  console.log(`  before: verts=${before.verts} tris=${before.tris} dup(INFO)=${before.duplicateVerts} degen=${before.degenerateFaces} zero=${before.zeroAreaFaces} nonman=${before.nonManifoldEdges} open(raw)=${before.openEdges} boundary=${before.boundaryEdges} isoV=${before.isolatedVerts} isoF=${before.isolatedFaces} comps=${before.components} small=${before.smallComponents} uvSeams=${before.uvSeams} safeFixes=${before.safeFixes} hasSkin=${hasSkin}`);
  console.log(`  after:  verts=${after.verts} tris=${after.tris} dup=${after.duplicateVerts} degen=${after.degenerateFaces} zero=${after.zeroAreaFaces} nonman=${after.nonManifoldEdges} open(raw)=${after.openEdges} boundary=${after.boundaryEdges} isoV=${after.isolatedVerts} comps=${after.components} small=${after.smallComponents} safeFixes=${after.safeFixes}`);
  console.log(`  removed: dupVerts=${removed.duplicateVerts} degen=${removed.degenerateFaces} zero=${removed.zeroAreaFaces} isoV=${removed.isolatedVerts}`);
  check(`${file}: verts=${exp.verts}`, before.verts === exp.verts, `got ${before.verts}`);
  check(`${file}: tris=${exp.tris}`, before.tris === exp.tris, `got ${before.tris}`);
  check(`${file}: duplicateVerts(INFO)=${exp.dup}`, before.duplicateVerts === exp.dup, `got ${before.duplicateVerts}`);
  check(`${file}: degenerate=${exp.degen} zeroArea=${exp.zero}`, before.degenerateFaces === exp.degen && before.zeroAreaFaces === exp.zero,
    `degen=${before.degenerateFaces} zero=${before.zeroAreaFaces}`);
  check(`${file}: nonManifold=${exp.nonman}`, before.nonManifoldEdges === exp.nonman, `got ${before.nonManifoldEdges}`);
  check(`${file}: openEdges(raw, Analyzer)=${exp.open}`, before.openEdges === exp.open, `got ${before.openEdges}`);
  check(`${file}: boundaryEdges(Cleaner)=${exp.boundary}`, before.boundaryEdges === exp.boundary, `got ${before.boundaryEdges}`);
  check(`${file}: boundary(0) != open(raw) — two definitions differ, as on the real tool`, before.boundaryEdges === 0 && before.openEdges > 0,
    `boundary=${before.boundaryEdges} open=${before.openEdges}`);
  check(`${file}: isolatedVerts=${exp.isoV} isolatedFaces=${exp.isoF}`, before.isolatedVerts === exp.isoV && before.isolatedFaces === exp.isoF,
    `isoV=${before.isolatedVerts} isoF=${before.isolatedFaces}`);
  check(`${file}: components(welded)=${exp.comps}`, before.components === exp.comps, `got ${before.components}`);
  check(`${file}: smallComponents(welded)=${exp.small}`, before.smallComponents === exp.small, `got ${before.smallComponents}`);
  check(`${file}: uvSeams=${exp.uvSeams}`, before.uvSeams === exp.uvSeams, `got ${before.uvSeams}`);
  check(`${file}: safeFixes=0 (Apply disabled even for static file)`, before.safeFixes === 0, `got ${before.safeFixes}`);
  check(`${file}: hasSkin=${exp.hasSkin}`, hasSkin === exp.hasSkin, `got ${hasSkin}`);
  if (exp.hasSkin) {
    check(`${file}: rigged file is analyze-only (hasSkin + 0 safe fixes)`, hasSkin && before.safeFixes === 0);
  }
  check(`${file}: cleaning does NOT weld duplicates (after dup still ${exp.after.dup})`, after.duplicateVerts === exp.after.dup, `got ${after.duplicateVerts}`);
  check(`${file}: cleaning removes 0 duplicate verts`, removed.duplicateVerts === 0, `got ${removed.duplicateVerts}`);
  check(`${file}: boundaryEdges stay ${exp.after.boundary}`, after.boundaryEdges === exp.after.boundary, `got ${after.boundaryEdges}`);
  check(`${file}: after verts=${exp.after.verts} tris=${exp.after.tris}`, after.verts === exp.after.verts && after.tris === exp.after.tris,
    `verts=${after.verts} tris=${after.tris}`);
  check(`${file}: after components=${exp.after.comps}`, after.components === exp.after.comps, `got ${after.components}`);
  check(`${file}: cleaning keeps every triangle (no face loss)`, after.tris === before.tris, `before=${before.tris} after=${after.tris}`);
  results[file] = { size: buf.length, md5, prims: prims.length, hasSkin, before, after, removed };
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(),
  note: 'Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). Per-primitive LOCAL geometry, weld tolerance 1e-4 m. ROUND 3: boundaryEdges = welded-topology edges used by 1 face (Cleaner definition); openEdges = raw-index count (Analyzer definition, comparison only). Duplicate positions are INFO (UV/normal seams) and are NEVER welded. Cleaning = drop degenerate/zero-area faces + drop isolated verts; small components kept by default. Safe fixes = 0 on all 3 nv2 files; the rigged file (hasSkin) is analyze-only in the browser app.',
  results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
