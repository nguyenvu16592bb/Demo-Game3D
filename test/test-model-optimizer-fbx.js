// test-model-optimizer-fbx.js — test js/model-optimizer-fbx.js (phân tích FBX
// cho tools/model-optimizer.html: nhập + phân tích FBX, ước tính phần).
// 1) Synthetic unit tests trên object giả (mẫu boss1: rig 22 xương + 14 clip
//    × 66 channel, cao 180 đơn vị cm): detectUnits, parseUnitScaleFactor
//    (binary + ASCII, bytes tự tạo), computeBBox, collectSkinUsage,
//    analyzeFBX (xương/clip/texture/cao/đơn vị/scaleFix/xương không dùng),
//    estimateFBXPartSizes.
// 2) REAL FBX files (READ-ONLY, không copy vào repo): header + UnitScaleFactor
//    đo từ bytes thật — X-Bot (ASCII, 7300, factor 1), thandieu-Mixamo
//    (binary 7300, factor 100), nv2/nv3_Rigged_Anims + soidown Anims
//    (binary 7400, factor 1), lenhhosung-AutoRigPro-Fixed (binary 7300,
//    factor 100), boss1_2048_Anims (binary 7400, factor 1).
// Cấu trúc đầy đủ (bones/clips/textures qua FBXLoader) được kiểm trong
// probe trình duyệt thật ~/workspace/model-optimizer-test/b1-fbx/.
// Writes test/test-model-optimizer-fbx.json. Run: node test/test-model-optimizer-fbx.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeFBX, estimateFBXPartSizes, detectUnits, parseUnitScaleFactor,
  computeBBox, collectSkinUsage, parseFBXHeader, planScaleFix,
  blenderExportInterface, BLENDER_EXPORT_INTERFACE,
} from '../js/model-optimizer-fbx.js';
import { estimateGLBSize } from '../js/lod.js';
import { estimateImageBytes } from '../js/fbx-optimizer-app.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-model-optimizer-fbx.json');
const HOME = process.env.HOME;
let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- fake boss1: 22 xương + 14 clip × 66 track, cao 180 cm ----------
const BONE_NAMES = [
  'Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'RightUpLeg', 'RightLeg', 'RightFoot',
  'Extra_L', 'Extra_R', // 2 xương không dùng: không weight, không track
];
// Cây cha: Extra_L/Extra_R là lá con của Hips (không phải tổ tiên xương dùng).
const BONE_PARENT = {
  Hips: 'Root', Spine: 'Hips', Chest: 'Spine', Neck: 'Chest', Head: 'Neck',
  LeftShoulder: 'Chest', LeftArm: 'LeftShoulder', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  RightShoulder: 'Chest', RightArm: 'RightShoulder', RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg',
  RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg',
  Extra_L: 'Hips', Extra_R: 'Hips',
};

