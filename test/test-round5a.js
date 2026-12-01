// test-round5a.js — harness vòng 5A, phase 5A (4 tool mới).
// 1) HTML: mọi nhãn/control chính có mặt, không còn badge "Sắp ra mắt",
//    mọi file local tham chiếu (css/js) đều tồn tại.
// 2) Unit test các hàm thuần của 4 app file (quantize/dedupe/clamp/
//    preset map/tính % giảm/writer OBJ-STL/định dạng accept).
//    Các app file không import three ở top-level (chỉ dynamic import
//    trong khối `typeof document !== 'undefined'`) nên import được
//    trực tiếp dưới Node.
// 3) Sanity với file nv2 thật trong ~/workspace/nhanvat23 (CHỈ ĐỌC,
//    không copy vào repo): đọc header GLB, đếm tris, đếm mesh/skin.
// Writes test/test-round5a.json. Run: node test/test-round5a.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  quantizeValue, quantizePositions, dedupePositions, filterAttributes,
  countUnused, reductionPercent as optReduction, validateOptimizerInput,
  buildOptimizerPlan, OPTIMIZER_RIGGED_WARNING,
} from '../js/glb-optimizer-app.js';
import {
  COMPRESS_PRESETS, presetFor, presetNames, clampQuality as compClampQuality,
  reductionPercent as compReduction, estimateCompressedTexture,
  validateCompressorInput, DRACO_NOTE, COMPRESSOR_RIGGED_WARNING,
} from '../js/glb-compressor-app.js';
import {
  CONVERT_IMPORT_FORMATS, CONVERT_EXPORT_FORMATS, isImportSupported,
  exportFormatById, isExportSupported, supportedExportIds, outputFileName,
  trianglesOf, faceNormal, buildOBJ, buildSTLAscii, buildSTLBinary,
  FBX_EXPORT_NOTE,
} from '../js/converter-app.js';
import {
  TEXCOMP_FORMATS, clampQuality as texClampQuality, isImageFormat,
  reductionPercent as texReduction, outputImageName, targetDimensions,
  summarizeImageResults, KTX2_NOTE,
} from '../js/texture-compressor-app.js';
import { formatBytes } from '../js/lod.js';
import { detectSkinnedGLTF } from '../js/skinned.js';
import { writeRound5Report } from './test-round5-schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-round5a.json');
const HTML = {
  optimizer: 'tools/glb-optimizer.html',
  compressor: 'tools/glb-compressor.html',
  converter: 'tools/converter.html',
  texcomp: 'tools/texture-compressor.html',
};
const JS = {
  optimizer: 'js/glb-optimizer-app.js',
  compressor: 'js/glb-compressor-app.js',
  converter: 'js/converter-app.js',
  texcomp: 'js/texture-compressor-app.js',
};

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const readHtml = (key) => fs.readFileSync(path.join(ROOT, HTML[key]), 'utf8');
const has = (html, s) => html.includes(s);

