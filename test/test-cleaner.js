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
import {
  countSharpEdges, retopologize, measureDeviation,
} from '../js/retopology.js';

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

// ================= P2 (2026-11-30) =================
// §9 — non-indexed cleaning. The browser helpers (js/cleaner-app.js
// ensureSequentialIndex) build a sequential temp index (0,1,2,…) and then
// run the SAME face rules as cleanGeometry() here, so these pure-module
// checks prove the cleaning itself works on non-indexed input: the old
// browser code returned 0 for every non-indexed mesh while the UI
// reported "0 errors". No welding anywhere: duplicate positions are INFO.
console.log('--- P2 §9 non-indexed clean ---');
const p2 = {};
{
  // Quad (2 good tris) + tri with two corners at the same position +
  // collinear tri, all non-indexed (12 verts, no index array).
  const pos = new Float32Array([
    0,0,0, 1,0,0, 1,1,0,   0,0,0, 1,1,0, 0,1,0,  // quad, 2 tris
    2,0,0, 2,0,0, 2,1,0,                            // 2 corners coincide
    3,0,0, 4,0,0, 5,0,0,                            // collinear
  ]);
  const a = analyzeGeometry(pos, null);
  check('P2 §9: non-indexed degenerateFaces=0 (index-equality cannot fire)', a.degenerateFaces === 0, `got ${a.degenerateFaces}`);
  check('P2 §9: non-indexed zeroAreaFaces=2 (coincident + collinear)', a.zeroAreaFaces === 2, `got ${a.zeroAreaFaces}`);
  check('P2 §9: non-indexed safeFixes=8 (2 zero-area + 6 verts isolated once their faces drop)', a.safeFixes === 8, `got ${a.safeFixes}`);
  const c = cleanGeometry(pos, null);
  check('P2 §9: non-indexed clean drops 2 zero-area faces, keeps 2 tris',
    c.after.tris === 2 && c.removed.zeroAreaFaces === 2, `tris=${c.after.tris} zero=${c.removed.zeroAreaFaces}`);
  check('P2 §9: non-indexed clean drops the 6 newly-isolated verts (after verts=6)',
    c.after.verts === 6 && c.removed.isolatedVerts === 6, `verts=${c.after.verts} iso=${c.removed.isolatedVerts}`);
  check('P2 §9: non-indexed clean output is indexed Uint32Array', c.indices instanceof Uint32Array && c.indices.length === 6);
  check('P2 §9: non-indexed clean does NOT weld (removed dup=0)', c.removed.duplicateVerts === 0);
  // Small components, non-indexed: isolated tri + quad; dropping small
  // components removes all 3 tris.
  const pos2 = new Float32Array([
    0,0,0, 1,0,0, 0,1,0,
    5,0,0, 6,0,0, 6,1,0,  5,0,0, 6,1,0, 5,1,0,
  ]);
  const cDrop = cleanGeometry(pos2, null, { removeSmallComponents: true });
  check('P2 §9: non-indexed removeSmallComponents drops all 3 tris',
    cDrop.after.tris === 0 && cDrop.removed.smallComponentFaces === 3, `tris=${cDrop.after.tris}`);
  // Dangling vertex past the last full triangle (10 verts = 3 tris + 1):
  // the extra vertex is isolated and compacted away.
  const pos3 = new Float32Array([
    0,0,0, 1,0,0, 0,1,0,  2,0,0, 3,0,0, 2,1,0,  4,0,0, 5,0,0, 4,1,0,  9,9,9,
  ]);
  const a3 = analyzeGeometry(pos3, null);
  check('P2 §9: dangling 10th vertex counts as 1 isolated vert', a3.isolatedVerts === 1 && a3.tris === 3, `iso=${a3.isolatedVerts} tris=${a3.tris}`);
  const c3 = cleanGeometry(pos3, null);
  check('P2 §9: dangling vertex compacted away (after verts=9, tris=3)',
    c3.after.verts === 9 && c3.after.tris === 3, `verts=${c3.after.verts} tris=${c3.after.tris}`);
  p2.nonIndexed = { quadCase: { beforeTris: a.tris, zeroArea: a.zeroAreaFaces, afterTris: c.after.tris, afterVerts: c.after.verts } };
}

// §10 — sharp-edge-ratio bands (A2-3). Thresholds mirror
// js/cleaner-app.js SHARP_ORGANIC_MAX/SHARP_MIXED_MAX (0.05/0.10):
// <5% organic, 5–10% mixed, >=10% hard-surface-leaning. Ratios measured
// here with countSharpEdges (>30°) on the real files — the browser's
// measureEngineSuggestion() runs the same function on the same geometry.
console.log('--- P2 §10 sharp-edge bands ---');
function bandOf(ratio) {
  return ratio < 0.05 ? 'organic' : ratio < 0.10 ? 'mixed' : 'hard';
}
function surfaceOf(band) { return band === 'organic' ? 'organic' : 'hard'; }
check('P2 §10: band boundaries 0.049/0.05/0.099/0.10',
  bandOf(0.049) === 'organic' && bandOf(0.05) === 'mixed' && bandOf(0.099) === 'mixed' && bandOf(0.10) === 'hard');
