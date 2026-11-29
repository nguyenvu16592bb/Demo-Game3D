// test-round5c.js — Phase 5C harness (vòng 5, 6 tool converter/optimizer).
// 1) HTML: assert toàn bộ nhãn/control chính có trong 6 trang, mọi file
//    local được tham chiếu (js/css) đều tồn tại, không còn badge "Sắp ra mắt".
// 2) Unit test các hàm thuần (import từ 6 file js mới — các file này chỉ
//    dynamic-import three.js trong init() khi có document, nên chạy được
//    dưới plain Node): shelf packing không chồng lấn, format số, % giảm,
//    map định dạng in/out, GLB build/parse round-trip, OBJ/STL writers,
//    STL parse ASCII+binary, OBJ stats, merge/quantize/decimate.
// 3) Sanity với file nv2 thật trong ~/workspace/nhanvat23 (CHỈ ĐỌC,
//    không copy vào repo): đọc header GLB, parse JSON chunk, decimate
//    primitive đầu của nhanvat2_1.glb về 50% và STL round-trip.
// Writes test/test-round5c.json. Run: node test/test-round5c.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatBytes, pctReduction, extOf, replaceExt, parseGLB, buildGLB,
  splitGLBToGltf, buildOBJ, buildSTLBinary, buildSTLText, countTriangles,
  GLB_TARGETS, targetById as glbTargetById,
} from '../js/glb-converter-app.js';
import {
  mergeMeshes, quantizePositions, optimizeStats, decimate,
  MAX_BYTES as OPT_MAX,
} from '../js/model-optimizer-app.js';
import { parseOBJStats, OBJ_TARGETS } from '../js/obj-converter-app.js';
import { parseSTL, parseSTLAscii, STL_TARGETS } from '../js/stl-converter-app.js';
import {
  resizeDimensions, convertFileName, mimeForFormat, isSupportedImage,
  alphaLossWarning, IMAGE_FORMATS,
} from '../js/texture-converter-app.js';
import {
  packShelf, validateNoOverlap, buildAtlasMapping, nextPow2, ATLAS_LIMITS,
} from '../js/texture-atlas-app.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.join(DIR, 'test-round5c.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
function readHtml(name) {
  return fs.readFileSync(path.join(ROOT, 'tools', name), 'utf8');
}

