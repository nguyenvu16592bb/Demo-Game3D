// test-round3.js — ROUND 3 aggregator: cross-tool checks on the REAL nv2 files.
// Verifies every Round 3 fix in one place: fixed Motifect pack list, rigged-file
// handling in LOD/Texture/Retopology (accept + warn, per user decision 07:05),
// Analyzer topology diagnostics + H1 verdict rule, Cleaner reclassification,
// Retarget FAIL / BLOCKED / REVIEW -> Apply, state.js Apply gate, H3 rig geometry.
// Reads ~/workspace/nhanvat23/*.glb read-only (NO copy into the repo, NO binary
// committed). Cross-checks the file3 Test Rig score recorded by test-nv2.js
// (run test-nv2.js first; it writes test/test-nv2.json).
// Run: node test/test-round3.js   (writes test/test-round3.json; run twice)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeModel } from '../js/analyzer.js';
import { analyzeGeometry, cleanGeometry, buildCleanPlan, countSafeFixes } from '../js/mesh-geometry.js';
import { retopologize, measureDeviation, SURFACE_ORGANIC } from '../js/retopology.js';
import { generateLODs, DEFAULT_LEVELS } from '../js/lod.js';
import { analyzeUVs, checkUVOverflow, sumTriangleAreas, texelDensity, listTexturesFromGLTF, summarizeTextures, parseImageDimensions } from '../js/texture-ops.js';
import { detectSkinnedGLTF, detectRiggedGLTF, LOD_RIGGED_WARNING, TEXTURE_RIGGED_WARNING, RETOPOLOGY_RIGGED_WARNING, RETOPOLOGY_READY_STATUS } from '../js/skinned.js';
import { PACKS, TOTAL_CLIPS, getClip, searchClips } from '../js/packs.js';
import { PROFILES, generateRig, parentOf } from '../js/rig.js';
import { autoMap } from '../js/mapping.js';
import { generateRetarget, applySelected, exportableClips } from '../js/retarget.js';
import { freshState, computeSteps, nextStepLabel } from '../js/state.js';
import { I18N } from '../js/i18n.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.resolve(DIR, 'test-round3.json');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- minimal GLB reader (same pattern as test-round2.js) ----------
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
function extract(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const pos = [], idx = [], uvs = [];
  let tris = 0, verts = 0, meshes = 0;
  for (let ni = 0; ni < gltf.json.nodes.length; ni++) {
    const node = gltf.json.nodes[ni];
    if (node.mesh === undefined) continue;
    meshes++;
    const mesh = gltf.json.meshes[node.mesh];
    const w = worlds[ni];
    for (const prim of mesh.primitives) {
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
  const jointNames = skins
    ? gltf.json.skins[0].joints.map((ji) => gltf.json.nodes[ji].name)
    : [];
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
    uvs: new Float64Array(uvs), tris: Math.round(tris), verts, meshes,
    height: maxY - minY, feetMinY: minY, skins, joints, jointNames,
    materials: (gltf.json.materials || []).length,
    textures: texDims, textureSummary: summarizeTextures(texList.map((t, i) => ({ ...t, byteLength: texDims[i].bytes }))),
    json: gltf.json,
  };
}

// ---------- 0) Files ----------
console.log('=== Files ===');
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
  console.log(`  ${key}: tris=${d.tris} verts=${d.verts} meshes=${d.meshes} h=${d.height.toFixed(3)} skins=${d.skins} joints=${d.joints} mats=${d.materials} tex=${d.textures.length}`);
}

