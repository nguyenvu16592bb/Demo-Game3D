// test-analyzer.js — test js/analyzer.js (pure, Node, no three.js).
// Unit tests on synthetic inputs + real measurements on the nv2 GLBs in
// ~/workspace/nhanvat23/ (READ-ONLY — no files copied into the repo).
// GLB reader below is written inline in this file (same minimal pattern as
// test/test-nv2.js: parseGLB, readAccessor, nodeWorlds); test-nv2.js is a
// script, not a module, so it is NOT imported.
// Run: node test/test-analyzer.js  (twice; both runs must be 0 FAIL)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeModel, scoreReadiness, measureTopology, PROFILES, formatBytes } from '../js/analyzer.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-analyzer.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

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

// ---------- measure one real GLB into analyzer input ----------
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
      // Normals (H4): missing = verts in a primitive with NO NORMAL
      // attribute; invalid = NaN or ~zero-length normal.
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
check('profiles: 3 profiles, web default budgets', Object.keys(PROFILES).length === 3 && PROFILES.web.tris === 100000 && PROFILES.game.tris === 200000 && PROFILES.dcc.tris === 500000);
check('formatBytes', formatBytes(2438360) === '2.33 MB' && formatBytes(500) === '500 B' && formatBytes(2048) === '2.0 KB', formatBytes(2438360));

const empty = analyzeModel({ name: 'empty.glb', sizeBytes: 100, tris: 0, verts: 0, meshes: 0, positions: [] });
check('empty file: Critical NO_MESH', empty.issues.some((i) => i.code === 'NO_MESH' && i.severity === 'Critical'));
check('empty file: web score 0-ish (no geometry to score)', empty.readiness.web.score <= 25, `web=${empty.readiness.web.score}`);

const goodRigged = analyzeModel({
  name: 'hero.glb', sizeBytes: 2 * 1024 * 1024, tris: 40000, verts: 30000, meshes: 2,
  skinnedMeshes: 1, materials: 2, bones: 41,
  textures: [{ name: 'base', width: 1024, height: 1024, bytes: 400000 }],
  height: 1.7, feetMinY: 0, positions: [[0, 0.9, 0]],
  skin: { verts: 30000, unweighted: 0, maxDev: 0, checked: 30000 },
});
check('good rigged model: no issues', goodRigged.issues.length === 0, JSON.stringify(goodRigged.issues));
check('good rigged model: web 100', goodRigged.readiness.web.score === 100, `web=${goodRigged.readiness.web.score}`);
check('good rigged model: game 100', goodRigged.readiness.game.score === 100, `game=${goodRigged.readiness.game.score}`);
check('good rigged model: dcc 95 (topology not verifiable from counts)', goodRigged.readiness.dcc.score === 95, `dcc=${goodRigged.readiness.dcc.score}`);
check('good rigged model: web verdict Sẵn sàng (mọi check pass, 0 issue)', goodRigged.readiness.web.verdict === 'Sẵn sàng', `web=${goodRigged.readiness.web.verdict}`);
check('good rigged model: game verdict Sẵn sàng (mọi check pass, 0 issue)', goodRigged.readiness.game.verdict === 'Sẵn sàng', `game=${goodRigged.readiness.game.verdict}`);
check('good rigged model: dcc verdict Cần xem lại (Topology DCC warn — không kiểm chứng được từ counts — dù điểm 95)', goodRigged.readiness.dcc.verdict === 'Cần xem lại', `dcc=${goodRigged.readiness.dcc.verdict} score=${goodRigged.readiness.dcc.score}`);

