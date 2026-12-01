// test-round5d.js — ROUND 5 phase 5D: Model Validator, Model Metadata,
// 3D File Validator (3 tool mới, bộ check/metadata của bản clone).
// 1) HTML: mọi nhãn/control chính có mặt, không còn badge "Sắp ra mắt",
//    không có nút giả (đăng nhập/tải lên/đổi ngôn ngữ), mọi file local
//    tham chiếu (css/js) tồn tại.
// 2) Unit test các hàm thuần: nhận diện magic bytes từng định dạng,
//    tính verdict từ số lỗi/cảnh báo, format hash/kích thước, check
//    hình học / skin weight / clip, metadata glTF/FBX/OBJ/STL.
// 3) Sanity với file nv2 thật trong ~/workspace/nhanvat23 (CHỈ ĐỌC,
//    không copy vào repo): đọc magic bytes + header GLB của cả 3 file,
//    kiểm chứng validator nhận đúng GLB, metadata đếm đúng, hình học
//    sạch (0 NaN, 0 tam giác suy biến), skin weight rigged sạch.
// Writes test/test-round5d.json. Run: node test/test-round5d.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  detectFormat, parseGLBHeader, parsePNGInfo, parseJPEGInfo, parseWebPInfo,
  validateFileBytes, computeVerdict, summarizeChecks, formatBytes, bytesToHex,
  sha256Hex, suggestTool, checkObjText, FORMAT_LABELS,
} from '../js/file-validator-app.js';
import {
  buildNodeTree, flattenNodeTree, extractGLTFMetadata, extractFBXMetadata,
  extractOBJMetadata, extractSTLMetadata, buildMetadataReport,
} from '../js/model-metadata-app.js';
import {
  checkPositions, checkSkinWeights, checkAnimationClips, validateGLTFJson,
  buildValidatorReport, VALIDATOR_NOTE,
} from '../js/model-validator-app.js';
import { parseGLB, readAccessor } from './glb-read.js';
import { writeRound5Report } from './test-round5-schema.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const NV2 = path.resolve(process.env.HOME, 'workspace/nhanvat23');
const OUT = path.resolve(DIR, 'test-round5d.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const enc = (s) => new TextEncoder().encode(s);
function u8(arr) { return new Uint8Array(arr); }

// ---------- 1) HTML ----------
console.log('=== HTML: 3 trang tool mới ===');
const PAGES = {
  'tools/model-validator.html': { js: 'js/model-validator-app.js', ids: ['btn-import', 'btn-import2', 'file-input', 'char-status', 'btn-what', 'what-box', 'btn-help', 'btn-run', 'btn-export', 'viewport', 'empty-state', 'steps', 'next-label', 'val-results', 'toast'], labels: ['Model Validator', 'Chạy kiểm tra', 'Xuất báo cáo JSON', '1. Nhập mô hình', '2. Chạy kiểm tra', '3. Xuất báo cáo', 'Bộ check này là của bản clone'] },
  'tools/model-metadata.html': { js: 'js/model-metadata-app.js', ids: ['btn-import', 'btn-import2', 'file-input', 'char-status', 'btn-what', 'what-box', 'btn-help', 'btn-export', 'viewport', 'empty-state', 'steps', 'next-label', 'meta-results', 'toast'], labels: ['Model Metadata', 'Xuất metadata JSON', '1. Nhập mô hình', '2. Xem metadata', '3. Xuất JSON', 'SHA-256'] },
  'tools/file-validator.html': { js: 'js/file-validator-app.js', ids: ['btn-import', 'btn-import2', 'file-input', 'char-status', 'btn-what', 'what-box', 'btn-help', 'btn-export', 'drop-zone', 'steps', 'next-label', 'fv-results', 'toast'], labels: ['3D File Validator', 'Kéo-thả file vào đây', 'Chọn file', 'Xuất báo cáo JSON', '1. Chọn file', '2. Xem kết quả', 'magic bytes'] },
};
for (const [page, spec] of Object.entries(PAGES)) {
  const html = read(page);
  check(`${page}: không còn badge "Sắp ra mắt"`, !html.includes('badge soon') && !html.includes('class="badge'));
  check(`${page}: không còn placeholder 10 dòng`, !html.includes('chỉ có tên trên trang gốc'));
  for (const id of spec.ids) check(`${page}: có id="${id}"`, html.includes(`id="${id}"`));
  for (const label of spec.labels) check(`${page}: có nhãn "${label}"`, html.includes(label));
  check(`${page}: link script ${spec.js}`, html.includes(`src="../${spec.js}"`) && exists(spec.js));
  check(`${page}: không có nút giả đăng nhập/tải lên/đổi ngôn ngữ`, !html.includes('btn-signin') && !html.includes('btn-upload') && !html.includes('btn-lang'));
  check(`${page}: nav có 7 tool thật + link index`, ['3d-viewer.html', 'analyzer.html', 'mesh-cleaner.html', 'retopology.html', 'lod.html', 'texture.html', 'animation.html', '../index.html'].every((h) => html.includes(`href="${h}"`)));
  check(`${page}: nav có 2 tool mới còn lại`, ['model-validator.html', 'model-metadata.html', 'file-validator.html'].filter((h) => h !== page.split('/')[1]).every((h) => html.includes(`href="${h}"`)));
  check(`${page}: chỉ dùng nhãn tiếng Việt (không có data-i18n giả)`, !html.includes('data-i18n'));
  check(`${page}: tham chiếu ../css/main.css tồn tại`, exists('css/main.css'));
}
{
  const v = read('tools/model-validator.html'), m = read('tools/model-metadata.html');
  check('model-validator + model-metadata: có importmap three r160', v.includes('three@0.160.0') && m.includes('three@0.160.0'));
  check('file-validator: KHÔNG cần viewport/three (chỉ kiểm tra file)', !read('tools/file-validator.html').includes('importmap') && !read('tools/file-validator.html').includes('id="viewport"'));
}

// ---------- 2a) format helpers ----------
console.log('\n=== format helpers + verdict ===');
check('formatBytes: 0 -> "0 B"', formatBytes(0) === '0 B');
check('formatBytes: 2438360 -> "2.33 MB"', formatBytes(2438360) === '2.33 MB', formatBytes(2438360));
check('formatBytes: 2519632 -> "2.40 MB"', formatBytes(2519632) === '2.40 MB', formatBytes(2519632));
check('formatBytes: 1500 -> "1.5 KB"', formatBytes(1500) === '1.5 KB');
check('formatBytes: null -> "—"', formatBytes(null) === '—');
check('bytesToHex: [0,255,16] -> "00ff10"', bytesToHex(u8([0, 255, 16])) === '00ff10');
check('bytesToHex: rỗng -> ""', bytesToHex(u8([])) === '');
check('computeVerdict: 0 lỗi/0 cảnh báo -> Đạt', computeVerdict({ errors: 0, warnings: 0 }) === 'Đạt');
check('computeVerdict: 0 lỗi/1 cảnh báo -> Cần xem lại', computeVerdict({ errors: 0, warnings: 1 }) === 'Cần xem lại');
check('computeVerdict: 1 lỗi/0 cảnh báo -> Lỗi', computeVerdict({ errors: 1, warnings: 0 }) === 'Lỗi');
check('computeVerdict: 1 lỗi/2 cảnh báo -> Lỗi (lỗi thắng)', computeVerdict({ errors: 1, warnings: 2 }) === 'Lỗi');
{
  const s = summarizeChecks([{ status: 'pass' }, { status: 'warn' }, { status: 'fail' }, { status: 'pass' }]);
  check('summarizeChecks: 2 pass / 1 warn / 1 fail -> Lỗi', s.passes === 2 && s.warnings === 1 && s.errors === 1 && s.verdict === 'Lỗi');
}
{
  const h = await sha256Hex(new TextEncoder().encode('abc').buffer);
  check('sha256Hex("abc") = ba7816bf… (WebCrypto)', h === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', h);
  const nodeHash = createHash('sha256').update('abc').digest('hex');
  check('sha256Hex khớp node:crypto', h === nodeHash);
}
check('FORMAT_LABELS: đủ 11 định dạng', Object.keys(FORMAT_LABELS).length === 11);

// ---------- 2b) detectFormat: magic bytes từng định dạng ----------
console.log('\n=== detectFormat: magic bytes ===');
function glbBytes(jsonObj, binLen = 0) {
  const json = enc(JSON.stringify(jsonObj));
  const jsonPad = (4 - (json.length % 4)) % 4;
  const total = 12 + 8 + json.length + jsonPad + (binLen ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  out.set(enc('glTF'), 0);
  new DataView(out.buffer).setUint32(4, 2, true);
  new DataView(out.buffer).setUint32(8, total, true);
  new DataView(out.buffer).setUint32(12, json.length + jsonPad, true);
  new DataView(out.buffer).setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  if (binLen) {
    const off = 20 + json.length + jsonPad;
    new DataView(out.buffer).setUint32(off, binLen, true);
    new DataView(out.buffer).setUint32(off + 4, 0x004e4942, true);
  }
  return out;
}
const MIN_GLB_JSON = { asset: { version: '2.0', generator: 'test' }, meshes: [{ name: 'm', primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 0, componentType: 5125, count: 3, type: 'SCALAR' }], bufferViews: [{ buffer: 0, byteLength: 48 }] };
check('detectFormat: GLB magic -> glb (high)', detectFormat(glbBytes(MIN_GLB_JSON, 48), 'x.glb').format === 'glb' && detectFormat(glbBytes(MIN_GLB_JSON, 48), 'x.glb').confidence === 'high');
check('detectFormat: glTF JSON có asset -> gltf (high)', detectFormat(enc('{"asset":{"version":"2.0"},"meshes":[]}'), 'x.gltf').format === 'gltf');
check('detectFormat: JSON không asset nhưng có meshes -> gltf (medium)', detectFormat(enc('{"meshes":[],"nodes":[]}'), 'x.gltf').confidence === 'medium');
check('detectFormat: FBX nhị phân thật (magic 20 ký tự + \\0, version @23) -> fbx-binary',
  (() => { const b = new Uint8Array(64); b.set(enc('Kaydara FBX Binary  '), 0); b[20] = 0; b[21] = 0x1a; new DataView(b.buffer).setUint32(23, 7400, true); return detectFormat(b, 'x.fbx').format === 'fbx-binary'; })());
check('detectFormat: FBX ASCII "; FBX" -> fbx-text', detectFormat(enc('; FBX 7.4.0 project file\nFBXHeaderExtension:  {}'), 'x.fbx').format === 'fbx-text');
{
  const obj = enc('# comment\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nf 1/1 2/1 3/1\n');
  check('detectFormat: OBJ text -> obj (high)', detectFormat(obj, 'x.obj').format === 'obj' && detectFormat(obj, 'x.obj').confidence === 'high');
}
{
  const stl = enc('solid test\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n      vertex 1 0 0\n      vertex 0 1 0\n    endloop\n  endfacet\nendsolid test\n');
  check('detectFormat: STL ASCII -> stl-ascii', detectFormat(stl, 'x.stl').format === 'stl-ascii');
}
{
  const b = new Uint8Array(84 + 2 * 50);
  new DataView(b.buffer).setUint32(80, 2, true);
  check('detectFormat: STL nhị phân (84 + n×50 khớp size) -> stl-binary', detectFormat(b, 'x.stl').format === 'stl-binary');
}
{
  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(png.buffer).setUint32(8, 13, true);
  png.set(enc('IHDR'), 12);
  new DataView(png.buffer).setUint32(16, 100, true); // width BE
  new DataView(png.buffer).setUint32(20, 50, true); // height BE
  png[24] = 8; png[25] = 2;
  png.set(enc('IEND'), 29);
  check('detectFormat: PNG signature -> png', detectFormat(png, 'x.png').format === 'png');
  const info = parsePNGInfo(png);
  check('parsePNGInfo: 100×50, bitDepth 8', info && info.width === 100 && info.height === 50 && info.bitDepth === 8, JSON.stringify(info));
}
{
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x20, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
  check('detectFormat: JPEG SOI -> jpg', detectFormat(jpg, 'x.jpg').format === 'jpg');
  const info = parseJPEGInfo(jpg);
  check('parseJPEGInfo: 32×16', info && info.width === 32 && info.height === 16, JSON.stringify(info));
}
{
  const webp = new Uint8Array(40);
  webp.set(enc('RIFF'), 0);
  new DataView(webp.buffer).setUint32(4, 32, true);
  webp.set(enc('WEBP'), 8);
  webp.set(enc('VP8 '), 12);
  new DataView(webp.buffer).setUint32(16, 14, true);
  webp.set([0x00, 0x00, 0x00, 0x9d, 0x01, 0x2a], 20);
  new DataView(webp.buffer).setUint16(26, 64, true);
  new DataView(webp.buffer).setUint16(28, 48, true);
  check('detectFormat: RIFF/WEBP -> webp', detectFormat(webp, 'x.webp').format === 'webp');
  const info = parseWebPInfo(webp);
  check('parseWebPInfo: 64×48 (VP8 lossy)', info && info.width === 64 && info.height === 48, JSON.stringify(info));
}
check('detectFormat: file rỗng -> unknown', detectFormat(u8([]), 'x.bin').format === 'unknown');
check('detectFormat: text lạ -> unknown', detectFormat(enc('hello world, this is not a 3d file'), 'x.bin').format === 'unknown');
check('detectFormat: không dựa vào đuôi file (GLB đổi tên .txt vẫn là glb)',
  detectFormat(glbBytes(MIN_GLB_JSON, 48), 'model.txt').format === 'glb');

// ---------- 2c) parseGLBHeader + validateFileBytes ----------
console.log('\n=== parseGLBHeader + validateFileBytes ===');
{
  const h = parseGLBHeader(glbBytes(MIN_GLB_JSON, 48));
  check('parseGLBHeader: valid, version 2', h.valid === true && h.version === 2);
  check('parseGLBHeader: declared == actual', h.declaredLength === h.actualLength);
  check('parseGLBHeader: json.generator = test', h.json && h.json.asset.generator === 'test');
  check('parseGLBHeader: binLength 48', h.binLength === 48);
  const bad = parseGLBHeader(enc('not a glb at all........'));
  check('parseGLBHeader: magic sai -> valid=false', bad.valid === false);
  const short = parseGLBHeader(u8([0x67, 0x6c]));
  check('parseGLBHeader: file <12 byte -> valid=false', short.valid === false);
}
{
  const r = validateFileBytes(glbBytes(MIN_GLB_JSON, 48), 'mini.glb');
  check('validateFileBytes: GLB mini hợp lệ -> Đạt (0 lỗi)', r.format === 'glb' && r.errors === 0 && r.verdict === 'Đạt', `${r.passes} pass / ${r.warnings} warn / ${r.errors} err`);
  const trunc = glbBytes(MIN_GLB_JSON, 48).subarray(0, 30);
  const rt = validateFileBytes(trunc, 'cut.glb');
  check('validateFileBytes: GLB cắt ngang -> Lỗi', rt.errors > 0 && rt.verdict === 'Lỗi', `${rt.errors} lỗi`);
  const unk = validateFileBytes(enc('hello world'), 'x.bin');
  check('validateFileBytes: file lạ -> Lỗi + suggestion null', unk.format === 'unknown' && unk.verdict === 'Lỗi' && unk.suggestion === null);
  const objBad = validateFileBytes(enc('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 99\n'), 'bad.obj');
  check('validateFileBytes: OBJ mặt trỏ đỉnh 99/3 -> Lỗi', objBad.errors > 0 && objBad.verdict === 'Lỗi', objBad.checks.find((c) => c.id === 'obj-indices').detail);
  const objOk = validateFileBytes(enc('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'), 'ok.obj');
  check('validateFileBytes: OBJ đúng -> Đạt', objOk.verdict === 'Đạt', `${objOk.passes} pass`);
  const stlBin = new Uint8Array(84 + 2 * 50);
  new DataView(stlBin.buffer).setUint32(80, 2, true);
  check('validateFileBytes: STL nhị phân đúng -> Đạt', validateFileBytes(stlBin, 'x.stl').verdict === 'Đạt');
  const stlAscii = validateFileBytes(enc('solid t\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n   vertex 0 1 0\n  endloop\n endfacet\nendsolid t\n'), 'x.stl');
  check('validateFileBytes: STL ASCII đúng -> Đạt', stlAscii.verdict === 'Đạt');
  const fbxBin = new Uint8Array(64);
  fbxBin.set(enc('Kaydara FBX Binary  '), 0); fbxBin[20] = 0; fbxBin[21] = 0x1a;
  new DataView(fbxBin.buffer).setUint32(23, 7400, true);
  const rf = validateFileBytes(fbxBin, 'x.fbx');
  check('validateFileBytes: FBX nhị phân v7400 -> Cần xem lại (chỉ cảnh báo phạm vi)', rf.verdict === 'Cần xem lại' && rf.errors === 0, rf.checks.map((c) => c.id + ':' + c.status).join(', '));
}
check('suggestTool: glb -> Model Validator', suggestTool('glb') && suggestTool('glb').href === 'model-validator.html');
check('suggestTool: png -> Texture Optimizer', suggestTool('png') && suggestTool('png').href === 'texture.html');
check('suggestTool: fbx-binary -> Model Validator', suggestTool('fbx-binary').href === 'model-validator.html');
check('suggestTool: unknown -> null', suggestTool('unknown') === null);
{
  const o = checkObjText('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\nf 1 2 -1\nf 1 2 99\n');
  check('checkObjText: 3 đỉnh / 3 mặt / 1 mặt lỗi (chỉ số 99)', o.vertices === 3 && o.faces === 3 && o.badFaces === 1 && o.outOfRange === true, JSON.stringify(o));
}

// ---------- 2d) checkPositions / checkSkinWeights / checkAnimationClips ----------
console.log('\n=== checkPositions / checkSkinWeights / checkAnimationClips ===');
{
  // Tam giác vuông chuẩn + 1 tam giác suy biến (đỉnh trùng) + 1 tam giác diện tích 0 (3 điểm thẳng hàng).
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0]);
  const idx = new Uint32Array([0, 1, 2, 3, 3, 4, 4, 5, 6]);
  const r = checkPositions(pos, idx);
  check('checkPositions: 7 đỉnh / 3 tam giác / 2 suy biến', r.vertexCount === 7 && r.triangleCount === 3 && r.degenerateTris === 2, JSON.stringify(r));
  const nan = checkPositions(new Float32Array([0, 0, 0, NaN, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
  check('checkPositions: NaN đếm được (1)', nan.nanCount === 1 && nan.infCount === 0);
  const inf = checkPositions(new Float32Array([0, 0, 0, Infinity, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
  check('checkPositions: Infinity đếm được (1)', inf.infCount === 1);
  const nonIdx = checkPositions(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  check('checkPositions: không index -> tam giác tuần tự', nonIdx.triangleCount === 1 && nonIdx.degenerateTris === 0);
  const oob = checkPositions(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 9]));
  check('checkPositions: chỉ số vượt đỉnh -> suy biến', oob.degenerateTris === 1);
}
{
  const w = new Float32Array([1, 0, 0, 0, 0.5, 0.5, 0, 0, 0, 0, 0, 0, 0.7, 0.7, 0, 0]);
  const j = new Uint16Array([0, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0, 0, 5, 1, 0, 0]);
  const r = checkSkinWeights(w, j, 3);
  check('checkSkinWeights: 4 đỉnh / 1 không weight / 1 tổng >1 / 1 joint sai / maxInf 2',
    r.vertexCount === 4 && r.unweightedVerts === 1 && r.overOneVerts === 1 && r.invalidJoints === 1 && r.maxInfluences === 2, JSON.stringify(r));
  const clean = checkSkinWeights(new Float32Array([1, 0, 0, 0, 0.5, 0.5, 0, 0]), null, null);
  check('checkSkinWeights: weight sạch -> 0 vấn đề', clean.unweightedVerts === 0 && clean.overOneVerts === 0);
}
{
  const ok = checkAnimationClips([{ name: 'Idle', duration: 2.4, tracks: [{ name: 'hip.position', times: [0, 1, 2.4], values: [0, 0, 0, 1, 1, 1, 2, 2, 2] }] }]);
  check('checkAnimationClips: clip đúng -> 0 issue', ok.length === 0);
  const bad = checkAnimationClips([
    { name: 'Empty', duration: 1, tracks: [] },
    { name: 'BadTime', duration: 1, tracks: [{ name: 'x', times: [0, 0.5, 0.4], values: [0, 1, 2] }] },
    { name: 'BadLen', duration: 1, tracks: [{ name: 'y', times: [0, 1], values: [0, 1, 2] }] },
    { name: 'Zero', duration: 0, tracks: [{ name: 'z', times: [0, 1], values: [0, 1] }] },
  ]);
  check('checkAnimationClips: 4 lỗi phát hiện đủ (rỗng/times ngược/values lệch/duration 0)',
    bad.filter((i) => i.severity === 'fail').length === 4, bad.map((i) => i.clip + ': ' + i.detail).join(' | '));
  check('checkAnimationClips: rỗng -> 0 issue', checkAnimationClips([]).length === 0);
}

// ---------- 2e) validateGLTFJson + metadata ----------
console.log('\n=== validateGLTFJson + metadata ===');
{
  const good = { asset: { version: '2.0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 } }] }], accessors: [{ bufferView: 0 }, { bufferView: 0 }, { bufferView: 0 }], bufferViews: [{ byteLength: 100 }], images: [{ bufferView: 0 }], nodes: [{}] };
  const s = summarizeChecks(validateGLTFJson(good));
  check('validateGLTFJson: glTF đủ -> 0 lỗi', s.errors === 0, `${s.passes} pass / ${s.warnings} warn`);
  const bad = { asset: { version: '2.0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 5 }], bufferViews: [{ byteLength: 10 }], images: [{ bufferView: 9 }], skins: [{ joints: [0, 99] }], nodes: [{}], animations: [{ channels: [{ target: { node: 42 } }], samplers: [{ input: 7, output: 8 }] }] };
  const sb = summarizeChecks(validateGLTFJson(bad));
  check('validateGLTFJson: thiếu normal/UV + accessor/image/joint/anim sai -> có lỗi', sb.errors >= 4 && sb.warnings >= 1, `${sb.errors} lỗi / ${sb.warnings} cảnh báo`);
  check('VALIDATOR_NOTE: ghi rõ là bộ check của clone', VALIDATOR_NOTE.includes('bản clone') && VALIDATOR_NOTE.includes('không phải bộ check gốc'));
}
{
  const json = {
    asset: { version: '2.0', generator: 'TestGen', copyright: '(c) test', extras: { foo: 1 } },
    scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Root', children: [1, 2] }, { name: 'MeshNode', mesh: 0 }, { name: 'Bone', skin: 0 }, { name: 'Orphan' }],
    meshes: [{ name: 'M', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: 'Mat', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }], images: [{ name: 'tex', mimeType: 'image/png', bufferView: 0 }],
    animations: [{ name: 'Idle', channels: [{ target: { node: 1 } }], samplers: [{}] }],
    skins: [{ name: 'Skin', joints: [2], skeleton: 2 }],
    extensionsUsed: ['KHR_materials_test'], extensionsRequired: [],
  };
  const m = extractGLTFMetadata(json, { formatLabel: 'GLB (glTF 2.0)' });
  check('extractGLTFMetadata: generator/copyright/extras', m.generator === 'TestGen' && m.copyright === '(c) test' && m.extras.foo === 1);
  check('extractGLTFMetadata: counts (1 scene/4 nodes/1 mesh/1 mat/1 tex/1 anim/1 skin/1 joint)',
    m.counts.scenes === 1 && m.counts.nodes === 4 && m.counts.meshes === 1 && m.counts.materials === 1 && m.counts.textures === 1 && m.counts.animations === 1 && m.counts.skins === 1 && m.counts.joints === 1);
  check('extractGLTFMetadata: extensionsUsed giữ nguyên', m.extensionsUsed[0] === 'KHR_materials_test');
  check('extractGLTFMetadata: isSkinned=true (có skin)', m.isSkinned === true);
  check('extractGLTFMetadata: cây node có root + 2 con, node mồ côi #3', m.nodeTree.length === 1 && m.nodeTree[0].children.length === 2 && m.orphanNodeIndices.join(',') === '3');
  check('extractGLTFMetadata: node mesh type=mesh, bone type=skinned-node',
    m.nodeTree[0].children[0].type === 'mesh' && m.nodeTree[0].children[1].type === 'skinned-node');
  check('flattenNodeTree: 3 node trong cây (node mồ côi không nằm trong cây), depth root=0/con=1', flattenNodeTree(m.nodeTree).length === 3 && flattenNodeTree(m.nodeTree)[1].depth === 1);
  const t2 = buildNodeTree({ scenes: [{ nodes: [0] }], nodes: [{ children: [0] }] }); // tự trỏ chính mình: không treo
  check('buildNodeTree: node tự trỏ mình không treo (cycle guard)', t2.tree.length === 1 && t2.tree[0].children.length === 0);
  const rep = buildMetadataReport({ name: 'm.glb', size: 1234 }, 'aabbcc', { format: 'glb', formatLabel: 'GLB (glTF nhị phân)' }, m);
  check('buildMetadataReport: đủ file/sha256/metadata', rep.file.name === 'm.glb' && rep.file.sha256 === 'aabbcc' && rep.metadata.counts.meshes === 1);
  const vrep = buildValidatorReport({ name: 'm.glb', size: 1 }, [{ status: 'pass' }, { status: 'fail' }]);
  check('buildValidatorReport: summary 1 pass/1 fail -> Lỗi', vrep.summary.passes === 1 && vrep.summary.errors === 1 && vrep.summary.verdict === 'Lỗi');
}
{
  const fb = new Uint8Array(64);
  fb.set(enc('Kaydara FBX Binary  '), 0); fb[20] = 0; fb[21] = 0x1a;
  new DataView(fb.buffer).setUint32(23, 7400, true);
  const m = extractFBXMetadata(fb, { name: 'x.fbx' });
  check('extractFBXMetadata: FBX nhị phân version 7400, approximate=true', m.version === 7400 && m.approximate === true);
  const txt = extractFBXMetadata(enc('; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 7400\n\tCreator: "Test App"\n}\n\tModel: 1, "Model::A" {\n\tGeometry: 2, "Geometry::G" {\n\tAnimationStack: 3, "AnimStack::S" {\n'), { name: 'x.fbx' });
  check('extractFBXMetadata: FBX ASCII version/creator/counts', txt.version === 7400 && txt.generator === 'Test App' && txt.counts.models === 1 && txt.counts.geometries === 1 && txt.counts.animationStacks === 1, JSON.stringify(txt.counts));
  const o = extractOBJMetadata('v 0 0 0\nv 1 0 0\nvt 0 0\nvn 0 0 1\nf 1/1/1 2/1/1\nmtllib a.mtl\no Box\n');
  check('extractOBJMetadata: đếm v/vt/vn/f/mtllib/o', o.counts.v === 2 && o.counts.vt === 1 && o.counts.vn === 1 && o.counts.f === 1 && o.counts.o === 1 && o.counts.mtllib[0] === 'a.mtl');
  const sb = new Uint8Array(84 + 5 * 50);
  new DataView(sb.buffer).setUint32(80, 5, true);
  check('extractSTLMetadata: STL nhị phân 5 tam giác', extractSTLMetadata(sb, 'stl-binary').counts.triangles === 5);
  check('extractSTLMetadata: STL ASCII đếm facet', extractSTLMetadata(enc('solid x\nfacet normal 0 0 1\nfacet normal 0 1 0\nendsolid x\n'), 'stl-ascii').counts.triangles === 2);
}

// ---------- 3) sanity file nv2 thật (chỉ đọc) ----------
console.log('\n=== real nv2 GLBs (read-only) ===');
const FILES = {
  file1: { path: 'nhanvat2_1.glb', tris: 50000, generator: 'Tripo', skins: 0, joints: 0, verdict: 'Đạt', nodes: 1, meshes: 1, textures: 3, anims: 0 },
  file2: { path: 'nhanvat2_Rigged.glb', tris: 50000, generator: 'Khronos glTF Blender I/O v4.2.57', skins: 1, joints: 21, verdict: 'Cần xem lại', nodes: 23, meshes: 1, textures: 3, anims: 0 },
  file3: { path: 'nhanvat2_NeckFix.glb', tris: 52016, generator: 'Khronos glTF Blender I/O v4.2.57', skins: 0, joints: 0, verdict: 'Đạt', nodes: 1, meshes: 1, textures: 3, anims: 0 },
};
const results = {};
for (const [key, spec] of Object.entries(FILES)) {
  const full = path.join(NV2, spec.path);
  const buf = fs.readFileSync(full);
  const bytes = new Uint8Array(buf);
  check(`${key} ${spec.path}: magic bytes "glTF"`, buf.toString('ascii', 0, 4) === 'glTF');
  const det = detectFormat(bytes, spec.path);
  check(`${key} ${spec.path}: validator nhận đúng GLB (high)`, det.format === 'glb' && det.confidence === 'high');
  const h = parseGLBHeader(bytes);
  check(`${key} ${spec.path}: header GLB v2, declared == actual (${formatBytes(h.declaredLength)})`, h.valid && h.version === 2 && h.declaredLength === h.actualLength);
  check(`${key} ${spec.path}: chunk JSON parse được`, !!h.json && !h.jsonError);
  const v = validateFileBytes(bytes, spec.path);
  check(`${key} ${spec.path}: verdict "${spec.verdict}" (0 lỗi)`, v.verdict === spec.verdict && v.errors === 0, `${v.passes} pass / ${v.warnings} warn / ${v.errors} err`);
  if (spec.skins > 0) check(`${key} ${spec.path}: có cảnh báo glb-skin (file rigged)`, v.checks.some((c) => c.id === 'glb-skin' && c.status === 'warn'));
  check(`${key} ${spec.path}: gợi ý tool = Model Validator`, v.suggestion && v.suggestion.href === 'model-validator.html');
  const sha = createHash('sha256').update(buf).digest('hex');
  check(`${key} ${spec.path}: SHA-256 tính được (64 ký tự hex)`, /^[0-9a-f]{64}$/.test(sha), sha.slice(0, 16) + '…');
  const gltf = parseGLB(full);
  const meta = extractGLTFMetadata(gltf.json, { formatLabel: 'GLB (glTF 2.0)' });
  check(`${key} ${spec.path}: generator đúng`, meta.generator === spec.generator, meta.generator);
  check(`${key} ${spec.path}: version 2.0`, meta.version === '2.0');
  check(`${key} ${spec.path}: counts nodes=${spec.nodes} meshes=${spec.meshes} textures=${spec.textures} anims=${spec.anims} skins=${spec.skins} joints=${spec.joints}`,
    meta.counts.nodes === spec.nodes && meta.counts.meshes === spec.meshes && meta.counts.textures === spec.textures && meta.counts.animations === spec.anims && meta.counts.skins === spec.skins && meta.counts.joints === spec.joints, JSON.stringify(meta.counts));
  check(`${key} ${spec.path}: cây node 1 root, không node mồ côi`, meta.nodeTree.length === 1 && meta.orphanNodeIndices.length === 0);
  const gv = summarizeChecks(validateGLTFJson(gltf.json));
  check(`${key} ${spec.path}: validateGLTFJson 0 lỗi`, gv.errors === 0, `${gv.passes} pass / ${gv.warnings} warn / ${gv.errors} err`);
  let totalTris = 0, totalNan = 0, totalDegen = 0, skinReport = null;
  for (const mesh of gltf.json.meshes || []) for (const prim of mesh.primitives) {
    const pos = readAccessor(gltf, prim.attributes.POSITION);
    const idx = prim.indices !== undefined ? readAccessor(gltf, prim.indices) : null;
    const r = checkPositions(Float32Array.from(pos.data), idx ? Uint32Array.from(idx.data) : null);
    totalTris += r.triangleCount; totalNan += r.nanCount + r.infCount; totalDegen += r.degenerateTris;
    if (prim.attributes.WEIGHTS_0 !== undefined) {
      const w = readAccessor(gltf, prim.attributes.WEIGHTS_0);
      const j = readAccessor(gltf, prim.attributes.JOINTS_0);
      skinReport = checkSkinWeights(Float32Array.from(w.data), Uint16Array.from(j.data), gltf.json.skins[0].joints.length);
    }
  }
  check(`${key} ${spec.path}: hình học ${totalTris} tris = kỳ vọng ${spec.tris}`, totalTris === spec.tris, `${totalTris} tris`);
  check(`${key} ${spec.path}: 0 NaN/Infinity trong position`, totalNan === 0);
  check(`${key} ${spec.path}: 0 tam giác suy biến`, totalDegen === 0);
  if (spec.skins > 0) {
    check(`${key} ${spec.path}: skin weight sạch (0 đỉnh không weight, 0 tổng >1, 0 joint sai)`,
      skinReport.unweightedVerts === 0 && skinReport.overOneVerts === 0 && skinReport.invalidJoints === 0,
      `verts=${skinReport.vertexCount} maxInf=${skinReport.maxInfluences}`);
  }
  results[key] = { file: spec.path, size: buf.length, sha256: sha, verdict: v.verdict, passes: v.passes, warnings: v.warnings, errors: v.errors, generator: meta.generator, counts: meta.counts, triangles: totalTris, nanValues: totalNan, degenerateTris: totalDegen, skin: skinReport };
}
{
  // FBX rigged thật (chỉ đọc): validator nhận đúng FBX nhị phân v7400.
  const fbx = new Uint8Array(fs.readFileSync(path.join(NV2, 'nhanvat2_Rigged.fbx')));
  const det = detectFormat(fbx, 'nhanvat2_Rigged.fbx');
  check('nhanvat2_Rigged.fbx thật: nhận đúng fbx-binary', det.format === 'fbx-binary' && det.confidence === 'high');
  const m = extractFBXMetadata(fbx, { name: 'nhanvat2_Rigged.fbx' });
  check('nhanvat2_Rigged.fbx thật: metadata version 7400', m.version === 7400, 'version=' + m.version);
  const v = validateFileBytes(fbx, 'nhanvat2_Rigged.fbx');
  check('nhanvat2_Rigged.fbx thật: 0 lỗi (chỉ cảnh báo phạm vi header)', v.errors === 0 && v.verdict === 'Cần xem lại');
}

// Schema chung round5 (test/test-round5-schema.js, round5/v1):
// { generatedAt, schema, note, pass, fail, results: { <key>: {...so do...} } }.
// Ghi qua writer chung để cả 4 harness cùng 1 đường ghi + tự kiểm hình dạng.
writeRound5Report(OUT, {
  note: 'Phase 5D: Model Validator, Model Metadata, 3D File Validator. Bộ check/metadata là của bản clone (không phải của 3DLabTools gốc — 20 tool gốc đang "Sắp ra mắt"). Sanity trên file nv2 thật trong ~/workspace/nhanvat23, chỉ đọc, không copy vào repo. File rigged (nhanvat2_Rigged.glb) được CHẤP NHẬN với cảnh báo skin/binding (theo quyết định user 2026-11-29), không bị từ chối.',
  pass, fail,
  results,
});
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
