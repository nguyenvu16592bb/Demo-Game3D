// test-round2.js — ROUND 2 aggregator: cross-tool checks on the REAL nv2 files.
// Imports every Round 2 pure module + the Animation state machine, reads
// ~/workspace/nhanvat23/*.glb read-only (NO copy into the repo, NO binary
// committed), and asserts the numbers each tool must produce on nv2.
// Also source-checks the Animation re-check items (waiting texts, tablist,
// resource form) and the 45-clip pack data.
// Run: node test/test-round2.js   (writes test/test-round2.json)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeModel, scoreReadiness } from '../js/analyzer.js';
import { analyzeGeometry, cleanGeometry } from '../js/mesh-geometry.js';
import { retopologize, measureDeviation, SURFACE_ORGANIC, SURFACE_HARD } from '../js/retopology.js';
import { generateLODs, DEFAULT_LEVELS } from '../js/lod.js';
import { analyzeUVs, checkUVOverflow, sumTriangleAreas, texelDensity, listTexturesFromGLTF, summarizeTextures, parseImageDimensions } from '../js/texture-ops.js';
import { freshState, computeSteps, nextStepLabel } from '../js/state.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, 'test-round2.json');
const ROOT = path.resolve(DIR, '..');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- minimal GLB reader (same pattern as test-nv2.js) ----------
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
  return { json, bin, buf };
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
function applyMat(m, x, y, z) {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

// Extract world positions + indices + UVs + texture/image info from one GLB.
function extract(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const pos = [], idx = [], uvs = [];
  let tris = 0, verts = 0, meshes = 0, prims = 0;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    meshes++;
    const mesh = gltf.json.meshes[node.mesh];
    const w = worlds[ni];
    for (const prim of mesh.primitives) {
      prims++;
      const p = readAccessor(gltf, prim.attributes.POSITION);
      const base = verts;
      for (let i = 0; i < p.count; i++) {
        const [x, y, z] = applyMat(w, p.data[i * 3], p.data[i * 3 + 1], p.data[i * 3 + 2]);
        pos.push(x, y, z);
      }
      verts += p.count;
      const indexAcc = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      if (indexAcc) {
        for (let i = 0; i < indexAcc.count; i++) idx.push(base + indexAcc.data[i]);
        tris += indexAcc.count / 3;
      } else {
        for (let i = 0; i < p.count; i++) idx.push(base + i);
        tris += p.count / 3;
      }
      if (prim.attributes.TEXCOORD_0 !== undefined) {
        const t = readAccessor(gltf, prim.attributes.TEXCOORD_0);
        for (let i = 0; i < t.count * 2; i++) uvs.push(t.data[i]);
      }
    }
  }
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < pos.length; i += 3) { minY = Math.min(minY, pos[i]); maxY = Math.max(maxY, pos[i]); }
  const skins = (gltf.json.skins || []).length;
  const joints = (gltf.json.skins || []).reduce((a, s) => a + (s.joints || []).length, 0);
  const texList = listTexturesFromGLTF(gltf.json);
  const texDims = texList.map((t) => {
    if (t.bufferView === null || t.bufferView === undefined) return { ...t, width: null, height: null };
    const bv = gltf.json.bufferViews[t.bufferView];
    const bytes = new Uint8Array(gltf.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength));
    const d = parseImageDimensions(bytes);
    return { ...t, width: d?.width ?? null, height: d?.height ?? null, bytes: bv.byteLength };
  });
  return {
    file: path.basename(filePath), size: fs.statSync(filePath).size,
    positions: new Float64Array(pos), indices: new Uint32Array(idx),
    uvs: new Float64Array(uvs), tris: Math.round(tris), verts, meshes, prims,
    height: maxY - minY, feetMinY: minY, skins, joints,
    materials: (gltf.json.materials || []).length,
    textures: texDims, textureSummary: summarizeTextures(texList.map((t, i) => ({ ...t, byteLength: texDims[i].bytes }))),
  };
}

const FILES = {
  file1: { path: 'nhanvat2_1.glb', size: 2438360 },
  file2: { path: 'nhanvat2_Rigged.glb', size: 3198116, md5: '367b160e' },
  file3: { path: 'nhanvat2_NeckFix.glb', size: 2519632, md5: '21e451bd' },
};
const data = {};
for (const [key, f] of Object.entries(FILES)) {
  const p = path.join(NV2, f.path);
  const d = extract(p);
  check(`nv2 ${key}: size matches`, d.size === f.size, `${d.size} B`);
  if (f.md5) {
    const md5 = crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex').slice(0, 8);
    check(`nv2 ${key}: md5 matches`, md5 === f.md5, md5);
  }
  data[key] = d;
  console.log(`  ${key}: tris=${d.tris} verts=${d.verts} meshes=${d.meshes} prims=${d.prims} h=${d.height.toFixed(3)} feetMinY=${d.feetMinY.toFixed(4)} skins=${d.skins} joints=${d.joints} mats=${d.materials} tex=${d.textures.length}`);
}

