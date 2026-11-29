// test-lod.js — test js/lod.js (pure edge-collapse decimation).
// 1) Synthetic unit tests (cube, grid, non-indexed, degenerate, attributes,
//    determinism, winding, size estimate, level suggestions).
// 2) REAL nv2 files in ~/workspace/nhanvat23 (READ-ONLY, never copied into
//    the repo): decimate every primitive of each GLB to 50/25/10% and assert
//    total triangles land within +/-5 percentage points of the target
//    fraction of the file's total triangles (nv2_1: 50,000 tris).
//    Rigged files (nhanvat2_Rigged.glb) are ACCEPTED like static files —
//    LOD levels from geometry, with the clone rigged warning asserted.
// Writes test/test-lod.json. Run: node test/test-lod.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decimate, generateLODs, suggestLevels, estimateGLBSize, formatBytes, DEFAULT_LEVELS } from '../js/lod.js';
import { detectSkinnedGLTF, isSkinnedStats, hasSkinAttributes, LOD_RIGGED_WARNING } from '../js/skinned.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-lod.json');
const FILES = {
  file1: { path: 'nhanvat2_1.glb', totalTris: 50000 },
  file2: { path: 'nhanvat2_Rigged.glb', totalTris: 50000 },
  file3: { path: 'nhanvat2_NeckFix.glb', totalTris: 52016 },
};
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function noDegenerate(indices) {
  for (let t = 0; t < indices.length; t += 3) {
    if (indices[t] === indices[t + 1] || indices[t + 1] === indices[t + 2] || indices[t + 2] === indices[t]) return false;
  }
  return true;
}
function indicesInRange(indices, verts) {
  for (const i of indices) if (i < 0 || i >= verts) return false;
  return true;
}

// ---------- synthetic geometry ----------
function makeCube() {
  const positions = new Float32Array([
    -1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1,
    -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
  ]);
  const indices = new Uint32Array([
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2,
    2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
  ]);
  return { positions, indices };
}
function makeGrid(n = 20) {
  // (n+1)x(n+1) verts on z=0, CCW winding (normal +z), 2*n*n triangles.
  const verts = (n + 1) * (n + 1);
  const positions = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const normal = new Float32Array(verts * 3);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const v = j * (n + 1) + i;
    positions[v * 3] = i / n; positions[v * 3 + 1] = j / n; positions[v * 3 + 2] = 0;
    uv[v * 2] = i / n; uv[v * 2 + 1] = j / n;
    normal[v * 3 + 2] = 1;
  }
  const indices = new Uint32Array(n * n * 6);
  let k = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    indices[k++] = a; indices[k++] = b; indices[k++] = d;
    indices[k++] = a; indices[k++] = d; indices[k++] = c;
  }
  return { positions, indices, uv, normal };
}

