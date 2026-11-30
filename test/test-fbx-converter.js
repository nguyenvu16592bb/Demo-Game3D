// test-fbx-converter.js — test js/fbx-converter-app.js (pure logic, chạy Node).
// 1) Unit tests: chỉ nhận .fbx, bảng đích xuất (JSON có, FBX bị khóa),
//    tên file đích, formatBytes, chọn clip, cảnh báo mất skin, tên file
//    texture, ước lượng STL nhị phân, scene dump JSON, writers OBJ/STL
//    (bản sao nguyên logic từ js/converter-app.js).
// 2) File FBX thật trong ~/workspace (READ-ONLY, không copy vào repo):
//    kiểm tra header FBX + kích thước của 4 file dùng để kiểm trình duyệt.
// Writes test/test-fbx-converter.json. Run: node test/test-fbx-converter.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FBX_ONLY_ACCEPT,
  FBX_CONVERT_TARGETS,
  FBX_EXPORT_NOTE,
  SKIN_LOSS_WARNING_OBJ_STL,
  SKIN_LOSS_WARNING_GLB_NO_SKIN,
  isFbxFile,
  exportFormatById,
  isExportSupported,
  supportedExportIds,
  outputFileName,
  formatBytes,
  selectClipsForExport,
  stripSkinWarning,
  queueDetail,
  queueTotalTris,
  estimateSTLBinaryBytes,
  textureExportName,
  buildSceneDump,
  sceneDumpToJson,
  buildOBJ,
  buildSTLAscii,
  buildSTLBinary,
  trianglesOf,
} from '../js/fbx-converter-app.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-converter.json');
const HOME = process.env.HOME;
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

console.log('=== chỉ nhận .fbx ===');
check('FBX_ONLY_ACCEPT is .fbx', FBX_ONLY_ACCEPT === '.fbx');
check('isFbxFile: model.fbx', isFbxFile('model.fbx') === true);
check('isFbxFile: MODEL.FBX (hoa)', isFbxFile('MODEL.FBX') === true);
check('isFbxFile: nhanvat2_1_mixamo_202228-28230600.fbx', isFbxFile('nhanvat2_1_mixamo_202228-28230600.fbx') === true);
check('isFbxFile: từ chối .glb', isFbxFile('model.glb') === false);
check('isFbxFile: từ chối .gltf', isFbxFile('model.gltf') === false);
check('isFbxFile: từ chối .obj', isFbxFile('model.obj') === false);
check('isFbxFile: từ chối .stl', isFbxFile('model.stl') === false);
check('isFbxFile: từ chối .fbx.zip', isFbxFile('model.fbx.zip') === false);
check('isFbxFile: từ chối rỗng / không đuôi', isFbxFile('') === false && isFbxFile('model') === false);

console.log('\n=== bảng đích xuất (khác converter.html: có JSON, có batch) ===');
check('6 đích xuất (glb/obj/stl-ascii/stl-binary/json/fbx)',
  FBX_CONVERT_TARGETS.map((f) => f.id).join(',') === 'glb,obj,stl-ascii,stl-binary,json,fbx');
check('JSON là đích mới (converter.html không có)',
  exportFormatById('json') !== null && exportFormatById('json').supported === true && exportFormatById('json').ext === 'json');
check('FBX làm đích: KHÔNG hỗ trợ (khóa, kèm lý do)',
  exportFormatById('fbx').supported === false && exportFormatById('fbx').note === FBX_EXPORT_NOTE);
check('isExportSupported: glb/obj/stl-ascii/stl-binary/json = true, fbx = false',
  isExportSupported('glb') && isExportSupported('obj') && isExportSupported('stl-ascii') &&
  isExportSupported('stl-binary') && isExportSupported('json') && !isExportSupported('fbx') &&
  !isExportSupported('không-có'));
check('supportedExportIds: 5 đích, không chứa fbx',
  supportedExportIds().join(',') === 'glb,obj,stl-ascii,stl-binary,json');
check('FBX_EXPORT_NOTE nhắc three.js không có FBX writer',
  FBX_EXPORT_NOTE.includes('không có FBX writer'));