// ---------- 1) HTML structure ----------
console.log('=== HTML: labels / controls / local refs ===');
const PAGES = {
  'model-optimizer.html': {
    script: 'model-optimizer-app.js',
    must: ['Model Optimizer', 'id="btn-import"', 'id="btn-import2"', 'id="btn-upload"',
      'id="file-input"', 'id="char-status"', 'id="btn-what"', 'id="btn-flow"', 'id="flow-dialog"',
      'id="viewport"', 'id="empty-state"', 'id="opt-keep"', 'id="opt-keep-val"',
      'id="opt-merge"', 'id="opt-prune"', 'id="sel-quantize"', 'id="btn-apply"',
      'id="btn-export"', 'id="btn-orig"', 'id="btn-opt"', 'id="opt-wire"',
      'id="btn-reset-view"', 'id="opt-results"', 'id="steps"', 'id="next-label"', 'id="toast"',
      'Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển',
      'edge-collapse gần đúng', 'KHÔNG phải', 'QuadriFlow', 'GLB tĩnh',
      'href="3d-viewer.html"', 'href="analyzer.html"', 'href="mesh-cleaner.html"',
      'href="retopology.html"', 'href="lod.html"', 'href="texture.html"',
      'href="animation.html"', 'href="../index.html"'],
    mustNot: ['Sắp ra mắt', 'badge soon'],
  },
  'glb-converter.html': {
    script: 'glb-converter-app.js',
    must: ['GLB Converter', 'id="btn-import"', 'id="btn-convert"', 'id="btn-download"',
      'id="conv-results"', 'id="file-input"', 'id="viewport"', 'id="steps"',
      'name="target" value="gltf"', 'name="target" value="glb"', 'name="target" value="obj"',
      'name="target" value="stl"', 'name="target" value="fbx" disabled',
      'FBX', 'KHÔNG hỗ trợ', 'id="sel-stl-kind"', 'id="stl-kind-row"',
      'Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển'],
    mustNot: ['Sắp ra mắt', 'badge soon'],
  },
  'obj-converter.html': {
    script: 'obj-converter-app.js',
    must: ['OBJ Converter', 'id="btn-import"', 'id="btn-convert"', 'id="btn-download"',
      'id="conv-results"', 'id="file-input"', 'id="viewport"', 'id="steps"',
      'name="target" value="glb"', 'name="target" value="gltf"', 'name="target" value="stl"',
      'name="target" value="fbx" disabled', 'KHÔNG hỗ trợ', 'MTL',
      'Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển'],
    mustNot: ['Sắp ra mắt', 'badge soon'],
  },
  'stl-converter.html': {
    script: 'stl-converter-app.js',
    must: ['STL Converter', 'id="btn-import"', 'id="btn-convert"', 'id="btn-download"',
      'id="conv-results"', 'id="file-input"', 'id="viewport"', 'id="steps"',
      'name="target" value="glb"', 'name="target" value="gltf"', 'name="target" value="obj"',
      'name="target" value="fbx" disabled', 'KHÔNG hỗ trợ', 'ASCII',
      'Kéo để xoay · Cuộn để thu phóng · Kéo chuột phải để di chuyển'],
    mustNot: ['Sắp ra mắt', 'badge soon'],
  },
  'texture-converter.html': {
    script: 'texture-converter-app.js',
    must: ['Texture Converter', 'id="btn-import"', 'id="btn-import2"', 'id="btn-upload"',
      'id="file-input"', 'id="btn-what"', 'id="btn-flow"', 'id="flow-dialog"',
      'id="img-list"', 'id="img-summary"', 'name="target" value="png"',
      'name="target" value="jpg"', 'name="target" value="webp"',
      'id="sel-maxdim"', 'id="opt-quality"', 'id="quality-val"',
      'id="btn-convert"', 'id="btn-download-all"', 'id="btn-clear"',
      'id="alpha-warn"', 'KHÔNG đóng gói ZIP', 'mất alpha'],
    mustNot: ['Sắp ra mắt', 'badge soon', 'id="viewport"'],
  },
  'texture-atlas.html': {
    script: 'texture-atlas-app.js',
    must: ['Texture Atlas Tool', 'id="btn-import"', 'id="btn-import-glb"', 'id="glb-input"',
      'id="file-input"', 'id="img-list"', 'id="img-summary"', 'id="sel-atlas-size"',
      'id="btn-pack"', 'id="btn-clear"', 'id="atlas-preview"', 'id="atlas-results"',
      'KHÔNG tự remap UV', 'shelf packing', 'Tải atlas PNG', 'Tải mapping JSON'],
    mustNot: ['Sắp ra mắt', 'badge soon', 'id="viewport"'],
  },
};
for (const [page, spec] of Object.entries(PAGES)) {
  const html = readHtml(page);
  check(`${page}: file js ${spec.script} được tham chiếu`,
    html.includes(`src="../js/${spec.script}"`));
  check(`${page}: dùng importmap three r160`,
    html.includes('three@0.160.0') || page.startsWith('texture-'));
  for (const s of spec.must) check(`${page}: có ${JSON.stringify(s.slice(0, 60))}`, html.includes(s));
  for (const s of spec.mustNot) check(`${page}: KHÔNG có ${JSON.stringify(s)}`, !html.includes(s));
  // Mọi file local tham chiếu (../js/..., ../css/...) đều tồn tại.
  const refs = [...html.matchAll(/(?:src|href)="(\.\.\/[^"]+)"/g)].map((m) => m[1]);
  check(`${page}: có ít nhất 1 tham chiếu local`, refs.length > 0, refs.join(', '));
  for (const r of refs) {
    const full = path.resolve(ROOT, 'tools', r);
    check(`${page}: local ref tồn tại ${r}`, fs.existsSync(full));
  }
  check(`${page}: chỉ dùng nhãn tiếng Việt, không có nút ngôn ngữ giả`,
    !html.includes('btn-lang') && !html.includes('VI / EN'));
}