// ---------- 1) Packs: fixed Motifect list (re-verified 2026-11-29 ~07:01) ----------
console.log('\n=== Packs (fixed list) ===');
check('packs: 5 packs, 81 clips total', PACKS.length === 5 && TOTAL_CLIPS === 81, `${TOTAL_CLIPS}`);
const motif = PACKS.find((p) => p.id === 'motifect-daily');
check('motifect: 40 clips', motif.clips.length === 40);
check('motifect: first clip bow_greeting 4.97', motif.clips[0].id === 'bow_greeting' && motif.clips[0].duration === 4.97);
check('motifect: last clip yawn_and_stretch 5.97', motif.clips[39].id === 'yawn_and_stretch' && motif.clips[39].duration === 5.97);
check('motifect: wave_hello #38, 5.97s', motif.clips[37].id === 'wave_hello' && motif.clips[37].duration === 5.97);
check('motifect: search "idle" = 2 (sit_idle_slouched, sit_idle_upright)',
  searchClips('motifect-daily', 'idle').map((c) => c.id).join(',') === 'sit_idle_slouched,sit_idle_upright');
check('motifect: search "walk" = 0 (no walk clips)', searchClips('motifect-daily', 'walk').length === 0);
check('motifect: no clip id contains "walk", no standalone idle_* clip',
  !motif.clips.some((c) => c.id.includes('walk') || (c.id.startsWith('idle_') && !c.id.startsWith('sit_idle'))));
check('attack melee: 5 clips unchanged', PACKS.find((p) => p.id === 'attack-melee').clips.length === 5
  && getClip('attack-melee', 'Primary_Melee_A_Slow').duration === 1.37);

// ---------- 2) Skinned detection + warnings ----------
console.log('\n=== Skinned detection (js/skinned.js) ===');
const s1 = detectSkinnedGLTF(data.file1.json);
const s2 = detectSkinnedGLTF(data.file2.json);
const s3 = detectSkinnedGLTF(data.file3.json);
check('skinned: file1 mesh-only is NOT skinned', !s1.isSkinned && s1.skinCount === 0);
check('skinned: file2 rigged IS skinned (1 skin, 21 joints)', s2.isSkinned && s2.skinCount === 1 && s2.jointCount === 21, `skins=${s2.skinCount} joints=${s2.jointCount}`);
check('skinned: file3 NeckFix is NOT skinned', !s3.isSkinned);
const r2 = detectRiggedGLTF(data.file2.json);
check('skinned: file2 isRigged + Retopology warning is the real-site quote',
  r2.isRigged && r2.warning === RETOPOLOGY_RIGGED_WARNING);
check('skinned: Retopology warning exact real wording + Ready status',
  RETOPOLOGY_RIGGED_WARNING === 'Phát hiện mô hình có bộ xương hoặc hoạt ảnh. Bản Alpha này chỉ xử lý hình học. Trọng số skin, liên kết bộ xương, morph target và khả năng tương thích hoạt ảnh không được giữ lại.'
  && RETOPOLOGY_READY_STATUS === 'Ready to optimize.');
check('skinned: LOD/Texture warnings are clone wording (skin NOT kept, static GLB)',
  LOD_RIGGED_WARNING.includes('KHÔNG được giữ lại') && LOD_RIGGED_WARNING.includes('GLB tĩnh')
  && TEXTURE_RIGGED_WARNING.includes('KHÔNG được giữ lại') && TEXTURE_RIGGED_WARNING.includes('GLB tĩnh')
  && LOD_RIGGED_WARNING !== TEXTURE_RIGGED_WARNING);
for (const f of ['js/skinned.js', 'js/lod.js', 'js/texture-ops.js']) {
  check(`skinned: no SKINNED_NOT_SUPPORTED refusal left in ${f}`, !readSrc(f).includes('SKINNED_NOT_SUPPORTED'));
}