console.log('\n=== tên file đích ===');
check('outputFileName glb', outputFileName('nhanvat2.fbx', 'glb') === 'nhanvat2.glb');
check('outputFileName obj (nhiều dấu chấm)', outputFileName('a.b.c.fbx', 'obj') === 'a.b.c.obj');
check('outputFileName stl-ascii', outputFileName('model.fbx', 'stl-ascii') === 'model.stl');
check('outputFileName stl-binary', outputFileName('model.fbx', 'stl-binary') === 'model.stl');
check('outputFileName json', outputFileName('model.fbx', 'json') === 'model.json');
check('outputFileName fbx (tên vẫn tạo được, UI khóa nút)', outputFileName('model.fbx', 'fbx') === 'model.fbx');
check('outputFileName đích lạ -> null', outputFileName('model.fbx', 'không-có') === null);

console.log('\n=== formatBytes ===');
check('formatBytes 0 -> 0 B', formatBytes(0) === '0 B');
check('formatBytes 512 -> 512 B', formatBytes(512) === '512 B');
check('formatBytes 2048 -> 2.0 KB', formatBytes(2048) === '2.0 KB');
check('formatBytes 4727888 -> 4.51 MB', formatBytes(4727888) === '4.51 MB', formatBytes(4727888));

console.log('\n=== chọn clip animation để xuất ===');
{
  const all = ['Idle', 'Walk', 'Run', 'Attack'];
  check('chọn tất cả -> cả 4', selectClipsForExport(all, [...all], true).join(',') === 'Idle,Walk,Run,Attack');
  check('chọn 2/4 -> đúng 2, giữ thứ tự gốc',
    selectClipsForExport(all, ['Attack', 'Idle'], true).join(',') === 'Idle,Attack');
  check('keepAnimation=false -> [] dù đã tick',
    selectClipsForExport(all, [...all], false).length === 0);
  check('tên clip lạ bị bỏ qua', selectClipsForExport(all, ['Idle', 'KhôngCó'], true).join(',') === 'Idle');
  check('không có clip -> []', selectClipsForExport([], [], true).length === 0);
}

console.log('\n=== cảnh báo mất skin (quy tắc đã quyết: xử lý kèm cảnh báo, không chặn) ===');
check('OBJ + đã rig -> cảnh báo OBJ/STL',
  stripSkinWarning({ skinnedMeshes: 2, keepSkin: true, targetId: 'obj' }) === SKIN_LOSS_WARNING_OBJ_STL);
check('STL ASCII + đã rig -> cảnh báo OBJ/STL',
  stripSkinWarning({ skinnedMeshes: 1, keepSkin: true, targetId: 'stl-ascii' }) === SKIN_LOSS_WARNING_OBJ_STL);
check('STL nhị phân + đã rig -> cảnh báo OBJ/STL',
  stripSkinWarning({ skinnedMeshes: 1, keepSkin: true, targetId: 'stl-binary' }) === SKIN_LOSS_WARNING_OBJ_STL);
check('GLB + giữ skin + đã rig -> không cảnh báo',
  stripSkinWarning({ skinnedMeshes: 2, keepSkin: true, targetId: 'glb' }) === null);
check('GLB + BỎ skin + đã rig -> cảnh báo GLB tĩnh',
  stripSkinWarning({ skinnedMeshes: 2, keepSkin: false, targetId: 'glb' }) === SKIN_LOSS_WARNING_GLB_NO_SKIN);
check('file tĩnh (0 skinned) -> không cảnh báo ở mọi đích',
  stripSkinWarning({ skinnedMeshes: 0, keepSkin: true, targetId: 'obj' }) === null &&
  stripSkinWarning({ skinnedMeshes: 0, keepSkin: false, targetId: 'glb' }) === null);
check('JSON dump + đã rig -> không cảnh báo (dump không mất gì)',
  stripSkinWarning({ skinnedMeshes: 2, keepSkin: true, targetId: 'json' }) === null);