console.log('=== synthetic unit tests ===');
{
  const { positions, indices } = makeCube();
  const d = decimate(positions, indices, 6);
  check('cube: 12 -> <=6 tris', d.triangles <= 6 && d.triangles >= 4, `${d.triangles} tris, ${d.vertices} verts`);
  check('cube: no degenerate tris, indices in range',
    noDegenerate(d.indices) && indicesInRange(d.indices, d.vertices));
  check('cube: collapsed > 0', d.collapsed > 0, `${d.collapsed} collapses`);
}
{
  const g = makeGrid(20); // 800 tris
  const levels = generateLODs(g.positions, g.indices, DEFAULT_LEVELS, {
    attributes: { normal: { array: g.normal, itemSize: 3 }, uv: { array: g.uv, itemSize: 2 } },
  });
  check('grid: 3 levels named LOD1/2/3',
    levels.map((l) => l.name).join(',') === 'LOD1,LOD2,LOD3');
  for (const lv of levels) {
    const pct = 100 * (lv.triangles / 800);
    const want = 100 * lv.keep;
    check(`grid ${lv.name}: ${lv.triangles} tris = ${pct.toFixed(1)}% (target ${want}%, +/-5pp)`,
      Math.abs(pct - want) <= 5, `kept ${lv.keptFraction.toFixed(3)}`);
    check(`grid ${lv.name}: clean output (no degenerate, indices in range)`,
      noDegenerate(lv.indices) && indicesInRange(lv.indices, lv.vertices));
    check(`grid ${lv.name}: attributes carried (normal ${lv.attributes.normal.array.length} = verts*3, uv ${lv.attributes.uv.array.length} = verts*2)`,
      lv.attributes.normal.array.length === lv.vertices * 3 && lv.attributes.uv.array.length === lv.vertices * 2);
    check(`grid ${lv.name}: size estimate positive and smaller than original estimate`,
      lv.estimatedBytes > 0 && lv.estimatedBytes < estimateGLBSize({ triangles: 800, vertices: 441, hasNormals: true, hasUVs: true }),
      formatBytes(lv.estimatedBytes));
  }
  // Winding preserved: flat grid, CCW -> every output triangle still has
  // positive signed area in XY (normal +z).
  const lv = levels[0];
  let windingOk = true;
  for (let t = 0; t < lv.indices.length; t += 3) {
    const ax = lv.positions[lv.indices[t] * 3], ay = lv.positions[lv.indices[t] * 3 + 1];
    const bx = lv.positions[lv.indices[t + 1] * 3], by = lv.positions[lv.indices[t + 1] * 3 + 1];
    const cx = lv.positions[lv.indices[t + 2] * 3], cy = lv.positions[lv.indices[t + 2] * 3 + 1];
    if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) <= 0) { windingOk = false; break; }
  }
  check('grid LOD1: winding preserved (all tris still CCW / +z)', windingOk);
  // Attribute values are carried from real source vertices (uv pairs exist in input).
  const inUv = new Set();
  for (let i = 0; i < g.uv.length; i += 2) inUv.add(`${g.uv[i]},${g.uv[i + 1]}`);
  let uvOk = true;
  for (let i = 0; i < lv.attributes.uv.array.length; i += 2) {
    if (!inUv.has(`${lv.attributes.uv.array[i]},${lv.attributes.uv.array[i + 1]}`)) { uvOk = false; break; }
  }
  check('grid LOD1: uv values are carried source values (no invented data)', uvOk);
  // Determinism: same input twice -> identical output.
  const d1 = decimate(g.positions, g.indices, 200);
  const d2 = decimate(g.positions, g.indices, 200);
  check('grid: deterministic (same tris + same positions twice)',
    d1.triangles === d2.triangles && d1.positions.length === d2.positions.length &&
    d1.positions.every((v, i) => v === d2.positions[i]), `${d1.triangles} tris`);
}
{
  // Non-indexed input: 2 triangles, 6 verts.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const d = decimate(positions, null, 1);
  check('non-indexed: 2 tris -> 1 tri', d.triangles === 1, `${d.triangles} tris`);
  check('non-indexed: clean output', noDegenerate(d.indices) && indicesInRange(d.indices, d.vertices));
}
{
  const g = makeGrid(4); // 32 tris
  const d = decimate(g.positions, g.indices, 1000); // target above current
  check('target >= current: copy unchanged (32 tris)', d.triangles === 32, `${d.triangles} tris`);
  check('target >= current: positions equal', d.positions.length === g.positions.length &&
    d.positions.every((v, i) => v === g.positions[i]));
}
{
  // Degenerate input: one dead triangle (repeated index) + one good one.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
  const indices = new Uint32Array([0, 0, 1, 0, 1, 2]);
  const d = decimate(positions, indices, 1);
  check('degenerate input: no crash, output clean', d.triangles <= 1 && noDegenerate(d.indices),
    `${d.triangles} tris`);
}
{
  const d = decimate(new Float32Array(0), new Uint32Array(0), 10);
  check('empty input: 0 tris, no crash', d.triangles === 0 && d.vertices === 0);
}
{
  const a = estimateGLBSize({ triangles: 50000, vertices: 37613, hasNormals: true, hasUVs: true });
  const b = estimateGLBSize({ triangles: 25000, vertices: 20000, hasNormals: true, hasUVs: true });
  const c = estimateGLBSize({ triangles: 5000, vertices: 4000, hasNormals: true, hasUVs: true, hasSkin: true });
  check('estimateGLBSize: positive and monotonic in tris/verts', a > b && b > 0 && c > 0,
    `${formatBytes(a)} > ${formatBytes(b)}; skinned 5k = ${formatBytes(c)}`);
  check('formatBytes: 2438360 -> 2.44 MB', formatBytes(2438360) === '2.44 MB', formatBytes(2438360));
  const big = suggestLevels({ triangles: 50000, sizeBytes: 2438360 });
  check('suggestLevels(50k tris): 50/25/10',
    big.map((l) => l.keep).join(',') === '0.5,0.25,0.1');
  const small = suggestLevels({ triangles: 1000 });
  check('suggestLevels(1k tris): gentler keeps (LOD1 70%)',
    small[0].keep === 0.7 && small[2].keep === 0.3, small.map((l) => l.keep).join(','));
}

