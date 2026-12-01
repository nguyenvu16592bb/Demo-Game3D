// test-round5b.js — Phase 5B harness (Node).
// 1) HTML checks: all 7 new tool pages carry the shared frame (header, nav
//    to the 7 real tools + index, viewport, steps, footer hint), their main
//    labels/controls, the three r160 importmap, no "Sắp ra mắt" badge, and
//    every local file they reference exists.
// 2) Pure-function unit tests for the 7 new js/*-app.js files (they export
//    pure helpers with no static `three` import and no top-level DOM access,
//    so Node can import them directly).
// 3) REAL nv2 GLBs in ~/workspace/nhanvat23 (READ-ONLY, never copied into
//    the repo): GLB header + structure parse + mesh/material/texture counts
//    + triangle/vertex totals via test/glb-read.js.
// Writes test/test-round5b.json. Run: node test/test-round5b.js (twice;
// both runs must be 0 FAIL).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor } from './glb-read.js';
import {
  formatBytes as fmtB1, formatNumber as fmtN1, parseGLBHeader, isGLB, countGLTF, gltfExternalRefs,
} from '../js/gltf-viewer-app.js';
import {
  formatBytes as fmtB2, parseOBJCounts, parseMTLNames, objMTLRef,
} from '../js/obj-viewer-app.js';
import {
  formatBytes as fmtB3, detectSTLFormat, triangleSignedVolume, computeMeshVolume, computeBBox, countAsciiSTLFacets,
} from '../js/stl-viewer-app.js';
import {
  formatBytes as fmtB4, parseGLB as parseGLBInspector, listExtensions, countGLTFSections, buildNodeTree, describePrimitive,
} from '../js/glb-inspector-app.js';
import {
  formatBytes as fmtB5, formatDuration, estimateDrawCalls, estimateMemoryBytes, summarizeModel,
} from '../js/model-statistics-app.js';
import {
  hexColor, materialTypeLabel, describeMaterial, MAP_SLOTS,
} from '../js/material-inspector-app.js';
import {
  formatBytes as fmtB7, estimateTextureBytes, textureRole, mimeFromBytes, parseImageDimensions, summarizeTextures,
} from '../js/texture-inspector-app.js';
import { writeRound5Report } from './test-round5-schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-round5b.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ---------- 1) HTML pages ----------
console.log('=== HTML pages ===');
const TOOLS = {
  'gltf-viewer': {
    html: 'tools/gltf-viewer.html', js: 'js/gltf-viewer-app.js',
    must: ['gltf-viewer-app.js', 'opt-wire', 'file-list', 'thiếu file .bin', 'Import file .gltf', 'Khung dây', 'THỐNG KÊ'],
  },
  'obj-viewer': {
    html: 'tools/obj-viewer.html', js: 'js/obj-viewer-app.js',
    must: ['obj-viewer-app.js', 'opt-wire', 'mat-list', '.mtl', 'VẬT LIỆU', 'Import file .obj'],
  },
  'stl-viewer': {
    html: 'tools/stl-viewer.html', js: 'js/stl-viewer-app.js',
    must: ['stl-viewer-app.js', 'mode-solid', 'mode-wire', 'stl-format', 'Thể tích', 'Đặc (solid)', 'Import file .stl'],
  },
  'glb-inspector': {
    html: 'tools/glb-inspector.html', js: 'js/glb-inspector-app.js',
    must: ['glb-inspector-app.js', 'node-tree', 'json-raw', 'tab-tree', 'btn-copy-json', 'chunk-list', 'ext-list', 'JSON thô', 'Cây phân cấp'],
  },
  'model-statistics': {
    html: 'tools/model-statistics.html', js: 'js/model-statistics-app.js',
    must: ['model-statistics-app.js', 'btn-copy-stats', 'anim-list', 'sum-tris', 'Draw call', 'BẢNG THỐNG KÊ', 'Bộ nhớ hình học'],
  },
  'material-inspector': {
    html: 'tools/material-inspector.html', js: 'js/material-inspector-app.js',
    must: ['material-inspector-app.js', 'mat-list', 'btn-clear-hl', 'tô sáng', 'CHI TIẾT VẬT LIỆU', 'Metalness'],
  },
  'texture-inspector': {
    html: 'tools/texture-inspector.html', js: 'js/texture-inspector-app.js',
    must: ['texture-inspector-app.js', 'tex-list', 'btn-download-one', 'btn-download-all', 'tex-preview', 'Tải xuống texture này', 'Vai trò'],
  },
};
const COMMON = ['btn-import', 'btn-what', 'char-status', 'file-input', 'viewport', 'empty-state', 'steps', 'next-label', 'toast',
  'Kéo để xoay', 'Công cụ này làm gì', 'Không có gì được tải lên', 'three@0.160.0', 'css/main.css',
  'Trình xem 3D', 'Phân tích', 'Làm sạch', 'Retopology', 'LOD', 'Texture', 'Hoạt ảnh', 'Cảnh quan', 'Tất cả công cụ'];