console.log('\n=== queueDetail (hồi quy: stats=null lúc đang parse không được throw) ===');
check('queueDetail: stats=null -> "Đang đọc…"',
  queueDetail({ name: 'a.fbx', size: 100, stats: null, animations: [] }) === 'Đang đọc…');
check('queueDetail: entry undefined -> "Đang đọc…", không throw',
  queueDetail(undefined) === 'Đang đọc…');
check('queueDetail: có stats -> mesh/tris/xương/clip',
  queueDetail({ name: 'a.fbx', size: 100, stats: { meshes: 2, triangles: 50000, vertices: 1, bones: 41, skinnedMeshes: 1 }, animations: [{}, {}, {}], status: 'Đã đọc xong' }) === '2 mesh · 50,000 tris · 41 xương · 3 clip · đã rig — Đã đọc xong');
check('queueDetail: file tĩnh -> không có "đã rig"',
  !queueDetail({ name: 'a.fbx', size: 100, stats: { meshes: 1, triangles: 12, vertices: 1, bones: 0, skinnedMeshes: 0 }, animations: [], status: 'OK' }).includes('đã rig'));
check('queueTotalTris: entry stats=null -> 0, không throw',
  queueTotalTris([{ stats: null }, { stats: { triangles: 50000 } }, { stats: { triangles: 120 } }]) === 50120);
check('queueTotalTris: rỗng / undefined -> 0',
  queueTotalTris([]) === 0 && queueTotalTris(undefined) === 0);

console.log('\n=== ước lượng STL nhị phân / tên texture ===');
check('estimateSTLBinaryBytes(0) = 84', estimateSTLBinaryBytes(0) === 84);
check('estimateSTLBinaryBytes(50000) = 84 + 50*50000',
  estimateSTLBinaryBytes(50000) === 84 + 50 * 50000, String(estimateSTLBinaryBytes(50000)));
check('textureExportName: base + index + tên sạch',
  textureExportName('nhanvat2.fbx', 'body_diffuse', 0) === 'nhanvat2_tex0_body_diffuse.png');
check('textureExportName: ký tự lạ -> _',
  textureExportName('model.fbx', 'tex: 01 / áo', 2) === 'model_tex2_tex_01_o.png');
check('textureExportName: không tên -> textureN',
  textureExportName('model.fbx', '', 1) === 'model_tex1_texture1.png');

console.log('\n=== scene dump JSON ===');
const dumpInfo = {
  sourceName: 'nhanvat2.fbx',
  sourceBytes: 4727888,
  exportedAt: '2026-11-30T12:00:00.000Z',
  stats: { meshes: 2, triangles: 50000, vertices: 37613, bones: 41, skinnedMeshes: 1, clips: 3, materials: 2, textures: 3 },
  nodes: [{ name: 'Root', type: 'Object3D', children: [{ name: 'Hips', type: 'Bone', children: [] }] }],
  bones: ['Hips', 'Spine', 'Head'],
  clips: [{ name: 'Idle', duration: 2.5, tracks: 41 }, { name: 'Walk', duration: 1.2, tracks: 41 }],
  materials: [{ name: 'body', type: 'MeshStandardMaterial', maps: ['map', 'normalMap'] }],
  textures: [{ name: 'body_diffuse', map: 'map', width: 2048, height: 2048 }],
};
{
  const d = buildSceneDump(dumpInfo);
  check('dump: format tag', d.format === 'fbx-converter-scene-dump/1');
  check('dump: source name + size', d.source.name === 'nhanvat2.fbx' && d.source.size === '4.51 MB', d.source.size);
  check('dump: stats giữ nguyên', d.stats.triangles === 50000 && d.stats.bones === 41 && d.stats.skinnedMeshes === 1);
  check('dump: cây node đệ quy (Root -> Hips)',
    d.nodes[0].name === 'Root' && d.nodes[0].children[0].name === 'Hips' && d.nodes[0].children[0].type === 'Bone');
  check('dump: bones/clips/materials/textures đủ',
    d.bones.length === 3 && d.clips.length === 2 && d.materials[0].maps.length === 2 && d.textures[0].width === 2048);
  check('dump: có ghi chú FBX->FBX không hỗ trợ',
    d.notes.some((n) => n.includes('FBX -> FBX không hỗ trợ')));
  const json = sceneDumpToJson(dumpInfo);
  const back = JSON.parse(json);
  check('sceneDumpToJson: JSON hợp lệ, round-trip giữ stats',
    back.stats.triangles === 50000 && back.clips[0].name === 'Idle');
  const empty = buildSceneDump({});
  check('dump rỗng: không crash, số liệu 0, mảng rỗng',
    empty.stats.meshes === 0 && empty.nodes.length === 0 && empty.bones.length === 0);
}

