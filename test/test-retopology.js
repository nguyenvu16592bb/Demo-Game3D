// test-retopology.js — Node harness for js/retopology.js (Auto Retopology Alpha).
// Tests the pure module with synthetic meshes AND the REAL nv2 files in
// ~/workspace/nhanvat23 (READ-ONLY: no GLB/FBX is copied into the repo).
// Rigged files are ACCEPTED with the real-site warning (js/skinned.js):
// status "Ready to optimize.", Optimize stays enabled.
// The GLB reader below is a minimal inline copy of the pattern in
// test/test-nv2.js (parseGLB + readAccessor + node world transforms).
// Writes test/test-retopology.json with the measured nv2 numbers.
// Run: node test/test-retopology.js   (run twice; counts must match)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { retopologize, measureDeviation, countSharpEdges, targetTrisFromQuads } from '../js/retopology.js';
import { detectRiggedGLTF, detectRiggedModel, retopologyRiggedState, RETOPOLOGY_RIGGED_WARNING, RETOPOLOGY_READY_STATUS } from '../js/skinned.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-retopology.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(`${name} ${detail}`); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
function approx(a, b, tol) { return Math.abs(a - b) <= tol; }

// ---------- minimal GLB reader (pattern from test-nv2.js) ----------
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
function applyMat(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}
function nodeWorlds(gltf) {
  const worlds = new Array(gltf.json.nodes.length);
  const scene = gltf.json.scenes[gltf.json.scene || 0];
  const walk = (ni, parent) => {
    const node = gltf.json.nodes[ni];
    const w = parent ? matMul(parent, nodeLocal(node)) : nodeLocal(node);
    worlds[ni] = w;
    for (const c of node.children || []) walk(c, w);
  };
  for (const ni of scene.nodes) walk(ni, null);
  return worlds;
}
// Merge every primitive of a GLB into ONE world-space positions/indices pair
// (static geometry only — skin weights / bones are intentionally dropped).
function loadGLBStatic(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const meshes = gltf.json.meshes || [];
  const positions = [], indices = [];
  let meshesSeen = 0, primsSeen = 0;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    meshesSeen++;
    for (const prim of meshes[node.mesh].primitives) {
      primsSeen++;
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      const off = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
        positions.push(p[0], p[1], p[2]);
      }
      if (idx) for (let i = 0; i < idx.count; i++) indices.push(off + idx.data[i]);
      else for (let i = 0; i < pos.count; i++) indices.push(off + i);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), meshes: meshesSeen, prims: primsSeen };
}