for (const [key, spec] of Object.entries(TOOLS)) {
  const htmlPath = path.join(ROOT, spec.html);
  const html = fs.readFileSync(htmlPath, 'utf8');
  check(`${key}: page exists and is not the 10-line placeholder`, html.length > 2000, `${html.length} bytes`);
  check(`${key}: no "Sắp ra mắt" badge`, !html.includes('Sắp ra mắt'));
  check(`${key}: Vietnamese only, no fake language button`, !html.includes('btn-lang') && !html.includes('VI / EN'));
  for (const s of [...COMMON, ...spec.must]) {
    check(`${key}: contains "${s}"`, html.includes(s));
  }
  check(`${key}: self nav link marked active`, html.includes(`href="${key}.html" class="active"`));
  // Every local file referenced by the page must exist.
  const refs = new Set();
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const u = m[1];
    if (u.startsWith('http') || u.startsWith('#') || u.startsWith('data:')) continue;
    refs.add(u);
  }
  let refsOk = true;
  for (const u of refs) {
    const full = path.resolve(path.dirname(htmlPath), u);
    if (!fs.existsSync(full)) { refsOk = false; console.log(`    missing ref: ${u}`); }
  }
  check(`${key}: all ${refs.size} local refs exist`, refsOk, [...refs].join(', '));
  // App js file: exists, no static three import (Node-importable), dynamic import present.
  const jsText = fs.readFileSync(path.join(ROOT, spec.js), 'utf8');
  check(`${key}: js has no static import (Node-safe)`, !/^import\s/m.test(jsText));
  check(`${key}: js guards browser init on document`, jsText.includes("typeof document !== 'undefined'"));
  check(`${key}: js dynamic-imports three/Viewer`, jsText.includes("import('three") || jsText.includes("import('./viewer.js')"));
}