// ---------- 3) LOD / Texture / Retopology ACCEPT rigged files (user decision 07:05) ----------
console.log('\n=== LOD / Texture / Retopology accept rigged ===');
const lodHtml = readSrc('tools/lod.html');
const texHtml = readSrc('tools/texture.html');
check('lod html: accepts rigged wording present', lodHtml.includes('GLB (tĩnh hoặc đã rig'));
check('lod html: "Static GLB only" restriction gone', !lodHtml.includes('Static GLB only'));
check('texture html: accepts rigged wording present', texHtml.includes('GLB (tĩnh hoặc đã rig'));
check('texture html: "Static GLB only" restriction gone', !texHtml.includes('Static GLB only'));
// M5 (2026-11-29): the export-button labels moved into js/i18n.js
// (exportGlbStatic / texExportStatic) and the app files select them via
// t(lang, ...); the rigged warning likewise goes through
// t(lang, 'retopoRiggedWarning') whose VI value must equal the skinned.js
// constant (asserted in test-i18n.js too).
check('lod app: export button says static GLB for rigged files',
  readSrc('js/lod-app.js').includes("t(lang, 'exportGlbStatic')") && I18N.vi.exportGlbStatic === 'Xuất GLB tĩnh' && I18N.en.exportGlbStatic === 'Export static GLB');
check('texture app: export button says static GLB for rigged files',
  readSrc('js/texture-app.js').includes("t(lang, 'texExportStatic')") && I18N.vi.texExportStatic === 'Xuất GLB tĩnh đã tối ưu' && I18N.en.texExportStatic === 'Export optimized static GLB');
check('lod/texture apps: strip skin on export (static-export.js)', readSrc('js/lod-app.js').includes('stripSkinToStatic') && readSrc('js/texture-app.js').includes('stripSkinToStatic'));
check('retopology app: shows the real-site rigged warning',
  readSrc('js/retopology-app.js').includes("t(lang, 'retopoRiggedWarning')") && I18N.vi.retopoRiggedWarning === RETOPOLOGY_RIGGED_WARNING);

const lods2 = generateLODs(data.file2.positions, data.file2.indices, DEFAULT_LEVELS);
const lods1 = generateLODs(data.file1.positions, data.file1.indices, DEFAULT_LEVELS);
check('lod rigged: 3 levels generated', lods2.length === 3);
check('lod rigged: LOD1 ~25,000 tris', Math.abs(lods2[0].triangles - 25000) / 25000 < 0.02, `${lods2[0].triangles} tris`);
check('lod rigged: LOD2 ~12,500 tris', Math.abs(lods2[1].triangles - 12500) / 12500 < 0.02, `${lods2[1].triangles} tris`);
check('lod rigged: LOD3 ~5,000 tris', Math.abs(lods2[2].triangles - 5000) / 5000 < 0.02, `${lods2[2].triangles} tris`);
check('lod rigged: levels decrease monotonically', lods2[0].triangles > lods2[1].triangles && lods2[1].triangles > lods2[2].triangles);
check('lod rigged: same tris as static file (same geometry)', lods2[0].triangles === lods1[0].triangles && lods2[1].triangles === lods1[1].triangles && lods2[2].triangles === lods1[2].triangles,
  `rigged ${lods2.map((l) => l.triangles).join('/')} vs static ${lods1.map((l) => l.triangles).join('/')}`);

const uv2 = analyzeUVs(data.file2.uvs);
check('texture rigged: 3 images, 932,531 B total', data.file2.textures.length === 3 && data.file2.textureSummary.totalBytes === 932531,
  `${data.file2.textures.length} images, ${data.file2.textureSummary.totalBytes} B`);
check('texture rigged: all 1024x1024 JPEG', data.file2.textures.every((t) => t.width === 1024 && t.height === 1024 && t.mimeType === 'image/jpeg'));
check('texture rigged: UV overflow 0', uv2 && uv2.overflowCount === 0, `overflow=${uv2?.overflowCount}`);
check('texture rigged: UV check ok', checkUVOverflow(data.file2.uvs).ok === true);
const areas2 = sumTriangleAreas(data.file2.positions, data.file2.uvs, data.file2.indices);
const td2 = texelDensity(areas2.uvArea, areas2.worldArea, 1024);
check('texture rigged: texel density finite ~515 tex/m', td2 > 400 && td2 < 650, `${td2.toFixed(1)} tex/m`);