// Rigged files are ACCEPTED (user decision 2026-11-29): LOD levels are
// generated from the mesh geometry exactly like a static file, with a
// clone warning that skin weights + skeleton binding are NOT kept in
// the exported (static) GLB. This deliberately goes beyond the real
// 3DLabTools LOD Generator, which REFUSES skinned meshes.
console.log('=== skinned-file detection + rigged warning ===');
{
  check('detectSkinnedGLTF: {} -> not skinned', detectSkinnedGLTF({}).isSkinned === false);
  const s1 = detectSkinnedGLTF({ skins: [{ joints: [0, 1, 2] }] });
  check('detectSkinnedGLTF: skins array -> skinned, 1 skin / 3 joints',
    s1.isSkinned === true && s1.skinCount === 1 && s1.jointCount === 3, s1.reasons.join(', '));
  const s2 = detectSkinnedGLTF({ nodes: [{ name: 'a', skin: 0 }] });
  check('detectSkinnedGLTF: node with skin -> skinned', s2.isSkinned === true && s2.skinnedNodeCount === 1);
  const s3 = detectSkinnedGLTF({ meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }] });
  check('detectSkinnedGLTF: prim with JOINTS_0 -> skinned', s3.isSkinned === true && s3.skinnedPrimitiveCount === 1);
  check('detectSkinnedGLTF: animations alone do NOT make a file skinned',
    detectSkinnedGLTF({ animations: [{ name: 'walk' }] }).isSkinned === false);
  check('isSkinnedStats: skinnedMeshes/jointCount',
    isSkinnedStats({ skinnedMeshes: 1, jointCount: 21 }) === true &&
    isSkinnedStats({ skinnedMeshes: 0, jointCount: 0 }) === false);
  check('hasSkinAttributes: skinIndex/skinWeight',
    hasSkinAttributes({ skinIndex: {}, skinWeight: {} }) === true &&
    hasSkinAttributes({ normal: {} }) === false);
  check('LOD_RIGGED_WARNING: exact clone wording (geometry only, skin NOT kept, static GLB export)',
    LOD_RIGGED_WARNING === 'Mô hình đã rig (skinned): LOD Generator chỉ xử lý hình học. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.');
  // generateLODs accepts skinned input: a grid WITH skin attributes
  // still decimates (the refusal that existed briefly in round 3 is gone).
  const g = makeGrid(20);
  const skinLevels = generateLODs(g.positions, g.indices, [{ name: 'LOD1', keep: 0.5 }], {
    attributes: {
      normal: { array: g.normal, itemSize: 3 },
      uv: { array: g.uv, itemSize: 2 },
      skinIndex: { array: new Uint16Array(g.positions.length / 3 * 4), itemSize: 4 },
      skinWeight: { array: new Float32Array(g.positions.length / 3 * 4).fill(1), itemSize: 4 },
    },
  });
  check('generateLODs: skinned input ACCEPTED (no throw, 800 -> ~400 tris)',
    skinLevels[0].triangles >= 350 && skinLevels[0].triangles <= 450, `${skinLevels[0].triangles} tris`);
}