// ---------- 2) pure unit tests ----------
console.log('\n=== pure: format / percent / ext ===');
check('formatBytes: 2438360 -> 2.44 MB', formatBytes(2438360) === '2.44 MB', formatBytes(2438360));
check('formatBytes: 512 -> 512 B', formatBytes(512) === '512 B');
check('formatBytes: 1500 -> 1.5 KB', formatBytes(1500) === '1.5 KB');
check('formatBytes: null -> —', formatBytes(null) === '—');
check('pctReduction: 50000 -> 25000 = 50%', pctReduction(50000, 25000) === 50);
check('pctReduction: 0 before -> 0', pctReduction(0, 0) === 0);
check('pctReduction: 1000 -> 900 = 10%', Math.abs(pctReduction(1000, 900) - 10) < 1e-9);
check('extOf: Model.GLB -> glb', extOf('Model.GLB') === 'glb');
check('extOf: no ext -> empty', extOf('model') === '');
check('replaceExt: a.obj -> a.glb', replaceExt('a.obj', 'glb') === 'a.glb');

console.log('\n=== pure: GLB build/parse/split round-trip ===');
{
  const json = { asset: { version: '2.0' }, buffers: [{ byteLength: 5 }], scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] };
  const bin = new Uint8Array([1, 2, 3, 4, 5]);
  const glb = buildGLB(json, bin);
  const back = parseGLB(glb);
  check('buildGLB/parseGLB: JSON round-trip', JSON.stringify(back.json) === JSON.stringify(json));
  check('buildGLB/parseGLB: BIN round-trip (5 bytes)', back.bin && back.bin.length === 5 && back.bin[4] === 5);
  check('buildGLB: magic + version 2 + length đúng', new DataView(glb).getUint32(0, true) === 0x46546c67 && new DataView(glb).getUint32(4, true) === 2 && new DataView(glb).getUint32(8, true) === glb.byteLength);
  const split = splitGLBToGltf(glb, 'model.glb');
  check('splitGLBToGltf: .gltf trỏ uri model.bin', split.gltfJson.buffers[0].uri === 'model.bin' && split.binName === 'model.bin');
  check('splitGLBToGltf: BIN giữ nguyên bytes', split.bin.length === 5 && split.bin[0] === 1);
  const noBin = buildGLB({ asset: { version: '2.0' } }, null);
  check('buildGLB không BIN: parse lại OK, bin null', parseGLB(noBin).bin === null);
  let threw = false;
  try { parseGLB(new Uint8Array([0, 1, 2, 3]).buffer); } catch { threw = true; }
  check('parseGLB: file rác -> throw', threw);
}

console.log('\n=== pure: format maps (in/out) ===');
check('GLB_TARGETS: 5 đích, FBX unsupported duy nhất',
  GLB_TARGETS.length === 5 && GLB_TARGETS.filter((t) => !t.supported).map((t) => t.id).join(',') === 'fbx');
check('GLB_TARGETS: FBX note ghi rõ không có FBX writer',
  glbTargetById('fbx').note.includes('FBX writer'));
check('GLB_TARGETS: gltf/obj/stl supported',
  ['gltf', 'obj', 'stl'].every((id) => glbTargetById(id).supported));
check('OBJ_TARGETS: FBX unsupported, glb/gltf/stl supported',
  OBJ_TARGETS.find((t) => t.id === 'fbx').supported === false &&
  ['glb', 'gltf', 'stl'].every((id) => OBJ_TARGETS.find((t) => t.id === id).supported));
check('STL_TARGETS: FBX unsupported, glb/gltf/obj supported',
  STL_TARGETS.find((t) => t.id === 'fbx').supported === false &&
  ['glb', 'gltf', 'obj'].every((id) => STL_TARGETS.find((t) => t.id === id).supported));