const rt2 = retopologize(data.file2.positions, data.file2.indices, { targetQuads: 1000, surface: SURFACE_ORGANIC });
check('retopo rigged: 50,000 -> ~2,000 tris (1,000 quads, target is approximate +-1 tri)',
  Math.abs(rt2.tris - 2000) <= 1, `${rt2.tris} tris`);
const dev2 = measureDeviation(data.file2.positions, data.file2.indices, rt2.positions, rt2.indices);
check('retopo rigged: forward deviation mean < 1 mm', dev2.mean < 0.001, `mean=${(dev2.mean * 1000).toFixed(2)} mm`);

// ---------- 4) Analyzer with topology data + H1 verdict ----------
console.log('\n=== Analyzer (with indices + UVs) ===');
const texOf = (d) => d.textures.map((t) => ({ name: t.name, width: t.width, height: t.height, bytes: t.bytes }));
const a1 = analyzeModel({
  name: 'nhanvat2_1.glb', sizeBytes: data.file1.size, tris: data.file1.tris, verts: data.file1.verts,
  meshes: data.file1.meshes, materials: data.file1.materials, textures: texOf(data.file1),
  height: data.file1.height, feetMinY: data.file1.feetMinY, bones: [],
  positions: data.file1.positions, indices: data.file1.indices, uvs: data.file1.uvs,
});
const a2 = analyzeModel({
  name: 'nhanvat2_Rigged.glb', sizeBytes: data.file2.size, tris: data.file2.tris, verts: data.file2.verts,
  meshes: data.file2.meshes, skinnedMeshes: data.file2.skins, materials: data.file2.materials, textures: texOf(data.file2),
  height: data.file2.height, feetMinY: data.file2.feetMinY,
  bones: Array.from({ length: 21 }, (_, i) => 'bone' + i),
  positions: data.file2.positions, indices: data.file2.indices, uvs: data.file2.uvs,
  skin: { verts: 37637, unweighted: 0, maxDev: 2.98e-8, checked: 37637 },
});
const a3 = analyzeModel({
  name: 'nhanvat2_NeckFix.glb', sizeBytes: data.file3.size, tris: data.file3.tris, verts: data.file3.verts,
  meshes: data.file3.meshes, materials: data.file3.materials, textures: texOf(data.file3),
  height: data.file3.height, feetMinY: data.file3.feetMinY, bones: [],
  positions: data.file3.positions, indices: data.file3.indices, uvs: data.file3.uvs,
});
const t1 = a1.metrics.topology, t2 = a2.metrics.topology, t3 = a3.metrics.topology;
check('analyzer file1: topology measured (not null)', !!t1 && !!t2 && !!t3);
check('analyzer file1: components ~1,249 (+-5%)', t1.components >= 1187 && t1.components <= 1311, `${t1.components}`);
check('analyzer file1: collapsed UV ~13 (+-2)', t1.collapsedUvFaces >= 11 && t1.collapsedUvFaces <= 15, `${t1.collapsedUvFaces}`);
check('analyzer file1: tiny faces 552 exact', t1.tinyFaces === 552, `${t1.tinyFaces}`);
check('analyzer file1: open edges 23,072 exact', t1.openEdges === 23072, `${t1.openEdges}`);
check('analyzer file1: scores 92/75/73', a1.readiness.web.score === 92 && a1.readiness.game.score === 75 && a1.readiness.dcc.score === 73,
  `web=${a1.readiness.web.score} game=${a1.readiness.game.score} dcc=${a1.readiness.dcc.score}`);
check('analyzer file1: verdict "Cần xem lại" all profiles (H1: has issues)',
  a1.readiness.web.verdict === 'Cần xem lại' && a1.readiness.game.verdict === 'Cần xem lại' && a1.readiness.dcc.verdict === 'Cần xem lại');