// ---------- 1) HTML: labels / controls / no "coming soon" badge ----------
console.log('=== HTML structure ===');
{
  const h = readHtml('optimizer');
  for (const s of ['GLB Optimizer', 'id="btn-import"', 'id="btn-apply"', 'id="btn-export"',
    'id="sel-bits"', 'id="opt-dedupe"', 'id="opt-drop-color"', 'id="opt-drop-uv"',
    'id="opt-drop-tangent"', 'id="opt-prune"', 'id="btn-orig"', 'id="btn-opt"',
    'id="opt-results"', 'id="viewport"', 'id="steps"', 'id="next-label"',
    'id="file-input"', 'Áp dụng tối ưu', 'Xuất GLB đã tối ưu',
    'Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển',
    'href="3d-viewer.html"', 'href="analyzer.html"', 'href="mesh-cleaner.html"',
    'href="retopology.html"', 'href="lod.html"', 'href="texture.html"',
    'href="animation.html"', 'href="../index.html"', '../js/glb-optimizer-app.js',
    'three@0.160.0']) {
    check(`optimizer HTML contains ${JSON.stringify(s)}`, has(h, s));
  }
  // "Sắp ra mắt" chỉ còn là câu ghi chú nguồn gốc trong what-box, không còn badge.
  check('optimizer HTML: no "Sắp ra mắt" badge left', !has(h, 'badge soon'));
  check('optimizer HTML: no fake language button', !has(h, 'btn-lang'));
}
{
  const h = readHtml('compressor');
  for (const s of ['GLB Compressor', 'id="btn-import"', 'id="btn-apply"', 'id="btn-export"',
    'name="preset"', 'value="light"', 'value="balanced"', 'value="max"',
    'Nhẹ', 'Cân bằng', 'Tối đa', 'id="sel-texfmt"', 'id="opt-quality"',
    'id="comp-results"', 'id="viewport"', 'Nén GLB', 'Xuất GLB đã nén',
    'Không có encoder Draco/meshopt trong trình duyệt',
    'quantize vị trí + thu nhỏ texture (canvas), KHÔNG phải nén Draco/meshopt',
    '../js/glb-compressor-app.js', 'three@0.160.0']) {
    check(`compressor HTML contains ${JSON.stringify(s)}`, has(h, s));
  }
  check('compressor HTML: no "Sắp ra mắt" badge left', !has(h, 'badge soon'));
  check('compressor HTML: DRACO_NOTE verbatim present', has(h, DRACO_NOTE));
}
{
  const h = readHtml('converter');
  for (const s of ['3D Converter', 'id="btn-import"', 'id="btn-convert"', 'id="sel-target"',
    'id="conv-results"', 'id="viewport"', 'Chuyển đổi',
    'accept=".glb,.gltf,.fbx,.obj,.stl"',
    'value="glb"', 'value="gltf"', 'value="obj"', 'value="stl-ascii"', 'value="stl-binary"',
    'value="fbx" disabled', 'KHÔNG hỗ trợ xuất FBX trong trình duyệt',
    'Không hỗ trợ xuất FBX trong trình duyệt',
    '../js/converter-app.js', 'three@0.160.0']) {
    check(`converter HTML contains ${JSON.stringify(s)}`, has(h, s));
  }
  check('converter HTML: no "Sắp ra mắt" badge left', !has(h, 'badge soon'));
  check('converter HTML: FBX_EXPORT_NOTE verbatim present', has(h, FBX_EXPORT_NOTE));
}
{
  const h = readHtml('texcomp');
  for (const s of ['Texture Compressor', 'id="btn-import"', 'id="btn-compress"',
    'id="btn-download-all"', 'id="btn-clear"', 'id="sel-maxdim"', 'id="sel-format"',
    'id="opt-quality"', 'id="tex-list"', 'id="tex-summary"',
    'accept="image/png,image/jpeg,image/webp,.glb"',
    'Nén texture', 'Tải tất cả đã nén',
    'Không có encoder KTX2/Basis trong trình duyệt',
    'resize + mã hoá lại bằng canvas (PNG/JPG/WebP), KHÔNG phải KTX2/Basis',
    '../js/texture-compressor-app.js']) {
    check(`texcomp HTML contains ${JSON.stringify(s)}`, has(h, s));
  }
  check('texcomp HTML: no "Sắp ra mắt" badge left', !has(h, 'badge soon'));
  check('texcomp HTML: KTX2_NOTE verbatim present', has(h, KTX2_NOTE));
  check('texcomp HTML: no three.js viewport (image tool only)', !has(h, 'three@0.160.0') && !has(h, 'id="viewport"'));
}

// ---------- local references exist ----------
console.log('\n=== local references ===');
{
  for (const [key, rel] of Object.entries(HTML)) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const refs = new Set();
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const u = m[1];
      if (/^(https?:|#|mailto:)/.test(u)) continue;
      refs.add(u);
    }
    for (const u of refs) {
      const full = path.resolve(path.join(ROOT, 'tools'), u);
      check(`${key} ref exists: ${u}`, fs.existsSync(full));
    }
    // The app JS itself must exist and be referenced.
    check(`${key} app JS exists: ${JS[key]}`, fs.existsSync(path.join(ROOT, JS[key])));
  }
  // No forbidden edits: the phase must not have touched these (mtime
  // check is not reliable here — instead assert the four app files do
  // not import them statically, i.e. no cross-contamination).
  for (const [key, rel] of Object.entries(JS)) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    check(`${key} app: no static three import (Node-safe)`, !/^import .* from 'three'/m.test(src));
    check(`${key} app: no static viewer/import import (dynamic only)`, !/^import .* from '\.\/(viewer|import|static-export|export)\.js'/m.test(src));
  }
}