const heavy = analyzeModel({
  name: 'heavy.glb', sizeBytes: 60 * 1024 * 1024, tris: 300000, verts: 200000, meshes: 60,
  skinnedMeshes: 0, materials: 20, bones: 0,
  textures: [{ name: 'big', width: 4096, height: 4096, bytes: 20 * 1024 * 1024 }],
  height: 1.0, feetMinY: 0.05, positions: [[0, 0.5, 0]],
});
check('heavy mesh-only: web score < 60 (tris + file + texture fail)', heavy.readiness.web.score < 60, `web=${heavy.readiness.web.score}`);
check('heavy mesh-only: game score < web? game looser budgets', heavy.readiness.game.score >= heavy.readiness.web.score, `game=${heavy.readiness.game.score} web=${heavy.readiness.web.score}`);
check('heavy mesh-only: NO_RIG + FEET_FLOATING issues', heavy.issues.some((i) => i.code === 'NO_RIG') && heavy.issues.some((i) => i.code === 'FEET_FLOATING'));
check('heavy mesh-only: verdict Cần xem lại ở cả 3 profile (có issue — luật H1: ≥1 issue → Cần xem lại, bất kể điểm < 60)', heavy.readiness.web.verdict === 'Cần xem lại' && heavy.readiness.game.verdict === 'Cần xem lại' && heavy.readiness.dcc.verdict === 'Cần xem lại',
  `web=${heavy.readiness.web.verdict} game=${heavy.readiness.game.verdict} dcc=${heavy.readiness.dcc.verdict}`);

const badSkin = analyzeModel({
  name: 'badskin.glb', sizeBytes: 1000000, tris: 10000, verts: 8000, meshes: 1,
  skinnedMeshes: 1, materials: 1, bones: 21,
  textures: [], height: 1.0, feetMinY: 0, positions: [[0, 0.5, 0]],
  skin: { verts: 8000, unweighted: 120, maxDev: 0.05, checked: 8000 },
});
check('bad skin: SKIN_UNWEIGHTED + SKIN_DEV High issues', badSkin.issues.some((i) => i.code === 'SKIN_UNWEIGHTED' && i.severity === 'High') && badSkin.issues.some((i) => i.code === 'SKIN_DEV' && i.severity === 'High'));
check('flat positions accepted (normalises to triples)', analyzeModel({ tris: 100, verts: 50, meshes: 1, height: 1, positions: [0, 0.8, 0, 0, 0.9, 0] }).metrics.positionsCount === 2);
check('scoreReadiness direct: unknown profile falls back to web', scoreReadiness(goodRigged.metrics, 'nope').profile === 'web');
check('no-texture model: NO_TEXTURE Low issue', analyzeModel({ tris: 100, verts: 50, meshes: 1, height: 1, positions: [[0, 0.5, 0]], textures: [] }).issues.some((i) => i.code === 'NO_TEXTURE' && i.severity === 'Low'));

// measureTopology unit tests (synthetic, locks the definitions in js/analyzer.js).
check('measureTopology: null without an index buffer (never guessed from sequential vertices)', measureTopology([0, 0, 0, 1, 0, 0, 0, 1, 0], null) === null);
{
  // f0 ABC + f1 BDE share vertex B (index 1) but no edge -> 1 component;
  // f2 FGH is disjoint -> 2 components total. f0 has collapsed UVs.
  const pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 1, 1, 0, 5, 5, 5, 6, 5, 5, 5, 6, 5];
  const idx = [0, 1, 2, 1, 3, 4, 5, 6, 7];
  // 8 verts: f0 ABC all UV (0,0) -> collapsed; f1 BDE and f2 FGH normal UVs.
  const uv = [0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  const topo = measureTopology(pos, idx, uv);
  check('measureTopology: shared-vertex union-find gives 2 components', topo && topo.components === 2, `got ${topo?.components}`);
  check('measureTopology: collapsed UV face counted (f0, all UVs equal)', topo && topo.collapsedUvFaces === 1, `got ${topo?.collapsedUvFaces}`);
  check('measureTopology: 9 open edges (no shared edges at all)', topo && topo.openEdges === 9, `got ${topo?.openEdges}`);
  check('measureTopology: 0 non-manifold, 0 tiny faces (equal areas)', topo && topo.nonManifoldEdges === 0 && topo.tinyFaces === 0, JSON.stringify(topo));
}

