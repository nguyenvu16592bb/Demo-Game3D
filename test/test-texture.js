// test-texture.js — Texture Optimizer harness (Node, self-contained).
// Pure-function unit tests for js/texture-ops.js + REAL measurements on the
// nv2 GLBs in ~/workspace/nhanvat23 (read-only, NO copy into the repo).
// Run: node test/test-texture.js   (twice; both runs must be 0 FAIL)
import fs from 'node:fs';
import path from 'node:path';
import {
  LIMITS, analyzeUVs, checkUVOverflow, triangleArea3, triangleAreaUV,
  sumTriangleAreas, texelDensity, texelDensityRating, nextPow2,
  clampTextureDim, resizeDimensions, recommendMaxDim, estimateTextureBytes,
  formatMime, parseImageDimensions, listTexturesFromGLTF, summarizeTextures,
  validateLimits, generateBoxUVs, generatePlanarUVs, wrapUVsToTile,
  approximateVertexAO, normalMapFromHeight, buildOptimizationPlan,
} from '../js/texture-ops.js';
import { detectSkinnedGLTF, TEXTURE_RIGGED_WARNING } from '../js/skinned.js';

const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- minimal GLB reader (same pattern as test/test-nv2.js, inline) ----------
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

// ================= pure-function unit tests =================
console.log('--- pure: UV analysis ---');
check('analyzeUVs: empty -> null', analyzeUVs([]) === null);
{
  const a = analyzeUVs([0, 0, 0.5, 0.5, 1, 1, 1.2, -0.1]);
  check('analyzeUVs: count 4, overflow 1', a.count === 4 && a.overflowCount === 1, `overflow=${a.overflowCount}`);
  check('analyzeUVs: range U[0,1.2] V[-0.1,1]', approx(a.minU, 0) && approx(a.maxU, 1.2) && approx(a.minV, -0.1) && approx(a.maxV, 1));
  check('analyzeUVs: overflowFraction 0.25', approx(a.overflowFraction, 0.25));
  check('analyzeUVs: maxOverflow 0.2', approx(a.maxOverflow, 0.2));
  check('analyzeUVs: NaN counted, not crashing', analyzeUVs([0, 0, NaN, 0.5]).nanCount === 1);
}
check('checkUVOverflow: clean UVs ok', checkUVOverflow([0, 0, 1, 1]).ok === true);
check('checkUVOverflow: dirty UVs not ok', checkUVOverflow([0, 0, 1.01, 1]).ok === false);
check('checkUVOverflow: no UVs -> not ok', checkUVOverflow([]).ok === false);

console.log('--- pure: triangle areas + texel density ---');
{
  // right triangle in 3D: legs 2m x 3m -> area 3 m^2; UV legs 0.5 x 1 -> 0.25
  const pos = [0, 0, 0, 2, 0, 0, 0, 3, 0];
  const uv = [0, 0, 0.5, 0, 0, 1];
  check('triangleArea3: 2x3 right triangle = 3', approx(triangleArea3(pos, 0, 1, 2), 3));
  check('triangleAreaUV: 0.5x1 right triangle = 0.25', approx(triangleAreaUV(uv, 0, 1, 2), 0.25));
  const s = sumTriangleAreas(pos, uv, [0, 1, 2]);
  check('sumTriangleAreas: 1 tri', s.triCount === 1 && approx(s.worldArea, 3) && approx(s.uvArea, 0.25));
  // density = 1024 * sqrt(0.25/3) = 1024 * 0.288675 = 295.6 texels/m
  const d = texelDensity(0.25, 3, 1024);
  check('texelDensity: 1024*sqrt(0.25/3) ~ 295.6', d !== null && approx(d, 295.60, 0.1), `d=${d?.toFixed(2)}`);
  check('texelDensity: degenerate areas -> null', texelDensity(0, 3, 1024) === null && texelDensity(0.25, 0, 1024) === null);
  check('texelDensityRating: low/ok/high', texelDensityRating(50) === 'low' && texelDensityRating(512) === 'ok' && texelDensityRating(2048) === 'high' && texelDensityRating(null) === 'unknown');
}