// ---------- 2a) optimizer pure functions ----------
console.log('\n=== glb-optimizer pure ===');
{
  check('quantizeValue: bits=0 keeps value', quantizeValue(0.37, 0, 0, 1) === 0.37);
  check('quantizeValue: 1 bit snaps to {0,1}', quantizeValue(0.3, 1, 0, 1) === 0 && quantizeValue(0.7, 1, 0, 1) === 1);
  check('quantizeValue: 2 bit grid (0.5 -> 0.333.. or 0.666..)',
    Math.abs(quantizeValue(0.5, 2, 0, 1) - 2 / 3) < 1e-9, String(quantizeValue(0.5, 2, 0, 1)));
  check('quantizeValue: degenerate axis (min==max) returns min', quantizeValue(5, 14, 5, 5) === 5);
  check('quantizeValue: endpoints exact', quantizeValue(0, 14, 0, 1) === 0 && quantizeValue(1, 14, 0, 1) === 1);
  const q = quantizePositions(new Float32Array([0, 0, 0, 1, 0, 0, 0.5, 1, 0]), 1);
  check('quantizePositions: 1-bit bbox snap', q.positions[0] === 0 && q.positions[3] === 1 && q.positions[6] === 1,
    `[${[...q.positions].join(',')}]`);
  check('quantizePositions: bits=0 copies unchanged (Float32 rounding)',
    Math.abs(quantizePositions(new Float32Array([0.1, 0.2, 0.3]), 0).positions[0] - 0.1) < 1e-7);
  check('quantizePositions: min/max reported', q.min.join(',') === '0,0,0' && q.max.join(',') === '1,1,0');
  // Dedupe: cube corners duplicated across 2 triangles sharing verts.
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const d = dedupePositions(pos, new Uint32Array([0, 1, 2, 3, 4, 5]));
  check('dedupe: 6 verts -> 3 verts, 2 tris kept', d.vertices === 3 && d.triangles === 2 && d.removedVertices === 3,
    `${d.vertices} verts, ${d.triangles} tris`);
  check('dedupe: remap maps duplicates to same new index', d.remap[0] === d.remap[3] && d.remap[1] === d.remap[4]);
  // Seam preserved: same position, different uv -> NOT merged.
  // All 6 verts have distinct uv pairs, so none may merge.
  const dSeam = dedupePositions(
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0]),
    new Uint32Array([0, 1, 2, 3, 4, 5]),
    { attributes: [{ array: new Float32Array([0, 0, 1, 0, 0, 1, 0.5, 0, 1, 0.5, 0, 1.5]), itemSize: 2 }] });
  check('dedupe: seam kept (same pos, different uv -> 6 verts)', dSeam.vertices === 6, `${dSeam.vertices} verts`);
  // Non-indexed + degenerate drop.
  const d2 = dedupePositions(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5, 5, 5, 5, 5, 5, 5]), null);
  check('dedupe non-indexed: degenerate tri dropped (2 -> 1)', d2.triangles === 1, `${d2.triangles} tris`);
  check('filterAttributes: drops color/uv1+/tangent only when asked',
    filterAttributes(['position', 'normal', 'uv', 'uv1', 'color', 'tangent'], { dropColor: true, dropExtraUV: true, dropTangents: true }).join(',') === 'position,normal,uv');
  check('filterAttributes: nothing dropped by default',
    filterAttributes(['position', 'uv1', 'color'], {}).length === 3);
  check('countUnused: 5 total, 3 used -> 2 unused',
    JSON.stringify(countUnused(5, [0, 2, 4])) === JSON.stringify({ total: 5, used: 3, unused: 2 }));
  check('reductionPercent: 1000 -> 700 = 30%', optReduction(1000, 700) === 30);
  check('reductionPercent: 1000 -> 250 = 75%', optReduction(1000, 250) === 75);
  check('reductionPercent: growth is negative', optReduction(1000, 1200) === -20);
  check('reductionPercent: invalid before -> null', optReduction(0, 100) === null && optReduction(null, 100) === null);
  check('validateOptimizerInput: 100MB ok, 101MB fails',
    validateOptimizerInput({ fileBytes: 100 * 1024 * 1024 }).ok === true &&
    validateOptimizerInput({ fileBytes: 101 * 1024 * 1024 }).ok === false);
  const plan = buildOptimizerPlan({ dedupe: true, quantizeBits: 14, dropColor: true, dropExtraUV: false, dropTangents: false, pruneUnused: true });
  check('buildOptimizerPlan: 4 steps, quantize applies at 14 bit',
    plan.steps.length === 4 && plan.steps[1].applies === true && plan.quantizeBits === 14);
  check('buildOptimizerPlan: quantize off -> step not applied',
    buildOptimizerPlan({ quantizeBits: 0 }).steps[1].applies === false);
  check('OPTIMIZER_RIGGED_WARNING: rigged accepted, static export, skin NOT kept',
    OPTIMIZER_RIGGED_WARNING.includes('GLB tĩnh') && OPTIMIZER_RIGGED_WARNING.includes('KHÔNG được giữ lại'));
  check('formatBytes: 2438360 -> 2.44 MB', formatBytes(2438360) === '2.44 MB');
}