// ---------- real nv2 files ----------
console.log('--- real nv2 ---');
const FILES = {
  nv2_1: { path: 'nhanvat2_1.glb', size: 2438360, md5: null, expect: { tris: 50000, verts: 37613, meshes: 1, materials: 1, textures: 3, texDim: 1024, texBytes: 932531, bones: 0, skins: 0, height: 1.0, feet: 0 } },
  nv2_rigged: { path: 'nhanvat2_Rigged.glb', size: 3198116, md5: '367b160e', expect: { tris: 50000, verts: 37637, meshes: 1, materials: 1, textures: 3, texDim: 1024, texBytes: 932531, bones: 21, skins: 1, height: 1.0, feet: 0 } },
  nv2_neckfix: { path: 'nhanvat2_NeckFix.glb', size: 2519632, md5: '21e451bd', expect: { tris: 52016, verts: 39753, meshes: 1, materials: 2, textures: 3, texDim: 1024, texBytes: 932531, bones: 0, skins: 0, height: 1.0, feet: 0 } },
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
  console.log(`  tris=${m.tris} verts=${m.verts} meshes=${m.meshes} materials=${m.materials} textures=${m.textureCount} (${m.textureMaxDim}px, ${formatBytes(m.textureBytes)}) bones=${m.bones} skins=${m.skinnedMeshes} height=${m.height.toFixed(3)} feet=${m.feetMinY.toFixed(4)}`);
  const tp = m.topology;
  console.log(`  topology: components=${tp ? tp.components : 'n/a'} collapsedUV=${tp ? tp.collapsedUvFaces : 'n/a'} tiny=${tp ? tp.tinyFaces : 'n/a'} openEdges=${tp ? tp.openEdges : 'n/a'} nonManifold=${tp ? tp.nonManifoldEdges : 'n/a'}`);
  console.log(`  readiness: web ${res.readiness.web.score} (${res.readiness.web.verdict}) · game ${res.readiness.game.score} (${res.readiness.game.verdict}) · dcc ${res.readiness.dcc.score} (${res.readiness.dcc.verdict})`);
  console.log(`  issues (${res.issues.length}): ${res.issues.map((i) => `[${i.severity}] ${i.code}`).join(', ') || 'none'}`);
  check(`${key}: verdict Cần xem lại ở cả 3 profile (có issue — luật H1 vòng 3, bất kể điểm)`,
    res.readiness.web.verdict === 'Cần xem lại' && res.readiness.game.verdict === 'Cần xem lại' && res.readiness.dcc.verdict === 'Cần xem lại',
    `web=${res.readiness.web.score}/${res.readiness.web.verdict} game=${res.readiness.game.score}/${res.readiness.game.verdict} dcc=${res.readiness.dcc.score}/${res.readiness.dcc.verdict}`);
  const e = spec.expect;
  check(`${key}: tris=${e.tris}`, m.tris === e.tris, `got ${m.tris}`);
  check(`${key}: verts=${e.verts}`, m.verts === e.verts, `got ${m.verts}`);
  check(`${key}: meshes=${e.meshes} materials=${e.materials} textures=${e.textures}`, m.meshes === e.meshes && m.materials === e.materials && m.textureCount === e.textures);
  check(`${key}: textures ${e.texDim}px, ${e.texBytes} B total`, m.textureMaxDim === e.texDim && m.textureBytes === e.texBytes, `got ${m.textureMaxDim}px / ${m.textureBytes} B`);
  check(`${key}: bones=${e.bones} skins=${e.skins}`, m.bones === e.bones && m.skinnedMeshes === e.skins);
  check(`${key}: height 1.0m, feet at 0`, Math.abs(m.height - e.height) < 0.001 && Math.abs(m.feetMinY - e.feet) < 0.001, `h=${m.height.toFixed(3)} feet=${m.feetMinY}`);
  check(`${key}: topology measured (index buffer + UVs passed)`, !!tp, tp ? '' : 'topology is null');
  results[key] = { file: spec.path, size: buf.length, md5, metrics: { tris: m.tris, verts: m.verts, meshes: m.meshes, materials: m.materials, textures: m.textureCount, textureMaxDim: m.textureMaxDim, textureBytes: m.textureBytes, bones: m.bones, skinnedMeshes: m.skinnedMeshes, height: +m.height.toFixed(4), feetMinY: +m.feetMinY.toFixed(4) },
    topology: tp,
    readiness: { web: res.readiness.web.score, game: res.readiness.game.score, dcc: res.readiness.dcc.score },
    verdicts: { web: res.readiness.web.verdict, game: res.readiness.game.verdict, dcc: res.readiness.dcc.verdict },
    issueCount: res.issues.length,
    issues: res.issues };
}