// ---------- 2) pure-function unit tests ----------
console.log('\n=== pure unit tests ===');
{
  check('formatBytes: 0 -> 0 B', fmtB1(0) === '0 B');
  check('formatBytes: 512 -> 512 B', fmtB1(512) === '512 B');
  check('formatBytes: 1536 -> 1.5 KB', fmtB1(1536) === '1.5 KB');
  check('formatBytes: 2438360 -> 2.33 MB', fmtB1(2438360) === '2.33 MB', fmtB1(2438360));
  check('formatBytes: null -> —', fmtB1(null) === '—' && fmtB2(null) === '—' && fmtB3(null) === '—' && fmtB4(null) === '—' && fmtB5(null) === '—' && fmtB7(null) === '—');
  check('formatNumber: 50000 -> 50,000', fmtN1(50000) === '50,000');
  check('formatNumber: null -> —', fmtN1(null) === '—');
}
{
  const buf = fs.readFileSync(path.join(NV2, 'nhanvat2_1.glb'));
  const h = parseGLBHeader(buf);
  check('parseGLBHeader(nv2_1): magic glTF, version 2', h.magic === 'glTF' && h.version === 2);
  check('parseGLBHeader(nv2_1): length = file size', h.length === buf.length, `${h.length} = ${buf.length}`);
  check('parseGLBHeader(nv2_1): first chunk JSON 2180 B', h.chunks[0].type === 'JSON' && h.chunks[0].length === 2180);
  check('parseGLBHeader(nv2_1): second chunk BIN', h.chunks[1].type === 'BIN' && h.chunks[1].length > 2000000);
  check('isGLB: true for GLB, false for text', isGLB(buf) === true && isGLB(Buffer.from('hello')) === false);
  let threw = false;
  try { parseGLBHeader(Buffer.from('nope')); } catch { threw = true; }
  check('parseGLBHeader: throws on bad magic', threw);
  threw = false;
  try { parseGLBHeader(Buffer.alloc(4)); } catch { threw = true; }
  check('parseGLBHeader: throws when < 12 bytes', threw);
}
{
  const json = { meshes: [{}], nodes: [{}, {}], materials: [{}], textures: [{}, {}, {}], images: [{}, {}, {}], animations: [], skins: [], extensionsUsed: ['KHR_materials_specular'] };
  const c = countGLTF(json);
  check('countGLTF: meshes 1, nodes 2, materials 1, textures 3, images 3', c.meshes === 1 && c.nodes === 2 && c.materials === 1 && c.textures === 3 && c.images === 3);
  check('countGLTF: extensionsUsed kept', c.extensionsUsed.join(',') === 'KHR_materials_specular');
  check('countGLTF: {} -> all zero', countGLTF({}).meshes === 0 && countGLTF({}).animations === 0);
  const refs = gltfExternalRefs({ buffers: [{ uri: 'model.bin' }, { uri: 'data:application/octet-stream;base64,AAA' }], images: [{ uri: 'tex.png' }] });
  check('gltfExternalRefs: external .bin + image listed, data: URI excluded', refs.length === 2 && refs[0].uri === 'model.bin' && refs[1].uri === 'tex.png');
  check('gltfExternalRefs: no refs when all embedded', gltfExternalRefs({ buffers: [{ uri: 'data:;base64,AAA' }] }).length === 0);
}
{
  const obj = `# test
o Cube
v 0 0 0
v 1 0 0
v 0 1 0
v 0 0 1
vn 0 0 1
vt 0 0
g Face
usemtl MatA
f 1 2 3
f 1 2 3 4
usemtl MatB
f 1 3 4
`;
  const c = parseOBJCounts(obj);
  check('parseOBJCounts: 4 verts, 1 normal, 1 uv', c.vertices === 4 && c.normals === 1 && c.uvs === 1);
  check('parseOBJCounts: 3 faces -> 4 tris (quad = 2)', c.faces === 3 && c.tris === 4, `${c.faces} faces, ${c.tris} tris`);
  check('parseOBJCounts: 1 object, 1 group, 2 materials', c.objects === 1 && c.groups === 1 && c.materials.join(',') === 'MatA,MatB');
  check('parseOBJCounts: empty -> zeros', parseOBJCounts('').tris === 0 && parseOBJCounts('').vertices === 0);
  check('parseMTLNames: 2 names', parseMTLNames('newmtl Wood\nKd 1 0 0\nnewmtl Metal\n').join(',') === 'Wood,Metal');
  check('objMTLRef: finds mtllib', objMTLRef('mtllib model.mtl\no Cube\n') === 'model.mtl');
  check('objMTLRef: null when absent', objMTLRef('o Cube\n') === null);
}
{
  // Binary STL: 84-byte header + count=1 + 50 bytes.
  const bin = Buffer.alloc(84 + 50);
  bin.writeUInt32LE(1, 80);
  check('detectSTLFormat: binary header -> binary', detectSTLFormat(bin) === 'binary');
  const ascii = Buffer.from('solid test\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n      vertex 1 0 0\n      vertex 0 1 0\n    endloop\n  endfacet\nendsolid test\n');
  check('detectSTLFormat: solid text -> ascii', detectSTLFormat(ascii) === 'ascii');
  // 'solid' header but size mismatch -> ascii (not binary).
  check('detectSTLFormat: solid + wrong size -> ascii', detectSTLFormat(Buffer.concat([Buffer.from('solid x'), Buffer.alloc(200)])) === 'ascii');
  check('countAsciiSTLFacets: 1 facet', countAsciiSTLFacets(ascii.toString()) === 1);
  check('triangleSignedVolume: unit tetra -> 1/6', approx(triangleSignedVolume(1, 0, 0, 0, 1, 0, 0, 0, 1), 1 / 6));
  // Closed tetrahedron (outward faces), volume 1/6. Vertices: a=(0,0,0),
  // b=(1,0,0), c=(0,1,0), d=(0,0,1); faces (a,c,b) (a,b,d) (a,d,c) (b,c,d).
  const tetPos = [
    0, 0, 0, 0, 1, 0, 1, 0, 0,
    0, 0, 0, 1, 0, 0, 0, 0, 1,
    0, 0, 0, 0, 0, 1, 0, 1, 0,
    1, 0, 0, 0, 1, 0, 0, 0, 1,
  ];
  check('computeMeshVolume: unit tetra -> 1/6', approx(computeMeshVolume(tetPos), 1 / 6), String(computeMeshVolume(tetPos)));
  // Unit cube 2x2x2 (12 tris), volume 8.
  const cubePos = [];
  const sq = (a, b, c, d) => { cubePos.push(...a, ...b, ...c, ...a, ...c, ...d); };
  const P = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  sq(P[0], P[3], P[2], P[1]); sq(P[4], P[5], P[6], P[7]); sq(P[0], P[1], P[5], P[4]);
  sq(P[2], P[3], P[7], P[6]); sq(P[0], P[4], P[7], P[3]); sq(P[1], P[2], P[6], P[5]);
  check('computeMeshVolume: 2x2x2 cube -> 8', approx(computeMeshVolume(cubePos), 8), String(computeMeshVolume(cubePos)));
  check('computeMeshVolume: indexed cube -> 8', approx(computeMeshVolume(cubePos, null), 8));
  const bb = computeBBox(new Float32Array([-1, -2, 3, 4, 5, -6]));
  check('computeBBox: min/max/size', bb.min.join(',') === '-1,-2,-6' && bb.max.join(',') === '4,5,3' && bb.size.join(',') === '5,7,9');
  check('computeBBox: empty -> null', computeBBox(new Float32Array(0)) === null);
}
{
  const buf = fs.readFileSync(path.join(NV2, 'nhanvat2_Rigged.glb'));
  const p = parseGLBInspector(buf);
  check('parseGLB(Rigged): version 2, JSON + BIN chunks', p.version === 2 && p.chunks.map((c) => c.type).join(',') === 'JSON,BIN');
  check('parseGLB(Rigged): JSON chunk 7084 B', p.chunks[0].length === 7084);
  check('parseGLB(Rigged): json parses, 1 mesh', p.json.meshes.length === 1);
  const ext = listExtensions(p.json);
  check('listExtensions(Rigged): KHR_materials_specular used', ext.used.join(',') === 'KHR_materials_specular' && ext.required.length === 0);
  const counts = countGLTFSections(p.json);
  check('countGLTFSections(Rigged): nodes 23, skins 1, accessors 7, bufferViews 10', counts.nodes === 23 && counts.skins === 1 && counts.accessors === 7 && counts.bufferViews === 10);
  const tree = buildNodeTree(p.json);
  const seen = new Set();
  const walk = (n) => { seen.add(n.index); n.children.forEach(walk); };
  tree.roots.forEach(walk); tree.orphans.forEach(walk);
  check('buildNodeTree(Rigged): roots + orphans cover all 23 nodes', seen.size === 23, `roots=${tree.roots.length} orphans=${tree.orphans.length}`);
  check('buildNodeTree(Rigged): single scene root named Armature', tree.roots.length === 1 && tree.roots[0].name === 'Armature', `roots=${tree.roots.length} name=${tree.roots[0]?.name}`);
  const hasMeshDesc = (n) => n.kind === 'mesh' || n.children.some(hasMeshDesc);
  check('buildNodeTree(Rigged): Armature has a mesh descendant', hasMeshDesc(tree.roots[0]));
  const d = describePrimitive(p.json, p.json.meshes[0].primitives[0]);
  check('describePrimitive(Rigged): 50000 tris, material named', d.triangles === 50000 && d.material.length > 0, `${d.triangles} tris, ${d.material}`);
  let threw = false;
  try { parseGLBInspector(Buffer.from('nope')); } catch { threw = true; }
  check('parseGLB: throws on bad magic', threw);
}
{
  check('formatDuration: 90 -> 1:30.00', formatDuration(90) === '1:30.00', formatDuration(90));
  check('formatDuration: 2.4 -> 2.40 s', formatDuration(2.4) === '2.40 s');
  check('formatDuration: 0 -> 0.00 s', formatDuration(0) === '0.00 s');
  check('estimateDrawCalls: materialPairs wins', estimateDrawCalls({ meshes: 3, materialPairs: 5 }) === 5);
  check('estimateDrawCalls: falls back to meshes', estimateDrawCalls({ meshes: 3 }) === 3);
  check('estimateDrawCalls: zero', estimateDrawCalls({}) === 0);
  check('estimateMemoryBytes: 100 verts + 50 tris, normal+uv -> 3800', estimateMemoryBytes({ verts: 100, tris: 50, hasNormals: true, hasUVs: true }) === 3800);
  check('estimateMemoryBytes: no normal/uv, unindexed -> 1200', estimateMemoryBytes({ verts: 100, tris: 50, hasNormals: false, hasUVs: false, indexed: false }) === 1200);
  check('estimateMemoryBytes: skinned adds 8 B/vert', estimateMemoryBytes({ verts: 10, tris: 0, hasNormals: false, hasUVs: false, hasSkin: true, indexed: false }) === 200);
  const s = summarizeModel({
    fileName: 'x.glb', fileSize: 1000, format: 'GLB', tris: 50000, verts: 37613, meshes: 1, nodes: 1,
    materials: 1, textures: 3, materialPairs: 1, animations: [{ name: 'Idle', duration: 2.4 }], bones: 0,
    bbox: { min: [-0.5, 0, -0.3], max: [0.5, 1.8, 0.3] },
  });
  check('summarizeModel: drawCalls 1, memBytes > 0', s.drawCalls === 1 && s.memBytes > 0, `draws=${s.drawCalls} mem=${s.memBytes}`);
  check('summarizeModel: totalAnimDuration 2.4', approx(s.totalAnimDuration, 2.4));
  const labels = s.rows.map((r) => r.label);
  for (const want of ['Tam giác', 'Đỉnh', 'Mesh', 'Vật liệu', 'Texture', 'Draw call (ước tính)', 'Hoạt ảnh', 'Xương (bone)', 'Bộ nhớ hình học (ước tính)', 'Kích thước bao (X × Y × Z)']) {
    check(`summarizeModel: row "${want}" present`, labels.includes(want));
  }
  const noBox = summarizeModel({ tris: 10, verts: 5 });
  check('summarizeModel: no bbox -> "Kích thước bao" is —', noBox.rows.find((r) => r.label === 'Kích thước bao').value === '—');
}
{
  check('hexColor: {1,0,0} -> #ff0000', hexColor({ r: 1, g: 0, b: 0 }) === '#ff0000');
  check('hexColor: 0x00ff00 -> #00ff00', hexColor(0x00ff00) === '#00ff00');
  check('hexColor: "#ABCDEF" -> #abcdef', hexColor('#ABCDEF') === '#abcdef');
  check('hexColor: [0,0,1] -> #0000ff', hexColor([0, 0, 1]) === '#0000ff');
  check('hexColor: null -> null', hexColor(null) === null && hexColor(undefined) === null);
  check('materialTypeLabel: Standard (PBR)', materialTypeLabel('MeshStandardMaterial') === 'Standard (PBR)');
  check('materialTypeLabel: Basic', materialTypeLabel('MeshBasicMaterial') === 'Basic (không chịu sáng)');
  check('materialTypeLabel: unknown passes through', materialTypeLabel('CustomMat') === 'CustomMat');
  check('MAP_SLOTS: includes map/normalMap/roughnessMap', MAP_SLOTS.includes('map') && MAP_SLOTS.includes('normalMap') && MAP_SLOTS.includes('roughnessMap'));
  const d = describeMaterial({
    name: 'Skin', type: 'MeshStandardMaterial', color: { r: 1, g: 0.8, b: 0.6 },
    metalness: 0, roughness: 0.7, opacity: 1, transparent: false, side: 2,
    map: { name: 'base.png' }, normalMap: { name: 'nrm.png' },
  });
  check('describeMaterial: color #ffcc99, metal 0, rough 0.7', d.colorHex === '#ffcc99' && d.metalness === 0 && d.roughness === 0.7);
  check('describeMaterial: doubleSided true (side 2), 2 maps', d.doubleSided === true && d.maps.length === 2 && d.maps[0].slot === 'map');
  check('describeMaterial: typeLabel Standard (PBR)', d.typeLabel === 'Standard (PBR)');
  const d2 = describeMaterial({});
  check('describeMaterial: empty -> defaults', d2.name === '(không tên)' && d2.maps.length === 0 && d2.transparent === false);
}
{
  check('estimateTextureBytes: 512x512x4 -> 1048576', estimateTextureBytes(512, 512, 4) === 1048576);
  check('estimateTextureBytes: 0 dims -> 0', estimateTextureBytes(0, 512) === 0);
  check('estimateTextureBytes: 1024x1024x3 -> 3145728', estimateTextureBytes(1024, 1024, 3) === 3145728);
  check('textureRole: normalMap -> Pháp tuyến', textureRole('normalMap').includes('Pháp tuyến'));
  check('textureRole: map -> Màu nền', textureRole('map').includes('Màu nền'));
  check('textureRole: roughnessMap -> nhám', textureRole('roughnessMap').includes('nhám'));
  check('textureRole: unknown passes through', textureRole('weirdSlot') === 'weirdSlot');
  const png = Buffer.alloc(24);
  png[0] = 0x89; png[1] = 0x50; png[2] = 0x4e; png[3] = 0x47;
  png.writeUInt32BE(512, 16); png.writeUInt32BE(256, 20);
  check('mimeFromBytes: PNG magic', mimeFromBytes(png) === 'image/png');
  check('parseImageDimensions: PNG 512x256', (() => { const d = parseImageDimensions(png); return d && d.width === 512 && d.height === 256; })());
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb]);
  check('mimeFromBytes: JPEG magic', mimeFromBytes(jpg) === 'image/jpeg');
  const gif = Buffer.alloc(10);
  gif.write('GIF89a', 0, 'ascii'); gif.writeUInt16LE(64, 6); gif.writeUInt16LE(48, 8);
  check('mimeFromBytes: GIF magic', mimeFromBytes(gif) === 'image/gif');
  check('parseImageDimensions: GIF 64x48', (() => { const d = parseImageDimensions(gif); return d && d.width === 64 && d.height === 48; })());
  check('mimeFromBytes: unknown -> null', mimeFromBytes(Buffer.from('hello world')) === null);
  check('parseImageDimensions: unknown -> null', parseImageDimensions(Buffer.from('hello world')) === null);
  const sum = summarizeTextures([
    { width: 512, height: 512, channels: 4 },
    { width: 1024, height: 1024, channels: 4 },
  ]);
  check('summarizeTextures: count 2, total 5 MB', sum.count === 2 && sum.totalEstimatedBytes === 5 * 1048576, `${sum.totalEstimatedBytes}`);
  check('summarizeTextures: largest is 1024', sum.largest.width === 1024);
  check('summarizeTextures: empty -> 0', summarizeTextures([]).count === 0 && summarizeTextures([]).totalEstimatedBytes === 0);
}