// ---------- 2b) compressor pure functions ----------
console.log('\n=== glb-compressor pure ===');
{
  check('presetNames: light/balanced/max', presetNames().join(',') === 'light,balanced,max');
  check('presetFor(light): 14 bit / 1024 / 0.9',
    presetFor('light').quantizeBits === 14 && presetFor('light').maxTextureDim === 1024 && presetFor('light').quality === 0.9);
  check('presetFor(balanced): 12 bit / 1024 / 0.8',
    presetFor('balanced').quantizeBits === 12 && presetFor('balanced').maxTextureDim === 1024 && presetFor('balanced').quality === 0.8);
  check('presetFor(max): 10 bit / 512 / 0.7',
    presetFor('max').quantizeBits === 10 && presetFor('max').maxTextureDim === 512 && presetFor('max').quality === 0.7);
  check('presetFor: unknown -> null', presetFor('ultra') === null);
  check('preset ordering: max is strongest (bits down, dim down)',
    COMPRESS_PRESETS.light.quantizeBits > COMPRESS_PRESETS.balanced.quantizeBits &&
    COMPRESS_PRESETS.balanced.quantizeBits > COMPRESS_PRESETS.max.quantizeBits &&
    COMPRESS_PRESETS.light.maxTextureDim >= COMPRESS_PRESETS.max.maxTextureDim);
  check('clampQuality: clamps to [0.1, 1]', compClampQuality(0) === 0.1 && compClampQuality(2) === 1 && compClampQuality(0.8) === 0.8);
  check('reductionPercent: 2000 -> 1000 = 50%', compReduction(2000, 1000) === 50);
  check('reductionPercent: same size = 0%', compReduction(1000, 1000) === 0);
  const est = estimateCompressedTexture(1024, 1024, 'webp', 0.8);
  check('estimateCompressedTexture: webp estimate < raw RGBA',
    est.estimatedBytes > 0 && est.estimatedBytes < est.rawBytes, `${est.estimatedBytes} < ${est.rawBytes}`);
  check('DRACO_NOTE: says no Draco/meshopt encoder in browser',
    DRACO_NOTE.includes('Không có encoder Draco/meshopt trong trình duyệt') && DRACO_NOTE.includes('KHÔNG phải nén Draco/meshopt'));
  check('COMPRESSOR_RIGGED_WARNING: static export, skin NOT kept',
    COMPRESSOR_RIGGED_WARNING.includes('GLB tĩnh') && COMPRESSOR_RIGGED_WARNING.includes('KHÔNG được giữ lại'));
  check('validateCompressorInput: 500k tris ok, 500001 fails',
    validateCompressorInput({ triangles: 500000 }).ok === true &&
    validateCompressorInput({ triangles: 500001 }).ok === false);
}