check('analyzer file1: NECK_NO_GEOMETRY Critical + NO_RIG High',
  a1.issues.some((i) => i.code === 'NECK_NO_GEOMETRY' && i.severity === 'Critical')
  && a1.issues.some((i) => i.code === 'NO_RIG' && i.severity === 'High'));
check('analyzer file2 rigged: exactly 2 issues, both Medium (matches real tool)',
  a2.issues.length === 2 && a2.issues.every((i) => i.severity === 'Medium'),
  a2.issues.map((i) => `${i.code}/${i.severity}`).join(', '));
check('analyzer file2 rigged: components ~1,249 + collapsed UV ~13',
  t2.components >= 1187 && t2.components <= 1311 && t2.collapsedUvFaces >= 11 && t2.collapsedUvFaces <= 15,
  `components=${t2.components} collapsedUV=${t2.collapsedUvFaces}`);
check('analyzer file2 rigged: scores 95/95/93', a2.readiness.web.score === 95 && a2.readiness.game.score === 95 && a2.readiness.dcc.score === 93,
  `web=${a2.readiness.web.score} game=${a2.readiness.game.score} dcc=${a2.readiness.dcc.score}`);
check('analyzer file2 rigged: verdict "Cần xem lại" all profiles (real: Needs Review)',
  a2.readiness.web.verdict === 'Cần xem lại' && a2.readiness.game.verdict === 'Cần xem lại' && a2.readiness.dcc.verdict === 'Cần xem lại');
check('analyzer file3 NeckFix: scores 90/73/72', a3.readiness.web.score === 90 && a3.readiness.game.score === 73 && a3.readiness.dcc.score === 72,
  `web=${a3.readiness.web.score} game=${a3.readiness.game.score} dcc=${a3.readiness.dcc.score}`);
check('analyzer file3 NeckFix: verdict "Cần xem lại" all profiles',
  a3.readiness.web.verdict === 'Cần xem lại' && a3.readiness.game.verdict === 'Cần xem lại' && a3.readiness.dcc.verdict === 'Cần xem lại');

// ---------- 5) Mesh Cleaner reclassification ----------
console.log('\n=== Mesh Cleaner ===');
const g1 = analyzeGeometry(data.file1.positions, data.file1.indices, { uv: data.file1.uvs });
const g2 = analyzeGeometry(data.file2.positions, data.file2.indices, { uv: data.file2.uvs });
check('cleaner file1: duplicate verts 12,647 (INFO, not an error)', g1.duplicateVerts === 12647, `${g1.duplicateVerts}`);
check('cleaner file1: boundary edges 0 (welded topology)', g1.boundaryEdges === 0, `${g1.boundaryEdges}`);
check('cleaner file1: open edges (raw) 23,072 kept for Analyzer comparison', g1.openEdges === 23072, `${g1.openEdges}`);
check('cleaner file1: UV seams 10,229 measured only', g1.uvSeams === 10229, `${g1.uvSeams}`);
check('cleaner file1: 0 safe fixes -> Apply disabled even for static file', countSafeFixes(g1) === 0, `${countSafeFixes(g1)}`);
const c1 = cleanGeometry(data.file1.positions, data.file1.indices);
check('cleaner file1: clean does NOT weld (dups kept 12,647)', c1.removed.duplicateVerts === 0 && c1.after.duplicateVerts === 12647,
  `removed=${c1.removed.duplicateVerts} after=${c1.after.duplicateVerts}`);
check('cleaner file1: after clean verts kept 37,613, tris 50,000 (zero loss)',
  c1.positions.length / 3 === 37613 && c1.after.tris === 50000, `verts=${c1.positions.length / 3} tris=${c1.after.tris}`);
const plan1 = buildCleanPlan(g1);
check('cleaner file1: duplicates row is INFO (fixable=false)', plan1.find((r) => r.id === 'duplicates').fixable === false);
const c2 = cleanGeometry(data.file2.positions, data.file2.indices);
check('cleaner file2 rigged: clean does NOT weld (dups kept 12,671)', c2.removed.duplicateVerts === 0 && c2.after.duplicateVerts === 12671,
  `removed=${c2.removed.duplicateVerts} after=${c2.after.duplicateVerts}`);