console.log('\n=== pure: OBJ / STL writers ===');
function makeCubeMesh() {
  const positions = new Float32Array([
    -1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1,
    -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
  ]);
  const indices = new Uint32Array([
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2,
    2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
  ]);
  return { name: 'cube', positions, indices };
}
{
  const obj = buildOBJ([makeCubeMesh()]);
  const vLines = obj.split('\n').filter((l) => l.startsWith('v '));
  const fLines = obj.split('\n').filter((l) => l.startsWith('f '));
  check('buildOBJ cube: 8 dòng v', vLines.length === 8, `${vLines.length} v`);
  check('buildOBJ cube: 12 dòng f', fLines.length === 12, `${fLines.length} f`);
  check('buildOBJ cube: f 1-indexed (f 1 2 3)', fLines[0] === 'f 1 2 3', fLines[0]);
  check('buildOBJ cube: có object name', obj.includes('o cube'));
  // 2 mesh: offset đỉnh của mesh thứ hai đúng.
  const m2 = { name: 'cube2', positions: makeCubeMesh().positions, indices: makeCubeMesh().indices };
  const obj2 = buildOBJ([makeCubeMesh(), m2]);
  const f2 = obj2.split('\n').filter((l) => l.startsWith('f '));
  check('buildOBJ 2 mesh: mesh 2 offset +8 (f 9 10 11)', f2[12] === 'f 9 10 11', f2[12]);
  check('countTriangles cube = 12', countTriangles([makeCubeMesh()]) === 12);
  const stlB = buildSTLBinary([makeCubeMesh()], 'cube');
  check('buildSTLBinary cube: 84 + 12*50 bytes', stlB.byteLength === 84 + 600, `${stlB.byteLength} B`);
  check('buildSTLBinary: tri count ở offset 80 = 12', new DataView(stlB).getUint32(80, true) === 12);
  const stlT = buildSTLText([makeCubeMesh()], 'cube');
  check('buildSTLText: solid/endsolid + 12 facet',
    stlT.startsWith('solid cube') && stlT.trimEnd().endsWith('endsolid cube') &&
    (stlT.match(/facet normal/g) || []).length === 12);
  // STL round-trip: binary -> parseSTL -> cùng số tris.
  const parsed = parseSTL(stlB);
  check('parseSTL(binary do buildSTLBinary): 12 tris, format binary',
    parsed.format === 'binary' && parsed.triangles === 12 && parsed.positions.length === 108);
}

console.log('\n=== pure: STL parse ASCII ===');
{
  const ascii = `solid test
  facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 1 0 0
      vertex 0 1 0
    endloop
  endfacet
endsolid test
`;
  const p = parseSTLAscii(ascii);
  check('parseSTLAscii: 1 tri, format ascii, solidName test',
    p.triangles === 1 && p.format === 'ascii' && p.solidName === 'test');
  check('parseSTLAscii: vertex đầu (0,0,0)', p.positions[0] === 0 && p.positions[1] === 0 && p.positions[2] === 0);
  const viaBuf = parseSTL(new TextEncoder().encode(ascii).buffer);
  check('parseSTL(buffer ASCII): format ascii, 1 tri', viaBuf.format === 'ascii' && viaBuf.triangles === 1);
  let threw = false;
  try { parseSTLAscii('hello world'); } catch { threw = true; }
  check('parseSTLAscii: text rác -> throw', threw);
}

console.log('\n=== pure: OBJ stats ===');
{
  const text = `# comment
o Body
v 0 0 0
v 1 0 0
v 0 1 0
v 0 0 1
vt 0 0
vn 0 0 1
usemtl Skin
f 1/1/1 2/1/1 3/1/1
f 1 2 4 3
g Group2
`;
  const s = parseOBJStats(text);
  check('parseOBJStats: 4 v, 1 vt, 1 vn', s.vertices === 4 && s.texcoords === 1 && s.normals === 1, JSON.stringify(s));
  check('parseOBJStats: 2 faces, tris = 1 + 2 (quad) = 3', s.faces === 2 && s.tris === 3, JSON.stringify(s));
  check('parseOBJStats: material Skin, objects o+g = 2', s.materials.join(',') === 'Skin' && s.objects === 2, JSON.stringify(s));
}