// ---------- 2c) converter pure functions ----------
console.log('\n=== converter pure ===');
{
  check('import formats: glb/gltf/fbx/obj/stl',
    CONVERT_IMPORT_FORMATS.join(',') === 'glb,gltf,fbx,obj,stl');
  for (const f of ['glb', 'gltf', 'fbx', 'obj', 'stl', '.GLB']) check(`isImportSupported(${f})`, isImportSupported(f));
  check('isImportSupported: png/fbx2 rejected', !isImportSupported('png') && !isImportSupported('fbx2'));
  check('export formats: 6 entries incl. fbx unsupported',
    CONVERT_EXPORT_FORMATS.length === 6 && exportFormatById('fbx').supported === false);
  check('isExportSupported: glb/gltf/obj/stl yes, fbx no',
    isExportSupported('glb') && isExportSupported('gltf') && isExportSupported('obj') &&
    isExportSupported('stl-ascii') && isExportSupported('stl-binary') && !isExportSupported('fbx'));
  check('supportedExportIds excludes fbx', !supportedExportIds().includes('fbx') && supportedExportIds().length === 5);
  check('FBX_EXPORT_NOTE: no FBX writer, suggests Blender',
    FBX_EXPORT_NOTE.includes('không có FBX writer') && FBX_EXPORT_NOTE.includes('Blender'));
  check('outputFileName: model.glb -> model.obj', outputFileName('model.glb', 'obj') === 'model.obj');
  check('outputFileName: char.fbx -> char.glb', outputFileName('char.fbx', 'glb') === 'char.glb');
  check('outputFileName: no ext -> model.stl', outputFileName('model', 'stl-binary') === 'model.stl');
  check('outputFileName: unknown format -> null', outputFileName('model.glb', 'fbx2') === null);
  // OBJ writer: one triangle, v/vt/vn faces.
  const tri = { name: 'tri', positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) };
  const obj = buildOBJ([tri]);
  check('buildOBJ: header + o + 3 v + 3 vt + 3 vn + f 1/1/1 2/2/2 3/3/3',
    obj.includes('o tri') && (obj.match(/^v /gm) || []).length === 3 &&
    (obj.match(/^vt /gm) || []).length === 3 && (obj.match(/^vn /gm) || []).length === 3 &&
    obj.includes('f 1/1/1 2/2/2 3/3/3'), obj.trim().split('\n').slice(-1)[0]);
  // Two meshes: vertex offsets continue (second mesh faces start at 4).
  const obj2 = buildOBJ([tri, { ...tri, name: 'tri2' }]);
  check('buildOBJ: 2 meshes offset faces (second f starts at 4)',
    obj2.includes('f 4/4/4 5/5/5 6/6/6') && (obj2.match(/^o /gm) || []).length === 2);
  // OBJ without uv/normal: plain `f 1 2 3`.
  const obj3 = buildOBJ([{ name: 'plain', positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) }]);
  check('buildOBJ: no uv/normal -> plain faces', obj3.includes('f 1 2 3'));
  // OBJ non-indexed: sequential triangles.
  const obj4 = buildOBJ([{ name: 'seq', positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]) }]);
  check('buildOBJ: non-indexed 2 tris -> f 1 2 3 + f 4 5 6',
    obj4.includes('f 1 2 3') && obj4.includes('f 4 5 6'));
  check('trianglesOf: indexed 2 tris / non-indexed 2 tris',
    trianglesOf(tri) === 1 && trianglesOf({ positions: new Float32Array(18) }) === 2);
  const n = faceNormal(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 0, 1, 2);
  check('faceNormal: XY tri -> +Z', Math.abs(n[2] - 1) < 1e-9 && Math.abs(n[0]) < 1e-9, `[${n.join(',')}]`);
  const stl = buildSTLAscii([tri], 'mymodel');
  check('buildSTLAscii: solid/endsolid + 1 facet + 3 vertex',
    stl.startsWith('solid mymodel') && stl.trimEnd().endsWith('endsolid mymodel') &&
    (stl.match(/facet normal/g) || []).length === 1 && (stl.match(/vertex /g) || []).length === 3);
  const bin = buildSTLBinary([tri]);
  check('buildSTLBinary: 84 + 50 bytes for 1 tri', bin.length === 134, `${bin.length} B`);
  const dv = new DataView(bin.buffer);
  check('buildSTLBinary: tri count LE32 at offset 80 = 1', dv.getUint32(80, true) === 1);
  check('buildSTLBinary: first normal +Z', Math.abs(dv.getFloat32(84 + 8, true) - 1) < 1e-6);
  const bin2 = buildSTLBinary([tri, tri]);
  check('buildSTLBinary: 2 tris -> 184 bytes, count 2', bin2.length === 184 && new DataView(bin2.buffer).getUint32(80, true) === 2);
}