console.log('--- pure: resize math ---');
check('nextPow2: 300->512, 1024->1024', nextPow2(300) === 512 && nextPow2(1024) === 1024);
check('clampTextureDim: caps at 4096', clampTextureDim(8192) === 4096 && clampTextureDim(100) === 100);
{
  const r = resizeDimensions(2048, 1024, 1024);
  check('resizeDimensions: 2048x1024 -> 1024x512', r.width === 1024 && r.height === 512 && r.changed === true, `${r.width}x${r.height}`);
  const r2 = resizeDimensions(512, 512, 1024);
  check('resizeDimensions: never upscales', r2.width === 512 && r2.changed === false);
  check('resizeDimensions: bad input -> null', resizeDimensions(0, 100, 1024) === null);
  check('recommendMaxDim: >2048 -> 1024', recommendMaxDim(4096, 4096) === 1024);
  check('recommendMaxDim: 1024 stays 512? no: 1024->512', recommendMaxDim(1024, 1024) === 512);
  check('recommendMaxDim: small stays', recommendMaxDim(256, 256) === 256);
}

console.log('--- pure: format estimates ---');
{
  const e = estimateTextureBytes(1024, 1024, 'webp', 0.85);
  check('estimateTextureBytes: raw 4 MiB for 1024x1024 RGBA', e.rawBytes === 1024 * 1024 * 4);
  check('estimateTextureBytes: webp < jpg < png estimates', estimateTextureBytes(1024, 1024, 'webp').estimatedBytes < estimateTextureBytes(1024, 1024, 'jpg').estimatedBytes
    && estimateTextureBytes(1024, 1024, 'jpg').estimatedBytes < estimateTextureBytes(1024, 1024, 'png').estimatedBytes);
  check('estimateTextureBytes: bad input -> null', estimateTextureBytes(0, 0, 'png') === null);
  check('formatMime: png/jpg/webp', formatMime('png') === 'image/png' && formatMime('jpg') === 'image/jpeg' && formatMime('webp') === 'image/webp');
}