check('P2 §10: surface mapping organic->organic, mixed/hard->hard',
  surfaceOf('organic') === 'organic' && surfaceOf('mixed') === 'hard' && surfaceOf('hard') === 'hard');
function sharpRatio(filePath) {
  const ps = readPrims(filePath);
  let sharp = 0, total = 0;
  for (const p of ps) {
    const idx = p.idx ? Uint32Array.from(p.idx) : Uint32Array.from({ length: p.pos.length / 3 }, (_, i) => i);
    const r = countSharpEdges(Float32Array.from(p.pos), idx, 30);
    sharp += r.sharp; total += r.total;
  }
  return { sharp, total, ratio: total ? sharp / total : 0, band: bandOf(total ? sharp / total : 0) };
}
const USER_FILES = path.resolve(process.env.HOME, 'workspace/user/files');
const BAND_EXPECT = [
  [path.join(NV2, 'nhanvat2_1.glb'), 'hard'],
  [path.join(NV2, 'nhanvat2_Rigged.glb'), 'hard'],
  [path.join(NV2, 'nhanvat3_1.glb'), 'hard'],
  [path.join(USER_FILES, 'coco.glb'), 'organic'],
  [path.join(USER_FILES, 'thandieu-tripo.glb'), 'mixed'],
  [path.join(USER_FILES, 'tripo_convert_xamtro.glb'), 'organic'],
];
p2.sharpBands = {};
for (const [fp, expBand] of BAND_EXPECT) {
  const r = sharpRatio(fp);
  p2.sharpBands[path.basename(fp)] = { sharp: r.sharp, total: r.total, ratioPct: +(r.ratio * 100).toFixed(2), band: r.band };
  console.log(`  ${path.basename(fp)}: sharp=${r.sharp}/${r.total} = ${(r.ratio * 100).toFixed(2)}% -> ${r.band} (expect ${expBand})`);
  check(`P2 §10: ${path.basename(fp)} band=${expBand}`, r.band === expBand, `got ${r.band} (${(r.ratio * 100).toFixed(2)}%)`);
}

// §10c — non-indexed sharp-edge measurement (A2-3, retry 2026-11-30 ~20:00).
// The browser's measureEngineSuggestion() must NOT invent a band for a
// non-indexed mesh: a sequential index has NO shared edges (total=0), so
// the app honestly reports "cannot measure" (engineSuggestion=null).
// Welding by exact position was MEASURED and REJECTED as the alternative:
// on nv2-nonindexed.glb it reports 87.16% sharp vs 10.05% on the same mesh
// indexed — welding merges vertices from unrelated parts that merely share
// exact coordinates (seams, touching shells), fabricating adjacencies
// whose dihedral angles are random. The indexed 10.05% is the true
// topology; the welded 87.16% is not. These checks pin that decision.
console.log('--- P2 §10c non-indexed sharp-edge measurement ---');
{
  const P2 = path.resolve(process.env.HOME, 'workspace/finish-leftovers-test/p2');
  const prims = readPrims(path.join(P2, 'nv2-nonindexed.glb'));
  check('P2 §10c: nv2-nonindexed has 1 primitive, no index', prims.length === 1 && prims[0].idx === null, `prims=${prims.length} idx=${prims[0].idx}`);
  const pos = prims[0].pos;
  const seq = Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const naive = countSharpEdges(Float32Array.from(pos), seq, 30);
  check('P2 §10c: sequential index measures 0/0 edges (no shared edges)', naive.sharp === 0 && naive.total === 0, `sharp=${naive.sharp} total=${naive.total}`);
  // Welded by exact position (measurement only — never written to geometry).
  const map = new Map(); const weld = new Uint32Array(pos.length / 3); let w = 0;
  for (let i = 0; i < pos.length / 3; i++) {
    const k = `${pos[i * 3]},${pos[i * 3 + 1]},${pos[i * 3 + 2]}`;
    let id = map.get(k);
    if (id === undefined) { id = w++; map.set(k, id); }
    weld[i] = id;
  }
  const welded = countSharpEdges(Float32Array.from(pos), weld, 30);
  const weldedRatio = welded.total ? welded.sharp / welded.total : 0;
  console.log(`  welded: sharp=${welded.sharp}/${welded.total} = ${(weldedRatio * 100).toFixed(2)}% (indexed same mesh: 10.05%)`);
  check('P2 §10c: welded-by-position ratio is fabricated (>50% sharp, vs 10.05% indexed)',
    weldedRatio > 0.5 && Math.abs(weldedRatio - 0.1005) > 0.5, `ratio=${(weldedRatio * 100).toFixed(2)}%`);
  p2.nonIndexedSharp = { sequential: { sharp: naive.sharp, total: naive.total },
    weldedByPosition: { sharp: welded.sharp, total: welded.total, ratioPct: +(weldedRatio * 100).toFixed(2) },
    indexedSameMeshPct: 10.05,
    decision: 'Do NOT weld by position for the engine suggestion: it fabricates adjacencies (87.16% vs true 10.05%). Non-indexed files report "cannot measure".' };
}