check('cleaner file2 rigged: after clean verts kept 37,637, tris 50,000',
  c2.positions.length / 3 === 37637 && c2.after.tris === 50000, `verts=${c2.positions.length / 3} tris=${c2.after.tris}`);
check('cleaner file2 rigged: 0 safe fixes (analyze-only)', countSafeFixes(g2) === 0, `${countSafeFixes(g2)}`);
const cleanerApp = readSrc('js/cleaner-app.js');
check('cleaner app: analyze-only gate exists for skinned files',
  cleanerApp.includes('isAnalyzeOnly') &&
  cleanerApp.includes("t(lang, 'cleanAnalyzeOnly')") && I18N.en.cleanAnalyzeOnly.includes('Analyze only (UNSUPPORTED)') &&
  cleanerApp.includes("t(lang, 'cleanNoCleanup')") && I18N.en.cleanNoCleanup.includes('No cleanup needed'));
check('cleaner html: overlay label is Boundary edges, weld select removed',
  readSrc('tools/mesh-cleaner.html').includes('Boundary edges (cam)') && !readSrc('tools/mesh-cleaner.html').includes('sel-tolerance'));

// ---------- 6) Animation Retarget: FAIL / BLOCKED / REVIEW -> Apply ----------
console.log('\n=== Animation Retarget ===');
const wave = getClip('motifect-daily', 'wave_hello');
check('retarget: wave_hello clip exists (5.97s)', !!wave && wave.duration === 5.97);
const m2 = autoMap(data.file2.jointNames);
check('retarget file2 rigged: mapping 19/23', m2.mapped === 19, m2.summary);
check('retarget file2 rigged: Spine ambiguous + Chest missing HIGH',
  m2.warnings.some((w) => w.role === 'spine' && w.level === 'High')
  && m2.warnings.some((w) => w.role === 'chest' && w.level === 'High'));
const failR = generateRetarget([wave], { coverage: m2.mapped / 23, rigUsable: true, mapping: m2 });
check('retarget file2 rigged + wave_hello: FAIL (required role unresolved)',
  failR[0].status === 'FAIL', `status=${failR[0].status}`);
check('retarget file2 rigged: FAIL has exactly 3 High issues',
  failR[0].issues.length === 3 && failR[0].issues.every((i) => i.severity === 'High'),
  failR[0].issues.map((i) => i.text).join(' | '));
check('retarget file2 rigged: FAIL note is the real message',
  failR[0].notes.includes('1 animation failed validation and cannot be applied'));
check('retarget file2 rigged: FAIL never applies, never exports',
  applySelected(failR, { confirmedReview: true }).applied.length === 0
  && exportableClips(failR, new Set(['wave_hello'])).length === 0);

const rig64 = generateRig('standard64', data.file3.height);
const m64 = autoMap(rig64.joints.map((j) => j.name));
check('retarget file3 NeckFix: Standard 64 = 64 joints', rig64.jointCount === 64);
check('retarget file3 NeckFix: mapping 23/23', m64.mapped === 23, m64.summary);
const blocked = generateRetarget([wave], { coverage: 1, rigUsable: true, mapping: m64, testRigScore: 68, rigAccepted: false });
check('retarget file3: Test Rig 68 WITHOUT accept -> BLOCKED (pure level)',
  blocked[0].status === 'BLOCKED', `status=${blocked[0].status}`);
check('retarget file3: BLOCKED never applies or exports',
  applySelected(blocked, { confirmedReview: true }).applied.length === 0
  && exportableClips(blocked, new Set(['wave_hello'])).length === 0);