console.log('--- pure: image dimension parsing ---');
{
  // synthetic minimal PNG header: signature + IHDR with 640x480
  const png = Buffer.alloc(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png.writeUInt32BE(13, 8); png.write('IHDR', 12);
  png.writeUInt32BE(640, 16); png.writeUInt32BE(480, 20);
  const d = parseImageDimensions(png);
  check('parseImageDimensions: synthetic PNG 640x480', d && d.width === 640 && d.height === 480 && d.format === 'png', JSON.stringify(d));
  check('parseImageDimensions: garbage -> null', parseImageDimensions(Buffer.from('hello world!')) === null);
  check('parseImageDimensions: too short -> null', parseImageDimensions(Buffer.from([1, 2, 3])) === null);
}

console.log('--- pure: glTF texture list ---');
{
  const gltf = {
    images: [
      { name: 'a', mimeType: 'image/jpeg', bufferView: 0 },
      { name: 'b', mimeType: 'image/png', bufferView: 1 },
      { name: 'external', uri: 'tex.png' },
    ],
    bufferViews: [{ byteLength: 1000 }, { byteLength: 2000 }],
    textures: [{ source: 0 }, { source: 1 }],
    materials: [{ name: 'mat1', pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, normalTexture: { index: 1 } }],
  };
  const list = listTexturesFromGLTF(gltf);
  check('listTexturesFromGLTF: 3 images', list.length === 3);
  check('listTexturesFromGLTF: byteLength from bufferView', list[0].byteLength === 1000 && list[1].byteLength === 2000);
  check('listTexturesFromGLTF: external image byteLength null', list[2].byteLength === null);
  check('listTexturesFromGLTF: usedByMaterials tracked', list[0].usedByMaterials.includes('mat1') && list[1].usedByMaterials.includes('mat1'));
  const s = summarizeTextures(list);
  check('summarizeTextures: total 3000, count 3, embedded 2', s.totalBytes === 3000 && s.count === 3 && s.embedded === 2, JSON.stringify(s));
}

console.log('--- pure: limits + UV generation + bake approximations ---');
check('validateLimits: 100MB/500k ok boundary', validateLimits({ fileBytes: 100 * 1024 * 1024, triangles: 500000 }).ok === true);
check('validateLimits: over 100MB fails', validateLimits({ fileBytes: 100 * 1024 * 1024 + 1, triangles: 10 }).ok === false);
check('validateLimits: over 500k tris fails', validateLimits({ fileBytes: 10, triangles: 500001 }).ok === false);
{
  const pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const box = generateBoxUVs(pos);
  check('generateBoxUVs: 4 verts -> 8 values, all finite', box.length === 8 && [...box].every(Number.isFinite));
  const planar = generatePlanarUVs(pos, 'xy', 1);
  check('generatePlanarUVs: xy plane copies x,y', approx(planar[2], 1) && approx(planar[3], 0) && approx(planar[4], 0) && approx(planar[5], 1));
  const wrapped = wrapUVsToTile([1.2, -0.3, 2.0, 0.5]);
  check('wrapUVsToTile: into [0,1)', approx(wrapped[0], 0.2, 1e-6) && approx(wrapped[1], 0.7, 1e-6) && approx(wrapped[2], 0, 1e-6) && wrapped.every((v) => v >= 0 && v < 1));
  // flat quad: 2 triangles, all normals +Z -> AO proxy ~1 everywhere (flat/open)
  const qpos = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const qnor = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  const ao = approximateVertexAO(qpos, qnor, [0, 1, 2, 0, 2, 3]);
  check('approximateVertexAO: flat quad AO ~1.0', ao.length === 4 && [...ao].every((v) => v >= 0.99 && v <= 1.0), `[${[...ao].map((v) => v.toFixed(2))}]`);
  check('approximateVertexAO: no indices -> all 1', [...approximateVertexAO(qpos, qnor, null)].every((v) => v === 1));
  // flat heightfield -> normal map straight up: R~128 G~128 B~255
  const nm = normalMapFromHeight(new Float32Array(16).fill(0.5), 4, 4, 1);
  check('normalMapFromHeight: flat -> (128,128,255)', nm[0] === 128 && nm[1] === 128 && nm[2] === 255, `(${nm[0]},${nm[1]},${nm[2]})`);
  check('normalMapFromHeight: size w*h*3', nm.length === 4 * 4 * 3);
  // slope in +x: R channel must move away from 128
  const slope = new Float32Array(16);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) slope[y * 4 + x] = x / 3;
  const nm2 = normalMapFromHeight(slope, 4, 4, 1);
  check('normalMapFromHeight: x-slope tilts R channel', nm2[3] !== 128, `R=${nm2[3]}`);
}
{
  const plan = buildOptimizationPlan(
    { missingUV: true, uvOverflow: true, overflowCount: 12, textures: [{ index: 0, name: 'base', width: 2048, height: 1024 }] },
    { maxDim: 1024, format: 'webp', quality: 0.85, bakeAO: true });
  check('buildOptimizationPlan: gen-uv + resize + compress + bake-ao steps',
    plan.steps.some((s) => s.id === 'gen-uv') && plan.steps.some((s) => s.id === 'resize-0')
    && plan.steps.some((s) => s.id === 'compress-0') && plan.steps.some((s) => s.id === 'bake-ao'));
  check('buildOptimizationPlan: resize step label shows 2048x1024 -> 1024x512',
    plan.steps.find((s) => s.id === 'resize-0').label.includes('1024×512'));
  check('buildOptimizationPlan: overflow step is warning-only (applies=false)',
    plan.steps.find((s) => s.id === 'fix-overflow').applies === false);
}