// ---------- 1) Analyzer ----------
console.log('\n=== Analyzer ===');
const a1 = analyzeModel({
  name: 'nhanvat2_1.glb', sizeBytes: data.file1.size, tris: data.file1.tris, verts: data.file1.verts,
  meshes: data.file1.meshes, materials: data.file1.materials,
  textures: data.file1.textures.map((t) => ({ name: t.name, width: t.width, height: t.height, bytes: t.bytes })),
  height: data.file1.height, feetMinY: data.file1.feetMinY, bones: [], positions: data.file1.positions,
});
check('analyzer file1: 50,000 tris', a1.metrics.tris === 50000, `${a1.metrics.tris}`);
check('analyzer file1: NECK_NO_GEOMETRY Critical', a1.issues.some((i) => i.code === 'NECK_NO_GEOMETRY' && i.severity === 'Critical'));
check('analyzer file1: Web 97 / Game 80 / DCC 70', a1.readiness.web.score === 97 && a1.readiness.game.score === 80 && a1.readiness.dcc.score === 70,
  `web=${a1.readiness.web.score} game=${a1.readiness.game.score} dcc=${a1.readiness.dcc.score}`);
const a2 = analyzeModel({
  name: 'nhanvat2_Rigged.glb', sizeBytes: data.file2.size, tris: data.file2.tris, verts: data.file2.verts,
  meshes: data.file2.meshes, skinnedMeshes: data.file2.skins, materials: data.file2.materials,
  textures: data.file2.textures.map((t) => ({ name: t.name, width: t.width, height: t.height, bytes: t.bytes })),
  height: data.file2.height, feetMinY: data.file2.feetMinY, bones: Array.from({ length: 21 }, (_, i) => 'bone' + i),
  positions: data.file2.positions, skin: { verts: 37637, unweighted: 0, maxDev: 2.98e-8, checked: 37637 },
});
check('analyzer file2: 0 issues, Web 100', a2.issues.length === 0 && a2.readiness.web.score === 100, `issues=${a2.issues.length} web=${a2.readiness.web.score}`);
check('analyzer: empty input scores 0', scoreReadiness({ meshes: 0, tris: 0 }, 'web').score === 0);

// ---------- 2) Mesh Cleaner ----------
console.log('\n=== Mesh Cleaner ===');
const g1 = analyzeGeometry(data.file1.positions, data.file1.indices, { uv: data.file1.uvs });
check('cleaner file1: duplicate verts 12,647', g1.duplicateVerts === 12647, `${g1.duplicateVerts}`);
check('cleaner file1: open edges 23,072', g1.openEdges === 23072, `${g1.openEdges}`);
check('cleaner file1: 0 degenerate / 0 non-manifold', g1.degenerateFaces === 0 && g1.nonManifoldEdges === 0);
const c1 = cleanGeometry(data.file1.positions, data.file1.indices);
check('cleaner file1: after clean dups kept (INFO, not welded), boundary 0',
  c1.after.duplicateVerts === 12647 && c1.after.boundaryEdges === 0,
  `dups=${c1.after.duplicateVerts} boundary=${c1.after.boundaryEdges}`);
check('cleaner file1: zero triangle loss (no welding, verts kept)',
  c1.after.tris === 50000 && c1.positions.length / 3 === 37613, `tris=${c1.after.tris} verts=${c1.positions.length / 3}`);
check('cleaner: UV seams measured only (10,229, never welded away)', g1.uvSeams === 10229, `${g1.uvSeams} seams`);

// ---------- 3) Auto Retopology ----------
console.log('\n=== Retopology ===');
const r1 = retopologize(data.file1.positions, data.file1.indices, { targetQuads: 1000, surface: SURFACE_ORGANIC });
check('retopo file1: 50,000 -> 2,000 tris (1,000 quads)', r1.tris === 2000, `${r1.tris} tris`);
const dev1 = measureDeviation(data.file1.positions, data.file1.indices, r1.positions, r1.indices);
check('retopo file1: forward deviation mean < 1 mm', dev1.mean < 0.001, `mean=${(dev1.mean * 1000).toFixed(2)} mm`);
const rHard = retopologize(data.file1.positions, data.file1.indices, { targetQuads: 1000, surface: SURFACE_HARD });
const devHard = measureDeviation(data.file1.positions, data.file1.indices, rHard.positions, rHard.indices);
check('retopo file1: hard mode deviates less than organic', devHard.mean <= dev1.mean, `hard=${(devHard.mean * 1000).toFixed(2)}mm organic=${(dev1.mean * 1000).toFixed(2)}mm`);
check('retopo: target quads -> tris x2', r1.targetTris === 2000 && r1.targetQuads === 1000);