function makeFakeBoss1() {
  const boneObjs = {};
  for (const name of BONE_NAMES) {
    boneObjs[name] = {
      name, isBone: true, position: { x: 0, y: 0, z: 0 },
      children: [], parent: null,
    };
  }
  for (const [child, parent] of Object.entries(BONE_PARENT)) {
    boneObjs[child].parent = boneObjs[parent];
    boneObjs[parent].children.push(boneObjs[child]);
  }
  // Mesh skin: 600 đỉnh, y 0..180 (cm), x/z trong [-30, 30].
  const VERTS = 600;
  const posArr = new Float32Array(VERTS * 3);
  for (let i = 0; i < VERTS; i++) {
    posArr[i * 3] = ((i * 37) % 61) - 30;
    posArr[i * 3 + 1] = (i / (VERTS - 1)) * 180;
    posArr[i * 3 + 2] = ((i * 53) % 41) - 20;
  }
  // Skin: đỉnh i gắn xương (i % 20) trọng số 1.0 — xương 20, 21 không có đỉnh nào.
  const skinIndex = new Uint16Array(VERTS * 4);
  const skinWeight = new Float32Array(VERTS * 4);
  for (let i = 0; i < VERTS; i++) {
    skinIndex[i * 4] = i % 20;
    skinWeight[i * 4] = 1.0;
  }
  const skinnedMesh = {
    name: 'BossBody', isSkinnedMesh: true, isMesh: true,
    position: { x: 0, y: 0, z: 0 }, parent: null, children: [],
    geometry: {
      attributes: {
        position: { array: posArr, count: VERTS, itemSize: 3 },
        normal: { array: new Float32Array(VERTS * 3), count: VERTS, itemSize: 3 },
        uv: { array: new Float32Array(VERTS * 2), count: VERTS, itemSize: 2 },
        skinIndex: { array: skinIndex, count: VERTS, itemSize: 4 },
        skinWeight: { array: skinWeight, count: VERTS, itemSize: 4 },
      },
      index: null,
    },
    material: {
      name: 'BossMat', type: 'MeshStandardMaterial', color: undefined,
      map: { name: 'boss_color.png', image: { width: 1024, height: 1024, src: 'boss_color.png' } },
    },
    skeleton: { bones: BONE_NAMES.slice(0, 20).map((n) => boneObjs[n]) },
  };
  // 14 clip × 66 track: node xoay vòng 20 xương đầu (xương 20,21 không track),
  // property xen kẽ quaternion/position, mỗi track 30 key trong 1 s.
  const animations = [];
  const CLIP_NAMES = ['Idle', 'Walk', 'Run', 'Jump', 'Attack', 'Thrust', 'Slash', 'Combo',
    'Wave', 'Bow', 'Death', 'Hit', 'Block', 'Taunt'];
  for (const clipName of CLIP_NAMES) {
    const tracks = [];
    for (let i = 0; i < 66; i++) {
      const node = BONE_NAMES[i % 20];
      const prop = (i % 3 === 0) ? 'position' : 'quaternion';
      const times = [];
      for (let k = 0; k < 30; k++) times.push(k / 29);
      tracks.push({ name: `${node}.${prop}`, times });
    }
    animations.push({ name: clipName, duration: 1, tracks });
  }
  const root = {
    name: 'BossRoot', isBone: false, position: { x: 0, y: 0, z: 0 },
    children: [boneObjs.Root, skinnedMesh], parent: null,
    userData: {}, animations,
  };
  boneObjs.Root.parent = root;
  skinnedMesh.parent = root;
  // traverse kiểu THREE (duyệt theo children).
  const addTraverse = (o) => {
    o.traverse = (fn) => {
      const rec = (n) => { fn(n); for (const c of (n.children || [])) rec(c); };
      rec(o);
    };
    for (const c of (o.children || [])) addTraverse(c);
  };
  addTraverse(root);
  return root;
}

// ---------- 1) detectUnits / planScaleFix ----------
console.log('\n=== detectUnits (quy tắc fbx-inspector + planScaleFix) ===');
{
  const cm = detectUnits({ unitScaleFactor: 1, heightRaw: 180 });
  check('factor 1 + cao 180 -> cm, scaleFix scale ×0.01', cm.units === 'cm' && cm.scaleFix.action === 'scale' && cm.scaleFix.factor === 0.01, `units=${cm.units} factor=${cm.scaleFix.factor}`);
  const m = detectUnits({ unitScaleFactor: 100, heightRaw: 1.8 });
  check('factor 100 + cao 1.8 -> m, scaleFix none', m.units === 'm' && m.scaleFix.action === 'none', `units=${m.units}`);
  const g1 = detectUnits({ unitScaleFactor: null, heightRaw: 180 });
  check('không factor + cao 180 -> đoán cm (unitGuessed)', g1.units === 'cm' && g1.unitGuessed === true && g1.scaleFix.factor === 0.01, `units=${g1.units} guessed=${g1.unitGuessed}`);
  const g2 = detectUnits({ unitScaleFactor: null, heightRaw: 1.8 });
  check('không factor + cao 1.8 -> đoán m (unitGuessed)', g2.units === 'm' && g2.unitGuessed === true, `units=${g2.units}`);
  const g3 = detectUnits({ unitScaleFactor: null, heightRaw: 0.4 });
  check('không factor + cao 0.4 -> đoán m nhưng scaleFix unknown (ngoài khoảng)', g3.units === 'm' && g3.scaleFix.action === 'unknown', `scaleFix=${g3.scaleFix.action}`);
  const inch = detectUnits({ unitScaleFactor: 2.54, heightRaw: 70 });
  check('factor lạ 2.54 (inch) -> units unknown, không tự co', inch.units === 'unknown' && inch.scaleFix.action === 'unknown', `units=${inch.units}`);
  check('planScaleFix(180) khớp luật gốc (reuse import)', planScaleFix(180).factor === 0.01 && planScaleFix(1.8).action === 'none');
}