// Rigged files are ACCEPTED (user decision 2026-11-29): UV/texture are
// measured and optimized exactly like a static file, with a clone
// warning that skin weights + skeleton binding are NOT kept in the
// exported (static) GLB. This deliberately goes beyond the real
// 3DLabTools Texture Optimizer, which REFUSES skinned meshes.
console.log('--- pure: rigged-file detection + warning ---');
check('detectSkinnedGLTF: {} -> not skinned', detectSkinnedGLTF({}).isSkinned === false);
{
  const s = detectSkinnedGLTF({ skins: [{ joints: [0, 1] }], nodes: [{ skin: 0 }] });
  check('detectSkinnedGLTF: skins + skinned node -> skinned, 1 skin / 2 joints',
    s.isSkinned === true && s.skinCount === 1 && s.jointCount === 2, s.reasons.join(', '));
  check('detectSkinnedGLTF: animations alone do NOT make a file skinned',
    detectSkinnedGLTF({ animations: [{ name: 'walk' }] }).isSkinned === false);
}
check('TEXTURE_RIGGED_WARNING: exact clone wording (UV/texture only, skin NOT kept, static GLB export)',
  TEXTURE_RIGGED_WARNING === 'Mô hình đã rig (skinned): Texture Optimizer chỉ xử lý UV và texture. Trọng số skin và liên kết bộ xương KHÔNG được giữ lại ở file xuất — file xuất là GLB tĩnh.');
{
  // A rigged file gets a NORMAL optimization plan (accepted, not refused).
  const plan = buildOptimizationPlan(
    { missingUV: false, uvOverflow: false, textures: [{ index: 0, name: 'base', width: 1024, height: 1024 }] },
    { maxDim: 512, format: 'webp' });
  check('buildOptimizationPlan: rigged file is NOT refused — plan has resize+compress steps, no refusal flag',
    plan.steps.some((s) => s.id === 'resize-0' && s.applies) &&
    plan.steps.some((s) => s.id === 'compress-0') && !('blocked' in plan),
    `${plan.steps.length} steps`);
}

// ================= REAL nv2 files =================
console.log('--- real nv2 GLBs (read-only) ---');
const EXPECTED_IMAGES = [
  { name: 'nhanvat2_glb_normal', mimeType: 'image/jpeg', byteLength: 270737 },
  { name: 'nhanvat2_glb_basecolor', mimeType: 'image/jpeg', byteLength: 416663 },
  { name: 'nhanvat2_glb_rm', mimeType: 'image/jpeg', byteLength: 245131 },
];
const EXPECTED_TOTAL = 270737 + 416663 + 245131; // 932,531 B