const r1 = analyzeModel(measureGLB(path.join(NV2, FILES.nv2_1.path)), 'web');
check('nv2_1: MUST report exactly 50,000 tris', r1.metrics.tris === 50000, `got ${r1.metrics.tris}`);
check('nv2_1: NECK_NO_GEOMETRY Critical (real 3DLabTools error reproduced)', r1.issues.some((i) => i.code === 'NECK_NO_GEOMETRY' && i.severity === 'Critical'));
check('nv2_1: NO_RIG High (mesh-only, 0 bones)', r1.issues.some((i) => i.code === 'NO_RIG' && i.severity === 'High'));
check('nv2_1: topology components 1,231 / collapsed UV 13 / tiny 552 / open edges 23,072 / non-manifold 0',
  r1.metrics.topology && r1.metrics.topology.components === 1231 && r1.metrics.topology.collapsedUvFaces === 13
  && r1.metrics.topology.tinyFaces === 552 && r1.metrics.topology.openEdges === 23072 && r1.metrics.topology.nonManifoldEdges === 0,
  JSON.stringify(r1.metrics.topology));
check('nv2_1: readiness web 92 / game 75 / dcc 73 (topology warnings now deduct; DCC topology is warn, not fail, because 0 non-manifold were measured)', r1.readiness.web.score === 92 && r1.readiness.game.score === 75 && r1.readiness.dcc.score === 73,
  `web=${r1.readiness.web.score} game=${r1.readiness.game.score} dcc=${r1.readiness.dcc.score}`);
const r2 = analyzeModel(measureGLB(path.join(NV2, FILES.nv2_rigged.path)), 'web');
check('nv2_Rigged: no NO_RIG / no neck issue (rig already exists)', !r2.issues.some((i) => i.code === 'NO_RIG' || i.code === 'NECK_NO_GEOMETRY'));
check('nv2_Rigged: exactly 2 issues, both Medium (MANY_COMPONENTS + COLLAPSED_UV — the real tool\'s 2 warnings)',
  r2.issues.length === 2 && r2.issues.every((i) => i.severity === 'Medium')
  && r2.issues.some((i) => i.code === 'MANY_COMPONENTS') && r2.issues.some((i) => i.code === 'COLLAPSED_UV'),
  r2.issues.map((i) => `[${i.severity}] ${i.code}`).join(', '));
check('nv2_Rigged: components 1,231 ~ real 1,249 ±5% (shared-vertex union-find; shared-edge would give exactly 1,249)',
  r2.metrics.topology && Math.abs(r2.metrics.topology.components - 1249) / 1249 <= 0.05, `got ${r2.metrics.topology?.components}`);
check('nv2_Rigged: collapsed UV faces 13 ±2 (real 13)', r2.metrics.topology && Math.abs(r2.metrics.topology.collapsedUvFaces - 13) <= 2, `got ${r2.metrics.topology?.collapsedUvFaces}`);
check('nv2_Rigged: tiny faces 552 exact (real 552; clone definition: area < 7% of mean face area)',
  r2.metrics.topology && r2.metrics.topology.tinyFaces === 552, `got ${r2.metrics.topology?.tinyFaces}`);
check('nv2_Rigged: open edges 23,072 exact (real) / non-manifold 0',
  r2.metrics.topology && r2.metrics.topology.openEdges === 23072 && r2.metrics.topology.nonManifoldEdges === 0,
  `open=${r2.metrics.topology?.openEdges} nonManifold=${r2.metrics.topology?.nonManifoldEdges}`);
check('nv2_Rigged: readiness web 95 / game 95 / dcc 93 — in the real bands (real: Web 95 / Game 94 / DCC 96; targets Web 90–97, Game 90–96, DCC 93–98)', r2.readiness.web.score === 95 && r2.readiness.game.score === 95 && r2.readiness.dcc.score === 93,
  `web=${r2.readiness.web.score} game=${r2.readiness.game.score} dcc=${r2.readiness.dcc.score}`);