// ---------- minimal GLB reader (pattern from test-nv2.js, inline) ----------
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
function readRaw(gltf, idx) {
  // Raw typed array (keeps the source component type for skin attributes).
  const acc = gltf.json.accessors[idx];
  const bv = gltf.json.bufferViews[acc.bufferView];
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const n = NCOMP[acc.type];
  const stride = bv.byteStride || n * COMP[acc.componentType];
  let Arr, read;
  if (acc.componentType === 5126) { Arr = Float32Array; read = (o) => gltf.bin.readFloatLE(o); }
  else if (acc.componentType === 5123) { Arr = Uint16Array; read = (o) => gltf.bin.readUInt16LE(o); }
  else if (acc.componentType === 5125) { Arr = Uint32Array; read = (o) => gltf.bin.readUInt32LE(o); }
  else if (acc.componentType === 5121) { Arr = Uint8Array; read = (o) => gltf.bin.readUInt8(o); }
  else { Arr = Int16Array; read = (o) => gltf.bin.readInt16LE(o); }
  const out = new Arr(acc.count * n);
  for (let i = 0; i < acc.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = read(base + i * stride + k * COMP[acc.componentType]);
  return { array: out, itemSize: n };
}

// ---------- real nv2 files ----------
console.log('\n=== real nv2 GLBs (read-only) ===');
const results = {};
for (const [key, spec] of Object.entries(FILES)) {
  const full = path.join(NV2, spec.path);
  const gltf = parseGLB(full);
  const prims = [];
  let totalTris = 0, totalVerts = 0;
  for (const mesh of gltf.json.meshes || []) {
    for (const prim of mesh.primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      const tris = Math.round((idx ? idx.count : pos.count) / 3);
      totalTris += tris; totalVerts += pos.count;
      const attributes = {};
      if (prim.attributes.NORMAL !== undefined) {
        const r = readRaw(gltf, prim.attributes.NORMAL);
        attributes.normal = { array: r.array, itemSize: 3 };
      }
      if (prim.attributes.TEXCOORD_0 !== undefined) {
        const r = readRaw(gltf, prim.attributes.TEXCOORD_0);
        attributes.uv = { array: r.array, itemSize: 2 };
      }
      if (prim.attributes.JOINTS_0 !== undefined) {
        const r = readRaw(gltf, prim.attributes.JOINTS_0);
        attributes.skinIndex = { array: r.array, itemSize: 4 };
      }
      if (prim.attributes.WEIGHTS_0 !== undefined) {
        const r = readRaw(gltf, prim.attributes.WEIGHTS_0);
        attributes.skinWeight = { array: r.array, itemSize: 4 };
      }
      prims.push({
        positions: Float32Array.from(pos.data),
        indices: idx ? Uint32Array.from(idx.data) : null,
        attributes, tris, verts: pos.count,
        hasSkin: !!attributes.skinIndex,
      });
    }
  }
  check(`${key} ${spec.path}: total tris matches expected`, totalTris === spec.totalTris,
    `${totalTris} tris, ${totalVerts} verts, ${prims.length} prim(s)`);
  const skin = detectSkinnedGLTF(gltf.json);
  if (skin.isSkinned) {
    check(`${key} ${spec.path}: rigged file detected (skins=${skin.skinCount}, joints=${skin.jointCount})`,
      skin.skinCount === 1 && skin.jointCount === 21, skin.reasons.join(', '));
  } else {
    check(`${key} ${spec.path}: static file (no skins/joints)`,
      skin.skinCount === 0 && skin.jointCount === 0);
  }
  const entry = { file: spec.path, totalTris, totalVerts, prims: prims.length, levels: {} };
  const t0 = Date.now();
  const perLevel = DEFAULT_LEVELS.map((lv) => ({ ...lv, tris: 0, verts: 0, bytes: 0 }));
  for (const p of prims) {
    const levels = generateLODs(p.positions, p.indices, DEFAULT_LEVELS, { attributes: p.attributes });
    levels.forEach((lv, i) => {
      perLevel[i].tris += lv.triangles;
      perLevel[i].verts += lv.vertices;
      perLevel[i].bytes += lv.estimatedBytes;
      // Attribute arrays stay consistent with the decimated vertex count.
      check(`${key} ${spec.path} ${lv.name} prim: normal/uv length matches verts`,
        (!lv.attributes.normal || lv.attributes.normal.array.length === lv.vertices * 3) &&
        (!lv.attributes.uv || lv.attributes.uv.array.length === lv.vertices * 2) &&
        (!lv.attributes.skinIndex || lv.attributes.skinIndex.array.length === lv.vertices * 4) &&
        (!lv.attributes.skinWeight || lv.attributes.skinWeight.array.length === lv.vertices * 4));
    });
  }
  const ms = Date.now() - t0;
  for (const lv of perLevel) {
    const pct = 100 * (lv.tris / totalTris);
    const want = 100 * lv.keep;
    check(`${key} ${spec.path} ${lv.name}: ${lv.tris} tris = ${pct.toFixed(2)}% of ${totalTris} (target ${want}%, +/-5pp)`,
      Math.abs(pct - want) <= 5, `${lv.verts} verts, est ${formatBytes(lv.bytes)}`);
    entry.levels[lv.name] = { keep: lv.keep, tris: lv.tris, pct: +pct.toFixed(2), verts: lv.verts, estBytes: lv.bytes };
  }
  entry.ms = ms;
  if (skin.isSkinned) {
    // Rigged file ACCEPTED (user decision 2026-11-29): the level checks
    // above already ran on its skinned prims — no refusal anywhere.
    const [l1, l2, l3] = perLevel;
    check(`${key} ${spec.path}: rigged file ACCEPTED — LOD totals ~25,000 / 12,500 / 5,000 tris`,
      Math.abs(l1.tris - 25000) <= 2500 && Math.abs(l2.tris - 12500) <= 2500 && Math.abs(l3.tris - 5000) <= 2500,
      `got ${l1.tris} / ${l2.tris} / ${l3.tris}`);
    entry.rigged = { accepted: true, skins: skin.skinCount, joints: skin.jointCount, warning: LOD_RIGGED_WARNING };
  }
  console.log(`  ${key}: LOD generation took ${ms} ms for ${prims.length} prim(s)`);
  results[key] = entry;
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). LOD levels are decimated from the original per primitive; totals are summed across primitives. Tolerance: +/-5 percentage points of the file total triangles. Rigged files (nhanvat2_Rigged.glb: 1 skin / 21 joints) are ACCEPTED: LOD levels are generated from geometry like a static file, with the clone warning that skin weights + skeleton binding are NOT kept in the exported (static) GLB. This deliberately goes beyond the real 3DLabTools LOD Generator, which refuses skinned meshes.',
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