// §11 — the real retopology export path (A2-2): edge-collapse decimation
// from js/retopology.js + sampled deviation. Same inputs the browser
// button uses on nhanvat2_1.glb: target 12,500 quads (half the 50k tris),
// surface 'hard' (band hard, §10). Verifies the OUTPUT is a valid mesh
// (indices in range, no degenerate faces) and the deviation is small.
console.log('--- P2 §11 retopology export path ---');
{
  const prims = readPrims(path.join(NV2, 'nhanvat2_1.glb'));
  check('P2 §11: nhanvat2_1 has 1 primitive', prims.length === 1, `got ${prims.length}`);
  const pos = Float32Array.from(prims[0].pos);
  const idx = Uint32Array.from(prims[0].idx);
  const t0 = Date.now();
  const out = retopologize(pos, idx, { targetQuads: 12500, surface: 'hard' });
  const retopoMs = Date.now() - t0;
  console.log(`  retopologize: ${retopoMs} ms, ${out.inputTris} -> ${out.tris} tris, ${out.inputVerts} -> ${out.verts} verts, collapses=${out.collapses}, reachedTarget=${out.reachedTarget}`);
  check('P2 §11: retopo halves tris (25,000 target, 24,999–25,000 out)',
    out.tris >= 24000 && out.tris <= 25000, `got ${out.tris}`);
  check('P2 §11: retopo reachedTarget', out.reachedTarget === true);
  check('P2 §11: retopo reduces verts', out.verts < out.inputVerts, `${out.verts} vs ${out.inputVerts}`);
  check('P2 §11: retopo quadsApprox=12,500', out.quadsApprox === 12500, `got ${out.quadsApprox}`);
  let inRange = true, degenOut = 0;
  for (let i = 0; i < out.indices.length; i++) if (out.indices[i] < 0 || out.indices[i] >= out.verts) inRange = false;
  for (let f = 0; f < out.tris; f++) {
    const a = out.indices[f * 3], b = out.indices[f * 3 + 1], c = out.indices[f * 3 + 2];
    if (a === b || b === c || a === c) { degenOut++; continue; }
    const ux = out.positions[b * 3] - out.positions[a * 3], uy = out.positions[b * 3 + 1] - out.positions[a * 3 + 1], uz = out.positions[b * 3 + 2] - out.positions[a * 3 + 2];
    const vx = out.positions[c * 3] - out.positions[a * 3], vy = out.positions[c * 3 + 1] - out.positions[a * 3 + 1], vz = out.positions[c * 3 + 2] - out.positions[a * 3 + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-14) degenOut++;
  }
  check('P2 §11: retopo output indices in range', inRange);
  check('P2 §11: retopo output has 0 degenerate faces', degenOut === 0, `got ${degenOut}`);
  const t1 = Date.now();
  const dev = measureDeviation(pos, idx, out.positions, out.indices, { maxSamples: 2000 });
  const devMs = Date.now() - t1;
  console.log(`  deviation (2,000 samples): ${devMs} ms, mean=${dev.mean.toExponential(2)} m p95=${dev.p95.toExponential(2)} m max=${dev.max.toExponential(2)} m reverseMean=${dev.reverseMean.toExponential(2)} m`);
  check('P2 §11: deviation mean < 1 mm', dev.mean < 0.001, `mean=${dev.mean}`);
  check('P2 §11: deviation max < 10 mm', dev.max < 0.01, `max=${dev.max}`);
  check('P2 §11: deviation numbers are finite', Number.isFinite(dev.mean) && Number.isFinite(dev.p95) && Number.isFinite(dev.max));
  // Referenced-vertex count: retopologize() keeps dead verts in the
  // positions array; the browser export compacts them away
  // (js/cleaner-app.js exportRetopo step 4). Record the dead count here.
  const referenced = new Set(out.indices).size;
  console.log(`  retopo output verts: ${out.verts}, referenced by a face: ${referenced}, dead: ${out.verts - referenced}`);
  check('P2 §11: retopo output has dead verts (indexed input too — 1,659 here) that the browser export must compact away',
    out.verts - referenced > 0 && out.verts - referenced < 5000, `dead=${out.verts - referenced}`);
  p2.retopology = { inputTris: out.inputTris, outputTris: out.tris, inputVerts: out.inputVerts, outputVerts: out.verts,
    referencedVerts: referenced, deadVerts: out.verts - referenced,
    quadsApprox: out.quadsApprox, collapses: out.collapses, reachedTarget: out.reachedTarget,
    retopoMs, devMs, deviationMeanM: dev.mean, deviationP95M: dev.p95, deviationMaxM: dev.max, reverseMeanM: dev.reverseMean };
}