// ---------- 3) real nv2 GLBs (read-only) ----------
console.log('\n=== real nv2 GLBs (read-only) ===');
const FILES = {
  file1: { path: 'nhanvat2_1.glb', tris: 50000, verts: 37613, meshes: 1, nodes: 1, materials: 1, textures: 3, images: 3, animations: 0, skins: 0, bufferViews: 7, accessors: 4, jsonLen: 2180, fileBytes: 2438360 },
  file2: { path: 'nhanvat2_Rigged.glb', tris: 50000, verts: 37637, meshes: 1, nodes: 23, materials: 1, textures: 3, images: 3, animations: 0, skins: 1, bufferViews: 10, accessors: 7, jsonLen: 7084, fileBytes: 3198116 },
  file3: { path: 'nhanvat2_NeckFix.glb', tris: 52016, verts: 39753, meshes: 1, nodes: 1, materials: 2, textures: 3, images: 3, animations: 0, skins: 0, bufferViews: 11, accessors: 8, jsonLen: 2876, fileBytes: 2519632 },
};
const results = {};
for (const [key, spec] of Object.entries(FILES)) {
  const full = path.join(NV2, spec.path);
  const buf = fs.readFileSync(full);
  const h = parseGLBHeader(buf);
  check(`${key} ${spec.path}: header version 2, length = file size ${spec.fileBytes}`, h.version === 2 && h.length === spec.fileBytes);
  check(`${key} ${spec.path}: JSON chunk ${spec.jsonLen} B`, h.chunks[0].type === 'JSON' && h.chunks[0].length === spec.jsonLen);
  const p = parseGLBInspector(buf);
  const counts = countGLTFSections(p.json);
  check(`${key} ${spec.path}: meshes ${spec.meshes}, nodes ${spec.nodes}, materials ${spec.materials}`, counts.meshes === spec.meshes && counts.nodes === spec.nodes && counts.materials === spec.materials);
  check(`${key} ${spec.path}: textures ${spec.textures}, images ${spec.images}, animations ${spec.animations}, skins ${spec.skins}`, counts.textures === spec.textures && counts.images === spec.images && counts.animations === spec.animations && counts.skins === spec.skins);
  check(`${key} ${spec.path}: bufferViews ${spec.bufferViews}, accessors ${spec.accessors}`, counts.bufferViews === spec.bufferViews && counts.accessors === spec.accessors);
  check(`${key} ${spec.path}: extension KHR_materials_specular`, listExtensions(p.json).used.join(',') === 'KHR_materials_specular');
  const c2 = countGLTF(p.json);
  check(`${key} ${spec.path}: countGLTF agrees (textures ${spec.textures}, skins ${spec.skins})`, c2.textures === spec.textures && c2.skins === spec.skins);
  check(`${key} ${spec.path}: .gltf has no external refs (GLB is self-contained)`, gltfExternalRefs(p.json).length === 0);
  // Triangle / vertex totals via test/glb-read.js accessor reads.
  const gltf = parseGLB(full);
  let tris = 0, verts = 0;
  for (const mesh of gltf.json.meshes || []) {
    for (const prim of mesh.primitives) {
      const pos = readAccessor(gltf, prim.attributes.POSITION);
      const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
      tris += Math.round((idx ? idx.count : pos.count) / 3);
      verts += pos.count;
    }
  }
  check(`${key} ${spec.path}: ${spec.tris} tris, ${spec.verts} verts (accessor read)`, tris === spec.tris && verts === spec.verts, `${tris} tris, ${verts} verts`);
  const tree = buildNodeTree(p.json);
  const seen = new Set();
  const walk = (n) => { seen.add(n.index); n.children.forEach(walk); };
  tree.roots.forEach(walk); tree.orphans.forEach(walk);
  check(`${key} ${spec.path}: node tree covers all ${spec.nodes} nodes`, seen.size === spec.nodes);
  const primTris = p.json.meshes[0].primitives.reduce((s, pr) => s + describePrimitive(p.json, pr).triangles, 0);
  check(`${key} ${spec.path}: describePrimitive summed over ${p.json.meshes[0].primitives.length} primitive(s) = ${spec.tris}`, primTris === spec.tris, `${primTris} tris`);
  const stats = summarizeModel({
    fileName: spec.path, fileSize: spec.fileBytes, format: 'GLB', tris, verts, meshes: counts.meshes, nodes: counts.nodes,
    materials: counts.materials, textures: counts.textures, materialPairs: counts.meshes, animations: [], bones: counts.skins ? 21 : 0,
    bbox: { min: [-0.5, 0, -0.3], max: [0.5, 1.8, 0.3] },
  });
  check(`${key} ${spec.path}: summarizeModel drawCalls ${counts.meshes}, mem > 0`, stats.drawCalls === counts.meshes && stats.memBytes > 0, `mem=${stats.memBytes}`);
  results[key] = { file: spec.path, fileBytes: spec.fileBytes, tris, verts, ...counts, extensionsUsed: listExtensions(p.json).used, treeRoots: tree.roots.length, treeOrphans: tree.orphans.length, drawCalls: stats.drawCalls, estMemBytes: stats.memBytes };
}

// Schema chung round5 (test/test-round5-schema.js, round5/v1):
// { generatedAt, schema, note, pass, fail, results: { <key>: {...so do...} } }.
// `tools` là trường phụ riêng 5B (danh sách trang tool được kiểm).
// Ghi qua writer chung để cả 4 harness cùng 1 đường ghi + tự kiểm hình dạng.
writeRound5Report(OUT, {
  note: 'Phase 5B harness. Read-only test on real nv2 GLBs in ~/workspace/nhanvat23 (no files copied into the repo). The 7 new tools are original designs (no real 3DLabTools UI exists for them — all 20 were "Sắp ra mắt"); approximations are labelled in the UI and docs (draw-call/memory estimates, STL volume estimate, texture decompressed-size estimate).',
  pass, fail,
  results,
  extra: { tools: Object.keys(TOOLS) },
});
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