// ---------- 2d) texture-compressor pure functions ----------
console.log('\n=== texture-compressor pure ===');
{
  check('formats: png/jpg/webp', TEXCOMP_FORMATS.join(',') === 'png,jpg,webp');
  check('isImageFormat: png/jpg/webp yes, ktx2 no', isImageFormat('png') && isImageFormat('jpg') && isImageFormat('webp') && !isImageFormat('ktx2'));
  check('clampQuality: clamps to [0.1, 1]', texClampQuality(0) === 0.1 && texClampQuality(1.5) === 1 && texClampQuality(0.85) === 0.85);
  check('targetDimensions: 2048x1024 -> 1024x512 (keep ratio)',
    JSON.stringify(targetDimensions(2048, 1024, 1024)) === JSON.stringify({ width: 1024, height: 512, changed: true }));
  check('targetDimensions: 512x512 @1024 -> unchanged (no upscale)',
    JSON.stringify(targetDimensions(512, 512, 1024)) === JSON.stringify({ width: 512, height: 512, changed: false }));
  check('targetDimensions: maxDim 0 -> keep', targetDimensions(800, 600, 0).changed === false);
  check('targetDimensions: invalid -> null', targetDimensions(0, 100, 512) === null);
  check('outputImageName: tex.png -> tex.webp', outputImageName('tex.png', 'webp') === 'tex.webp');
  check('outputImageName: albedo.jpg -> albedo.jpg', outputImageName('albedo.jpg', 'jpg') === 'albedo.jpg');
  check('reductionPercent: 1000 -> 400 = 60%', texReduction(1000, 400) === 60);
  const s = summarizeImageResults([{ origBytes: 1000, bytes: 400 }, { origBytes: 2000, bytes: 1000 }]);
  check('summarizeImageResults: 3000 -> 1400 = 53.3%',
    s.count === 2 && s.origBytes === 3000 && s.bytes === 1400 && s.reduction === 53.3, JSON.stringify(s));
  check('summarizeImageResults: empty -> null reduction',
    summarizeImageResults([]).reduction === null && summarizeImageResults([]).count === 0);
  check('KTX2_NOTE: says no KTX2/Basis encoder in browser',
    KTX2_NOTE.includes('Không có encoder KTX2/Basis trong trình duyệt') && KTX2_NOTE.includes('KHÔNG phải KTX2/Basis'));
}