const review = generateRetarget([wave], { coverage: 1, rigUsable: true, mapping: m64, testRigScore: 68, rigAccepted: true });
check('retarget file3: Test Rig 68 WITH accept -> REVIEW (0 Ready, 1 review)',
  review[0].status === 'REVIEW', `status=${review[0].status}`);
check('retarget file3: REVIEW blocked without confirm',
  applySelected(review, { confirmedReview: false }).applied.length === 0);
const applied = applySelected(review, { confirmedReview: true });
check('retarget file3: REVIEW applies after confirm -> APPLIED, export opens',
  applied.applied.length === 1 && applied.accepted.length === 1
  && exportableClips(review, new Set(applied.accepted)).join(',') === 'wave_hello');

// H6: explicit accept button exists; no auto-accept left in app.js.
const animHtml = readSrc('tools/animation.html');
const appJs = readSrc('js/app.js');
check('H6: "Vẫn chấp nhận bộ xương" button exists in animation.html',
  animHtml.includes('btn-accept-rig') && animHtml.includes('Vẫn chấp nhận bộ xương'));
check('H6: app.js has onAcceptRig handler', appJs.includes('onAcceptRig'));
check('H6: auto-accept line is gone from app.js',
  !appJs.includes('if (state.testRig && !state.testRig.passed) state.rigAccepted = true;'));

// Gate: retargetDone only after Apply.
const s = freshState();
computeSteps(s);
check('gate: fresh state -> Character active', s.stepStates.character === 'active' && nextStepLabel(s) === 'character');
s.character = { name: 'nv2' }; s.rigUsable = true; s.selectedClipIds.add('wave_hello');
s.retargetResults = [{ clipId: 'wave_hello', status: 'Ready' }];
computeSteps(s);
check('gate: retarget NOT done after Generate alone (Apply required)',
  s.stepStates.retarget === 'active' && nextStepLabel(s) === 'retarget');
s.appliedClipIds.add('wave_hello'); s.acceptedClipIds.add('wave_hello');
computeSteps(s);
check('gate: all steps done after Apply', Object.values(s.stepStates).every((v) => v === 'done'));

// ---------- 7) H3: generated rigs are geometrically valid ----------
console.log('\n=== H3 rig geometry ===');
for (const pid of ['basic35', 'standard64', 'advanced133']) {
  const r = generateRig(pid, 1.0);
  const names = new Set(r.joints.map((j) => j.name));
  const dangling = r.joints.filter((j) => j.parent && !names.has(j.parent));
  check(`rig H3 ${pid}: all parents exist`, dangling.length === 0, dangling.map((j) => `${j.name}->${j.parent}`).join(', '));
  const seen = new Map(); const dups = [];
  for (const j of r.joints) {
    const k = JSON.stringify(j.position);
    if (seen.has(k) && !((j.name === 'Pelvis' && seen.get(k) === 'Root') || (j.name === 'Root' && seen.get(k) === 'Pelvis'))) dups.push(`${seen.get(k)}=${j.name}@${k}`);
    else if (!seen.has(k)) seen.set(k, j.name);
  }
  check(`rig H3 ${pid}: no coincident joints (except Root/Pelvis)`, dups.length === 0, dups.join('; '));
  const posByName = {};
  r.joints.forEach((j) => { posByName[j.name] = j.position; });
  const zero = r.joints.filter((j) => j.parent && posByName[j.parent]
    && JSON.stringify(posByName[j.parent]) === JSON.stringify(j.position) && j.name !== 'Pelvis');
  check(`rig H3 ${pid}: no zero-length segments (except Root->Pelvis)`, zero.length === 0, zero.map((j) => `${j.parent}->${j.name}`).join(', '));
}
check('rig H3: Head parent is Neck02 on standard64/advanced133, Neck on basic35',
  generateRig('standard64', 1.0).joints.find((j) => j.name === 'Head').parent === 'Neck02'
  && generateRig('advanced133', 1.0).joints.find((j) => j.name === 'Head').parent === 'Neck02'
  && generateRig('basic35', 1.0).joints.find((j) => j.name === 'Head').parent === 'Neck');