// ---------- 2) parseUnitScaleFactor trên bytes tự tạo ----------
console.log('\n=== parseUnitScaleFactor (bytes tự tạo) ===');
function makeBinaryFBXWithUSF(value) {
  // Magic 23 byte + version uint32 + 1 node P chứa UnitScaleFactor (D).
  // Magic thật là 23 byte ("Kaydara FBX Binary  " + padding 0) — version
  // uint32 nằm ở offset 23 (xem parseFBXHeader của fbx-inspector-app.js).
  const magic = Buffer.alloc(23);
  Buffer.from('Kaydara FBX Binary  ', 'ascii').copy(magic);
  const ver = Buffer.alloc(4); ver.writeUInt32LE(7400, 0);
  const name = Buffer.from('UnitScaleFactor', 'ascii');
  const sDouble = Buffer.from('double', 'ascii');
  const sNumber = Buffer.from('Number', 'ascii');
  const prop = (type, payload) => Buffer.concat([Buffer.from(type, 'ascii'), payload]);
  const strProp = (s) => { const l = Buffer.alloc(4); l.writeUInt32LE(s.length, 0); return Buffer.concat([Buffer.from('S', 'ascii'), l, s]); };
  const dbl = Buffer.alloc(8); dbl.writeDoubleLE(value, 0);
  const body = Buffer.concat([strProp(name), strProp(sDouble), strProp(sNumber), strProp(Buffer.alloc(0)), prop('D', dbl)]);
  return Buffer.concat([magic, ver, body]);
}
{
  check('binary tự tạo USF=1 -> 1', parseUnitScaleFactor(makeBinaryFBXWithUSF(1)) === 1);
  check('binary tự tạo USF=100 -> 100', parseUnitScaleFactor(makeBinaryFBXWithUSF(100)) === 100);
  const ascii = Buffer.from('; FBX 7.4.0 project file\nFBXHeaderExtension: {\n\tFBXVersion: 7300\n}\nGlobalSettings: {\n\tProperties70: {\n\t\tP: "UnitScaleFactor", "double", "Number", "",1\n\t}\n}\n', 'utf-8');
  check('ascii tự tạo USF=1 -> 1', parseUnitScaleFactor(ascii) === 1);
  check('buffer rỗng / quá ngắn -> null', parseUnitScaleFactor(Buffer.alloc(0)) === null && parseUnitScaleFactor(null) === null);
  check('buffer không có USF -> null', parseUnitScaleFactor(Buffer.from('Kaydara FBX Binary  \0' + 'x'.repeat(100), 'ascii')) === null);
  check('estimateImageBytes data-URL đo thật từ base64 (100 ký tự -> 75 B)',
    estimateImageBytes({ src: `data:image/png;base64,${'A'.repeat(100)}`, width: 1024, height: 1024 }) === 75);
}