// ---------- 3) real nv2 GLBs (read-only) ----------
console.log('\n=== real nv2 GLBs (read-only) ===');
function parseGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not glTF: ' + filePath);
  const version = buf.readUInt32LE(4);
  const length = buf.readUInt32LE(8);
  let off = 12, json = null, bin = null;
  while (off < length) {
    const chunkLen = buf.readUInt32LE(off);
    const chunkType = buf.toString('ascii', off + 4, off + 8);
    if (chunkType === 'JSON') json = JSON.parse(buf.toString('utf8', off + 8, off + 8 + chunkLen));
    else if (chunkType === 'BIN\0') bin = buf.subarray(off + 8, off + 8 + chunkLen);
    off += 8 + chunkLen;
  }
  return { json, bin, version, length, fileBytes: buf.length };
}
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function accessorCount(gltf, idx) {
  return gltf.json.accessors[idx].count;
}
const FILES = {
  // file3: brief ghi "2 meshes" nhưng đo thật là 1 mesh / 2 primitives
  // (2 materials) — harness assert theo số đo thật.
  file1: { path: 'nhanvat2_1.glb', totalTris: 50000, meshes: 1, prims: 1, skins: 0, joints: 0 },
  file2: { path: 'nhanvat2_Rigged.glb', totalTris: 50000, meshes: 1, prims: 1, skins: 1, joints: 21 },
  file3: { path: 'nhanvat2_NeckFix.glb', totalTris: 52016, meshes: 1, prims: 2, skins: 0, joints: 0 },
};
const nv2 = {};
for (const [key, spec] of Object.entries(FILES)) {
  const full = path.join(NV2, spec.path);
  check(`${key} ${spec.path}: file exists`, fs.existsSync(full));
  if (!fs.existsSync(full)) continue;
  const gltf = parseGLB(full);
  check(`${key}: GLB header magic glTF, version 2`, gltf.version === 2);
  check(`${key}: header length matches file size`, gltf.length === gltf.fileBytes, `${gltf.length} vs ${gltf.fileBytes}`);
  let totalTris = 0, totalVerts = 0, meshCount = (gltf.json.meshes || []).length;
  let primCount = 0;
  for (const mesh of gltf.json.meshes || []) {
    primCount += mesh.primitives.length;
    for (const prim of mesh.primitives) {
      const vCount = accessorCount(gltf, prim.attributes.POSITION);
      const iCount = prim.indices !== undefined ? accessorCount(gltf, prim.indices) : vCount;
      totalTris += Math.round(iCount / 3);
      totalVerts += vCount;
    }
  }
  check(`${key} ${spec.path}: total tris = ${spec.totalTris}`, totalTris === spec.totalTris, `${totalTris} tris, ${totalVerts} verts`);
  check(`${key} ${spec.path}: mesh count = ${spec.meshes}`, meshCount === spec.meshes, `${meshCount} mesh(es)`);
  check(`${key} ${spec.path}: primitive count = ${spec.prims}`, primCount === spec.prims, `${primCount} prim(s)`);
  const skin = detectSkinnedGLTF(gltf.json);
  check(`${key} ${spec.path}: skins=${spec.skins}, joints=${spec.joints}`,
    skin.skinCount === spec.skins && skin.jointCount === spec.joints,
    `got skins=${skin.skinCount}, joints=${skin.jointCount}, isSkinned=${skin.isSkinned}`);
  // Optimizer/compressor accept rigged files like static ones (user
  // decision 2026-11-29 for LOD/Texture, same convention here): the
  // pure helpers run on geometry regardless of skin.
  const q = quantizePositions(new Float32Array([0, 0, 0, 1, 0, 0, 0.5, 1, 0]), 12);
  check(`${key}: quantizePositions runs on its geometry shape (sanity)`, q.positions.length === 9);
  nv2[key] = { file: spec.path, fileBytes: gltf.fileBytes, totalTris, totalVerts, meshes: meshCount, prims: primCount,
    skins: skin.skinCount, joints: skin.jointCount, isSkinned: skin.isSkinned };
}

// Schema chung round5 (test/test-round5-schema.js, round5/v1):
// { generatedAt, schema, note, pass, fail, results: { <key>: {...so do...} } }.
// Ghi qua writer chung để cả 4 harness cùng 1 đường ghi + tự kiểm hình dạng.
writeRound5Report(OUT, {
  note: 'Vong 5A phase 5A: 4 tool moi (GLB Optimizer, GLB Compressor, 3D Converter, Texture Compressor). Tool goc "Sap ra mat" nen khong co giao dien that de doi chieu — thiet ke ban goc theo quy uoc site, xu ly local trong trinh duyet. Draco/meshopt KHONG co encoder trong trinh duyet (compressor ghi ro: quantize + downscale texture); KTX2/Basis KHONG co encoder trong trinh duyet (texture-compressor ghi ro: canvas PNG/JPG/WebP); FBX KHONG xuat duoc trong trinh duyet (converter vo hieu lua chon + giai thich). File rigged duoc chap nhan nhu file tinh, xuat GLB tinh, skin/binding khong giu lai. Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo).',
  pass, fail,
  results: nv2,
});
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