console.log('\n=== pure: merge / quantize / optimizeStats / decimate ===');
{
  const a = { name: 'a', positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) };
  const b = { name: 'b', positions: new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1]), indices: new Uint32Array([0, 1, 2]) };
  const m = mergeMeshes([a, b]);
  check('mergeMeshes: 6 verts, 2 tris, indices mesh 2 offset +3',
    m.positions.length === 18 && m.indices.length === 6 && m.indices[3] === 3 && m.indices[5] === 5,
    `[${[...m.indices]}]`);
  check('mergeMeshes: không có normal/uv chung -> null', m.normals === null && m.uvs === null);
  const q = quantizePositions(new Float32Array([0.123456, 1.9999, -0.0001]), 2);
  check('quantizePositions(2): ~0.12 / 2 / ~0 (Float32)',
    Math.abs(q[0] - 0.12) < 1e-6 && q[1] === 2 && Math.abs(q[2]) < 1e-6, `[${[...q]}]`);
  const q0 = quantizePositions(new Float32Array([0.123456]), null);
  check('quantizePositions(null): giữ nguyên (Float32)',
    Math.abs(q0[0] - 0.123456) < 1e-6);
  const st = optimizeStats({ tris: 50000, verts: 37613, bytes: 2438360 }, { tris: 25000, verts: 20000, bytes: 1200000 });
  check('optimizeStats: tris -50%, bytes ~-50.8%',
    st.trisReductionPct === 50 && Math.abs(st.bytesReductionPct - 50.79) < 0.1, JSON.stringify(st));
  check('model-optimizer MAX_BYTES = 100 MB', OPT_MAX === 100 * 1024 * 1024);
  const cube = makeCubeMesh();
  const d = decimate(cube.positions, cube.indices, 6);
  check('decimate cube 12 -> <=6 tris', d.triangles <= 6 && d.triangles >= 4, `${d.triangles} tris`);
}

console.log('\n=== pure: texture-converter helpers ===');
{
  check('resizeDimensions: 4000x2000 max 1024 -> 1024x512, changed',
    JSON.stringify(resizeDimensions(4000, 2000, 1024)) === JSON.stringify({ width: 1024, height: 512, changed: true }));
  check('resizeDimensions: 800x600 max 1024 -> giữ nguyên',
    JSON.stringify(resizeDimensions(800, 600, 1024)) === JSON.stringify({ width: 800, height: 600, changed: false }));
  check('resizeDimensions: maxDim 0 -> giữ nguyên', resizeDimensions(4000, 2000, 0).changed === false);
  check('resizeDimensions: 100x300 max 100 -> 33x100 (giữ tỉ lệ, không 0)',
    resizeDimensions(100, 300, 100).width === 33 && resizeDimensions(100, 300, 100).height === 100);
  check('convertFileName: a.png -> a.webp', convertFileName('a.png', 'webp') === 'a.webp');
  check('convertFileName: photo.JPG -> photo.jpg', convertFileName('photo.JPG', 'jpg') === 'photo.jpg');
  check('mimeForFormat: webp -> image/webp', mimeForFormat('webp') === 'image/webp');
  check('mimeForFormat: jpg -> image/jpeg', mimeForFormat('jpg') === 'image/jpeg');
  check('mimeForFormat: lạ -> null', mimeForFormat('tiff') === null);
  check('isSupportedImage: a.png true, a.tiff false', isSupportedImage('a.png') && !isSupportedImage('a.tiff'));
  check('IMAGE_FORMATS: 3 định dạng png/jpg/webp', IMAGE_FORMATS.map((f) => f.id).join(',') === 'png,jpg,webp');
  const w = alphaLossWarning(['a.png', 'b.webp'], 'jpg');
  check('alphaLossWarning: PNG/WebP -> JPG có cảnh báo', !!w && w.includes('không giữ kênh alpha'), w || '');
  check('alphaLossWarning: -> WebP không cảnh báo', alphaLossWarning(['a.png'], 'webp') === null);
  check('alphaLossWarning: JPG nguồn -> JPG không cảnh báo', alphaLossWarning(['a.jpg'], 'jpg') === null);
}