// ---------- synthetic meshes ----------
// Welded subdivided cube, side 1 m, N subdivisions per edge.
// 12 sharp (90 deg) ridge edges; faces share vertices so dihedral is defined.
function subdividedCube(N = 8) {
  const vmap = new Map();
  const pos = [];
  const idx = [];
  const addV = (x, y, z) => {
    const k = `${x.toFixed(9)},${y.toFixed(9)},${z.toFixed(9)}`;
    if (vmap.has(k)) return vmap.get(k);
    const i = pos.length / 3;
    vmap.set(k, i);
    pos.push(x, y, z);
    return i;
  };
  // 6 faces: [fixedAxis, fixedVal, uAxis, vAxis]
  const faces = [
    [2, 0.5, 0, 1], [2, -0.5, 0, 1],
    [0, 0.5, 2, 1], [0, -0.5, 2, 1],
    [1, 0.5, 0, 2], [1, -0.5, 0, 2],
  ];
  for (const [axis, val, uA, vA] of faces) {
    const grid = [];
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const p = [0, 0, 0];
        p[axis] = val;
        p[uA] = -0.5 + (i / N);
        p[vA] = -0.5 + (j / N);
        grid.push(addV(p[0], p[1], p[2]));
      }
    }
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = grid[j * (N + 1) + i], b = grid[j * (N + 1) + i + 1];
        const c = grid[(j + 1) * (N + 1) + i], d = grid[(j + 1) * (N + 1) + i + 1];
        idx.push(a, b, d, a, d, c);
      }
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}
function checksum(arr) {
  let h = 2166136261;
  for (let i = 0; i < arr.length; i++) {
    h ^= (arr[i] * 1e6) | 0;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

// ---------- pure-module basics ----------
check('targetTrisFromQuads(1000) = 2000', targetTrisFromQuads(1000) === 2000);
check('targetTrisFromQuads(1) = 2', targetTrisFromQuads(1) === 2);

const cube = subdividedCube(8);
check('synthetic cube: 768 tris', cube.indices.length / 3 === 768, `got ${cube.indices.length / 3}`);
const cubeSharp0 = countSharpEdges(cube.positions, cube.indices, 60);
check('synthetic cube: 12 ridge edges are sharp (>60 deg)', cubeSharp0.sharp === 12 * 8, `sharp=${cubeSharp0.sharp} (12 ridges x 8 segments)`);

const cubeOrg = retopologize(cube.positions, cube.indices, { targetQuads: 100, surface: 'organic' });
check('cube organic: reaches target (200 tris)', cubeOrg.tris <= 200 && cubeOrg.tris >= 180, `tris=${cubeOrg.tris}`);
check('cube organic: indices valid, positions finite',
  cubeOrg.indices.every((v) => v >= 0 && v < cubeOrg.verts) &&
  cubeOrg.positions.every((v) => Number.isFinite(v)));
const devCube = measureDeviation(cube.positions, cube.indices, cubeOrg.positions, cubeOrg.indices);
check('cube organic: deviation mean < 5 mm on a 1 m cube', devCube.mean < 0.005, `mean=${(devCube.mean * 1000).toFixed(2)} mm max=${(devCube.max * 1000).toFixed(2)} mm`);
console.log(`  cube organic: ${cube.indices.length / 3} -> ${cubeOrg.tris} tris (${cubeOrg.quadsApprox} quads), dev mean ${(devCube.mean * 1000).toFixed(2)} mm / max ${(devCube.max * 1000).toFixed(2)} mm`);

// ---------- hard vs organic on the sharp-edge cube ----------
const cubeHard = retopologize(cube.positions, cube.indices, { targetQuads: 100, surface: 'hard' });
const sharpOrg = countSharpEdges(cubeOrg.positions, cubeOrg.indices, 60);
const sharpHard = countSharpEdges(cubeHard.positions, cubeHard.indices, 60);
console.log(`  sharp edges (>60 deg) surviving: organic ${sharpOrg.sharp} / hard ${sharpHard.sharp} (input ${cubeSharp0.sharp})`);
check('hard surface preserves MORE sharp edges than organic', sharpHard.sharp > sharpOrg.sharp,
  `hard=${sharpHard.sharp} organic=${sharpOrg.sharp}`);
check('hard surface keeps at least half the ridge segments', sharpHard.sharp >= cubeSharp0.sharp / 2,
  `hard=${sharpHard.sharp} input=${cubeSharp0.sharp}`);
const devCubeHard = measureDeviation(cube.positions, cube.indices, cubeHard.positions, cubeHard.indices);
check('cube hard: deviation mean < 5 mm', devCubeHard.mean < 0.005, `mean=${(devCubeHard.mean * 1000).toFixed(2)} mm`);

// ---------- determinism ----------
const cubeOrg2 = retopologize(cube.positions, cube.indices, { targetQuads: 100, surface: 'organic' });
check('deterministic: same tris + same positions on repeat run',
  cubeOrg2.tris === cubeOrg.tris && checksum(cubeOrg2.positions) === checksum(cubeOrg.positions));

// ---------- edge cases ----------
const noOp = retopologize(cube.positions, cube.indices, { targetQuads: 10000, surface: 'organic' });
check('target above input: no-op, 0 collapses', noOp.tris === 768 && noOp.collapses === 0, `tris=${noOp.tris} collapses=${noOp.collapses}`);
const nonIndexedPos = new Float32Array(cube.indices.length * 3);
for (let i = 0; i < cube.indices.length; i++) {
  const v = cube.indices[i];
  nonIndexedPos[i * 3] = cube.positions[v * 3];
  nonIndexedPos[i * 3 + 1] = cube.positions[v * 3 + 1];
  nonIndexedPos[i * 3 + 2] = cube.positions[v * 3 + 2];
}
const nonIndexed = retopologize(nonIndexedPos, null, { targetQuads: 100, surface: 'organic' });
check('non-indexed input (indices=null) works', nonIndexed.tris <= 200, `tris=${nonIndexed.tris}`);
let threwNI = false;
try { retopologize(cube.positions, null, { targetQuads: 100 }); } catch { threwNI = true; }
check('non-indexed input with vertex count not divisible by 3 throws', threwNI);
let threw = false;
try { retopologize(new Float32Array([0, 0, 0]), new Uint32Array([0, 1, 2])); } catch { threw = true; }
check('invalid input throws (index out of range)', threw);
threw = false;
try { retopologize(new Float32Array([]), new Uint32Array([])); } catch { threw = true; }
check('empty input throws', threw);
const devSame = measureDeviation(cube.positions, cube.indices, cube.positions, cube.indices);
check('deviation of a mesh vs itself is 0', devSame.mean === 0 && devSame.max === 0, `mean=${devSame.mean}`);
check('retopology.js has no three import (pure module)',
  !fs.readFileSync(path.join(ROOT, 'js', 'retopology.js'), 'utf8').includes("from 'three'"));

// ---------- rigged-file warning (real site behaviour, user-confirmed) ----------
// Retopology ACCEPTS rigged files: status "Ready to optimize." + the
// exact warning below; the Optimize button stays enabled. This MATCHES
// the real site (unlike LOD/Texture, where the clone deliberately goes
// beyond the real site's refusal — see js/skinned.js).
check('RETOPOLOGY_RIGGED_WARNING: exact real-site wording',
  RETOPOLOGY_RIGGED_WARNING === 'Phát hiện mô hình có bộ xương hoặc hoạt ảnh. Bản Alpha này chỉ xử lý hình học. Trọng số skin, liên kết bộ xương, morph target và khả năng tương thích hoạt ảnh không được giữ lại.');
check('RETOPOLOGY_READY_STATUS: "Ready to optimize."', RETOPOLOGY_READY_STATUS === 'Ready to optimize.');
{
  const s0 = detectRiggedModel({});
  check('detectRiggedModel: static file -> not rigged, no warning/status',
    s0.isRigged === false && s0.warning === null && s0.status === null);
  const s1 = detectRiggedModel({ skinCount: 1 });
  check('detectRiggedModel: skin -> rigged, exact warning + Ready status',
    s1.isRigged === true && s1.hasSkin === true && s1.warning === RETOPOLOGY_RIGGED_WARNING && s1.status === RETOPOLOGY_READY_STATUS);
  const s2 = detectRiggedModel({ jointCount: 21 });
  check('detectRiggedModel: joints -> rigged (hasSkeleton)',
    s2.isRigged === true && s2.hasSkeleton === true && s2.warning === RETOPOLOGY_RIGGED_WARNING);
  const s3 = detectRiggedModel({ animationCount: 2 });
  check('detectRiggedModel: animations -> rigged (hasAnimation)',
    s3.isRigged === true && s3.hasAnimation === true);
  const g0 = detectRiggedGLTF({});
  check('detectRiggedGLTF: {} -> not rigged', g0.isRigged === false && g0.warning === null);
  const g1 = detectRiggedGLTF({ skins: [{ joints: [0, 1] }], animations: [{ name: 'walk' }] });
  check('detectRiggedGLTF: skins + animations -> rigged, counts kept',
    g1.isRigged === true && g1.skinCount === 1 && g1.jointCount === 2 && g1.animationCount === 1);
  const st = retopologyRiggedState({ skinCount: 1 });
  check('retopologyRiggedState: rigged -> Optimize stays ENABLED + warning',
    st.optimizeEnabled === true && st.warning === RETOPOLOGY_RIGGED_WARNING && st.status === RETOPOLOGY_READY_STATUS);
  const st0 = retopologyRiggedState({});
  check('retopologyRiggedState: static -> Optimize enabled, no warning',
    st0.optimizeEnabled === true && st0.warning === null && st0.status === null);
}

// ---------- REAL nv2 files (read-only) ----------
const NV2_FILES = {
  nv2_1: { path: 'nhanvat2_1.glb', size: 2438360, md5: null, targetQuads: 1000, real: { tris: 50000, bones: 0, rigged: false } },
  nv2_Rigged: { path: 'nhanvat2_Rigged.glb', size: 3198116, md5: '367b160e', targetQuads: 2000, real: { bones: 21, rigged: true } },
  nv2_NeckFix: { path: 'nhanvat2_NeckFix.glb', size: 2519632, md5: '21e451bd', targetQuads: 2000, real: { bones: 0, rigged: false } },
};
const results = {};
for (const [key, spec] of Object.entries(NV2_FILES)) {
  const full = path.join(NV2, spec.path);
  const buf = fs.readFileSync(full);
  const md5 = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
  console.log(`\n=== ${key}: ${spec.path} (${buf.length} B, md5 ${md5}…) ===`);
  check(`${key}: size matches`, buf.length === spec.size, `${buf.length} B`);
  if (spec.md5) check(`${key}: md5 matches`, md5 === spec.md5, md5);
  const t0 = Date.now();
  const mesh = loadGLBStatic(full);
  const loadMs = Date.now() - t0;
  const gltf = parseGLB(full);
  const rig = detectRiggedGLTF(gltf.json);
  check(`${key}: rigged detection matches expectation (rigged=${spec.real.rigged})`,
    rig.isRigged === spec.real.rigged, `skins=${rig.skinCount} joints=${rig.jointCount} anims=${rig.animationCount}`);
  if (spec.real.rigged) {
    check(`${key}: rigged warning is the exact real-site text`, rig.warning === RETOPOLOGY_RIGGED_WARNING);
    check(`${key}: rigged status is "Ready to optimize."`, rig.status === RETOPOLOGY_READY_STATUS);
  } else {
    check(`${key}: static file has no rigged warning`, rig.warning === null && rig.status === null);
  }
  const inTris = mesh.indices.length / 3;
  console.log(`  static geometry: ${mesh.meshes} meshes, ${mesh.prims} prims, ${inTris} tris, ${mesh.positions.length / 3} verts (load ${loadMs} ms)`);
  if (spec.real.tris) check(`${key}: ~50k input tris`, Math.abs(inTris - spec.real.tris) < 2000, `tris=${inTris}`);
  const t1 = Date.now();
  const out = retopologize(mesh.positions, mesh.indices, { targetQuads: spec.targetQuads, surface: 'organic' });
  const ms = Date.now() - t1;
  const dev = measureDeviation(mesh.positions, mesh.indices, out.positions, out.indices);
  console.log(`  organic -> ${out.tris} tris (${out.quadsApprox} quads, target ${spec.targetQuads}), ` +
    `verts ${mesh.positions.length / 3} -> ${out.verts}, collapses ${out.collapses}, ` +
    `dev mean ${(dev.mean * 1000).toFixed(2)} mm / p95 ${(dev.p95 * 1000).toFixed(2)} mm / max ${(dev.max * 1000).toFixed(2)} mm, ${ms} ms`);
  check(`${key}: reaches target quads (tris <= ${spec.targetQuads * 2})`, out.tris <= spec.targetQuads * 2 && out.reachedTarget, `tris=${out.tris}`);
  if (spec.real.rigged) {
    check(`${key}: rigged file ACCEPTED — retopology ran to target, no refusal`,
      out.reachedTarget, `${out.tris} tris, warning shown, Optimize stays enabled`);
  }
  check(`${key}: reduction >= 90%`, out.tris <= inTris * 0.1, `${inTris} -> ${out.tris}`);
  check(`${key}: deviation mean < 5 mm`, dev.mean < 0.005, `mean=${(dev.mean * 1000).toFixed(2)} mm`);
  check(`${key}: deviation max < 100 mm`, dev.max < 0.1, `max=${(dev.max * 1000).toFixed(2)} mm`);
  check(`${key}: output indices valid`, out.indices.every((v) => v >= 0 && v < out.verts));
  results[key] = {
    file: spec.path, size: buf.length, md5,
    inputTris: inTris, inputVerts: mesh.positions.length / 3,
    targetQuads: spec.targetQuads, targetTris: spec.targetQuads * 2,
    outputTris: out.tris, outputQuadsApprox: out.quadsApprox, outputVerts: out.verts,
    collapses: out.collapses, blockedEdges: out.blockedEdges, degenerateRemoved: out.degenerateRemoved,
    reachedTarget: out.reachedTarget, ms,
    deviationMm: { mean: +(dev.mean * 1000).toFixed(3), p95: +(dev.p95 * 1000).toFixed(3), max: +(dev.max * 1000).toFixed(3),
      reverseMean: +(dev.reverseMean * 1000).toFixed(3), reverseMax: +(dev.reverseMax * 1000).toFixed(3),
      symmetricMax: +(dev.symmetricMax * 1000).toFixed(3) },
  };
  // Hard-surface run on nv2_1 only (keeps total runtime sane): same target,
  // deviation must stay in the same order of magnitude.
  if (key === 'nv2_1') {
    const t2 = Date.now();
    const outHard = retopologize(mesh.positions, mesh.indices, { targetQuads: spec.targetQuads, surface: 'hard' });
    const devHard = measureDeviation(mesh.positions, mesh.indices, outHard.positions, outHard.indices);
    console.log(`  hard     -> ${outHard.tris} tris, dev mean ${(devHard.mean * 1000).toFixed(2)} mm / max ${(devHard.max * 1000).toFixed(2)} mm, ${Date.now() - t2} ms`);
    check('nv2_1 hard: reaches target too', outHard.tris <= spec.targetQuads * 2 && outHard.reachedTarget, `tris=${outHard.tris}`);
    check('nv2_1 hard: deviation mean < 10 mm', devHard.mean < 0.01, `mean=${(devHard.mean * 1000).toFixed(2)} mm`);
    results[key].hard = {
      outputTris: outHard.tris, outputVerts: outHard.verts, collapses: outHard.collapses,
      deviationMm: { mean: +(devHard.mean * 1000).toFixed(3), p95: +(devHard.p95 * 1000).toFixed(3), max: +(devHard.max * 1000).toFixed(3) },
    };
  }
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). ' +
    'Retopology is an edge-collapse decimation APPROXIMATION (Alpha), not QuadriFlow: output is a ' +
    'decimated triangle mesh with tris ≈ 2x target quads. Deviation is a sampled point-to-triangle ' +
    'Hausdorff-ish measure in mm (forward = new verts to original surface; reverse = original verts ' +
    'to new surface — reverse is larger because removed detail no longer has a surface to sit on). ' +
    'Skin weights / bones are dropped (static geometry only). Rigged ' +
    'files (nhanvat2_Rigged.glb: 1 skin / 21 joints) are ACCEPTED with ' +
    'the real site warning verbatim ("Phát hiện mô hình có bộ xương...") ' +
    'and status "Ready to optimize." — the Optimize button stays enabled.',
  cube: { inputTris: 768, organicTris: cubeOrg.tris, hardTris: cubeHard.tris,
    sharpSurviving60deg: { input: cubeSharp0.sharp, organic: sharpOrg.sharp, hard: sharpHard.sharp },
    deviationMm: { organicMean: +(devCube.mean * 1000).toFixed(3), hardMean: +(devCubeHard.mean * 1000).toFixed(3) } },
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