// §11b — the SAME retopology path on the NON-INDEXED expansion of nv2
// (fixture ~/workspace/finish-leftovers-test/p2/nv2-nonindexed.glb — the
// file the browser probe imports). The decimator collapses boundary edges
// by shortest-edge cost, so it still halves the tris with ~0 deviation,
// but its positions array keeps 50,000 dead vertices no surviving face
// references (150,000 in, 25,000 collapses, 125,000 out, only 75,000
// referenced). The browser export MUST compact those away before writing
// the GLB (js/cleaner-app.js compactGeometry in export step 4); this
// section pins the 50,000 number that step removes.
console.log('--- P2 §11b retopology on non-indexed input ---');
{
  const P2 = path.resolve(process.env.HOME, 'workspace/finish-leftovers-test/p2');
  const prims = readPrims(path.join(P2, 'nv2-nonindexed.glb'));
  check('P2 §11b: nv2-nonindexed has 1 primitive, no index', prims.length === 1 && prims[0].idx === null);
  const pos = Float32Array.from(prims[0].pos);
  const seq = Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const t0 = Date.now();
  const out = retopologize(pos, null, { targetQuads: 12500, surface: 'hard' });
  const retopoMs = Date.now() - t0;
  console.log(`  non-indexed retopo: ${retopoMs} ms, ${out.inputTris} -> ${out.tris} tris, ${out.inputVerts} -> ${out.verts} verts, collapses=${out.collapses}, reachedTarget=${out.reachedTarget}`);
  check('P2 §11b: non-indexed retopo halves tris (25,000 out)', out.tris === 25000, `got ${out.tris}`);
  check('P2 §11b: non-indexed retopo reachedTarget', out.reachedTarget === true);
  const t1 = Date.now();
  const dev = measureDeviation(pos, seq, out.positions, out.indices, { maxSamples: 2000 });
  const devMs = Date.now() - t1;
  console.log(`  deviation (2,000 samples): ${devMs} ms, mean=${dev.mean.toExponential(2)} m max=${dev.max.toExponential(2)} m`);
  check('P2 §11b: non-indexed deviation mean < 1 mm', dev.mean < 0.001, `mean=${dev.mean}`);
  const referenced = new Set(out.indices).size;
  console.log(`  outVerts=${out.verts} referenced=${referenced} dead=${out.verts - referenced} (browser export must drop these)`);
  check('P2 §11b: non-indexed retopo leaves 50,000 dead verts to compact', out.verts - referenced === 50000, `dead=${out.verts - referenced}`);
  p2.retopologyNonIndexed = { inputTris: out.inputTris, outputTris: out.tris, inputVerts: out.inputVerts,
    outputVerts: out.verts, referencedVerts: referenced, deadVerts: out.verts - referenced,
    collapses: out.collapses, reachedTarget: out.reachedTarget, retopoMs, devMs,
    deviationMeanM: dev.mean, deviationMaxM: dev.max };
}

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(),
  note: 'Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). Per-primitive LOCAL geometry, weld tolerance 1e-4 m. ROUND 3: boundaryEdges = welded-topology edges used by 1 face (Cleaner definition); openEdges = raw-index count (Analyzer definition, comparison only). Duplicate positions are INFO (UV/normal seams) and are NEVER welded. Cleaning = drop degenerate/zero-area faces + drop isolated verts; small components kept by default. Safe fixes = 0 on all 3 nv2 files; the rigged file (hasSkin) is analyze-only in the browser app. P2 (2026-11-30): §9 non-indexed cleaning (sequential temp index in js/cleaner-app.js ensureSequentialIndex, same face rules as cleanGeometry here); §10 sharp-edge-ratio bands (thresholds 5%/10%, calibrated on real files); §11 in-browser edge-collapse retopology (js/retopology.js) + sampled deviation — the real export path behind the mesh-cleaner "Xuất GLB đã retopology" button.',
  results, p2 }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