console.log('\n=== writers OBJ/STL (bản sao logic converter-app.js) ===');
{
  const mesh = {
    name: 'tri',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
  check('trianglesOf: 2 tam giác', trianglesOf(mesh) === 2);
  const obj = buildOBJ([mesh]);
  check('buildOBJ: có o/v/vt/vn/f', obj.includes('o tri') && obj.includes('v 1 0 0') && obj.includes('f 1/1/1 2/2/2 3/3/3'));
  const ascii = buildSTLAscii([mesh], 'tri');
  check('buildSTLAscii: solid/endsolid + 2 facet',
    ascii.startsWith('solid tri') && ascii.endsWith('endsolid tri\n') && (ascii.match(/facet normal/g) || []).length === 2);
  const bin = buildSTLBinary([mesh]);
  check('buildSTLBinary: 84 + 50*2 byte, header ghi 2 tam giác',
    bin.length === 84 + 100 && new DataView(bin.buffer).getUint32(80, true) === 2, `${bin.length} B`);
}

// ---------- file FBX thật (read-only) ----------
console.log('\n=== file FBX thật (read-only, không copy vào repo) ===');
const REAL_FILES = [
  { key: 'nhanvat2_mixamo', path: path.join(HOME, 'workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx'), expectBytes: 4727888 },
  { key: 'thieulam', path: path.join(HOME, 'workspace/user/files/thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx'), expectBytes: 7337772 },
  { key: 'nv2_anims', path: path.join(HOME, 'workspace/nhanvat23/nhanvat2_Rigged_Anims.fbx'), expectBytes: 3134124 },
  { key: 'nv3_anims', path: path.join(HOME, 'workspace/nhanvat23/nhanvat3_Rigged_Anims.fbx'), expectBytes: 3239036 },
];
const realResults = {};
for (const spec of REAL_FILES) {
  const exists = fs.existsSync(spec.path);
  check(`${spec.key}: file tồn tại`, exists, spec.path);
  if (!exists) { realResults[spec.key] = { exists: false }; continue; }
  const buf = fs.readFileSync(spec.path);
  const isBinary = buf.toString('ascii', 0, 21) === 'Kaydara FBX Binary  ';
  const isAscii = buf.toString('ascii', 0, 100).includes('FBXHeaderExtension');
  const version = isBinary ? buf.readUInt32LE(23) : null;
  check(`${spec.key}: đúng header FBX (${isBinary ? 'binary v' + version : 'ascii'})`, isBinary || isAscii);
  check(`${spec.key}: kích thước khớp (${formatBytes(spec.expectBytes)})`, buf.length === spec.expectBytes, `${formatBytes(buf.length)}`);
  check(`${spec.key}: đuôi .fbx -> isFbxFile true`, isFbxFile(path.basename(spec.path)));
  check(`${spec.key}: tên đích GLB tạo được`, outputFileName(path.basename(spec.path), 'glb').endsWith('.glb'));
  realResults[spec.key] = {
    path: spec.path, bytes: buf.length, size: formatBytes(buf.length),
    binary: isBinary, version, outGlb: outputFileName(path.basename(spec.path), 'glb'),
  };
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-logic test cho FBX Converter (chỉ nhận .fbx, batch, chọn clip, giữ/bỏ skin, JSON dump, texture riêng, cảnh báo mất skin). File FBX thật chỉ đọc header + kích thước (không copy vào repo); convert thật + kiểm trình duyệt xem báo cáo tay.',
  realFiles: realResults,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