function analyzeReal(file, label) {
  const full = path.join(NV2, file);
  const buf = fs.readFileSync(full);
  const g = parseGLB(full);
  console.log(`\n== ${label}: ${file} (${buf.length} B) ==`);
  const list = listTexturesFromGLTF(g.json);
  const sum = summarizeTextures(list);
  console.log(`  textures: ${list.map((t) => `${t.name} ${t.mimeType} ${t.byteLength}B`).join(' | ')}`);
  console.log(`  total texture bytes: ${sum.totalBytes} (embedded ${sum.embedded}/${sum.count})`);
  // per-image dimensions from BIN bytes
  const dims = list.map((t) => {
    if (t.bufferView === null || t.bufferView === undefined) return null;
    const bv = g.json.bufferViews[t.bufferView];
    const bytes = g.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    return parseImageDimensions(bytes);
  });
  console.log(`  dims: ${dims.map((d) => d ? `${d.width}x${d.height} ${d.format}` : 'null').join(' | ')}`);
  // UV stats per primitive
  let tris = 0, prims = 0, missingUV = 0;
  const uvReports = [];
  for (const mesh of g.json.meshes || []) {
    for (const prim of mesh.primitives) {
      prims++;
      const pos = readAccessor(g, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(g, prim.indices) : null;
      tris += Math.round((idx ? idx.count : pos.count) / 3);
      if (prim.attributes.TEXCOORD_0 === undefined) { missingUV++; uvReports.push({ prim: prims - 1, hasUV: false }); continue; }
      const uv = readAccessor(g, prim.attributes.TEXCOORD_0);
      const a = analyzeUVs(Array.from(uv.data));
      const areas = sumTriangleAreas(Array.from(pos.data), Array.from(uv.data), idx ? Array.from(idx.data) : null);
      const dens = texelDensity(areas.uvArea, areas.worldArea, 1024);
      uvReports.push({ prim: prims - 1, hasUV: true, count: a.count, rangeU: [a.minU, a.maxU], rangeV: [a.minV, a.maxV], overflow: a.overflowCount, uvArea: areas.uvArea, worldArea: areas.worldArea, density1024: dens });
      console.log(`  prim${prims - 1}: UV ${a.count} U[${a.minU.toFixed(4)},${a.maxU.toFixed(4)}] V[${a.minV.toFixed(4)},${a.maxV.toFixed(4)}] overflow=${a.overflowCount} uvArea=${areas.uvArea.toFixed(4)} worldArea=${areas.worldArea.toFixed(4)}m² texelDensity@1024=${dens === null ? 'null' : dens.toFixed(1) + ' tex/m (' + texelDensityRating(dens) + ')'}`);
    }
  }
  console.log(`  meshes=${(g.json.meshes || []).length} prims=${prims} tris=${tris} missingUV prims=${missingUV}`);
  return { buf, g, list, sum, dims, uvReports, tris, prims, missingUV };
}

{
  const r = analyzeReal('nhanvat2_1.glb', 'nv2 file1 (mesh-only, 50k tris)');
  check('nv2_1: 3 textures, exact names/mimes/sizes',
    r.list.length === 3 && EXPECTED_IMAGES.every((e, i) => r.list[i].name === e.name && r.list[i].mimeType === e.mimeType && r.list[i].byteLength === e.byteLength),
    r.list.map((t) => `${t.name}:${t.byteLength}`).join(','));
  check('nv2_1: total texture bytes 932,531', r.sum.totalBytes === EXPECTED_TOTAL, `${r.sum.totalBytes}`);
  check('nv2_1: all 3 images are 1024x1024 JPEG', r.dims.every((d) => d && d.width === 1024 && d.height === 1024 && d.format === 'jpg'));
  check('nv2_1: all textures used by tripo_mat', r.list.every((t) => t.usedByMaterials.some((m) => m.startsWith('tripo_mat'))));
  check('nv2_1: 50,000 tris (within 500k bake limit)', r.tris === 50000, `tris=${r.tris}`);
  check('nv2_1: every prim has UVs', r.missingUV === 0 && r.uvReports.every((u) => u.hasUV));
  const u0 = r.uvReports[0];
  check('nv2_1: UV count 37,613', u0.count === 37613, `count=${u0.count}`);
  check('nv2_1: UV range [0.0005, 0.9995] both axes', approx(u0.rangeU[0], 0.0005, 1e-4) && approx(u0.rangeU[1], 0.9995, 1e-4) && approx(u0.rangeV[0], 0.0005, 1e-4) && approx(u0.rangeV[1], 0.9995, 1e-4));
  check('nv2_1: UV overflow 0 (inside [0,1])', u0.overflow === 0);
  check('nv2_1: texel density @1024 finite + positive', u0.density1024 !== null && u0.density1024 > 0, `${u0.density1024?.toFixed(1)} tex/m`);
  check('nv2_1: file within 100MB limit', validateLimits({ fileBytes: r.buf.length, triangles: r.tris }).ok === true);
  // resize plan for the real 1024 textures: 1024 -> 512 recommended
  const rec = recommendMaxDim(1024, 1024);
  check('nv2_1: recommendMaxDim(1024) = 512', rec === 512);
  const plan = buildOptimizationPlan({ missingUV: false, uvOverflow: false, textures: r.list.map((t, i) => ({ index: i, name: t.name, width: 1024, height: 1024 })) }, { maxDim: 512, format: 'webp' });
  check('nv2_1: plan resizes all 3 textures 1024->512', plan.steps.filter((s) => s.id.startsWith('resize-') && s.applies).length === 3);
}

{
  const r = analyzeReal('nhanvat2_Rigged.glb', 'nv2 file2 (rigged, 21 bones)');
  check('nv2_Rigged: same 3 textures, same byte sizes as file1',
    r.list.length === 3 && EXPECTED_IMAGES.every((e, i) => r.list[i].name === e.name && r.list[i].byteLength === e.byteLength));
  check('nv2_Rigged: total texture bytes 932,531', r.sum.totalBytes === EXPECTED_TOTAL);
  check('nv2_Rigged: all 1024x1024 JPEG', r.dims.every((d) => d && d.width === 1024 && d.height === 1024));
  check('nv2_Rigged: UV count 37,637, overflow 0', r.uvReports[0].count === 37637 && r.uvReports[0].overflow === 0, `count=${r.uvReports[0].count}`);
  check('nv2_Rigged: texel density @1024 finite', r.uvReports[0].density1024 !== null && r.uvReports[0].density1024 > 0);
  // Rigged file ACCEPTED (user decision 2026-11-29): detected as skinned,
  // but UV/texture measurement and the optimization plan run exactly like
  // the static file — no refusal anywhere.
  const skin = detectSkinnedGLTF(r.g.json);
  check('nv2_Rigged: detected as skinned (1 skin, 21 joints)',
    skin.isSkinned === true && skin.skinCount === 1 && skin.jointCount === 21, skin.reasons.join(', '));
  const rigPlan = buildOptimizationPlan(
    { missingUV: false, uvOverflow: false, textures: r.list.map((t, i) => ({ index: i, name: t.name, width: 1024, height: 1024 })) },
    { maxDim: 512, format: 'webp' });
  check('nv2_Rigged: ACCEPTED — plan resizes all 3 textures 1024->512 + compresses (not refused)',
    rigPlan.steps.filter((s) => s.id.startsWith('resize-') && s.applies).length === 3 &&
    rigPlan.steps.filter((s) => s.id.startsWith('compress-')).length === 3 && !('blocked' in rigPlan));
}

{
  const r = analyzeReal('nhanvat2_NeckFix.glb', 'nv2 file3 (NeckFix, +neck cylinder)');
  check('nv2_NeckFix: same 3 textures, same byte sizes',
    r.list.length === 3 && EXPECTED_IMAGES.every((e, i) => r.list[i].name === e.name && r.list[i].byteLength === e.byteLength));
  check('nv2_NeckFix: 2 prims (body + neck cylinder)', r.prims === 2, `prims=${r.prims}`);
  check('nv2_NeckFix: body prim UV overflow 0', r.uvReports[0].overflow === 0);
  // Neck cylinder prim: every UV is exactly (0,1) — degenerate, zero UV area.
  const neck = r.uvReports[1];
  check('nv2_NeckFix: neck prim UVs all (0,1) — degenerate, uvArea 0',
    neck.hasUV && approx(neck.rangeU[0], 0) && approx(neck.rangeU[1], 0) && approx(neck.rangeV[0], 1) && approx(neck.rangeV[1], 1) && approx(neck.uvArea, 0),
    `U[${neck.rangeU}] V[${neck.rangeV}] uvArea=${neck.uvArea}`);
  check('nv2_NeckFix: neck prim texel density null (uvArea 0 — honest, not faked)',
    neck.density1024 === null);
}

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