console.log('\n=== pure: texture-atlas shelf packing ===');
{
  const items = [
    { name: 'a.png', width: 512, height: 512 },
    { name: 'b.png', width: 500, height: 256 },
    { name: 'c.png', width: 500, height: 256 },
    { name: 'd.png', width: 256, height: 256 },
  ];
  const p = packShelf(items, 1024, 4);
  check('packShelf: giữ thứ tự đầu vào', p.placements.map((x) => x.name).join(',') === 'a.png,b.png,c.png,d.png');
  check('packShelf: a ở (0,0) 512x512', p.placements[0].x === 0 && p.placements[0].y === 0);
  check('packShelf: b cùng hàng a (x=516)', p.placements[1].x === 516 && p.placements[1].y === 0);
  check('packShelf: c sang hàng 2 (y=516, x=0) vì 516+500+500 > 1024',
    p.placements[2].x === 0 && p.placements[2].y === 516, JSON.stringify(p.placements[2]));
  check('packShelf: d cùng hàng c (x=504, y=516)',
    p.placements[3].x === 504 && p.placements[3].y === 516, JSON.stringify(p.placements[3]));
  check('packShelf: chiều cao atlas = 516+256 = 772', p.height === 772, `${p.height}px`);
  check('packShelf: không tràn', p.overflow === false);
  const v = validateNoOverlap(p.placements);
  check('validateNoOverlap: 4 rect không chồng lấn', v.ok === true);
  const overlap = validateNoOverlap([
    { name: 'x', x: 0, y: 0, width: 100, height: 100 },
    { name: 'y', x: 50, y: 50, width: 100, height: 100 },
  ]);
  check('validateNoOverlap: phát hiện chồng lấn x/y', overlap.ok === false && overlap.pair.join('/') === 'x/y');
  const mapping = buildAtlasMapping(p, 1024);
  check('buildAtlasMapping: atlas 1024x772', mapping.atlas.width === 1024 && mapping.atlas.height === 772);
  check('buildAtlasMapping: uv a = U[0,0.5] V[0.337,1] (gốc dưới-trái)',
    Math.abs(mapping.images[0].uv.u0 - 0) < 1e-9 && Math.abs(mapping.images[0].uv.u1 - 0.5) < 1e-9 &&
    Math.abs(mapping.images[0].uv.v1 - 1) < 1e-9 && Math.abs(mapping.images[0].uv.v0 - (1 - 512 / 772)) < 1e-9,    JSON.stringify(mapping.images[0].uv));
  check('buildAtlasMapping: ghi rõ KHÔNG remap UV', mapping.note.includes('KHÔNG tự remap UV'));
  check('buildAtlasMapping: mọi uv trong [0,1]',
    mapping.images.every((im) => [im.uv.u0, im.uv.u1, im.uv.v0, im.uv.v1].every((v) => v >= 0 && v <= 1)));
  const big = packShelf([{ name: 'huge.png', width: 5000, height: 100 }], 2048, 4);
  check('packShelf: ảnh rộng hơn atlas -> overflow', big.overflow === true);
  const empty = packShelf([], 1024, 4);
  check('packShelf: rỗng -> 0 placement, height 0', empty.placements.length === 0 && empty.height === 0);
  check('nextPow2: 1000 -> 1024, 1024 -> 1024', nextPow2(1000) === 1024 && nextPow2(1024) === 1024);
  check('ATLAS_LIMITS: max 4096, default 2048, padding 4',
    ATLAS_LIMITS.maxSize === 4096 && ATLAS_LIMITS.defaultSize === 2048 && ATLAS_LIMITS.padding === 4);
  let threw = false;
  try { packShelf([{ name: 'bad', width: 0, height: 10 }], 1024, 4); } catch { threw = true; }
  check('packShelf: width 0 -> throw', threw);
}