// ---------- 3) computeBBox + collectSkinUsage trên fake boss1 ----------
console.log('\n=== computeBBox / collectSkinUsage (fake boss1) ===');
const fake = makeFakeBoss1();
{
  const bb = computeBBox(fake);
  check('bbox fake: min y = 0, max y = 180', bb && bb.min[1] === 0 && bb.max[1] === 180, `size=${bb && bb.size}`);
  check('bbox fake: cao thô 180', bb && bb.size[1] === 180);
  check('bbox object rỗng -> null', computeBBox({ children: [] }) === null);
  const skin = collectSkinUsage(fake, BONE_NAMES);
  check('skinnedMeshes: 1 mesh, 600 verts, 200 tris', skin.skinnedMeshes.length === 1 && skin.skinnedMeshes[0].vertices === 600 && skin.skinnedMeshes[0].triangles === 200, JSON.stringify(skin.skinnedMeshes[0]));
  check('xương không dùng (weight=0, không phải tổ tiên) = Extra_L, Extra_R',
    skin.unused.length === 2 && skin.unused.map((u) => u.name).sort().join(',') === 'Extra_L,Extra_R',
    JSON.stringify(skin.unused));
  check('xương dùng: 20/22 used=true', skin.used.filter(Boolean).length === 20);
}

// ---------- 4) analyzeFBX đầy đủ trên fake boss1 ----------
console.log('\n=== analyzeFBX (fake boss1: 22 xương, 14 clip × 66 track) ===');
let rep = null;
{
  rep = analyzeFBX(fake, 'boss1_2048_Anims.fbx', null);
  check('joints = 22, boneNames đủ 22', rep.joints === 22 && rep.boneNames.length === 22, `joints=${rep.joints}`);
  check('clips = 14', rep.clips.length === 14, `clips=${rep.clips.length}`);
  check('mỗi clip: tracks 66, channels 20, keys 1980',
    rep.clips.every((c) => c.tracks === 66 && c.channels === 20 && c.keys === 1980),
    JSON.stringify(rep.clips[0]));
  check('clip đầu tên Idle, duration 1', rep.clips[0].name === 'Idle' && rep.clips[0].duration === 1);
  check('units đoán cm (không fileBytes, cao 180), height 1.8 m',
    rep.units === 'cm' && rep.height === 1.8 && rep.heightRaw === 180 && rep.file.unitGuessed === true,
    `units=${rep.units} height=${rep.height} guessed=${rep.file.unitGuessed}`);
  check('scaleFix scale ×0.01', rep.scaleFix.action === 'scale' && rep.scaleFix.factor === 0.01);
  check('unusedBones = 2 (Extra_L, Extra_R — không weight + không track)',
    rep.unusedBoneCount === 2 && rep.unusedBones.map((u) => u.name).sort().join(',') === 'Extra_L,Extra_R',
    JSON.stringify(rep.unusedBones));
  check('textures: 1 texture 1024×1024, bytes > 0 (ước tính w*h/2)',
    rep.textures.length === 1 && rep.textures[0].w === 1024 && rep.textures[0].h === 1024 && rep.textures[0].bytes === 524288,
    JSON.stringify(rep.textures[0]));
  check('meshes 1, vertices 600, triangles 200', rep.meshes === 1 && rep.vertices === 600 && rep.triangles === 200);
  check('warnings có CM_SCALE + UNUSED_BONE + UNIT_GUESSED',
    rep.warnings.some((w) => w.code === 'CM_SCALE') && rep.warnings.some((w) => w.code === 'UNUSED_BONE') && rep.warnings.some((w) => w.code === 'UNIT_GUESSED'),
    rep.warnings.map((w) => w.code).join(','));
  check('parts.total = mesh+animation+texture+json', rep.parts.total === rep.parts.mesh + rep.parts.animation + rep.parts.texture + rep.parts.json);
  results.fakeBoss1 = {
    joints: rep.joints, clips: rep.clips.length, clip0: rep.clips[0],
    units: rep.units, height: rep.height, heightRaw: rep.heightRaw,
    scaleFix: rep.scaleFix, unusedBones: rep.unusedBones.map((u) => u.name),
    textures: rep.textures, parts: rep.parts,
    warningCodes: rep.warnings.map((w) => w.code),
  };
}
{
  // Có fileBytes binary USF=1 -> factor lấy từ bytes, không còn đoán.
  const rep2 = analyzeFBX(fake, 'boss1_2048_Anims.fbx', makeBinaryFBXWithUSF(1));
  check('có fileBytes USF=1 -> unitFactorSource=bytes, unitGuessed=false',
    rep2.file.unitFactorSource === 'bytes' && rep2.file.unitGuessed === false && rep2.units === 'cm',
    `source=${rep2.file.unitFactorSource} guessed=${rep2.file.unitGuessed}`);
  check('header binary 7400 đọc được từ bytes', rep2.file.format === 'binary' && rep2.file.version === 7400 && rep2.file.versionLabel === '7.4');
  // userData.unitScaleFactor của loader được ưu tiên hơn bytes.
  fake.userData.unitScaleFactor = 100;
  const rep3 = analyzeFBX(fake, 'boss1_2048_Anims.fbx', makeBinaryFBXWithUSF(1));
  check('loader factor 100 ưu tiên hơn bytes 1 -> units m, height 180 m (cảnh báo mismatch)',
    rep3.file.unitFactorSource === 'loader' && rep3.units === 'm' && rep3.height === 180
    && rep3.warnings.some((w) => w.code === 'UNIT_FACTOR_MISMATCH'),
    `source=${rep3.file.unitFactorSource} height=${rep3.height}`);
  delete fake.userData.unitScaleFactor;
}