// ---------- 4) LOD Generator ----------
console.log('\n=== LOD ===');
const lods = generateLODs(data.file1.positions, data.file1.indices, DEFAULT_LEVELS);
check('lod: 3 levels generated', lods.length === 3, lods.map((l) => l.name).join(','));
const [lod1, lod2, lod3] = lods;
check('lod file1: LOD1 ~50% (45-55%)', lod1.keptPct >= 45 && lod1.keptPct <= 55, `${lod1.keptPct.toFixed(2)}% (${lod1.triangles} tris)`);
check('lod file1: LOD2 ~25% (20-30%)', lod2.keptPct >= 20 && lod2.keptPct <= 30, `${lod2.keptPct.toFixed(2)}% (${lod2.triangles} tris)`);
check('lod file1: LOD3 ~10% (5-15%)', lod3.keptPct >= 5 && lod3.keptPct <= 15, `${lod3.keptPct.toFixed(2)}% (${lod3.triangles} tris)`);
check('lod: levels decrease monotonically', lod1.triangles > lod2.triangles && lod2.triangles > lod3.triangles);

// ---------- 5) Texture Optimizer ----------
console.log('\n=== Texture ===');
check('texture file1: 3 images, 932,531 B total', data.file1.textures.length === 3 && data.file1.textureSummary.totalBytes === 932531,
  `${data.file1.textures.length} images, ${data.file1.textureSummary.totalBytes} B`);
check('texture file1: all 1024x1024 JPEG', data.file1.textures.every((t) => t.width === 1024 && t.height === 1024 && t.mimeType === 'image/jpeg'),
  data.file1.textures.map((t) => `${t.name} ${t.width}x${t.height}`).join(', '));
const uvA = analyzeUVs(data.file1.uvs);
check('texture file1: UV overflow 0', uvA && uvA.overflowCount === 0, `overflow=${uvA?.overflowCount}`);
check('texture file1: UV check ok', checkUVOverflow(data.file1.uvs).ok === true);
const areas = sumTriangleAreas(data.file1.positions, data.file1.uvs, data.file1.indices);
const td = texelDensity(areas.uvArea, areas.worldArea, 1024);
check('texture file1: texel density ~515 tex/m', td > 400 && td < 650, `${td.toFixed(1)} tex/m`);

// ---------- 6) Animation re-check (source checks) ----------
console.log('\n=== Animation re-check ===');
const animHtml = fs.readFileSync(path.join(ROOT, 'tools/animation.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
for (const t of ['Import a character', 'Waiting for character', 'Waiting for rig', 'Waiting for animation', 'Available after Apply']) {
  check(`animation: waiting text "${t}" present`, animHtml.includes(t));
}
check('animation: next label "Select a character or an animation"', animHtml.includes('Select a character or an animation') || appJs.includes('Select a character or an animation'));
check('animation: viewport tablist with Retarget disabled', animHtml.includes('role="tablist"') && animHtml.includes('viewport-tab-retarget') && /viewport-tab-retarget[^>]*disabled/.test(animHtml));
check('animation: resource form (slug + disabled open button)', animHtml.includes('anim-resource-form') && animHtml.includes('btn-open-resource'));
check('animation: upload retarget GLB button', animHtml.includes('btn-upload-retarget-glb'));
check('animation: workflow dialog present', animHtml.includes('workflow-dialog') && animHtml.includes('Đang xử lý'));
const packs = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/packs.json'), 'utf8'));
const clipCount = (packs.packs || packs).reduce((a, p) => a + (p.clips || p.animations || []).length, 0);
check('animation: 45 clips in 2 packs', clipCount === 45, `${clipCount} clips`);
const s = freshState();
computeSteps(s);
check('animation state: fresh -> Character active', s.stepStates.character === 'active' && nextStepLabel(s) === 'character');
s.character = { name: 'nv2' }; s.rigUsable = true; s.selectedClipIds.add('wave_hello');
s.retargetResults = [{ clipId: 'wave_hello', status: 'Ready' }];
s.appliedClipIds.add('wave_hello'); s.acceptedClipIds.add('wave_hello');
computeSteps(s);
check('animation state: all steps done after accept', Object.values(s.stepStates).every((v) => v === 'done'));

// ---------- summary ----------
const summary = {
  files: { file1: { tris: data.file1.tris, verts: data.file1.verts }, file2: { tris: data.file2.tris, joints: data.file2.joints }, file3: { tris: data.file3.tris } },
  analyzer: { file1: { web: a1.readiness.web.score, game: a1.readiness.game.score, dcc: a1.readiness.dcc.score }, file2Web: a2.readiness.web.score },
  cleaner: { file1Before: { duplicateVerts: g1.duplicateVerts, openEdges: g1.openEdges }, file1After: { verts: c1.positions.length / 3, tris: c1.after.tris } },
  retopology: { file1: { tris: r1.tris, deviationMeanMm: +(dev1.mean * 1000).toFixed(2), hardDeviationMeanMm: +(devHard.mean * 1000).toFixed(2) } },
  lod: { file1: lods.map((l) => ({ name: l.name, tris: l.triangles, keptPct: +l.keptPct.toFixed(2) })) },
  texture: { file1: { images: data.file1.textures.length, totalBytes: data.file1.textureSummary.totalBytes, texelDensity: +td.toFixed(1), uvOverflow: uvA.overflowCount } },
  pass, fail, failures,
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