// ---------- 3) real nv2 GLBs (read-only) ----------
console.log('\n=== real nv2 GLBs (read-only) ===');
const COMP = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function readAccessor(json, bin, idx) {
  const acc = json.accessors[idx];
  const bv = json.bufferViews[acc.bufferView];
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const n = NCOMP[acc.type], size = COMP[acc.componentType];
  const stride = bv.byteStride || n * size;
  const out = new Float64Array(acc.count * n);
  for (let i = 0; i < acc.count; i++) for (let k = 0; k < n; k++) {
    const o = base + i * stride + k * size;
    if (acc.componentType === 5126) out[i * n + k] = bin.readFloatLE(o);
    else if (acc.componentType === 5123) out[i * n + k] = bin.readUInt16LE(o);
    else if (acc.componentType === 5125) out[i * n + k] = bin.readUInt32LE(o);
    else if (acc.componentType === 5121) out[i * n + k] = bin.readUInt8(o);
  }
  return out;
}
const nv2 = {};
for (const fname of ['nhanvat2_1.glb', 'nhanvat2_Rigged.glb', 'nhanvat2_NeckFix.glb']) {
  const full = path.join(NV2, fname);
  const buf = fs.readFileSync(full);
  check(`${fname}: header GLB magic glTF`, buf.toString('ascii', 0, 4) === 'glTF');
  const parsed = parseGLB(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const json = parsed.json;
  const bin = Buffer.from(parsed.bin || []); // Buffer để dùng readFloatLE/readUInt16LE
  check(`${fname}: parseGLB bằng hàm thuần của glb-converter (asset v2)`,
    json.asset && json.asset.version === '2.0' && Array.isArray(json.meshes));
  let tris = 0;
  let firstPrim = null;
  for (const mesh of json.meshes || []) for (const prim of mesh.primitives) {
    const pos = readAccessor(json, bin, prim.attributes.POSITION);
    const idx = prim.indices !== undefined ? readAccessor(json, bin, prim.indices) : null;
    tris += Math.round((idx ? idx.length : pos.length / 3) / 3);
    if (!firstPrim) firstPrim = { positions: Float32Array.from(pos), indices: idx ? Uint32Array.from(idx) : null };
  }
  nv2[fname] = { tris, meshes: (json.meshes || []).length, skins: (json.skins || []).length };
  check(`${fname}: tổng tris = ${tris}`, tris === (fname === 'nhanvat2_NeckFix.glb' ? 52016 : 50000), `${tris} tris`);
  if (fname === 'nhanvat2_Rigged.glb') {
    check('nhanvat2_Rigged.glb: 1 skin trong JSON (file rigged)', json.skins && json.skins.length === 1);
  }
  if (fname === 'nhanvat2_1.glb') {
    // Decimate primitive đầu về 50% bằng decimate của model-optimizer.
    const origTris = Math.round((firstPrim.indices ? firstPrim.indices.length : firstPrim.positions.length / 3) / 3);
    const d = decimate(firstPrim.positions, firstPrim.indices, Math.round(origTris * 0.5));
    const pct = 100 * (d.triangles / origTris);
    check(`nhanvat2_1 prim đầu: decimate 50% -> ${pct.toFixed(1)}% (+/-5pp)`, Math.abs(pct - 50) <= 5, `${d.triangles}/${origTris} tris`);
    // STL round-trip từ primitive đã decimate.
    const stl = buildSTLBinary([{ name: 'nv2', positions: d.positions, indices: d.indices }]);
    const back = parseSTL(stl);
    check('nhanvat2_1: STL round-trip giữ số tris sau decimate',
      back.triangles === d.triangles && back.format === 'binary', `${back.triangles} tris`);
    // GLB -> glTF tách: split giữ nguyên JSON + BIN.
    const split = splitGLBToGltf(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), fname);
    check('nhanvat2_1: splitGLBToGltf -> .gltf + .bin, JSON khớp',
      split.gltfJson.meshes.length === json.meshes.length && split.bin.length === bin.length);
    // OBJ writer trên primitive gốc (mẫu 2000 tris đầu để test nhanh).
    const sampleIdx = firstPrim.indices ? firstPrim.indices.subarray(0, 6000) : null;
    const objText = buildOBJ([{ name: 'nv2sample', positions: firstPrim.positions, indices: sampleIdx }]);
    const fCount = objText.split('\n').filter((l) => l.startsWith('f ')).length;
    check('nhanvat2_1: buildOBJ mẫu 2000 tris -> 2000 dòng f', fCount === 2000, `${fCount} f`);
  }
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Phase 5C harness: 6 tool converter/optimizer. HTML checks + pure unit tests + read-only sanity on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). FBX as a TARGET is unsupported in all 3 model converters (no FBX writer in the browser) — asserted. Decimation is approximate edge-collapse, not QuadriFlow — asserted in UI text.',
  pass, fail,
  nv2,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