check('nv2_Rigged (H1): verdict Cần xem lại ở cả 3 profile dù điểm 95/95/93 (2 issue Medium — khớp thật: Web 95 / Game 94 / DCC 96 đều Needs Review)',
  r2.readiness.web.verdict === 'Cần xem lại' && r2.readiness.game.verdict === 'Cần xem lại' && r2.readiness.dcc.verdict === 'Cần xem lại',
  `web=${r2.readiness.web.score}/${r2.readiness.web.verdict} game=${r2.readiness.game.score}/${r2.readiness.game.verdict} dcc=${r2.readiness.dcc.score}/${r2.readiness.dcc.verdict}`);
check('nv2_Rigged: skin weights clean (0 unweighted, maxDev < 0.001 — float32 rounding)', r2.metrics.skin && r2.metrics.skin.unweighted === 0 && r2.metrics.skin.maxDev < 0.001,
  JSON.stringify(r2.metrics.skin));
check('nv2_Rigged (H4): UV overflow 0 đỉnh — đo thật, không hardcode', r2.metrics.topology && r2.metrics.topology.uvOverflowVerts === 0 && r2.metrics.topology.uvOverflowFrac === 0,
  JSON.stringify({ overflow: r2.metrics.topology?.uvOverflowVerts, frac: r2.metrics.topology?.uvOverflowFrac }));
check('nv2_Rigged (H4): normals đo thật — 0 thiếu, 0 không hợp lệ, đã kiểm tra đủ số verts', r2.metrics.normals && r2.metrics.normals.missing === 0 && r2.metrics.normals.invalid === 0 && r2.metrics.normals.checked === r2.metrics.verts,
  JSON.stringify(r2.metrics.normals));
const r3 = analyzeModel(measureGLB(path.join(NV2, FILES.nv2_neckfix.path)), 'web');
check('nv2_NeckFix: 52,016 tris (neck cylinder adds 2,016)', r3.metrics.tris === 52016, `got ${r3.metrics.tris}`);
check('nv2_NeckFix: neck issue GONE (neck geometry present)', !r3.issues.some((i) => i.code === 'NECK_NO_GEOMETRY'));
check('nv2_NeckFix: topology components 1,283 / collapsed UV 2,029 (neck cylinder UVs are degenerate) / tiny 616 / open edges 25,184',
  r3.metrics.topology && r3.metrics.topology.components === 1283 && r3.metrics.topology.collapsedUvFaces === 2029 && r3.metrics.topology.tinyFaces === 616 && r3.metrics.topology.openEdges === 25184,
  JSON.stringify(r3.metrics.topology));
check('nv2_NeckFix: readiness web 90 / game 73 / dcc 72 (still mesh-only; collapsed-UV fail tier deducts more here)', r3.readiness.web.score === 90 && r3.readiness.game.score === 73 && r3.readiness.dcc.score === 72,
  `web=${r3.readiness.web.score} game=${r3.readiness.game.score} dcc=${r3.readiness.dcc.score}`);

fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), note: 'Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). Readiness scores use the clone\'s OWN self-defined formula (see the formula comment in js/analyzer.js) — NOT the real tool\'s formula, which 3DLabTools does not publish. Calibrated 2026-11-29 against the real Analyzer measurement on nhanvat2_Rigged.glb (real: Web 95 / Game 94 / DCC 96, 2 warnings: components 1,249, collapsed UV 13, open edges 23,072, tiny faces 552, non-manifold 0); clone now reports Web 95 / Game 95 / DCC 93 with exactly those 2 warnings. Verdict (H1, vòng 3): 0 issue → \'Sẵn sàng\', ≥1 issue → \'Cần xem lại\' — cả 3 file nv2 đều có issue nên đều \'Cần xem lại\' ở cả 3 profile, khớp thật (rigged thật Web 95 / Game 94 / DCC 96 đều Needs Review). Topology definitions (shared-vertex components, collapsed UV eps 1e-8, tiny = area < 7% of mean face area) are the clone\'s own, documented in js/analyzer.js.', results }, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