check('rig H3: ToeTip parent is Toe (not Toe03)',
  parentOf('ToeTip_L', 'advanced133') === 'Toe_L' && parentOf('ToeTip_R', 'advanced133') === 'Toe_R');

// ---------- 8) Test Rig divergence (cross-check vs test-nv2.js output) ----------
console.log('\n=== Test Rig divergence (recorded by test-nv2.js) ===');
const nv2out = JSON.parse(fs.readFileSync(path.join(DIR, 'test-nv2.json'), 'utf8'));
const tr2 = nv2out.results.file2.clone.testRig;
const tr3 = nv2out.results.file3.clone.testRig;
check('testrig file2 rigged (real skin): 75/100 PASS', tr2.score === 75 && tr2.passed === true, `${tr2.score}/100`);
check('testrig file3 NeckFix (generated Standard 64): 83/100 PASS (was 85 before H2 ray-cast; 92 before H3)',
  tr3.score === 83 && tr3.passed === true, `${tr3.score}/100`);
check('testrig file3: divergence vs real FAIL 68/100 is documented, not forced',
  nv2out.results.file3.compare.testRig.real === 'FAIL 68/100' && nv2out.results.file3.compare.testRig.match === false);

// ---------- summary ----------
const summary = {
  files: {
    file1: { tris: data.file1.tris, verts: data.file1.verts, skins: 0 },
    file2: { tris: data.file2.tris, verts: data.file2.verts, skins: data.file2.skins, joints: data.file2.joints },
    file3: { tris: data.file3.tris, verts: data.file3.verts, skins: 0 },
  },
  packs: { total: TOTAL_CLIPS, motifectFirst: motif.clips[0].id, motifectLast: motif.clips[39].id, idleSearch: 2, walkSearch: 0 },
  analyzer: {
    file1: { web: a1.readiness.web.score, game: a1.readiness.game.score, dcc: a1.readiness.dcc.score, components: t1.components, collapsedUv: t1.collapsedUvFaces, tiny: t1.tinyFaces, openEdges: t1.openEdges, issues: a1.issues.length },
    file2: { web: a2.readiness.web.score, game: a2.readiness.game.score, dcc: a2.readiness.dcc.score, components: t2.components, collapsedUv: t2.collapsedUvFaces, issues: a2.issues.length },
    file3: { web: a3.readiness.web.score, game: a3.readiness.game.score, dcc: a3.readiness.dcc.score },
    verdicts: 'Cần xem lại (any issue -> review; only 0 issues -> Sẵn sàng)',
  },
  cleaner: { file1: { dups: g1.duplicateVerts, boundary: g1.boundaryEdges, safeFixes: countSafeFixes(g1), afterVerts: c1.positions.length / 3 }, file2: { dups: g2.duplicateVerts, boundary: g2.boundaryEdges, safeFixes: countSafeFixes(g2), afterVerts: c2.positions.length / 3 } },
  lodRigged: lods2.map((l) => l.triangles),
  textureRigged: { images: data.file2.textures.length, bytes: data.file2.textureSummary.totalBytes, texelDensity: Math.round(td2 * 10) / 10 },
  retopoRigged: { tris: rt2.tris, deviationMeanMm: Math.round(dev2.mean * 100000) / 100 },
  retarget: { file2: failR[0].status, file2HighIssues: failR[0].issues.length, file3Blocked: blocked[0].status, file3Review: review[0].status, file3Applied: applied.applied },
  testRig: { file2: tr2.score, file3clone: tr3.score, file3real: 'FAIL 68/100', divergenceDocumented: true },
  profiles: Object.fromEntries(Object.entries(PROFILES).map(([k, v]) => [k, v.bones.length])),
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail > 0) { console.log('FAILURES:', failures.join(', ')); process.exitCode = 1; }