// ---------- 5) estimateFBXPartSizes ----------
console.log('\n=== estimateFBXPartSizes ===');
{
  const p = estimateFBXPartSizes(fake);
  // Mesh: estimateGLBSize 200 tris / 600 verts, normal+uv+skin, jsonBytes 0.
  const expectMesh = estimateGLBSize({ triangles: 200, vertices: 600, hasNormals: true, hasUVs: true, hasSkin: true, jsonBytes: 0 });
  check('mesh = estimateGLBSize(lod.js) cho 200 tris/600 verts có skin', p.mesh === expectMesh, `mesh=${p.mesh} expect=${expectMesh}`);
  // Animation: 14 clip × 66 track × 30 key; track position (i%3==0): 22 track × (4+12) B,
  // quaternion: 44 track × (4+16) B — mỗi clip = 30×(22×16 + 44×20) = 30×1232 = 36960 B.
  const expectAnim = 14 * 30 * (22 * 16 + 44 * 20);
  check('animation = 14×66×30 key theo loại track', p.animation === expectAnim, `anim=${p.animation} expect=${expectAnim}`);
  check('texture = 1024×1024/2 (estimateImageBytes)', p.texture === 524288, `tex=${p.texture}`);
  check('json > 4096 và total = tổng 4 phần',
    p.json > 4096 && p.total === p.mesh + p.animation + p.texture + p.json, `json=${p.json} total=${p.total}`);
  check('object rỗng: mesh/animation/texture = 0, json = 4096 + 256 (root là 1 node)',
    (() => { const e = estimateFBXPartSizes({ children: [] }); return e.mesh === 0 && e.animation === 0 && e.texture === 0 && e.json === 4352; })());
  results.partSizes = p;
}

// ---------- 6) Header + UnitScaleFactor trên file FBX thật (read-only) ----------
console.log('\n=== file FBX thật: header + UnitScaleFactor (read-only) ===');
const REAL_FILES = {
  xbot: { path: path.join(HOME, 'workspace/goals/x-bot-fbx-mixamo-import-fix/files/X-Bot-Mixamo.fbx'), format: 'ascii', version: 7300, usf: 1 },
  thandieuMixamo: { path: path.join(HOME, 'workspace/user/files/thandieu-Mixamo.fbx'), format: 'binary', version: 7300, usf: 100 },
  nv2Anims: { path: path.join(HOME, 'workspace/nhanvat23/nhanvat2_Rigged_Anims.fbx'), format: 'binary', version: 7400, usf: 1 },
  nv3Anims: { path: path.join(HOME, 'workspace/nhanvat23/nhanvat3_Rigged_Anims.fbx'), format: 'binary', version: 7400, usf: 1 },
  soidownAnims: { path: path.join(HOME, 'workspace/UniRig/results/soidown_run/tripo_convert_soidown_Anims.fbx'), format: 'binary', version: 7400, usf: 1 },
  lenhhosungFixed: { path: path.join(HOME, 'workspace/.test-fbx/lenhhosung-AutoRigPro-Fixed.fbx'), format: 'binary', version: 7300, usf: 100 },
  boss1Anims: { path: path.join(HOME, 'workspace/UniRig/results/boss_monster_run/boss1_2048_Anims.fbx'), format: 'binary', version: 7400, usf: 1 },
};
const realResults = {};
for (const [key, spec] of Object.entries(REAL_FILES)) {
  const buf = fs.readFileSync(spec.path);
  const h = parseFBXHeader(buf);
  const usf = parseUnitScaleFactor(buf);
  check(`${key}: header ${spec.format} ${spec.version}`, h.format === spec.format && h.version === spec.version, `got ${h.format} ${h.version}, ${buf.length} B`);
  check(`${key}: UnitScaleFactor = ${spec.usf} (${spec.usf === 1 ? 'cm' : 'm'})`, usf === spec.usf, `got ${usf}`);
  realResults[key] = { file: path.basename(spec.path), size: buf.length, ...h, unitScaleFactor: usf, units: usf === 100 ? 'm' : usf === 1 ? 'cm' : 'unknown' };
}

// ---------- 7) Interface script Blender 5.1 ----------
console.log('\n=== BLENDER_EXPORT_INTERFACE ===');
{
  check('script path scripts/model_optimizer_blender51.py', BLENDER_EXPORT_INTERFACE.scriptPath === 'scripts/model_optimizer_blender51.py');
  check('CLI thật của script: --input/--output/--keep + --no-decimate/--no-cleanup-bones/--no-cleanup-weights/--no-verify/--report',
    (() => {
      const cli = BLENDER_EXPORT_INTERFACE.cli;
      return ['--input', '--output', '--keep', '--no-decimate', '--no-cleanup-bones',
        '--no-cleanup-weights', '--no-verify', '--report'].every((f) => cli.includes(f));
    })());
  check('ĐÍNH CHÍNH b4: KHÔNG còn cờ giả --scale/--up-axis/--forward-axis/--keep-clips/--no-embed-textures (không tồn tại trong script thật)',
    (() => {
      const cli = BLENDER_EXPORT_INTERFACE.cli;
      return !['--scale', '--up-axis', '--forward-axis', '--keep-clips', '--no-embed-textures']
        .some((f) => cli.includes(f))
        && typeof BLENDER_EXPORT_INTERFACE.correction === 'string'
        && BLENDER_EXPORT_INTERFACE.correction.includes('--scale');
    })());
  check('scaleNote: scaleFix cm→m áp ở trang trước khi xuất GLB (script không nhận hệ số scale)',
    typeof BLENDER_EXPORT_INTERFACE.scaleNote === 'string' && BLENDER_EXPORT_INTERFACE.scaleNote.includes('--scale'));
  check('blenderExportInterface() trả bản sao sâu (sửa bản trả về không đổi gốc)',
    (() => { const c = blenderExportInterface(); c.scriptPath = 'x'; return BLENDER_EXPORT_INTERFACE.scriptPath === 'scripts/model_optimizer_blender51.py'; })());
  check('output contract: FBX 7.4, Y-up, mét (UnitScaleFactor=100)',
    BLENDER_EXPORT_INTERFACE.outputContract.includes('7.4') && BLENDER_EXPORT_INTERFACE.outputContract.includes('UnitScaleFactor=100'));
  check('userNote: user không dùng Blender trên PC — không trình bày script như bước bắt buộc',
    typeof BLENDER_EXPORT_INTERFACE.userNote === 'string' && BLENDER_EXPORT_INTERFACE.userNote.includes('không dùng Blender trên PC'));
  results.blenderInterface = BLENDER_EXPORT_INTERFACE;
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Test js/model-optimizer-fbx.js. Fake boss1 (22 xương, 14 clip × 66 track, cao 180 cm) + header/UnitScaleFactor đo từ 7 file FBX thật (read-only). Cấu trúc đầy đủ qua FBXLoader kiểm trong probe trình duyệt thật ~/workspace/model-optimizer-test/b1-fbx/.',
  pass, fail,
  fakeBoss1: results.fakeBoss1,
  partSizes: results.partSizes,
  realFiles: realResults,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
